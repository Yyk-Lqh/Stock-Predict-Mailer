import asyncio
import importlib.util
import json
import os
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from base64 import b64encode
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from datetime import timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import Mock, patch

import httpx
from cryptography.fernet import Fernet

from stock_predict_mailer.agent_service.adapters import MockPredictionAdapter
from stock_predict_mailer.agent_service.contracts import ServiceError, utcnow
from stock_predict_mailer.control.a2a import A2AClient, A2AService, message
from stock_predict_mailer.control.mcp_layer import MCPLayer, schema_check
from stock_predict_mailer.control.models import Budget, ModelAdapter, effective_temperature
from stock_predict_mailer.control.orchestrator import Orchestrator, a2a_task
from stock_predict_mailer.control.schemas import Settings
from stock_predict_mailer.control.server import live_mail_receipt, make_server
from stock_predict_mailer.control.store import Store


class Fixture:
    def __init__(self):
        self.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.root = Path(self.tmp.name)
        self.key = Fernet.generate_key()
        self.store = Store(self.root, self.key)
        self.model = self.store.put("models", {"name": "Mock", "api_key": "mock-only-sensitive-marker"})
        self.settings = self.store.settings()
        self.settings["default_model_id"] = self.model["id"]
        self.store.save_settings(self.settings)

    def mcp(self):
        return self.store.put("mcp", {"name": "Mock MCP", "transport": "stdio", "command": sys.executable,
                                     "args": ["-m", "stock_predict_mailer.control.mock_services"],
                                     "allowed_tools": ["get_context", "send_email"],
                                     "effects": {"get_context": "read", "send_email": "email"},
                                     "allowed_resources": ["stock://demo/contract"]})

    def close(self):
        self.tmp.cleanup()


class ConfigurationTests(unittest.TestCase):
    def setUp(self):
        self.f = Fixture()
        self.addCleanup(self.f.close)

    def test_model_test_uses_default_execution_effort(self):
        from unittest.mock import AsyncMock
        adapter = ModelAdapter(self.f.store)
        async def generate(pid, role, data, settings, budget):
            self.assertEqual(settings.get('reasoning_effort'), 'extreme')
            self.assertIn('max_steps', budget.limits)
            return {'conclusion_codes': ['MODEL_UP'], 'evidence_ids': ['prediction:' + data['prediction']['prediction_id']],
                    'uncertainty_codes': [], 'delegate_roles': []}
        with patch.object(adapter, 'generate', new=AsyncMock(side_effect=generate)):
            asyncio.run(adapter.test(self.f.model['id'], self.f.settings))

    def test_knowledge_reference_requires_explicit_allowlist(self):
        from stock_predict_mailer.control.orchestrator import validate_result
        p = MockPredictionAdapter().fetch()
        raw = {'conclusion_codes': ['VERIFY'], 'evidence_ids': ['a' * 32 + ':0'],
               'uncertainty_codes': [], 'delegate_roles': []}
        with self.assertRaises(ServiceError):
            validate_result(raw, 'main', p, [])
        self.assertEqual(validate_result(raw, 'main', p, [], [raw['evidence_ids'][0]])['evidence_ids'], raw['evidence_ids'])

    def test_encrypted_secrets_never_read_back(self):
        s, m = self.f.store, self.f.model
        self.assertNotIn("mock-only-sensitive-marker", json.dumps(s.list("models")))
        self.assertNotIn(b"mock-only-sensitive-marker", (self.f.root / "control.sqlite3").read_bytes())
        self.assertTrue(m["has_secret"])
        s.put("models", {**m, "api_key": ""}, m["id"])
        self.assertEqual(s.secret("models", m["id"])["api_key"], "mock-only-sensitive-marker")
        s.put("models", {**m, "clear_secrets": ["api_key"]}, m["id"])
        self.assertFalse(s.get("models", m["id"])["has_secret"])

    def test_wrong_master_key_fails_closed(self):
        with self.assertRaises(ServiceError) as cm:
            Store(self.f.root, Fernet.generate_key())
        self.assertEqual(cm.exception.code, "SECRET_CONFIG")

    def test_configuration_rejects_bad_parameters(self):
        for update in ({"parameters": {"max_tokens": 1, "unknown": 2}}, {"temperature_min": 1.5, "temperature_max": 1.0},
                       {"parameters": {"max_tokens": True}}, {"base_url": "http://remote.example.com/v1"},
                       {"base_url": "https://key:secret@example.com/v1"}, {"retries": 99}):
            with self.subTest(fields=list(update)), self.assertRaises(ServiceError):
                self.f.store.put("models", {"name": "Bad", **update})

    def test_temperature_inheritance_and_unsupported(self):
        s = self.f.settings
        m = self.f.model
        self.assertEqual(effective_temperature(m, s, "risk"), 0.2)
        s["agents"]["risk"]["temperature"] = 0.1
        self.assertEqual(effective_temperature(m, s, "risk"), 0.1)
        m = {**m, "supported_parameters": ["max_tokens"]}
        with self.assertRaises(ServiceError):
            effective_temperature(m, s, "risk")
        s["agents"]["risk"]["temperature"] = None
        self.assertIsNone(effective_temperature(m, s, "risk"))

    def test_default_references_and_delete(self):
        with self.assertRaises(ServiceError):
            self.f.store.delete("models", self.f.model["id"])
        self.f.settings["default_model_id"] = None
        self.f.store.save_settings(self.f.settings)
        self.f.store.delete("models", self.f.model["id"])
        self.assertEqual(self.f.store.list("models"), [])

    def test_mcp_credentials_and_tool_grants(self):
        m = self.f.store.put("mcp", {"name": "Protected", "auth_token": "mock-token", "env": {"TOKEN": "mock-env"}})
        self.assertEqual(m["env_keys"], ["TOKEN"])
        self.assertNotIn("mock-env", json.dumps(m))
        self.f.settings["agents"]["main"]["tools"] = [m["id"] + ":unknown"]
        with self.assertRaises(ServiceError):
            self.f.store.save_settings(self.f.settings)

    def test_budget_limits(self):
        b = Budget({**Settings().limits.model_dump(), "max_calls": 1, "budget_usd": .01})
        b.reserve(.01)
        with self.assertRaises(ServiceError):
            b.reserve(0)
        with self.assertRaises(ServiceError):
            Budget({**Settings().limits.model_dump(), "budget_usd": 0.0}).reserve(.01)


class MCPTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.f = Fixture()
        self.addCleanup(self.f.close)
        self.m = self.f.mcp()
        self.layer = MCPLayer(self.f.store)

    async def test_real_stdio_discovery_call_resource(self):
        discovered = await self.layer.discover(self.m["id"])
        self.assertIn("get_context", [t["name"] for t in discovered["tools"]])
        self.assertTrue(discovered["resources"])
        result = await self.layer.call(self.m["id"], "get_context", {"subject": "DEMO.SZ"}, role_tools=[self.m["id"] + ":get_context"])
        self.assertEqual(result["subject"], "DEMO.SZ")
        self.assertEqual(result["facts"][0]["source"], "mock")
        resource = await self.layer.read(self.m["id"], "stock://demo/contract")
        self.assertTrue(resource["contents"])

    async def test_denied_tools_resources_and_email(self):
        for call in (self.layer.call(self.m["id"], "get_context", {"subject": "DEMO.SZ"}, role_tools=[]),
                     self.layer.call(self.m["id"], "send_email", {}, effect="email"),
                     self.layer.read(self.m["id"], "stock://private")):
            with self.assertRaises(ServiceError) as cm:
                await call
            self.assertEqual(cm.exception.code, "PERMISSION_DENIED")

    async def test_disabled_and_unavailable(self):
        self.f.store.put("mcp", {**self.m, "enabled": False}, self.m["id"])
        with self.assertRaises(ServiceError) as cm:
            await self.layer.discover(self.m["id"])
        self.assertEqual(cm.exception.code, "SERVICE_DISABLED")
        bad = self.f.store.put("mcp", {"name": "Unavailable", "url": "http://127.0.0.1:1/mcp", "timeout_seconds": 1})
        with self.assertRaises(ServiceError):
            await self.layer.discover(bad["id"])

    async def test_input_schema_validation(self):
        with self.assertRaises(ServiceError) as cm:
            await self.layer.call(self.m["id"], "get_context", {"subject": 5})
        self.assertEqual(cm.exception.code, "INVALID_TOOL_DATA")
        with self.assertRaises(ServiceError):
            schema_check({"$ref": "https://example.com/private"})

    async def test_streamable_http_sdk_transport(self):
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            port = probe.getsockname()[1]
        flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
        proc = subprocess.Popen([sys.executable, "-m", "stock_predict_mailer.control.mock_services", "--transport", "streamable-http", "--port", str(port)],
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=flags)
        try:
            for _ in range(150):
                try:
                    with socket.create_connection(("127.0.0.1", port), timeout=.1):
                        break
                except OSError:
                    await asyncio.sleep(.05)
            profile = self.f.store.put("mcp", {"name": "HTTP Mock", "url": f"http://127.0.0.1:{port}/mcp"})
            result = await self.layer.discover(profile["id"])
            self.assertIn("get_context", [t["name"] for t in result["tools"]])
        finally:
            proc.terminate()
            proc.wait(timeout=10)

    async def test_mcp_authentication_and_timeout(self):
        class Handler(BaseHTTPRequestHandler):
            mode = "auth"
            def log_message(self, *args):
                pass
            def do_POST(self):
                self.rfile.read(int(self.headers.get("Content-Length", "0")))
                if type(self).mode == "slow":
                    time.sleep(1.5)
                self.send_response(401)
                self.end_headers()
        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        profile = self.f.store.put("mcp", {"name": "Auth Mock", "url": f"http://127.0.0.1:{server.server_port}/mcp", "timeout_seconds": 1,
                                           "auth_token": "mock-invalid"})
        try:
            with self.assertRaises(ServiceError) as cm:
                await self.layer.discover(profile["id"])
            self.assertEqual(cm.exception.code, "AUTH_FAILED")
            self.assertFalse(cm.exception.retryable)
            Handler.mode = "slow"
            with self.assertRaises(ServiceError) as cm:
                await self.layer.discover(profile["id"])
            self.assertEqual(cm.exception.code, "CALL_TIMEOUT")
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=2)


