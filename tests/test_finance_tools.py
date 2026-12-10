"""Read-only financial tools use observed prices and as-of, owner-scoped archives."""
import asyncio
import unittest
from datetime import timedelta
from math import log, sqrt
from unittest.mock import patch

from stock_predict_mailer.agent_service.contracts import utcnow
from stock_predict_mailer.agent_service.forecast_archive import ForecastArchive
from stock_predict_mailer.control import analysis_tools, finance_tools
from stock_predict_mailer.control.memory import Memory
from stock_predict_mailer.control.orchestrator import Orchestrator
from stock_predict_mailer.core import write_json
from test_control import Fixture
from test_forecast_tasks import inputs


class FinanceToolTests(unittest.TestCase):
    def setUp(self):
        self.fixture = Fixture()
        self.addCleanup(self.fixture.close)
        self.store = self.fixture.store
        memory = Memory(self.store)
        self.owner = memory.create_owner()["owner"]
        self.other = memory.create_owner()["owner"]
        self.cutoff = utcnow() - timedelta(minutes=1)
        self.request = {"_owner": self.owner, "_mode": "standard", "prediction": {
            "subject": "DEMO.SZ", "generated_at": self.cutoff.isoformat(), "synthetic": True,
        }}

    def test_price_calculations_use_only_available_positive_observations(self):
        series = {"unit": "CNY", "series": {"observed": {"source": "样例历史行情", "points": [
            {"at": (self.cutoff + timedelta(minutes=index - 5)).isoformat(), "value": value}
            for index, value in enumerate([100, 110, 99, 120, 105, -1, 999])
        ]}}}
        performance = finance_tools.observations(self.store, self.request, finance_tools.PERFORMANCE, series)
        self.assertEqual(performance["status"], "returned")
        values = [fact["value"] for fact in performance["data"]["facts"]]
        self.assertEqual(values, [5, 12.5])
        self.assertEqual(performance["as_of"], (self.cutoff - timedelta(minutes=1)).isoformat())
        averages = finance_tools.observations(self.store, self.request, finance_tools.AVERAGES, series)
        self.assertEqual([fact["value"] for fact in averages["data"]["facts"]], [120, 99, 106.8])
        empty = finance_tools.observations(self.store, self.request, finance_tools.AVERAGES, None)
        self.assertEqual((empty["status"], empty["data"]["facts"]), ("empty", []))

    def test_volatility_uses_observed_intervals_and_reports_small_samples(self):
        prices = [100, 110, 99, 10000]
        points = [{"at": (self.cutoff + timedelta(minutes=offset)).isoformat(), "value": price}
                  for offset, price in zip((-60, -10, 0, 1), prices, strict=True)]
        observed = {"source": "本地合成收盘行情", "points": points}
        series = {"unit": "CNY", "series": {"observed": observed}}
        request = {**self.request, "_market_context_synthetic": False}
        result = finance_tools.observations(self.store, request, finance_tools.VOLATILITY, series)
        facts = {fact["id"].split(":")[-1]: fact["value"] for fact in result["data"]["facts"]}
        expected = (log(1.1) - log(.9)) * 100 / sqrt(2)
        self.assertEqual(facts, {"sample": 2, "decline_share": 50, "volatility": round(expected, 6)})
        self.assertEqual(result["as_of"], self.cutoff.isoformat())
        self.assertFalse(result["synthetic"])
        observed["points"] = points[:2]
        partial = finance_tools.observations(self.store, request, finance_tools.VOLATILITY, series)
        self.assertEqual([fact["value"] for fact in partial["data"]["facts"]], [1, 0])
        observed["points"] = points[:1]
        self.assertEqual(finance_tools.observations(self.store, request, finance_tools.VOLATILITY, series)["status"], "empty")

    def put_task(self, owner, tid, key, *, when=None, mode="standard", synthetic=True, subject="DEMO.SZ"):
        task = {"id": tid, "status": {"state": "completed", "timestamp": (when or self.cutoff).isoformat()},
                "metadata": {"mode": mode, "request": {"subject": subject, "synthetic": synthetic}},
                "artifacts": [{"parts": [{"data": {"analysis": {"forecast_evidence": {"forecast_id": key}}}}]}]}
        self.store.task(tid, task)
        if owner:
            Memory(self.store).bind_child(owner, "", tid)

    def archived(self, predicted, definition, truth, archive, *, suffix, evaluated_at=None):
        generated = self.cutoff - timedelta(hours=3)
        target = generated + timedelta(hours=predicted["horizon"]["value"])
        p = {**predicted, "prediction_id": suffix, "generated_at": generated.isoformat(),
             "valid_until": (generated + timedelta(minutes=30)).isoformat()}
        d = {**definition, "target_at": target.isoformat(), "reference": {**definition["reference"],
             "observed_at": generated.isoformat(), "available_at": generated.isoformat()}}
        record = archive.register(p, d, now=generated)["record"]
        actual = {"schema_version": "1", "subject": p["subject"], "metric": d["metric"], "unit": d["unit"],
                  "value": truth, "observed_at": target.isoformat(), "available_at": target.isoformat(),
                  "source": "样例观测", "synthetic": True}
        archive.evaluate(record["forecast_id"], actual, now=evaluated_at or target + timedelta(minutes=1))
        return record["forecast_id"]

    def test_history_deduplicates_and_filters_owner_mode_subject_and_cutoff(self):
        predicted, definition = inputs()
        archive = ForecastArchive(self.fixture.root)
        # Persist real validated fixture data without requiring NTFS hardlinks.
        with patch.object(archive, "_publish", side_effect=write_json):
            own = self.archived(predicted, definition, 112, archive, suffix="owned")
            unrelated = self.archived(predicted, definition, 90, archive, suffix="unrelated")
        before_evaluation = self.cutoff - timedelta(hours=2, minutes=10)
        self.put_task(self.owner, "own", own, when=before_evaluation)
        self.put_task(self.owner, "duplicate", own, when=before_evaluation)
        self.put_task(self.other, "foreign", unrelated)
        self.put_task(None, "legacy", unrelated)
        self.put_task(self.owner, "professional", unrelated, mode="professional")
        self.put_task(self.owner, "later", unrelated, when=self.cutoff + timedelta(seconds=1))
        self.put_task(self.owner, "different-subject", unrelated, subject="OTHER.SZ")
        self.put_task(self.owner, "different-origin", unrelated, synthetic=False)
        archived = finance_tools.observations(self.store, self.request, finance_tools.ARCHIVE, None)
        self.assertEqual([item["value"] for item in archived["data"]["facts"] if item["id"].endswith(":count")], [1])
        evaluations = finance_tools.observations(self.store, self.request, finance_tools.EVALUATIONS, None)
        self.assertEqual([item["value"] for item in evaluations["data"]["facts"]], [1, 1, 100])
        self.assertLessEqual(evaluations["as_of"], self.cutoff.isoformat())
        earlier = {**self.request, "prediction": {**self.request["prediction"], "generated_at": before_evaluation.isoformat()}}
        self.assertEqual(finance_tools.observations(self.store, earlier, finance_tools.ARCHIVE, None)["status"], "returned")
        self.assertEqual(finance_tools.observations(self.store, earlier, finance_tools.EVALUATIONS, None)["status"], "empty")
        unidentified = {**self.request, "_owner": Memory(self.store).create_owner()["owner"]}
        self.assertEqual(finance_tools.observations(self.store, unidentified, finance_tools.ARCHIVE, None)["status"], "empty")

    def test_installation_is_independent_per_tool_and_identity(self):
        other = analysis_tools.catalog(self.store, self.other)["tools"]
        self.assertFalse(any(item["installed"] for item in other))
        for binding in finance_tools.CATALOG:
            analysis_tools.install(self.store, self.owner, binding, True)
        self.assertEqual(set(analysis_tools.freeze(self.store, self.owner, list(finance_tools.CATALOG), self.request)),
                         set(finance_tools.CATALOG))
        self.assertFalse(any(item["installed"] for item in analysis_tools.catalog(self.store, self.other)["tools"]))

    def test_numeric_errors_keep_comparable_groups_and_as_of_visibility(self):
        predicted, definition = inputs()
        archive = ForecastArchive(self.fixture.root)
        with patch.object(archive, "_publish", side_effect=write_json):
            for label, p, d, value, at in (
                ("above", predicted, definition, 114, None),
                ("below", predicted, definition, 108, None),
                ("adjusted", predicted, {**definition, "metric": "close_adjusted"}, 150, self.cutoff - timedelta(minutes=4)),
                ("other-model", {**predicted, "model_version": "other"}, definition, 200, None),
                ("other-cycle", {**predicted, "horizon": {"value": 2, "unit": "hours"}}, definition, 200, None),
                ("other-unit", {**predicted, "value_unit": "USD"}, {**definition, "unit": "USD"}, 200, None),
                ("direction", {key: value for key, value in predicted.items() if key not in ("value", "value_unit")}, definition, 200, None),
                ("later", predicted, definition, 200, self.cutoff + timedelta(seconds=1)),
            ):
                key = self.archived(p, d, value, archive, suffix=label, evaluated_at=at)
                self.put_task(self.owner, label, key)
        p = {**predicted, "generated_at": self.cutoff.isoformat()}
        request = {**self.request, "prediction": p, "evaluation_definition": definition}

        def facts(result):
            return {fact["id"].split(":")[-1]: fact["value"] for fact in result["data"]["facts"]}

        explicit = finance_tools.observations(self.store, request, finance_tools.ERRORS, None)
        self.assertEqual(facts(explicit), {"metric": "close_unadjusted", "sample": 2, "mae": 3, "bias": 1})
        fallback = finance_tools.observations(self.store, {**request, "evaluation_definition": None}, finance_tools.ERRORS, None)
        self.assertEqual(facts(fallback), {"metric": "close_adjusted", "sample": 1, "mae": 40, "bias": 40})
        self.assertEqual(fallback["as_of"], (self.cutoff - timedelta(minutes=4)).isoformat())
        wrong = finance_tools.observations(self.store, {**request, "evaluation_definition": {**definition, "metric": "volume"}},
                                           finance_tools.ERRORS, None)
        self.assertEqual(wrong["status"], "empty")
        self.assertEqual(finance_tools.observations(self.store, {**request, "_owner": self.other}, finance_tools.ERRORS, None)["status"], "empty")

        engine = Orchestrator(self.store)
        analysis_tools.install(self.store, self.owner, finance_tools.ERRORS, True)
        prepared = engine.prepare({"prediction": p, "complexity": "simple"}, self.owner)
        prepared["_owner"] = self.owner
        prepared["_installed_tools"] = analysis_tools.freeze(self.store, self.owner, [finance_tools.ERRORS], prepared)
        task = asyncio.run(engine.execute("forecast-errors", prepared))
        self.assertEqual(task["status"]["state"], "completed")
        report = task["artifacts"][0]["parts"][0]["data"]["analysis"]
        receipt, = report["tool_receipts"]
        self.assertEqual((receipt["binding"], receipt["status"], len(receipt["evidence_ids"])), (finance_tools.ERRORS, "returned", 4))
        self.assertEqual(facts({"data": report})["mae"], 40)
