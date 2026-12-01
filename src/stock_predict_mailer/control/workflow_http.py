"""HTTP nodes call exact endpoints registered by the console operator."""
from __future__ import annotations

import asyncio
import json
import os
import re
from urllib.parse import urlsplit

import httpx

from ..agent_service.analysis import identity
from ..agent_service.contracts import ServiceError, decode
from ..naming import ENV_PREFIX, LEGACY_ENV_PREFIX, env, env_key

TARGETS_KEY = "WORKFLOW_HTTP_TARGETS"
TARGETS_ENV = env_key(TARGETS_KEY)
TOKEN_ENV_PATTERN = re.compile(rf"(?:{ENV_PREFIX}|{LEGACY_ENV_PREFIX})_WORKFLOW_HTTP_TOKEN_[A-Z0-9_]{{1,48}}")
METHODS = ("GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS")
BODY_MODES = ("none", "json", "form", "raw", "multipart")
NAME = re.compile(r"[A-Za-z0-9_][A-Za-z0-9_.-]{0,79}")
BLOCKED_HEADERS = {"authorization", "proxy-authorization", "cookie", "set-cookie", "host", "content-length", "connection",
                   "transfer-encoding", "upgrade", "te", "trailer", "x-http-method-override", "content-encoding"}
RESPONSE_HEADERS = ("content-type", "content-length", "etag", "last-modified", "retry-after", "cache-control")
CONFIG = {"headers", "query", "body", "timeouts", "retry", "on_error"}


def header_name(name):
    return isinstance(name, str) and NAME.fullmatch(name) and name.lower() not in BLOCKED_HEADERS and not name.lower().startswith(("proxy-", "x-forwarded-"))


def default_body(method):
    return "none" if method in ("GET", "HEAD") else "json"


def targets(*, display=False):
    try:
        entries = json.loads(env(TARGETS_KEY, "{}"))
    except ValueError:
        return {}
    approved = {}
    for key, target in (entries.items() if isinstance(entries, dict) else ()):
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", key) or not isinstance(target, dict):
            continue
        url, method, secret = (target.get(name) for name in ("url", "method", "token_env"))
        if (not isinstance(url, str) or len(url) > 1000 or method not in METHODS or
                (secret is not None and (not isinstance(secret, str) or
                 not TOKEN_ENV_PATTERN.fullmatch(secret)))):
            continue
        try:
            parsed = urlsplit(url)
            if parsed.scheme != "https" or not parsed.hostname or parsed.username is not None or parsed.fragment:
                continue
            checked = httpx.URL(url)
        except (ValueError, httpx.InvalidURL):
            continue
        if checked.is_absolute_url:
            headers = target.get("headers", [])
            modes = target.get("body_modes", ["none"] if method in ("GET", "HEAD") else ["none", "json"])
            retry_safe = target.get("retry_safe", method in ("GET", "HEAD"))
            show_endpoint = target.get("show_endpoint", False)
            if (not isinstance(headers, list) or len(headers) > 12 or any(not header_name(name) for name in headers)
                    or not isinstance(modes, list) or not modes or any(mode not in BODY_MODES for mode in modes)
                    or method in ("GET", "HEAD") and modes != ["none"] or type(retry_safe) is not bool
                    or type(show_endpoint) is not bool):
                continue
            extensions = {"headers": [name.lower() for name in headers], "body_modes": modes, "retry_safe": retry_safe}
            approved[key] = {"url": str(checked), "method": method, "token_env": secret,
                             **{name: value for name, value in extensions.items() if name in target},
                             **({"show_endpoint": True} if display and show_endpoint else {})}
    return approved


def options(*, details=False):
    options = {}
    for key, item in targets(display=details).items():
        option = {"method": item["method"]}
        if details:
            option.update(auth="bearer" if item["token_env"] else "none", headers=item.get("headers", []),
                          body_modes=item.get("body_modes", ["none"] if item["method"] in ("GET", "HEAD") else ["none", "json"]),
                          retry_safe=item.get("retry_safe", item["method"] in ("GET", "HEAD")))
            if item.get("show_endpoint"):
                option["endpoint"] = str(httpx.URL(item["url"]).copy_with(query=None))
        options[key] = option
    return options


