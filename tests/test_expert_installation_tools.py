"""Installed experts and native, bounded tool calls through a loopback model."""

import json
import threading
import unittest
from http.server import ThreadingHTTPServer
from unittest.mock import AsyncMock, patch

from stock_predict_mailer.agent_service.adapters import MockPredictionAdapter
from stock_predict_mailer.agent_service.contracts import utcnow
from stock_predict_mailer.control.analysis_experts import installations
from stock_predict_mailer.control.orchestrator import Orchestrator
from stock_predict_mailer.control.store import Store
from test_control import Fixture
from test_workflow_llm import Provider


class ExpertInstallationTests(unittest.TestCase):
    def test_api_installation_scope_idempotency_and_restart(self):
        from test_control import ConsoleAPITests

        fixture = ConsoleAPITests()
        fixture.setUp()
        self.addCleanup(fixture.tearDown)
        client = fixture.client
        a, b = [client.post("/api/memory/access").json() for _ in range(2)]
        first, second = [{"X-Memory-Key": item["key"]} for item in (a, b)]
        path = "/api/memory/experts"
        self.assertEqual(client.get(path).status_code, 403)
        self.assertEqual(client.get(path, headers=first).json()["installed"], [])
        for expert in ("research-notes", "research-notes", "due-diligence"):
            client.put(path + "/" + expert, headers=first).raise_for_status()
        self.assertEqual(client.get(path, headers=first).json()["installed"], ["research-notes", "due-diligence"])
        self.assertEqual(client.get(path, headers=second).json()["installed"], [])
        restored = Store(fixture.f.root, fixture.f.key)
        self.assertEqual(installations(restored, a["owner"]), ["research-notes", "due-diligence"])
        client.delete(path + "/research-notes", headers=first).raise_for_status()
        denied = client.post("/api/tasks", headers=first,
                             json={"prediction": MockPredictionAdapter().fetch(), "expert_id": "research-notes"})
        self.assertEqual(denied.json()["error"]["code"], "EXPERT_NOT_INSTALLED")
        self.assertEqual(client.get(path, headers=first).json()["installed"], ["due-diligence"])


class ExpertNativeToolTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.f = Fixture()
        self.addCleanup(self.f.close)
        self.engine = Orchestrator(self.f.store)
        self.owner = self.engine.memory.create_owner()["owner"]
        self.cid = self.engine.memory.new(self.owner)["id"]
        self.provider = ThreadingHTTPServer(("127.0.0.1", 0), Provider)
        self.provider.requests, self.provider.actions = [], []
        self.provider.reply = self.reply
        threading.Thread(target=self.provider.serve_forever, daemon=True).start()
        self.addCleanup(self.provider.server_close)
        self.addCleanup(self.provider.shutdown)
        model = self.f.store.put("models", {
            "name": "专家 Native Mock", "provider": "openai_compatible", "model": "expert-native",
            "base_url": f"http://127.0.0.1:{self.provider.server_port}/v1", "api_key": "fixture",
            "workflow_capabilities": ["tool_calls"], "input_usd_per_million": 0, "output_usd_per_million": 0,
        })
        self.mcp = self.f.mcp()
        self.binding = self.mcp["id"] + ":get_context"
        self.settings = self.f.store.settings()
        self.settings["default_model_id"] = model["id"]
        self.settings["agents"]["main"]["tools"] = [self.binding]
        self.f.store.save_settings(self.settings)
        self.prediction = MockPredictionAdapter().fetch()
        self.question = "某公司利润上涨，但经营现金流下降，怎么看？"
        self.action = "context_1"
        self.invalid = False
        self.revoke = False

    def reply(self, payload):
        data = json.loads(payload["messages"][-1]["content"])["data"]
        if payload.get("tools") and self.action and not data.get("tool_evidence"):
            if self.revoke:
                settings = self.f.store.settings()
                settings["agents"]["main"]["tools"] = []
                self.f.store.save_settings(settings)
            return {"content": None, "tool_calls": [{"id": "fixture-call", "type": "function", "function": {
                "name": self.action, "arguments": json.dumps({"subject": "000001.SZ" if self.invalid else data["prediction"]["subject"]}),
            }}]}
        refs = data["allowed_evidence_ids"]
        return json.dumps({
            "conclusion_codes": ["INSUFFICIENT"], "evidence_ids": refs, "uncertainty_codes": ["MODEL_UNVERIFIED"],
            "delegate_roles": [], "expert_review": {
                "findings": [{"kind": "inference", "text": "按实际返回资料评估，仍需核对报表口径。", "evidence_ids": refs[-1:]}],
                "missing_inputs": ["经营现金流明细"], "verification": ["核对同会计期的现金转化"],
            },
        })

    async def run_case(self, tid, expert_id="earnings", **extra):
        request = self.engine.prepare({"prediction": self.prediction, "conversation_id": self.cid, "message": self.question,
                                       "expert_id": expert_id, "complexity": "simple", **extra}, self.owner)
        record = await self.engine.execute(tid, request, frozen_settings=self.settings)
        self.assertEqual(record["status"]["state"], "completed", record.get("metadata"))
        return record["artifacts"][0]["parts"][0]["data"]["analysis"]

    async def test_real_stdio_lookup_then_direct_answer(self):
        result = await self.run_case("mcp-lookup", "research-notes")
        self.lookup_result = result
        receipt, = result["expert_tools"]
        self.assertEqual(receipt["status"], "returned")
        self.assertEqual(receipt["source"], "mock")
        self.assertTrue(receipt["synthetic"] and receipt["as_of"])
        self.assertEqual(result["expert_review"]["findings"][0]["evidence_ids"], [receipt["id"]])
        event, = [event for event in self.f.store.events("mcp-lookup") if event["kind"] == "expert_tool"]
        for field in ("id", "tool", "status", "source", "as_of", "synthetic"):
            self.assertEqual(event[field], receipt[field])
        self.assertNotIn("data", event)
        self.assertEqual(len(self.provider.requests), 2)
        initial, followup = self.provider.requests
        self.assertEqual(initial["model"], followup["model"])
        system_text = initial["messages"][0]["content"]
        self.assertIn("原文位置", system_text)
        self.assertIn("相互转引算同一来源", system_text)
        self.assertIn("A lookup uses the function-call protocol in place of the final JSON for that turn.", system_text)
        self.assertNotIn("No tools or email may be requested through model output.", system_text)
        self.assertIn("No tools or email may be requested through model output.", followup["messages"][0]["content"])
        self.assertNotIn(self.question, system_text)
        self.assertEqual(json.loads(initial["messages"][1]["content"])["data"]["question"], self.question)
        self.assertEqual(json.loads(followup["messages"][1]["content"])["data"]["tool_evidence"], [receipt])
        self.action = None
        with patch.object(self.engine.mcp, "call", new_callable=AsyncMock) as mcp:
            result = await self.run_case("direct", "due-diligence", context={
                "schema_version": "1", "context_id": "existing", "subject": self.prediction["subject"],
                "facts": receipt["data"]["facts"],
            })
            mcp.assert_not_awaited()
        self.assertNotIn("expert_tools", result)
        self.assertEqual(len(self.provider.requests), 3)
        self.assertIn("红旗证据矩阵", self.provider.requests[-1]["messages"][0]["content"])

    async def test_denied_invalid_empty_timeout_and_revoked(self):
        for name, alias, invalid, revoked, expected in (
            ("unknown", "other_tool", False, False, "PERMISSION_DENIED"),
            ("invalid", "context_1", True, False, "INVALID_TOOL_DATA"),
            ("revoked", "context_1", False, True, "PERMISSION_DENIED"),
            ("empty", "context_1", False, False, None),
            ("timeout", "context_1", False, False, "TOOL_TIMEOUT"),
        ):
            with self.subTest(case=name):
                self.f.store.save_settings(self.settings)
                self.action, self.invalid, self.revoke = alias, invalid, revoked
                with patch.object(self.engine.mcp, "call", new_callable=AsyncMock) as mcp:
                    mcp.return_value = {"schema_version": "1", "context_id": "mock-empty",
                                        "subject": self.prediction["subject"], "facts": []}
                    if name == "timeout":
                        mcp.side_effect = TimeoutError()
                    result = await self.run_case(name)
                receipt, = result["expert_tools"]
                self.assertEqual(receipt.get("code"), expected)
                self.assertEqual(receipt["status"], "empty" if name == "empty" else "failed")
                self.assertEqual(mcp.await_count, int(name in ("empty", "timeout")))

    async def test_stock_requires_explicit_permission_and_matching_ticker(self):
        self.prediction["subject"] = "600519.SH"
        self.action = "daily_bars"
        day = utcnow().date().isoformat()
        with patch("stock_predict_mailer.control.workflow_stock.daily_bars", return_value={
            "status": "ok", "symbol": "600519.SH", "source": "合成行情",
            "as_of": day, "closes": [(day, 120)], "synthetic": True,
        }) as lookup:
            denied = await self.run_case("without-market", "technical")
            self.assertEqual(denied["expert_tools"][0]["code"], "PERMISSION_DENIED")
            lookup.assert_not_called()
            allowed = await self.run_case("with-market", "market-close", expert_market=True)
            lookup.assert_called_once()
        receipt, = allowed["expert_tools"]
        self.assertEqual((receipt["status"], receipt["source"], receipt["as_of"]), ("returned", "合成行情", day))
