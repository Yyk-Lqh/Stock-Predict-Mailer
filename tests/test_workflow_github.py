"""Native GitHub delivery, subscription binding and replay protection."""

import hmac
import json
import unittest
from unittest.mock import patch

import httpx

import test_workflow_chat
from stock_predict_mailer.agent_service.contracts import ServiceError
from test_workflow_chat import BASE, MODE
from test_workflow_nodes import edge, node
from test_workflow_schedule import graph as schedule_graph
from test_workflow_webhook import graph as webhook_graph


def graph(repository="demo/project", branch="main"):
    config = {"provider": "github", "repository": repository, "branch": branch}
    return {"version": 2, "nodes": [node("start", "input", fields=[], integration=config),
                                    node("out", "output", source="start.event", format="json")],
            "edges": [edge("start", "out")]}


def push(repository="demo/project", branch="main", after="1"):
    return {"repository": {"id": 42, "full_name": repository}, "ref": "refs/heads/" + branch,
            "before": "0" * 40, "after": after * 40, "created": False, "deleted": False, "forced": False,
            "commits": [{"message": "raw commit details are filtered"}]}


class GitHubTriggerTests(unittest.TestCase):
    setUp = test_workflow_chat.WorkflowChatTests.setUp
    tearDown = test_workflow_chat.WorkflowChatTests.tearDown
    access = test_workflow_chat.WorkflowChatTests.access
    save = test_workflow_chat.WorkflowChatTests.save
    terminal = test_workflow_chat.WorkflowChatTests.terminal
    history = test_workflow_chat.WorkflowChatTests.history

    def activate(self, flow, kind="integration"):
        path = f"{BASE}/{flow['id']}/{kind}"
        response = self.client.put(path, headers=MODE, json={"enabled": True, "revision": flow["revision"]})
        self.assertEqual(response.status_code, 200, response.text)
        return path, response.json()

    def send(self, hook, packet, *, event="delivery-1", kind="push", headers=None):
        raw = json.dumps(packet, ensure_ascii=False).encode()
        signature = "sha256=" + hmac.digest(hook["secret"].encode(), raw, "sha256").hex()
        values = {"Content-Type": "application/json", "X-GitHub-Event": kind, "X-GitHub-Delivery": event,
                  "X-Hub-Signature-256": signature, **(headers or {})}
        with httpx.Client(base_url=self.client.base_url, trust_env=False, timeout=10) as sender:
            return sender.post(hook["path"], content=raw, headers=values)

    def output(self, task_id):
        task = self.terminal(task_id)
        self.assertEqual(task["status"]["state"], "completed", task.get("metadata"))
        return task["artifacts"][0]["parts"][0]["data"]["workflow_outputs"][0]["value"]

    def test_native_ping_filter_dedupe_and_event_output(self):
        token = self.access()
        flow = self.save("GitHub 推送", graph())
        path, hook = self.activate(flow)
        self.assertNotIn("secret", self.client.get(path, headers=MODE).json())
        self.assertIsNone(hook["verified_at"])
        self.access()
        self.assertEqual(self.client.get(path, headers=MODE).status_code, 404)
        self.client.headers["X-Memory-Key"] = token
        self.assertEqual(self.send({**hook, "secret": "wrong"}, push()).status_code, 403)
        self.assertEqual(self.send(hook, push(repository="demo/other")).json(), {"status": "ignored"})
        self.assertEqual(self.send(hook, push(branch="develop")).json(), {"status": "ignored"})
        self.assertEqual(self.send(hook, push(), kind="release").json(), {"status": "ignored"})
        self.assertEqual(self.history(flow), [])
        ping = {"repository": {"id": 42, "full_name": "Demo/Project"}, "zen": "test",
                "hook": {"events": ["push"]}}
        self.assertEqual(self.send(hook, ping, kind="ping").json(), {"status": "verified"})
        self.assertIsNotNone(self.client.get(path, headers=MODE).json()["verified_at"])
        packet = push(repository="Demo/Project")
        response = self.send(hook, packet)
        self.assertEqual(response.status_code, 202, response.text)
        created = response.json()
        result = self.output(created["id"])
        self.assertEqual(result["repository"], "demo/project")
        self.assertEqual(result["branch"], "main")
        self.assertEqual(result["after"], "1" * 40)
        self.assertNotIn("commits", result)
        self.assertEqual(self.send(hook, packet).json(), {**created, "duplicate": True})
        self.assertEqual(self.send(hook, packet, event="different-unsigned-id").json(), {**created, "duplicate": True})
        self.assertEqual(self.send(hook, push(after="2")).status_code, 409)
        receipt, = self.history(flow)
        self.assertEqual(receipt["trigger"]["event_id"], "delivery-1")
        self.assertEqual(receipt["trigger"]["event"], result)

    def test_busy_retry_pins_version_and_repository_change_rotates_secret(self):
        self.access()
        flow = self.save("GitHub 版本", graph())
        path, hook = self.activate(flow)
        with patch.object(self.server.engine, "submit", side_effect=ServiceError("BUSY", "任务容量已满", True)):
            self.assertEqual(self.send(hook, push()).status_code, 503)
        definition = f"{BASE}/{flow['id']}"
        changed = self.client.put(definition, headers=MODE, json={
            "name": flow["name"], "graph": graph(branch="develop"), "base_revision": flow["revision"]}).json()
        _, repinned = self.activate(changed)
        self.assertNotIn("secret", repinned)
        response = self.send(hook, push(), event="alternate-id")
        self.assertEqual(response.status_code, 202, response.text)
        self.assertEqual(self.output(response.json()["id"])["branch"], "main")
        receipt, = self.history(flow)
        self.assertEqual(receipt["version"], flow["revision"])
        self.assertEqual(receipt["trigger"]["event_id"], "delivery-1")
        changed_repo = self.client.put(definition, headers=MODE, json={
            "name": flow["name"], "graph": graph(repository="demo/other"), "base_revision": changed["revision"]}).json()
        _, new_hook = self.activate(changed_repo)
        self.assertEqual(new_hook["path"], hook["path"])
        self.assertNotEqual(new_hook["secret"], hook["secret"])
        self.assertIsNone(self.client.get(path, headers=MODE).json()["verified_at"])
        self.assertEqual(self.send(hook, push(repository="demo/other")).status_code, 403)
        self.assertEqual(self.send(new_hook, push()).json(), {"status": "ignored"})
        accepted = self.send(new_hook, push(repository="demo/other"), event="new-repo")
        self.assertEqual(self.output(accepted.json()["id"])["repository"], "demo/other")

    def test_trigger_exclusivity_console_test_and_stop(self):
        self.access()
        flow = self.save("入口互斥", webhook_graph())
        hook_path, _ = self.activate(flow, "webhook")
        path = f"{BASE}/{flow['id']}"
        integration = self.client.put(path, headers=MODE, json={
            "name": flow["name"], "graph": graph(), "base_revision": flow["revision"]}).json()
        integration_path, hook = self.activate(integration)
        self.assertFalse(self.client.get(hook_path, headers=MODE).json()["enabled"])
        test = self.client.post(integration_path + "/test", headers=MODE, json={
            "revision": integration["revision"], "payload": push(), "key": "console-test"})
        self.assertEqual(test.status_code, 202, test.text)
        self.assertEqual(self.output(test.json()["id"])["provider"], "github")
        receipt, = self.history(flow)
        self.assertEqual(receipt["trigger"]["kind"], "integration_test")
        self.assertIsNone(self.client.get(integration_path, headers=MODE).json()["verified_at"])
        schedule = self.client.put(path, headers=MODE, json={
            "name": flow["name"], "graph": schedule_graph(), "base_revision": integration["revision"]}).json()
        self.activate(schedule, "schedule")
        self.assertEqual(self.send(hook, push()).status_code, 403)

    def test_invalid_configuration_and_reserved_event_field(self):
        self.access()
        value = graph(repository="https://github.com/demo/project")
        draft = self.save("无效仓库格式", value, draft=True)
        self.assertEqual(draft["issues"][0]["field"], "integration")
        value = graph()
        value["nodes"][0]["data"]["config"]["fields"] = [{"name": "event", "type": "object", "required": False}]
        draft = self.save("保留事件变量", value, draft=True)
        self.assertEqual(draft["issues"][0]["field"], "event")