def binding(config, node):
    from .workflow_values import error

    target = targets().get(config.get("target"))
    if not target:
        error(node, "请选择已授权的 HTTP 目标", "PERMISSION_DENIED", field="target")
    if target["token_env"] and not os.environ.get(target["token_env"]):
        error(node, "HTTP 目标未配置凭据", "PERMISSION_DENIED", field="target")
    allowed = target.get("headers", [])
    if any(row["name"].lower() not in allowed for row in config.get("headers", ())):
        error(node, "请求头未获该目标授权", "PERMISSION_DENIED", field="headers")
    if config.get("body", {}).get("mode", default_body(target["method"])) not in target.get("body_modes", (
            ("none",) if target["method"] in ("GET", "HEAD") else ("none", "json"))):
        error(node, "请求正文类型未获该目标授权", "PERMISSION_DENIED", field="body")
    if config.get("retry") and not target.get("retry_safe", target["method"] in ("GET", "HEAD")):
        error(node, "该目标未启用自动重试", "PERMISSION_DENIED", field="retry")
    return target


def row_fields(config, node):
    from .workflow_values import error

    for field in ("headers", "query"):
        rows = config.get(field, [])
        if not isinstance(rows, list) or len(rows) > 12:
            error(node, "最多配置 12 个键值项", field=field)
        names = set()
        for item in rows:
            if (not isinstance(item, dict) or set(item) != {"name", "value"} or not isinstance(item["name"], str)
                    or not NAME.fullmatch(item["name"]) or field == "headers" and not header_name(item["name"])
                    or item["name"].lower() in names or not isinstance(item["value"], str) or len(item["value"]) > 1000):
                error(node, "请输入有效且唯一的键及文本值", field=field)
            names.add(item["name"].lower())


def validate(config, node):
    from .workflow_values import REFERENCES, error

    row_fields(config, node)
    if "body" in config:
        body = config["body"]
        if (not isinstance(body, dict) or body.get("mode") not in BODY_MODES or
                set(body) - {"mode", "source", "content"} or {"source", "content"} <= body.keys() or
                body["mode"] == "none" and len(body) != 1 or body["mode"] == "raw" and "content" not in body):
            error(node, "请选择有效的请求正文", field="body")
        if "source" in body and (not isinstance(body["source"], str) or not REFERENCES.fullmatch(body["source"])):
            error(node, "请选择有效的正文变量", field="body")
        if "content" in body and (body["mode"] != "raw" or not isinstance(body["content"], str) or len(body["content"]) > 4000):
            error(node, "原始正文须为最多 4000 字的文本", field="body")
    if "timeouts" in config:
        times = config["timeouts"]
        if (not isinstance(times, dict) or not times or set(times) - {"connect", "read", "write"} or
                any(type(value) is not int or not 1 <= value <= config["timeout"] for value in times.values())):
            error(node, "分项超时须在总超时内，且至少为 1 秒", field="timeouts")
    rule = config.get("retry")
    if "retry" in config and (not isinstance(rule, dict) or set(rule) != {"count", "delay_ms"} or
                              type(rule["count"]) is not int or not 1 <= rule["count"] <= 10 or
                              type(rule["delay_ms"]) is not int or not 0 <= rule["delay_ms"] <= 5000):
        error(node, "重试须为 1 至 10 次，间隔 0 至 5000 毫秒", field="retry")
    rule = config.get("on_error", {"mode": "stop"})
    if not isinstance(rule, dict) or rule.get("mode") not in ("stop", "default", "branch"):
        error(node, "请选择异常处理方式", field="on_error")
    if rule["mode"] == "default":
        if (set(rule) != {"mode", "value", "status"} or not isinstance(rule["value"], str) or
                len(rule["value"].encode()) > 4000 or type(rule["status"]) is not int or not 0 <= rule["status"] <= 599):
            error(node, "默认结果需要文本正文及 0 至 599 的状态码", field="on_error")
    elif set(rule) != {"mode"}:
        error(node, "异常处理配置无效", field="on_error")


def references(config):
    from .workflow_values import VARIABLE

    body = config.get("body", {})
    if body.get("source"):
        yield body["source"], "object"
    for value in [body.get("content", ""), *(item["value"] for field in ("headers", "query") for item in config.get(field, ()))]:
        yield from ((ref, "any") for ref in VARIABLE.findall(value))


def response_output(result):
    return {**result, "body": result["value"], "status_code": result["status"], "headers": result.get("headers", {})}