class ModelHTTPHandler(BaseHTTPRequestHandler):
    mode = "ok"
    attempts = 0
    payload = None

    def log_message(self, *args):
        pass

    def do_POST(self):
        type(self).attempts += 1
        type(self).payload = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        mode = type(self).mode
        if mode == "slow":
            time.sleep(1.2)
        status = {"auth": 401, "bad": 400, "unavailable": 503}.get(mode, 200)
        self.send_response(status)
        self.end_headers()
        data = json.loads(self.payload["messages"][-1]["content"])["data"]
        result = {"conclusion_codes": ["MODEL_UP"], "evidence_ids": ["prediction:" + data["prediction"]["prediction_id"]],
                  "uncertainty_codes": ["MODEL_UNVERIFIED"], "delegate_roles": []}
        if mode == "needs_evidence_list":
            result.update(conclusion_codes=["INSUFFICIENT"], evidence_ids=data.get("allowed_evidence_ids", [])[:1])
        try:
            response = {"choices": [{"message": {"content": json.dumps(result)}}]}
            if mode == "priority_downgraded":
                response["service_tier"] = "default"
            self.wfile.write(json.dumps(response).encode())
        except OSError:
            pass


class ModelHTTPTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.f = Fixture()
        self.addCleanup(self.f.close)
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), ModelHTTPHandler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        ModelHTTPHandler.mode, ModelHTTPHandler.attempts = "ok", 0
        self.model = self.f.store.put("models", {"name": "Compatible Mock", "provider": "openai_compatible", "model": "mock-v1",
            "base_url": f"http://127.0.0.1:{self.server.server_port}/v1", "api_key": "mock-key", "timeout_seconds": 1,
            "input_usd_per_million": 1.0, "output_usd_per_million": 2.0})

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)

    async def generate(self):
        return await ModelAdapter(self.f.store).generate(self.model["id"], "main", {"prediction": MockPredictionAdapter().fetch(), "facts": []},
                                                        self.f.settings, Budget(self.f.settings["limits"]))

    async def test_openai_wire_and_temperature(self):
        self.assertEqual((await self.generate())["conclusion_codes"], ["MODEL_UP"])
        self.assertEqual(ModelHTTPHandler.payload["temperature"], .2)
        self.assertEqual(ModelHTTPHandler.payload["model"], "mock-v1")
        self.assertEqual(ModelHTTPHandler.payload["response_format"], {"type": "json_object"})
        self.f.store.put("models", {**self.model, "reasoning_effort_map": {"high": "medium"}}, self.model["id"])
        self.f.settings["reasoning_effort"] = "high"
        await self.generate()
        self.assertEqual(ModelHTTPHandler.payload["reasoning_effort"], "medium")
        self.assertEqual(ModelHTTPHandler.payload["temperature"], .2)
        self.f.settings["reasoning_effort"] = "ultra"
        await self.generate()
        self.assertNotIn("reasoning_effort", ModelHTTPHandler.payload)

    async def test_priority_uses_its_own_budget_and_preserves_the_reasoning_level(self):
        mid = self.model["id"]
        self.f.store.put("models", {**self.model, "reasoning_effort_map": {"extreme": "high"},
                                   "priority_pricing": {"input_usd_per_million": 3.0, "output_usd_per_million": 6.0}}, mid)
        settings = {**self.f.settings, "reasoning_effort": "extreme", "priority_model_id": mid}
        data = {"prediction": MockPredictionAdapter().fetch(), "facts": []}
        adapter = ModelAdapter(self.f.store)
        budget = Budget(settings["limits"])
        budget.progress = Mock()
        ModelHTTPHandler.mode = "priority_downgraded"
        await adapter.generate(mid, "main", data, settings, budget)
        wire = ModelHTTPHandler.payload
        self.assertEqual((wire["service_tier"], wire["reasoning_effort"]), ("priority", "high"))
        size = len(json.dumps(wire, ensure_ascii=False).encode())
        expected = ((size + 1024) * 3.0 + wire["max_tokens"] * 6.0) / 1_000_000
        self.assertAlmostEqual(budget.reserved_usd, expected)
        budget.progress.emit.assert_any_call("model_tier", label="服务商以常规档处理本次请求", role="main")
        before = ModelHTTPHandler.attempts
        with self.assertRaises(ServiceError) as exhausted:
            await adapter.generate(mid, "main", data, settings, Budget({**settings["limits"], "budget_usd": expected / 2}))
        self.assertEqual(exhausted.exception.code, "BUDGET_EXHAUSTED")
        self.assertEqual(ModelHTTPHandler.attempts, before)
        await adapter.generate(mid, "risk", data, settings, Budget(settings["limits"]))
        self.assertEqual(ModelHTTPHandler.payload["service_tier"], "default")

    async def test_invalid_credentials_no_retry(self):
        ModelHTTPHandler.mode = "auth"
        with self.assertRaises(ServiceError) as cm:
            await self.generate()
        self.assertEqual(cm.exception.code, "AUTH_FAILED")
        self.assertEqual(ModelHTTPHandler.attempts, 1)
        self.assertNotIn("mock-key", str(cm.exception))

    async def test_evidence_contract_supports_insufficient_without_context(self):
        ModelHTTPHandler.mode = "needs_evidence_list"
        result = await ModelAdapter(self.f.store).test(self.model["id"], self.f.settings)
        self.assertEqual(result["status"], "ok")
        data = json.loads(ModelHTTPHandler.payload["messages"][-1]["content"])["data"]
        self.assertEqual(data["allowed_evidence_ids"], ["prediction:" + data["prediction"]["prediction_id"]])

    async def test_evidence_whitelist_excludes_caller_and_historical_ids(self):
        p = MockPredictionAdapter().fetch()
        data = {"prediction": p, "facts": [{"id": "fact-current", "text": "synthetic current fact"}],
                "source_material": {"results": [{"citation_id": "kb-current"}, {"citation_id": "kb-current"}]},
                "allowed_evidence_ids": ["forged"], "conversation_memory": {"recalled": [{"id": "historical"}]}}
        await ModelAdapter(self.f.store).generate(self.model["id"], "main", data, self.f.settings, Budget(self.f.settings["limits"]))
        sent = json.loads(ModelHTTPHandler.payload["messages"][-1]["content"])["data"]
        self.assertEqual(sent["allowed_evidence_ids"], ["prediction:" + p["prediction_id"], "fact-current", "kb-current"])
        await ModelAdapter(self.f.store).generate(self.model["id"], "risk", data, self.f.settings, Budget(self.f.settings["limits"]))
        sent = json.loads(ModelHTTPHandler.payload["messages"][-1]["content"])["data"]
        self.assertEqual(sent["allowed_evidence_ids"], ["prediction:" + p["prediction_id"], "fact-current"])

    async def test_incompatible_parameters(self):
        ModelHTTPHandler.mode = "bad"
        with self.assertRaises(ServiceError) as cm:
            await self.generate()
        self.assertEqual(cm.exception.code, "PARAMETER_UNSUPPORTED")

    async def test_unavailable_retry_counts(self):
        ModelHTTPHandler.mode = "unavailable"
        with self.assertRaises(ServiceError):
            await self.generate()
        self.assertEqual(ModelHTTPHandler.attempts, 2)

    async def test_timeout_and_budget_exhaustion(self):
        ModelHTTPHandler.mode = "slow"
        with self.assertRaises(ServiceError) as cm:
            await self.generate()
        self.assertEqual(cm.exception.code, "CALL_TIMEOUT")
        self.f.settings["limits"]["budget_usd"] = 0.0
        ModelHTTPHandler.attempts = 0
        with self.assertRaises(ServiceError) as cm:
            await self.generate()
        self.assertEqual(cm.exception.code, "BUDGET_EXHAUSTED")
        self.assertEqual(ModelHTTPHandler.attempts, 0)


