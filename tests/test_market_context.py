"""Ordinary market backfill is scoped to the selected instrument and prediction time."""
import unittest
from datetime import timedelta
from types import SimpleNamespace
from unittest.mock import Mock, patch

from stock_predict_mailer.agent_service.adapters import MockPredictionAdapter
from stock_predict_mailer.agent_service.contracts import ServiceError, utcnow
from stock_predict_mailer.control import analysis_tools, market_context, workflow_stock
from stock_predict_mailer.control.market_feed import SHANGHAI
from stock_predict_mailer.control.orchestrator import Orchestrator
from stock_predict_mailer.core import write_json
from test_control import Fixture


class MarketContextTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.fixture = Fixture()
        self.addCleanup(self.fixture.close)
        self.store = self.fixture.store
        self.engine = Orchestrator(self.store)
        self.owner = self.engine.memory.create_owner()["owner"]
        self.prediction = {**MockPredictionAdapter().fetch(), "subject": "600519.SH"}
        self.raw = {"prediction": self.prediction, "market_subject": "SH600519", "complexity": "simple"}

    def prepare(self, **extra):
        return self.engine.prepare({**self.raw, **extra}, self.owner)

    def test_requires_installation_general_mode_and_matching_consent(self):
        with self.assertRaisesRegex(ServiceError, "未安装"):
            analysis_tools.freeze(self.store, self.owner, [market_context.TOOL], self.prepare())
        analysis_tools.install(self.store, self.owner, market_context.TOOL, True)
        for updates in ({"market_subject": None}, {"market_subject": "SZ000001"}, {"expert_id": "technical"}):
            with self.subTest(updates=updates), self.assertRaisesRegex(ServiceError, "本轮标的匹配"):
                analysis_tools.freeze(self.store, self.owner, [market_context.TOOL], self.prepare(**updates))
        frozen = analysis_tools.freeze(self.store, self.owner, [market_context.TOOL], self.prepare())
        self.assertEqual(list(frozen), [market_context.TOOL])
        write_json(self.store.root / "market.json", {"enabled": False})
        with self.assertRaisesRegex(ServiceError, "行情已停用"):
            analysis_tools.freeze(self.store, self.owner, [market_context.TOOL], self.prepare())

    def test_market_source_filters_before_close_at_the_prediction_time(self):
        cutoff = (utcnow().astimezone(SHANGHAI) - timedelta(days=2)).replace(hour=14, minute=59, second=0, microsecond=0)
        dates = [(cutoff.date() + timedelta(days=offset)).isoformat() for offset in (-2, -1, 0, 1)]
        adapter = SimpleNamespace(manifest=SimpleNamespace(capabilities=["candles", "bars"], label="本地市场"),
                                  candles=Mock(), bars=Mock(return_value=[
                                      {"at": dates[0], "close": 99}, {"at": dates[1], "close": 100},
                                      {"at": dates[2], "close": 101}, {"at": dates[3], "close": 9999},
                                  ]))
        write_json(self.store.root / "market.json", {"sources": ["fixture_market"]})
        with patch.object(workflow_stock.registry, "resolve", return_value=adapter) as registry:
            early = workflow_stock.daily_bars(self.store.root, "sh600519", 2, as_of=cutoff)
            closed = workflow_stock.daily_bars(self.store.root, "sh600519", 2, as_of=cutoff + timedelta(minutes=1))
        adapter.candles.assert_not_called()
        for call, day in zip(adapter.bars.call_args_list, [cutoff.date() - timedelta(days=1), cutoff.date()], strict=True):
            self.assertEqual(call.args[:3], ("sh600519", day - timedelta(days=59), day))
        self.assertEqual(registry.call_args.args, ("fixture_market", "market_source"))
        self.assertEqual(early["closes"], [(dates[0], 99), (dates[1], 100)])
        self.assertEqual(closed["closes"][-1], (dates[2], 101))

    async def test_uninstall_and_market_shutdown_recheck_before_outbound_request(self):
        for action, reason in (("uninstall", "PERMISSION_DENIED"), ("shutdown", "MARKET_DISABLED")):
            with self.subTest(action=action):
                analysis_tools.install(self.store, self.owner, market_context.TOOL, True)
                request = self.prepare()
                request["_owner"] = self.owner
                request["_installed_tools"] = analysis_tools.freeze(self.store, self.owner, [market_context.TOOL], request)
                if action == "uninstall":
                    analysis_tools.install(self.store, self.owner, market_context.TOOL, False)
                else:
                    write_json(self.store.root / "market.json", {"enabled": False})
                with patch.object(workflow_stock, "daily_bars") as provider:
                    record = await self.engine.execute(action, request)
                provider.assert_not_called()
                self.assertEqual(record["status"]["state"], "completed")
                activity, = analysis_tools.attach_activity(self.store, record)["metadata"]["tool_activity"]
                self.assertEqual((activity["status"], activity["attempts"], activity["code"]),
                                 ("before_dispatch_failed", 0, reason))

    async def test_no_available_prices_degrades_and_preserves_the_input(self):
        analysis_tools.install(self.store, self.owner, market_context.TOOL, True)
        request = self.prepare()
        request["_owner"] = self.owner
        request["_installed_tools"] = analysis_tools.freeze(self.store, self.owner, [market_context.TOOL], request)
        with patch.object(workflow_stock, "daily_bars", return_value={"status": "unavailable"}) as provider:
            record = await self.engine.execute("no-prices", request)
        provider.assert_called_once()
        self.assertEqual(provider.call_args.args[1], "sh600519")
        self.assertLessEqual(provider.call_args.kwargs["as_of"], utcnow())
        self.assertEqual(record["status"]["state"], "completed")
        result = record["artifacts"][0]["parts"][0]["data"]["analysis"]
        self.assertEqual(result["prediction"]["prediction_id"], self.prediction["prediction_id"])
        self.assertEqual(result["facts"], [])
        self.assertEqual(result["tool_receipts"][0]["status"], "empty")

    async def test_market_facts_are_kept_out_of_legacy_conversation_checkpoint(self):
        cid = self.engine.memory.new(self.owner)["id"]
        analysis_tools.install(self.store, self.owner, market_context.TOOL, True)
        request = self.prepare(conversation_id=cid)
        request["_owner"] = self.owner
        request["_installed_tools"] = analysis_tools.freeze(self.store, self.owner, [market_context.TOOL], request)
        settings = self.store.settings()
        settings["agents"]["main"]["tools"] = ["fixture:read"]
        day = utcnow().astimezone(SHANGHAI).date()
        raw = {"status": "ok", "source": "本地市场", "closes": [
            ((day - timedelta(days=2)).isoformat(), 101), ((day - timedelta(days=1)).isoformat(), 102),
        ]}
        with (patch.object(self.engine, "collect", side_effect=lambda _p, facts, series, *_args, **_kwargs: (facts, series)),
              patch.object(workflow_stock, "daily_bars", return_value=raw) as provider):
            record = await self.engine.execute("market-checkpoint", request, frozen_settings=settings)
        provider.assert_called_once()
        self.assertEqual(record["status"]["state"], "completed")
        self.assertEqual(record["artifacts"][0]["parts"][0]["data"]["analysis"]["tool_receipts"][0]["status"], "returned")
        self.assertNotIn("facts", self.engine.memory.state(self.owner, cid)["checkpoint"])
