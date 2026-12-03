"""Child workflows for iteration and loop nodes."""
from __future__ import annotations

import asyncio
import time
from graphlib import TopologicalSorter

from ..agent_service.contracts import ServiceError
from . import workflow_branch, workflow_expression
from .execution import Progress

INPUTS = {"iteration": ("item", "index"), "loop": ("state", "round")}
NODE_TYPES = {"input", "output", "code", "template", "list", "branch", "aggregate", "assign"}
MAX_NODES = 8
MAX_EDGES = 16
ITEM_FAILURES = {"WORKFLOW_VALUE", "WORKFLOW_EXPRESSION", "WORKFLOW_TEMPLATE",
                 "WORKFLOW_VARIABLE_MISSING", "WORKFLOW_NO_OUTPUT", "WORKFLOW_NO_MATCH"}


def validate_repeat(kind, config, body, key):
    from . import workflow_values as values

    output = next(item["data"]["config"] for item in body["nodes"] if item["data"]["type"] == "output")
    fields = {field["name"]: field for field in output.get("fields", ()) if field["required"]}
    if "result_field" in config and (not isinstance(config["result_field"], str) or config["result_field"] not in fields):
        values.error(key, "子流程结果字段须为已声明的必填输出", field="body")
    if kind == "iteration":
        if (type(config.get("parallel", 1)) is not int or not 1 <= config.get("parallel", 1) <= 10
                or type(config.get("flatten", False)) is not bool):
            values.error(key, "并行数须为 1 至 10，扁平化须为布尔值", field="parallel")
        return
    if "break_field" in config and (not isinstance(config["break_field"], str) or
                                    fields.get(config["break_field"], {}).get("type") != "boolean" or
                                    config["break_field"] == config.get("result_field")):
        values.error(key, "请从子流程必填输出选择布尔型退出标记", field="break_field")
    if "variables" not in config:
        if "conditions" in config or "logic" in config:
            values.error(key, "请先设置循环变量", field="conditions")
        return
    rows = config["variables"]
    declared = next(item["data"]["config"]["fields"] for item in body["nodes"] if item["data"]["type"] == "input")
    if (not isinstance(rows, list) or len(rows) > 8 or config.get("source") or "until" in config or
            next(field["type"] for field in declared if field["name"] == "state") != "object"):
        values.error(key, "循环变量需要对象类型的子流程状态，最多 8 条", field="variables")
    if config.get("break_field") is not None and config["break_field"] in [row.get("name") for row in rows if isinstance(row, dict)]:
        values.error(key, "退出标记不能与循环变量同名", field="break_field")
    types = {"local.round": "number"}
    for row in rows:
        if (not isinstance(row, dict) or set(row) not in ({"name", "type", "value"}, {"name", "type", "source"}) or
                not values.valid_node_name(row["name"]) or row["name"] in ("value", "rounds", "round") or
                row["type"] not in values.TYPES or "local." + row["name"] in types):
            values.error(key, "循环变量需要唯一名称、类型和初始值", field="variables")
        if "value" in row:
            values.check_value(row, row["value"], key, "INVALID_WORKFLOW")
        types["local." + row["name"]] = row["type"]
    if config.get("logic", "and") not in ("and", "or") or not isinstance(config.get("conditions", []), list):
        values.error(key, "循环终止条件配置无效", field="conditions")
    if tests := config.get("conditions"):
        case = {"id": "until", "label": "循环终止条件", "logic": config.get("logic", "and"), "conditions": tests}
        workflow_branch.validate(case, key)
        for test in tests:
            if not test.get("source") or any(ref.startswith("local.") and ref not in types
                                             for ref in (test["source"], test.get("compare_ref", ""))):
                values.error(key, "循环条件需要已声明的变量", field="conditions")
        validate_loop_conditions(config, {}, key)


def validate_loop_conditions(config, upstream_types, key):
    if tests := config.get("conditions"):
        case = {"id": "until", "conditions": tests}
        types = {**upstream_types, "local.round": "number", **{"local." + row["name"]: row["type"] for row in config["variables"]}}
        workflow_branch.validate_types({"cases": [case]}, types, key)


