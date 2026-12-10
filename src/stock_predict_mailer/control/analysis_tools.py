"""Installation, reviewed discovery and scope checks for ordinary analysis."""
from __future__ import annotations

import hashlib
import json
import re
import uuid

from ..agent_service.contracts import ServiceError, context, instant, keys, string
from . import finance_tools, market_context, workflow_stock
from .analysis_experts import MARKET_EXPERTS
from .mcp_layer import validate_data

MARKET = workflow_stock.TOOL
CATALOG_MARKET = {
    "id": MARKET, "kind": "builtin", "name": workflow_stock.TOOL_NAME,
    "source": "内置工具", "description": "读取本轮标的近期已收盘的沪深日线。",
    "parameters": [{"name": "subject", "type": "string", "required": True}],
    "result": "截至本轮预测时点的未复权收盘价、来源和日期",
    "tags": ["金融股票", "行情", "内置工具", "专家补查"],
    "expert_only": True,
    "requirements": "需要支持工具调用的模型、适用专家、沪深标的和本轮行情授权",
}
BUILTINS = {MARKET: CATALOG_MARKET, market_context.TOOL: market_context.ENTRY, **finance_tools.entries()}
MAX_SELECTION = 12
REASONS = {
    "service_removed": "服务已移除",
    "service_disabled": "服务已停用",
    "discover": "请重新测试与发现",
    "offline": "服务未连通，请重新测试与发现",
    "tool_removed": "最新发现结果中已无此工具",
    "incompatible": "参数或返回结构与普通分析上下文契约不兼容",
    "email": "授权用途为邮件投递",
    "read": "待授权 · 请配置服务只读授权",
    "review": "待复核 · 请在服务权限中确认当前工具契约",
    "agent": "待授权 · 请加入主 Agent 读取工具",
    "not_installed": "工具未安装或已卸载",
}