async def request(config, parameters, frozen, budget, node, *, values):
    from .workflow_values import render_references, resolve

    target = binding(config, node)
    if not frozen or identity(target) != frozen:
        raise ServiceError("WORKFLOW_PROFILE_CHANGED", f"{node} · HTTP 目标授权已更改，请重新提交")
    if not isinstance(parameters, dict):
        raise ServiceError("WORKFLOW_VALUE", f"{node} · HTTP 参数需要对象")
    method = target["method"]
    query = {row["name"]: render_references(row["value"], values, node) for row in config.get("query", ())}
    body = config.get("body", {"mode": default_body(method)})
    mode = body["mode"]
    content = resolve(values, body["source"], node) if "source" in body else parameters
    if mode == "raw":
        content = render_references(body["content"], values, node)
    if mode == "json" and not isinstance(content, dict):
        raise ServiceError("WORKFLOW_VALUE", f"{node} · JSON 正文需要对象")
    if method in ("GET", "HEAD"):
        query = {**parameters, **query}
    if any(type(value) not in (str, int, float, bool) for value in query.values()) or (
            mode in ("form", "multipart") and (not isinstance(content, dict) or
                                                any(type(value) not in (str, int, float, bool) for value in content.values()))):
        raise ServiceError("WORKFLOW_VALUE", f"{node} · 查询和表单参数需要文本、数值或布尔值")
    headers = {row["name"]: render_references(row["value"], values, node) for row in config.get("headers", ())}
    for value in headers.values():
        if not value.isascii() or any(ord(character) < 32 or ord(character) == 127 for character in value):
            raise ServiceError("WORKFLOW_VALUE", f"{node} · 请求头需要不含控制符的 ASCII 值")
    if len(json.dumps([query, headers, content if mode != "none" else None], ensure_ascii=False, allow_nan=False).encode()) > 8_000:
        raise ServiceError("WORKFLOW_VALUE", f"{node} · HTTP 参数超过 8 KB")
    arguments = {"params": httpx.QueryParams(query).merge(httpx.URL(target["url"]).params)} if query else {}
    if mode == "json":
        arguments["json"] = content
    elif mode == "raw":
        arguments["content"] = content.encode()
    elif mode == "form":
        arguments["data"] = content
    elif mode == "multipart":
        arguments["files"] = [(key, (None, value)) for key, value in httpx.QueryParams(content).multi_items()]
    token = os.environ.get(target["token_env"], "") if target["token_env"] else ""
    if token:
        headers["Authorization"] = f"Bearer {token}"
    retry = config.get("retry", {"count": 0, "delay_ms": 0})
    for attempt in range(1, retry["count"] + 2):
        budget.check()
        try:
            with budget.progress.tool(node, config["target"], transport="http", method=method, attempt=attempt):
                transport = {"timeouts": config["timeouts"]} if "timeouts" in config else {}
                result = await fetch(target["url"], method, headers, arguments, config["timeout"], budget, node, **transport)
                return response_output(result)
        except ServiceError as exc:
            if not exc.retryable or attempt > retry["count"]:
                raise
            deadline = asyncio.get_running_loop().time() + retry["delay_ms"] / 1000
            while (remaining := deadline - asyncio.get_running_loop().time()) > 0:
                budget.check()
                await asyncio.sleep(min(remaining, 0.1))


async def fetch(url, method, headers, arguments, timeout, budget, node, *, timeouts=None):
    try:
        async with (asyncio.timeout(timeout),
                    httpx.AsyncClient(timeout=httpx.Timeout(timeout, **(timeouts or {})), follow_redirects=False, trust_env=False) as client,
                    client.stream(method, url, headers=headers, **arguments) as response):
            if not response.is_success:
                raise ServiceError("WORKFLOW_HTTP_STATUS", f"{node} · HTTP 响应状态 {response.status_code}",
                                   response.status_code >= 500 or response.status_code == 429)
            data = bytearray()
            async for chunk in response.aiter_bytes(chunk_size=4096):
                budget.check()
                data.extend(chunk)
                if len(data) > 10_000:
                    raise ServiceError("WORKFLOW_HTTP_RESPONSE", f"{node} · HTTP 响应超过 10 KB")
            mime = response.headers.get("content-type", "").split(";", 1)[0].strip().lower()
            try:
                if data and (mime == "application/json" or mime.endswith("+json")):
                    content = decode(bytes(data), max_bytes=10_000)
                    json.dumps(content, allow_nan=False)
                else:
                    content = data.decode("utf-8")
            except (ServiceError, ValueError, RecursionError):
                raise ServiceError("WORKFLOW_HTTP_RESPONSE", f"{node} · HTTP 响应需为有效 JSON 或 UTF-8 文本") from None
            return {"status": response.status_code, "value": content, "headers": {
                name: response.headers[name][:1024] for name in RESPONSE_HEADERS if name in response.headers}}
    except (httpx.TimeoutException, TimeoutError):
        raise ServiceError("WORKFLOW_HTTP_TIMEOUT", f"{node} · HTTP 请求超时", True) from None
    except httpx.HTTPError:
        raise ServiceError("WORKFLOW_HTTP_CONNECTION", f"{node} · HTTP 目标连接失败", True) from None
