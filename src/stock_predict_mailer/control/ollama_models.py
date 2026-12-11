"""Loopback Ollama discovery and opt-in model profile imports."""

from urllib.parse import urlsplit

import httpx

from ..agent_service.contracts import ServiceError, decode

DEFAULT_URL = "http://127.0.0.1:11434"
PROBE_CAPABILITIES = {"stream", "stream_usage", "json_schema", "tool_calls", "image_url", "reasoning_content"}


def loopback_url(value):
    try:
        url = urlsplit(value)
        if (url.scheme not in ("http", "https") or url.hostname not in ("127.0.0.1", "::1", "localhost")
                or url.username is not None or url.password is not None or url.path.rstrip("/") not in ("", "/v1")
                or url.query or url.fragment or url.port == 0):
            raise ValueError()
    except (TypeError, ValueError):
        raise ValueError("Ollama 地址须为本机 HTTP 或 HTTPS 服务根地址") from None
    return f"{url.scheme}://{url.netloc}"


async def discover(value):
    try:
        root = loopback_url(value)
    except ValueError as exc:
        raise ServiceError("INVALID_CONFIG", str(exc)) from None
    try:
        async with httpx.AsyncClient(timeout=4, follow_redirects=False, trust_env=False) as client:
            async with client.stream("GET", root + "/api/tags") as response:
                if response.status_code != 200:
                    raise ServiceError("OLLAMA_UNAVAILABLE", "该地址未返回 Ollama 模型列表，请检查服务端口")
                body = bytearray()
                async for chunk in response.aiter_bytes():
                    body.extend(chunk)
                    if len(body) > 1024 * 1024:
                        raise ServiceError("INVALID_RESPONSE", "Ollama 模型目录超过 1 MiB")
        value = decode(bytes(body))
        models = value.get("models") if isinstance(value, dict) else None
        if not isinstance(models, list):
            raise ServiceError("INVALID_RESPONSE", "Ollama 模型目录格式无效")
    except httpx.TimeoutException:
        raise ServiceError("CALL_TIMEOUT", "本机 Ollama 获取模型列表超时", True) from None
    except httpx.HTTPError:
        raise ServiceError("OLLAMA_UNAVAILABLE", "无法连接本机 Ollama，请启动服务并检查地址", True) from None
    entries = {}
    for item in models:
        if not isinstance(item, dict):
            continue
        name = item.get("name") or item.get("model")
        if not isinstance(name, str) or not 0 < len(name) <= 200:
            continue
        details = item.get("details")
        family = details.get("family") if isinstance(details, dict) else None
        size = item.get("size")
        entries[name] = {"model": name, "family": family[:60] if isinstance(family, str) else None,
                         "size": size if type(size) is int and size >= 0 else None}
    return {"base_url": root, "models": sorted(entries.values(), key=lambda item: item["model"])[:200]}


async def install(store, raw):
    if set(raw) != {"base_url", "models"} or not isinstance(raw["models"], list) or not 1 <= len(raw["models"]) <= 20:
        raise ServiceError("INVALID_INPUT", "请选择 1 至 20 个 Ollama 模型")
    listing = await discover(raw["base_url"])
    available = {item["model"] for item in listing["models"]}
    profiles = {}
    for item in raw["models"]:
        if not isinstance(item, dict) or set(item) - {"model", "name", "workflow_capabilities"}:
            raise ServiceError("INVALID_INPUT", "无效的 Ollama 模型选择")
        model = item.get("model")
        if not isinstance(model, str) or model not in available:
            raise ServiceError("MODEL_NOT_FOUND", "所选模型已不在本机 Ollama 目录中")
        name = item.get("name", model)
        caps = item.get("workflow_capabilities", [])
        if (not isinstance(name, str) or not 1 <= len(name.strip()) <= 100 or not isinstance(caps, list)
                or any(not isinstance(cap, str) or cap not in PROBE_CAPABILITIES for cap in caps)
                or "stream_usage" in caps and "stream" not in caps):
            raise ServiceError("INVALID_CONFIG", "显示名称或待验证能力无效")
        profiles[model] = {"provider": "ollama", "base_url": listing["base_url"], "model": model, "name": name,
                           "workflow_capabilities": caps, "input_usd_per_million": 0.0, "output_usd_per_million": 0.0}
    with store.lock:
        existing = {item["model"]: item for item in store.list("models")
                    if item["provider"] == "ollama" and item["base_url"] == listing["base_url"]}
        return {"models": [existing.get(model) or store.put("models", value) for model, value in profiles.items()]}


