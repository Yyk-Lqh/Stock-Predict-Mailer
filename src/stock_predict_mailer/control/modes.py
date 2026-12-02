"""Ownership of console conversations, runs and derived memory."""
import json

from ..agent_service.contracts import ServiceError

STANDARD = "standard"
PROFESSIONAL = "professional"
LEGACY = "legacy"
MODES = (STANDARD, PROFESSIONAL)
TASK_MODE_SQL = """CASE
    WHEN json_extract(t.body,'$.metadata.mode') IN ('standard','professional','legacy')
        THEN json_extract(t.body,'$.metadata.mode')
    WHEN json_type(t.body,'$.metadata.workflow')='object' THEN 'professional'
    WHEN json_type(t.body,'$.metadata.request')='object' THEN 'standard'
    ELSE 'legacy' END"""


def require_mode(actual, expected):
    if expected is not None and actual != expected:
        raise ServiceError("FORBIDDEN", "资源属于其他模式")


def task_mode(task):
    meta = task.get("metadata") or {}
    mode = meta.get("mode")
    if mode in (*MODES, LEGACY):
        return mode
    if isinstance(meta.get("workflow"), dict):
        return PROFESSIONAL
    return STANDARD if isinstance(meta.get("request"), dict) else LEGACY


def with_task_mode(task):
    return {**task, "metadata": {**(task.get("metadata") or {}), "mode": task_mode(task)}}


def migrate(con, open_memory):
    """Only assign old conversations when their recorded runs agree."""
    con.execute("BEGIN IMMEDIATE")
    for table in ("conversations", "memory_pending", "memory_vectors"):
        if "mode" not in {column[1] for column in con.execute(f"PRAGMA table_info({table})")}:
            con.execute(f"ALTER TABLE {table} ADD COLUMN mode TEXT")
    old_tasks = {}
    for tid, raw in con.execute("SELECT id,body FROM tasks WHERE json_valid(body) AND json_extract(body,'$.metadata.mode') IS NULL"):
        old_tasks[tid] = json.loads(raw)
    def recover_mode(tid, task):
        seen = set()
        while tid not in seen:
            seen.add(tid)
            mode = task_mode(task)
            parent = task.get("contextId")
            if mode != LEGACY or not parent:
                return mode
            tid = parent
            if tid in old_tasks:
                task = old_tasks[tid]
            else:
                row = con.execute("SELECT body FROM tasks WHERE id=? AND json_valid(body)", (tid,)).fetchone()
                if row is None:
                    break
                task = json.loads(row[0])
        return LEGACY

    for tid, task in old_tasks.items():
        migrated = with_task_mode(task)
        migrated["metadata"]["mode"] = recover_mode(tid, task)
        con.execute("UPDATE tasks SET body=? WHERE id=?", (json.dumps(migrated, ensure_ascii=False), tid))
    con.execute("""
        INSERT OR IGNORE INTO memory_tasks(task, owner, conversation)
        SELECT t.id, m.owner, m.conversation
        FROM tasks t JOIN memory_tasks m ON m.task=json_extract(t.body,'$.contextId')
        WHERE t.id<>m.task
    """)
    for (cid,) in con.execute("SELECT id FROM conversations WHERE mode IS NULL").fetchall():
        modes = {row[0] for row in con.execute("""
            SELECT DISTINCT json_extract(t.body,'$.metadata.mode')
            FROM memory_tasks m JOIN tasks t ON t.id=m.task
            WHERE m.conversation=? AND json_valid(t.body) AND json_extract(t.body,'$.contextId')=t.id
            AND json_extract(t.body,'$.metadata.workflow.debug') IS NULL
        """, (cid,))}
        bound = con.execute("SELECT 1 FROM workflow_conversations WHERE conversation=?", (cid,)).fetchone()
        if bound:
            mode = PROFESSIONAL if modes <= {PROFESSIONAL} else LEGACY
        else:
            mode = modes.pop() if len(modes) == 1 else LEGACY
        con.execute("UPDATE conversations SET mode=? WHERE id=?", (mode or LEGACY, cid))
    def source_mode(cid, seq):
        if seq is not None:
            turn = con.execute("SELECT body FROM conversation_turns WHERE seq=? AND conversation=?", (seq, cid)).fetchone()
            if turn:
                row = con.execute("SELECT body FROM tasks WHERE id=? AND json_valid(body)",
                                  (open_memory(turn[0]).get("task"),)).fetchone()
                if row:
                    return task_mode(json.loads(row[0]))
        row = con.execute("SELECT mode FROM conversations WHERE id=?", (cid,)).fetchone()
        return row[0] if row else LEGACY

    for mid, cid, seq in con.execute("SELECT id,conversation,turn FROM memory_pending WHERE mode IS NULL").fetchall():
        con.execute("UPDATE memory_pending SET mode=? WHERE id=?", (source_mode(cid, seq), mid))
    for mid, dedup, body in con.execute("SELECT id,dedup,body FROM memory_vectors WHERE mode IS NULL").fetchall():
        entry = open_memory(body)
        mode = source_mode(entry.get("source_conversation"), entry.get("source_message"))
        con.execute("UPDATE memory_vectors SET mode=?,dedup=? WHERE id=?", (mode, f"{mode}:{dedup}", mid))