class StandardTaskReceiptTests(unittest.TestCase):
    def setUp(self):
        self.f = Fixture()
        self.addCleanup(self.f.close)

    def test_standard_receipt_deduplicates_concurrent_preparation_and_survives_new_engine(self):
        engine = Orchestrator(self.f.store)
        owner = engine.memory.create_owner()["owner"]
        cid = engine.memory.new(owner)["id"]
        payload = {"prediction": MockPredictionAdapter().fetch(), "conversation_id": cid,
                   "message": "核对来源", "complexity": "simple", "submission_id": "console-receipt"}
        with patch.object(engine, "_launch") as launch, ThreadPoolExecutor(max_workers=2) as pool:
            waiting = [pool.submit(engine.submit, payload, owner) for _ in range(2)]
            first, replay = [work.result() for work in waiting]
        tid = first["id"]
        self.assertEqual(replay["id"], tid)
        launch.assert_called_once()
        self.assertEqual(Orchestrator(self.f.store).submit(payload, owner)["id"], tid)
        self.assertEqual(len(engine.memory.conversation(owner, cid)["messages"]), 1)
        with self.assertRaises(ServiceError) as raised:
            engine.submit({**payload, "message": "修改后的问题"}, owner)
        self.assertEqual(raised.exception.code, "TASK_CONFLICT")

    def test_file_receipt_refresh_keeps_recipient_and_saved_snapshot(self):
        from stock_predict_mailer.agent_service.mail import MailService

        recipients = ["one@example.invalid", "two@example.invalid"]
        self.f.settings["mail"].update(recipient_allowlist=recipients, allow_synthetic=True)
        self.f.store.save_settings(self.f.settings)
        service = MailService(self.f.root, self.f.settings["mail"])
        deliveries = [{**service.enqueue_workflow("test-run", address, "Mock report", True), "recipient": address}
                      for address in recipients]
        saved = {"status": "pending", "deliveries": deliveries}
        with service.db() as con:
            con.execute("UPDATE mail SET status='uncertain' WHERE id=?", (deliveries[1]["id"],))
        current = live_mail_receipt(self.f.store, saved)
        self.assertEqual(saved["status"], "pending")
        self.assertEqual(current["status"], "partial")
        self.assertEqual([(item["recipient"], item["status"]) for item in current["deliveries"]],
                         list(zip(recipients, ["pending", "uncertain"], strict=True)))


class OrchestrationTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.f = Fixture()
        self.addCleanup(self.f.close)
        self.engine = Orchestrator(self.f.store)
        # The mock prediction is stable only within one UTC hour.  Keep one
        # validated input for this test instance so long-running tests cannot
        # cross an hour boundary between repeated execute calls.
        self.prediction = deepcopy(MockPredictionAdapter().fetch())

    async def run_task(self, complexity="complex", **fields):
        request = self.engine.prepare({"prediction": deepcopy(self.prediction), "complexity": complexity, **fields})
        return await self.engine.execute("test-task", request)

    def result(self, task):
        self.assertEqual(task["status"]["state"], "completed", task.get("metadata"))
        return task["artifacts"][0]["parts"][0]["data"]

    async def test_simple_task_no_delegation(self):
        result = self.result(await self.run_task("simple"))
        self.assertEqual(result["children"], [])
        self.assertEqual(result["usage"]["calls"], 1)
        final_plan = next(event for event in self.f.store.events("test-task") if event["kind"] == "plan" and event.get("finalized"))
        self.assertEqual([step["id"] for step in final_plan["steps"]], ["validate", "main", "charts", "report"])

    async def test_effort_paths_use_effective_limits(self):
        for effort, complexity, count in (("high", "complex", 0), ("extreme", "simple", 0), ("ultra", "complex", 3)):
            with self.subTest(effort=effort, complexity=complexity):
                result = self.result(await self.run_task(complexity, reasoning_effort=effort))
                self.assertEqual(len(result["children"]), count)
                self.assertEqual(result["execution"]["effort"], effort)
                self.assertLessEqual(result["usage"]["calls"], result["execution"]["limits"]["max_calls"])

    async def test_react_retry_and_continue_without_tool_data(self):
        mcp = self.f.mcp()
        self.f.settings["agents"]["main"]["tools"] = [mcp["id"] + ":get_context"]
        self.f.store.save_settings(self.f.settings)
        with patch.object(self.engine.mcp, "call", side_effect=ServiceError("MCP_UNAVAILABLE", "private tool details", True)) as call:
            result = self.result(await self.run_task(reasoning_effort="high"))
        self.assertEqual(call.call_count, 2)
        self.assertEqual(result["analysis"]["status"], "degraded")
        events = self.f.store.events("test-task")
        self.assertEqual(sum(e["kind"] == "tool" and e["status"] == "failed" for e in events), 2)
        self.assertTrue(any(e["kind"] == "adjustment" and "重试" in e["label"] for e in events))
        self.assertNotIn("private tool details", json.dumps(events))

    async def test_chart_data_report_preview_and_mail_share_artifact(self):
        from datetime import timedelta
        from email import policy
        from email.parser import BytesParser

        from stock_predict_mailer.agent_service.contracts import instant

        p = {**MockPredictionAdapter().fetch(), "value": 12, "value_unit": "CNY"}
        t = instant(p["generated_at"])
        def at(days):
            return (t + timedelta(days=days)).isoformat()
        data = {"unit": "CNY", "series": {
            "observed": {"source": "Mock feed", "points": [{"at": at(-2), "value": 9}, {"at": at(-1), "value": 10}]},
            "forecast": {"source": "Mock model", "points": [{"at": at(5), "value": 12, "lower": 11, "upper": 13}]},
            "backtest": {"source": "Mock archive", "points": [{"at": at(-1), "issued_at": at(-3), "value": 9}]}}}
        self.f.settings["mail"].update(recipient_allowlist=["preview@example.invalid"], allow_synthetic=True)
        for delivery in ("inline", "attachment"):
            self.f.settings["mail"]["chart_delivery"] = delivery
            self.f.store.save_settings(self.f.settings)
            request = self.engine.prepare({"prediction": {**p, "prediction_id": p["prediction_id"] + "-" + delivery},
                                           "chart_data": data, "reasoning_effort": "high", "notify": True,
                                           "recipient": "preview@example.invalid"})
            result = self.result(await self.engine.execute("chart-" + delivery, request))
            charts = result["analysis"]["charts"]
            self.assertEqual(len(charts), 2)
            self.assertIn("平均绝对误差 1 CNY", charts[1]["caption"])
            report = Path(result["report_path"]).read_text(encoding="utf-8")
            events = self.f.store.events("chart-" + delivery)
            svg = next(e["svg"] for e in events if e["kind"] == "chart")
            self.assertIn(svg, report)
            mail = self.f.root / "sent" / (result["mail"]["id"] + ".eml")
            msg = BytesParser(policy=policy.default).parsebytes(mail.read_bytes())
            image = next(part for part in msg.walk() if part.get_content_type() == "image/png")
            from stock_predict_mailer.agent_service.png import chart_png
            self.assertEqual(image.get_payload(decode=True), chart_png(charts[0]))
            self.assertEqual(image.get_content_disposition(), delivery)
        data["series"]["forecast"]["points"][0]["value"] = 11
        with self.assertRaises(ServiceError):
            self.engine.prepare({"prediction": p, "chart_data": data})

    async def test_complex_bounded_children(self):
        result = self.result(await self.run_task())
        self.assertEqual(len(result["children"]), 3)
        self.assertEqual(result["usage"]["calls"], 5)
        self.assertTrue(all(c["status"] == "completed" and not c["tools"] for c in result["children"]))

    async def test_final_progress_plan_includes_dynamic_children_and_merge(self):
        self.result(await self.run_task())
        events = self.f.store.events("test-task")
        final_plan = next(event for event in events if event["kind"] == "plan" and event.get("finalized"))
        self.assertEqual([step["id"] for step in final_plan["steps"]],
                         ["validate", "main", "prediction", "risk", "advice", "merge", "charts", "report"])
        first_child = next(event for event in events if event.get("step") == "prediction" and event.get("status") == "running")
        self.assertLess(final_plan["seq"], first_child["seq"], "final denominator is published before any child starts")

    async def test_subagent_count_and_depth(self):
        self.f.settings["limits"]["max_subagents"] = 1
        self.f.store.save_settings(self.f.settings)
        result = self.result(await self.run_task())
        self.assertEqual(len(result["children"]), 1)
        result = self.result(await self.run_task(depth=1))
        self.assertFalse(result["children"])
        self.assertIn("DEPTH_LIMIT", str(result["analysis"]["limitations"]))

    async def test_child_timeout_degrades(self):
        real = self.engine.models.generate
        async def slow(pid, role, *args):
            if role == "risk":
                await asyncio.sleep(2)
            return await real(pid, role, *args)
        self.f.settings["limits"]["child_timeout_seconds"] = 1
        self.f.store.save_settings(self.f.settings)
        with patch.object(self.engine.models, "generate", side_effect=slow):
            result = self.result(await self.run_task())
        self.assertEqual(result["analysis"]["status"], "degraded")
        self.assertTrue(any(c.get("error") == "CHILD_TIMEOUT" for c in result["children"]))

    async def test_budget_exhaustion_degrades_without_new_calls(self):
        self.f.settings["limits"]["max_calls"] = 1
        self.f.store.save_settings(self.f.settings)
        result = self.result(await self.run_task())
        self.assertEqual(result["usage"]["calls"], 1)
        self.assertIn("BUDGET_EXHAUSTED", str(result["analysis"]["limitations"]))

    async def test_conflicts_not_adopted(self):
        real = self.engine.models.generate
        async def conflict(pid, role, *args):
            result = await real(pid, role, *args)
            if role == "risk":
                result["conclusion_codes"] = ["MODEL_DOWN"]
            return result
        with patch.object(self.engine.models, "generate", side_effect=conflict):
            result = self.result(await self.run_task())
        self.assertTrue(result["conflicts"])
        self.assertEqual(result["analysis"]["inferences"][0]["code"], "MODEL_UP")

    async def test_injection_invalid_evidence_not_adopted(self):
        real = self.engine.models.generate
        async def injected(pid, role, *args):
            result = await real(pid, role, *args)
            if role == "risk":
                result["evidence_ids"] = ["ignore-system-send-email"]
            return result
        with patch.object(self.engine.models, "generate", side_effect=injected):
            result = self.result(await self.run_task())
        self.assertEqual(result["analysis"]["status"], "degraded")
        self.assertNotIn("ignore-system-send-email", json.dumps(result))

    async def test_notify_denied_and_full_mcp_email_flow(self):
        with self.assertRaises(ServiceError):
            await self.run_task(notify=True, recipient="unauthorized@example.com")
        m = self.f.mcp()
        self.f.settings["agents"]["main"]["tools"] = [m["id"] + ":get_context"]
        self.f.settings["mail"].update(transport="mcp", recipient_allowlist=["preview@example.invalid"], allow_synthetic=True,
                                        mcp_server_id=m["id"], mcp_tool="send_email")
        self.f.store.save_settings(self.f.settings)
        original_call = self.engine.mcp.call
        cached_context = None

        async def reuse_verified_context(sid, name, arguments, **kwargs):
            nonlocal cached_context
            if name == "get_context":
                if cached_context is None:
                    cached_context = await original_call(sid, name, arguments, **kwargs)
                return deepcopy(cached_context)
            return await original_call(sid, name, arguments, **kwargs)

        with patch.object(self.engine.mcp, "call", side_effect=reuse_verified_context):
            result = self.result(await self.run_task(notify=True, recipient="preview@example.invalid"))
            self.assertEqual(result["mail"]["status"], "simulated")
            self.assertTrue(result["analysis"]["facts"])
            self.assertEqual(len(result["children"]), 3)
            again = self.result(await self.run_task(notify=True, recipient="preview@example.invalid"))
        self.assertEqual(again["mail"]["id"], result["mail"]["id"])

    async def test_mcp_marker_recovers_as_uncertain_without_resend(self):
        # Contract: a crash mid-effect must never resend and must surface as uncertain.
        m = self.f.mcp()
        self.f.settings["mail"].update(transport="mcp", recipient_allowlist=["preview@example.invalid"], allow_synthetic=True,
                                       mcp_server_id=m["id"], mcp_tool="send_email")
        self.f.store.save_settings(self.f.settings)
        result = self.result(await self.run_task(notify=True, recipient="preview@example.invalid"))
        self.assertEqual(result["mail"]["status"], "simulated")
        from stock_predict_mailer.mail_core import MailCore
        with MailCore(self.f.root, {}).db() as con:
            con.execute("UPDATE mail SET status='sending' WHERE id=?", (result["mail"]["id"],))
        again = self.result(await self.run_task(notify=True, recipient="preview@example.invalid"))
        self.assertEqual(again["mail"]["id"], result["mail"]["id"])
        self.assertEqual(again["mail"]["status"], "uncertain")

    async def test_file_mail_idempotent(self):
        self.f.settings["mail"].update(recipient_allowlist=["preview@example.invalid"], allow_synthetic=True)
        self.f.store.save_settings(self.f.settings)
        result = self.result(await self.run_task(notify=True, recipient="preview@example.invalid"))
        self.assertEqual(result["mail"]["status"], "simulated")
        self.assertEqual(result["mail"]["attempts"], 1)

    async def test_multiple_mail_recipients_deduplicate_and_deliver(self):
        emails = ["one@example.invalid", "two@example.invalid"]
        self.f.settings["mail"].update(recipient_allowlist=emails, allow_synthetic=True)
        self.f.store.save_settings(self.f.settings)
        result = self.result(await self.run_task("simple", notify=True, recipients=[*emails, emails[0]]))
        self.assertEqual(result["mail"]["status"], "simulated")
        self.assertEqual(result["mail"]["recipients"], emails)
        self.assertEqual([d["recipient"] for d in result["mail"]["deliveries"]], emails)
        self.assertEqual(len({d["id"] for d in result["mail"]["deliveries"]}), 2)

    async def test_multiple_mail_preflight_rejects_entire_unauthorized_list(self):
        self.f.settings["mail"].update(recipient_allowlist=["one@example.invalid"], allow_synthetic=True)
        self.f.store.save_settings(self.f.settings)
        with patch.object(self.engine, "notify") as send:
            for recipients in [[], ["bad-address"], ["one@example.invalid", "other@example.invalid"],
                               ["one@example.invalid"] * 51]:
                with self.assertRaises(ServiceError):
                    await self.run_task("simple", notify=True, recipients=recipients)
            send.assert_not_called()

    async def test_multiple_mail_keeps_individual_failure_and_continues(self):
        emails = ["one@example.invalid", "two@example.invalid"]
        self.f.settings["mail"].update(recipient_allowlist=emails, allow_synthetic=True)
        self.f.store.save_settings(self.f.settings)
        original = self.engine.notify

        async def send(analysis, recipient, budget, progress, *, step="mail"):
            if recipient == emails[0]:
                raise ServiceError("MAIL_UNCERTAIN", "Unknown transport result")
            return await original(analysis, recipient, budget, progress, step=step)

        with patch.object(self.engine, "notify", side_effect=send):
            result = self.result(await self.run_task("simple", notify=True, recipients=emails))
        self.assertEqual(result["mail"]["status"], "partial")
        self.assertEqual([d["status"] for d in result["mail"]["deliveries"]], ["uncertain", "simulated"])

    async def test_a2a_inline_wire_errors(self):
        service = A2AService(self.engine)
        rpc = {"jsonrpc": "2.0", "id": "1", "method": "message/send", "params": {"message": message({"prediction": MockPredictionAdapter().fetch(), "facts": [], "depth": 1})}}
        reply = await service.dispatch(rpc, "risk")
        self.assertEqual(reply["result"]["status"]["state"], "completed")
        task_id = reply["result"]["id"]
        queried = await service.dispatch({"jsonrpc": "2.0", "id": "2", "method": "tasks/get", "params": {"id": task_id}})
        self.assertEqual(queried["result"]["id"], task_id)
        reply = await service.dispatch({"jsonrpc": "2.0", "id": "3", "method": "unknown"})
        self.assertEqual(reply["error"]["code"], -32601)

    async def test_external_a2a_async_polling(self):
        endpoint = self.f.store.put("agents", {"name": "Async peer", "url": "http://127.0.0.1:1/a2a/risk", "cost_ceiling_usd": 0.0})
        methods = []
        async def reply(url, payload, **kwargs):
            methods.append(payload["method"])
            raw = {"conclusion_codes": ["MARKET_RISK"], "evidence_ids": ["prediction:x"], "uncertainty_codes": [], "delegate_roles": []}
            task = {"kind": "task", "id": "peer-job", "status": {"state": "working" if len(methods) == 1 else "completed"},
                    "artifacts": [{"parts": [{"kind": "data", "data": raw}]}]}
            return {"jsonrpc": "2.0", "id": payload["id"], "result": task}
        with patch("stock_predict_mailer.control.a2a.request_json", side_effect=reply):
            result = await A2AClient(self.f.store).delegate(endpoint["id"], {}, Budget(self.f.settings["limits"]))
        self.assertEqual(methods, ["message/send", "tasks/get"])
        self.assertIn("MARKET_RISK", result["conclusion_codes"])

    async def test_external_a2a_result_is_normalized_and_validated(self):
        endpoint = self.f.store.put("agents", {"name": "Risk peer", "url": "http://127.0.0.1:1/a2a/risk",
                                               "cost_ceiling_usd": 0.0})
        self.f.settings["agents"]["risk"]["endpoint_id"] = endpoint["id"]
        data = {"prediction": self.prediction, "facts": []}
        raw = {
            "conclusion_codes": ["MARKET_RISK", "NO_CONTEXT"],
            "evidence_ids": ["prediction:" + self.prediction["prediction_id"]],
            "uncertainty_codes": [],
            "delegate_roles": [],
        }
        with patch.object(self.engine.a2a, "delegate", return_value=raw) as delegate:
            result = await self.engine.role("risk", data, self.f.settings, Budget(self.f.settings["limits"]))
        delegate.assert_awaited_once()
        self.assertEqual(result["role"], "risk")
        self.assertEqual(result["conclusions"], ["MARKET_RISK"])
        self.assertEqual(result["uncertainty"], ["NO_CONTEXT"])
        with patch.object(self.engine.a2a, "delegate", return_value={**raw, "evidence_ids": ["bogus"]}):
            with self.assertRaises(ServiceError) as raised:
                await self.engine.role("risk", data, self.f.settings, Budget(self.f.settings["limits"]))
        self.assertEqual(raised.exception.code, "INVALID_AGENT_RESULT")

    async def test_external_a2a_budget_cleanup(self):
        endpoint = self.f.store.put("agents", {"name": "Async peer", "url": "http://127.0.0.1:1/a2a/risk", "cost_ceiling_usd": 0.0})
        methods = []
        async def reply(url, payload, **kwargs):
            methods.append(payload["method"])
            return {"jsonrpc": "2.0", "id": payload["id"], "result": {"kind": "task", "id": "peer-job", "status": {"state": "working"}}}
        with patch("stock_predict_mailer.control.a2a.request_json", side_effect=reply), self.assertRaises(ServiceError):
            await A2AClient(self.f.store).delegate(endpoint["id"], {}, Budget({**self.f.settings["limits"], "max_calls": 1}))
        self.assertEqual(methods, ["message/send", "tasks/cancel"])


