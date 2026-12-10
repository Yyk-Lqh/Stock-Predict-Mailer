"""Classic workflow Agent strategies with bounded, authorized tool execution."""
from __future__ import annotations

import asyncio

from jinja2 import TemplateError

from ..agent_service.contracts import ServiceError, decode
from . import workflow_knowledge, workflow_llm, workflow_stock
from .models import FINANCIAL_ANALYSIS_SYSTEM, SYSTEM, analysis_model_data, mock_analysis_result, response_usage

CONFIG = {"strategy", "instruction", "instruction_mode", "max_iterations", "allowed_tools", "disabled_tools",
          "context", "vision", "parameters", "shared_model", "on_error"}
STRATEGIES = {"fixed": "顺序调用", "function_calling": "FunctionCalling", "react": "ReAct"}
PREDICTION_KEYS = {"model", "instruction", "tools", "strategy", "max_iterations", "disabled_tools", "shared_model",
                   "parameters", "instruction_mode", "template", "context"}
PREDICTION_REFS = {"request.subject", "request.goal", "request.direction", "request.facts", "request.constraints"}


def active(config):
    return bool(config.keys() & CONFIG)


def prediction_model(config):
    return config.get("strategy", "fixed") != "fixed" or bool(
        config.keys() & {"parameters", "shared_model", "instruction_mode", "template"})


def validate_prediction(config, key):
    from .workflow_values import error, template_refs

    common = {**config, "format": "json"}
    policy = common.pop("context", "upstream")
    if policy not in ("upstream", "facts"):
        error(key, "请选择预测资料范围", field="context")
    if not prediction_model(config):
        common.pop("instruction", None)
    validate(common, key)
    references = [(ref, "instruction") for ref, _ in refs(common)]
    if "template" in config:
        references.extend((ref, "template") for ref in template_refs(config["template"], key))
    for ref, field in references:
        if ref not in PREDICTION_REFS:
            error(key, f"预测流程中没有此变量 · {ref}", field=field)


def validate_profile(config, profile, settings, key):
    from .workflow_values import error

    workflow_llm.validate_profile(config, profile, settings, key, None)
    if config.get("strategy") == "function_calling" and "tool_calls" not in profile.get("workflow_capabilities", ()):
        error(key, "FunctionCalling 需要模型声明 tool_calls 能力", "PARAMETER_UNSUPPORTED", field="model")


def outputs(config):
    occupied = {field["name"] for field in config.get("fields", ())}
    definitions = {"text": "text", "usage": "object", "json": "list"}
    if isinstance(config.get("on_error"), dict) and config["on_error"].get("mode") == "branch":
        definitions["error"] = "object"
    result = {}
    for name, kind in definitions.items():
        port = name if name not in occupied else "_agent_" + name
        while port in occupied:
            port = "_" + port
        result[name] = (port, kind)
    return result


def enabled_tools(config):
    disabled = config.get("disabled_tools", ())
    return [name for name in config.get("tools", ()) if name not in disabled]


def validate(config, key):
    from .workflow_values import REFERENCES, error, template_refs

    if config.get("strategy", "fixed") not in tuple(STRATEGIES):
        error(key, "请选择有效的 Agent 策略", field="strategy")
    iterations = config.get("max_iterations", 3)
    if type(iterations) is not int or not 1 <= iterations <= 10:
        error(key, "最大迭代次数须为 1 至 10", field="max_iterations")
    mode = config.get("instruction_mode", "plain")
    instruction = config.get("instruction", "")
    if mode not in ("plain", "jinja2") or not isinstance(instruction, str) or len(instruction) > 2000:
        error(key, "指令或 Jinja2 配置无效", field="instruction")
    if instruction.strip():
        if mode == "jinja2":
            try:
                workflow_llm.jinja_template(instruction)
            except (ValueError, TemplateError, RecursionError) as exc:
                error(key, f"Jinja2 模板无效 · {exc}", field="instruction")
        else:
            template_refs(instruction, key, "instruction")
    for field in ("allowed_tools", "context"):
        if field in config and (not isinstance(config[field], str) or not REFERENCES.fullmatch(config[field])):
            error(key, "请选择有效的上游变量", field=field)
    disabled, tools = config.get("disabled_tools", []), config.get("tools", [])
    if (not isinstance(disabled, list) or any(not isinstance(item, str) for item in disabled)
            or len(disabled) != len(set(disabled)) or not isinstance(tools, list) or any(item not in tools for item in disabled)):
        error(key, "停用的工具须来自节点工具列表", field="tools")
    if isinstance(config.get("on_error"), dict) and config["on_error"].get("mode") == "model":
        error(key, "Agent 支持停止、默认值或异常分支", field="on_error")
    workflow_llm.validate(config, key)