def repeat_references(config):
    yield from ((row["source"], row["type"]) for row in config.get("variables", ()) if "source" in row)
    for test in config.get("conditions", ()):
        expected = "number" if test["operation"] in workflow_branch.ORDERED else "text" if test["operation"] in workflow_branch.TEXT else "any"
        for key in ("source", "compare_ref"):
            if key in test and not test[key].startswith("local."):
                yield test[key], expected


def validate(raw, kind, key):
    from . import workflow, workflow_wiring
    from . import workflow_values as values

    try:
        graph = workflow_wiring.draft_graph(raw)
        if not 2 <= len(graph["nodes"]) <= MAX_NODES or len(graph["edges"]) > MAX_EDGES:
            raise ServiceError("INVALID_WORKFLOW", f"子流程需要 2 至 {MAX_NODES} 个节点，最多 {MAX_EDGES} 条连线")
        if any(item["data"].get("type") not in NODE_TYPES for item in graph["nodes"]):
            raise ServiceError("INVALID_WORKFLOW", "子流程只支持输入、输出、代码执行、模板、列表、条件分支、变量聚合和赋值")
        starts = [item["data"].get("config", {}) for item in graph["nodes"] if item["data"]["type"] == "input"]
        outputs = [item for item in graph["nodes"] if item["data"]["type"] == "output"]
        if len(starts) != 1 or len(outputs) != 1 or {"schedule", "webhook", "integration"} & starts[0].keys():
            raise ServiceError("INVALID_WORKFLOW", "子流程需要一个手动输入和一个输出")
        if starts[0].get("session_variables"):
            raise ServiceError("INVALID_WORKFLOW", "子流程输入使用本次迭代或循环的局部变量")
        declared = values.fields({**starts[0], "_input": True}, key)
        data, counter = INPUTS[kind]
        if ({field["name"] for field in declared} != {data, counter}
                or any(field.get("prefill") or field["type"] not in values.TYPES for field in declared)
                or next(field for field in declared if field["name"] == counter)["type"] != "number"):
            raise ServiceError("INVALID_WORKFLOW", f"子流程输入须声明 {data} 和数值 {counter}，并允许本轮赋值")
        normalized, _ = workflow.validate_graph(graph, None, None)
        return normalized
    except ServiceError as exc:
        values.error(key, f"子流程配置 · {exc.message}", field="body")


class RoundProgress(Progress):
    """Charge the parent step budget and collect child events by their local node IDs."""

    def __init__(self, parent):
        super().__init__(parent.store, parent.tid, parent.budget)
        self.parent = parent
        self.nodes = {}

    def reserve_step(self, count=True):
        self.parent.reserve_step(count)

    def emit(self, kind, **data):
        if kind == "step":
            item = self.nodes.setdefault(data["step"], {"node": data["step"], "label": data["label"]})
            item.update({name: data[name] for name in ("status", "code", "duration_ms") if name in data})
        elif kind == "branch":
            self.nodes[data["step"]]["selected"] = data["selected"]
        elif kind == "workflow_code_attempt":
            self.nodes[data["step"]].setdefault("attempts", []).append({
                name: data[name] for name in ("attempt", "status", "code") if name in data})
        elif kind == "workflow_code_exit":
            self.nodes[data["step"]]["exit"] = data["selected"]