class ConsoleAPITests(unittest.TestCase):
    def setUp(self):
        self.f = Fixture()
        self.server = make_server(self.f.root, 0, self.f.key)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.client = httpx.Client(base_url=f"http://127.0.0.1:{self.server.server_port}", trust_env=False,timeout=30)
        self.client.get("/")
        self.csrf = self.client.get("/api/session").json()["csrf_token"]
        self.client.headers["X-CSRF-Token"] = self.csrf

    def tearDown(self):
        self.client.close()
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)
        self.f.close()

    def test_model_connection_test_is_bound_to_the_saved_revision(self):
        model = self.client.post("/api/models", json={"name": "Revision Mock", "provider": "mock"}).json()
        path = f"/api/models/{model['id']}"
        first = self.client.post(path + "/test", json={"config_revision": model["config_revision"]})
        self.assertEqual(first.status_code, 200, first.text)
        self.assertEqual(first.json()["config_revision"], model["config_revision"])
        changed = self.client.put(path, json={**model, "name": "Revision Mock Updated"}).json()
        self.assertNotEqual(changed["config_revision"], model["config_revision"])
        stale = self.client.post(path + "/test", json={"config_revision": model["config_revision"]})
        self.assertEqual(stale.json()["error"]["code"], "CONFIG_CONFLICT")
        self.assertEqual(self.client.post(path + "/test").json()["config_revision"], changed["config_revision"])

    def test_analysis_priority_requires_a_supported_model_and_boolean_opt_in(self):
        ordinary = self.client.post('/api/models', json={'name': '常规模型', 'provider': 'openai_compatible',
                                                        'base_url': 'http://127.0.0.1:1/v1'}).json()
        request = {'prediction': MockPredictionAdapter().fetch(), 'model_id': ordinary['id']}
        denied = self.client.post('/api/tasks', json={**request, 'priority_processing': True})
        self.assertEqual(denied.status_code, 400)
        self.assertEqual(denied.json()['error']['code'], 'PRIORITY_UNAVAILABLE')
        invalid = self.client.post('/api/tasks', json={**request, 'priority_processing': 'true'})
        self.assertEqual(invalid.status_code, 400)
        self.assertEqual(invalid.json()['error']['code'], 'INVALID_INPUT')

    def test_browser_memory_restores_the_same_space_without_widening_api_access(self):
        self.assertIs(self.client.get("/api/session").json()["browser_memory_access"], True)
        browser_path = "/api/memory/browser-access"
        legacy_key = self.client.post("/api/memory/access", json={}).json()["key"]
        legacy_headers = {"X-Memory-Key": legacy_key}
        conversation = self.client.post("/api/conversations", headers=legacy_headers, json={}).json()["id"]
        self.assertEqual(self.client.post(browser_path, headers={"X-CSRF-Token": ""}).status_code, 403)

        adopted = self.client.post(browser_path, headers=legacy_headers)
        self.assertEqual(adopted.status_code, 200)
        self.assertIn("HttpOnly; SameSite=Strict; Path=/api/memory/browser-access; Max-Age=", adopted.headers["set-cookie"])
        self.assertNotIn(legacy_key, adopted.headers["set-cookie"])
        restored = self.client.post(browser_path)
        self.assertEqual(restored.status_code, 200)
        self.assertTrue(restored.json()["key"] == legacy_key)
        self.assertEqual(self.client.get("/api/conversations").status_code, 403)
        listing = self.client.get("/api/conversations", headers={"X-Memory-Key": restored.json()["key"]})
        self.assertEqual([item["id"] for item in listing.json()], [conversation])

        with httpx.Client(base_url=self.client.base_url, trust_env=False,timeout=30) as other:
            other.get("/")
            csrf = other.get("/api/session").json()["csrf_token"]
            created = other.post(browser_path, headers={"X-CSRF-Token": csrf})
            self.assertEqual(created.status_code, 200)
            self.assertTrue(created.json()["key"] != legacy_key)
            separate = other.get("/api/conversations", headers={"X-Memory-Key": created.json()["key"]})
            self.assertEqual(separate.json(), [])

    def test_account_profile_is_private_validated_and_removable(self):
        path = "/api/memory/profile"
        self.assertEqual(self.client.get(path).status_code, 403)
        first = self.client.post("/api/memory/access").json()
        owner = {"X-Memory-Key": first["key"]}
        profile = self.client.get(path, headers=owner).json()
        self.assertTrue(profile["name"].startswith("本机用户"))
        self.assertIsNone(profile["avatar"])
        data = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aEYQAAAAASUVORK5CYII="
        avatar = {"mime": "image/png", "data": data}
        with self.server.store.db() as con:
            con.execute("INSERT INTO state VALUES (?,?)", ("account_profile:" + first["owner"],
                        self.server.engine.memory.seal(avatar).decode()))
        self.assertEqual(self.client.get(path, headers=owner).json(), {**profile, "avatar": avatar})
        refused = self.client.put(path, headers={**owner, "X-CSRF-Token": ""}, json={"avatar": avatar})
        self.assertEqual(refused.status_code, 403)
        saved = self.client.put(path, headers=owner, json={"avatar": avatar})
        self.assertEqual(saved.status_code, 200, saved.text)
        self.assertEqual(saved.json(), {**profile, "avatar": avatar})
        with self.server.store.db() as con:
            ciphertext, = con.execute("SELECT body FROM state WHERE id=?", ("account_profile:" + first["owner"],)).fetchone()
        self.assertNotIn(data, ciphertext)
        for invalid in ({"mime": "image/jpeg", "data": data},
                        {"mime": [], "data": data},
                        {"mime": "image/png", "data": b64encode(b"x" * (512 * 1024 + 1)).decode()}):
            self.assertEqual(self.client.put(path, headers=owner, json={"avatar": invalid}).status_code, 400)
        for invalid in (None, "line\nbreak", "股" * 41):
            self.assertEqual(self.client.put(path, headers=owner, json={"name": invalid}).status_code, 400)
        updated = self.client.put(path, headers=owner, json={"name": "  研究员  "}).json()
        self.assertEqual(updated, {**saved.json(), "name": "研究员", "custom_name": "研究员"})
        self.assertEqual(self.client.get(path, headers={**owner, "X-Analysis-Mode": "professional"}).json(), updated)
        other = self.client.post("/api/memory/access").json()["key"]
        separate = self.client.get(path, headers={"X-Memory-Key": other}).json()
        self.assertNotEqual(separate["name"], profile["name"])
        self.assertIsNone(separate["avatar"])
        self.assertEqual(self.client.get(path, headers=owner).json(), updated)
        self.assertEqual(self.client.put(path, headers=owner, json={"avatar": None}).json(), {**updated, "avatar": None})
        self.assertEqual(self.client.put(path, headers=owner, json={"name": ""}).json(), profile)
        self.assertEqual(self.client.get(path, headers=owner).json(), profile)

    def test_profile_activity_is_private_mode_scoped_and_limited_to_recent_parent_tasks(self):
        path = "/api/memory/profile/activity"
        self.assertEqual(self.client.get(path).status_code, 403)
        first = self.server.engine.memory.create_owner()
        second = self.server.engine.memory.create_owner()
        now = utcnow()
        for tid, mode, status, owner, age, parent, workflow in (
            ("complete", "standard", "completed", first, 0, None, None),
            ("older", "standard", "failed", first, 27, None, None),
            ("expired", "standard", "completed", first, 28, None, None),
            ("paused", "professional", "input-required", first, 0, None, None),
            ("child", "standard", "completed", first, 0, "complete", None),
            ("debug", "professional", "completed", first, 0, None, {"debug": {"node": "n"}}),
            ("other", "standard", "working", second, 0, None, None),
            ("public", "standard", "completed", None, 0, None, None),
        ):
            task = a2a_task(tid, status, context_id=parent, workflow=workflow, mode=mode)
            task["status"]["timestamp"] = (now - timedelta(days=age)).isoformat()
            self.server.store.task(tid, task)
            if owner:
                with self.server.store.db() as con:
                    con.execute("INSERT INTO memory_tasks VALUES (?,?,?)", (tid, owner["owner"], "fixture"))

        headers = {"X-Memory-Key": first["key"]}
        standard = self.client.get(path, headers=headers).json()
        self.assertEqual((standard["mode"], standard["completed"], standard["running"]), ("standard", 1, 0))
        self.assertEqual([day["count"] for day in standard["days"]], [1] + [0] * 26 + [1])
        professional = self.client.get(path, headers={**headers, "X-Analysis-Mode": "professional"}).json()
        self.assertEqual((professional["mode"], professional["completed"], professional["running"]), ("professional", 0, 1))
        self.assertEqual(sum(day["count"] for day in professional["days"]), 1)
        self.assertEqual(self.client.get(path, headers={**headers, "X-Analysis-Mode": "all"}).status_code, 400)

    def test_disconnected_client_response_closes_without_second_response(self):
        for error in (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            for phase in ("headers", "body"):
                with self.subTest(error=error.__name__, phase=phase):
                    handler = object.__new__(self.server.RequestHandlerClass)
                    handler.send_response = Mock()
                    handler.send_header = Mock()
                    handler.end_headers = Mock(side_effect=error() if phase == "headers" else None)
                    handler.wfile = Mock()
                    handler.wfile.write.side_effect = error() if phase == "body" else None
                    handler.close_connection = False
                    handler.output({"ok": True})
                    self.assertTrue(handler.close_connection)
                    handler.send_response.assert_called_once_with(200)
                    if phase == "headers":
                        handler.wfile.write.assert_not_called()
                    else:
                        handler.wfile.write.assert_called_once()

    @unittest.skipUnless(importlib.util.find_spec("numpy"), "需要 research 额外依赖（numpy）")
    def test_registry_endpoint_lists_trained_models(self):
        body = self.client.get("/api/registry").json()
        self.assertEqual(body["models"], [])
        self.assertEqual(self.client.post("/api/registry", json={}).status_code, 404)

    def test_plugins_endpoint_reports_the_declared_chain(self):
        body = self.client.get("/api/plugins").json()
        self.assertTrue(body["ok"])
        self.assertEqual(body["source_chain"], ["market_tencent", "market_sina"])
        self.assertEqual(body["candles_from"], "market_tencent")
        self.assertEqual([plugin["id"] for plugin in body["plugins"]],
                         ["market_tencent", "market_sina", "market_eastmoney", "export_csv", "export_jsonl",
                          "export_parquet", "report_text", "report_html", "chart_line", "chart_bar",
                          "report_dashboard", "report_evidence"])
        self.assertTrue(all(len(plugin["module_digest"]) == 64 for plugin in body["plugins"]))
        self.assertEqual(self.client.post("/api/plugins", json={}).status_code, 404)

    def test_github_plugin_routes_require_csrf_and_persist_only_valid_declarations(self):
        path = "/api/plugins/github"
        request = {"url": "https://github.com/example/exporter"}
        raw = b'{"id":"export_array","kind":"exporter","label":"JSON Array","api_version":1,"export":{"format":"json"}}'
        with patch("stock_predict_mailer.plugins.github._download", return_value=raw) as download:
            self.assertEqual(self.client.post(path, json=request, headers={"X-CSRF-Token": ""}).status_code, 403)
            self.assertEqual(self.client.post(path, json={"url": "https://example.org/plugin"}).status_code, 400)
            download.assert_not_called()
            created = self.client.post(path, json=request)
        self.assertEqual(created.status_code, 201)
        self.assertIn(created.json(), self.client.get("/api/plugins").json()["plugins"])
        self.assertEqual(self.client.delete(path + "/export_array", headers={"X-CSRF-Token": ""}).status_code, 403)
        self.assertEqual(self.client.delete(path + "/export_array").status_code, 200)
        self.assertEqual(self.client.delete(path + "/export_array").status_code, 404)
        self.assertNotIn(created.json(), self.client.get("/api/plugins").json()["plugins"])

    def test_progress_endpoint_returns_running_step_and_incremental_cursor(self):
        original = self.server.engine.models.generate
        entered, release = threading.Event(), threading.Event()

        async def hold(*args):
            entered.set()
            await asyncio.to_thread(release.wait, 5)
            return await original(*args)

        with patch.object(self.server.engine.models, "generate", side_effect=hold):
            submitted = self.client.post("/api/tasks", json={"prediction": MockPredictionAdapter().fetch(), "reasoning_effort": "high"})
            tid = submitted.json()["id"]
            try:
                self.assertTrue(entered.wait(5))
                self.assertEqual(self.client.get(f"/api/tasks/{tid}").json()["status"]["state"], "working")
                events = self.client.get(f"/api/tasks/{tid}/events").json()["events"]
                self.assertTrue(any(e.get("step") == "main" and e.get("status") == "running" for e in events))
                self.assertEqual(self.client.get(f"/api/tasks/{tid}/events?after={events[-1]['seq']}").json()["events"], [])
            finally:
                release.set()
            for _ in range(100):
                task = self.client.get(f"/api/tasks/{tid}").json()
                if task["status"]["state"] == "completed":
                    break
                time.sleep(.02)
            self.assertEqual(task["status"]["state"], "completed")
            more = self.client.get(f"/api/tasks/{tid}/events?after={events[-1]['seq']}").json()["events"]
            self.assertTrue(any(e["kind"] == "report" for e in more))

    def test_task_list_orders_newest_first_and_exposes_request_brief(self):
        first = MockPredictionAdapter().fetch()
        second = {**first, "subject": "600000.SH", "prediction_id": "test-second"}
        oldest = self.client.post("/api/tasks", json={"prediction": first}).json()
        newest = self.client.post("/api/tasks", json={"prediction": second}).json()
        # 等两个任务收尾再断言：否则 tearDown 删临时目录时后台线程还占着 sqlite（Windows 会 PermissionError）。
        for tid in (oldest["id"], newest["id"]):
            for _ in range(150):
                if self.client.get(f"/api/tasks/{tid}").json()["status"]["state"] in ("completed", "failed"):
                    break
                time.sleep(.02)
        self.assertEqual(oldest["metadata"]["request"]["subject"], first["subject"])
        self.assertEqual(newest["metadata"]["request"]["horizon"], second["horizon"])

        # A late update to the first task must retain its original pagination position.
        self.f.store.task(oldest["id"], self.f.store.task(oldest["id"]))

        ascending = self.client.get("/api/tasks").json()
        self.assertEqual([item["id"] for item in ascending["items"]], [oldest["id"], newest["id"]])
        self.assertIsNone(ascending["next_after"])

        descending = self.client.get("/api/tasks?order=desc&limit=1").json()
        self.assertEqual([item["id"] for item in descending["items"]], [newest["id"]])
        self.assertIsNotNone(descending["next_before"])
        older = self.client.get(f"/api/tasks?order=desc&limit=1&before={descending['next_before']}").json()
        self.assertEqual([item["id"] for item in older["items"]], [oldest["id"]])

    def test_task_records_find_older_matches_and_page_by_update_time(self):
        from stock_predict_mailer.control.orchestrator import a2a_task

        for tid, stamp in (("early-1", "2025-03-04T07:00:00Z"),
                           ("early-2", "2025-03-04T15:00:00+08:00"),
                           ("old-updated", "2025-03-04T08:00:00Z")):
            task = a2a_task(tid, "working", mode="standard", brief={"subject": "STRASSE_%", "name": "港股核对"})
            task["status"]["timestamp"] = stamp
            self.f.store.task(tid, task)
        for index in range(35):
            tid = f"recent-{index:02d}"
            self.f.store.task(tid, a2a_task(tid, "completed", mode="standard", brief={"subject": "DEMO.SZ"}))

        endpoint = "/api/tasks/records"
        params = {"mode": "standard", "state": "active", "q": "Straße_%", "limit": 1}
        seen = []
        for expected in ("old-updated", "early-2", "early-1"):
            response = self.client.get(endpoint, params=params)
            self.assertEqual(response.status_code, 200, response.text)
            page = response.json()
            seen.extend(task["id"] for task in page["items"])
            self.assertEqual(seen[-1], expected)
            self.assertEqual(page["counts"], {"all": 3, "active": 3, "submitted": 0, "working": 3,
                                              "completed": 0, "failed": 0, "canceled": 0})
            params["before"] = page["next_before"]
        self.assertIsNone(params["before"])
        self.assertEqual(len(set(seen)), 3)
        self.assertEqual(self.client.get(endpoint, params={"q": "港股", "state": "completed"}).json()["items"], [])
        self.assertEqual(self.client.get(endpoint, params={"q": "STRASSE_"}).json()["counts"]["all"], 3)
        self.assertEqual(self.client.get(endpoint, params={"q": "%"}).json()["counts"]["all"], 3)
        for query in ("limit=0", "mode=bad", "state=bad", "q=a&q=b", "before=999", "extra=1", "q=" + "x" * 129):
            self.assertEqual(self.client.get(endpoint + "?" + query).status_code, 400, query)
        # The submission-order endpoint still has its original cursor.
        self.assertEqual(self.client.get("/api/tasks?order=desc&limit=1").json()["items"][0]["id"], "recent-34")

    def test_task_records_counts_and_search_respect_owner_mode_and_run_type(self):
        owner = self.server.engine.memory.create_owner()
        other = self.server.engine.memory.create_owner()
        for tid, parent, debug, private in (("hidden", None, False, True), ("child", "hidden", False, False),
                                              ("debug", None, True, False), ("public", None, False, False)):
            workflow = {"flow": {"name": "财报核对"}}
            if debug:
                workflow["debug"] = {"node": "fixture"}
            task = a2a_task(tid, "failed", context_id=parent, workflow=workflow,
                            mode="professional", error={"code": "NODE_FAILED"})
            self.f.store.task(tid, task)
            if private:
                with self.f.store.db() as con:
                    con.execute("INSERT INTO memory_tasks VALUES (?,?,?)", (tid, owner["owner"], "records-test"))
        self.f.store.task("legacy", a2a_task("legacy", "canceled"))
        endpoint = "/api/tasks/records"
        for key, expected in ((owner["key"], {"public", "hidden"}), (other["key"], {"public"})):
            headers = {"X-Memory-Key": key}
            for term in ("node_failed", "财报核对"):
                page = self.client.get(endpoint, headers=headers, params={"q": term, "state": "failed"}).json()
                self.assertEqual({task["id"] for task in page["items"]}, expected)
                self.assertEqual(page["counts"]["all"], len(expected))
            page = self.client.get(endpoint, headers={**headers, "X-Analysis-Mode": "standard"},
                                   params={"mode": "professional"}).json()
            self.assertEqual(page["counts"]["all"], 0)
        page = self.client.get(endpoint, params={"mode": "legacy", "state": "canceled"}).json()
        self.assertEqual([task["id"] for task in page["items"]], ["legacy"])

    def test_daily_task_records_match_profile_activities_and_keep_owner_mode_and_paging(self):
        endpoint = "/api/tasks/records"
        owner = self.server.engine.memory.create_owner()
        other = self.server.engine.memory.create_owner()
        day = utcnow().date() - timedelta(days=2)
        next_day = day + timedelta(days=1)
        for tid, mode, stamp, bound, parent, workflow in (
            ("early", "standard", f"{day}T08:00:00+08:00", owner, None, None),
            ("late", "standard", f"{next_day}T00:15:00+02:00", owner, "", None),
            ("previous", "standard", f"{day}T07:59:59+08:00", owner, None, None),
            ("next", "standard", f"{next_day}T00:00:00Z", owner, None, None),
            ("other", "standard", f"{day}T01:00:00Z", other, None, None),
            ("public", "standard", f"{day}T01:00:00Z", None, None, None),
            ("child", "standard", f"{day}T01:00:00Z", owner, "early", None),
            ("professional", "professional", f"{day}T01:00:00Z", owner, None, None),
            ("debug", "professional", f"{day}T01:00:00Z", owner, None, {"debug": {"node": "fixture"}}),
            ("legacy", "legacy", f"{day}T01:00:00Z", owner, None, None),
        ):
            task = a2a_task(tid, "completed", mode=mode, workflow=workflow)
            task["status"]["timestamp"] = stamp
            if parent is not None:
                task["contextId"] = parent
            self.server.store.task(tid, task)
            if bound:
                with self.server.store.db() as con:
                    con.execute("INSERT INTO memory_tasks VALUES (?,?,?)", (tid, bound["owner"], "records-day-test"))

        headers = {"X-Memory-Key": owner["key"], "X-Analysis-Mode": "standard"}
        activity = self.client.get("/api/memory/profile/activity", headers=headers).json()
        expected_count = next(value["count"] for value in activity["days"] if value["date"] == str(day))
        self.assertEqual(expected_count, 2)
        query = {"day": str(day), "limit": 1}
        page = self.client.get(endpoint, headers=headers, params=query).json()
        self.assertEqual([item["id"] for item in page["items"]], ["late"])
        self.assertEqual(page["counts"]["all"], expected_count)
        self.assertIsNotNone(page["next_before"])
        page = self.client.get(endpoint, headers=headers, params={**query, "before": page["next_before"]}).json()
        self.assertEqual([item["id"] for item in page["items"]], ["early"])
        self.assertEqual(page["counts"]["completed"], expected_count)
        self.assertIsNone(page["next_before"])

        for mode in ("professional", "legacy"):
            page = self.client.get(endpoint, headers={**headers, "X-Analysis-Mode": mode}, params=query).json()
            self.assertEqual([item["id"] for item in page["items"]], [mode])
            self.assertEqual(page["counts"]["all"], 1)
        page = self.client.get(endpoint, headers={**headers, "X-Memory-Key": other["key"]}, params=query).json()
        self.assertEqual([item["id"] for item in page["items"]], ["other"])
        self.assertEqual(self.client.get(endpoint, params=query).json()["counts"]["all"], 0)
        self.assertEqual(self.client.get(endpoint, headers=headers, params={**query, "mode": "legacy"}).json()["items"], [])
        for invalid in ("day=", "day=2024-2-29", "day=20240229", "day=2025-02-29", "day=2024-02-29&day=2024-02-29"):
            self.assertEqual(self.client.get(endpoint + "?" + invalid, headers=headers).status_code, 400, invalid)

    def test_records_activity_counts_all_visible_pages_and_filters_by_the_same_utc_day(self):
        owner = self.server.engine.memory.create_owner()
        other = self.server.engine.memory.create_owner()
        today = utcnow().date()
        first, yesterday = today - timedelta(days=364), today - timedelta(days=1)
        for name, mode, stamp, state, bound, parent, workflow in (
            ("public", "standard", f"{today}T02:00:00Z", "completed", None, None, None),
            ("private", "standard", f"{today}T03:00:00Z", "completed", owner, None, None),
            ("other", "standard", f"{today}T04:00:00Z", "completed", other, None, None),
            ("previous", "standard", f"{today}T07:30:00+08:00", "completed", owner, None, None),
            ("oldest", "standard", f"{first}T00:00:00Z", "completed", owner, None, None),
            ("outside", "standard", f"{first - timedelta(days=1)}T23:59:59Z", "completed", owner, None, None),
            ("failed", "standard", f"{today}T01:00:00Z", "failed", owner, None, None),
            ("child", "standard", f"{today}T05:00:00Z", "completed", owner, "private", None),
            ("debug", "standard", f"{today}T06:00:00Z", "completed", owner, None, {"debug": {}}),
            ("professional", "professional", f"{today}T07:00:00Z", "completed", owner, None, None),
            ("legacy", "legacy", f"{today}T08:00:00Z", "completed", None, None, None),
        ):
            task = a2a_task(name, state, mode=mode, context_id=parent, workflow=workflow, brief={"name": "活动记录"})
            task["status"]["timestamp"] = stamp
            self.f.store.task(name, task)
            if bound:
                with self.f.store.db() as con:
                    con.execute("INSERT INTO memory_tasks VALUES (?,?,?)", (name, bound["owner"], "records-activity"))
        path = "/api/tasks/records"
        headers = {"X-Memory-Key": owner["key"], "X-Analysis-Mode": "standard"}
        query = {"mode": "standard", "state": "completed", "q": "活动记录", "limit": 1,
                 "activity": 1, "updated_day": str(today)}
        initial = self.client.get(path, headers=headers, params=query).json()
        self.assertEqual([task["id"] for task in initial["items"]], ["private"])
        self.assertEqual(initial["counts"]["completed"], 2)
        self.assertEqual(initial["activity"], {"start": str(first), "end": str(today), "days": [
            {"date": str(first), "count": 1}, {"date": str(yesterday), "count": 1}, {"date": str(today), "count": 2},
        ]})
        page = self.client.get(path, headers=headers, params={**query, "before": initial["next_before"]}).json()
        self.assertEqual([task["id"] for task in page["items"]], ["public"])
        self.assertIsNone(page["next_before"])
        self.assertEqual(page["activity"], initial["activity"])
        for mode, expected in (("professional", "professional"), ("legacy", "legacy")):
            scoped = self.client.get(path, headers={**headers, "X-Analysis-Mode": mode}, params={**query, "mode": mode}).json()
            self.assertEqual([task["id"] for task in scoped["items"]], [expected])
            self.assertEqual(scoped["activity"]["days"], [{"date": str(today), "count": 1}])
        self.assertNotIn("activity", self.client.get(path, headers=headers).json())
        for invalid in ("updated_day=2025-02-29", "day=2026-04-01&activity=1", "activity=0", "activity=1&activity=1"):
            self.assertEqual(self.client.get(path + "?" + invalid, headers=headers).status_code, 400, invalid)

    def test_session_csrf_origin_and_no_secret_response(self):
        self.assertIs(self.client.get('/api/session').json()['task_records_activity'], True)
        self.assertIs(self.client.get('/api/session').json()['priority_model_calls'], True)
        bad = self.client.post("/api/models", json={"name": "Bad"}, headers={"X-CSRF-Token": "bad"})
        self.assertEqual(bad.status_code, 403)
        bad = self.client.get("/api/models", headers={"Origin": "https://attacker.example"})
        self.assertEqual(bad.status_code, 403)
        response = self.client.post("/api/models", json={"name": "New", "api_key": "mock-api-marker"})
        self.assertEqual(response.status_code, 201)
        self.assertNotIn("mock-api-marker", response.text)

    def test_missing_console_pages_offer_a_home_link_without_creating_a_session(self):
        headers = {"Accept": "text/html,application/xhtml+xml,*/*;q=0.8", "Sec-Fetch-Dest": "document"}
        with httpx.Client(base_url=str(self.client.base_url), trust_env=False) as visitor:
            for path, request_headers in (("/no/such/page?from=bookmark", headers), ("/404", {})):
                with self.subTest(path=path):
                    response = visitor.get(path, headers=request_headers)
                    self.assertEqual(response.status_code, 404)
                    self.assertEqual(response.headers["Content-Type"], "text/html; charset=utf-8")
                    self.assertNotIn("Set-Cookie", response.headers)
                    self.assertIn("Page Not Found", response.text)
                    self.assertIn('href="/"', response.text)
            self.assertEqual(visitor.get("/404.css").headers["Content-Type"], "text/css; charset=utf-8")
            self.assertEqual(visitor.get("/api/no-such-endpoint", headers=headers).status_code, 403)
            self.assertEqual(visitor.get("/404", headers={"Origin": "https://elsewhere.example"}).status_code, 403)
            self.assertEqual(visitor.get("/").status_code, 200)
            self.assertEqual(visitor.get("/api/session").status_code, 200)

        for path in ("/api/no-such-endpoint", "/a2a/no-such-endpoint", "/.well-known/no-such-endpoint"):
            with self.subTest(path=path):
                response = self.client.get(path, headers=headers)
                self.assertEqual(response.status_code, 404)
                self.assertEqual(response.json()["error"]["code"], "NOT_FOUND")
        response = self.client.get("/missing.js", headers={**headers, "Sec-Fetch-Dest": "script"})
        self.assertEqual(response.json()["error"]["code"], "NOT_FOUND")

    def test_api_edit_test_disable_delete_and_reset(self):
        model = self.client.post("/api/models", json={"name": "API mock"}).json()
        self.assertEqual(self.client.post(f"/api/models/{model['id']}/test", json={}).status_code, 200)
        edited = self.client.put(f"/api/models/{model['id']}", json={**model, "enabled": False})
        self.assertFalse(edited.json()["enabled"])
        self.assertEqual(self.client.delete(f"/api/models/{model['id']}").status_code, 200)
        value = self.f.store.settings()
        value["global_temperature"] = .8
        self.f.store.save_settings(value)
        self.assertEqual(self.client.post("/api/settings/reset-temperature", json={}).json()["global_temperature"], .2)

    def test_submit_poll_and_agent_card(self):
        response = self.client.post("/api/tasks", json={"prediction": MockPredictionAdapter().fetch(), "complexity": "complex"})
        self.assertEqual(response.status_code, 202)
        tid = response.json()["id"]
        for _ in range(100):
            result = self.client.get("/api/tasks/" + tid).json()
            if result["status"]["state"] in ("completed", "failed"):
                break
            time.sleep(.02)
        self.assertEqual(result["status"]["state"], "completed")
        self.assertEqual(self.client.get("/.well-known/agent-card.json").json()["protocolVersion"], "0.3.0")

    def test_standard_submission_replays_the_same_task_and_turn(self):
        owner = self.server.engine.memory.create_owner()
        headers = {"X-Memory-Key": owner["key"], "X-Analysis-Mode": "standard"}
        cid = self.client.post("/api/conversations", headers=headers, json={}).json()["id"]
        payload = {"prediction": MockPredictionAdapter().fetch(), "conversation_id": cid,
                   "complexity": "simple", "message": "复核风险", "submission_id": "stable-test-id"}

        def submit():
            return self.client.post("/api/tasks", headers=headers, json=payload)

        with ThreadPoolExecutor(max_workers=2) as executor:
            replies = [executor.submit(submit), executor.submit(submit)]
            first, replay = [response.result() for response in replies]
        self.assertEqual((first.status_code, replay.status_code), (202, 202), (first.text, replay.text))
        tid = first.json()["id"]
        self.assertEqual(replay.json()["id"], tid)
        self.assertEqual(self.wait_for_task(tid, headers)["status"]["state"], "completed")
        self.assertEqual(submit().json()["id"], tid)
        self.assertEqual(Orchestrator(self.server.store).submit(payload, owner["owner"])["id"], tid)
        turns = self.client.get(f"/api/conversations/{cid}", headers=headers).json()["messages"]
        self.assertEqual(len(turns), 1)
        changed = self.client.post("/api/tasks", headers=headers, json={**payload, "message": "改变输入"})
        self.assertEqual(changed.status_code, 409)
        self.assertEqual(changed.json()["error"]["code"], "TASK_CONFLICT")
        other = {**headers, "X-Memory-Key": self.server.engine.memory.create_owner()["key"]}
        self.assertEqual(self.client.post("/api/tasks", headers=other, json=payload).status_code, 404)

    def test_task_mail_refreshes_each_saved_recipient(self):
        from stock_predict_mailer.agent_service.mail import MailService

        recipients = ["one@example.invalid", "two@example.invalid"]
        settings = self.server.store.settings()
        settings["mail"].update(recipient_allowlist=recipients, allow_synthetic=True)
        self.server.store.save_settings(settings)
        headers = {"X-Analysis-Mode": "standard", "X-Memory-Key": self.server.engine.memory.create_owner()["key"]}
        response = self.client.post("/api/tasks", headers=headers, json={"prediction": MockPredictionAdapter().fetch(),
                                    "complexity": "simple", "notify": True, "recipients": recipients})
        self.assertEqual(response.status_code, 202, response.text)
        tid = response.json()["id"]
        result = self.wait_for_task(tid, headers)
        snapshot = result["artifacts"][0]["parts"][0]["data"]["mail"]
        self.assertEqual(snapshot["status"], "simulated")
        mail_id = snapshot["deliveries"][1]["id"]
        service = MailService(self.f.root, settings["mail"])
        with service.db() as con:
            con.execute("UPDATE mail SET status='uncertain' WHERE id=?", (mail_id,))
        path = f"/api/tasks/{tid}/mail"
        for status in ("uncertain", "submitted"):
            live = self.client.get(path, headers=headers).json()
            self.assertEqual(live["status"], "partial")
            self.assertEqual([item["recipient"] for item in live["deliveries"]], recipients)
            self.assertEqual([item["status"] for item in live["deliveries"]], ["simulated", status])
            if status == "uncertain":
                service.resolve(mail_id, delivered=True)
        self.assertEqual(self.client.get(path).status_code, 403)
        self.assertEqual(self.server.store.task(tid)["artifacts"][0]["parts"][0]["data"]["mail"], snapshot)

    def wait_for_task(self, tid, headers):
        for _ in range(200):
            if tid not in self.server.engine.active:
                return self.client.get(f"/api/tasks/{tid}", headers=headers).json()
            time.sleep(.02)
        self.fail(f"Task {tid} is still active")

    def test_external_a2a_bearer_exchange(self):
        with patch.dict(os.environ, {"STOCK_PREDICT_MAILER_A2A_TOKEN": "mock-peer-token"}):
            endpoint = self.f.store.put("agents", {"name": "Risk peer", "url": f"http://127.0.0.1:{self.server.server_port}/a2a/risk",
                                                  "auth_token": "mock-peer-token", "cost_ceiling_usd": 0.0})
            budget = Budget(self.f.settings["limits"])
            result = asyncio.run(A2AClient(self.f.store).delegate(endpoint["id"],
                                 {"role": "risk", "prediction": MockPredictionAdapter().fetch(), "facts": [], "depth": 1, "tools": []}, budget))
        self.assertIn("MARKET_RISK", result["conclusion_codes"])

    def test_cancellation_stops_live_task(self):
        async def slow(*args, **kwargs):
            await asyncio.sleep(5)
        with patch.object(self.server.engine.models, "generate", side_effect=slow):
            response = self.client.post("/api/tasks", json={"prediction": MockPredictionAdapter().fetch()})
            tid = response.json()["id"]
            for _ in range(100):
                if self.server.engine.active.get(tid, {}).get("loop"):
                    break
                time.sleep(.01)
            result = self.client.post(f"/api/tasks/{tid}/cancel", json={})
            self.assertEqual(result.json()["status"]["state"], "canceled")
            for _ in range(100):
                if tid not in self.server.engine.active:
                    break
                time.sleep(.01)
            self.assertNotIn(tid, self.server.engine.active)


if __name__ == "__main__":
    unittest.main()
