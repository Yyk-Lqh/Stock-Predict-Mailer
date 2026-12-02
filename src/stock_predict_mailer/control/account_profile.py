"""Personal presentation for the existing local memory identity."""
from ..agent_service.contracts import ServiceError
from .images import image_value


def profile(memory, owner, change=None):
    key = f"account_profile:{owner}"
    if change is not None:
        if set(change) != {"avatar"}:
            raise ServiceError("INVALID_INPUT", "个人资料只支持更新头像")
        avatar = image_value(change["avatar"], label="头像")
        with memory.store.db() as con:
            if avatar is None:
                con.execute("DELETE FROM state WHERE id=?", (key,))
            else:
                con.execute("INSERT INTO state(id,body) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body",
                            (key, memory.seal(avatar).decode()))
    else:
        with memory.store.db() as con:
            row = con.execute("SELECT body FROM state WHERE id=?", (key,)).fetchone()
        avatar = memory.open(row[0].encode()) if row else None
    return {"name": f"本机用户 · {owner[:8]}", "avatar": avatar}
