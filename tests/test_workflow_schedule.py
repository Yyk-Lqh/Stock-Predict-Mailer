"""Scheduled workflow admission, frozen revisions and idempotent timer delivery."""

import unittest
import uuid
from datetime import datetime
from unittest.mock import patch

import test_workflow_chat
from stock_predict_mailer.agent_service.contracts import ServiceError
from stock_predict_mailer.control.workflow_schedule import MAX_DELAY, next_slot
from test_workflow_chat import BASE, MODE
from test_workflow_nodes import edge, node


def timestamp(value):
    return datetime.fromisoformat(value).timestamp()


def graph(message="定时消息", *, default=True):
    field = {"name": "count", "type": "number", "required": True, **({"default": 0} if default else {})}
    config = {"time": "09:00", "timezone": "Asia/Shanghai", "message": message}
    return {"version": 2, "nodes": [node("start", "input", schedule=config, fields=[field]),
                                    node("out", "output", template="{{start.message}} {{start.count}}", format="text")],
            "edges": [edge("start", "out")]}


class ScheduleTests(unittest.TestCase):
    setUp = test_workflow_chat.WorkflowChatTests.setUp
    tearDown = test_workflow_chat.WorkflowChatTests.tearDown
    access = test_workflow_chat.WorkflowChatTests.access
    save = test_workflow_chat.WorkflowChatTests.save
    terminal = test_workflow_chat.WorkflowChatTests.terminal
    history = test_workflow_chat.WorkflowChatTests.history

    def test_deleted_workflow_does_not_run_when_its_previous_slot_arrives(self):
        token = self.access()
        flow = self.save("待删除的定时流程", graph())
        scheduler = self.server.workflow_schedules
        owner = self.server.engine.memory.owner(token)
        before = timestamp("2029-02-01T00:59:30+00:00")
        status = scheduler.set(owner, flow["id"], {"revision": flow["revision"], "enabled": True}, now=before)
        path = f"{BASE}/{flow['id']}"
        deleted = self.client.request("DELETE", path, headers=MODE, json={"base_revision": flow["revision"]})
        self.assertEqual(deleted.status_code, 200, deleted.text)
        scheduler.tick(timestamp(status["next_at"]))
        self.assertEqual(self.history(flow), [])

    def test_chat_rejection_test_key_permissions_and_defaults(self):
        token = self.access()
        value = graph()
        flow = self.save("定时测试", value)
        path = f"{BASE}/{flow['id']}"
        current = next(item for item in self.client.get(BASE, headers=MODE).json()["items"] if item["id"] == flow["id"])
        self.assertTrue(current["runnable"])
        self.assertFalse(current["chat_start"])
        body = {"revision": flow["revision"], "key": uuid.uuid4().hex}
        response = self.client.post(path + "/runs", headers=MODE, json={**body, "message": "对话", "parameters": {}})
        self.assertEqual(response.json()["error"]["code"], "WORKFLOW_TRIGGER_REQUIRED")
        response = self.client.post("/api/tasks", headers=MODE, json={
            "message": "画布", "workflow": {"mode": "custom", "key": body["key"], "graph": value}})
        self.assertEqual(response.json()["error"]["code"], "WORKFLOW_TRIGGER_REQUIRED")
        self.access()
        self.assertEqual(self.client.post(path + "/schedule/test", headers=MODE, json=body).status_code, 404)
        self.client.headers["X-Memory-Key"] = token
        response = self.client.post(path + "/schedule/test", headers=MODE, json=body)
        self.assertEqual(response.status_code, 202, response.text)
        task = self.terminal(response.json()["id"])
        self.assertEqual(task["status"]["state"], "completed", task.get("metadata"))
        output = task["artifacts"][0]["parts"][0]["data"]["workflow_outputs"][0]["value"]
        self.assertEqual(output, "定时消息 0")
        duplicate = self.client.post(path + "/schedule/test", headers=MODE, json=body)
        self.assertEqual(duplicate.json()["id"], task["id"])
        receipt, = self.history(flow)
        self.assertEqual(receipt["trigger"], {"kind": "schedule_test"})
        self.assertFalse(self.client.get(path + "/schedule", headers=MODE).json()["enabled"])

    def test_due_slot_is_persistent_deduplicated_and_frozen(self):
        from stock_predict_mailer.control.workflow_schedule import WorkflowSchedule

        token = self.access()
        flow = self.save("计划版本", graph("原计划"))
        scheduler = self.server.workflow_schedules
        owner = self.server.engine.memory.owner(token)
        before = timestamp("2029-02-01T00:59:30+00:00")
        route = f"{BASE}/{flow['id']}"
        status = scheduler.set(owner, flow["id"], {"revision": flow["revision"], "enabled": True}, now=before)
        self.assertEqual(status["next_at"], "2029-02-01T01:00:00+00:00")
        updated = self.client.put(route, headers=MODE, json={
            "name": flow["name"], "graph": graph("新计划"), "base_revision": flow["revision"]}).json()
        self.assertNotEqual(updated["revision"], flow["revision"])
        stale = self.client.put(route + "/schedule", headers=MODE, json={"enabled": False, "revision": flow["revision"]})
        self.assertEqual(stale.json()["error"]["code"], "WORKFLOW_CONFLICT")
        recovered = WorkflowSchedule(scheduler.chat)
        scheduled = timestamp(status["next_at"])
        self.assertEqual(recovered.status(owner, flow["id"])["revision"], flow["revision"])
        recovered.tick(scheduled - 1)
        self.assertEqual(self.history(flow), [])
        with patch.object(scheduler.engine, "submit", side_effect=ServiceError("BUSY", "任务容量已满", True)):
            recovered.tick(scheduled)
        self.assertEqual(recovered.status(owner, flow["id"])["next_at"], status["next_at"])
        self.assertEqual(self.history(flow), [])
        recovered.tick(scheduled + 1)
        run, = self.history(flow)
        self.assertEqual(run["trigger"], {"kind": "schedule", "scheduled_at": status["next_at"]})
        self.assertEqual(run["version"], flow["revision"])
        task = self.terminal(run["id"])
        self.assertEqual(task["artifacts"][0]["parts"][0]["data"]["workflow_outputs"][0]["value"], "原计划 0")
        with scheduler.store.db() as con:
            con.execute("UPDATE workflow_schedules SET next_at=? WHERE owner=? AND flow=?", (scheduled, owner, flow["id"]))
        recovered.tick(scheduled + 2)
        duplicate, = self.history(flow)
        self.assertEqual(duplicate["id"], run["id"])
        upcoming = recovered.status(owner, flow["id"])["next_at"]
        self.assertEqual(upcoming, "2029-02-02T01:00:00+00:00")
        recovered.tick(timestamp(upcoming) + MAX_DELAY + 1)
        self.assertEqual(recovered.status(owner, flow["id"])["last_status"], "missed")
        self.assertEqual(len(self.history(flow)), 1)
        stopped = self.client.put(route + "/schedule", headers=MODE, json={"enabled": False, "revision": updated["revision"]})
        self.assertEqual(stopped.status_code, 200, stopped.text)
        self.assertFalse(stopped.json()["enabled"])
        recovered.tick(timestamp("2029-02-03T01:00:01+00:00"))
        self.assertEqual(len(self.history(flow)), 1)

    def test_invalid_schedule_and_missing_defaults_remain_drafts(self):
        self.access()
        incomplete = self.save("缺少默认值", graph(default=False), draft=True)
        self.assertTrue(incomplete["draft"])
        self.assertEqual(incomplete["issues"][0]["field"], "count")
        value = graph()
        value["nodes"][0]["data"]["config"]["schedule"]["timezone"] = "Invalid/Unknown"
        draft = self.save("未知时区", value, draft=True)
        self.assertTrue(draft["draft"])
        self.assertEqual(draft["issues"][0]["field"], "schedule")
        response = self.client.put(f"{BASE}/{draft['id']}/schedule", headers=MODE,
                                   json={"enabled": True, "revision": draft["revision"]})
        self.assertEqual(response.status_code, 400)

    def test_daylight_saving_gaps_and_repeated_times(self):
        config = {"time": "02:30", "timezone": "America/New_York"}
        self.assertEqual(next_slot(config, timestamp("2026-03-08T05:00:00+00:00")),
                         timestamp("2026-03-09T06:30:00+00:00"))
        config["time"] = "01:30"
        early = next_slot(config, timestamp("2026-11-01T04:00:00+00:00"))
        self.assertEqual(early, timestamp("2026-11-01T05:30:00+00:00"))
        self.assertEqual(next_slot(config, early), timestamp("2026-11-02T06:30:00+00:00"))
