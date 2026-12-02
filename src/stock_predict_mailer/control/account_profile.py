"""Personal presentation for the existing local memory identity."""
import unicodedata

from ..agent_service.contracts import ServiceError
from .images import image_value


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
