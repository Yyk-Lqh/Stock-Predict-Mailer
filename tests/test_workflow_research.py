"""Exercise the built-in research paths through the saved workflow API."""
import json
import unittest
import uuid
from datetime import UTC, datetime
from email import policy
from email.parser import BytesParser
from unittest.mock import patch

import test_workflow_extended_nodes as extended
import test_workflow_llm as llm
from stock_predict_mailer.agent_service.contracts import ServiceError
from stock_predict_mailer.control import workflow_values
from stock_predict_mailer.control.workflow_research import FLOW_ID
from test_workflow_chat import BASE, MODE

BARS = {"status": "ok", "symbol": "600519.SH", "source": "样例市场", "as_of": "2025-11-26",
        "closes": [("2025-11-25", 1480.5), ("2025-11-26", 1490.0)]}


class ResearchWorkflowTests(unittest.TestCase):
    access = llm.LLMWorkflowTests.access
    submit = llm.LLMWorkflowTests.submit
    terminal = llm.LLMWorkflowTests.terminal
    events = llm.LLMWorkflowTests.events
    result = llm.LLMWorkflowTests.result
    model = llm.LLMWorkflowTests.model
    waiting = extended.ExtendedWorkflowTests.waiting

    def setUp(self):
        llm.LLMWorkflowTests.setUp(self)
        model = self.model("research-fixture")
        settings = self.server.store.settings()
        settings.update(default_model_id=model["id"])
        settings["mail"].update(transport="file", recipient_allowlist=["qa@example.invalid"])
        self.server.store.save_settings(settings)
        catalog = self.client.get(BASE, headers=MODE).json()["items"]
        self.flow = next(flow for flow in catalog if flow["id"] == FLOW_ID)
        self.assertTrue(self.flow["builtin"] and self.flow["runnable"], self.flow.get("issues"))
        self.assertLessEqual({"system", "stock-qa", FLOW_ID}, {flow["id"] for flow in catalog})

    def actions(self, *values):
        self.provider.actions = [value if isinstance(value, str) else json.dumps(value) for value in values]

    def start(self, message, **params):
        return self.submit(self.flow, {"revision": self.flow["revision"], "key": uuid.uuid4().hex,
                                      "message": message, "parameters": params})

    def resume(self, tid, node, action, values=None, *, status=202):
        waiting = self.waiting(tid, node)
        response = self.client.post(f"/api/tasks/{tid}/continue", headers=MODE, json={
            "node": node, "request_id": waiting["request_id"], "action": action, "values": values or {},
        })
        self.assertEqual(response.status_code, status, response.text)

    def run_default_template(self, flow_id, message="", **parameters):
        catalog = self.client.get(BASE, headers=MODE).json()["items"]
        flow = next(item for item in catalog if item["id"] == flow_id)
        self.assertTrue(flow["builtin"] and flow["runnable"], flow.get("reason"))
        return self.submit(flow, {"revision": flow["revision"], "key": uuid.uuid4().hex,
                                  "message": message, "parameters": parameters})

    @staticmethod
    def reply(task):
        return task["artifacts"][0]["parts"][0]["data"]["workflow_replies"][0]["value"]

    def test_market_snapshot_uses_confirmed_code_and_handles_missing_data(self):
        flow_id = "stock-market-snapshot"
        with patch("stock_predict_mailer.control.workflow_stock.daily_bars", return_value=BARS) as market:
            task = self.terminal(self.run_default_template(flow_id, symbol="600519.SH", chart=True))
            self.assertIn("样例市场 · 截至 2025-11-26", self.reply(task))
            self.assertIn("1490.0 元", self.reply(task))
            self.assertTrue(any(event["kind"] == "chart" for event in self.events(task)))
            bad = self.terminal(self.run_default_template(flow_id, symbol="无交易所", chart=False))
            self.assertIn("请提供有效的沪深股票代码", self.reply(bad))
            market.assert_called_once()
            self.assertEqual(market.call_args.args[1], "sh600519")
        with patch("stock_predict_mailer.control.workflow_stock.daily_bars",
                   return_value={"status": "unavailable", "reason": "来源未返回日线"}):
            missing = self.terminal(self.run_default_template(flow_id, symbol="600519.SH"))
        self.assertIn("来源未返回日线", self.reply(missing))
        self.assertFalse(self.provider.requests)

    def test_market_snapshot_compares_only_matching_dates_and_records_actual_sources(self):
        closes = [(f"2025-11-{day}", 100.0 + (day - 20) * 2) for day in range(20, 27)]
        stock = {**BARS, "closes": closes}
        benchmark = {**BARS, "symbol": "000001.SZ", "source": "对照行情源",
                     "closes": [(day, 100.0 + index) for index, (day, _) in enumerate(closes)]}
        for observed, expected in (
            (benchmark, "个股区间表现强于对照"),
            ({**benchmark, "as_of": "2025-11-25", "closes": benchmark["closes"][:-1]}, "起止日期不一致"),
            ({"status": "unavailable", "reason": "对照源缺少数据"}, "对照源缺少数据"),
        ):
            with self.subTest(expected=expected):
                with patch("stock_predict_mailer.control.workflow_stock.daily_bars", side_effect=[stock, observed]) as market:
                    task = self.terminal(self.run_default_template("stock-market-snapshot", symbol="600519.SH",
                                                                   benchmark="000001.SZ", window="5", chart=False))
                self.assertIn(expected, self.reply(task))
                self.assertEqual([call.args[1] for call in market.call_args_list], ["sh600519", "sz000001"])
                receipt = self.result(task)
                self.assertEqual(receipt["window"], "5")
                self.assertEqual(receipt["quotes"]["primary"]["closes"], [list(item) for item in closes[-5:]])
                self.assertEqual(receipt["quotes"]["primary"]["period_change_pct"], 7.69)
                self.assertEqual(receipt["quotes"]["benchmark"]["status"], observed["status"])
                self.assertFalse(any(event["kind"] == "chart" for event in self.events(task)))
        self.assertFalse(self.provider.requests)

    def test_filing_review_passes_selected_document_and_consumes_model_answer(self):
        owner = self.server.engine.memory.owner(self.client.headers["X-Memory-Key"])
        kb = self.server.engine.knowledge
        kb.profile(owner, {**kb.profile(owner), "retrieval": "lexical"})
        file = kb.upload(owner, "synthetic-filing.txt", b"Fixture ledger: cash flow 120, opening inventory 34.",
                         {"document_date": "2025-11-25", "available_date": "2025-11-26"})
        self.assertEqual(kb.process_one()["status"], "ready")
        self.actions("本期经营现金流 120。")
        task = self.terminal(self.run_default_template("stock-filing-review", "核对经营现金流", filing=file["id"]))
        self.assertIn("本期经营现金流 120。", self.reply(task))
        self.assertIn("[A] synthetic-filing.txt", self.reply(task))
        self.assertNotIn("comparison", self.result(task))
        self.assertEqual(self.result(task)["primary"]["id"], file["id"])
        self.assertEqual(len(self.provider.requests), 1)
        prompt = self.provider.requests[0]["messages"][-1]["content"]
        for token in ("核对经营现金流", "synthetic-filing.txt", "cash flow 120"):
            self.assertIn(token, prompt)

    def test_filing_review_compares_two_versions_and_bounds_model_input(self):
        owner = self.server.engine.memory.owner(self.client.headers["X-Memory-Key"])
        kb = self.server.engine.knowledge
        kb.profile(owner, {**kb.profile(owner), "retrieval": "lexical"})
        first = kb.upload(owner, "current.txt", ("CURRENT 120. " + "本期" * 425 + " OMITTED_MIDDLE " +
                                                 "数据" * 425 + " TAIL_MARKER").encode(), {})
        prior = kb.upload(owner, "prior.txt", b"Prior period comparable cash flow 100.", {})
        self.assertEqual(kb.process_one()["status"], "ready")
        self.assertEqual(kb.process_one()["status"], "ready")
        self.actions("本期 [A] 120，对照 [B] 100。")
        task = self.terminal(self.run_default_template("stock-filing-review", "核对两期现金流",
                                                       filing=first["id"], comparison=prior["id"], focus="逐项核对原文"))
        self.assertEqual(len(self.provider.requests), 1)
        prompt = self.provider.requests[0]["messages"][-1]["content"]
        for token in ("[A] current.txt", "[B] prior.txt", "CURRENT 120", "TAIL_MARKER",
                      "Prior period comparable cash flow 100", "逐项核对原文", "片段之间有省略"):
            self.assertIn(token, prompt)
        self.assertNotIn("OMITTED_MIDDLE", prompt)
        receipt = self.result(task)
        self.assertEqual(receipt["primary"]["id"], first["id"])
        self.assertEqual(receipt["comparison"]["id"], prior["id"])
        self.assertEqual(receipt["primary"]["hash"], kb.document(owner, first["id"])["hash"])
        self.assertIn("实际研读材料\n[A] current.txt\n[B] prior.txt", self.reply(task))

    def test_filing_review_with_no_text_skips_model(self):
        owner = self.server.engine.memory.owner(self.client.headers["X-Memory-Key"])
        kb = self.server.engine.knowledge
        kb.profile(owner, {**kb.profile(owner), "retrieval": "lexical"})
        file = kb.upload(owner, "filing.txt", b"The resolved document will have no visible text.", {})
        self.assertEqual(kb.process_one()["status"], "ready")
        read = kb.document

        def without_text(owner, ref, detail=False):
            document = read(owner, ref, detail)
            return {**document, "chunks": []} if detail else document

        with patch.object(kb, "document", side_effect=without_text):
            task = self.terminal(self.run_default_template("stock-filing-review", filing=file["id"]))
        self.assertIn("没有可研读的文本", self.reply(task))
        self.assertFalse(self.provider.requests)

    def test_research_approval_records_outcome_and_delivers_only_after_checklist(self):
        flow_id = "stock-research-approval"
        for action, sources, inference, decision, expected in (
            ("approve", True, True, "approved", "人工复核已通过。"),
            ("approve", True, False, "incomplete", "复核未通过"),
            ("revise", False, False, "revise", "本轮已退回。"),
            ("more_evidence", False, False, "more_evidence", "本轮待补证。"),
        ):
            with self.subTest(decision=decision):
                tid = self.run_default_template(flow_id, conclusion="待核对的合成原稿", symbol="600519.SH",
                                                evidence="2025 年三季报", as_of="2025-11-26", risk="样例中缺少上期口径")
                pending = self.waiting(tid, "review")
                self.assertIn("2025 年三季报", pending["prompt"])
                self.assertIn("样例中缺少上期口径", pending["prompt"])
                self.assertFalse(any(event["kind"] == "workflow_reply" for event in self.events({"id": tid})))
                self.resume(tid, "review", action, {"checked_sources": sources, "checked_inference": inference, "note": "请核对报告期"})
                task = self.terminal(tid)
                self.assertIn(expected, self.reply(task))
                self.assertEqual("待核对的合成原稿" in self.reply(task), decision == "approved")
                self.assertEqual(self.result(task)["decision"], decision)
                self.assertEqual(self.result(task)["checks"]["note"], "请核对报告期")
        tid = self.run_default_template(flow_id, conclusion="缺少来源的原稿")
        self.resume(tid, "review", "approve", {"checked_sources": True, "checked_inference": True})
        self.assertEqual(self.result(self.terminal(tid))["decision"], "incomplete")
        self.assertFalse(self.provider.requests)

    def test_research_approval_timeout_and_intake_limit(self):
        flow_id = "stock-research-approval"
        tid = self.run_default_template(flow_id, conclusion="不应在超时反馈中交付的草稿")
        pending = self.waiting(tid, "review")
        deadline = datetime.fromtimestamp(pending["expires_at"], UTC)
        with patch("stock_predict_mailer.control.orchestrator.utcnow", return_value=deadline):
            self.server.engine.expire_workflow_inputs()
        timed_out = self.terminal(tid)
        self.assertIn("本轮复核已超时", self.reply(timed_out))
        self.assertNotIn("不应在超时反馈中交付的草稿", self.reply(timed_out))
        self.assertEqual(self.result(timed_out)["decision"], "timeout")
        too_long = self.terminal(self.run_default_template(flow_id, conclusion="长" * 901))
        self.assertIn("复核材料超出填写上限", self.reply(too_long))
        self.assertFalse(self.provider.requests)
        self.assertFalse(self.provider.requests)

    def test_full_research_resumes_merges_evidence_and_replays_chart(self):
        owner = self.server.engine.memory.owner(self.client.headers["X-Memory-Key"])
        kb = self.server.engine.knowledge
        kb.profile(owner, {**kb.profile(owner), "retrieval": "lexical"})
        file = kb.upload(owner, "market-note.txt", b"Market inventory signal from the test disclosure. " + b"x" * 400 + b" END_MARKER",
                         {"document_date": "2025-11-25", "available_date": "2025-11-26", "stock_codes": ["600519"]})
        self.assertEqual(kb.process_one()["status"], "ready")
        self.actions({"selected": "combined"}, {"args": {"symbol": "600519.SH", "chart": True}},
                     {"final": "样例市场收盘价 1490.0，结合库存资料观察。"})
        with patch("stock_predict_mailer.control.workflow_stock.daily_bars", return_value=BARS) as market:
            tid = self.start("600519.SH market inventory", review=True, focus="综合研究", files=[file["id"]], chart=True)
            self.waiting(tid, "review")
            self.assertFalse(self.provider.requests)
            market.assert_not_called()
            self.resume(tid, "review", "approve")
            pending = self.waiting(tid, "mail_confirm")
            self.assertEqual(pending["dialog"], "mail_confirm")
            waiting = self.client.get(f"/api/tasks/{tid}/report", headers=MODE)
            self.assertEqual(waiting.json()["error"]["code"], "NOT_READY")
            events = self.events({"id": tid})
            self.assertTrue(any(event["kind"] == "workflow_reply" for event in events))
            self.assertTrue(any(e.get("step") == "output" and e.get("status") == "completed" for e in events))
            outbox = self.server.store.root / "agent-outbox"
            self.assertEqual(list(outbox.glob("*.eml")), [])
            self.resume(tid, "mail_confirm", "send")
            self.resume(tid, "mail_recipient", "send", {"recipient": "invalid"}, status=400)
            self.resume(tid, "mail_recipient", "send", {"recipient": "other@example.invalid"}, status=403)
            self.assertEqual(list(outbox.glob("*.eml")), [])
            self.resume(tid, "mail_recipient", "send", {"recipient": " qa@example.invalid "})
            task = self.terminal(tid)
            market.assert_called_once()
        outcome = self.result(task)
        self.assertEqual(outcome["topic"], "综合研究")
        self.assertEqual(outcome["market"]["as_of"], "2025-11-26")
        self.assertTrue(outcome["citations"], outcome)
        self.assertIn("market-note.txt", json.dumps(outcome["documents"], ensure_ascii=False))
        prompt = next(message["content"] for message in reversed(self.provider.requests[-1]["messages"]) if message["role"] == "user")
        self.assertIn("Market inventory signal", prompt)
        self.assertIn('"excerpts"', prompt)
        events = self.events(task)
        self.assertTrue(any(event["kind"] == "chart" and "600519.SH" in event["svg"] for event in events))
        steps = {event.get("step") for event in events if event["kind"] == "node_result" and event["status"] == "completed"}
        self.assertTrue({"review", "parameters", "market", "library", "select_docs", "documents", "excerpts", "evidence", "agent"} <= steps)
        outputs = task["artifacts"][0]["parts"][0]["data"]["workflow_outputs"]
        self.assertEqual(outputs[1]["receipt"]["status"], "simulated")
        saved_mail = self.client.get(f"/api/tasks/{tid}/mail", headers=MODE)
        self.assertEqual(saved_mail.status_code, 200, saved_mail.text)
        self.assertEqual(saved_mail.json()["status"], "simulated")
        self.assertEqual(saved_mail.json()["id"], outputs[1]["receipt"]["id"])
        correction = self.client.post(f"/api/tasks/{tid}/mail/resolve", headers=MODE, json={"delivered": True})
        self.assertEqual(correction.json()["error"]["code"], "INVALID_INPUT")
        records = self.client.get("/api/tasks/records", headers=MODE, params={"q": "模拟投递"})
        self.assertEqual([item["id"] for item in records.json()["items"]], [tid])
        files = list(outbox.glob("*.eml"))
        self.assertEqual(len(files), 1)
        message = BytesParser(policy=policy.default).parsebytes(files[0].read_bytes())
        self.assertEqual(message["To"], "qa@example.invalid")
        self.assertIn("样例市场收盘价 1490.0", message.get_body(preferencelist=("plain",)).get_content())
        receipt = self.client.get(f"{BASE}/{FLOW_ID}/runs/{tid}", headers=MODE).json()
        self.assertEqual(receipt["version"], self.flow["revision"])
        self.assertEqual(receipt["choices"]["reasoning_effort"], "ultra")
        self.assertEqual(receipt["report"], "research")
        report = self.client.get(f"/api/tasks/{tid}/report", headers=MODE)
        self.assertEqual(report.status_code, 200, report.text)
        for expected in ("600519.SH market inventory", "1490.0", "样例市场", "2025-11-26", "market-note.txt", "data:image/svg+xml"):
            self.assertIn(expected, report.text)
        self.assertNotIn("END_MARKER", report.text)
        self.assertNotIn("qa@example.invalid", report.text)

    def test_cancel_after_reply_preserves_report_and_source_without_sending_mail(self):
        self.actions({"selected": "market"}, {"args": {"symbol": "600519.SH", "chart": False}},
                     {"final": "保留的研究回答 <script>alert(1)</script>"})
        with patch("stock_predict_mailer.control.workflow_stock.daily_bars", return_value=BARS):
            tid = self.start("600519.SH market observation")
            self.resume(tid, "mail_confirm", "send")
            self.waiting(tid, "mail_recipient")
            canceled = self.client.post(f"/api/tasks/{tid}/cancel", headers=MODE, json={})
            self.assertEqual(canceled.json()["status"]["state"], "canceled", canceled.text)

        receipt = self.client.get(f"{BASE}/{FLOW_ID}/runs/{tid}", headers=MODE).json()
        self.assertEqual(receipt["report"], "research")
        self.assertEqual(receipt["task"]["artifacts"], [])
        listing = self.client.get(f"{BASE}/{FLOW_ID}/runs", headers=MODE).json()["items"]
        self.assertEqual(listing[0]["report"], "research")
        path = f"/api/tasks/{tid}/report"
        report = self.client.get(path, headers=MODE)
        self.assertEqual(report.status_code, 200, report.text)
        for value in ("取消 · 已保留回答", "样例市场", "2025-11-26", "&lt;script&gt;"):
            self.assertIn(value, report.text)
        self.assertNotIn("data:image/svg+xml", report.text)
        self.assertEqual(list((self.server.store.root / "agent-outbox").glob("*.eml")), [])

        access = self.client.headers["X-Memory-Key"]
        self.access()
        self.assertNotEqual(self.client.headers["X-Memory-Key"], access)
        self.assertEqual(self.client.get(path, headers=MODE).status_code, 403)

    def test_failure_after_reply_preserves_saved_charts(self):
        evaluate = workflow_values.evaluate

        async def fail_at_output(*args, **kwargs):
            if args[7] == "output":
                raise ServiceError("TEST_OUTPUT_FAILED", "证据整理失败")
            return await evaluate(*args, **kwargs)

        self.actions({"selected": "market"}, {"args": {"symbol": "600519.SH", "chart": True}},
                     {"final": "回答已保存，收盘价 1490.0。"})
        with (patch.object(workflow_values, "evaluate", fail_at_output),
              patch("stock_predict_mailer.control.workflow_stock.daily_bars", return_value=BARS)):
            tid = self.start("600519.SH market observation", chart=True)
            task = self.terminal(tid)
        self.assertEqual(task["status"]["state"], "failed", task.get("metadata"))
        self.assertEqual(task["metadata"]["error"]["code"], "TEST_OUTPUT_FAILED")
        report = self.client.get(f"/api/tasks/{tid}/report", headers=MODE)
        self.assertEqual(report.status_code, 200, report.text)
        for value in ("失败 · 已保留回答", "1490.0", "样例市场", "data:image/svg+xml"):
            self.assertIn(value, report.text)

    def test_routes_only_use_relevant_nodes(self):
        with patch("stock_predict_mailer.control.workflow_stock.daily_bars", return_value=BARS) as market:
            for kind, topic, derived, active, inactive in (
                ("market", "行情研判", [{"args": {"symbol": "600519.SH", "chart": False}}, {"final": "行情回答"}], "market", "library"),
                ("material", "资料研读", [{"final": "本轮材料不足"}], "library", "market"),
                ("concept", "概念解释", ["指标解释"], "concept", "agent"),
                ("default", "默认出口", [], "clarify", "agent"),
            ):
                with self.subTest(kind=kind):
                    self.actions({"selected": kind}, *derived)
                    tid = self.start("测试研究路径", **({"files": []} if kind == "material" else {}))
                    self.resume(tid, "mail_confirm", "skip")
                    task = self.terminal(tid)
                    self.assertEqual(self.result(task)["topic"], topic)
                    events = self.events(task)
                    self.assertTrue(any(e.get("step") == active and e.get("status") == "completed" for e in events))
                    self.assertTrue(any(e.get("step") == inactive and e.get("status") == "skipped" for e in events))
                    if kind == "material":
                        self.assertNotIn("documents", self.result(task))
                    self.assertFalse(any(e["kind"] == "chart" for e in events))
                    self.assertFalse(any(e["kind"] == "mail" for e in events))
            market.assert_called_once()

    def test_research_retries_a_truncated_react_answer_without_repeating_market_lookup(self):
        model_id = self.server.store.settings()["default_model_id"]
        model = self.server.store.get("models", model_id)
        self.server.store.put("models", {**model, "parameters": {"max_tokens": 1536}, "retries": 0}, model_id)
        self.provider.actions = [
            '{"selected":"market"}',
            '{"args":{"symbol":"600519.SH","chart":true}}',
            llm.ModelReply('{"final":"半截回答', completion_tokens=1536),
            json.dumps({"final": "已按样例行情完成研判。"}),
        ]
        with patch("stock_predict_mailer.control.workflow_stock.daily_bars", return_value=BARS) as market:
            tid = self.start("600519.SH 下一交易日怎么看？请画走势图", chart=True)
            self.resume(tid, "mail_confirm", "skip")
            task = self.terminal(tid)
            market.assert_called_once()
        self.assertEqual(self.result(task)["market"]["as_of"], "2025-11-26")
        self.assertEqual([call["max_tokens"] for call in self.provider.requests[-2:]], [1536, 3072])
        self.assertEqual(self.provider.requests[-2]["messages"], self.provider.requests[-1]["messages"])
        events = self.events(task)
        self.assertEqual(sum(event["kind"] == "chart" for event in events), 1)
        answer = task["artifacts"][0]["parts"][0]["data"]["workflow_replies"][0]["value"]
        self.assertEqual(answer, "已按样例行情完成研判。")

    def test_declining_confirmation_finishes_before_model_or_tool_calls(self):
        tid = self.start("600519.SH 后市怎么看？", review=True)
        self.resume(tid, "review", "cancel")
        task = self.terminal(tid)
        self.assertEqual(task["status"]["state"], "completed", task.get("metadata"))
        self.assertFalse(self.provider.requests)
        self.assertFalse(any(event["kind"] == "tool" for event in self.events(task)))
        self.assertIn("本轮研究已结束", task["artifacts"][0]["parts"][0]["data"]["workflow_replies"][0]["value"])
        self.assertEqual(self.client.get(f"/api/tasks/{tid}/report", headers=MODE).json()["error"]["code"], "NOT_READY")

    def test_recipient_form_can_be_canceled_without_erasing_the_answer(self):
        self.actions({"selected": "concept"}, "指标解释")
        tid = self.start("什么是成交量？")
        self.resume(tid, "mail_confirm", "send")
        self.resume(tid, "mail_recipient", "skip")
        task = self.terminal(tid)
        self.assertEqual(self.result(task)["topic"], "概念解释")
        self.assertFalse(any(e["kind"] == "mail" for e in self.events(task)))
