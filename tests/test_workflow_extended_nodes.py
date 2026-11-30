"""Execute the remaining node types through saved workflows and the task APIs."""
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
from stock_predict_mailer.control import workflow_http
from stock_predict_mailer.control.server import make_server
from test_workflow_chat import BASE, MODE
from test_workflow_nodes import edge, node


def field(name, kind, *, required=True):
    return {"name": name, "type": kind, "required": required}


def chain(*nodes):
    return {"version": 2, "nodes": list(nodes),
            "edges": [edge(left["id"], right["id"]) for left, right in zip(nodes[:-1], nodes[1:], strict=True)]}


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
