"""Owner-managed, signed HTTP entry with durable event deduplication."""

import hashlib
import hmac
import json
import re
import secrets

from cryptography.fernet import InvalidToken

from ..agent_service.analysis import identity
from ..agent_service.contracts import ServiceError, decode, utcnow
from . import workflow_entry

BODY_LIMIT = 16_384
CLOCK_WINDOW = 300
IDENT = re.compile(r"[A-Za-z0-9_-]{1,96}")
ENDPOINT = re.compile(r"[a-f0-9]{32}")


def valid_utf8_text(value):
    if not isinstance(value, str):
        return False
    try:
        value.encode("utf-8")
    except UnicodeEncodeError:
        return False
    return True


def payload(raw):
    if not isinstance(raw, dict) or set(raw) - {"message", "parameters"}:
        raise ServiceError("INVALID_INPUT", "Webhook 请求只接受 message 和 parameters")
    return {"message": raw.get("message", ""), "parameters": raw.get("parameters", {})}


def encode_payload(raw):
    try:
        return json.dumps(raw, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode("utf-8")
    except (ValueError, RecursionError):
        raise ServiceError("INVALID_INPUT", "Webhook 载荷需要有效的 UTF-8 JSON") from None


def denied():
    return ServiceError("FORBIDDEN", "Webhook 不可用或签名无效")


class WorkflowWebhook:
    kind = "webhook"
    table = "workflow_webhooks"
    path = "/api/workflow-hooks/"
    dedupe_content = False

    def __init__(self, chat):
        self.chat = chat
        self.engine = chat.engine
        self.store = chat.store

    def status(self, owner, flow_id):
        self.chat.get(owner, flow_id)
        with self.store.db() as con:
            row = con.execute(f"SELECT endpoint,revision,enabled FROM {self.table} WHERE owner=? AND flow=?",
                              (owner, flow_id)).fetchone()
        if not row:
            return {"enabled": False}
        endpoint, revision, enabled = row
        return {"enabled": bool(enabled), "revision": revision, "path": self.path + endpoint}

    def set(self, owner, flow_id, raw):
        if set(raw) != {"enabled", "revision"} or type(raw["enabled"]) is not bool or not isinstance(raw["revision"], str):
            raise ServiceError("INVALID_INPUT", "启停需要明确的状态与当前流程版本")
        secret = None
        with self.engine.lock:
            flow = self.chat.current(owner, flow_id, raw["revision"])
            if raw["enabled"]:
                self.chat.validate_trigger(owner, flow, self.kind)
                with self.store.db() as con:
                    previous = con.execute(f"SELECT revision FROM {self.table} WHERE owner=? AND flow=?", (owner, flow_id)).fetchone()
                    if previous:
                        if self.should_rotate(owner, flow, previous[0]):
                            secret = secrets.token_urlsafe(32)
                            con.execute(f"UPDATE {self.table} SET secret=? WHERE owner=? AND flow=?",
                                        (self.store.cipher.encrypt(secret.encode()), owner, flow_id))
                        con.execute(f"UPDATE {self.table} SET revision=?,enabled=1 WHERE owner=? AND flow=?",
                                    (flow["revision"], owner, flow_id))
                        if previous[0] != flow["revision"]:
                            self.reset_verification(con, owner, flow_id)
                    else:
                        secret = secrets.token_urlsafe(32)
                        con.execute(f"INSERT INTO {self.table}(owner,flow,endpoint,revision,enabled,secret) VALUES (?,?,?,?,1,?)",
                                    (owner, flow_id, secrets.token_hex(16), flow["revision"], self.store.cipher.encrypt(secret.encode())))
                    con.execute("UPDATE workflow_schedules SET next_at=NULL WHERE owner=? AND flow=?", (owner, flow_id))
                    other = "workflow_integrations" if self.kind == "webhook" else "workflow_webhooks"
                    con.execute(f"UPDATE {other} SET enabled=0 WHERE owner=? AND flow=?", (owner, flow_id))
            else:
                with self.store.db() as con:
                    con.execute(f"UPDATE {self.table} SET enabled=0 WHERE owner=? AND flow=?", (owner, flow_id))
            result = self.status(owner, flow_id)
        return {**result, "secret": secret} if secret is not None else result

    def rotate(self, owner, flow_id, raw):
        if set(raw) != {"revision"} or not isinstance(raw["revision"], str):
            raise ServiceError("INVALID_INPUT", "更新签名密钥需要当前流程版本")
        with self.engine.lock:
            self.chat.current(owner, flow_id, raw["revision"])
            secret = secrets.token_urlsafe(32)
            with self.store.db() as con:
                if not con.execute(f"UPDATE {self.table} SET secret=? WHERE owner=? AND flow=?",
                                   (self.store.cipher.encrypt(secret.encode()), owner, flow_id)).rowcount:
                    raise ServiceError("NOT_FOUND", "请先启用触发入口以生成地址和签名密钥")
                self.reset_verification(con, owner, flow_id)
            return {**self.status(owner, flow_id), "secret": secret}

    def test(self, owner, flow_id, raw):
        if (set(raw) != {"revision", "key", "payload"} or not isinstance(raw["revision"], str)
                or not isinstance(raw["key"], str) or not IDENT.fullmatch(raw["key"])):
            raise ServiceError("INVALID_INPUT", "触发测试需要当前版本、提交标识和事件参数")
        with self.engine.lock:
            flow = self.chat.current(owner, flow_id, raw["revision"])
            request, details = self.test_request(flow, raw["payload"])
            self.chat.validate_trigger(owner, flow, self.kind, request=request)
            kind = self.kind + "_test"
            return self.submit(owner, flow, identity([kind, raw["key"]]), request, {"kind": kind, **details})

    def test_request(self, flow, raw):
        request = payload(raw)
        if len(encode_payload(raw)) > BODY_LIMIT:
            raise ServiceError("INVALID_INPUT", f"Webhook 测试载荷不能超过 {BODY_LIMIT // 1024} KiB")
        return request, {}

    def delivery_request(self, flow, raw, *, event_type=None):
        request = payload(raw)
        encode_payload(raw)
        return request, {}

    def reset_verification(self, con, owner, flow_id):
        pass

    def should_rotate(self, owner, flow, previous_revision):
        return False

    def observe_delivery(self, owner, flow_id, revision):
        pass

    def submit(self, owner, flow, key, request, trigger):
        entry = workflow_entry.config(flow["graph"], self.kind)
        scope = workflow_entry.knowledge_owner(owner, entry, default="private")
        return self.chat.submit(owner, flow["id"], {**request, "revision": flow["revision"], "key": key},
                                trigger=trigger, knowledge_owner=scope)

    def receive(self, endpoint, timestamp, event, signature, raw, *, now=None):
        now = utcnow().timestamp() if now is None else now
        if (not ENDPOINT.fullmatch(endpoint) or not re.fullmatch(r"[0-9]{10}", timestamp) or not IDENT.fullmatch(event)
                or abs(now - int(timestamp)) > CLOCK_WINDOW):
            raise denied()
        with self.engine.lock:
            signed = f"{endpoint}\n{timestamp}\n{event}\n".encode() + raw
            hook = self.authenticate(endpoint, signature, signed)
            return self.deliver(hook, endpoint, event, raw, decode(raw, max_bytes=BODY_LIMIT))

    def authenticate(self, endpoint, signature, signed):
        if not ENDPOINT.fullmatch(endpoint) or not re.fullmatch(r"sha256=[a-f0-9]{64}", signature):
            raise denied()
        with self.store.db() as con:
            hook = con.execute(f"""SELECT w.owner,w.flow,w.revision,w.secret FROM {self.table} w
                JOIN memory_owners m ON m.id=w.owner WHERE w.endpoint=? AND w.enabled=1""", (endpoint,)).fetchone()
        if not hook:
            raise denied()
        owner, flow_id, revision, encrypted = hook
        try:
            secret = self.store.cipher.decrypt(encrypted)
        except InvalidToken:
            raise denied() from None
        expected = "sha256=" + hmac.digest(secret, signed, "sha256").hex()
        if not hmac.compare_digest(signature, expected):
            raise denied()
        return owner, flow_id, revision

    def deliver(self, hook, endpoint, event, raw, packet, *, event_type=None):
        owner, flow_id, revision = hook
        digest = hashlib.sha256(raw).hexdigest()
        with self.store.db() as con:
            previous = con.execute("SELECT event,digest,revision,task FROM workflow_webhook_events WHERE endpoint=? AND event=?",
                                   (endpoint, event)).fetchone()
            if self.dedupe_content and not previous:
                previous = con.execute("SELECT event,digest,revision,task FROM workflow_webhook_events WHERE endpoint=? AND digest=?",
                                       (endpoint, digest)).fetchone()
        if previous:
            event, seen, revision, task = previous
            if digest != seen:
                raise ServiceError("WORKFLOW_CONFLICT", "此事件 ID 已用于不同的请求内容")
            if task:
                return {"id": task, "status": "accepted", "duplicate": True}
        # A reserved event keeps its original version across retries and deployment changes.
        flow = self.chat.get(owner, flow_id, revision)
        request, details = self.delivery_request(flow, packet, event_type=event_type)
        if request is None:
            return {"status": "ignored"}
        self.observe_delivery(owner, flow_id, revision)
        if not previous:
            self.chat.validate_trigger(owner, flow, self.kind, request=request)
            with self.store.db() as con:
                con.execute("INSERT INTO workflow_webhook_events(endpoint,event,digest,revision) VALUES (?,?,?,?)",
                            (endpoint, event, digest, revision))
        key = identity([self.kind, endpoint, event])
        task = self.submit(owner, flow, key, request, {"kind": self.kind, "event_id": event, **details})
        with self.store.db() as con:
            con.execute("UPDATE workflow_webhook_events SET task=? WHERE endpoint=? AND event=?",
                        (task["id"], endpoint, event))
        return {"id": task["id"], "status": "accepted", "duplicate": False}
