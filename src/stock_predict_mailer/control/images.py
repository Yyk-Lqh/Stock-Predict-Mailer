"""Validation shared by the console's image uploads."""
from base64 import b64decode

from ..agent_service.contracts import ServiceError

IMAGE_LIMIT = 512 * 1024
IMAGE_TYPES = {
    "image/png": b"\x89PNG\r\n\x1a\n",
    "image/jpeg": b"\xff\xd8\xff",
    "image/webp": b"RIFF",
}


def image_value(raw, *, label):
    if raw is None:
        return None
    if not isinstance(raw, dict) or set(raw) != {"mime", "data"}:
        raise ServiceError("INVALID_INPUT", f"{label}需要 mime 和 base64 data")
    mime, encoded = raw["mime"], raw["data"]
    if (not isinstance(mime, str) or mime not in IMAGE_TYPES
            or not isinstance(encoded, str) or len(encoded) > IMAGE_LIMIT * 2):
        raise ServiceError("INVALID_INPUT", "仅支持不超过 512 KiB 的 PNG、JPEG 或 WebP 图像")
    try:
        decoded = b64decode(encoded, validate=True)
    except ValueError:
        raise ServiceError("INVALID_INPUT", f"{label}不是有效的 base64 内容") from None
    if len(decoded) > IMAGE_LIMIT:
        raise ServiceError("INVALID_INPUT", f"{label}不能超过 512 KiB")
    if not decoded.startswith(IMAGE_TYPES[mime]) or (mime == "image/webp" and decoded[8:12] != b"WEBP"):
        raise ServiceError("INVALID_INPUT", f"{label}内容与声明格式不匹配")
    return {"mime": mime, "data": encoded}
