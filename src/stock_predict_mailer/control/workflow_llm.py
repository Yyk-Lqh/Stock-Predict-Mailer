"""Configuration and execution for the typed workflow LLM node."""
from __future__ import annotations

import asyncio
import base64
import json
import time

from jinja2 import StrictUndefined, TemplateError, Undefined, meta, nodes
from jinja2.runtime import LoopContext
from jinja2.sandbox import ImmutableSandboxedEnvironment
from jsonschema import Draft202012Validator
from jsonschema.exceptions import SchemaError

from ..agent_service.contracts import ServiceError, decode
from .models import response_usage, valid_workflow_parameter, workflow_model_parameters

CONFIG = {"shared_model", "messages", "schema", "separate_reasoning", "stream", "retry", "on_error",
          "vision", "memory_turns"}
OUTPUTS = {"text": "text", "reasoning_content": "text", "usage": "object"}
TERMINAL = {"CANCELLED", "TASK_TIMEOUT", "BUDGET_EXHAUSTED", "STEP_LIMIT", "FORBIDDEN", "WORKFLOW_PROFILE_CHANGED"}
CITATION_FIELDS = ("citation_id", "filename", "document_id", "source_hash", "source_version", "library_id")
class WorkflowTemplateEnvironment(ImmutableSandboxedEnvironment):
    def getattr(self, obj, attribute):
        if isinstance(obj, dict):
            return self.getitem(obj, attribute)
        if isinstance(obj, LoopContext) and attribute in ("index", "index0", "first", "last", "length"):
            return super().getattr(obj, attribute)
        return self.undefined(obj=obj, name=attribute)

    def is_safe_attribute(self, obj, attr, value):
        return isinstance(obj, LoopContext) and attr in ("index", "index0", "first", "last", "length")


ENV = WorkflowTemplateEnvironment(undefined=StrictUndefined, autoescape=False)
ENV.globals.clear()


def workflow_json(value):
    from .workflow_values import json_text

    if isinstance(value, Undefined):
        return str(value)
    return json_text(value)


ENV.filters["workflow_json"] = workflow_json
JINJA_NODES = (nodes.Output, nodes.TemplateData, nodes.Name, nodes.Getattr, nodes.Getitem, nodes.Const,
               nodes.If, nodes.For, nodes.Compare, nodes.Operand, nodes.And, nodes.Or, nodes.Not, nodes.Filter)


def typed_outputs(config):
    old = {field["name"] for field in config.get("fields", ())}
    result = {}
    types = {**OUTPUTS, **({"structured": "object"} if "schema" in config else {}),
             **({"error": "object"} if (config.get("on_error") or {}).get("mode") == "branch" else {})}
    for name, kind in types.items():
        port = name
        while port in old:
            port = "_llm_" + port if port == name else "_" + port
        result[name] = (port, kind)
    return result


def template_source(text):
    from .workflow_values import VARIABLE

    return VARIABLE.sub(lambda match: '{{ vars[' + json.dumps(match[1]) + '] }}', text)


def jinja_template(text, aliases=None):
    """Permit bounded control flow over JSON, with statically known workflow references."""
    from .workflow_values import REFERENCES

    source = template_source(text) if aliases is None else text
    tree = ENV.parse(source)
    parts = list(tree.find_all(nodes.Node))
    if len(parts) > 180 or any(not isinstance(item, JINJA_NODES) for item in parts):
        raise ValueError("Jinja2 仅支持变量、条件、比较、循环和字面量")
    if any(item.name != "workflow_json" or item.args or item.kwargs or item.dyn_args or item.dyn_kwargs
           for item in tree.find_all(nodes.Filter)):
        raise ValueError("Jinja2 只能使用受限的 JSON 文本转换")
    if any(loop.recursive or not isinstance(loop.target, nodes.Name) or loop.target.name == "vars"
           or any(loop.find_all(nodes.For)) for loop in tree.find_all(nodes.For)):
        raise ValueError("Jinja2 循环须为单层且使用普通局部变量")
    unknown = meta.find_undeclared_variables(tree) - {"vars", *(aliases or ())}
    if unknown:
        raise ValueError("Jinja2 使用了未绑定变量 · " + "、".join(sorted(unknown)))
    refs = []
    entries = [part for part in parts if isinstance(part, nodes.Getitem) and isinstance(part.node, nodes.Name) and part.node.name == "vars"]
    allowed = {id(part.node) for part in entries}
    if any(isinstance(part, nodes.Name) and part.name == "vars" and id(part) not in allowed for part in parts):
        raise ValueError("Jinja2 只能通过固定键访问上游变量")
    for item in entries:
        if not isinstance(item.arg, nodes.Const) or not isinstance(item.arg.value, str) or not REFERENCES.fullmatch(item.arg.value):
            raise ValueError("Jinja2 上游变量键无效")
        refs.append(item.arg.value)
    return ENV.from_string(source), refs


