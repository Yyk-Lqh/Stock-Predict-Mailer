"""Owner-scoped conversation checkpoints and a local SQLite vector index."""
from __future__ import annotations

import hashlib
import json
import math
import re
import secrets
import sqlite3
import uuid
from collections import Counter
from typing import Literal, get_args
from unicodedata import normalize

from pydantic import Field, ValidationError, model_validator

from ..agent_service.contracts import ServiceError, instant, utcnow
from .modes import PROFESSIONAL, STANDARD, migrate, require_mode
from .schemas import Closed

Kind = Literal["user_statement", "preference", "watchlist", "constraint", "prediction", "inference"]
MEMORY_KINDS = get_args(Kind)
ReportFormat = Literal["brief", "standard"]
LOCAL_KNOWLEDGE_OWNER = "local-knowledge"


class MemoryEntry(Closed):
    content: str = Field(min_length=1, max_length=800)
    kind: Kind
    tags: list[str] = Field(min_length=1, max_length=8)
    importance: int = Field(default=3, ge=1, le=5)
    subject: str | None = Field(default=None, max_length=60)
    applies_at: str | None = None
    expires_at: str | None = None
    data_version: str | None = Field(default=None, max_length=100)
    confirmed: bool = True
    report_format: ReportFormat | None = None

    @model_validator(mode="after")
    def provenance(self):
        if any(not tag or len(tag) > 40 for tag in self.tags):
            raise ValueError("主题标签无效")
        if self.kind in ("prediction", "inference") and not (self.subject and self.applies_at and self.data_version):
            raise ValueError("历史预测和推断需要标的、时间及数据版本")
        if self.report_format and self.kind != "preference":
            raise ValueError("报告格式属于偏好")
        for field in ("applies_at", "expires_at"):
            value = getattr(self, field)
            if value:
                try:
                    setattr(self, field, instant(value).isoformat())
                except ServiceError as exc:
                    raise ValueError(exc.message) from None
        return self


class MemorySettings(Closed):
    enabled: bool = True
    context_bytes: int = Field(default=10000, ge=1024, le=15000)
    recent_turns: int = Field(default=2, ge=1, le=6)


