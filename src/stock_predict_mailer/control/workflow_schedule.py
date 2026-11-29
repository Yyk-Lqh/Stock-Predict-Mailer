"""Persist daily workflow admission and run due versions through the task engine."""

import re
import sqlite3
import threading
from datetime import UTC, datetime, time, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from ..agent_service.analysis import identity
from ..agent_service.contracts import ServiceError, utcnow
from . import workflow_entry

MAX_DELAY = 15 * 60


def validate(config):
    if (not isinstance(config, dict) or set(config) - {"time", "timezone", "message", "knowledge_scope"}
            or not isinstance(config.get("time"), str) or not re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", config["time"], re.ASCII)
            or not isinstance(config.get("message", ""), str) or len(config.get("message", "")) > 4000
            or config.get("knowledge_scope", "local") not in ("local", "private")):
        raise ServiceError("INVALID_WORKFLOW", "定时入口需要每日时刻、时区以及最多 4000 字的触发消息")
    zone = config.get("timezone")
    if not isinstance(zone, str) or not 1 <= len(zone) <= 80:
        raise ServiceError("INVALID_WORKFLOW", "请输入有效的 IANA 时区")
    try:
        ZoneInfo(zone)
    except (ValueError, ZoneInfoNotFoundError):
        raise ServiceError("INVALID_WORKFLOW", "请输入有效的 IANA 时区") from None


def next_slot(config, after):
    """Choose the first daily occurrence after this timestamp, once per local date."""
    zone = ZoneInfo(config["timezone"])
    local_date = datetime.fromtimestamp(after, zone).date()
    local_time = time.fromisoformat(config["time"])
    for offset in range(3):
        local = datetime.combine(local_date + timedelta(days=offset), local_time)
        instant = local.replace(tzinfo=zone, fold=0).timestamp()
        if instant > after and datetime.fromtimestamp(instant, zone).replace(tzinfo=None) == local:
            return instant
    raise ServiceError("INVALID_WORKFLOW", "无法计算下一次定时执行时间")


def recorded_time(timestamp):
    return datetime.fromtimestamp(timestamp, UTC).isoformat() if timestamp is not None else None


class WorkflowSchedule:
    def __init__(self, chat):
        self.chat = chat
        self.engine = chat.engine
        self.store = chat.store
        self.stop = threading.Event()
        self.worker = threading.Thread(target=self.run, name="workflow-schedules", daemon=True)

    def run(self):
        while not self.stop.wait(1):
            try:
                self.engine.maintain_workflow_inputs()
                self.tick()
            except sqlite3.OperationalError:
                # Leave the slot due so the next tick can retry the same admission key.
                continue

    def close(self):
        self.stop.set()
        if self.worker.is_alive():
            self.worker.join()

    def status(self, owner, flow_id):
        self.chat.get(owner, flow_id)
        with self.store.db() as con:
            row = con.execute("""SELECT revision,next_at,last_at,last_status,last_task,last_error
                FROM workflow_schedules WHERE owner=? AND flow=?""", (owner, flow_id)).fetchone()
        if not row:
            return {"enabled": False}
        version, next_at, last, status, task, error = row
        return {"enabled": next_at is not None, "revision": version, "next_at": recorded_time(next_at),
                "last_at": recorded_time(last), "last_status": status, "last_task": task, "last_error": error}

    def set(self, owner, flow_id, raw, *, now=None):
        if set(raw) != {"enabled", "revision"} or type(raw["enabled"]) is not bool or not isinstance(raw["revision"], str):
            raise ServiceError("INVALID_INPUT", "启停需要明确的状态与当前流程版本")
        with self.engine.lock:
            flow = self.chat.current(owner, flow_id, raw["revision"])
            if raw["enabled"]:
                config = self.chat.validate_trigger(owner, flow, "schedule")
                scheduled = next_slot(config, utcnow().timestamp() if now is None else now)
                with self.store.db() as con:
                    con.execute("""INSERT INTO workflow_schedules(owner,flow,revision,next_at) VALUES (?,?,?,?)
                        ON CONFLICT(owner,flow) DO UPDATE SET revision=excluded.revision,next_at=excluded.next_at
                        WHERE workflow_schedules.revision!=excluded.revision OR workflow_schedules.next_at IS NULL""",
                                (owner, flow_id, flow["revision"], scheduled))
                    con.execute("UPDATE workflow_webhooks SET enabled=0 WHERE owner=? AND flow=?", (owner, flow_id))
                    con.execute("UPDATE workflow_integrations SET enabled=0 WHERE owner=? AND flow=?", (owner, flow_id))
            else:
                with self.store.db() as con:
                    con.execute("UPDATE workflow_schedules SET next_at=NULL WHERE owner=? AND flow=?", (owner, flow_id))
            return self.status(owner, flow_id)

    def test(self, owner, flow_id, raw):
        if (set(raw) != {"revision", "key"} or not isinstance(raw["revision"], str)
                or not isinstance(raw["key"], str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", raw["key"])):
            raise ServiceError("INVALID_INPUT", "测试需要当前流程版本与提交标识")
        with self.engine.lock:
            flow = self.chat.current(owner, flow_id, raw["revision"])
            self.chat.validate_trigger(owner, flow, "schedule")
            return self.submit(owner, flow, identity(["schedule_test", raw["key"]]), {"kind": "schedule_test"})

    def submit(self, owner, flow, key, trigger):
        config = workflow_entry.config(flow["graph"], "schedule")
        return self.chat.submit(owner, flow["id"], {"revision": flow["revision"], "key": key,
                                "message": config.get("message", ""), "parameters": {}},
                                trigger=trigger, knowledge_owner=workflow_entry.knowledge_owner(owner, config, default="local"))

    def tick(self, now=None):
        now = utcnow().timestamp() if now is None else now
        with self.store.db() as con:
            due = con.execute("""SELECT s.owner,s.flow,s.revision,s.next_at FROM workflow_schedules s
                JOIN memory_owners m ON m.id=s.owner WHERE s.next_at<=? ORDER BY s.next_at LIMIT 16""", (now,)).fetchall()
        for item in due:
            if self.stop.is_set():
                return
            self.fire(*item, now)

    def fire(self, owner, flow_id, revision, scheduled, now):
        with self.engine.lock:
            with self.store.db() as con:
                current = con.execute("SELECT revision,next_at FROM workflow_schedules WHERE owner=? AND flow=?",
                                      (owner, flow_id)).fetchone()
            if current != (revision, scheduled):
                return
            task, error, next_at = None, None, None
            status = "missed" if now - scheduled > MAX_DELAY else "submitted"
            try:
                flow = self.chat.get(owner, flow_id, revision)
                config = workflow_entry.config(flow["graph"], "schedule")
                validate(config)
                next_at = next_slot(config, now)
                if status != "missed":
                    key = identity(["schedule", flow_id, revision, scheduled])
                    result = self.submit(owner, flow, key, {"kind": "schedule", "scheduled_at": recorded_time(scheduled)})
                    task = result["id"]
            except ServiceError as exc:
                if exc.code in ("BUSY", "SERVICE_STOPPING"):
                    return
                status, error = "failed", exc.message
            with self.store.db() as con:
                con.execute("""UPDATE workflow_schedules SET next_at=?,last_at=?,last_status=?,last_task=?,last_error=?
                    WHERE owner=? AND flow=?""", (next_at, scheduled, status, task, error, owner, flow_id))