def check_schema(schema):
    remaining = 120

    def visit(part, depth):
        nonlocal remaining
        remaining -= 1
        if depth > 8 or remaining < 0 or not isinstance(part, dict):
            raise ValueError("Schema 的层级或字段数超出限制")
        allowed = {"type", "description", "properties", "required", "items", "enum", "additionalProperties"}
        if part.keys() - allowed or part.get("type") not in ("object", "array", "string", "number", "integer", "boolean", "null"):
            raise ValueError("Schema 只支持类型、属性、数组项、必填、描述、枚举和额外属性规则")
        properties = part.get("properties", {})
        if not isinstance(properties, dict) or type(part.get("additionalProperties", True)) is not bool:
            raise ValueError("Schema 对象属性无效")
        for child in properties.values():
            visit(child, depth + 1)
        if "items" in part:
            visit(part["items"], depth + 1)

    visit(schema, 0)
    if schema["type"] != "object" or len(json.dumps(schema, ensure_ascii=False, allow_nan=False).encode()) > 8000:
        raise ValueError("Schema 根须为对象，且总大小最多 8 KB")
    try:
        Draft202012Validator.check_schema(schema)
    except SchemaError as exc:
        raise ValueError(f"Schema 无效 · {'/'.join(map(str, exc.path)) or '$'}") from None


def schema_result(schema, data, key):
    from .workflow_values import error

    failed = next(Draft202012Validator(schema).iter_errors(data), None)
    if failed is not None:
        path = failed.json_path
        if failed.validator == "required" and isinstance(failed.instance, dict):
            path += "." + next((name for name in failed.validator_value if name not in failed.instance), "?")
        error(key, f"模型输出未通过 Schema 校验 · {path} · {failed.validator}", "WORKFLOW_MODEL_SCHEMA", field="schema")