def encoded(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode()


def vector(text):
    """Sparse normalized feature vector with multilingual domain-topic expansion."""
    text = text.casefold()
    aliases = {
        "report-format": ("报告", "简版", "简洁", "格式", "brief", "report", "summary"),
        "risk": ("风险", "波动", "回撤", "risk", "volatility"),
        "forecast": ("预测", "走势", "股价", "forecast", "prediction"),
    }
    terms = re.findall(r"[a-z0-9.]+|[\u3400-\u9fff]+", text)
    features = [term for term in terms if not re.fullmatch(r"[\u3400-\u9fff]{2,}", term)]
    for term in terms:
        if re.fullmatch(r"[\u3400-\u9fff]+", term):
            features.extend(term[i:i + 2] for i in range(len(term) - 1))
    for topic, words in aliases.items():
        if any(word in text for word in words):
            features.extend([topic] * 3)
    counts = Counter(hashlib.blake2s(feature.encode(), digest_size=4).hexdigest() for feature in features)
    norm = math.sqrt(sum(count * count for count in counts.values())) or 1
    return {key: count / norm for key, count in counts.items()}


def entry_identity(value):
    topic = "report-format" if value["report_format"] else ",".join(sorted(set(value["tags"])))
    if value["kind"] in ("preference", "constraint", "watchlist"):
        identity = [value["kind"], topic, value["subject"]]
    else:
        identity = [value["kind"], value["subject"], value["applies_at"], value["data_version"], value["content"]]
    return hashlib.sha256(encoded(identity)).hexdigest(), topic


def explicit_memory(message, subject):
    """Extract an explicit remember request without interpreting arbitrary prose."""
    match = re.fullmatch(r"(?:请)?记住[：:，,\s]*([^。！？\n]{1,800})[。！？]?", message.strip())
    if not match:
        return None
    content = match[1].strip()
    if not content or re.search(r"密钥|密码|令牌|api.?key|secret|password|bearer", content, re.I):
        return None
    if re.fullmatch(r"(?:我)?(?:偏好|喜欢|默认使用)(?:简版|标准版)报告", content):
        return MemoryEntry(content=content, kind="preference", tags=["报告格式"],
                           report_format="brief" if "简版" in content else "standard").model_dump()
    if re.fullmatch(r"(?:持续)?关注(?:这只股票|" + re.escape(subject) + r")", content, re.I) and len(subject) <= 60:
        return MemoryEntry(content=content, kind="watchlist", tags=["关注标的"], subject=subject).model_dump()
    return MemoryEntry(content=content, kind="user_statement", tags=["用户明确要求"]).model_dump()


class Memory:
    def __init__(self, store):
        self.store = store
        with store.db() as con:
            con.executescript("""
                CREATE TABLE IF NOT EXISTS memory_owners (id TEXT PRIMARY KEY, token_hash TEXT UNIQUE NOT NULL, settings TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS conversations (id TEXT PRIMARY KEY, owner TEXT NOT NULL, state BLOB NOT NULL, updated TEXT NOT NULL);
                CREATE INDEX IF NOT EXISTS conversation_owner ON conversations(owner,updated);
                CREATE TABLE IF NOT EXISTS workflow_conversations (
                    owner TEXT NOT NULL, workflow TEXT NOT NULL, conversation TEXT NOT NULL, PRIMARY KEY(owner,workflow));
                CREATE UNIQUE INDEX IF NOT EXISTS workflow_conversation_id ON workflow_conversations(owner,conversation);
                CREATE TABLE IF NOT EXISTS workflow_session_variables (
                    owner TEXT NOT NULL, conversation TEXT NOT NULL, revision INTEGER NOT NULL,
                    body BLOB NOT NULL, PRIMARY KEY(owner,conversation));
                CREATE TABLE IF NOT EXISTS conversation_turns (seq INTEGER PRIMARY KEY, conversation TEXT NOT NULL, body BLOB NOT NULL);
                CREATE INDEX IF NOT EXISTS conversation_turn_index ON conversation_turns(conversation,seq);
                CREATE TABLE IF NOT EXISTS memory_tasks (task TEXT PRIMARY KEY, owner TEXT NOT NULL, conversation TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS workflow_llm_turns (
                    seq INTEGER PRIMARY KEY, owner TEXT NOT NULL, conversation TEXT NOT NULL, node TEXT NOT NULL,
                    task TEXT NOT NULL, body BLOB NOT NULL, UNIQUE(task,node));
                CREATE INDEX IF NOT EXISTS workflow_llm_scope ON workflow_llm_turns(owner,conversation,node,seq);
                CREATE TABLE IF NOT EXISTS memory_pending (id TEXT PRIMARY KEY, owner TEXT NOT NULL, conversation TEXT NOT NULL, turn INTEGER NOT NULL, body BLOB NOT NULL);
                CREATE INDEX IF NOT EXISTS memory_pending_owner ON memory_pending(owner,conversation);
                CREATE TABLE IF NOT EXISTS memory_vectors (id TEXT PRIMARY KEY, owner TEXT NOT NULL, dedup TEXT NOT NULL,
                    kind TEXT NOT NULL, expires TEXT, body BLOB NOT NULL, vector BLOB NOT NULL, UNIQUE(owner,dedup));
                CREATE INDEX IF NOT EXISTS memory_filter ON memory_vectors(owner,kind,expires);
            """)
            migrate(con, self.open)
            con.execute("CREATE INDEX IF NOT EXISTS memory_owner_mode ON memory_vectors(owner,mode)")

    def seal(self, value):
        return self.store.cipher.encrypt(encoded(value))

    def open(self, value):
        return json.loads(self.store.cipher.decrypt(value))

    def llm_history(self, owner, cid, node, limit):
        with self.store.db() as con:
            rows = con.execute("""
                SELECT n.body FROM workflow_llm_turns n
                JOIN tasks t ON n.task=t.id AND json_extract(t.body,'$.status.state')='completed'
                WHERE n.owner=? AND n.conversation=? AND n.node=? ORDER BY n.seq DESC LIMIT ?
                """, (owner, cid, node, limit)).fetchall()
        return [message for (body,) in reversed(rows) for message in self.open(body)]

    def llm_remember(self, owner, cid, node, task, user, assistant):
        pair = [{"role": role, "content": value.encode()[:400].decode(errors="ignore")}
                for role, value in (("user", user), ("assistant", assistant))]
        with self.store.db() as con:
            if not self._flow(con, owner, cid):
                return
            con.execute("INSERT OR IGNORE INTO workflow_llm_turns(owner,conversation,node,task,body) VALUES (?,?,?,?,?)",
                        (owner, cid, node, task, self.seal(pair)))
            con.execute("""
                DELETE FROM workflow_llm_turns WHERE owner=? AND conversation=? AND node=?
                AND seq IN (SELECT n.seq FROM workflow_llm_turns n JOIN tasks t ON n.task=t.id
                            WHERE n.owner=? AND n.conversation=? AND n.node=?
                            AND json_extract(t.body,'$.status.state') IN ('completed','failed','canceled')
                            ORDER BY n.seq DESC LIMIT -1 OFFSET 10)
                """, (owner, cid, node, owner, cid, node))

    def create_owner(self):
        token, owner = secrets.token_urlsafe(32), uuid.uuid4().hex
        with self.store.db() as con:
            con.execute("INSERT INTO memory_owners VALUES (?,?,?)",
                        (owner, hashlib.sha256(token.encode()).hexdigest(), MemorySettings().model_dump_json()))
        return {"key": token, "owner": owner}

    def owner(self, token):
        with self.store.db() as con:
            row = con.execute("SELECT id FROM memory_owners WHERE token_hash=?", (hashlib.sha256(token.encode()).hexdigest(),)).fetchone()
        if row is None:
            raise ServiceError("FORBIDDEN", "需要有效的记忆访问密钥")
        return row[0]

    def local_knowledge_owner(self):
        with self.store.db() as con:
            if con.execute("SELECT 1 FROM memory_owners WHERE id=?", (LOCAL_KNOWLEDGE_OWNER,)).fetchone() is None:
                # The shared local workspace has no retrievable access token.
                con.execute("INSERT INTO memory_owners VALUES (?,?,?)",
                            (LOCAL_KNOWLEDGE_OWNER, secrets.token_hex(32), MemorySettings().model_dump_json()))
        return LOCAL_KNOWLEDGE_OWNER

    def settings(self, owner, value=None):
        with self.store.db() as con:
            if value is not None:
                try:
                    config = MemorySettings.model_validate(value)
                except ValidationError:
                    raise ServiceError("INVALID_CONFIG", "记忆阈值或保留轮数无效") from None
                con.execute("UPDATE memory_owners SET settings=? WHERE id=?", (config.model_dump_json(), owner))
            return json.loads(con.execute("SELECT settings FROM memory_owners WHERE id=?", (owner,)).fetchone()[0])

    def new(self, owner, mode=STANDARD):
        cid = uuid.uuid4().hex
        with self.store.db() as con:
            con.execute("INSERT INTO conversations(id,owner,state,updated,mode) VALUES (?,?,?,?,?)",
                        (cid, owner, self.seal({}), utcnow().isoformat(), mode))
        return {"id": cid, "mode": mode}

    def conversations(self, owner, mode=None):
        with self.store.db() as con:
            rows = con.execute("""SELECT id,state,updated,mode FROM conversations WHERE owner=? AND (? IS NULL OR mode=?)
                AND NOT EXISTS (SELECT 1 FROM workflow_conversations w WHERE w.owner=conversations.owner AND w.conversation=conversations.id)
                ORDER BY updated DESC LIMIT 100""",
                               (owner, mode, mode)).fetchall()
        return [{"id": cid, "updated": updated, "mode": scope, "subject": self.open(body).get("request", {}).get("prediction", {}).get("subject")}
                for cid, body, updated, scope in rows]

    @staticmethod
    def _flow(con, owner, cid):
        row = con.execute("SELECT workflow FROM workflow_conversations WHERE owner=? AND conversation=?", (owner, cid)).fetchone()
        return row[0] if row else None

    def flow_for(self, owner, cid):
        with self.store.db() as con:
            return self._flow(con, owner, cid)

    def flow_conversation(self, owner, workflow):
        with self.store.db() as con:
            con.execute("BEGIN IMMEDIATE")
            row = con.execute("""SELECT c.id FROM workflow_conversations w JOIN conversations c
                ON c.id=w.conversation AND c.owner=w.owner WHERE w.owner=? AND w.workflow=?""", (owner, workflow)).fetchone()
            if row:
                return row[0]
            cid = uuid.uuid4().hex
            con.execute("INSERT INTO conversations(id,owner,state,updated,mode) VALUES (?,?,?,?,?)",
                        (cid, owner, self.seal({}), utcnow().isoformat(), PROFESSIONAL))
            con.execute("INSERT OR REPLACE INTO workflow_conversations VALUES (?,?,?)", (owner, workflow, cid))
            return cid

    def _workflow_variables(self, con, owner, cid, workflow):
        self._conversation_row(con, owner, cid, PROFESSIONAL)
        if self._flow(con, owner, cid) != workflow:
            raise ServiceError("FORBIDDEN", "会话属于其他流程")
        row = con.execute("SELECT revision,body FROM workflow_session_variables WHERE owner=? AND conversation=?",
                          (owner, cid)).fetchone()
        return (row[0], self.open(row[1])) if row else (0, {})

    def read_workflow_variables(self, owner, cid, workflow):
        with self.store.db() as con:
            return self._workflow_variables(con, owner, cid, workflow)

    def complete_workflow_variables(self, owner, cid, workflow, revision, changes, task):
        tid = task["id"]
        with self.store.db() as con:
            con.execute("BEGIN IMMEDIATE")
            current, values = self._workflow_variables(con, owner, cid, workflow)
            status = con.execute("""
                SELECT json_extract(t.body,'$.status.state') FROM tasks t JOIN memory_tasks m ON m.task=t.id
                WHERE t.id=? AND m.owner=? AND m.conversation=?
                """, (tid, owner, cid)).fetchone()
            if status != ("working",):
                raise ServiceError("CANCELLED", "会话任务已停止")
            if current != revision:
                raise ServiceError("WORKFLOW_SESSION_CONFLICT", "会话变量已由另一次运行更新，请重新运行本轮", True)
            for name, change in changes.items():
                if change["operation"] == "reset":
                    values.pop(name, None)
                else:
                    values[name] = {"type": change["type"], "value": change["value"]}
            if len(encoded(values)) > 12_000:
                raise ServiceError("WORKFLOW_SESSION_LIMIT", "会话变量存储超过 12 KB")
            con.execute("""
                INSERT INTO workflow_session_variables VALUES (?,?,?,?)
                ON CONFLICT(owner,conversation) DO UPDATE SET revision=excluded.revision,body=excluded.body
                """, (owner, cid, revision + 1, self.seal(values)))
            con.execute("UPDATE tasks SET body=? WHERE id=?", (json.dumps(task, ensure_ascii=False), tid))
            for name, change in changes.items():
                event = {"kind": "workflow_session", "timestamp": task["status"]["timestamp"], "step": change["node"],
                         "name": name, "operation": change["operation"], "status": "committed", "revision": revision + 1}
                con.execute("INSERT INTO task_events(task_id,body) VALUES (?,?)", (tid, json.dumps(event, ensure_ascii=False)))

    def _conversation_row(self, con, owner, cid, mode=None):
        row = con.execute("SELECT state,mode FROM conversations WHERE owner=? AND id=?", (owner, cid)).fetchone()
        if row is None:
            raise ServiceError("NOT_FOUND", "会话不存在")
        require_mode(row[1], mode)
        return row

    def state(self, owner, cid, mode=None):
        with self.store.db() as con:
            row = self._conversation_row(con, owner, cid, mode)
        return self.open(row[0])

    def save(self, owner, cid, state):
        with self.store.db() as con:
            con.execute("UPDATE conversations SET state=?,updated=? WHERE owner=? AND id=?",
                        (self.seal(state), utcnow().isoformat(), owner, cid))

    def task_owner(self, tid):
        with self.store.db() as con:
            row = con.execute("SELECT owner FROM memory_tasks WHERE task=?", (tid,)).fetchone()
        return row[0] if row else None

    def begin(self, owner, cid, tid, request, task):
        mode = request.get("_mode", STANDARD)
        state = self.state(owner, cid, mode)
        if state.get("task"):
            status = self.store.task(state["task"])["status"]["state"]
            if status in ("working", "submitted"):
                raise ServiceError("BUSY", "该会话已有任务正在执行", True)
        p = request["prediction"]
        previous = state.get("request", {})
        if previous.get("prediction") != p or request.get("fresh_context"):
            state.pop("checkpoint", None)
        state.update(task=tid, request=request)
        turn = {"message": request.get("message", ""), "constraints": request.get("constraints", []),
                "goal": request["goal"], "task": tid, "prediction": p}
        with self.store.db() as con:
            con.execute("INSERT INTO tasks VALUES (?,?)", (tid, json.dumps(task)))
            seq = con.execute("INSERT INTO conversation_turns(conversation,body) VALUES (?,?)", (cid, self.seal(turn))).lastrowid
            con.execute("INSERT INTO memory_tasks VALUES (?,?,?)", (tid, owner, cid))
            for item in request.get("remember", []):
                con.execute("INSERT INTO memory_pending(id,owner,conversation,turn,body,mode) VALUES (?,?,?,?,?,?)",
                            (uuid.uuid4().hex, owner, cid, seq, self.seal(item), mode))
            con.execute("UPDATE conversations SET state=?,updated=? WHERE owner=? AND id=?",
                        (self.seal(state), utcnow().isoformat(), owner, cid))

    def checkpoint(self, owner, cid, **values):
        state = self.state(owner, cid)
        state["checkpoint"] = {**state.get("checkpoint", {}), **values}
        self.save(owner, cid, state)

    def bind_child(self, owner, cid, tid, *, task=None):
        with self.store.db() as con:
            con.execute("INSERT INTO memory_tasks VALUES (?,?,?)", (tid, owner, cid))
            if task is not None:
                con.execute("INSERT INTO tasks VALUES (?,?)", (tid, json.dumps(task, ensure_ascii=False)))

    def _write_vector(self, con, owner, value, *, mid=None, mode=STANDARD):
        identity, topic = entry_identity(value)
        workflow = self._flow(con, owner, value.get("source_conversation"))
        dedup = f"{mode}:{workflow}:{identity}" if workflow else f"{mode}:{identity}"
        old = con.execute("SELECT id,body FROM memory_vectors WHERE owner=? AND dedup=?", (owner, dedup)).fetchone()
        if mid and old and old[0] != mid:
            raise ServiceError("MEMORY_CONFLICT", "更正后将与另一条长期记忆重复，两条记忆均已保留")
        if old and mid is None:
            saved = self.open(old[1])
            source = value.get("source_message")
            saved_source = saved.get("source_message")
            if (isinstance(source, int) and isinstance(saved_source, int) and source < saved_source
                    and con.execute("SELECT 1 FROM conversation_turns WHERE conversation=? AND seq=?",
                                    (saved.get("source_conversation"), saved_source)).fetchone()):
                return None
        mid = mid or (old[0] if old else uuid.uuid4().hex)
        item = {**value, "id": mid, "owner": owner, "recorded_at": utcnow().isoformat()}
        features = vector(" ".join([item["content"], *item["tags"], item["subject"] or "", topic]))
        con.execute("INSERT OR REPLACE INTO memory_vectors(id,owner,dedup,kind,expires,body,vector,mode) VALUES (?,?,?,?,?,?,?,?)",
                    (mid, owner, dedup, item["kind"], item["expires_at"], self.seal(item), self.seal(features), mode))
        return item

    def entries(self, owner, mode=None):
        with self.store.db() as con:
            return [{**self.open(body), "mode": scope} for body, scope in con.execute(
                "SELECT body,mode FROM memory_vectors WHERE owner=? AND (? IS NULL OR mode=?) ORDER BY rowid DESC LIMIT 100", (owner, mode, mode))]

    def page(self, owner, collection, before=2**63 - 1, limit=100, mode=None, *, query="", kind=None):
        if type(before) is not int or not 0 <= before <= 2**63 - 1 or type(limit) is not int or not 1 <= limit <= 100:
            raise ServiceError("INVALID_INPUT", "分页参数无效")
        table = {"memory": "memory_vectors", "conversations": "conversations", "pending": "memory_pending"}[collection]
        columns = {"memory": "rowid,body,mode", "conversations": "rowid,id,state,updated,mode",
                   "pending": "rowid,id,conversation,turn,body,mode"}[collection]
        scoped = ("AND NOT EXISTS (SELECT 1 FROM workflow_conversations w WHERE w.owner=conversations.owner "
                  "AND w.conversation=conversations.id)") if collection == "conversations" else ""
        if collection == "memory":
            return self._entry_page(owner, mode, before, limit, query, kind)
        with self.store.db() as con:
            rows = con.execute(f"SELECT {columns} FROM {table} WHERE owner=? AND (? IS NULL OR mode=?) AND rowid<? {scoped} ORDER BY rowid DESC LIMIT ?",
                               (owner, mode, mode, before, limit + 1)).fetchall()
        items = []
        for row in rows[:limit]:
            if collection == "pending":
                items.append({**self.open(row[4]), "id": row[1], "source_conversation": row[2], "source_message": row[3], "mode": row[5]})
            else:
                items.append({"id": row[1], "updated": row[3], "mode": row[4], "subject": self.open(row[2]).get("request", {}).get("prediction", {}).get("subject")})
        return {"items": items, "next_before": rows[limit - 1][0] if len(rows) > limit else None}

    def _entry_page(self, owner, mode, before, limit, query, kind):
        terms = normalize("NFKC", query).casefold().split()
        where = ["owner=?", "rowid<?"]
        params = [owner, before]
        if mode is not None:
            where.append("mode=?")
            params.append(mode)
        if kind:
            where.append("kind=?")
            params.append(kind)
        sql = "SELECT rowid,body,mode FROM memory_vectors WHERE " + " AND ".join(where) + " ORDER BY rowid DESC"
        if not terms:
            sql += " LIMIT ?"
            params.append(limit + 1)
        items, cursor = [], None
        with self.store.db() as con:
            for rowid, body, scope in con.execute(sql, params):
                item = self.open(body)
                if terms:
                    fields = [item.get(key) for key in ("content", "subject", "data_version")]
                    fields.extend(item.get("tags") or [])
                    searchable = normalize("NFKC", " ".join(value for value in fields if isinstance(value, str))).casefold()
                    if not all(term in searchable for term in terms):
                        continue
                if len(items) == limit:
                    return {"items": items, "next_before": cursor}
                items.append({**item, "mode": scope})
                cursor = rowid
        return {"items": items, "next_before": None}

    def entry_source(self, owner, mid, mode):
        with self.store.db() as con:
            row = con.execute("SELECT body,mode FROM memory_vectors WHERE owner=? AND id=?", (owner, mid)).fetchone()
            if row is None:
                raise ServiceError("NOT_FOUND", "记忆来源不可用")
            require_mode(row[1], mode)
            item = self.open(row[0])
            cid, seq = item.get("source_conversation"), item.get("source_message")
            source = con.execute("""SELECT t.body FROM conversation_turns t JOIN conversations c ON c.id=t.conversation
                WHERE c.owner=? AND c.mode=? AND c.id=? AND t.seq=?""", (owner, row[1], cid, seq)).fetchone()
        if source is None:
            raise ServiceError("NOT_FOUND", "原会话或来源消息已不可用")
        turn = self.open(source[0])
        return {"source_conversation": cid, "source_message": seq, "message": turn.get("message", "")}

    def pending(self, owner, mode=None):
        with self.store.db() as con:
            rows = con.execute("SELECT id,conversation,turn,body,mode FROM memory_pending WHERE owner=? AND (? IS NULL OR mode=?) ORDER BY rowid LIMIT 100",
                               (owner, mode, mode)).fetchall()
        return [{"id": pid, "source_conversation": cid, "source_message": seq, "mode": scope, **self.open(body)} for pid, cid, seq, body, scope in rows]

    def conversation(self, owner, cid, before=2**63 - 1, limit=20, mode=None):
        if type(before) is not int or not 0 <= before <= 2**63 - 1 or type(limit) is not int or not 1 <= limit <= 100:
            raise ServiceError("INVALID_INPUT", "历史分页参数无效")
        with self.store.db() as con:
            body, scope = self._conversation_row(con, owner, cid, mode)
            rows = con.execute("SELECT seq,body FROM conversation_turns WHERE conversation=? AND seq<? ORDER BY seq DESC LIMIT ?", (cid, before, limit + 1)).fetchall()
        state = self.open(body)
        more = len(rows) > limit
        rows = rows[:limit]
        return {"id": cid, "mode": scope, "task": state.get("task"), "summary": state.get("summary", []),
                "next_before": rows[-1][0] if more else None,
                "completed_step": state.get("checkpoint", {}).get("completed_step"),
                "messages": [{"seq": seq, **self.open(body)} for seq, body in reversed(rows)]}

    def export_conversation(self, owner, cid, mode=None):
        result = self.conversation(owner, cid, limit=100, mode=mode)
        messages = result["messages"]
        while result["next_before"] is not None:
            result = self.conversation(owner, cid, result["next_before"], 100, mode)
            messages = result["messages"] + messages
        return {"id": cid, "mode": result["mode"], "messages": messages}

    def revoke(self, owner):
        with self.store.db() as con:
            tasks = con.execute("SELECT t.body FROM tasks t JOIN memory_tasks m ON m.task=t.id WHERE m.owner=?", (owner,)).fetchall()
            if any(json.loads(r[0])["status"]["state"] in ("submitted", "working") for r in tasks):
                raise ServiceError("BUSY", "请先取消或等待所有私人任务完成", True)
            con.execute("UPDATE memory_owners SET token_hash=? WHERE id=?", (uuid.uuid4().hex, owner))
        return {"status": "revoked"}

    def delete_conversation(self, owner, cid, mode=STANDARD):
        if self.flow_for(owner, cid):
            raise ServiceError("FORBIDDEN", "流程会话由流程对话工作台管理")
        state = self.state(owner, cid, mode)
        if state.get("task") and self.store.task(state["task"])["status"]["state"] in ("submitted", "working"):
            raise ServiceError("BUSY", "请先取消会话任务", True)
        with self.store.db() as con:
            con.execute("DELETE FROM memory_pending WHERE owner=? AND conversation=?", (owner, cid))
            con.execute("DELETE FROM conversation_turns WHERE conversation=?", (cid,))
            con.execute("DELETE FROM conversations WHERE owner=? AND id=?", (owner, cid))
        # Keep task ownership bindings: deleting history must not expose private reports.
        return {"status": "deleted"}

    def delete_task(self, tid):
        with self.store.db() as con:
            binding = con.execute("SELECT owner,conversation FROM memory_tasks WHERE task=?", (tid,)).fetchone()
            if binding:
                owner, cid = binding
                row = con.execute("SELECT state FROM conversations WHERE id=? AND owner=?", (cid, owner)).fetchone()
                if row:
                    state = self.open(row[0])
                    if state.get("task") == tid:
                        state.pop("task")
                        con.execute("UPDATE conversations SET state=? WHERE id=?", (self.seal(state), cid))
                    for seq, body in con.execute("SELECT seq,body FROM conversation_turns WHERE conversation=?", (cid,)).fetchall():
                        turn = self.open(body)
                        if turn.get("task") == tid:
                            turn.pop("task")
                            con.execute("UPDATE conversation_turns SET body=? WHERE seq=?", (self.seal(turn), seq))
            con.execute("DELETE FROM task_events WHERE task_id=?", (tid,))
            con.execute("DELETE FROM workflow_llm_turns WHERE task=?", (tid,))
            con.execute("DELETE FROM memory_tasks WHERE task=?", (tid,))
            con.execute("DELETE FROM tasks WHERE id=?", (tid,))

    def update(self, owner, mid, raw, mode=STANDARD):
        try:
            value = MemoryEntry.model_validate(raw).model_dump()
        except ValidationError:
            raise ServiceError("INVALID_INPUT", "记忆字段无效") from None
        with self.store.db() as con:
            row = con.execute("SELECT body,mode FROM memory_vectors WHERE owner=? AND id=?", (owner, mid)).fetchone()
            if not row:
                raise ServiceError("NOT_FOUND", "记忆不存在")
            require_mode(row[1], mode)
            old = self.open(row[0])
            workflow = self._flow(con, owner, old.get("source_conversation"))
            self._discard_replaced_pending(con, owner, mode, workflow, entry_identity(old)[0], entry_identity(value)[0])
            return self._write_vector(con, owner, {**old, **value}, mid=mid, mode=mode)

    def delete(self, owner, mid, mode=STANDARD):
        with self.store.db() as con:
            row = con.execute("SELECT dedup,mode,body FROM memory_vectors WHERE owner=? AND id=?", (owner, mid)).fetchone()
            if not row:
                raise ServiceError("NOT_FOUND", "记忆不存在")
            require_mode(row[1], mode)
            workflow = self._flow(con, owner, self.open(row[2]).get("source_conversation"))
            self._discard_replaced_pending(con, owner, mode, workflow, row[0].rsplit(":", 1)[-1])
            con.execute("DELETE FROM memory_vectors WHERE owner=? AND id=?", (owner, mid))

    def _discard_replaced_pending(self, con, owner, mode, workflow, *identities):
        rows = con.execute("""SELECT p.id,p.body FROM memory_pending p LEFT JOIN workflow_conversations w
            ON w.owner=p.owner AND w.conversation=p.conversation WHERE p.owner=? AND p.mode=? AND w.workflow IS ?""",
                           (owner, mode, workflow)).fetchall()
        for pid, body in rows:
            if entry_identity(self.open(body))[0] in identities:
                con.execute("DELETE FROM memory_pending WHERE id=?", (pid,))

    def flush(self, owner, cid, mode=STANDARD):
        with self.store.db() as con:
            pending = con.execute("SELECT id,turn,body FROM memory_pending WHERE owner=? AND conversation=? AND mode=? ORDER BY rowid", (owner, cid, mode)).fetchall()
            saved = 0
            for pid, seq, body in pending:
                item = self._write_vector(con, owner, {**self.open(body), "source_conversation": cid, "source_message": seq}, mode=mode)
                saved += item is not None
                con.execute("DELETE FROM memory_pending WHERE id=?", (pid,))
            return saved

    def recall(self, owner, request):
        p = request["prediction"]
        subject = p["subject"]
        dates = set(re.findall(r"\b\d{4}-\d{2}-\d{2}\b", request.get("message", "")))
        query = vector(" ".join([subject, request.get("message", ""), request["goal"], "报告 格式 风险 预测", *request.get("constraints", [])]))
        scored = []
        with self.store.db() as con:
            workflows = dict(con.execute("SELECT conversation,workflow FROM workflow_conversations WHERE owner=?", (owner,)))
            selected = workflows.get(request.get("conversation_id"))
            rows = con.execute("""SELECT body,vector FROM memory_vectors
                WHERE owner=? AND mode=? AND kind IN ('user_statement','preference','watchlist','constraint','prediction','inference')
                AND (expires IS NULL OR expires>?)""", (owner, request.get("_mode", STANDARD), utcnow().isoformat())).fetchall()
        for body, features in rows:
            item = self.open(body)
            if workflows.get(item.get("source_conversation")) != selected:
                continue
            if not item["confirmed"] or item["subject"] not in (None, subject):
                continue
            historical = item["kind"] in ("prediction", "inference")
            if historical and instant(item["applies_at"]) > utcnow():
                continue
            if historical and dates and item["applies_at"][:10] not in dates:
                continue
            similarity = sum(query.get(key, 0) * weight for key, weight in self.open(features).items())
            if similarity < .08 and item["subject"] != subject and not item["report_format"]:
                continue
            score = similarity + .3 * (item["subject"] == subject) + .03 * item["importance"]
            if historical and dates:
                score += .2
            scored.append((score, item))
        return [item for _, item in sorted(scored, key=lambda pair: (pair[0], pair[1]["recorded_at"]), reverse=True)[:5]]

    def context(self, owner, cid, request, size, progress):
        config = self.settings(owner)
        mode = request.get("_mode", STANDARD)
        state = self.state(owner, cid, mode)
        failed = False
        if config["enabled"]:
            try:
                saved = self.flush(owner, cid, mode)
                if saved and progress:
                    progress.emit("memory", label=f"已保存 {saved} 条长期记忆")
            except (sqlite3.Error, OSError, RuntimeError, ServiceError):
                failed = True
                if progress:
                    progress.emit("memory", label="向量写入失败，保留源消息与待写记录", code="MEMORY_WRITE_PENDING")
        with self.store.db() as con:
            rows = con.execute("SELECT seq,body FROM conversation_turns WHERE conversation=? AND seq>? ORDER BY seq",
                               (cid, state.get("compacted_through", 0))).fetchall()
        turns = [(seq, self.open(body)) for seq, body in rows]
        # The current task already carries the latest validated prediction.
        recent = [{"seq": seq, "message": turn["message"], "constraints": turn["constraints"], "goal": turn["goal"],
                   "subject": turn["prediction"]["subject"]} for seq, turn in turns]
        summary = state.get("summary", [])
        recalled = self.recall(owner, request) if config["enabled"] else []
        estimated = size + len(encoded([summary, recent, recalled, request.get("constraints", [])]))
        if estimated >= config["context_bytes"] and len(turns) > config["recent_turns"] and not failed:
            trim = len(turns) - config["recent_turns"]
            for seq, turn in turns[:trim]:
                p = turn["prediction"]
                previous = self.store.task(turn["task"]) if turn.get("task") else {"status": {"state": "deleted"}}
                steps = {event["step"]: event["status"] for event in self.store.events(turn["task"])
                         if event["kind"] == "step"} if turn.get("task") else {}
                analysis = next((part.get("data", {}).get("analysis", {}) for a in previous.get("artifacts", []) for part in a.get("parts", [])), {})
                requirements = [s.strip() for s in re.split(r"[。！？\n]", turn["message"])
                                if 0 < len(s.strip()) <= 240 and re.search(r"请|必须|不要|只|限制|周期|only|must", s, re.I)]
                summary.append({"source_message": seq, "goal": turn["goal"], "constraints": turn["constraints"],
                                "requirements": requirements[:4],
                                "prediction": {key: p[key] for key in ("subject", "prediction_id", "generated_at", "horizon", "model_version", "value", "value_unit") if key in p},
                                "facts": [{k: f[k] for k in ("id", "value", "unit", "source", "observed_at")} for f in analysis.get("facts", [])[:4]],
                                "task_status": previous["status"]["state"],
                                "steps": steps,
                                "open_issues": analysis.get("limitations", [])[:3],
                                "next": "复核已保存报告并按本轮要求继续" if previous["status"]["state"] == "completed" else "检查未完成步骤"})
            summary = summary[-6:]
            while summary and len(encoded(summary)) > 4000:
                summary.pop(0)
            state.update(summary=summary, compacted_through=turns[trim - 1][0])
            self.save(owner, cid, state)
            recent = recent[trim:]
            if progress:
                progress.emit("memory", label=f"已压缩 {trim} 轮早期对话，保留精确预测字段与用户约束")
        data = {"summary": summary, "recent": recent, "recalled": recalled, "constraints": request.get("constraints", [])}
        if size + len(encoded(data)) > 14500:
            if failed:
                raise ServiceError("MEMORY_WRITE_PENDING", "待写原文超过模型上下文上限，已保存供恢复")
            while data["recalled"] and size + len(encoded(data)) > 14500:
                data["recalled"].pop()
            while data["summary"] and size + len(encoded(data)) > 14500:
                data["summary"] = data["summary"][1:]
            if size + len(encoded(data)) > 14500:
                raise ServiceError("CONTEXT_LIMIT", "当前输入与保留轮次超过模型上下文上限")
        if data["recalled"] and progress:
            detail = "，包括报告格式偏好" if any(item["report_format"] for item in data["recalled"]) else ""
            progress.emit("memory", label=f"已召回 {len(data['recalled'])} 条相关记忆{detail}",
                          types=sorted({item["kind"] for item in data["recalled"]}))
        return data
