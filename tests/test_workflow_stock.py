"""Stock template conversation, market plugin calls and persisted chart events."""
import json
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

import test_workflow_llm as llm
from stock_predict_mailer.control.workflow_stock import FLOW_ID, TOOL
from stock_predict_mailer.plugins import registry
from test_workflow_chat import BASE, MODE

FIXTURE_BARS = [{"at": "2025-11-25", "close": 1480.5}, {"at": "2025-11-26", "close": 1490.0}]


class StockWorkflowTests(unittest.TestCase):
    setUp = llm.LLMWorkflowTests.setUp
    access = llm.LLMWorkflowTests.access
    terminal = llm.LLMWorkflowTests.terminal
    submit = llm.LLMWorkflowTests.submit
    run_flow = llm.LLMWorkflowTests.run_flow
    events = llm.LLMWorkflowTests.events
    model = llm.LLMWorkflowTests.model

    def flow(self):
        return next(item for item in self.client.get(BASE, headers=MODE).json()["items"] if item["id"] == FLOW_ID)

    def test_builtin_stock_conversation_calls_plugin_and_replays_chart(self):
        profile = self.model("market-qa")
        self.server.store.save_settings({**self.server.store.settings(), "default_model_id": profile["id"]})
        flow = self.flow()
        self.assertTrue(flow["builtin"] and flow["runnable"])
        self.assertEqual(flow["fields"], [])
        self.provider.actions = [json.dumps({"tool": "stock_daily_bars", "arguments": {"symbol": "600519.SH", "chart": True}}),
                                 json.dumps({"final": "截至 2025-11-26，样例市场收盘价从 1480.5 升至 1490.0。<script>reply</script>"})]
        candles = Mock(return_value=FIXTURE_BARS)
        adapter = SimpleNamespace(manifest=SimpleNamespace(label="样例市场", capabilities=["candles"]), candles=candles)
        resolve_plugin = registry.resolve
        with patch.object(registry, "resolve", side_effect=lambda name, kind: adapter if kind == "market_source" else resolve_plugin(name, kind)) as resolve:
            task = self.run_flow(flow, "600519.SH 下一交易日怎么看？画图。<img src=x>")
            resolve.assert_any_call("market_tencent", "market_source")
        self.assertEqual(task["status"]["state"], "completed", task.get("metadata"))
        self.assertEqual(candles.call_args.args[0], "sh600519")
        observation = self.provider.requests[-1]["messages"][-1]["content"]
        self.assertIn('"as_of":"2025-11-26"', observation.replace(" ", ""))
        self.assertIn("1490.0", observation)
        outcome = task["artifacts"][0]["parts"][0]["data"]
        self.assertIn("1490.0", outcome["workflow_replies"][0]["value"])
        events = self.events(task)
        chart = next(event for event in events if event["kind"] == "chart")
        self.assertIn("历史收盘数据", chart["caption"])
        self.assertIn("600519.SH", chart["svg"])
        self.assertIn("2025-11-26T07:00 UTC", chart["svg"])
        self.assertTrue(any(event.get("tool") == TOOL and event.get("status") == "completed" for event in events))
        receipt = self.client.get(f"{BASE}/{FLOW_ID}/runs/{task['id']}", headers=MODE).json()
        self.assertEqual(receipt["task"]["metadata"]["workflow"]["flow"]["revision"], flow["revision"])
        report_path = f"/api/tasks/{task['id']}/report"
        report = self.client.get(report_path, headers=MODE)
        self.assertEqual(report.status_code, 200, report.text)
        self.assertIn("text/html", report.headers["Content-Type"])
        self.assertIn("1490.0", report.text)
        self.assertIn("data:image/svg+xml", report.text)
        self.assertIn("&lt;img src=x&gt;", report.text)
        self.assertIn("&lt;script&gt;reply&lt;/script&gt;", report.text)
        self.assertNotIn("<script>", report.text)
        self.assertEqual(len(self.provider.requests), 2)
        self.assertEqual(self.client.get(report_path, headers={"X-Analysis-Mode": "standard"}).status_code, 403)
        self.access()
        denied = self.client.get(report_path, headers=MODE)
        self.assertEqual(denied.status_code, 403)
        self.assertNotIn("1490.0", denied.text)

    def test_no_chart_without_request_and_no_market_access_for_invalid_symbols(self):
        profile = self.model("stock-qa")
        self.server.store.save_settings({**self.server.store.settings(), "default_model_id": profile["id"]})
        flow = self.flow()
        for symbol, chart, result, called in (("bad-symbol", True, None, False),
                ("000001.SZ", True, {"status": "unavailable", "reason": "样例无行情"}, True),
                ("000001.SZ", False, {"status": "ok", "closes": FIXTURE_BARS,
                                     "source": "样例行情源", "as_of": "2025-11-26"}, True)):
            with self.subTest(symbol=symbol):
                self.provider.actions = [json.dumps({"tool": "stock_daily_bars", "arguments": {"symbol": symbol, "chart": chart}}),
                                         json.dumps({"final": "已读取本轮行情工具的回复。"})]
                with patch("stock_predict_mailer.control.workflow_stock.daily_bars", return_value=result) as market:
                    task = self.run_flow(flow, "请解读股票走势")
                    self.assertEqual(market.called, called)
                self.assertEqual(task["status"]["state"], "completed", task.get("metadata"))
                self.assertFalse(any(event["kind"] == "chart" for event in self.events(task)))
                report = self.client.get(f"/api/tasks/{task['id']}/report", headers=MODE)
                self.assertEqual(report.status_code, 200, report.text)
                self.assertIn("已读取本轮行情工具的回复", report.text)
                self.assertNotIn("data:image/svg+xml", report.text)
                if result:
                    self.assertIn(symbol, report.text)
                    self.assertIn(result.get("source") or result["reason"], report.text)
                    if result.get("as_of"):
                        self.assertIn(result["as_of"], report.text)

    def test_stream_displays_only_decoded_final_reply(self):
        profile = self.model("stock-reply-stream", capabilities=("stream",))
        self.server.store.save_settings({**self.server.store.settings(), "default_model_id": profile["id"]})
        self.provider.actions[:] = [
            ('{"tool":"stock_daily_bars","arguments":', '{"symbol":"600519.SH","chart":false}}'),
            ('{"fi', 'nal":"收盘价', r'\n\uD83D', r'\uDCC8 1490.0\u0022', '"}'),
        ]
        with patch("stock_predict_mailer.control.workflow_stock.daily_bars", return_value={
            "status": "ok", "symbol": "600519.SH", "source": "样例市场", "as_of": "2025-11-26",
            "closes": [("2025-11-25", 1480.5), ("2025-11-26", 1490.0)],
        }) as market:
            task = self.run_flow(self.flow(), "请分析 600519.SH")
            market.assert_called_once()
        self.assertEqual(task["status"]["state"], "completed", task.get("metadata"))
        self.assertTrue(all(call["stream"] is True for call in self.provider.requests))
        events = self.events(task)
        drafts = [event for event in events if event["kind"] == "workflow_reply_delta"]
        authoritative = next(event for event in events if event["kind"] == "workflow_reply")
        self.assertEqual("".join(event["delta"] for event in drafts), authoritative["value"])
        self.assertEqual(authoritative["value"], '收盘价\n📈 1490.0"')
        self.assertTrue(all((event["step"], event["node"]) == ("agent", "reply") for event in drafts))
        self.assertFalse(any(event["kind"] in ("workflow_reply_reset", "model_delta") for event in events))

    def test_react_stream_resets_truncated_draft_and_retries_once(self):
        profile = self.model("stock-truncated-stream", capabilities=("stream",))
        self.server.store.save_settings({**self.server.store.settings(), "default_model_id": profile["id"]})
        self.provider.actions = [llm.ModelReply(('{"final":"截断草稿',), "length"), ('{"final":"完整答复"}',)]
        task = self.run_flow(self.flow(), "你好")
        self.assertEqual(task["status"]["state"], "completed", task.get("metadata"))
        self.assertEqual([request["max_tokens"] for request in self.provider.requests], [512, 1024])
        previews = [event for event in self.events(task) if event["kind"] in ("workflow_reply_delta", "workflow_reply_reset")]
        self.assertEqual([(event["kind"], event.get("delta")) for event in previews],
                         [("workflow_reply_delta", "截断草稿"), ("workflow_reply_reset", None),
                          ("workflow_reply_delta", "完整答复")])

    def test_react_retries_only_truncation_and_stops_after_one_increase(self):
        profile = self.model("stock-truncation-limits")
        self.server.store.save_settings({**self.server.store.settings(), "default_model_id": profile["id"]})
        for actions, expected_caps, error in (
            ([llm.ModelReply('{"final":"完整"}', completion_tokens=512)], [512], None),
            ([llm.ModelReply('普通文本', "stop", 12)], [512], "WORKFLOW_AGENT_RESPONSE"),
            ([llm.ModelReply(None, "length"), llm.ModelReply(None, "length")], [512, 1024], "WORKFLOW_AGENT_TRUNCATED"),
        ):
            with self.subTest(error=error):
                self.provider.requests.clear()
                self.provider.actions = actions
                task = self.run_flow(self.flow(), "你好")
                self.assertEqual(task["metadata"].get("error", {}).get("code"), error)
                self.assertEqual([request["max_tokens"] for request in self.provider.requests], expected_caps)

    def test_react_recovery_respects_the_task_call_budget(self):
        profile = self.model("stock-truncation-budget")
        settings = self.server.store.settings()
        settings["default_model_id"] = profile["id"]
        settings["limits"]["max_calls"] = 1
        self.server.store.save_settings(settings)
        self.provider.actions = [llm.ModelReply(None, "length")]
        task = self.run_flow(self.flow(), "你好")
        self.assertEqual(task["metadata"]["error"]["code"], "BUDGET_EXHAUSTED")
        self.assertEqual(len(self.provider.requests), 1)