def validate(cfg, key):
    from .workflow_values import REFERENCES, error, template_refs

    if "shared_model" in cfg and ("model" in cfg or not isinstance(cfg["shared_model"], str) or not cfg["shared_model"]):
        error(key, "请选择节点指定、共享或继承模型中的一种", field="model")
    if "messages" in cfg:
        messages = cfg["messages"]
        if (set(cfg) & {"template", "system", "assistant"} or not isinstance(messages, list) or not 1 <= len(messages) <= 12
                or not any(isinstance(item, dict) and item.get("role") == "user" for item in messages)):
            error(key, "请使用 1 至 12 条有序消息，至少包含一条 USER", field="messages")
        for i, item in enumerate(messages):
            field = f"messages.{i}"
            if (not isinstance(item, dict) or set(item) != {"role", "mode", "content"}
                    or item["role"] not in ("system", "user", "assistant") or item["mode"] not in ("plain", "jinja2")):
                error(key, "消息配置无效", field=field)
            if item["mode"] == "plain":
                template_refs(item["content"], key, field)
            elif not isinstance(item["content"], str) or not 1 <= len(item["content"].strip()) <= 4000:
                error(key, "Jinja2 模板须为 1 至 4000 字", field=field)
            else:
                try:
                    jinja_template(item["content"])
                except (ValueError, TemplateError, RecursionError) as exc:
                    error(key, f"Jinja2 模板无效 · {exc}", field=field)
    params = cfg.get("parameters", {})
    if not isinstance(params, dict) or {"max_tokens", "max_completion_tokens"} <= params.keys():
        error(key, "请选择一种输出 Token 上限并填写有效的模型参数", field="parameters")
    for name, value in params.items():
        if not valid_workflow_parameter(name, value):
            error(key, f"{name} 的参数类型或范围无效", field=f"parameters.{name}")
    for name in ("stream", "separate_reasoning"):
        if name in cfg and type(cfg[name]) is not bool:
            error(key, "须为开关值", field=name)
    if "schema" in cfg:
        if cfg["format"] != "json":
            error(key, "Schema 需要结构化 JSON 输出", field="schema")
        try:
            check_schema(cfg["schema"])
        except (ValueError, TypeError, RecursionError) as exc:
            error(key, str(exc), field="schema")
    if "retry" in cfg:
        rule = cfg["retry"]
        if (not isinstance(rule, dict) or set(rule) != {"count", "interval_ms", "backoff"}
                or type(rule["count"]) is not int or not 0 <= rule["count"] <= 3
                or type(rule["interval_ms"]) is not int or not 0 <= rule["interval_ms"] <= 10000
                or type(rule["backoff"]) not in (float, int) or not 1 <= rule["backoff"] <= 3):
            error(key, "重试须为 0 至 3 次，间隔 0 至 10000 毫秒，退避倍数 1 至 3", field="retry")
    if "memory_turns" in cfg and (type(cfg["memory_turns"]) is not int or not 0 <= cfg["memory_turns"] <= 5):
        error(key, "记忆须为 0 至 5 轮", field="memory_turns")
    if "vision" in cfg:
        vision = cfg["vision"]
        if (not isinstance(vision, dict) or set(vision) != {"source", "detail"} or not isinstance(vision["source"], str)
                or not REFERENCES.fullmatch(vision["source"]) or vision["detail"] not in ("auto", "low", "high")):
            error(key, "请选择上游文件及有效的视觉细节级别", field="vision")
    if "on_error" in cfg:
        rule = cfg["on_error"]
        if not isinstance(rule, dict) or rule.get("mode") not in ("stop", "default", "branch", "model"):
            error(key, "异常处理方式无效", field="on_error")
        mode = rule["mode"]
        if rule.keys() != {"mode"} | ({"value"} if mode == "default" else {"model"} if mode == "model" else set()):
            error(key, "异常处理配置无效", field="on_error")
        if mode == "default":
            to_output(cfg, rule["value"], key, default=True)


def validate_profile(cfg, profile, settings, key, field):
    from .workflow_values import error

    caps = profile.get("workflow_capabilities", ())
    if cfg.get("stream") and "stream" not in caps:
        error(key, "模型未声明聊天流式能力", "PARAMETER_UNSUPPORTED", field=field or "stream")
    if cfg.get("vision") and not set(caps).intersection({"image_url", "pdf_file"}):
        error(key, "模型未声明图像或 PDF 输入能力", "PARAMETER_UNSUPPORTED", field=field or "vision")
    for name in cfg.get("parameters", ()):
        if name not in profile["supported_parameters"]:
            error(key, f"此模型不支持 {name}", "PARAMETER_UNSUPPORTED", field=field or f"parameters.{name}")
    try:
        workflow_model_parameters(profile, settings, cfg.get("parameters", {}))
    except ServiceError as exc:
        error(key, exc.message, exc.code, field=field or "parameters.temperature")


def message_refs(cfg):
    from .workflow_values import VARIABLE

    if "messages" not in cfg:
        return [(ref, name) for name in ("template", "system", "assistant") for ref in VARIABLE.findall(cfg.get(name, ""))]
    return [(ref, f"messages.{i}") for i, message in enumerate(cfg["messages"])
            for ref in (jinja_template(message["content"])[1] if message["mode"] == "jinja2" else VARIABLE.findall(message["content"]))]