def signature(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def _state(con, key, default):
    row = con.execute("SELECT body FROM state WHERE id=?", (key,)).fetchone()
    return json.loads(row[0]) if row else default


def _save(con, key, value):
    con.execute("INSERT OR REPLACE INTO state VALUES (?,?)", (key, json.dumps(value, ensure_ascii=False)))


def _contract(tool):
    return signature([tool.get(key) for key in ("name", "title", "description", "inputSchema", "outputSchema", "annotations")])


def _arguments(schema, subject, as_of):
    cutoff = schema.get("properties", {}).get("as_of")
    if ("as_of" in schema.get("required", []) and isinstance(cutoff, dict)
            and cutoff.get("type") == "string" and cutoff.get("format") == "date-time"):
        return {"subject": subject, "as_of": as_of}
    return {"subject": subject}


def _checked_arguments(entry, subject, as_of):
    arguments = _arguments(entry["input"], subject, as_of)
    try:
        validate_data(entry["input"], arguments)
    except ServiceError as exc:
        detail = "不接受本轮标的或预测截止时间" if "as_of" in arguments else "不接受本轮标的"
        if "as_of" in arguments and as_of is None:
            detail = "需要有效的预测截止时间"
        raise ServiceError(exc.code, f"{entry['name']} {detail}，请调整资料或工具选择") from None
    return arguments


def call_arguments(request, binding, subject):
    selected = (request or {}).get("_installed_tools") or {}
    return selected.get(binding, {}).get("arguments") or {"subject": subject}


def context_facts(raw, arguments):
    facts = context({key: value for key, value in raw.items() if key not in ("chart_data", "synthetic")}, arguments["subject"])["facts"]
    if "as_of" in arguments and any(instant(fact["available_at"]) > instant(arguments["as_of"]) for fact in facts):
        raise ServiceError("TOOL_FUTURE_DATA", "工具返回了预测截止时间后才可用的事实")
    return facts


def _compatible(tool):
    inputs = tool["inputSchema"]
    probe = _arguments(inputs, "DEMO.SZ", "2000-01-01T00:00:00+00:00")
    if set(inputs.get("required", [])) - probe.keys():
        return False
    subject_schema = inputs.get("properties", {}).get("subject", {})
    examples = [subject_schema.get("const"), *subject_schema.get("enum", [])] if isinstance(subject_schema, dict) else []
    for subject in ["DEMO.SZ", "000001.SZ", "600519.SH", "AAPL", *examples]:
        if not isinstance(subject, str):
            continue
        try:
            validate_data(inputs, {**probe, "subject": subject})
            break
        except ServiceError:
            continue
    else:
        return False
    output = tool.get("outputSchema") or {}
    types = output.get("type", ["object"])
    context_fields = {"schema_version", "context_id", "subject", "facts"}
    fields = output.get("properties", {})
    version = fields.get("schema_version", {})
    facts = fields.get("facts", {})
    if isinstance(version, dict) and (version.get("const", "1") != "1" or "1" not in version.get("enum", ["1"])):
        return False
    if isinstance(facts, dict) and "array" not in facts.get("type", ["array"]):
        return False
    # The existing adapter also accepts structured JSON text without an output declaration.
    return ("object" in types and not set(output.get("required", [])) - context_fields - {"synthetic", "chart_data"}
            and (output.get("additionalProperties") is not False or context_fields <= set(fields)))


def _tool(profile, tool):
    schema = tool["inputSchema"]
    required = set(schema.get("required", []))
    parameters = [{"name": name, "type": value.get("type", "JSON") if isinstance(value, dict) else "JSON",
                   "required": name in required} for name, value in list(schema.get("properties", {}).items())[:40]]
    if not parameters:
        parameters = [{"name": "subject", "type": "string", "required": True}]
    label = (tool.get("title") or tool["name"])[:128]
    return {"id": profile["id"] + ":" + tool["name"], "kind": "mcp-tool", "name": label,
            "source": profile["name"], "server_id": profile["id"],
            "description": (tool.get("description") or "服务发现的 MCP 工具")[:500],
            "parameters": parameters, "result": "同标的 v1 上下文：已校验事实、来源及观测日期，可附图表序列",
            "compatible": _compatible(tool), "contract": _contract(tool), "input": schema}


def record_discovery(store, profile, data=None, *, error=None):
    sid = profile["id"]
    with store.lock, store.db() as con:
        current = store.get("mcp", sid)
        revision = profile.get("analysis_revision", "")
        if revision != current.get("analysis_revision", "") or not current["enabled"]:
            raise ServiceError("CONFIG_CONFLICT", "发现期间服务连接已变化，请重新测试")
        key = "analysis-tool-discovery:" + sid
        previous = _state(con, key, {})
        previous_tools = previous.get("tools", {}) if previous.get("revision") == revision else {}
        tools = previous_tools if data is None else {
            tool["name"]: _tool(current, tool) for tool in data["tools"]
            if re.fullmatch(r"[\w.-]{1,128}", tool["name"])
        }
        if data is not None:
            review_key = "analysis-tool-review:" + sid
            reviews = _state(con, review_key, {})
            _save(con, review_key, {name: sig for name, sig in reviews.items()
                                    if name in tools and sig == tools[name]["contract"]})
        token = uuid.uuid4().hex
        _save(con, key, {"revision": revision, "tools": tools, "error": error, "token": token})
    return token


def review(store, sid, raw):
    names = raw.get("tools")
    if (set(raw) != {"tools", "discovery_token"} or not isinstance(names, list) or len(names) > 50
            or any(not isinstance(name, str) for name in names) or not isinstance(raw["discovery_token"], str)):
        raise ServiceError("INVALID_INPUT", "请提交已确认的工具及发现记录")
    with store.lock, store.db() as con:
        profile = store.get("mcp", sid)
        discovery = _state(con, "analysis-tool-discovery:" + sid, {})
        if (not profile["enabled"] or discovery.get("error") or discovery.get("token") != raw["discovery_token"]
                or discovery.get("revision") != profile.get("analysis_revision", "")):
            raise ServiceError("CONFIG_CONFLICT", "发现记录已变化，请重新测试与发现")
        tools = discovery["tools"]
        for name in names:
            if name not in tools or name not in profile["allowed_tools"] or profile["effects"].get(name) != "read":
                raise ServiceError("PERMISSION_DENIED", "只能复核本次发现且已配置只读授权的工具")
        key = "analysis-tool-review:" + sid
        _save(con, key, {**_state(con, key, {}), **{name: tools[name]["contract"] for name in names}})
    return {"status": "reviewed"}


def _installed(con, owner):
    prefix = f"analysis-tool:{owner}:"
    return {key[len(prefix):]: json.loads(value) for key, value in
            con.execute("SELECT id,body FROM state WHERE id GLOB ? ORDER BY rowid", (prefix + "*",))}


def _reason(profile, name, discovery, tool, review_sig, granted):
    if not profile:
        return "service_removed"
    if not profile["enabled"]:
        return "service_disabled"
    if not discovery or discovery["revision"] != profile.get("analysis_revision", ""):
        return "discover"
    if discovery.get("error"):
        return "offline"
    if not tool:
        return "tool_removed"
    effect = profile["effects"].get(name)
    if effect == "email":
        return "email"
    if not tool["compatible"]:
        return "incompatible"
    if name not in profile["allowed_tools"] or effect != "read":
        return "read"
    if tool["contract"] != review_sig:
        return "review"
    if tool["id"] not in granted:
        return "agent"
    return None


def _entries(store, con, owner):
    installed = _installed(con, owner)
    granted = set(store.settings()["agents"]["main"]["tools"])
    sources = {item["id"]: item for item in store.list("mcp")}
    entries = {key: {**item, "installed": key in installed, "available": key in installed, "reason": None}
               for key, item in BUILTINS.items()}
    if not market_context.enabled(store):
        for binding in (MARKET, market_context.TOOL):
            entries[binding].update(available=False, reason="工作区行情已停用")
    for sid in sources.keys() | {key.split(":", 1)[0] for key in installed if key not in BUILTINS}:
        profile = sources.get(sid)
        discovery = _state(con, "analysis-tool-discovery:" + sid, {}) if profile else {}
        reviews = _state(con, "analysis-tool-review:" + sid, {}) if profile else {}
        current = discovery.get("tools", {})
        missing = {key.split(":", 1)[1]: item for key, item in installed.items() if key.startswith(sid + ":")}
        for name, stored in sorted(({**missing, **current}).items()):
            binding = stored["id"]
            code = _reason(profile, name, discovery, current.get(name), reviews.get(name), granted)
            entries[binding] = {**stored, "source": profile["name"] if profile else stored["source"],
                                "installed": binding in installed, "available": binding in installed and code is None,
                                "reason": REASONS.get(code), "state": code,
                                "revision": profile.get("analysis_revision", "") if profile else ""}
    return entries


def public(entry):
    return {key: value for key, value in entry.items() if key not in ("input", "contract", "revision", "compatible")}


def catalog(store, owner):
    with store.db() as con:
        entries = _entries(store, con, owner)
        return {"tools": [public(entry) for entry in sorted(entries.values(), key=lambda entry: (entry["kind"], entry["source"], entry["name"]))]}


def preview(store, owner, raw):
    keys(raw, ("subject",), ("generated_at",))
    subject = string(raw["subject"])
    time = raw.get("generated_at")
    as_of = instant(time).isoformat() if time is not None else None
    checks = []
    with store.db() as con:
        for entry in _entries(store, con, owner).values():
            if entry["kind"] != "mcp-tool" or not entry["available"]:
                continue
            check = {"binding": entry["id"], "reason": None}
            try:
                _checked_arguments(entry, subject, as_of)
            except ServiceError as exc:
                check.update(code=exc.code, reason=exc.message)
            checks.append(check)
    return {"checks": checks}


def install(store, owner, binding, enabled):
    if binding not in BUILTINS and not re.fullmatch(r"[a-f0-9]{32}:[\w.-]{1,128}", binding):
        raise ServiceError("INVALID_INPUT", "工具标识无效")
    with store.db() as con:
        key = f"analysis-tool:{owner}:{binding}"
        if enabled:
            if binding not in _installed(con, owner):
                entry = _entries(store, con, owner).get(binding)
                if not entry or entry.get("state") in {"service_removed", "service_disabled", "discover", "offline", "tool_removed"}:
                    raise ServiceError("TOOL_NOT_FOUND", "请先连接来源并重新测试与发现此工具")
                con.execute("INSERT OR IGNORE INTO state VALUES (?,?)", (key, json.dumps(public(entry), ensure_ascii=False)))
        else:
            con.execute("DELETE FROM state WHERE id=?", (key,))
    return catalog(store, owner)


def freeze(store, owner, selected, request):
    if not owner:
        raise ServiceError("FORBIDDEN", "使用本轮安装工具需要当前工作区身份")
    if (not isinstance(selected, list) or len(selected) > MAX_SELECTION
            or any(not isinstance(binding, str) or not binding or len(binding) > 161 for binding in selected)):
        raise ServiceError("INVALID_INPUT", "请显式提交本轮 tools 数组，最多选择 12 项")
    if not selected:
        return {}
    subject = request["prediction"]["subject"]
    with store.db() as con:
        entries = _entries(store, con, owner)
        result = {}
        for binding in dict.fromkeys(selected):
            entry = entries.get(binding)
            if not entry or not entry["installed"] or not entry["available"]:
                detail = entry.get("reason") if entry and entry["installed"] else REASONS["not_installed"]
                raise ServiceError("TOOL_UNAVAILABLE", f"{entry['name'] if entry else binding}：{detail}，请重新选择本轮工具")
            snapshot = {key: entry.get(key) for key in ("name", "source", "revision", "contract")}
            if binding == MARKET:
                pattern = workflow_stock.DEFINITION["parameters"]["properties"]["symbol"]["pattern"]
                if not (request.get("expert_market") and request.get("_expert", {}).get("id") in MARKET_EXPERTS
                        and re.fullmatch(pattern, subject)):
                    raise ServiceError("TOOL_UNAVAILABLE", "沪深日线需要适用专家、已确认沪深标的和本轮行情授权")
            elif binding == market_context.TOOL:
                market_context.authorized_symbol(request)
            elif binding not in BUILTINS:
                snapshot["arguments"] = _checked_arguments(entry, subject, request["prediction"].get("generated_at"))
            result[binding] = snapshot
        return result


def require_current(store, request, binding, tool=...):
    selected = request.get("_installed_tools")
    if selected is None:
        return
    snapshot = selected.get(binding)
    if snapshot is None:
        raise ServiceError("PERMISSION_DENIED", "工具未在本轮选择中")
    with store.db() as con:
        if not con.execute("SELECT 1 FROM state WHERE id=?", (f"analysis-tool:{request['_owner']}:{binding}",)).fetchone():
            raise ServiceError("PERMISSION_DENIED", REASONS["not_installed"])
        if binding == MARKET and not market_context.enabled(store):
            raise ServiceError("MARKET_DISABLED", "工作区已停用行情")
        if binding in BUILTINS:
            return
        sid, name = binding.split(":", 1)
        try:
            profile = store.get("mcp", sid)
        except ServiceError as exc:
            if exc.code != "NOT_FOUND":
                raise
            raise ServiceError("PERMISSION_DENIED", REASONS["service_removed"]) from None
        discovery = _state(con, "analysis-tool-discovery:" + sid, {})
        key = "analysis-tool-review:" + sid
        reviews = _state(con, key, {})
        current = discovery.get("tools", {}).get(name)
        granted = store.settings()["agents"]["main"]["tools"]
        code = _reason(profile, name, discovery, current, reviews.get(name), granted)
        if code:
            raise ServiceError("PERMISSION_DENIED", REASONS[code])
        if profile.get("analysis_revision", "") != snapshot["revision"] or current["contract"] != snapshot["contract"]:
            raise ServiceError("TOOL_CONTRACT_CHANGED", "本轮工具的服务端点或发现契约已变化")
        changed = tool is not ... and (tool is None or snapshot["contract"] != _contract(tool))
        if changed:
            reviews.pop(name, None)
            _save(con, key, reviews)
            # A new test is needed before reviewing this tool's live contract.
            discovery["token"] = None
            if tool is None:
                discovery["tools"].pop(name, None)
            _save(con, "analysis-tool-discovery:" + sid, discovery)
    if changed:
        if tool is None:
            raise ServiceError("TOOL_NOT_FOUND", "服务已移除此工具，请重新选择或重新测试与发现")
        raise ServiceError("TOOL_CONTRACT_CHANGED", "工具参数或用途已变化，请重新测试与发现及复核授权")


def record_dispatch(progress, request, binding, step):
    selected = (request or {}).get("_installed_tools")
    if selected is not None:
        progress.emit("tool_dispatch", step=step, label=f"已发起 {selected[binding]['name']}",
                      binding=binding, status="running")


def attach_activity(store, task):
    """Add tool activity to a task detail response from its durable event stream."""
    metadata = task.get("metadata", {})
    request = metadata.get("request", {})
    selected = request.get("tools")
    if not isinstance(selected, list):
        return task
    tracked = request.get("tool_dispatch_tracking") is True
    activity = {item["id"]: {"binding": item["id"], "name": item["name"], "source": item["source"],
                             "attempts": 0 if tracked else None} for item in selected}
    state = task["status"]["state"]
    for event in store.tool_activity_events(task["id"]) if activity else ():
        if (item := activity.get(event.get("binding"))) is None:
            continue
        if event["kind"] == "tool_dispatch":
            item["attempts"] = (item["attempts"] or 0) + 1
            item["status"] = "running"
        elif event["status"] in ("returned", "empty", "failed", "not_called"):
            item["status"] = event["status"]
            item["code"] = event.get("code")
            if event.get("source"):
                item["result_source"] = event["source"]
            for key in ("as_of", "synthetic"):
                if key in event:
                    item[key] = event[key]
    artifacts = task.get("artifacts") or []
    parts = artifacts[0].get("parts", []) if artifacts else []
    report = parts[0].get("data", {}).get("analysis", {}) if parts else {}
    if not tracked:
        for receipt in report.get("tool_receipts", []):
            item = activity.get(receipt["binding"])
            if item is not None and "status" not in item:
                item.update(status=receipt["status"], result_source=receipt.get("source"))
                item.update({key: receipt[key] for key in ("as_of", "synthetic", "code") if key in receipt})
    for item in activity.values():
        status = item.get("status")
        if status == "failed" and item["attempts"] == 0:
            item["status"] = "before_dispatch_failed"
        elif status == "running" and state not in ("submitted", "working"):
            item["status"] = "canceled" if state == "canceled" else "interrupted"
        elif status is None:
            item["status"] = ("unknown" if not tracked else
                              "pending" if state in ("submitted", "working") else "not_called")
    metadata["tool_activity"] = list(activity.values())
    return task
