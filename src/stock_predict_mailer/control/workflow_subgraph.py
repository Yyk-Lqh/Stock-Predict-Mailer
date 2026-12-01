"""Sequential child workflows for iteration and loop nodes."""
from __future__ import annotations

import asyncio
import time
from graphlib import TopologicalSorter

from ..agent_service.contracts import ServiceError
from . import workflow_expression
from .execution import Progress

INPUTS = {"iteration": ("item", "index"), "loop": ("state", "round")}
NODE_TYPES = {"input", "output", "code", "template", "list", "branch", "aggregate", "assign"}
MAX_NODES = 8
MAX_EDGES = 16
ITEM_FAILURES = {"WORKFLOW_VALUE", "WORKFLOW_EXPRESSION", "WORKFLOW_TEMPLATE",
                 "WORKFLOW_VARIABLE_MISSING", "WORKFLOW_NO_OUTPUT", "WORKFLOW_NO_MATCH"}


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


async def evaluate(engine, kind, config, source, settings, budget, progress, key):
    from . import workflow_values as values

    graph = config["body"]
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
            if "result_field" in config:
                output = output[config["result_field"]]
            if kind == "loop":
                values.check_value(declared, output, key, "WORKFLOW_VALUE")
        except asyncio.CancelledError:
            emit("canceled", code="CANCELLED")
            raise
        except ServiceError as exc:
            emit("canceled" if exc.code == "CANCELLED" else "failed", code=exc.code, reason=exc.message)
            raise
        emit("completed", output=values.summarize(output))
        return output

    if kind == "iteration":
        if not isinstance(source, list) or len(source) > config["limit"]:
            values.error(key, f"迭代需要不超过 {config['limit']} 项的列表", "WORKFLOW_ITERATION_LIMIT")
        result, skipped = [], 0
        for index, item in enumerate(source):
            budget.check()
            try:
                result.append(await execute(item, index))
            except ServiceError as exc:
                if exc.code not in ITEM_FAILURES or config["on_error"] == "stop":
                    raise
                skipped += 1
                if config["on_error"] == "null":
                    result.append(None)
        return {"value": result, "processed": len(source), "skipped": skipped}

    values.check_value(declared, source, key, "WORKFLOW_VALUE")
    until = (workflow_expression.compile_expression(config["until"], {field, counter}, key, "停止条件")
             if "until" in config else None)
    for index in range(config["limit"] + 1):
        budget.check()
        condition = until is not None and workflow_expression.evaluate(until, {field: source, counter: index}, key)
        if type(condition) is not bool:
            values.error(key, "停止条件需要返回布尔值", "WORKFLOW_VALUE")
        if condition or index == config["limit"]:
            progress.emit("workflow_subgraph_stop", step=key, reason="condition" if condition else "limit", rounds=index)
            return {"value": source, "rounds": index}
        source = await execute(source, index)