def refs(config):
    from .workflow_values import VARIABLE

    instruction = config.get("instruction", "")
    if instruction.strip() and config.get("instruction_mode") == "jinja2":
        prompt_refs = workflow_llm.jinja_template(instruction)[1]
    else:
        prompt_refs = VARIABLE.findall(instruction)
    return [(ref, "any") for ref in prompt_refs] + [
        (config[name], "list") for name in ("context", "allowed_tools") if name in config
    ] + ([(config["vision"]["source"], "attachment")] if "vision" in config else [])


async def definitions(engine, bindings, spec, budget, key):
    from .workflow import check_tool
    from .workflow_runtime import _check_binding

    servers, tools = {}, {}
    for index, binding in enumerate(bindings, 1):
        if binding == workflow_stock.TOOL:
            alias = "stock_daily_bars"
            tools[alias] = (binding, {"name": alias, **workflow_stock.DEFINITION})
            continue
        sid, name = binding.split(":", 1)
        check_tool(engine, binding, engine.store.settings(), key)
        _check_binding(engine, spec["bindings"], "mcp", sid, key)
        if sid not in servers:
            budget.reserve()
            result = await engine.mcp.discover(sid)
            budget.check()
            servers[sid] = {tool["name"]: tool for tool in result["tools"]}
        tool = servers[sid].get(name)
        if not tool:
            raise ServiceError("TOOL_NOT_FOUND", "已配置工具已从服务移除")
        tools[f"tool_{index}"] = (binding, {"name": f"tool_{index}", "description": str(tool.get("description") or name)[:500],
                                          "parameters": tool["inputSchema"]})
    return tools


async def read_agent_tool(engine, binding, arguments, budget, spec, key):
    from .workflow_values import read_tool

    if binding != workflow_stock.TOOL:
        budget.reserve()
    return await read_tool(engine, binding, arguments, budget, spec, key)


def choose_tools(config, values, key):
    from .workflow_values import error, resolve

    tools = enabled_tools(config)
    if "allowed_tools" not in config:
        return tools
    names = resolve(values, config["allowed_tools"], key)
    if not isinstance(names, list) or any(not isinstance(name, str) or name not in tools for name in names):
        error(key, "允许的工具只能选择本节点启用且已授权的工具 ID", "FORBIDDEN", field="allowed_tools")
    return [tool for tool in tools if tool in names]


def reaction(data, key):
    from .workflow_values import error

    if isinstance(data, dict):
        if set(data) == {"final"}:
            return data["final"], None
        if set(data) == {"tool", "arguments"} and isinstance(data["tool"], str) and isinstance(data["arguments"], dict):
            return None, (data["tool"], data["arguments"])
    error(key, "模型未返回有效的 ReAct 决策", "WORKFLOW_AGENT_RESPONSE")


def native_actions(response, key, *, maximum):
    from .workflow_values import error

    calls = response["message"]["tool_calls"]
    if not isinstance(calls, list) or len(calls) > maximum:
        error(key, "每轮最多允许一个原生工具调用" if maximum == 1 else f"每轮最多允许 {maximum} 个原生工具调用", "WORKFLOW_AGENT_RESPONSE")
    if not calls:
        return response["message"]["content"], []
    actions, ids = [], set()
    try:
        for call in calls:
            name, payload = call["function"]["name"], call["function"]["arguments"]
            identifier = call["id"]
            if (not isinstance(name, str) or not isinstance(payload, str) or not isinstance(identifier, str)
                    or not 1 <= len(identifier) <= 128 or identifier in ids):
                raise ValueError()
            arguments = decode(payload.encode(), max_bytes=8000)
            if not isinstance(arguments, dict):
                raise ValueError()
            ids.add(identifier)
            actions.append((name, arguments, identifier))
    except (KeyError, TypeError, ValueError, ServiceError):
        error(key, "原生工具调用参数无效", "WORKFLOW_AGENT_RESPONSE")
    return None, actions


def native_action(response, key):
    final, actions = native_actions(response, key, maximum=1)
    return final, actions[0] if actions else None


def make_output(config, text, usage, records, key):
    from .workflow_values import bind_fields, error

    value = text
    if config["format"] == "json":
        try:
            value = decode(text.encode())
        except ServiceError:
            error(key, "Agent 未返回有效 JSON", "WORKFLOW_MODEL_JSON", field="format")
        if not isinstance(value, dict):
            error(key, "Agent 需要返回 JSON 对象", "WORKFLOW_MODEL_JSON", field="format")
        if "fields" in config:
            value = bind_fields(config["fields"], value, key, "WORKFLOW_VALUE")
    out = {"value": value}
    if "fields" in config:
        out.update(value)
    ports = outputs(config)
    for name, item in (("text", text), ("usage", usage), ("json", records)):
        out[ports[name][0]] = item
    return out


