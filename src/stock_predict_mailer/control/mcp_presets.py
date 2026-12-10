"""Create ungranted MCP profiles from project-owned connection templates."""
import sys
from pathlib import Path

from ..agent_service.contracts import ServiceError

FINANCE_ARGS = ["-I", "-m", "mcp_server.finance_context"]


def _finance_file(value):
    from mcp_server.finance_context import load_data

    if not isinstance(value, str) or not value.strip() or len(value) > 2000 or any(ch in value for ch in "\r\n\x00"):
        raise ServiceError("INVALID_INPUT", "请填写本机 JSON 文件的绝对路径")
    path = Path(value.strip())
    if not path.is_absolute() or str(path).startswith(("\\\\", "//")) or path.suffix.lower() != ".json":
        raise ServiceError("INVALID_INPUT", "请填写本机 JSON 文件的绝对路径")
    try:
        path = path.resolve(strict=True)
        if str(path).startswith(("\\\\", "//")) or not path.is_file():
            raise OSError()
        load_data(path)
    except (OSError, RuntimeError):
        raise ServiceError("FINANCE_SOURCE_FILE", "无法读取本机资料文件，请检查路径和读取权限") from None
    except ValueError:
        raise ServiceError("FINANCE_SOURCE_FORMAT", "资料文件格式无效，请按 JSON 模板检查字段、时间和数值，文件须在 1 MiB 内") from None
    return path


def create_local_finance(store, raw):
    source = raw.get("source")
    if source == "demo" and set(raw) == {"source"}:
        args = [*FINANCE_ARGS, "--demo"]
        name = "本地金融资料（示例）"
    elif source == "file" and set(raw) == {"source", "path"}:
        path = _finance_file(raw["path"])
        args = [*FINANCE_ARGS, "--data", str(path)]
        name = f"本地金融资料 · {path.stem}"[:100]
    else:
        raise ServiceError("INVALID_INPUT", "请选择合成示例或一个本机 JSON 文件")
    with store.lock:
        for profile in store.list("mcp"):
            if (profile["transport"] == "stdio" and profile["command"] == sys.executable and profile["args"] == args
                    and not profile["env_keys"]):
                return profile, False
        profile = store.put("mcp", {"name": name, "transport": "stdio", "command": sys.executable,
                                    "args": args, "timeout_seconds": 30})
        return profile, True