async def test_connection(adapter, profile, settings, budget, prediction):
    """Use synthetic requests through the same adapter used by analysis and nodes."""
    from .orchestrator import validate_result

    pid = profile["id"]
    listing = await discover(profile["base_url"])
    names = {item["model"] for item in listing["models"]}
    if profile["model"] not in names and profile["model"] + ":latest" not in names:
        raise ServiceError("MODEL_NOT_FOUND", "本机 Ollama 未安装此模型，请重新发现")

    async def generate(prompt, output="text", **options):
        return await adapter.workflow_generate(pid, prompt, output, settings, budget, "test",
                                               rich=True, retry={"count": 0}, **options)

    reply = await generate("Reply with the word READY.")
    if not reply["text"].strip():
        raise ServiceError("INVALID_RESPONSE", "Ollama 未返回文本")

    checks = {"chat": {"status": "ok"}}
    verified = ["chat"]

    async def analysis():
        result = await adapter.generate(pid, "main", {"prediction": prediction, "facts": []}, settings, budget)
        validate_result(result, "main", prediction, [])

    async def check(capability, probe):
        try:
            await probe()
        except ServiceError as exc:
            checks[capability] = {"status": "failed", "code": exc.code, "message": exc.message}
        else:
            checks[capability] = {"status": "ok"}
            verified.append(capability)

    async def stream_probe():
        result = await generate("Reply with the word READY.", stream=True)
        if not result["text"].strip():
            raise ServiceError("INVALID_RESPONSE", "未收到流式文本")
        if "stream_usage" in declared and result["usage"]["total_tokens"] is not None:
            verified.append("stream_usage")
            checks["stream_usage"] = {"status": "ok"}

    async def schema_probe():
        schema = {"type": "object", "properties": {"ready": {"type": "boolean"}},
                  "required": ["ready"], "additionalProperties": False}
        result = await generate('Return {"ready":true}.', "json", schema=schema)
        if decode(result["text"].encode()) != {"ready": True}:
            raise ServiceError("INVALID_RESPONSE", "结果未通过结构化 Schema 探测")

    async def tool_probe():
        definition = {"type": "function", "function": {"name": "connection_probe", "description": "Test function",
                                                       "parameters": {"type": "object", "properties": {}}}}
        result = await generate("Call the connection_probe tool now.", tool_definitions=[definition])
        calls = result["message"]["tool_calls"]
        if not isinstance(calls, list) or not any(isinstance(item, dict)
                and isinstance(item.get("function"), dict) and item["function"].get("name") == "connection_probe"
                for item in calls):
            raise ServiceError("INVALID_RESPONSE", "模型未返回工具调用协议")

    async def reasoning_probe():
        result = await generate("Think about 13 times 17 before giving your answer.", separate=True)
        if not result["reasoning_content"].strip():
            raise ServiceError("INVALID_RESPONSE", "模型未返回可分离的推理内容")

    async def vision_probe():
        import base64
        import struct
        import zlib

        def chunk(kind, payload):
            return struct.pack(">I", len(payload)) + kind + payload + struct.pack(">I", zlib.crc32(kind + payload))

        pixel = (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 4, 4, 8, 2, 0, 0, 0))
                 + chunk(b"IDAT", zlib.compress((b"\0" + b"\xff\0\0" * 4) * 4)) + chunk(b"IEND", b""))
        image = {"type": "image_url",
                 "image_url": {"url": "data:image/png;base64," + base64.b64encode(pixel).decode("ascii")}}
        result = await generate("Name the color of this image using one English word.", attachments=[image])
        if "red" not in result["text"].lower().split():
            raise ServiceError("INVALID_RESPONSE", "模型未正确识别合成测试图像")

    await check("analysis", analysis)
    declared = profile["workflow_capabilities"]
    for capability, probe in (("stream", stream_probe), ("json_schema", schema_probe),
                              ("tool_calls", tool_probe), ("image_url", vision_probe),
                              ("reasoning_content", reasoning_probe)):
        if capability in declared:
            await check(capability, probe)
    if "stream_usage" in declared and "stream_usage" not in checks:
        checks["stream_usage"] = {"status": "failed", "code": "INVALID_RESPONSE", "message": "未验证流式 Token 用量"}
    partial = any(item["status"] == "failed" for item in checks.values())
    return {"status": "partial" if partial else "ok", "message": "Ollama 已通过连接测试，部分能力未验证" if partial
            else "Ollama 连接及声明能力测试通过", "verified_capabilities": verified, "checks": checks, "usage": budget.snapshot()}
