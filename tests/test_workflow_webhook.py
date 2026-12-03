"""Signed workflow ingress through an actual loopback HTTP console."""

import hmac
import json
import time
import unittest
from http.client import HTTPConnection
from unittest.mock import patch

import httpx

import test_workflow_chat
from stock_predict_mailer.agent_service.contracts import ServiceError
from test_workflow_chat import BASE, MODE
from test_workflow_nodes import edge, node
from test_workflow_schedule import graph as schedule_graph


def graph(prefix="事件"):
    return {"version": 2, "nodes": [
        node("start", "input", webhook={"knowledge_scope": "private"}, fields=[
            {"name": "count", "type": "number", "required": True}]),
        node("out", "output", template=prefix + " {{start.message}} {{start.count}}", format="text")
    ], "edges": [edge("start", "out")]}


def body(raw):
    return json.dumps(raw, ensure_ascii=False).encode()


class WebhookTests(unittest.TestCase):
    setUp = test_workflow_chat.WorkflowChatTests.setUp
    tearDown = test_workflow_chat.WorkflowChatTests.tearDown
    access = test_workflow_chat.WorkflowChatTests.access
    save = test_workflow_chat.WorkflowChatTests.save
    terminal = test_workflow_chat.WorkflowChatTests.terminal
    history = test_workflow_chat.WorkflowChatTests.history

    def enable(self, flow, *, enabled=True):
        route = f"{BASE}/{flow['id']}/webhook"
        result = self.client.put(route, headers=MODE, json={"revision": flow["revision"], "enabled": enabled})
        self.assertEqual(result.status_code, 200, result.text)
        return route, result.json()

    def post(self, hook, event, content, *, clock=None, headers=None):
        timestamp = str(int(time.time()) if clock is None else clock)
        endpoint = hook["path"].rsplit("/", 1)[1]
        signed = f"{endpoint}\n{timestamp}\n{event}\n".encode() + content
        digest = hmac.digest(hook["secret"].encode(), signed, "sha256").hex()
        defaults = {"Content-Type": "application/json", "X-Workflow-Timestamp": timestamp,
                    "X-Workflow-Event-Id": event, "X-Workflow-Signature": "sha256=" + digest}
        with httpx.Client(base_url=self.client.base_url, trust_env=False, timeout=10) as sender:
            return sender.post(hook["path"], headers={**defaults, **(headers or {})}, content=content)

    def result(self, task_id):
        task = self.terminal(task_id)
        self.assertEqual(task["status"]["state"], "completed", task.get("metadata"))
        return task["artifacts"][0]["parts"][0]["data"]["workflow_outputs"][0]["value"]

    def test_signature_replay_type_validation_and_history(self):
        token = self.access()
        flow = self.save("Webhook", graph())
        route, hook = self.enable(flow)
        self.assertTrue(hook["enabled"])
        self.assertNotIn("secret", self.client.get(route, headers=MODE).json())
        selected = next(item for item in self.client.get(BASE, headers=MODE).json()["items"] if item["id"] == flow["id"])
        self.assertFalse(selected["chat_start"])
        self.assertEqual(selected["webhook_revision"], flow["revision"])
        self.access()
        self.assertEqual(self.client.get(route, headers=MODE).status_code, 404)
        self.client.headers["X-Memory-Key"] = token
        content = body({"message": "行情事件", "parameters": {"count": 0}})
        self.assertEqual(self.post({**hook, "secret": "wrong"}, "one", content).status_code, 403)
        self.assertEqual(self.post(hook, "one", content, clock=int(time.time()) - 301).status_code, 403)
        # Host and Origin are checked before reading the body. Keep these requests bodyless
        # so Windows can deliver the rejection before closing the connection.
        self.assertEqual(self.post(hook, "one", b"", headers={"Origin": "https://example.invalid"}).status_code, 403)
        self.assertEqual(self.post(hook, "one", b"", headers={"Host": "example.invalid"}).status_code, 403)
        sender = HTTPConnection("127.0.0.1", self.server.server_port, timeout=10)
        try:
            sender.request("POST", hook["path"], headers={"Content-Type": "application/json", "Content-Length": "16385"})
            self.assertEqual(sender.getresponse().status, 400)
        finally:
            sender.close()
        self.assertEqual(self.post(hook, "one", body({"notify": True})).status_code, 400)
        self.assertEqual(self.post(hook, "one", body({"parameters": {"count": False}})).status_code, 400)
        accepted = self.post(hook, "one", content)
        self.assertEqual(accepted.status_code, 202, accepted.text)
        result = accepted.json()
        self.assertEqual(set(result), {"id", "status", "duplicate"})
        self.assertEqual(self.result(result["id"]), "事件 行情事件 0")
        replay = self.post(hook, "one", content)
        self.assertEqual(replay.json(), {**result, "duplicate": True})
        self.assertEqual(self.post(hook, "one", body({"parameters": {"count": 1}})).status_code, 409)
        receipt, = self.history(flow)
        self.assertEqual(receipt["trigger"], {"kind": "webhook", "event_id": "one"})
        self.assertEqual(receipt["version"], flow["revision"])
        self.server.engine.delete_task(result["id"], "professional")
        self.assertEqual(self.post(hook, "one", content).json(), {**result, "duplicate": True})
        self.assertEqual(self.history(flow), [])

    def test_retry_pins_original_revision_and_rotation_keeps_dedupe(self):
        self.access()
        flow = self.save("锁定版本", graph("原版"))
        route, hook = self.enable(flow)
        content = body({"message": "数据", "parameters": {"count": 2}})
        with patch.object(self.server.engine, "submit", side_effect=ServiceError("BUSY", "任务容量已满", True)):
            self.assertEqual(self.post(hook, "pending", content).status_code, 503)
        updated = self.client.put(f"{BASE}/{flow['id']}", headers=MODE, json={
            "name": flow["name"], "graph": graph("新版"), "base_revision": flow["revision"]}).json()
        _, pinned = self.enable(updated)
        self.assertNotIn("secret", pinned)
        retried = self.post(hook, "pending", content)
        self.assertEqual(retried.status_code, 202, retried.text)
        self.assertEqual(self.result(retried.json()["id"]), "原版 数据 2")
        rotated = self.client.post(route + "/rotate", headers=MODE, json={"revision": updated["revision"]}).json()
        self.assertEqual(rotated["path"], hook["path"])
        self.assertEqual(self.post(hook, "pending", content).status_code, 403)
        self.assertEqual(self.post(rotated, "pending", content).json(), {**retried.json(), "duplicate": True})
        later = self.post(rotated, "fresh", content)
        self.assertEqual(later.status_code, 202, later.text)
        self.assertEqual(self.result(later.json()["id"]), "新版 数据 2")
        self.enable(updated, enabled=False)
        self.assertEqual(self.post(rotated, "fresh", content).status_code, 403)

    def test_console_test_obeys_the_signed_webhook_payload_limit(self):
        self.access()
        value = graph()
        value["nodes"][0]["data"]["config"]["fields"].append({"name": "detail", "type": "text", "required": True})
        flow = self.save("Webhook 测试载荷", value)
        route, _ = self.enable(flow)
        payload = {"message": "讯" * 3500, "parameters": {"count": 0, "detail": "值" * 2100}}
        request = {"key": "sample", "revision": flow["revision"], "payload": payload}
        rejected = self.client.post(route + "/test", headers=MODE, json=request)
        self.assertEqual(rejected.status_code, 400)
        self.assertIn("16 KiB", rejected.json()["error"]["message"])
        self.assertEqual(self.history(flow), [])

        payload.update(message="讯", parameters={"count": 0, "detail": "值"})
        accepted = self.client.post(route + "/test", headers=MODE, json=request)
        self.assertEqual(accepted.status_code, 202, accepted.text)
        self.assertEqual(self.result(accepted.json()["id"]), "事件 " + payload["message"] + " 0")

    def test_signed_and_console_requests_report_invalid_message_text_consistently(self):
        self.access()
        value = graph()
        value["nodes"][0]["data"]["config"]["fields"].append({"name": "detail", "type": "object", "required": False})
        flow = self.save("Webhook Unicode 消息", value)
        route, hook = self.enable(flow)
        message = {"message": "行情" + chr(0xD83D), "parameters": {"count": 0}}
        request = {"key": "encoding-check", "revision": flow["revision"], "payload": message}
        for invalid in (message.copy(), {"message": "行情", "parameters": {"count": 0, "detail": {"label": chr(0xD83D)}}}):
            request["payload"] = invalid
            signed = self.post(hook, "encoding-check", json.dumps(invalid).encode("ascii"))
            tested = self.client.post(route + "/test", headers={**MODE, "Content-Type": "application/json"},
                                      content=json.dumps(request).encode("ascii"))
            for response in (signed, tested):
                self.assertEqual(response.status_code, 400, response.text)
                self.assertEqual(response.json()["error"]["code"], "INVALID_INPUT")
                self.assertIn("UTF-8", response.json()["error"]["message"])
        self.assertEqual(self.history(flow), [])

        message["message"] = "行情🚀"
        accepted = self.post(hook, "encoding-check", body(message))
        self.assertEqual(accepted.status_code, 202, accepted.text)
        self.assertEqual(self.result(accepted.json()["id"]), "事件 行情🚀 0")

    def test_console_test_and_activation_replaces_the_other_automatic_entry(self):
        self.access()
        scheduled = self.save("切换入口", schedule_graph())
        route = f"{BASE}/{scheduled['id']}"
        self.assertEqual(self.client.put(route + "/schedule", headers=MODE,
                                        json={"revision": scheduled["revision"], "enabled": True}).status_code, 200)
        webhook = self.client.put(route, headers=MODE, json={
            "name": scheduled["name"], "graph": graph(), "base_revision": scheduled["revision"]}).json()
        path, hook = self.enable(webhook)
        self.assertFalse(self.client.get(route + "/schedule", headers=MODE).json()["enabled"])
        reply = self.client.post(path + "/test", headers=MODE, json={"key": "test-event", "revision": webhook["revision"],
                                 "payload": {"parameters": {"count": 7}}})
        self.assertEqual(reply.status_code, 202, reply.text)
        self.assertEqual(self.result(reply.json()["id"]), "事件  7")
        receipt, = self.history(webhook)
        self.assertEqual(receipt["trigger"]["kind"], "webhook_test")
        schedule = self.client.put(route, headers=MODE, json={
            "name": webhook["name"], "graph": schedule_graph(), "base_revision": webhook["revision"]}).json()
        self.assertEqual(self.client.put(route + "/schedule", headers=MODE,
                                        json={"revision": schedule["revision"], "enabled": True}).status_code, 200)
        self.assertEqual(self.post(hook, "stopped", body({"parameters": {"count": 1}})).status_code, 403)