def render_message(text, mode, values, key, field, budget, *, bindings=None):
    from .workflow_values import VARIABLE, error, json_text

    def read(ref):
        if ref not in values:
            error(key, f"变量 {ref} 缺失，或其分支未执行", "WORKFLOW_VARIABLE_MISSING", field=field)
        return values[ref]

    if mode == "plain":
        result = VARIABLE.sub(lambda match: json_text(read(match[1])), text)
        if len(result.encode()) <= 12000:
            return result
    else:
        deadline = time.monotonic() + 0.2
        try:
            template, refs = jinja_template(text, bindings)
            scope = {name: read(ref) for name, ref in (bindings or {}).items()}
            scope["vars"] = {ref: read(ref) for ref in refs}
            inputs = scope["vars"] if bindings is None else scope
            if len(json.dumps(inputs, ensure_ascii=False, allow_nan=False).encode()) > 12000:
                raise ValueError("模板输入超过 12 KB")
            chunks, size = [], 0
            for chunk in template.generate(**scope):
                budget.check()
                size += len(chunk.encode())
                if time.monotonic() > deadline or size > 12000:
                    raise ValueError("模板超出执行时间或结果长度上限")
                chunks.append(chunk)
            if time.monotonic() > deadline:
                raise ValueError("模板超出执行时间上限")
            return "".join(chunks)
        except (ValueError, TypeError, TemplateError, RecursionError) as exc:
            reason = str(exc) if isinstance(exc, ValueError) else "变量或运算无效"
            error(key, f"Jinja2 渲染失败 · {reason}", "WORKFLOW_TEMPLATE", field=field)
    error(key, "渲染后的消息超过 12 KB", "INPUT_TOO_LARGE", field=field)


def to_output(cfg, response, key, *, default=False):
    from .workflow_values import bind_fields, error

    code = "INVALID_WORKFLOW" if default else "WORKFLOW_MODEL_JSON"
    if default:
        if not isinstance(response, str if cfg.get("format") == "text" else dict):
            error(key, "默认输出须与配置的输出类型一致", field="on_error")
        if len(json.dumps(response, ensure_ascii=False).encode()) > 4000:
            error(key, "默认输出最多 4 KB", field="on_error")
        text = response if isinstance(response, str) else json.dumps(response, ensure_ascii=False)
        response = {"text": text, "reasoning_content": "", "usage": response_usage({})}
    content = response["text"]
    if cfg["format"] == "json":
        try:
            content = decode(content.encode())
            json.dumps(content, ensure_ascii=False, allow_nan=False).encode()
        except (ServiceError, ValueError, RecursionError):
            error(key, "模型未返回结构化 JSON 内容", code, field="on_error" if default else "format")
        if not isinstance(content, dict):
            error(key, "模型未返回 JSON 对象", code, field="on_error" if default else "format")
        if "schema" in cfg:
            schema_result(cfg["schema"], content, key)
            response = {**response, "structured": content}
    ports = typed_outputs(cfg)
    output = {port: response[name] for name, (port, _) in ports.items() if name != "error"}
    if "fields" in cfg:
        content = bind_fields(cfg["fields"], content, key, "INVALID_WORKFLOW" if default else "WORKFLOW_VALUE")
        output.update(content)
    if "messages" not in cfg:
        legacy = {"value": content, **(content if "fields" in cfg else {})}
        if len(json.dumps(legacy, ensure_ascii=False, allow_nan=False).encode()) > 16_384:
            error(key, "节点输出超过 16 KiB", "WORKFLOW_VALUE")
    return {"value": content, **output}


def attachment_parts(engine, cfg, profile, request, values, key):
    from .workflow_values import error, matches_type, resolve

    vision = cfg["vision"]
    ref = vision["source"]
    value = resolve(values, ref, key)
    ids = [value] if matches_type(value, "file") else value
    if not matches_type(ids, "file_list") or not 1 <= len(ids) <= 3:
        error(key, "视觉输入需要 1 至 3 个已授权文件", "WORKFLOW_VALUE", field="vision")
    caps = profile.get("workflow_capabilities", ())
    attachments, evidence = [], []
    total = 0
    for did in ids:
        try:
            mime, filename, raw = engine.knowledge.model_attachment(request["_knowledge_owner"], did, 1_500_000 - total)
        except ServiceError as exc:
            error(key, exc.message, "FORBIDDEN" if exc.code == "NOT_FOUND" else exc.code, field="vision")
        total += len(raw)
        data = "data:" + mime + ";base64," + base64.b64encode(raw).decode()
        if mime.startswith("image/") and "image_url" in caps:
            attachments.append({"type": "image_url", "image_url": {"url": data, "detail": vision["detail"]}})
        elif mime == "application/pdf" and "pdf_file" in caps:
            attachments.append({"type": "file", "file": {"filename": filename, "file_data": data}})
        else:
            error(key, "所选模型不支持此文件直传，请先通过文档提取器提取文本", "PARAMETER_UNSUPPORTED", field="vision")
        evidence.append({"mime": mime, "bytes": len(raw)})
    return attachments, evidence