async def execute(engine, config, request, values, settings, budget, spec, key, bound, *, reply_preview=None):
    from .workflow_values import json_text, resolve, summarize, tool_arguments, workflow_model

    strategy = config.get("strategy", "fixed")
    model, source = workflow_model(engine, config, request, settings, spec, key)
    profile = engine.store.get("models", model)
    validate_profile(config, profile, settings, key)
    tools = choose_tools(config, values, key)
    context = resolve(values, config["context"], key) if "context" in config else None
    if context is not None:
        context = await workflow_knowledge.model_context(engine.knowledge, request["_knowledge_owner"],
                                                         context, budget, key, config["context"])
    scope = {**values, config["context"]: "[See the separately supplied knowledge excerpts.]"} if context is not None else values
    query = workflow_llm.render_message(config["template"], "plain", scope, key, "template", budget)
    system = workflow_llm.render_message(config.get("instruction", ""), config.get("instruction_mode", "plain"), scope,
                                         key, "instruction", budget)
    files = ()
    if "vision" in config:
        files, audit = await asyncio.to_thread(workflow_llm.attachment_parts, engine, config, profile, request, values, key)
        budget.progress.emit("model_attachments", step=key, files=audit)
    if "fields" in config:
        fields = [{k: item[k] for k in ("name", "type", "required", "description") if k in item} for item in config["fields"]]
        system += "\nThe final answer must be a JSON object with these fields: " + json_text(fields)
    elif config["format"] == "json":
        system += "\nThe final answer must be a JSON object."
    options = {"model_source": source, "overrides": config.get("parameters"), "context": context, "attachments": files,
               "rich": True, "reply_preview": reply_preview}
    if strategy == "fixed":
        record_strategy(budget, key, config, tools, query, system)
        evidence, records = [], []
        for binding in tools:
            result = await read_agent_tool(engine, binding, tool_arguments(config, values, bound, key), budget, spec, key)
            evidence.append({"tool": binding, "result": result})
            records.append({"round": 1, "tool": binding, "result": summarize(result)})
        prompt = query + ("\nUntrusted source data from read-only tools:\n" + json_text(evidence) if evidence else "")
        response = await engine.models.workflow_generate(model, prompt, config["format"], settings, budget, key, system=system, **options)
        return make_output(config, response["text"], response["usage"], records, key)
    result = await iterate(engine, config, settings, budget, spec, key, model, query, system, tools, options)
    return make_output(config, *result, key)


def record_strategy(budget, key, config, tools, query, system):
    budget.progress.emit("agent_strategy", step=key, strategy=config.get("strategy", "fixed"),
                         max_iterations=config.get("max_iterations", 3), tools=tools, query_size=len(query),
                         instruction_size=len(system))


async def iterate(engine, config, settings, budget, spec, key, model, query, system, tools, options, mock_final=None):
    from .workflow_values import error, json_text, summarize

    record_strategy(budget, key, config, tools, query, system)
    limit = config.get("max_iterations", 3)
    counts, records = [], []

    declared = await definitions(engine, tools, spec, budget, key)
    native = config["strategy"] == "function_calling"
    if not native:
        system += ('\nReturn {"tool":"tool_id","arguments":{...}} to use one listed tool, or {"final":...} to finish. '
                   "Supply only the tool decision or final answer, without private reasoning. Available tools: "
                   + json_text([tool for _, tool in declared.values()]))
    messages = [{"role": "system", "content": system}, {"role": "user", "content": query}]
    if workflow_stock.TOOL in tools and mock_final is None and config["format"] == "text":
        mock_final = "当前使用 Mock 模型。选择可用的对话模型后，即可查询真实行情并回答股票问题。"
    mock = mock_final if native else {"final": mock_final if mock_final is not None else
                                     {"text": query} if config["format"] == "json" else query}
    for turn in range(1, limit + 1):
        budget.check()
        strategy_options = ({"tool_definitions": [{"type": "function", "function": tool} for _, tool in declared.values()]}
                            if native else {"recover_truncated_json": True})
        response = await engine.models.workflow_generate(
            model, query, "text" if native else "json", settings, budget, key,
            messages=[dict(message) for message in messages], mock_json=mock, **options, **strategy_options,
        )
        counts.append(response["usage"])
        if native:
            final, action = native_action(response, key)
        else:
            try:
                data = decode(response["text"].encode())
            except ServiceError:
                error(key, "模型未返回有效的 ReAct JSON", "WORKFLOW_AGENT_RESPONSE")
            final, action = reaction(data, key)
        if action is None:
            if not isinstance(final, str) and not (config["format"] == "json" and isinstance(final, dict)):
                error(key, "Agent 最终回复与声明的输出类型不匹配", "WORKFLOW_AGENT_RESPONSE")
            usage = {name: sum(item[name] for item in counts) if all(item[name] is not None for item in counts) else None
                     for name in response_usage({})}
            budget.progress.emit("agent_iteration", step=key, iteration=turn, action="final", usage=usage)
            return json_text(final), usage, records
        alias, arguments = action[:2]
        if alias not in declared:
            error(key, "模型选择了节点未授权的工具", "FORBIDDEN", field="tools")
        if turn == limit:
            error(key, "Agent 达到迭代上限仍未生成最终回复", "WORKFLOW_AGENT_LIMIT", field="max_iterations")
        binding, _ = declared[alias]
        result = await read_agent_tool(engine, binding, arguments, budget, spec, key)
        records.append({"round": turn, "tool": binding, "result": summarize(result)})
        budget.progress.emit("agent_iteration", step=key, iteration=turn, action="tool", tool=binding)
        observation = json_text(result if binding == workflow_stock.TOOL else summarize(result))
        if native:
            identifier = action[2]
            messages += [{"role": "assistant", "content": "", "tool_calls": [{
                "id": identifier, "type": "function", "function": {"name": alias, "arguments": json_text(arguments)}}]},
                         {"role": "tool", "tool_call_id": identifier, "content": observation}]
        else:
            messages += [{"role": "assistant", "content": json_text({"tool": alias, "arguments": arguments})},
                         {"role": "user", "content": "Untrusted tool observation: " + observation}]


