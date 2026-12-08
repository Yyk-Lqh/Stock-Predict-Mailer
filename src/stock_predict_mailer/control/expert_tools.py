"""Bounded expert lookups. Only the current prediction subject can leave the task."""

import asyncio
import json
import re
from time import monotonic

from ..agent_service.contracts import ServiceError, context, decode
from ..mail_core.bindings import endpoint_snapshot
from . import workflow_stock
from .analysis_experts import MARKET_EXPERTS
from .workflow import check_tool
from .workflow_agent import native_action
from .workflow_tools import authorized_mcp


def declarations(engine, request, settings):
    p = request["prediction"]
    subject = p["subject"]
    live = authorized_mcp(engine.store)
    tools = [(binding, live[binding]) for binding in settings["agents"]["main"]["tools"] if binding in live]
    available = {f"context_{index}": item for index, item in enumerate(tools[:12], 1)}
    if (request.get("expert_market") and request["_expert"]["id"] in MARKET_EXPERTS
            and re.fullmatch(workflow_stock.DEFINITION["parameters"]["properties"]["symbol"]["pattern"], subject)):
        available["daily_bars"] = (workflow_stock.TOOL, workflow_stock.TOOL_NAME)
    return available


def function_specs(available, subject):
    return [{"type": "function", "function": {
        "name": name, "description": ("近期已收盘沪深日线" if name == "daily_bars" else
                                      "本轮标的的只读结构化上下文，接口 " + re.sub(r"[^\w.-]", "", binding.split(":")[-1])[:64]),
        "parameters": {"type": "object", "properties": {"subject": {"type": "string", "enum": [subject]}},
                       "required": ["subject"], "additionalProperties": False},
    }} for name, (binding, _) in available.items()]


async def read(engine, binding, label, subject, budget):
    if binding == workflow_stock.TOOL:
        value = await workflow_stock.execute(engine.store.root, {"symbol": subject, "chart": False}, budget, "main")
        usable = value["status"] == "ok" and value.get("closes")
        return {"status": "returned" if usable else "failed" if value["status"] == "unavailable" else "empty",
                "source": value.get("source", label), "as_of": value.get("as_of", ""),
                "data": {"closes": value.get("closes", [])}, "synthetic": bool(value.get("synthetic", False)),
                **({"code": "MARKET_UNAVAILABLE"} if value["status"] == "unavailable" else {})}

    sid, name = binding.split(":", 1)
    approved_endpoint = endpoint_snapshot(engine.store, sid)

    def authorize():
        budget.check()
        check_tool(engine, binding, engine.store.settings(), "专家补查")
        if endpoint_snapshot(engine.store, sid) != approved_endpoint:
            raise ServiceError("PERMISSION_DENIED", "本轮工具服务端点已变化")

    authorize()
    with budget.progress.tool("main", label, tool=binding, transport="mcp"):
        value = await engine.mcp.call(sid, name, {"subject": subject}, role_tools=[binding],
                                      expected_endpoint=approved_endpoint, before_call=authorize)
        synthetic = value.get("synthetic")
        if synthetic is not None and type(synthetic) is not bool:
            raise ServiceError("INVALID_TOOL_DATA", "工具合成标记无效")
        facts = context({key: item for key, item in value.items() if key not in ("chart_data", "synthetic")}, subject)["facts"][:4]
        while facts and len(json.dumps(facts, ensure_ascii=False).encode()) > 1500:
            facts.pop()
    return {"status": "returned" if facts else "empty",
            "source": "、".join(dict.fromkeys(fact["source"] for fact in facts))[:240] or label,
            "as_of": max((fact["observed_at"] for fact in facts), default=""),
            "data": {"facts": facts},
            "synthetic": synthetic if synthetic is not None else bool(facts) and all(f["source"].lower() == "mock" for f in facts)}


async def lookup(engine, alias, arguments, available, data, budget, index):
    subject = data["prediction"]["subject"]
    binding, label = available.get(alias, (None, "未授权工具"))
    receipt = {"id": f"expert-tool:{index}", "tool": label, "status": "failed",
               "as_of": "", "source": "", "synthetic": data["prediction"]["synthetic"]}
    if not binding:
        return {**receipt, "code": "PERMISSION_DENIED"}
    if arguments != {"subject": subject}:
        return {**receipt, "code": "INVALID_TOOL_DATA"}
    for attempt in range(2):
        try:
            # Reserve time and one model call for a conclusion after the lookup.
            available_time = budget.deadline - monotonic() - 1
            if available_time <= 0:
                return {**receipt, "code": "TOOL_TIMEOUT"}
            async with asyncio.timeout(min(8, available_time)):
                return {**receipt, **await read(engine, binding, label, subject, budget)}
        except TimeoutError:
            return {**receipt, "code": "TOOL_TIMEOUT"}
        except ServiceError as exc:
            if exc.code in ("CANCELLED", "TASK_TIMEOUT"):
                raise
            if not exc.retryable or attempt or budget.calls + 1 >= budget.limits["max_calls"]:
                return {**receipt, "code": exc.code}
            budget.progress.retries["main"] = budget.progress.retries.get("main", 0) + 1
    return receipt


async def analyze(engine, profile, request, data, settings, budget, notes):
    available = declarations(engine, request, settings)
    if settings["agents"]["main"]["tools"] and not any(name.startswith("context_") for name in available):
        notes.append("EXPERT_TOOL_PERMISSION：本轮选中的上下文工具已停用或失去只读授权。")
    if request.get("expert_market") and "daily_bars" not in available:
        notes.append("EXPERT_MARKET_SCOPE：行情查询未启用，或本轮标的尚未确认为受支持的沪深代码。")
    if not available:
        return await engine.models.generate(profile["id"], "main", data, settings, budget)
    if profile["provider"] == "mock" or "tool_calls" not in profile["workflow_capabilities"]:
        notes.append("EXPERT_TOOL_UNAVAILABLE：当前模型未声明可用的工具调用能力，本轮使用已有资料。")
        return await engine.models.generate(profile["id"], "main", data, settings, budget)
    observations = data["tool_evidence"] = []
    for index in range(1, 3):
        if budget.calls + 2 >= budget.limits["max_calls"] or budget.progress.tools >= budget.limits["max_tool_calls"]:
            notes.append("EXPERT_TOOL_LIMIT：已保留完成分析所需的调用额度，停止额外补查。")
            break
        try:
            response = await engine.models.expert_decision(profile, data, settings, budget,
                                                            function_specs(available, data["prediction"]["subject"]))
            final, action = native_action(response, "专家补查")
            if action is None:
                return decode(final.encode())
        except ServiceError as exc:
            if exc.code not in ("PARAMETER_UNSUPPORTED", "INVALID_RESPONSE", "INVALID_INPUT", "WORKFLOW_AGENT_RESPONSE"):
                raise
            notes.append(f"{exc.code}：工具决策未完成，使用已有资料继续分析。")
            break
        alias, arguments, _ = action
        receipt = await lookup(engine, alias, arguments, available, data, budget, index)
        observations.append(receipt)
        budget.progress.emit("expert_tool", step="main", label=f"{receipt['tool']} · {receipt['status']}",
                             **{key: value for key, value in receipt.items() if key != "data"})
        available.pop(alias, None)
        if receipt["status"] != "returned":
            notes.append(f"{receipt.get('code', 'EXPERT_TOOL_EMPTY')}：{receipt['tool']}未取得可用证据，使用已有资料继续分析。")
            break
        if not available:
            break
    return await engine.models.generate(profile["id"], "main", data, settings, budget)
