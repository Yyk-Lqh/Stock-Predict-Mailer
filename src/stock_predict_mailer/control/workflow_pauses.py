"""Durable, encrypted checkpoints for a variable workflow awaiting human input."""
from __future__ import annotations

import json
from dataclasses import dataclass, replace

from cryptography.fernet import InvalidToken

from ..agent_service.contracts import ServiceError, utcnow


@dataclass(frozen=True)
class PendingInput:
    task: str
    request_id: str
    node: str
    expires: float
    checkpoint: bytes
    response: bytes | None


class WorkflowPauses:
    _columns = "task,request_id,node,expires,checkpoint,response"

    def __init__(self, store):
        self.store = store
        with store.db() as con:
            con.execute("""CREATE TABLE IF NOT EXISTS workflow_pauses (
                task TEXT PRIMARY KEY, request_id TEXT NOT NULL, node TEXT NOT NULL,
                expires REAL NOT NULL, checkpoint BLOB NOT NULL, response BLOB)""")
            con.execute("""DELETE FROM workflow_pauses WHERE NOT EXISTS (
                SELECT 1 FROM tasks WHERE tasks.id=workflow_pauses.task
                AND CASE WHEN json_valid(tasks.body) THEN json_extract(tasks.body,'$.status.state') END
                    IN ('submitted','working'))""")

    def _seal(self, value):
        return self.store.cipher.encrypt(json.dumps(value, ensure_ascii=False, allow_nan=False).encode())

    def _open(self, value):
        try:
            return json.loads(self.store.cipher.decrypt(value))
        except (InvalidToken, ValueError, TypeError):
            raise ServiceError("WORKFLOW_CHECKPOINT_INVALID", "人工介入检查点无法读取") from None

    @staticmethod
    def _event(con, tid, when, **event):
        con.execute("INSERT INTO task_events(task_id,body) VALUES (?,?)", (
            tid, json.dumps({"kind": "step", "timestamp": when, **event}, ensure_ascii=False)))

    def get(self, tid):
        with self.store.db() as con:
            row = con.execute(f"SELECT {self._columns} FROM workflow_pauses WHERE task=?", (tid,)).fetchone()
        return PendingInput(*row) if row else None

    def ids(self):
        with self.store.db() as con:
            return {tid for (tid,) in con.execute("SELECT task FROM workflow_pauses")}

    def expired(self, now):
        with self.store.db() as con:
            return [PendingInput(*row) for row in con.execute(
                f"SELECT {self._columns} FROM workflow_pauses WHERE response IS NULL AND expires<=?", (now,))]

    def ready(self):
        with self.store.db() as con:
            return [PendingInput(*row) for row in con.execute(
                f"SELECT {self._columns} FROM workflow_pauses WHERE response IS NOT NULL")]

    def park(self, tid, request_id, node, label, config, checkpoint, now):
        deadline = now.timestamp() + config["wait_seconds"]
        form = {"actions": config["actions"], "prompt": config["prompt"]} if "actions" in config else {}
        dialog = {"dialog": config["dialog"]} if "dialog" in config else {}
        sealed = self._seal({"version": 1, **checkpoint, "paused_at": now.timestamp(), "fields": config["fields"], **form, **dialog})
        with self.store.db() as con:
            con.execute("INSERT INTO workflow_pauses VALUES (?,?,?,?,?,NULL)", (tid, request_id, node, deadline, sealed))
            self._event(con, tid, now.isoformat(), step=node, label=label, status="needs_input", request_id=request_id,
                        prompt=config["prompt"], fields=config["fields"], wait_seconds=config["wait_seconds"],
                        **({"actions": form["actions"]} if form else {}), **dialog,
                        expires_at=deadline)

    def checkpoint(self, pending):
        value = self._open(pending.checkpoint)
        if not isinstance(value, dict) or value.get("version") != 1:
            raise ServiceError("WORKFLOW_CHECKPOINT_INVALID", "人工介入检查点版本不受支持")
        return value

    def response(self, pending):
        return self._open(pending.response)

    def accept(self, pending, values, now):
        response = self._seal(values)
        with self.store.db() as con:
            changed = con.execute("""UPDATE workflow_pauses SET response=?
                WHERE task=? AND request_id=? AND response IS NULL AND expires>?""",
                                  (response, pending.task, pending.request_id, now)).rowcount
        if not changed:
            raise ServiceError("WORKFLOW_CONFLICT", "此节点已处理或本次运行已停止", True)
        return replace(pending, response=response)

    def timeout(self, pending, now):
        response = self._seal({"@action": "timeout"})
        with self.store.db() as con:
            changed = con.execute("""UPDATE workflow_pauses SET response=?
                WHERE task=? AND request_id=? AND response IS NULL AND expires<=?""",
                                  (response, pending.task, pending.request_id, now)).rowcount
        return replace(pending, response=response) if changed else None

    def claim(self, pending):
        with self.store.db() as con:
            return bool(con.execute("DELETE FROM workflow_pauses WHERE task=? AND request_id=? AND response IS NOT NULL",
                                    (pending.task, pending.request_id)).rowcount)

    def finish(self, pending, task, state, error=None):
        now = utcnow().isoformat()
        timing_out = bool(error and error.code == "WORKFLOW_INPUT_TIMEOUT")
        with self.store.db() as con:
            removed = con.execute("""DELETE FROM workflow_pauses WHERE task=? AND request_id=?
                AND (?=0 OR response IS NULL)""", (pending.task, pending.request_id, timing_out)).rowcount
            if not removed:
                return task
            task["status"] = {"state": state, "timestamp": now}
            metadata = task["metadata"]
            if error:
                metadata["error"] = error.as_dict()["error"]
            node = next(item["data"] for item in metadata["workflow"]["graph"]["nodes"] if item["id"] == pending.node)
            con.execute("UPDATE tasks SET body=? WHERE id=?", (json.dumps(task, ensure_ascii=False), pending.task))
            self._event(con, pending.task, now, step=pending.node, label=node["label"], status=state,
                        code=error.code if error else "CANCELLED")
        return task
