"""Validate installed cutoff-aware context through the user's actual stdio command."""
import sys
import unittest
from datetime import timedelta

from mcp_server import finance_context
from stock_predict_mailer.agent_service.contracts import ServiceError, utcnow
from stock_predict_mailer.control import analysis_tools
from stock_predict_mailer.control.mcp_layer import MCPLayer
from stock_predict_mailer.control.memory import Memory
from test_control import Fixture


class FinanceContextMCPTests(unittest.IsolatedAsyncioTestCase):
    async def test_stdio_uses_user_file_and_discloses_only_eligible_data(self):
        fixture = Fixture()
        self.addCleanup(fixture.close)
        store = fixture.store
        owner = Memory(store).create_owner()["owner"]
        dataset = finance_context.demo_data()
        dataset.synthetic = False
        when = utcnow() - timedelta(minutes=7)
        dataset.quotes.append(dataset.quotes[0].model_copy(update={"available_at": when, "close": 9999}))
        path = fixture.root / "用户资料.json"
        path.write_text(dataset.model_dump_json(), encoding="utf-8")
        names = ["quote_snapshot", "filing_snapshot"]
        profile = store.put("mcp", {"name": "本地资料", "transport": "stdio", "command": sys.executable,
                                    "args": ["-m", "mcp_server.finance_context", "--data", str(path)],
                                    "allowed_tools": names, "effects": dict.fromkeys(names, "read")})
        client = MCPLayer(store)
        sid = profile["id"]
        bindings = [f"{sid}:{name}" for name in names]
        settings = store.settings()
        settings["agents"]["main"]["tools"] = bindings
        store.save_settings(settings)
        discovered = await client.discover(sid)
        self.assertEqual([item["name"] for item in discovered["tools"]], names)
        token = analysis_tools.record_discovery(store, profile, discovered)
        analysis_tools.review(store, sid, {"discovery_token": token, "tools": names})
        cutoff = (when - timedelta(minutes=1)).isoformat()
        request = {"prediction": {"subject": "demo.sz", "generated_at": cutoff}}
        for binding in bindings:
            analysis_tools.install(store, owner, binding, True)
        request["_installed_tools"] = analysis_tools.freeze(store, owner, bindings, request)

        for name, binding, expected in zip(names, bindings, ([103.25, 250000], [1200000, 150000]), strict=True):
            arguments = analysis_tools.call_arguments(request, binding, "demo.sz")
            self.assertEqual(arguments, {"subject": "demo.sz", "as_of": cutoff})
            result = await client.call(sid, name, arguments)
            self.assertFalse(result["synthetic"])
            self.assertEqual([fact["value"] for fact in analysis_tools.context_facts(result, arguments)], expected)
        empty = await client.call(sid, names[0], {"subject": "AAPL", "as_of": cutoff})
        self.assertEqual(empty["facts"], [])

    async def test_workbench_rejects_fact_available_only_after_cutoff(self):
        now = utcnow()
        cutoff = (now - timedelta(minutes=2)).isoformat()
        observed = (now - timedelta(minutes=3)).isoformat()
        available = (now - timedelta(minutes=1)).isoformat()
        raw = {"schema_version": "1", "context_id": "future-facts", "subject": "DEMO.SZ", "facts": [
            {"id": "late-evidence", "name": "收盘价", "value": 101, "unit": "CNY", "source": "本地夹具",
             "observed_at": observed, "available_at": available},
        ]}
        self.assertEqual(len(analysis_tools.context_facts(raw, {"subject": "DEMO.SZ"})), 1)
        with self.assertRaisesRegex(ServiceError, "预测截止时间后") as caught:
            analysis_tools.context_facts(raw, {"subject": "DEMO.SZ", "as_of": cutoff})
        self.assertEqual(caught.exception.code, "TOOL_FUTURE_DATA")