async def evaluate(engine, cfg, request, values, settings, budget, spec, key, *, reply_preview=None):
    from .workflow_values import json_text, resolve, workflow_model

    context = resolve(values, cfg["context"], key) if "context" in cfg else None
    if context is not None:
        origins = [{**{name: hit[name] for name in CITATION_FIELDS if name in hit},
                    "source_version": hit.get("source_version") or hit.get("document_id")} for hit in context]
        budget.progress.emit("model_context", step=key, source=cfg["context"], citations=origins)
    messages, system, assistant = None, "", ""
    history_scope = memory_scope(cfg, request, spec)
    # Keep retrieval excerpts in a dedicated data message, even when the prompt cites that variable.
    scope = {**values, cfg["context"]: "[See the separately supplied knowledge excerpts.]"} if context is not None else values
    if "messages" in cfg:
        messages = [{"role": item["role"], "content": render_message(item["content"], item["mode"], scope, key,
                                                                     f"messages.{i}", budget)}
                    for i, item in enumerate(cfg["messages"])]
        prompt = next(item["content"] for item in reversed(messages) if item["role"] == "user")
    else:
        legacy = {name: render_message(cfg[name], "plain", scope, key, name, budget)
                  for name in ("template", "system", "assistant") if name in cfg}
        prompt, system, assistant = legacy["template"], legacy.get("system", ""), legacy.get("assistant", "")
    current_user = prompt
    if "fields" in cfg:
        expected = [{k: field[k] for k in ("name", "type", "required", "description") if k in field} for field in cfg["fields"]]
        prompt += "\nReturn only a JSON object matching these fields: " + json_text(expected)
        if messages is not None:
            next(item for item in reversed(messages) if item["role"] == "user")["content"] = prompt
    if history_scope:
        history = engine.memory.llm_history(*history_scope, key, cfg["memory_turns"])
        budget.progress.emit("model_memory", step=key, turns=len(history) // 2)
        if history:
            if messages is None:
                messages = ([{"role": "system", "content": system}] if system else []) + (
                    [{"role": "assistant", "content": assistant}] if assistant else []) + [{"role": "user", "content": prompt}]
            index = max(i for i, item in enumerate(messages) if item["role"] == "user")
            messages[index:index] = history

    async def call(binding, fallback=False):
        pid, source = workflow_model(engine, binding, request, settings, spec, key)
        profile = engine.store.get("models", pid)
        files = ()
        if "vision" in cfg:
            files, audit = await asyncio.to_thread(attachment_parts, engine, cfg, profile, request, values, key)
            budget.progress.emit("model_attachments", step=key, files=audit)
        response = await engine.models.workflow_generate(
            pid, prompt, cfg["format"], settings, budget, key, overrides=cfg.get("parameters"),
            system=system, assistant=assistant, context=context, model_source="fallback" if fallback else source,
            messages=[dict(item) for item in messages] if messages is not None else None,
            schema=cfg.get("schema"), rich=True, separate=cfg.get("separate_reasoning", False),
            stream=cfg.get("stream", False), retry={"count": 0} if fallback else cfg.get("retry"), attachments=files,
            reply_preview=reply_preview,
        )
        return to_output(cfg, response, key), response

    rule = cfg.get("on_error", {"mode": "stop"})
    try:
        output, response = await call(cfg)
    except ServiceError as exc:
        if reply_preview:
            reply_preview.reset()
        if exc.code in TERMINAL or rule["mode"] == "stop":
            raise
        budget.check()
        budget.progress.emit("model_failure", step=key, policy=rule["mode"], code=exc.code, reason=exc.message)
        if rule["mode"] == "branch":
            port, _ = typed_outputs(cfg)["error"]
            return {port: {"code": exc.code, "message": exc.message}}, port
        if rule["mode"] == "default":
            return to_output(cfg, rule["value"], key, default=True), "value"
        output, response = await call({"model": rule["model"]}, fallback=True)
    if history_scope and current_user.strip() and response["text"].strip():
        engine.memory.llm_remember(*history_scope, key, budget.progress.tid, current_user, response["text"])
    return output, None


def memory_scope(cfg, request, spec):
    if (cfg.get("memory_turns") and not spec.get("debug") and spec.get("flow") and not spec["flow"].get("trigger")
            and request.get("_owner") and request.get("conversation_id")):
        return request["_owner"], request["conversation_id"]
