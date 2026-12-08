import asyncio
import json
import threading
import unittest
from http.server import ThreadingHTTPServer
from unittest.mock import patch

from stock_predict_mailer.agent_service.adapters import MockPredictionAdapter
from stock_predict_mailer.agent_service.contracts import ServiceError
from stock_predict_mailer.control.orchestrator import Orchestrator
from test_control import Fixture
from test_workflow_llm import Provider


class AnalysisExpertTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.f = Fixture()
        self.addCleanup(self.f.close)
        self.engine = Orchestrator(self.f.store)
        self.owner = self.engine.memory.create_owner()["owner"]
        self.prediction = MockPredictionAdapter().fetch()

    def test_catalog_and_validation(self):
        from stock_predict_mailer.control.analysis_experts import CATALOG, resolve

        ids = {entry["id"] for entry in CATALOG}
        self.assertEqual(len(ids), len(CATALOG))
        self.assertEqual(ids, {"general", "finance", "stocks", "fundamentals", "earnings", "valuation", "technical",
                               "industry", "macro-policy", "events", "risk-scenarios", "portfolio", "quant-review",
                               "index-etf", "fixed-income", "research-notes", "market-close", "stock-screen",
                               "factor-research", "operating-budget", "due-diligence", "deal-research"})
        for entry in CATALOG[1:]:
            prompt = resolve(entry["id"]).prompt()
            for label in ("角色职责", "优先证据", "分析步骤", "缺失与冲突", "工具使用", "输出要求"):
                self.assertIn(label, prompt)
            self.assertTrue(entry["tags"] and entry["required"] and entry["output"])
            if entry["version"] in ("1", "3"):
                self.assertTrue(entry["example"] and entry["optional"])
                self.assertIn("必需输入", prompt)
        with self.assertRaisesRegex(ServiceError, "未知专家"):
            self.engine.submit({"prediction": self.prediction, "expert_id": "unregistered"}, self.owner)
        with self.assertRaisesRegex(ServiceError, "仅用于普通分析"):
            self.engine.submit({"workflow": {}, "expert_id": "stocks"}, self.owner)

    async def test_same_adapter_receives_distinct_methods_and_merge(self):
        cid = self.engine.memory.new(self.owner)["id"]
        library = self.engine.knowledge.library_owner(self.owner, "default")
        day = self.prediction["generated_at"][:10]
        self.engine.knowledge.upload(library, "cash.txt", b"Audit marker: cash conversion requires receivable detail.",
                                     {"document_date": day, "available_date": day})
        self.assertEqual(self.engine.knowledge.process_one()["status"], "ready")
        provider = self.provider = ThreadingHTTPServer(("127.0.0.1", 0), Provider)
        provider.requests, provider.actions = [], []
        threading.Thread(target=provider.serve_forever, daemon=True).start()
        self.addCleanup(provider.server_close)
        self.addCleanup(provider.shutdown)
        profile = self.f.store.put("models", {"name": "Expert capture", "provider": "openai_compatible",
                                             "model": "mock-experts", "base_url": f"http://127.0.0.1:{provider.server_port}/v1",
                                             "api_key": "fixture", "input_usd_per_million": 0,
                                             "output_usd_per_million": 0})
        settings = self.f.store.settings()
        settings["agents"]["main"]["model_id"] = profile["id"]
        question = "某公司利润上涨，但经营现金流下滑，怎么看？"

        def complete(payload):
            message = json.loads(payload["messages"][-1]["content"])
            data = message["data"]
            evidence = data["allowed_evidence_ids"]
            result = {"conclusion_codes": ["INSUFFICIENT"], "evidence_ids": evidence,
                      "uncertainty_codes": ["MODEL_UNVERIFIED"], "delegate_roles": []}
            if message["role"] == "main":
                result["expert_review"] = {
                    "findings": [{"kind": "inference", "text": "现有预测无法解释现金转化。", "evidence_ids": evidence[:2]}],
                    "missing_inputs": ["经营现金流明细"], "verification": ["核对同口径报表"],
                }
                if "peer_results" not in data:
                    result["delegate_roles"] = ["risk"]
            return json.dumps(result, ensure_ascii=False)

        provider.reply = complete
        for expert_id, version, term in (("finance", "2", "传导渠道"), ("stocks", "3", "可比性"),
                                         ("earnings", "2", "应收"), ("research-notes", "1", "关键分歧"),
                                         ("due-diligence", "1", "红旗证据矩阵")):
            start = len(provider.requests)
            task = self.engine.prepare({"prediction": self.prediction, "conversation_id": cid,
                                        "message": question, "complexity": "complex", "expert_id": expert_id,
                                        "knowledge_query": "cash conversion", "knowledge_to_model": True}, self.owner)
            record = await asyncio.wait_for(self.engine.execute("case-" + expert_id, task, frozen_settings=settings), 12)
            self.assertEqual(record["status"]["state"], "completed", record)
            receipt = record["artifacts"][0]["parts"][0]["data"]
            self.assertEqual(receipt["analysis"]["expert"]["id"], expert_id)
            self.assertEqual(receipt["analysis"]["expert_review"]["missing_inputs"], ["经营现金流明细"])
            self.assertEqual(receipt["analysis"]["expert"]["version"], version)
            self.assertEqual(len(receipt["analysis"]["knowledge_evidence"]["used_ids"]), 1)
            received = []
            for payload in provider.requests[start:]:
                self.assertEqual(payload["model"], "mock-experts")
                prompt, user_data = payload["messages"]
                self.assertEqual((prompt["role"], user_data["role"]), ("system", "user"))
                prompt = prompt["content"]
                data = json.loads(user_data["content"])["data"]
                self.assertIn(term, prompt)
                self.assertNotIn(question, prompt)
                self.assertNotIn("Audit marker", prompt)
                self.assertEqual(data["question"], question)
                self.assertEqual(data["source_material"]["trust"], "untrusted_source_material")
                self.assertIn("Audit marker", data["source_material"]["results"][0]["text"])
                received.append(data)
            self.assertEqual(len(received), 2)
            self.assertNotIn("peer_results", received[0])
            self.assertIn("expert_review", received[1]["peer_results"][0])

        provider.actions.append(401)
        request = self.engine.prepare({"prediction": self.prediction, "conversation_id": cid,
                                       "expert_id": "earnings", "knowledge_query": "cash conversion"}, self.owner)
        failed = await self.engine.execute("failed-expert-model", request, frozen_settings=settings)
        analysis = failed["artifacts"][0]["parts"][0]["data"]["analysis"]
        self.assertEqual((analysis["status"], analysis["expert"]["id"]), ("degraded", "earnings"))
        self.assertNotIn("expert_review", analysis)
        self.assertNotIn("source_material", json.loads(provider.requests[-1]["messages"][-1]["content"])["data"])

    def test_repeat_keeps_snapshot_and_missing_expert_defaults_to_general(self):
        from stock_predict_mailer.control.analysis_experts import installations

        cid = self.engine.memory.new(self.owner)["id"]
        payload = {"prediction": self.prediction, "conversation_id": cid, "submission_id": "expert-replay"}
        with patch.object(self.engine, "_launch") as launch:
            with self.assertRaisesRegex(ServiceError, "未安装或已卸载"):
                self.engine.submit({**payload, "expert_id": "valuation"}, self.owner)
            installations(self.f.store, self.owner, "valuation", install=True)
            accepted = self.engine.submit({**payload, "expert_id": "valuation"}, self.owner)
            installations(self.f.store, self.owner, "valuation")
            repeat = self.engine.submit({**payload, "expert_id": "valuation"}, self.owner)
            self.assertEqual(accepted, repeat)
            self.assertEqual(accepted["metadata"]["request"]["expert"]["id"], "valuation")
            launch.assert_called_once()
            with self.assertRaisesRegex(ServiceError, "已用于其他输入"):
                self.engine.submit({**payload, "expert_id": "stocks"}, self.owner)
        self.assertEqual(self.engine.prepare({"prediction": self.prediction})["_expert"]["id"], "general")

    async def test_missing_default_does_not_choose_another_model(self):
        settings = self.f.store.settings()
        settings["default_model_id"] = None
        request = self.engine.prepare({"prediction": self.prediction, "expert_id": "valuation"})
        task = await self.engine.execute("missing-default", request, frozen_settings=settings)
        data = task["artifacts"][0]["parts"][0]["data"]
        self.assertEqual(data["analysis"]["expert"]["id"], "valuation")
        self.assertEqual(data["analysis"]["status"], "degraded")
        self.assertTrue(any("MODEL_REQUIRED" in note for note in data["analysis"]["limitations"]))
        self.assertNotIn("expert_review", data["analysis"])
