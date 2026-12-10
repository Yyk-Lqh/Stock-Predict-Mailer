"""Task detail activity survives failures, cancellation and old report data."""
import unittest

from stock_predict_mailer.control.analysis_tools import attach_activity
from stock_predict_mailer.control.store import Store
from test_control import Fixture


class ToolActivityTests(unittest.TestCase):
    def setUp(self):
        self.fixture = Fixture()
        self.addCleanup(self.fixture.close)
        self.store = self.fixture.store
        self.task = {
            "id": "tool-activity", "status": {"state": "working"}, "artifacts": [],
            "metadata": {"request": {"tool_dispatch_tracking": True, "tools": [
                {"id": binding, "name": binding.split(":")[-1], "source": "测试来源"}
                for binding in ("fixture:finished", "fixture:blocked", "fixture:started", "fixture:waiting")
            ]}},
        }

    def test_activity_rebuilds_after_reopen_beyond_first_event_page(self):
        tid = self.task["id"]
        self.store.task(tid, self.task)
        for _ in range(100):
            self.store.append_event(tid, {"kind": "step"})
        for binding in ("fixture:finished", "fixture:finished", "fixture:started"):
            self.store.append_event(tid, {"kind": "tool_dispatch", "binding": binding, "status": "running"})
        self.store.append_event(tid, {"kind": "expert_tool", "binding": "fixture:finished", "status": "returned",
                                      "source": "验证行情", "as_of": "2026-12-10", "synthetic": True,
                                      "data": {"private_fixture": "details are not included in activity"}})
        self.store.append_event(tid, {"kind": "tool_receipt", "binding": "fixture:blocked", "status": "failed",
                                      "code": "PERMISSION_DENIED"})
        self.assertNotIn("tool_dispatch", {event["kind"] for event in self.store.events(tid)})

        self.task["status"]["state"] = "canceled"
        self.store.task(tid, self.task)
        restored = Store(self.fixture.root, self.fixture.key)
        detail = attach_activity(restored, restored.task(tid))
        finished, blocked, started, waiting = detail["metadata"]["tool_activity"]
        self.assertEqual([(item["status"], item["attempts"]) for item in (finished, blocked, started, waiting)],
                         [("returned", 2), ("before_dispatch_failed", 0), ("canceled", 1), ("not_called", 0)])
        self.assertEqual((finished["source"], finished["result_source"], finished["as_of"], finished["synthetic"]),
                         ("测试来源", "验证行情", "2026-12-10", True))
        self.assertNotIn("data", finished)
        self.assertEqual(blocked["code"], "PERMISSION_DENIED")

    def test_historical_receipts_remain_visible_without_inventing_attempts(self):
        self.task["status"]["state"] = "completed"
        self.task["metadata"]["request"].pop("tool_dispatch_tracking")
        self.task["artifacts"] = [{"parts": [{"data": {"analysis": {"tool_receipts": [
            {"binding": "fixture:finished", "status": "returned", "source": "既有事实"},
            {"binding": "fixture:waiting", "status": "not_called"},
        ]}}}]}]
        detail = attach_activity(self.store, self.task)
        finished, blocked, started, waiting = detail["metadata"]["tool_activity"]
        self.assertEqual(finished["result_source"], "既有事实")
        self.assertEqual([(item["status"], item["attempts"]) for item in (finished, blocked, started, waiting)],
                         [("returned", None), ("unknown", None), ("unknown", None), ("not_called", None)])