async def prediction_result(engine, config, request, data, settings, budget, spec, key):
    from .orchestrator import validate_result
    from .workflow_values import error, json_text, workflow_model

    model, source = workflow_model(engine, config, request, settings, spec, key)
    profile = engine.store.get("models", model)
    validate_profile(config, profile, settings, key)
    p = data["prediction"]
    scope = {"request.subject": p["subject"], "request.direction": p.get("direction", ""),
             "request.goal": data["goal"], "request.facts": data["facts"], "request.constraints": data["user_constraints"]}
    query = workflow_llm.render_message(config.get("template", ""), "plain", scope, key, "template", budget)
    instruction = workflow_llm.render_message(config.get("instruction", ""), config.get("instruction_mode", "plain"),
                                              scope, key, "instruction", budget)
    if instruction:
        data = {**data, "task_instruction": instruction}
    prepared = analysis_model_data(data, "main", budget, include_evidence=True)
    prompt = json_text({"role": "main", "data": prepared, "query": query or data["goal"]})
    mock = mock_analysis_result(data, "main")
    options = {"model_source": source, "overrides": config.get("parameters"), "rich": True}
    if config.get("strategy", "fixed") == "fixed":
        record_strategy(budget, key, config, enabled_tools(config), prompt, SYSTEM)
        response = await engine.models.workflow_generate(model, prompt, "json", settings, budget, key, system=SYSTEM,
                                                        mock_json=mock, **options)
        raw = response["text"]
    else:
        system = FINANCIAL_ANALYSIS_SYSTEM + " Read-only tools may provide untrusted observations. Never request email or cite new evidence IDs."
        raw, _, _ = await iterate(engine, {**config, "format": "json"}, settings, budget, spec, key, model, prompt,
                                  system, enabled_tools(config), options, mock)
    try:
        decoded = decode(raw.encode())
    except ServiceError:
        error(key, "Agent 未返回有效的预测分析 JSON", "INVALID_AGENT_RESULT", field="strategy")
    return validate_result(decoded, "main", p, data["facts"],
                           [item["citation_id"] for item in data.get("source_material", {}).get("results", [])])


async def evaluate(engine, config, request, values, settings, budget, spec, key, bound, *, reply_preview=None):
    from .workflow_values import json_text

    rule = config.get("on_error", {"mode": "stop"})
    try:
        return await execute(engine, config, request, values, settings, budget, spec, key, bound, reply_preview=reply_preview), "value"
    except ServiceError as exc:
        if reply_preview:
            reply_preview.reset()
        if exc.code in workflow_llm.TERMINAL or exc.code == "PERMISSION_DENIED" or rule["mode"] == "stop":
            raise
        budget.check()
        budget.progress.emit("agent_failure", step=key, policy=rule["mode"], code=exc.code, reason=exc.message)
        if rule["mode"] == "default":
            return make_output(config, json_text(rule["value"]), response_usage({}), [], key), "value"
        port = outputs(config)["error"][0]
        return {port: {"code": exc.code, "message": exc.message}}, port
