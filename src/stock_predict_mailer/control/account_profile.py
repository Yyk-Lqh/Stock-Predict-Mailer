"""Personal presentation for the existing local memory identity."""
import unicodedata
from datetime import date, timedelta

from ..agent_service.contracts import ServiceError
from .images import image_value
from .modes import TASK_MODE_SQL
from .task_records import ACTIVE, DAY, MAIN_RUN, STATE

ACTIVITY_DAYS = 28


def _name(value):
    if not isinstance(value, str) or any(unicodedata.category(char) in ("Cc", "Cs", "Zl", "Zp") for char in value):
        raise ServiceError("INVALID_INPUT", "显示名称必须为单行文字")
    value = value.strip()
    if len(value) > 40:
        raise ServiceError("INVALID_INPUT", "显示名称最多 40 个字符")
    return value


def profile(memory, owner, change=None):
    key = f"account_profile:{owner}"
    updates = {}
    if change is not None:
        if not isinstance(change, dict) or not change or set(change) - {"avatar", "name"}:
            raise ServiceError("INVALID_INPUT", "个人资料支持更新显示名称与头像")
        if "name" in change:
            updates["name"] = _name(change["name"])
        if "avatar" in change:
            updates["avatar"] = image_value(change["avatar"], label="头像")
    with memory.store.db() as con:
        if updates:
            con.execute("BEGIN IMMEDIATE")
        row = con.execute("SELECT body FROM state WHERE id=?", (key,)).fetchone()
        saved = memory.open(row[0].encode()) if row else {}
        if "mime" in saved and "data" in saved:
            saved = {"avatar": saved}
        saved.update(updates)
        if updates:
            if not any(saved.values()):
                con.execute("DELETE FROM state WHERE id=?", (key,))
            else:
                con.execute("INSERT INTO state(id,body) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body",
                            (key, memory.seal(saved).decode()))
    return {
        "name": saved.get("name") or f"本机用户 · {owner[:8]}",
        "custom_name": saved.get("name") or "",
        "avatar": saved.get("avatar"),
    }


def activity(store, owner, mode):
    with store.db() as con:
        today = date.fromisoformat(con.execute("SELECT date('now')").fetchone()[0])
        start = today - timedelta(days=ACTIVITY_DAYS - 1)
        rows = con.execute(f"""
            SELECT {DAY} AS day, {STATE}, count(*)
            FROM memory_tasks m JOIN tasks t ON t.id=m.task
            WHERE m.owner=? AND json_valid(t.body) AND {TASK_MODE_SQL}=?
              AND {MAIN_RUN}
              AND day BETWEEN ? AND ?
            GROUP BY day, {STATE}
        """, (owner, mode, start.isoformat(), today.isoformat())).fetchall()

    days = {(start + timedelta(days=offset)).isoformat(): 0 for offset in range(ACTIVITY_DAYS)}
    completed = running = 0
    for day, state, count in rows:
        days[day] += count
        if state == "completed":
            completed += count
        elif state in ACTIVE or state == "input-required":
            running += count
    return {
        "mode": mode,
        "completed": completed,
        "running": running,
        "days": [{"date": day, "count": count} for day, count in days.items()],
    }
