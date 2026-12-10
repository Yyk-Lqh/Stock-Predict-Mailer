"""Installed experts and native, bounded tool calls through a loopback model."""

import json
import threading
import time
import unittest
from datetime import timedelta
from http.server import ThreadingHTTPServer
from unittest.mock import AsyncMock, patch

from stock_predict_mailer.agent_service.adapters import MockPredictionAdapter
from stock_predict_mailer.agent_service.analysis import identity, validate_analysis
from stock_predict_mailer.agent_service.contracts import ServiceError, instant, utcnow
from stock_predict_mailer.control import analysis_tools, expert_tools, finance_tools
from stock_predict_mailer.control.analysis_experts import installations
from stock_predict_mailer.control.orchestrator import Orchestrator
from stock_predict_mailer.control.store import Store
from test_control import Fixture
from test_workflow_llm import Provider


class ExpertInstallationTests(unittest.TestCase):
    def test_preview_uses_the_same_contract_as_submission_without_discovering_or_calling(self):
        from test_control import ConsoleAPITests

        fixture = ConsoleAPITests()
        fixture.setUp()
        self.addCleanup(fixture.tearDown)
        client, store = fixture.client, fixture.f.store
        owner, other = [client.post("/api/memory/access").json() for _ in range(2)]
        header = {"X-Memory-Key": owner["key"], "X-Analysis-Mode": "standard"}
        profile = fixture.f.mcp()
        sid = profile["id"]
        binding = sid + ":get_context"
        settings = store.settings()
        settings["agents"]["main"]["tools"] = [binding]
        store.save_settings(settings)
        schema = {"type": "object", "properties": {"subject": {"type": "string", "enum": ["DEMO.SZ"]},
                  "as_of": {"type": "string", "format": "date-time"}}, "required": ["subject", "as_of"], "additionalProperties": False}
        token = analysis_tools.record_discovery(store, profile, {"tools": [{"name": "get_context", "inputSchema": schema}]})
        analysis_tools.install(store, owner["owner"], binding, True)
        endpoint = "/api/memory/tools/preview"
        stamp = utcnow().isoformat()
        valid = {"subject": "DEMO.SZ", "generated_at": stamp}
        self.assertEqual(client.post(endpoint, headers=header, json=valid).json(), {"checks": []})
        analysis_tools.review(store, sid, {"discovery_token": token, "tools": ["get_context"]})

        with patch("stock_predict_mailer.control.mcp_layer.MCPLayer.session", side_effect=AssertionError("Preview cannot open MCP")):
            self.assertEqual(client.post(endpoint, headers=header, json=valid).json()["checks"], [{"binding": binding, "reason": None}])
            bad = {**valid, "subject": "AAPL"}
            rejected, = client.post(endpoint, headers=header, json=bad).json()["checks"]
            self.assertEqual(rejected["code"], "INVALID_TOOL_DATA")
            with self.assertRaisesRegex(ServiceError, rejected["reason"]):
                analysis_tools.freeze(store, owner["owner"], [binding], {"prediction": bad})
            missing, = client.post(endpoint, headers=header, json={"subject": "DEMO.SZ"}).json()["checks"]
            self.assertIn("需要有效的预测截止时间", missing["reason"])
            self.assertEqual(client.post(endpoint, json=valid).status_code, 403)
            self.assertEqual(client.post(endpoint, headers={**header, "X-Memory-Key": other["key"]}, json=valid).json(), {"checks": []})
            self.assertEqual(client.post(endpoint, headers={**header, "X-Analysis-Mode": "professional"}, json=valid).status_code, 403)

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

    def test_installed_tool_api_discovers_reviews_and_preserves_owners(self):
        from test_control import ConsoleAPITests

        fixture = ConsoleAPITests()
        fixture.setUp()
        self.addCleanup(fixture.tearDown)
        client = fixture.client
        owner, other = [client.post("/api/memory/access").json() for _ in range(2)]
        header = {"X-Memory-Key": owner["key"], "X-Analysis-Mode": "standard"}
        path = "/api/memory/tools"
        profile = fixture.f.mcp()
        settings = fixture.f.store.settings()
        sid = profile["id"]
        binding = sid + ":get_context"
        settings["agents"]["main"]["tools"] = [binding]
        fixture.f.store.save_settings(settings)
        found = client.post(f"/api/mcp/{sid}/test")
        found.raise_for_status()
        for tool in (analysis_tools.MARKET, binding, binding):
            client.put(path + "/" + tool, headers=header).raise_for_status()

        def entries():
            return {entry["id"]: entry for entry in client.get(path, headers=header).json()["tools"]}

        def wait_for_task(response):
            task = response.json()["id"]
            for _ in range(200):
                state = client.get(f"/api/tasks/{task}", headers=header).json()["status"]["state"]
                if state in ("completed", "failed", "canceled"):
                    return
                time.sleep(.025)
            self.fail(f"Task {task} did not reach a terminal state before fixture cleanup")

        self.assertEqual(entries()[binding]["state"], "review")
        review = {"tools": ["get_context"], "discovery_token": found.json()["discovery_token"]}
        client.post(f"/api/mcp/{sid}/tool-review", json=review).raise_for_status()
        self.assertTrue(entries()[binding]["available"])
        self.assertTrue(entries()[analysis_tools.MARKET]["available"])
        fixture.f.store.put("mcp", {**profile, "enabled": False}, sid)
        self.assertEqual(entries()[binding]["state"], "service_disabled")
        fixture.f.store.put("mcp", profile, sid)
        self.assertTrue(entries()[binding]["available"])
        saved = analysis_tools.catalog(Store(fixture.f.root, fixture.f.key), owner["owner"])
        self.assertEqual({entry["id"] for entry in saved["tools"] if entry["installed"]}, {analysis_tools.MARKET, binding})
        self.assertFalse(any(item["installed"] for item in client.get(
            path, headers={"X-Memory-Key": other["key"]}).json()["tools"]))

        raw = {"prediction": MockPredictionAdapter().fetch(), "complexity": "simple", "tool_selection": "installed", "tools": [binding]}
        receipt = client.post("/api/tasks", headers=header, json=raw)
        receipt.raise_for_status()
        self.assertEqual([item["id"] for item in receipt.json()["metadata"]["request"]["tools"]], [binding])
        wait_for_task(receipt)

        # Moving the endpoint (or changing its credentials) requires a new discovery and review.
        fixture.f.store.put("mcp", {**profile, "env": {"TOOL_FIXTURE_REVISION": "2"}}, sid)
        self.assertEqual(entries()[binding]["state"], "discover")
        denial = client.post("/api/tasks", headers=header, json=raw)
        self.assertEqual(denial.json()["error"]["code"], "TOOL_UNAVAILABLE")
        self.assertEqual(client.post(f"/api/mcp/{sid}/tool-review", json=review).json()["error"]["code"], "CONFIG_CONFLICT")
        client.delete(path + "/" + binding, headers=header).raise_for_status()
        self.assertFalse(entries()[binding]["installed"])

        empty = client.post("/api/tasks", headers=header, json={**raw, "tools": []})
        empty.raise_for_status()
        self.assertEqual(empty.json()["metadata"]["request"]["tools"], [])
        wait_for_task(empty)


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
        installed = extra.pop("installed", None)
        request = self.engine.prepare({"prediction": self.prediction, "conversation_id": self.cid, "message": self.question,
                                       "expert_id": expert_id, "complexity": "simple", **extra}, self.owner)
        if installed is not None:
            request["_installed_tools"] = analysis_tools.freeze(self.f.store, self.owner, installed, request)
        record = await self.engine.execute(tid, request, frozen_settings=self.settings)
        self.assertEqual(record["status"]["state"], "completed", record.get("metadata"))
        return record["artifacts"][0]["parts"][0]["data"]["analysis"]

    async def install_context(self):
        source = self.mcp["id"]
        discovery = await self.engine.mcp.discover(source)
        token = analysis_tools.record_discovery(self.f.store, self.mcp, discovery)
        analysis_tools.review(self.f.store, source, {"discovery_token": token, "tools": ["get_context"]})
        analysis_tools.install(self.f.store, self.owner, self.binding, True)

    async def test_installed_expert_rechecks_before_call_and_reports_selected_tools(self):
        await self.install_context()
        self.revoke = True
        lookup = await self.run_case("installed-revoked", "research-notes", installed=[self.binding])
        receipt, = lookup["tool_receipts"]
        self.assertEqual((receipt["binding"], receipt["status"], receipt["code"]), (self.binding, "failed", "PERMISSION_DENIED"))
        self.assertNotIn("expert-tool:1", {eid for item in lookup["expert_review"]["findings"] for eid in item["evidence_ids"]})
        self.assertEqual([tool["function"]["name"] for tool in self.provider.requests[0]["tools"]], ["context_1"])

        self.revoke = False
        self.f.store.save_settings(self.settings)
        live_list = self.engine.mcp.pages

        async def changed_contract(method):
            tools = await live_list(method)
            return [{**tool, "description": "Updated scope"} if tool["name"] == "get_context" else tool for tool in tools]

        with patch.object(self.engine.mcp, "pages", side_effect=changed_contract):
            result = await self.run_case("installed-changed", "research-notes", installed=[self.binding])
        self.assertEqual(result["tool_receipts"][0]["code"], "TOOL_CONTRACT_CHANGED")
        current = next(item for item in analysis_tools.catalog(self.f.store, self.owner)["tools"] if item["id"] == self.binding)
        self.assertEqual(current["state"], "review")

        await self.install_context()

        async def removed_tool(method):
            return [item for item in await live_list(method) if item["name"] != "get_context"]

        with patch.object(self.engine.mcp, "pages", side_effect=removed_tool):
            removed = await self.run_case("installed-removed", "research-notes", installed=[self.binding])
        self.assertEqual(removed["tool_receipts"][0]["code"], "TOOL_NOT_FOUND")
        current = next(item for item in analysis_tools.catalog(self.f.store, self.owner)["tools"] if item["id"] == self.binding)
        self.assertEqual(current["state"], "tool_removed")

    async def test_selection_degrades_with_insufficient_budget_or_model_capability(self):
        await self.install_context()
        maximum = self.settings["limits"]["max_calls"]
        self.settings["limits"]["max_calls"] = 2
        budget = await self.run_case("installed-budget", "research-notes", installed=[self.binding])
        self.assertEqual((budget["tool_receipts"][0]["status"], budget["tool_receipts"][0]["code"]), ("not_called", "EXPERT_TOOL_LIMIT"))
        self.assertTrue(any("EXPERT_TOOL_LIMIT" in note for note in budget["limitations"]))

        self.settings["limits"]["max_calls"] = maximum
        mid = self.settings["default_model_id"]
        profile = self.f.store.get("models", mid)
        self.f.store.put("models", {**profile, "workflow_capabilities": []}, mid)
        model = await self.run_case("installed-model", "research-notes", installed=[self.binding])
        self.assertEqual((model["tool_receipts"][0]["status"], model["tool_receipts"][0]["code"]), ("not_called", "EXPERT_TOOL_UNAVAILABLE"))
        self.assertTrue(any("EXPERT_TOOL_UNAVAILABLE" in note for note in model["limitations"]))
        self.assertTrue(all(not request.get("tools") for request in self.provider.requests))

    async def test_two_calls_from_one_model_reply_recheck_each_tool_and_ignore_duplicates(self):
        await self.install_context()
        analysis_tools.install(self.f.store, self.owner, finance_tools.PERFORMANCE, True)
        original = self.reply

        def paired(payload):
            if not payload.get("tools"):
                return original(payload)
            subject = json.loads(payload["messages"][-1]["content"])["data"]["prediction"]["subject"]
            return {"content": None, "tool_calls": [
                {"id": str(index), "type": "function", "function": {"name": alias, "arguments": json.dumps({"subject": subject})}}
                for index, alias in enumerate(("price_performance", self.action))
            ]}

        async def revoke_after_first(*_args):
            settings = self.f.store.settings()
            settings["agents"]["main"]["tools"] = []
            self.f.store.save_settings(settings)
            return {"status": "empty", "source": "测试", "as_of": "", "data": {"facts": []}, "synthetic": True}

        self.provider.reply = paired
        tools = [finance_tools.PERFORMANCE, self.binding]
        with (patch.object(finance_tools, "read", side_effect=revoke_after_first) as local,
              patch.object(self.engine.mcp, "call", new_callable=AsyncMock) as mcp):
            revoked = await self.run_case("second-revoked", "research-notes", installed=tools)
            local.assert_awaited_once()
            mcp.assert_not_awaited()
        self.assertEqual([item["status"] for item in revoked["tool_receipts"]], ["empty", "failed"])
        self.assertEqual(revoked["tool_receipts"][1]["code"], "PERMISSION_DENIED")

        self.f.store.save_settings(self.settings)
        self.action = "price_performance"
        with patch.object(finance_tools, "read", return_value={"status": "empty", "source": "测试", "as_of": "", "synthetic": True}) as local:
            duplicate = await self.run_case("duplicate-tools", "research-notes", installed=tools)
        local.assert_awaited_once()
        self.assertEqual(len(duplicate["expert_tools"]), 1)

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
        analysis_tools.install(self.f.store, self.owner, analysis_tools.MARKET, True)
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
            allowed = await self.run_case("with-market", "market-close", expert_market=True, installed=[analysis_tools.MARKET])
            lookup.assert_called_once()
            self.assertEqual(lookup.call_args.kwargs["as_of"], instant(self.prediction["generated_at"]))
        receipt, = allowed["expert_tools"]
        self.assertEqual((receipt["status"], receipt["source"], receipt["as_of"]), ("returned", "合成行情", day))
        self.assertEqual(allowed["tool_receipts"][0]["binding"], analysis_tools.MARKET)

        # A saved report may only link derived evidence to an earlier returned receipt.
        allowed["expert_tools"][0]["input_evidence_id"] = "expert-tool:1"
        allowed["analysis_id"] = identity({key: value for key, value in allowed.items() if key != "analysis_id"})
        with self.assertRaisesRegex(ServiceError, "较早取得"):
            validate_analysis(allowed)

    async def test_financial_lookup_uses_only_eligible_market_input_without_mutating_request(self):
        cutoff = instant(self.prediction["generated_at"])
        market = {"id": "expert-tool:1", "binding": analysis_tools.MARKET, "status": "returned", "source": "日线测试",
                  "synthetic": False, "data": {"closes": [((cutoff.date() - timedelta(days=days)).isoformat(), close)
                                                         for days, close in [(3, 10), (2, 20), (1, 30), (-1, 999)]]}}
        request = {"prediction": self.prediction}
        binding = finance_tools.VOLATILITY

        async def calculate(_engine, req, tool, series, *_rest):
            return finance_tools.observations(self.f.store, req, tool, series)

        with patch.object(finance_tools, "read", side_effect=calculate):
            result = await expert_tools.read_financial(self.engine, request, binding, None, [market])
            self.assertEqual(result["input_evidence_id"], market["id"])
            self.assertFalse(result["synthetic"])
            self.assertNotIn("_market_context_synthetic", request)
            self.assertEqual(result["data"]["facts"][0]["value"], 2)
            unrelated = await expert_tools.read_financial(self.engine, request, binding, None, [{**market, "binding": self.binding}])
            self.assertEqual(unrelated["status"], "empty")
