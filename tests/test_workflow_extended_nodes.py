"""Execute the remaining node types through saved workflows and the task APIs."""
import asyncio
import json
import os
import threading
import time
import unittest
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from unittest.mock import patch

import httpx

import test_workflow_nodes as existing
from stock_predict_mailer.agent_service.contracts import utcnow
from stock_predict_mailer.control import workflow_expression, workflow_http, workflow_values
from stock_predict_mailer.control.server import make_server
from test_workflow_chat import BASE, MODE
from test_workflow_nodes import edge, node


def field(name, kind, *, required=True):
    return {"name": name, "type": kind, "required": required}


def chain(*nodes):
    return {"version": 2, "nodes": list(nodes),
            "edges": [edge(left["id"], right["id"]) for left, right in zip(nodes[:-1], nodes[1:], strict=True)]}


def calculation_body(value, count, expression):
    return chain(node("start", "input", fields=[field(value, "number"), field(count, "number")]),
                 node("compute", "code", source=f"start.{value}", expression=expression, value_type="number"),
                 node("output", "output", source="compute.value", format="json"))


class ExtendedWorkflowTests(unittest.TestCase):
    setUp = existing.VariableWorkflowTests.setUp
    tearDown = existing.VariableWorkflowTests.tearDown
    access = existing.VariableWorkflowTests.access
    save = existing.VariableWorkflowTests.save
    terminal = existing.VariableWorkflowTests.terminal
    submit = existing.VariableWorkflowTests.submit
    run_flow = existing.VariableWorkflowTests.run_flow
    result = existing.VariableWorkflowTests.result
    events = existing.VariableWorkflowTests.events

    def test_code_main_outputs_retry_defaults_and_exception_route(self):
        self.access()
        config = {"program": "def main(a: int, b: int) -> dict:\n    total = a / b\n    return {'result': total}",
                  "bindings": [{"name": "a", "source": "start.a"}, {"name": "b", "source": "start.b"}],
                  "fields": [field("result", "number")], "retry": {"count": 1, "delay_ms": 0},
                  "on_error": {"mode": "default", "output": {"result": 0}}}
        graph = chain(node("start", "input", fields=[field("a", "number"), field("b", "number")]),
                      node("calculate", "code", **config),
                      node("template", "template", mode="jinja2", bindings=[{"name": "total", "source": "calculate.result"}],
                           template="结果 {{ total }}"),
                      node("output", "output", source="template.output", format="text"))
        flow = self.save("命名代码和模板输出", graph)
        self.assertEqual(self.result(self.run_flow(flow, "", a=8, b=2)), "结果 4.0")
        failed = self.run_flow(flow, "", a=8, b=0)
        self.assertEqual(self.result(failed), "结果 0")
        self.assertEqual([item["attempt"] for item in self.events(failed) if item["kind"] == "workflow_code_attempt"], [1, 2])
        self.assertIn("default", [item.get("selected") for item in self.events(failed) if item["kind"] == "workflow_code_exit"])
        graph["nodes"][1]["data"]["config"]["on_error"] = {"mode": "branch"}
        graph["nodes"].append(node("fallback", "output", format="json", source="calculate.error"))
        graph["edges"].append(edge("calculate", "fallback", "error"))
        branch = self.save("异常出口", graph)
        result = self.run_flow(branch, "", a=8, b=0)
        self.assertEqual(self.result(result)["code"], "WORKFLOW_EXPRESSION")
        self.assertTrue(any(item.get("step") == "template" and item.get("status") == "skipped" for item in self.events(result)))

    def test_python_main_rejects_unavailable_syntax(self):
        from stock_predict_mailer.control import workflow_values

        config = {"program": "def main():\n    import math\n    return {'result': 1}",
                  "fields": [field("result", "number")], "bindings": []}
        with self.assertRaises(workflow_values.FieldError) as error:
            workflow_values.validate_config("code", config, "calculate")
        self.assertEqual(error.exception.field, "program")

    def test_iteration_child_flow_preserves_order_and_shares_parent_budget(self):
        self.access()
        body = calculation_body("item", "index", "12 / value")
        graph = chain(node("start", "input", fields=[field("items", "list")]),
                      node("each", "iteration", source="start.items", body=body, limit=8, on_error="null"),
                      node("output", "output", source="each.value", format="json"))
        flow = self.save("逐项子流程", graph)
        task = self.run_flow(flow, "", items=[3, 0, 4])
        self.assertEqual(self.result(task), [4, None, 3])
        events = self.events(task)
        rounds = [event for event in events if event["kind"] == "workflow_subgraph_round"]
        self.assertEqual([(item["step"], item["index"], item["status"]) for item in rounds],
                         [("each", 0, "completed"), ("each", 1, "failed"), ("each", 2, "completed")])
        self.assertEqual(rounds[1]["code"], "WORKFLOW_EXPRESSION")
        self.assertEqual([(item["node"], item["status"]) for item in rounds[1]["nodes"]],
                         [("start", "completed"), ("compute", "failed")])
        self.assertFalse(any(event.get("step") == "compute" for event in events))
        receipt = self.client.get(f"{BASE}/{flow['id']}/runs/{task['id']}", headers=MODE).json()
        frozen = receipt["task"]["metadata"]["workflow"]["graph"]["nodes"][1]["data"]["config"]["body"]
        self.assertEqual(frozen["nodes"][1]["data"]["config"]["expression"], "12 / value")
        self.assertEqual(len([event for event in self.events(task) if event["kind"] == "workflow_subgraph_round"]), 3)
        self.assertEqual(self.result(self.run_flow(flow, "", items=[])), [])

        siblings = graph["nodes"][1]["data"]["config"]
        siblings["on_error"] = "skip"
        skip = self.save("跳过失败项", graph)
        self.assertEqual(self.result(self.run_flow(skip, "", items=[0, 3])), [4])
        limited = self.run_flow(skip, "", items=[1, 2, 3, 4, 5, 6])
        self.assertEqual(limited["metadata"]["error"]["code"], "STEP_LIMIT")
        siblings["on_error"] = "stop"
        stop = self.save("停止失败项", graph)
        failed = self.run_flow(stop, "", items=[0, 3])
        self.assertEqual(failed["metadata"]["error"]["code"], "WORKFLOW_EXPRESSION")
        self.assertEqual(len([event for event in self.events(failed) if event["kind"] == "workflow_subgraph_round"]), 1)

    def test_iteration_replays_child_code_attempts_and_default_exit(self):
        self.access()
        body = chain(node("start", "input", fields=[field("item", "number"), field("index", "number")]),
                     node("compute", "code", program="def main(item):\n    return {'result': 12 / item}",
                          bindings=[{"name": "item", "source": "start.item"}], fields=[field("result", "number")],
                          retry={"count": 1, "delay_ms": 0}, on_error={"mode": "default", "output": {"result": 0}}),
                     node("output", "output", format="json", source="compute.result"))
        graph = chain(node("start", "input", fields=[field("items", "list")]),
                      node("each", "iteration", source="start.items", body=body, limit=8, on_error="stop"),
                      node("output", "output", source="each.value", format="json"))
        flow = self.save("回放子流程代码重试", graph)
        task = self.run_flow(flow, "", items=[3, 0])
        self.assertEqual(self.result(task), [4, 0])

        response = self.client.get(f"{BASE}/{flow['id']}/runs/{task['id']}", headers=MODE)
        self.assertEqual(response.status_code, 200, response.text)
        rounds = [item for item in self.events(response.json()["task"]) if item["kind"] == "workflow_subgraph_round"]
        computed = [next(item for item in run["nodes"] if item["node"] == "compute") for run in rounds]
        self.assertEqual([item.get("exit") for item in computed], ["value", "default"])
        self.assertEqual([item.get("attempts") for item in computed], [
            [{"attempt": 1, "status": "completed"}],
            [{"attempt": 1, "status": "failed", "code": "WORKFLOW_EXPRESSION"},
             {"attempt": 2, "status": "failed", "code": "WORKFLOW_EXPRESSION"}],
        ])

    def test_loop_child_flow_carries_state_until_condition_or_round_limit(self):
        self.access()
        body = calculation_body("state", "round", "value + 2")
        graph = chain(node("start", "input", fields=[field("initial", "number")]),
                      node("loop", "loop", source="start.initial", body=body, until="state >= 4", limit=3),
                      node("output", "output", source="loop.value", format="json"))
        flow = self.save("循环子流程", graph)
        task = self.run_flow(flow, "", initial=0)
        self.assertEqual(self.result(task), 4)
        events = self.events(task)
        self.assertEqual([event["output"] for event in events if event["kind"] == "workflow_subgraph_round"], [2, 4])
        early = next(event for event in events if event["kind"] == "workflow_subgraph_stop")
        self.assertEqual((early["reason"], early["rounds"]), ("condition", 2))
        self.assertEqual(self.result(self.run_flow(flow, "", initial=6)), 6)

        del graph["nodes"][1]["data"]["config"]["until"]
        bounded = self.run_flow(self.save("固定轮数", graph), "", initial=0)
        self.assertEqual(self.result(bounded), 6)
        stop = next(event for event in self.events(bounded) if event["kind"] == "workflow_subgraph_stop")
        self.assertEqual((stop["reason"], stop["rounds"]), ("limit", 3))

        cfg = body["nodes"][1]["data"]["config"]
        cfg.update(expression='"wrong type"', value_type="text")
        wrong = self.run_flow(self.save("循环状态类型校验", graph), "", initial=0)
        self.assertEqual(wrong["metadata"]["error"]["code"], "WORKFLOW_VALUE")

        body["nodes"][1]["data"]["type"] = "human"
        validated = self.client.post("/api/workflows/validate", headers=MODE, json={
            "workflow": {"mode": "custom", "key": "loop-validation", "graph": graph}}).json()
        self.assertFalse(validated["runnable"])
        self.assertTrue(any(item.get("node") == "loop" and item.get("field") == "body" for item in validated["issues"]))

    def test_named_repeat_fields_require_a_named_child_output(self):
        self.access()
        for kind, source_type, value, counter, config, field_name in (
            ("iteration", "list", "item", "index", {"result_field": "value", "on_error": "stop"}, "body"),
            ("loop", "number", "state", "round", {"break_field": "stop"}, "break_field"),
        ):
            with self.subTest(kind=kind):
                graph = chain(node("start", "input", fields=[field("initial", source_type)]),
                              node("repeat", kind, source="start.initial", limit=3,
                                   body=calculation_body(value, counter, "value"), **config),
                              node("out", "output", format="json", source="repeat.value"))
                response = self.client.post("/api/workflows/validate", headers=MODE, json={
                    "workflow": {"mode": "custom", "key": "invalid-repeat-output", "graph": graph}})
                self.assertEqual(response.status_code, 200, response.text)
                self.assertFalse(response.json()["runnable"])
                self.assertTrue(any(issue.get("node") == "repeat" and issue.get("field") == field_name
                                    for issue in response.json()["issues"]), response.text)

    def test_parallel_iteration_selects_and_flattens_named_results(self):
        self.access()
        body = chain(node("local", "input", fields=[field("item", "number"), field("index", "number")]),
                     node("calculate", "code", source="local.item", expression="[12 / value, value]", value_type="list"),
                     node("result", "output", format="json", fields=[{**field("part", "list"), "source": "calculate.value"}]))
        graph = chain(node("start", "input", fields=[field("items", "list")]),
                      node("repeat", "iteration", source="start.items", body=body, result_field="part",
                           parallel=3, flatten=True, limit=6, on_error="null"),
                      node("output", "output", source="repeat.value", format="json"))
        flow = self.save("并行迭代", graph)
        active, peak = 0, 0
        evaluate = workflow_values.evaluate

        async def with_delay(engine, item, request, values, settings, budget, spec, key, bound, progress, session):
            nonlocal active, peak
            if key != "calculate":
                return await evaluate(engine, item, request, values, settings, budget, spec, key, bound, progress, session)
            active += 1
            peak = max(peak, active)
            try:
                await asyncio.sleep((3 - values["local.index"]) * 0.015)
                return await evaluate(engine, item, request, values, settings, budget, spec, key, bound, progress, session)
            finally:
                active -= 1

        with patch.object(workflow_values, "evaluate", side_effect=with_delay):
            run = self.run_flow(flow, "", items=[3, 0, 4])
        self.assertEqual(peak, 3)
        self.assertEqual(self.result(run), [4, 3, None, 3, 4])
        self.assertEqual({event["index"]: event["status"] for event in self.events(run) if event["kind"] == "workflow_subgraph_round"},
                         {0: "completed", 1: "failed", 2: "completed"})
        graph["nodes"][1]["data"]["config"].update(flatten=False, on_error="skip")
        self.assertEqual(self.result(self.run_flow(self.save("并行保留结果结构", graph), "", items=[3, 0, 4])), [[4, 3], [3, 4]])

    def test_files_to_extracted_values_to_iteration_runs_debugs_and_replays(self):
        token = self.access()
        owner = self.server.engine.memory.owner(token)
        knowledge = self.server.engine.knowledge
        ignored = knowledge.upload(owner, "ignored.md", b"not JSON", None)
        source = knowledge.upload(owner, "prices.txt", b'{"prices":[0,3],"verified":false}', None)
        self.assertEqual([knowledge.process_one()["status"] for _ in range(2)], ["ready", "ready"])
        graph = chain(
            node("start", "input", fields=[field("files", "file_list")]),
            node("select", "list", source="start.files", pipeline={
                "item_type": "file", "filter": {"field": "extension", "operator": "eq", "value": "TXT"}}),
            node("document", "document", source="select.first_record"),
            node("extract", "extract", source="document.text", fields=[field("prices", "list"), field("verified", "boolean")]),
            node("repeat", "iteration", source="extract.prices", on_error="stop", limit=3,
                 body=calculation_body("item", "index", "value * 2")),
            node("out", "output", format="json", fields=[
                {**field("prices", "list"), "source": "repeat.value"},
                {**field("verified", "boolean"), "source": "extract.verified"}]),
        )
        flow = self.save("文件提取与迭代", graph)
        files = [ignored["id"], source["id"]]
        task = self.run_flow(flow, "", files=files)
        expected = {"prices": [0, 6], "verified": False}
        self.assertEqual(self.result(task), expected)
        events = self.events(task)
        self.assertEqual(next(event["output_count"] for event in events if event["kind"] == "workflow_list"), 1)
        self.assertEqual([event["output"] for event in events if event["kind"] == "workflow_subgraph_round"], [0, 6])
        debug_response = self.client.post("/api/tasks", headers=MODE, json={
            "message": "", "parameters": {"files": files},
            "workflow": {"mode": "custom", "key": uuid.uuid4().hex, "graph": flow["graph"], "debug": "repeat"},
        })
        self.assertEqual(debug_response.status_code, 202, debug_response.text)
        debug = self.terminal(debug_response.json()["id"])
        self.assertEqual(debug["status"]["state"], "completed", debug["metadata"])
        self.assertEqual([event["output"] for event in self.events(debug) if event["kind"] == "workflow_subgraph_round"], [0, 6])
        self.assertFalse(any(event.get("step") == "out" for event in self.events(debug)))
        graph["nodes"][4]["data"]["config"]["body"]["nodes"][1]["data"]["config"]["expression"] = "value * 3"
        revised = self.client.put(f"{BASE}/{flow['id']}", headers=MODE, json={
            "base_revision": flow["revision"], "name": flow["name"], "graph": graph})
        self.assertEqual(revised.status_code, 200, revised.text)
        current = self.run_flow(revised.json(), "", files=files)
        self.assertEqual(self.result(current), {**expected, "prices": [0, 9]})
        frozen = self.client.get(f"{BASE}/{flow['id']}/runs/{task['id']}", headers=MODE).json()["task"]
        self.assertEqual(self.result(frozen), expected)
        config = frozen["metadata"]["workflow"]["graph"]["nodes"][4]["data"]["config"]
        self.assertEqual(config["body"]["nodes"][1]["data"]["config"]["expression"], "value * 2")

    def test_named_loop_variables_conditions_and_child_exit(self):
        self.access()
        body = chain(node("local", "input", fields=[field("state", "object"), field("round", "number")]),
                     node("update", "code", program='def main(s):\n    return {"count": s["count"] + 1, "finish": s["count"] >= 2}',
                          bindings=[{"name": "s", "source": "local.state"}], fields=[field("count", "number"), field("finish", "boolean")]),
                     node("result", "output", format="json", fields=[{**field("count", "number"), "source": "update.count"},
                                                                      {**field("finish", "boolean"), "source": "update.finish"}]))
        graph = chain(node("start", "input", fields=[field("initial", "number")]),
                      node("repeat", "loop", body=body, limit=5, break_field="finish", variables=[
                          {"name": "count", "type": "number", "source": "start.initial"}, {"name": "valid", "type": "boolean", "value": False}],
                           logic="and", conditions=[{"source": "local.count", "operation": "gte", "match": 2},
                                                    {"source": "local.valid", "operation": "equals", "match": False}]),
                      node("output", "output", source="repeat.value", format="json"))
        run = self.run_flow(self.save("具名循环状态", graph), "", initial=0)
        self.assertEqual(self.result(run), {"count": 2, "valid": False})
        rounds = [event for event in self.events(run) if event["kind"] == "workflow_subgraph_round"]
        self.assertEqual([event["output"] for event in rounds], [{"count": 1, "valid": False}, {"count": 2, "valid": False}])
        stop = next(event for event in self.events(run) if event["kind"] == "workflow_subgraph_stop")
        self.assertEqual((stop["reason"], stop["rounds"]), ("condition", 2))
        graph["nodes"][1]["data"]["config"]["conditions"] = []
        run = self.run_flow(self.save("子流程退出", graph), "", initial=2)
        self.assertEqual(self.result(run), {"count": 3, "valid": False})
        stop = next(event for event in self.events(run) if event["kind"] == "workflow_subgraph_stop")
        self.assertEqual((stop["reason"], stop["rounds"]), ("break", 1))

        body["nodes"][1]["data"]["config"]["program"] = 'def main(s):\n    return {"count": "invalid", "finish": False}'
        body["nodes"][1]["data"]["config"]["fields"][0]["type"] = "text"
        body["nodes"][2]["data"]["config"]["fields"][0]["type"] = "text"
        failed = self.run_flow(self.save("拒绝错误循环状态", graph), "", initial=0)
        self.assertEqual(failed["metadata"]["error"]["code"], "WORKFLOW_VALUE")
        rounds = [event for event in self.events(failed) if event["kind"] == "workflow_subgraph_round"]
        self.assertEqual([(event["index"], event["status"], event["code"]) for event in rounds], [(0, "failed", "WORKFLOW_VALUE")])

    def test_child_branch_uses_local_index_and_cancel_does_not_continue_to_later_items(self):
        self.access()
        body = {
            "version": 2, "nodes": [
                node("start", "input", fields=[field("item", "number"), field("index", "number")]),
                node("branch", "branch", source="start.index", fallback=True,
                     cases=[{"id": "first", "label": "首项", "operation": "equals", "match": 0}]),
                node("compute", "code", source="start.item", expression="value * 2", value_type="number"),
                node("copy", "assign", source="start.item", name="value", value_type="number"),
                node("output", "output", source="start.item", format="json"),
            ], "edges": [
                edge("start", "branch"), edge("branch", "compute", "first"), edge("branch", "copy", "default"),
                {**edge("compute", "output"), "input": "source"},
                {**edge("copy", "output"), "input": "source"},
            ],
        }
        graph = chain(node("start", "input", fields=[field("items", "list")]),
                      node("each", "iteration", source="start.items", body=body, limit=3, on_error="skip"),
                      node("output", "output", source="each.value", format="json"))
        flow = self.save("按索引分支", graph)
        task = self.run_flow(flow, "", items=[2, 3])
        self.assertEqual(self.result(task), [4, 3])
        rounds = [event for event in self.events(task) if event["kind"] == "workflow_subgraph_round"]
        self.assertEqual([next(node for node in item["nodes"] if node["node"] == "branch")["selected"]
                          for item in rounds], [["first"], ["default"]])
        started, released = threading.Event(), threading.Event()
        evaluate = workflow_expression.evaluate

        def delayed(*args):
            started.set()
            released.wait(5)
            return evaluate(*args)

        with patch.object(workflow_expression, "evaluate", side_effect=delayed):
            try:
                tid = self.submit(flow, {"revision": flow["revision"], "key": uuid.uuid4().hex, "message": "",
                                         "parameters": {"items": [2, 3]}})
                self.assertTrue(started.wait(3))
                self.assertEqual(self.client.post(f"/api/tasks/{tid}/cancel", headers=MODE, json={}).status_code, 200)
            finally:
                released.set()
            for _ in range(100):
                rounds = [event for event in self.events({"id": tid}) if event["kind"] == "workflow_subgraph_round"]
                if rounds:
                    break
                time.sleep(.02)
        self.assertEqual(self.terminal(tid)["status"]["state"], "canceled")
        self.assertEqual([(item["index"], item["status"]) for item in rounds], [(0, "canceled")])

    def test_catalog_computation_branch_and_bounds(self):
        self.access()
        catalog = self.client.get("/api/workflows/catalog").json()["nodes"]
        self.assertTrue(all(catalog[kind]["variables"] for kind in ("human", "iteration", "loop", "code", "http")))
        graph = chain(node("start", "input", fields=[field("items", "list")]),
                      node("each", "iteration", source="start.items", expression="item * 2 + index", limit=3, on_error="skip"),
                      node("code", "code", source="each.value", expression="value[0] + value[1]", value_type="number"),
                      node("loop", "loop", source="code.value", expression="state + 2", until="state >= 13", limit=2),
                      node("output", "output", fields=[field("result", "number"), field("rounds", "number"),
                                                       field("skipped", "number")], format="json"))
        graph["edges"][-1]["input"] = "result"
        graph["edges"] += [{**edge("loop", "output", "rounds"), "input": "rounds"},
                           {**edge("each", "output", "skipped"), "input": "skipped"}]
        flow = self.save("计算节点", graph)
        self.assertEqual(self.result(self.run_flow(flow, "计算", items=[2, "错误项", 3])),
                         {"result": 14, "rounds": 1, "skipped": 1})
        exceeded = self.run_flow(flow, "超出上限", items=[1, 2, 3, 4])
        self.assertEqual(exceeded["metadata"]["error"]["code"], "WORKFLOW_ITERATION_LIMIT")
        failed = self.run_flow(flow, "循环停止条件未满足", items=[0, 0])
        self.assertEqual(failed["metadata"]["error"]["code"], "WORKFLOW_LOOP_LIMIT")
        graph["nodes"][2]["data"]["config"]["expression"] = "value.pop()"
        checked = self.client.post("/api/workflows/validate", headers=MODE, json={
            "workflow": {"mode": "custom", "key": uuid.uuid4().hex, "graph": graph}}).json()
        self.assertFalse(checked["runnable"])
        self.assertTrue(any(item.get("node") == "code" for item in checked["issues"]))
        graph = chain(node("start", "input", fields=[field("items", "list")]),
                      node("each", "iteration", source="start.items", expression="item", limit=2, on_error="stop"),
                      node("output", "output", source="each.value", format="json"))
        self.assertEqual(self.result(self.run_flow(self.save("空迭代", graph), "空列表", items=[])), [])

    def waiting(self, task, node_id=None):
        for _ in range(100):
            events = self.client.get(f"/api/tasks/{task}/events", headers=MODE).json()["events"]
            if waiting := next((item for item in reversed(events) if item.get("status") == "needs_input"
                                and (node_id is None or item.get("step") == node_id)), None):
                return waiting
            time.sleep(.02)
        self.fail("node did not request input")

    def test_pause_validate_resume_cancel_and_timeout(self):
        key = self.access()
        graph = chain(node("start", "input", fields=[]),
                      node("approval", "human", prompt="请确认复核人", fields=[field("reviewer", "text")], wait_seconds=5),
                      node("output", "output", source="approval.reviewer", format="text"))
        flow = self.save("人工复核", graph)
        task = self.submit(flow, {"revision": flow["revision"], "key": uuid.uuid4().hex, "message": "复核", "parameters": {}})
        waiting = self.waiting(task)
        self.assertEqual(waiting["prompt"], "请确认复核人")
        path = f"/api/tasks/{task}/continue"
        payload = {"request_id": waiting["request_id"], "node": "approval", "values": {"reviewer": "甲"}}
        self.access()
        self.assertEqual(self.client.post(path, headers=MODE, json=payload).status_code, 403)
        self.client.headers["X-Memory-Key"] = key
        self.assertEqual(self.client.post(path, headers={"X-Analysis-Mode": "standard"}, json=payload).status_code, 403)
        self.assertEqual(self.client.post(path, headers=MODE, json={**payload, "values": {}}).status_code, 400)
        self.assertEqual(self.client.post(path, headers=MODE, json={**payload, "node": "start"}).status_code, 400)
        self.assertEqual(self.client.post(path, headers=MODE, json=payload).status_code, 202)
        self.assertEqual(self.result(self.terminal(task)), "甲")
        self.assertEqual(self.client.post(path, headers=MODE, json=payload).status_code, 400)
        receipt = self.client.get(f"{BASE}/{flow['id']}/runs/{task}", headers=MODE).json()
        self.assertEqual(receipt["task"]["id"], task)
        direct = {"workflow": {"mode": "custom", "key": uuid.uuid4().hex, "graph": graph}, "message": "取消"}
        canceled = self.client.post("/api/tasks", json=direct, headers=MODE).json()["id"]
        self.waiting(canceled)
        self.assertEqual(self.client.post(f"/api/tasks/{canceled}/cancel", headers=MODE, json={}).status_code, 200)
        self.assertEqual(self.terminal(canceled)["status"]["state"], "canceled")
        timed_out = self.client.post("/api/tasks", json={**direct, "workflow": {**direct["workflow"], "key": uuid.uuid4().hex}},
                                     headers=MODE).json()["id"]
        waiting = self.waiting(timed_out)
        deadline = datetime.fromtimestamp(waiting["expires_at"], UTC)
        with patch("stock_predict_mailer.control.orchestrator.utcnow", return_value=deadline):
            self.assertEqual(self.terminal(timed_out)["metadata"]["error"]["code"], "WORKFLOW_INPUT_TIMEOUT")

    def restart_console(self, key):
        self.assertEqual(self.server.engine.close_admission(), [])
        self.client.close()
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)
        self.server = make_server(self.f.root, 0, self.f.key)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.client = httpx.Client(base_url=f"http://127.0.0.1:{self.server.server_port}", trust_env=False, timeout=30)
        self.client.get("/")
        self.client.headers["X-CSRF-Token"] = self.client.get("/api/session").json()["csrf_token"]
        self.client.headers["X-Memory-Key"] = key

    def test_human_actions_timeout_and_named_output_references(self):
        self.access()
        graph = {"version": 2, "nodes": [
            node("start", "input", fields=[field("flag", "boolean")]),
            node("review", "human", prompt="**复核** {{start.message}}", fields=[field("reason", "text")],
                 channel="webapp", wait_seconds=60,
                 actions=[{"id": "accept", "label": "批准", "style": "primary"},
                          {"id": "decline", "label": "拒绝", "style": "outline"}]),
            node("accepted", "output", format="json", fields=[
                {**field("choice", "text"), "source": "review.__action_value"},
                {**field("flag", "boolean"), "source": "start.flag"},
                {**field("content", "text"), "source": "review.__rendered_content"}]),
            node("declined", "output", format="json", fields=[{**field("reason", "text"), "source": "review.reason"}]),
            node("late", "output", format="json", fields=[{**field("choice", "text"), "source": "review.__action_id"}]),
        ], "edges": [edge("start", "review"), edge("review", "accepted", "accept"),
                     edge("review", "declined", "decline"), edge("review", "late", "timeout")]}
        flow = self.save("人工操作和输出变量", graph)
        def start():
            return self.submit(flow, {"revision": flow["revision"], "key": uuid.uuid4().hex,
                                      "message": "隔离资料", "parameters": {"flag": False}})
        active = start()
        pending = self.waiting(active)
        self.assertIn("隔离资料", pending["prompt"])
        payload = {"node": "review", "request_id": pending["request_id"], "values": {"reason": "已核对"}}
        path = f"/api/tasks/{active}/continue"
        self.assertEqual(self.client.post(path, headers=MODE, json={**payload, "action": "timeout"}).status_code, 400)
        self.assertEqual(self.client.post(path, headers=MODE, json={**payload, "action": "accept"}).status_code, 202)
        task = self.terminal(active)
        self.assertEqual(self.result(task), {"choice": "批准", "flag": False, "content": "**复核** 隔离资料\n\nreason: 已核对"})
        self.assertEqual([item["selected"] for item in self.events(task) if item["kind"] == "branch"], [["accept"]])
        self.assertTrue(any(item.get("step") == "declined" and item.get("status") == "skipped" for item in self.events(task)))
        expired = start()
        pending = self.waiting(expired)
        deadline = datetime.fromtimestamp(pending["expires_at"], UTC)
        with patch("stock_predict_mailer.control.orchestrator.utcnow", return_value=deadline):
            self.server.engine.expire_workflow_inputs()
        task = self.terminal(expired)
        self.assertEqual(self.result(task), {"choice": "timeout"})
        self.assertEqual([item["selected"] for item in self.events(task) if item["kind"] == "branch"], [["timeout"]])
        graph["nodes"].pop()
        graph["edges"].pop()
        flow = self.save("未连接超时出口", graph)
        disconnected = start()
        pending = self.waiting(disconnected)
        deadline = datetime.fromtimestamp(pending["expires_at"], UTC)
        with patch("stock_predict_mailer.control.orchestrator.utcnow", return_value=deadline):
            self.server.engine.expire_workflow_inputs()
        task = self.terminal(disconnected)
        self.assertEqual(task["status"]["state"], "completed")
        self.assertFalse(task["artifacts"][0]["parts"][0]["data"]["workflow_outputs"])

    def test_restart_resumes_same_revision_and_keeps_model_usage_and_replies(self):
        key = self.access()
        graph = chain(node("start", "input", fields=[field("request", "text")]),
                      node("first", "llm", template="{{start.request}}", format="text"),
                      node("early", "answer", template="确认前 {{first.value}}"),
                      node("approval", "human", prompt="等待签字", fields=[field("reviewer", "text")], wait_seconds=60),
                      node("second", "llm", template="提交时版本 {{approval.reviewer}}", format="text"),
                      node("output", "output", template="{{first.value}} / {{second.value}}", format="text"))
        flow = self.save("跨重启的人工复核", graph)
        task = self.submit(flow, {"revision": flow["revision"], "key": uuid.uuid4().hex, "message": "",
                                  "parameters": {"request": "private-resume-sample"}})
        waiting = self.waiting(task, "approval")
        with self.server.store.db() as con:
            body = con.execute("SELECT checkpoint FROM workflow_pauses WHERE task=?", (task,)).fetchone()[0]
        self.assertNotIn(b"private-resume-sample", body)
        self.assertFalse(self.server.engine.active)
        graph["nodes"][4]["data"]["config"]["template"] = "后续编辑的版本"
        new = self.client.put(f"{BASE}/{flow['id']}", headers=MODE, json={
            "name": flow["name"], "graph": graph, "base_revision": flow["revision"]})
        self.assertEqual(new.status_code, 200, new.text)
        self.assertNotEqual(new.json()["revision"], flow["revision"])

        self.restart_console(key)
        self.assertEqual(self.waiting(task), waiting)
        self.assertEqual(self.client.get(f"/api/tasks/{task}", headers=MODE).json()["status"]["state"], "working")
        path = f"/api/tasks/{task}/continue"
        payload = {"request_id": waiting["request_id"], "node": "approval", "values": {"reviewer": "甲"}}
        self.access()
        self.assertEqual(self.client.post(path, headers=MODE, json=payload).status_code, 403)
        self.client.headers["X-Memory-Key"] = key
        with ThreadPoolExecutor(max_workers=2) as pool:
            statuses = pool.map(lambda _: self.client.post(path, headers=MODE, json=payload).status_code, range(2))
            self.assertEqual(sorted(statuses), [202, 400])
        complete = self.terminal(task)
        self.assertEqual(self.result(complete), "private-resume-sample / 提交时版本 甲")
        self.assertEqual(complete["id"], task)
        self.assertEqual(complete["metadata"]["workflow"]["flow"]["revision"], flow["revision"])
        data = complete["artifacts"][0]["parts"][0]["data"]
        self.assertEqual(data["usage"]["calls"], 2)
        self.assertEqual([item["node"] for item in data["workflow_replies"]], ["early"])
        events = self.client.get(f"/api/tasks/{task}/events", headers=MODE).json()["events"]
        self.assertEqual([item["step"] for item in events if item["kind"] == "model"], ["first", "second"])
        self.assertEqual(sum(item["kind"] == "plan" for item in events), 1)
        self.assertEqual(self.client.post(path, headers=MODE, json=payload).status_code, 400)
        self.assertIsNone(self.server.engine.pauses.get(task))

    def test_recovers_durable_acceptance_before_handoff_and_can_pause_again(self):
        key = self.access()
        graph = chain(node("start", "input", fields=[]),
                      node("first", "human", prompt="第一项", fields=[field("choice", "boolean")], wait_seconds=60),
                      node("second", "human", prompt="第二项", fields=[], wait_seconds=60),
                      node("output", "output", source="first.choice", format="json"))
        flow = self.save("双重人工复核", graph)
        task = self.submit(flow, {"revision": flow["revision"], "key": uuid.uuid4().hex, "message": "", "parameters": {}})
        first = self.waiting(task, "first")
        path = f"/api/tasks/{task}/continue"
        first_input = {"request_id": first["request_id"], "node": "first", "values": {"choice": False}}
        with patch.object(self.server.engine, "_launch", side_effect=RuntimeError("Temporary thread admission failure")):
            self.assertEqual(self.client.post(path, headers=MODE, json=first_input).status_code, 202)
            self.assertIsNotNone(self.server.engine.pauses.get(task).response)
            self.assertEqual(self.client.post(path, headers=MODE, json=first_input).status_code, 400)
            self.restart_console(key)
        second = self.waiting(task, "second")
        self.assertNotEqual(first["request_id"], second["request_id"])
        self.assertEqual(self.client.post(path, headers=MODE, json=first_input).status_code, 400)
        self.assertEqual(self.client.post(path, headers=MODE, json={
            "request_id": second["request_id"], "node": "second", "values": {}}).status_code, 202)
        self.assertIs(self.result(self.terminal(task)), False)

    def test_wait_deadline_survives_downtime_and_restarted_waits_can_be_canceled(self):
        key = self.access()
        graph = chain(node("start", "input", fields=[]),
                      node("approval", "human", prompt="截止前确认", fields=[], wait_seconds=60),
                      node("output", "output", template="已确认", format="text"))
        flow = self.save("等待截止与取消", graph)
        tasks = [self.submit(flow, {"revision": flow["revision"], "key": uuid.uuid4().hex, "message": "",
                                    "parameters": {}}) for _ in range(3)]
        expired, canceled, interrupted = tasks
        original = {task: self.waiting(task) for task in tasks}
        old_task = self.server.store.task(interrupted)
        old_task["status"]["state"] = "failed"
        old_task["metadata"]["error"] = {"code": "INTERRUPTED", "message": "旧版本中断任务"}
        self.server.store.task(interrupted, old_task)
        self.restart_console(key)
        self.assertIsNone(self.server.engine.pauses.get(interrupted))
        self.assertEqual(self.terminal(interrupted), old_task)
        self.assertEqual(self.waiting(canceled)["expires_at"], original[canceled]["expires_at"])
        self.assertEqual(self.client.post(f"/api/tasks/{canceled}/cancel", headers=MODE, json={}).status_code, 200)
        self.assertEqual(self.terminal(canceled)["status"]["state"], "canceled")
        self.assertIsNone(self.server.engine.pauses.get(canceled))
        with patch("stock_predict_mailer.control.orchestrator.utcnow", return_value=utcnow() + timedelta(minutes=2)):
            self.restart_console(key)
        self.assertEqual(self.terminal(expired)["metadata"]["error"]["code"], "WORKFLOW_INPUT_TIMEOUT")
        request = {"request_id": original[expired]["request_id"], "node": "approval", "values": {}}
        self.assertEqual(self.client.post(f"/api/tasks/{expired}/continue", headers=MODE, json=request).status_code, 400)
        self.assertIsNone(self.server.engine.pauses.get(expired))

    def test_http_targets_prefer_canonical_configuration_and_keep_legacy_credentials(self):
        target = {"url": "https://api.example.test/prices", "method": "GET"}
        old_token = "SPM_WORKFLOW_HTTP_TOKEN_QUOTES"
        new_token = "STOCK_PREDICT_MAILER_WORKFLOW_HTTP_TOKEN_QUOTES"
        old_targets = json.dumps({"legacy": {**target, "token_env": old_token}})
        new_targets = json.dumps({
            "quotes": {**target, "token_env": new_token},
            "invalid": {**target, "token_env": "STOCK_PREDICT_MAILER_MASTER_KEY"},
        })
        with patch.dict(os.environ, {
            "SPM_WORKFLOW_HTTP_TARGETS": old_targets, old_token: "legacy-test-token", new_token: "test-token",
        }, clear=True):
            self.assertEqual(workflow_http.binding({"target": "legacy"}, "sample")["token_env"], old_token)
            os.environ["STOCK_PREDICT_MAILER_WORKFLOW_HTTP_TARGETS"] = new_targets
            self.assertEqual(workflow_http.options(), {"quotes": {"method": "GET"}})
            self.assertEqual(workflow_http.binding({"target": "quotes"}, "sample")["token_env"], new_token)

    def test_http_uses_exact_authorized_target_and_bounded_transport(self):
        self.access()
        secret_name = "STOCK_PREDICT_MAILER_WORKFLOW_HTTP_TOKEN_QUOTES"
        targets = {"quotes": {"url": "https://api.example.test/prices?market=CN", "method": "GET", "token_env": secret_name}}
        graph = chain(node("start", "input", fields=[field("params", "object")]),
                      node("request", "http", target="quotes", source="start.params", timeout=3),
                      node("output", "output", source="request.value", format="json"))
        seen = []
        response_status = 200

        def handler(request):
            seen.append(request)
            if response_status == 200:
                return httpx.Response(200, json={"quote": 12})
            if response_status == 206:
                return httpx.Response(206, text="x" * 10_001)
            return httpx.Response(response_status, headers={"location": "https://different.example.test/"})

        http_client = httpx.AsyncClient
        with patch.dict(os.environ, {workflow_http.TARGETS_ENV: json.dumps(targets), secret_name: "test-token"}), \
                patch.object(httpx, "AsyncClient", side_effect=lambda **kwargs: http_client(
                    **kwargs, transport=httpx.MockTransport(handler))) as client:
            flow = self.save("授权行情 HTTP", graph)
            task = self.run_flow(flow, "测试", params={"symbol": "TEST", "market": "override"})
            self.assertEqual(self.result(task), {"quote": 12})
            events = self.events(task)
            calls = [event for event in events if event["kind"] == "tool"]
            self.assertEqual([(event["label"], event["method"], event["status"]) for event in calls],
                             [("quotes", "GET", "running"), ("quotes", "GET", "completed")])
            self.assertGreaterEqual(calls[-1]["duration_ms"], 0)
            self.assertNotIn("test-token", json.dumps(events))
            self.assertEqual((seen[0].method, seen[0].url.host, seen[0].url.path), ("GET", "api.example.test", "/prices"))
            self.assertEqual(dict(seen[0].url.params), {"symbol": "TEST", "market": "CN"})
            self.assertEqual(seen[0].headers["authorization"], "Bearer test-token")
            self.assertFalse(client.call_args.kwargs["follow_redirects"])
            self.assertNotIn("test-token", json.dumps(self.client.get("/api/workflows/catalog").json()))
            response_status = 302
            failure = self.run_flow(flow, "禁止重定向", params={"Authorization": "private-input"})
            error = failure["metadata"]["error"]
            self.assertEqual(error["code"], "WORKFLOW_HTTP_STATUS")
            events = self.events(failure)
            self.assertNotIn("private-input", json.dumps(events))
            self.assertTrue(any(event["kind"] == "tool" and event.get("code") == "WORKFLOW_HTTP_STATUS" for event in events))
            self.assertEqual(len(seen), 2)
            response_status = 206
            error = self.run_flow(flow, "响应超限", params={})["metadata"]["error"]
            self.assertEqual(error["code"], "WORKFLOW_HTTP_RESPONSE")
            targets["quotes"]["method"] = "POST"
            os.environ[workflow_http.TARGETS_ENV] = json.dumps(targets)
            response_status = 200
            self.assertEqual(self.result(self.run_flow(flow, "POST", params={"symbol": "TEST"})), {"quote": 12})
            self.assertEqual(seen[-1].method, "POST")
            self.assertEqual(json.loads(seen[-1].content), {"symbol": "TEST"})
            os.environ[workflow_http.TARGETS_ENV] = "{}"
            response = self.client.post(f"{BASE}/{flow['id']}/runs", headers=MODE, json={
                "key": uuid.uuid4().hex, "message": "授权过期", "parameters": {"params": {}}, "revision": flow["revision"]})
            self.assertEqual(response.status_code, 403)
            self.assertEqual(len(seen), 4)

    def test_http_custom_request_retries_and_routes_with_typed_outputs(self):
        self.access()
        token_env = "STOCK_PREDICT_MAILER_WORKFLOW_HTTP_TOKEN_QA"
        target = {"url": "https://quotes.fixture.invalid/order?market=CN", "method": "POST", "token_env": token_env,
                  "headers": ["X-Trace"], "body_modes": ["json", "form", "raw"], "retry_safe": True}
        config = {"target": "orders", "timeout": 4, "timeouts": {"connect": 1, "read": 2, "write": 3},
                  "headers": [{"name": "X-Trace", "value": "{{start.trace}}"}],
                  "query": [{"name": "market", "value": "ignored"}, {"name": "active", "value": "{{start.active}}"}],
                  "body": {"mode": "form", "source": "start.payload"}, "retry": {"count": 1, "delay_ms": 0},
                  "on_error": {"mode": "branch"}}
        normal = node("normal", "output", format="json", fields=[
            {**field("body", "any"), "source": "request.body"},
            {**field("status", "number"), "source": "request.status_code"},
            {**field("headers", "object"), "source": "request.headers"},
        ])
        graph = chain(node("start", "input", fields=[field("trace", "text"), field("payload", "object"), field("active", "boolean")]),
                      node("request", "http", **config), normal)
        graph["nodes"].append(node("failure", "output", source="request.error", format="json"))
        graph["edges"].append(edge("request", "failure", "error"))
        seen, statuses = [], iter((503, 201, 401, 302, 200))

        def handler(request):
            seen.append(request)
            return httpx.Response(next(statuses), json={"saved": True}, headers={
                "etag": '"sample"', "set-cookie": "ignored=server-only", "location": "https://other.fixture.invalid/"})

        http_client = httpx.AsyncClient
        with patch.dict(os.environ, {workflow_http.TARGETS_ENV: json.dumps({"orders": target}), token_env: "fixture-only"}), \
                patch.object(httpx, "AsyncClient", side_effect=lambda **kwargs: http_client(
                    **kwargs, transport=httpx.MockTransport(handler))) as transport:
            flow = self.save("HTTP 请求扩展配置", graph)
            inputs = {"trace": "example", "active": False, "payload": {"units": 0, "notify": False}}
            task = self.run_flow(flow, "", **inputs)
            result = self.result(task)
            self.assertEqual(result["body"], {"saved": True})
            self.assertEqual(result["status"], 201)
            self.assertEqual(result["headers"]["etag"], '"sample"')
            self.assertNotIn("set-cookie", result["headers"])
            self.assertNotIn("location", result["headers"])
            self.assertEqual([(item.method, item.url.host, item.url.path) for item in seen],
                             [("POST", "quotes.fixture.invalid", "/order")] * 2)
            self.assertEqual(dict(seen[0].url.params), {"active": "false", "market": "CN"})
            self.assertEqual(seen[0].content, b"units=0&notify=false")
            self.assertEqual(seen[0].headers["authorization"], "Bearer fixture-only")
            self.assertEqual(seen[0].headers["x-trace"], "example")
            self.assertFalse(transport.call_args.kwargs["follow_redirects"])
            self.assertEqual(transport.call_args.kwargs["timeout"].as_dict(), {"connect": 1, "read": 2, "write": 3, "pool": 4})
            events = self.events(task)
            self.assertEqual([(event["attempt"], event["status"]) for event in events
                              if event["kind"] == "tool" and event["status"] != "running"], [(1, "failed"), (2, "completed")])
            self.assertNotIn("fixture-only", json.dumps(events))
            self.assertTrue(any(event.get("step") == "failure" and event.get("status") == "skipped" for event in events))

            task = self.run_flow(flow, "", **inputs)
            self.assertEqual(self.result(task)["code"], "WORKFLOW_HTTP_STATUS")
            events = self.events(task)
            self.assertTrue(any(event.get("step") == "normal" and event.get("status") == "skipped" for event in events))
            self.assertEqual([event["selected"] for event in events if event["kind"] == "workflow_http_exit"], ["error"])
            self.assertEqual(len(seen), 3)

            graph["nodes"].pop()
            graph["edges"].pop()
            request = graph["nodes"][1]["data"]["config"]
            request["on_error"] = {"mode": "default", "value": "服务暂不可用", "status": 0}
            fallback = self.save("HTTP 请求的默认输出", graph)
            task = self.run_flow(fallback, "", **inputs)
            self.assertEqual(self.result(task), {"body": "服务暂不可用", "status": 0, "headers": {}})
            self.assertEqual([event["selected"] for event in self.events(task) if event["kind"] == "workflow_http_exit"], ["default"])
            self.assertEqual(len(seen), 4)
            catalog = json.dumps(self.client.get("/api/workflows/catalog").json())
            self.assertNotIn("quotes.fixture.invalid/order", catalog)
            self.assertNotIn("market=CN", catalog)
            self.assertNotIn(token_env, catalog)

            target["show_endpoint"] = True
            os.environ[workflow_http.TARGETS_ENV] = json.dumps({"orders": target})
            catalog = json.dumps(self.client.get("/api/workflows/catalog").json())
            self.assertIn("https://quotes.fixture.invalid/order", catalog)
            self.assertNotIn("market=CN", catalog)
            request["body"] = {"mode": "raw", "content": '{"nested":{"active":{{start.active}}}}'}
            raw = self.save("HTTP 原始正文与变量", graph)
            self.assertEqual(self.result(self.run_flow(raw, "", **inputs))["body"], {"saved": True})
            self.assertEqual(seen[-1].content, b'{"nested":{"active":false}}')

            request["headers"][0]["name"] = "Authorization"
            rejected = self.client.post(BASE, headers=MODE, json={"name": "禁用鉴权头覆盖", "graph": graph})
            self.assertEqual(rejected.status_code, 400)
            self.assertIn("headers", rejected.text)

    def test_http_multipart_uses_wire_format_for_boolean_and_numeric_fields(self):
        self.access()
        targets = {"orders": {"url": "https://quotes.fixture.invalid/order", "method": "POST", "body_modes": ["multipart"]}}
        graph = chain(node("start", "input", fields=[field("payload", "object")]),
                      node("request", "http", target="orders", timeout=3,
                           body={"mode": "multipart", "source": "start.payload"}),
                      node("output", "output", source="request.body", format="json"))
        observed = []

        async def handler(request):
            observed.append((request.headers["content-type"], await request.aread()))
            return httpx.Response(200, json={"saved": True})

        http_client = httpx.AsyncClient
        with patch.dict(os.environ, {workflow_http.TARGETS_ENV: json.dumps(targets)}), \
                patch.object(httpx, "AsyncClient", side_effect=lambda **kwargs: http_client(
                    **kwargs, transport=httpx.MockTransport(handler))):
            flow = self.save("HTTP Multipart 文本参数", graph)
            task = self.run_flow(flow, "", payload={"active": True, "notify": False, "units": 0, "note": ""})
            self.assertEqual(self.result(task), {"saved": True})

        (content_type, data), = observed
        self.assertTrue(content_type.startswith("multipart/form-data; boundary="))
        for name, value in (("active", "true"), ("notify", "false"), ("units", "0"), ("note", "")):
            self.assertIn(f'name="{name}"\r\n\r\n{value}\r\n'.encode(), data)
