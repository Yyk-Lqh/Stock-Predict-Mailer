"""Conversation variables through the saved workflow, task, and event APIs."""
import json
import unittest
import uuid
from copy import deepcopy

import test_workflow_extended_nodes as extended
import test_workflow_nodes as existing
from test_workflow_chat import BASE, MODE
from test_workflow_extended_nodes import field
from test_workflow_nodes import edge, node


def session_graph(*, pause=False):
    start = node("start", "input", fields=[{**field("amount", "number"), "default": 0},
                                          {**field("divisor", "number"), "default": 1}],
                 session_variables=[{"name": "current", "type": "number", "default": 0}])
    route = node("route", "branch", source="start.message", fallback=True, cases=[
        {"id": value, "label": value, "operation": "equals", "match": value} for value in ("write", "reset")])
    write = node("write", "assign", source="start.amount", name="current", value_type="number", scope="conversation")
    reset = node("reset", "assign", name="current", value_type="number", scope="conversation", operation="reset")
    check = (node("check", "human", prompt="确认会话变量", fields=[], wait_seconds=60) if pause else
             node("check", "code", source="start.divisor", expression="1 / value", value_type="number"))
    outputs = [node("read", "output", source="start.current", format="json"),
               node("written", "output", source="write.current", format="json"),
               node("reset_value", "output", source="reset.current", format="json")]
    return {"version": 2, "nodes": [start, route, write, reset, check, *outputs], "edges": [
        edge("start", "route"), edge("route", "read", "default"), edge("route", "write", "write"),
        edge("route", "reset", "reset"), edge("reset", "reset_value"), edge("write", "check"), edge("check", "written"),
    ]}