async def evaluate(engine, kind, config, source, settings, budget, progress, key, *, upstream=None):
    from . import workflow_values as values

    graph = config["body"]
    locals_ = config.get("variables")
    field, counter = INPUTS[kind]
    entry = next(node["data"]["config"] for node in graph["nodes"] if node["data"]["type"] == "input")
    declared = next(item for item in entry["fields"] if item["name"] == field)
    predecessors = {node["id"]: [] for node in graph["nodes"]}
    for connection in graph["edges"]:
        predecessors[connection["target"]].append(connection["source"])
    spec = {"graph": graph, "debug": None, "order": list(TopologicalSorter(predecessors).static_order())}

    async def execute(value, ordinal):
        started = time.monotonic()
        child = RoundProgress(progress)
        receipt = {"step": key, "mode": kind, "index": ordinal}

        def emit(status, **details):
            progress.emit("workflow_subgraph_round", status=status, nodes=list(child.nodes.values()),
                          duration_ms=round((time.monotonic() - started) * 1000), **receipt, **details)

        try:
            values.check_value(declared, value, key, "WORKFLOW_VALUE")
            request = {"message": "", "parameters": {field: value, counter: ordinal}}
            result = await values.run(engine, spec, request, settings, budget, child)
            output = result["workflow_outputs"][0]["value"]
            should_break = bool(config.get("break_field") and output[config["break_field"]])
            if "result_field" in config:
                output = output[config["result_field"]]
            elif "break_field" in config:
                output = {name: value for name, value in output.items() if name != config["break_field"]}
            if kind == "loop":
                values.check_value(declared, output, key, "WORKFLOW_VALUE")
                if locals_ is not None:
                    output = {row["name"]: output.get(row["name"], value[row["name"]]) for row in locals_}
                    for row in locals_:
                        values.check_value(row, output[row["name"]], key, "WORKFLOW_VALUE")
                    values.check_value(declared, output, key, "WORKFLOW_VALUE")
        except asyncio.CancelledError:
            emit("canceled", code="CANCELLED")
            raise
        except ServiceError as exc:
            emit("canceled" if exc.code == "CANCELLED" else "failed", code=exc.code, reason=exc.message)
            raise
        emit("completed", output=values.summarize(output))
        return output, should_break

    if kind == "iteration":
        if not isinstance(source, list) or len(source) > config["limit"]:
            values.error(key, f"迭代需要不超过 {config['limit']} 项的列表", "WORKFLOW_ITERATION_LIMIT")
        async def one(index, item):
            budget.check()
            try:
                value, _ = await execute(item, index)
                return True, value
            except ServiceError as exc:
                if exc.code not in ITEM_FAILURES or config["on_error"] == "stop":
                    raise
                return False, None

        result, skipped, pending = [], 0, iter(enumerate(source))
        parallel = config.get("parallel", 1)
        while batch := [pair for _, pair in zip(range(parallel), pending, strict=False)]:
            if parallel == 1:
                completed = [await one(*batch[0])]
            else:
                # Each item has an independent local scope and shares the parent budget.
                tasks = [asyncio.create_task(one(index, item)) for index, item in batch]
                try:
                    completed = await asyncio.gather(*tasks)
                finally:
                    for task in tasks:
                        if not task.done():
                            task.cancel()
                    await asyncio.gather(*tasks, return_exceptions=True)
            for ok, value in completed:
                skipped += int(not ok)
                if ok or config["on_error"] == "null":
                    result.extend(value if config.get("flatten") and isinstance(value, list) else [value])
        return {"value": result, "processed": len(source), "skipped": skipped}

    values.check_value(declared, source, key, "WORKFLOW_VALUE")
    until = (workflow_expression.compile_expression(config["until"], {field, counter}, key, "停止条件")
             if "until" in config else None)
    break_reached = False
    for index in range(config["limit"] + 1):
        budget.check()
        scoped = {**(upstream or {}), "local.round": index,
                  **({"local." + name: item for name, item in source.items()} if locals_ is not None else {})}
        tests = config.get("conditions", ())
        combine = all if config.get("logic", "and") == "and" else any
        condition = False if break_reached else (
            workflow_expression.evaluate(until, {field: source, counter: index}, key) if until is not None else
            bool(tests) and combine(workflow_branch.check(test, test["source"], scoped, key, "conditions", legacy=False) for test in tests))
        if type(condition) is not bool:
            values.error(key, "停止条件需要返回布尔值", "WORKFLOW_VALUE")
        if break_reached or condition or index == config["limit"]:
            reason = "break" if break_reached else "condition" if condition else "limit"
            progress.emit("workflow_subgraph_stop", step=key, reason=reason, rounds=index)
            return {"value": source, "rounds": index, **(source if locals_ is not None else {})}
        source, break_reached = await execute(source, index)
