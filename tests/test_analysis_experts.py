import asyncio
import json
import threading
import unittest
from http.server import ThreadingHTTPServer
from unittest.mock import patch

from stock_predict_mailer.agent_service.adapters import MockPredictionAdapter
from stock_predict_mailer.agent_service.analysis import validate_expert_review
from stock_predict_mailer.agent_service.contracts import ServiceError
from stock_predict_mailer.agent_service.reporting import render
from stock_predict_mailer.control.analysis_experts import CATALOG, resolve
from stock_predict_mailer.control.orchestrator import Orchestrator
from test_control import Fixture
from test_workflow_llm import Provider

ROLE_METHODS = (
    ("finance", "5", "可比资产检验市场普涨解释"),
    ("stocks", "6", "股份换算比例和权益差异"),
    ("fundamentals", "5", "毛利上升本身不足以证明护城河"),
    ("earnings", "5", "余额变动不能直接当作当期现金流贡献"),
    ("valuation", "6", "企业自由现金流配 WACC"),
    ("technical", "6", "total_points 和实际可见点数"),
    ("industry", "5", "名义产能与有效产能"),
    ("macro-policy", "6", "历史判断采用当时可见版本"),
    ("events", "6", "只替换更正明确涉及的内容"),
    ("risk-scenarios", "5", "未落实的授信和受限现金单列"),
    ("portfolio", "6", "净敞口、总敞口和持仓覆盖"),
    ("quant-review", "6", "最早可成交和结果观测时间线"),
    ("index-etf", "5", "净值收益减基准收益"),
    ("fixed-income", "5", "修正久期近似仅用于小幅利率变动"),
    ("research-notes", "4", "相互转引算同一来源"),
    ("market-close", "4", "收盘后才出现的材料放进下轮观察"),
    ("stock-screen", "4", "AND 有假即排除，OR 有真即满足"),
    ("factor-research", "4", "行业中性前后和规模分组"),
    ("operating-budget", "4", "列交互或未解释残差"),
    ("due-diligence", "4", "风险重大性和证据充分性分别评估"),
    ("deal-research", "4", "摊薄只用可核验的交割后股本"),
)


class AnalysisExpertTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.f = Fixture()
        self.addCleanup(self.f.close)
        self.engine = Orchestrator(self.f.store)
        self.owner = self.engine.memory.create_owner()["owner"]
        self.prediction = MockPredictionAdapter().fetch()

    def test_catalog_and_validation(self):
        ids = {entry["id"] for entry in CATALOG}
        self.assertEqual(len(ids), len(CATALOG))
        self.assertEqual(ids, {"general", *(expert_id for expert_id, _, _ in ROLE_METHODS)})
        self.assertEqual(resolve("general").version, "1")
        self.assertNotIn("sample_question", CATALOG[0])
        samples = set()
        for entry in CATALOG[1:]:
            with self.subTest(role=entry["id"]):
                expert = resolve(entry["id"])
                prompt = expert.prompt()
                for label in ("角色职责", "必需输入", "可选输入", "优先证据", "分析步骤", "缺失与冲突", "工具使用", "取证边界", "输出要求"):
                    self.assertIn(label, prompt)
                for field in ("tags", "required", "optional", "example", "output"):
                    self.assertTrue(entry[field], field)
                sample = entry["sample_question"]
                self.assertTrue(0 < len(sample) <= 200)
                self.assertNotIn(sample, samples)
                self.assertNotIn(sample, prompt)
                samples.add(sample)
                previous = resolve(entry["id"], version=str(int(entry["version"]) - 1))
                self.assertEqual(previous.section_snapshot(), expert.section_snapshot())
                self.assertLess(len(prompt.encode("utf-8")), len(previous.prompt().encode("utf-8")))
                self.assertEqual(len(expert.section_snapshot()), 3)
                for section in expert.section_snapshot():
                    self.assertIn(f"{section['id']}={section['title']}", prompt)
        with self.assertRaisesRegex(ServiceError, "提示词版本不可用"):
            resolve("earnings", version="99")
        with self.assertRaisesRegex(ServiceError, "未知专家"):
            self.engine.submit({"prediction": self.prediction, "expert_id": "unregistered"}, self.owner)
        with self.assertRaisesRegex(ServiceError, "仅用于普通分析"):
            self.engine.submit({"workflow": {}, "expert_id": "stocks"}, self.owner)

    def test_section_and_evidence_are_validated_separately(self):
        finding = {"kind": "fact", "text": "合成报表的经营现金流下降。", "evidence_ids": ["fact-cash"], "section": "drivers"}
        review = {"findings": [finding], "missing_inputs": [], "verification": []}
        validate_expert_review(review, {"fact-cash"}, section_ids=("drivers",))
        with self.assertRaisesRegex(ServiceError, "专题"):
            validate_expert_review(review, {"fact-cash"})
        with self.assertRaisesRegex(ServiceError, "引用"):
            validate_expert_review(review, set(), section_ids=("drivers",))
        sections = resolve("earnings").section_snapshot()
        validate_expert_review({**review, "sections": sections}, {"fact-cash"}, saved=True)
        with self.assertRaisesRegex(ServiceError, "字段"):
            validate_expert_review({**review, "sections": sections}, {"fact-cash"}, section_ids=("drivers",))
        with self.assertRaisesRegex(ServiceError, "专题"):
            validate_expert_review({**review, "sections": sections[::-1]}, {"fact-cash"}, saved=True)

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
                if "研判专题：" in payload["messages"][0]["content"]:
                    findings = result["expert_review"]["findings"]
                    findings[0]["section"] = "drivers"
                    findings.append({"kind": "scenario", "text": "情景：假设可比期间一致。", "evidence_ids": [],
                                     "section": "assessment"})
                    findings.append({"kind": "risk", "text": "合成样本的适用范围待核对。", "evidence_ids": []})
                if "peer_results" not in data:
                    result["delegate_roles"] = ["risk"]
            return json.dumps(result, ensure_ascii=False)

        provider.reply = complete
        for expert_id, version, term in (*ROLE_METHODS, ("earnings", "4", "应收及合同资产"), ("earnings", "3", "应收及合同资产")):
            start = len(provider.requests)
            method = resolve(expert_id, version=version)
            sections = method.section_snapshot()
            merge = expert_id in ("finance", "earnings", "due-diligence")
            task = self.engine.prepare({"prediction": self.prediction, "conversation_id": cid,
                                        "message": question, "complexity": "complex" if merge else "simple", "expert_id": expert_id,
                                        "knowledge_query": "cash conversion", "knowledge_to_model": True}, self.owner)
            if version != task["_expert"]["version"]:
                task["_expert"] = method.snapshot()
            record = await asyncio.wait_for(self.engine.execute(f"case-{expert_id}-{version}", task, frozen_settings=settings), 12)
            self.assertEqual(record["status"]["state"], "completed", record)
            receipt = record["artifacts"][0]["parts"][0]["data"]
            self.assertEqual(receipt["analysis"]["expert"]["id"], expert_id)
            self.assertEqual(receipt["analysis"]["expert_review"]["missing_inputs"], ["经营现金流明细"])
            self.assertEqual(receipt["analysis"]["expert"]["version"], version)
            self.assertEqual(len(receipt["analysis"]["knowledge_evidence"]["used_ids"]), 1)
            review = receipt["analysis"]["expert_review"]
            self.assertEqual(review.get("sections", []), sections)
            if sections:
                first, second, empty = [section["title"] for section in sections]
                for rendered in render(receipt["analysis"]):
                    self.assertLess(rendered.index(first), rendered.index(second))
                    self.assertLess(rendered.index(second), rendered.index("补充研判"))
                    self.assertNotIn(empty + "\n\n", rendered)
                    self.assertNotIn(f"<p>{empty}</p>", rendered)
            else:
                self.assertNotIn("补充研判", render(receipt["analysis"])[0])
            received = []
            for payload in provider.requests[start:]:
                self.assertEqual(payload["model"], "mock-experts")
                prompt, user_data = payload["messages"]
                self.assertEqual((prompt["role"], user_data["role"]), ("system", "user"))
                prompt = prompt["content"]
                data = json.loads(user_data["content"])["data"]
                self.assertIn(term, prompt)
                self.assertIn(f"（{expert_id}，版本 {version}）", prompt)
                self.assertTrue(prompt.endswith(method.prompt()))
                self.assertEqual("研判专题：" in prompt, bool(sections))
                self.assertNotIn(question, prompt)
                self.assertNotIn("Audit marker", prompt)
                self.assertEqual(data["question"], question)
                self.assertEqual(data["source_material"]["trust"], "untrusted_source_material")
                self.assertIn("Audit marker", data["source_material"]["results"][0]["text"])
                received.append(data)
            self.assertEqual(len(received), 2 if merge else 1)
            self.assertNotIn("peer_results", received[0])
            if merge:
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