class WorkflowSessionTests(unittest.TestCase):
    setUp = existing.VariableWorkflowTests.setUp
    tearDown = existing.VariableWorkflowTests.tearDown
    access = existing.VariableWorkflowTests.access
    save = existing.VariableWorkflowTests.save
    submit = existing.VariableWorkflowTests.submit
    terminal = existing.VariableWorkflowTests.terminal
    result = existing.VariableWorkflowTests.result
    events = existing.VariableWorkflowTests.events
    waiting = extended.ExtendedWorkflowTests.waiting
    restart_console = extended.ExtendedWorkflowTests.restart_console

    @staticmethod
    def payload(flow, message, **parameters):
        return {"revision": flow["revision"], "key": uuid.uuid4().hex, "message": message, "parameters": parameters}

    def turn(self, flow, message="", **parameters):
        return self.terminal(self.submit(flow, self.payload(flow, message, **parameters)))

    def test_assignment_rows_and_grouped_outputs_keep_types_and_persist_together(self):
        self.access()
        graph = {"version": 2, "nodes": [
            node("start", "input", fields=[field("numbers", "list")], session_variables=[
                {"name": "queue", "type": "list", "default": []}, {"name": "confirmed", "type": "boolean", "default": True}]),
            node("route", "branch", source="start.message", fallback=True,
                 cases=[{"id": "append", "label": "追加", "logic": "and", "conditions": [{"operation": "equals", "match": "append"}]}]),
            node("write", "assign", assignments=[
                {"name": "queue", "value_type": "list", "scope": "conversation", "operation": "append", "source": "start.numbers"},
                {"name": "confirmed", "value_type": "boolean", "scope": "conversation", "operation": "set", "value": False}]),
            node("read", "assign", assignments=[
                {"name": "queue", "value_type": "list", "scope": "run", "operation": "overwrite", "source": "start.queue"},
                {"name": "confirmed", "value_type": "boolean", "scope": "run", "operation": "overwrite", "source": "start.confirmed"}]),
            node("merge", "aggregate", mode="groups", groups=[
                {"name": "items", "type": "list", "sources": ["write.queue", "read.queue"]},
                {"name": "flag", "type": "boolean", "sources": ["write.confirmed", "read.confirmed"]}]),
            node("out", "output", format="json", fields=[
                {**field("items", "list"), "source": "merge.items"}, {**field("flag", "boolean"), "source": "merge.flag"}]),
        ], "edges": [edge("start", "route"), edge("route", "write", "append"), edge("route", "read", "default"),
                      edge("write", "merge"), edge("read", "merge"), edge("merge", "out")]}
        flow = self.save("分组聚合与多行赋值", graph)
        self.assertEqual(self.result(self.turn(flow, "read", numbers=[])), {"items": [], "flag": True})
        first = self.turn(flow, "append", numbers=[0])
        self.assertEqual(self.result(first), {"items": [0], "flag": False})
        self.assertEqual(self.result(self.turn(flow, "append", numbers=[1])), {"items": [0, 1], "flag": False})
        self.assertEqual(self.result(self.turn(flow, "read", numbers=[])), {"items": [0, 1], "flag": False})
        events = self.events(first)
        self.assertEqual(next(item["selected"] for item in events if item["kind"] == "workflow_aggregate"),
                         {"items": "write.queue", "flag": "write.confirmed"})
        self.assertEqual({item["name"] for item in events if item["kind"] == "workflow_session" and item["status"] == "committed"},
                         {"confirmed", "queue"})
        graph["nodes"][4]["data"]["config"]["groups"][0]["sources"].append("start.queue")
        invalid = self.client.post(BASE, headers=MODE, json={"name": "多重活动来源", "graph": graph})
        self.assertEqual(invalid.status_code, 400, invalid.text)
        self.assertIn("SINGLE_INPUT", [issue["code"] for issue in invalid.json()["error"]["issues"]])

    def test_session_encrypts_values_and_isolates_flows_owners_and_canvas(self):
        key = self.access()
        graph = session_graph()
        flow = self.save("会话变量", graph)
        self.assertEqual(self.result(self.turn(flow)), 0)
        payload = self.payload(flow, "write", amount=48567211)
        first_id = self.submit(flow, payload)
        self.assertEqual(self.result(self.terminal(first_id)), 48567211)
        self.assertEqual(self.submit(flow, payload), first_id)
        failed = self.turn(flow, "write", amount=98, divisor=0)
        self.assertEqual(failed["metadata"]["error"]["code"], "WORKFLOW_EXPRESSION")
        self.assertFalse(any(event["kind"] == "workflow_session" and event["status"] == "committed"
                             for event in self.events(failed)))
        with self.server.store.db() as con:
            revision, body = con.execute("SELECT revision,body FROM workflow_session_variables").fetchone()
        self.assertEqual(revision, 1)
        self.assertNotIn(b"48567211", body)
        self.assertEqual(self.server.engine.memory.open(body), {"current": {"type": "number", "value": 48567211}})

        different_session = self.save("不同流程会话", graph)
        self.assertEqual(self.result(self.turn(different_session)), 0)
        canvas_read = self.terminal(self.submit(flow, {**self.payload(flow, ""), "conversation": False}))
        self.assertEqual(self.result(canvas_read), 0)
        canvas_write = self.terminal(self.submit(flow, {**self.payload(flow, "write", amount=12), "conversation": False}))
        self.assertEqual(self.result(canvas_write), 12)
        debug = self.client.post("/api/tasks", headers=MODE, json={
            "parameters": {"amount": 17}, "message": "write",
            "workflow": {"mode": "custom", "graph": graph, "key": uuid.uuid4().hex, "debug": "write"},
        })
        self.assertEqual(debug.status_code, 202, debug.text)
        self.assertEqual(self.terminal(debug.json()["id"])["status"]["state"], "completed")

        self.access()
        denied = self.client.post(f"{BASE}/{flow['id']}/runs", headers=MODE, json=self.payload(flow, ""))
        self.assertEqual(denied.status_code, 404)
        another_owner = self.save("另一位用户", graph)
        self.assertEqual(self.result(self.turn(another_owner)), 0)
        self.restart_console(key)
        read = self.turn(flow)
        self.assertEqual(self.result(read), 48567211)
        input_event = next(item for item in self.events(read) if item.get("step") == "start" and item["kind"] == "node_result")
        self.assertEqual(input_event["summary"]["current"], "（会话变量）")
        receipt = self.client.get(f"{BASE}/{flow['id']}/runs/{first_id}", headers=MODE).json()["task"]
        self.assertEqual(receipt["id"], first_id)
        revised = deepcopy(graph)
        revised["nodes"][0]["data"]["config"]["session_variables"][0]["default"] = 7
        updated = self.client.put(f"{BASE}/{flow['id']}", headers=MODE, json={
            "name": flow["name"], "base_revision": flow["revision"], "graph": revised,
        })
        self.assertEqual(updated.status_code, 200, updated.text)
        newer = updated.json()
        self.assertEqual(self.result(self.turn(newer)), 48567211)
        self.assertEqual(self.result(self.turn(newer, "reset")), 7)
        self.assertEqual(self.result(self.turn(newer)), 7)
        self.assertEqual(self.result(self.turn(flow)), 0)
        self.assertEqual(self.result(receipt), 48567211)

    def test_concurrent_staged_writes_keep_the_winner_after_restart(self):
        owner = self.access()
        flow = self.save("有确认的会话变量", session_graph(pause=True))
        first = self.submit(flow, self.payload(flow, "write", amount=11))
        second = self.submit(flow, self.payload(flow, "write", amount=22))
        paused = {task: self.waiting(task, "check") for task in (first, second)}
        self.assertEqual(self.result(self.turn(flow)), 0)
        self.restart_console(owner)
        for task in (second, first):
            result = self.client.post(f"/api/tasks/{task}/continue", headers=MODE, json={
                "request_id": paused[task]["request_id"], "node": "check", "values": {},
            })
            self.assertEqual(result.status_code, 202)
            terminal = self.terminal(task)
            if task == second:
                self.assertEqual(self.result(terminal), 22)
            else:
                self.assertEqual(terminal["metadata"]["error"]["code"], "WORKFLOW_SESSION_CONFLICT")
                self.assertTrue(terminal["metadata"]["error"]["retryable"])
                self.assertTrue(any(event["kind"] == "workflow_session" and event["status"] == "rejected"
                                    for event in self.events(terminal)))
        waiting = self.submit(flow, self.payload(flow, "write", amount=33))
        self.waiting(waiting, "check")
        self.assertEqual(self.client.post(f"/api/tasks/{waiting}/cancel", headers=MODE, json={}).status_code, 200)
        self.assertEqual(self.terminal(waiting)["status"]["state"], "canceled")
        self.assertEqual(self.result(self.turn(flow)), 22)

    def test_declarations_are_typed_and_manual_only(self):
        self.access()
        graph = session_graph()
        bad_cases = [
            ("start", "session_variables", lambda config: config["session_variables"][0].update(name="amount")),
            ("start", "session_variables", lambda config: config["session_variables"][0].update(default=False)),
            ("start", "session_variables", lambda config: config.update(webhook={})),
            ("write", "name", lambda config: config.update(name="undeclared")),
        ]
        for node_id, expected, mutate in bad_cases:
            copy = deepcopy(graph)
            mutate(next(item["data"]["config"] for item in copy["nodes"] if item["id"] == node_id))
            response = self.client.post("/api/workflows/validate", headers=MODE, json={
                "workflow": {"mode": "custom", "graph": copy, "key": uuid.uuid4().hex},
            })
            result = response.json()
            self.assertFalse(result["runnable"], json.dumps(result, ensure_ascii=False))
            self.assertTrue(any(issue.get("node") == node_id and issue.get("field") == expected for issue in result["issues"]), result)
