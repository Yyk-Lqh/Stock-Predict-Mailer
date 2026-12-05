"""Workflow graph contracts, actual routing, debug safety and frozen history."""
import asyncio
import json
import sqlite3
import sys
import tempfile
import threading
import time
import unittest
from copy import deepcopy
from pathlib import Path
from unittest.mock import patch

from cryptography.fernet import Fernet

from stock_predict_mailer.agent_service.adapters import MockContextAdapter, MockPredictionAdapter
from stock_predict_mailer.agent_service.contracts import ServiceError
from stock_predict_mailer.control.forecast_views import detail as forecast_detail
from stock_predict_mailer.control.orchestrator import Orchestrator, a2a_task
from stock_predict_mailer.control.store import Store
from stock_predict_mailer.control.workflow import catalog, freeze
from stock_predict_mailer.control.workflow_database import DEFAULTS, discover, inspect, query
from stock_predict_mailer.control.workflow_runtime import preview
from stock_predict_mailer.control.workflow_tools import authorized_mcp, call
from test_forecast_tasks import inputs as forecast_inputs


def graph():
    kinds = ("input", "validation", "retrieval", "analysis", "chart", "report", "delivery")
    keys = ("input", "validate", "mcp", "main", "charts", "report", "mail")
    nodes = [{"id": key, "data": {"type": kind, "label": key, "config": {},
                                 "failurePolicy": "degrade" if kind == "analysis" else "stop"}}
             for key, kind in zip(keys, kinds, strict=True)]
    edges = [{"source": a, "target": b, "condition": "always"} for a, b in zip(keys[:-1], keys[1:], strict=True)]
    edges[-3]["condition"] = "has_facts"
    edges += [{"source": "main", "target": "report", "condition": "no_facts"}]
    return {"version": 2, "nodes": nodes, "edges": edges}


class WorkflowTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.store = Store(Path(temp.name), Fernet.generate_key())
        self.engine = Orchestrator(self.store)
        self.model = self.store.put("models", {"name": "Mock"})
        settings = self.store.settings()
        settings["default_model_id"] = self.model["id"]
        self.store.save_settings(settings)

    def request(self, key="first", *, value=None, **kwargs):
        return {"prediction": MockPredictionAdapter().fetch(), "reasoning_effort": "high",
                "workflow": {"mode": "custom", "key": key, "graph": value or graph()}, **kwargs}

    def terminal(self, tid):
        for _ in range(480):
            task = self.store.task(tid)
            if task["status"]["state"] not in ("working", "submitted") and tid not in self.engine.active:
                return task
            time.sleep(.025)
        self.fail(f"Task timed out: {task['status']}; events: {[(e.get('step'), e.get('status')) for e in self.store.events(tid)]}")

    def test_worker_start_failure_leaves_a_retryable_receipt(self):
        request = self.request("startup-error")
        with patch("threading.Thread.start", side_effect=RuntimeError("can't start new thread")):
            failed = self.engine.submit(request)
        self.assertEqual(failed["status"]["state"], "failed")
        self.assertEqual(failed["metadata"]["error"]["code"], "TASK_START_FAILED")
        self.assertTrue(failed["metadata"]["error"]["retryable"])
        self.assertNotIn(failed["id"], self.engine.active)
        self.assertEqual(self.engine.submit(request), failed)
        retried = self.engine.submit(self.request("startup-retry"))
        self.assertNotEqual(retried["id"], failed["id"])
        self.assertEqual(self.terminal(retried["id"])["status"]["state"], "completed")

    def test_system_default_uses_real_anchor_and_skips_optional_steps(self):
        request = self.request()
        request["workflow"] = {"mode": "system", "key": "system"}
        task = self.terminal(self.engine.submit(request)["id"])
        self.assertEqual(task["status"]["state"], "completed", task.get("metadata"))
        metadata = task["metadata"]["workflow"]
        self.assertEqual(metadata["graph"], catalog()["system"])
        events = self.store.events(task["id"])
        completed = [event["step"] for event in events if event["kind"] == "step" and event["status"] == "completed"]
        self.assertEqual(completed, ["input", "validate", "main", "charts", "report"])
        self.assertNotIn("mail", [step["id"] for step in next(event for event in events if event["kind"] == "plan")["steps"]])

    def test_canceled_workflow_ignores_a_late_worker_error(self):
        entered = threading.Event()

        async def analysis(*args):
            entered.set()
            try:
                await asyncio.sleep(10)
            except asyncio.CancelledError:
                raise ServiceError("MODEL_CONNECTION", "模型连接已断开") from None

        request = self.request()
        request["workflow"] = {"mode": "system", "key": "cancel-late-error"}
        with patch.object(self.engine, "analyze", side_effect=analysis):
            tid = self.engine.submit(request)["id"]
            self.assertTrue(entered.wait(5))
            canceled = self.engine.cancel(tid)
            self.assertEqual(canceled["status"]["state"], "canceled")
            self.assertEqual(self.terminal(tid), canceled)

    def test_conditional_branch_changes_execution_and_version(self):
        request = self.request()
        tid = self.engine.submit(request)["id"]
        same = self.engine.submit(deepcopy(request))
        self.assertEqual(same["id"], tid)
        first = self.terminal(tid)
        self.assertEqual(first["status"]["state"], "completed", first.get("metadata"))
        events = self.store.events(tid)
        self.assertIn(("charts", "skipped"), [(e.get("step"), e.get("status")) for e in events])
        self.assertIn(["main"], [event["selected"] for event in events if event["kind"] == "branch" and event["step"] == "report"])
        changed = deepcopy(request)
        changed["workflow"]["graph"]["edges"][-4]["condition"] = "always"
        with self.assertRaisesRegex(ServiceError, "提交标识"):
            self.engine.submit(changed)
        changed["workflow"]["key"] = "second"
        for edge in changed["workflow"]["graph"]["edges"]:
            if edge["target"] == "charts":
                edge["condition"] = "no_facts"
            if edge["source"] == "main" and edge["target"] == "report":
                edge["condition"] = "has_facts"
        second = self.terminal(self.engine.submit(changed)["id"])
        self.assertEqual(second["status"]["state"], "completed", second.get("metadata"))
        self.assertNotEqual(first["metadata"]["workflow"]["version"], second["metadata"]["workflow"]["version"])
        events = self.store.events(second["id"])
        self.assertIn(["charts"], [event["selected"] for event in events if event["kind"] == "branch" and event["step"] == "report"])
        result = next(event for event in events if event["kind"] == "node_result" and event["step"] == "charts")
        self.assertEqual(result["summary"]["charts"], 0)
        self.assertEqual(self.store.task(tid)["metadata"]["workflow"]["graph"], first["metadata"]["workflow"]["graph"])

    def test_rejects_invalid_graph_and_reports_preflight(self):
        def mutate_edge(data):
            data["edges"].append({"source": "validate", "target": "report"})

        for mutate in (
            mutate_edge,
            lambda data: data["edges"].append({"source": "mcp", "target": "mcp"}),
            lambda data: data["edges"].append(deepcopy(data["edges"][0])),
            lambda data: data["edges"].pop(0),
            lambda data: data["nodes"][2]["data"].update(type="trained"),
            lambda data: data["nodes"][2]["data"].update(config={"api_key": "never persist"}),
        ):
            value = graph()
            mutate(value)
            with self.subTest(graph=value), self.assertRaises(ServiceError):
                self.engine.submit(self.request(value=value))
        with self.store.db() as con:
            self.assertEqual(con.execute("SELECT count(*) FROM tasks").fetchone()[0], 0)
        request = self.request()
        spec = freeze(request["workflow"], self.engine, self.store.settings())
        prepared = self.engine.prepare({key: val for key, val in request.items() if key != "workflow"})
        self.assertIn("conditional", {node["state"] for node in preview(spec, prepared, self.store.settings())["nodes"]})

    def test_renderer_config_is_frozen_and_checked_against_node_kind(self):
        value = graph()
        chart, report = value["nodes"][4:6]
        chart["data"]["config"]["renderer"] = "chart_bar"
        report["data"]["config"]["renderer"] = "report_dashboard"
        workflow = self.request(value=value)["workflow"]
        spec = freeze(workflow, self.engine, self.store.settings())
        self.assertEqual(spec["graph"]["nodes"][4]["data"]["config"], {"renderer": "chart_bar"})
        self.assertEqual(spec["graph"]["nodes"][5]["data"]["config"], {"renderer": "report_dashboard"})
        for invalid in ("chart_bar", "report_text", "missing"):
            report["data"]["config"]["renderer"] = invalid
            with self.subTest(renderer=invalid), self.assertRaisesRegex(ServiceError, "内置渲染插件"):
                freeze(workflow, self.engine, self.store.settings())

    def test_registered_workflow_renderers_reach_the_saved_report(self):
        context = MockContextAdapter().fetch()
        chart_data = context.pop("chart_data")
        variants = (
            ("chart_line", "report_html", "预测分析报告"),
            ("chart_bar", "report_dashboard", "分析概览"),
            ("chart_line", "report_evidence", "来源核对"),
        )
        nodes = catalog()["nodes"]
        self.assertEqual({chart for chart, _, _ in variants}, set(nodes["chart"]["options"]))
        self.assertEqual({report for _, report, _ in variants}, set(nodes["report"]["options"]))
        for chart_renderer, report_renderer, title in variants:
            with self.subTest(chart=chart_renderer, report=report_renderer):
                value = graph()
                chart, report = value["nodes"][4:6]
                chart["data"]["config"]["renderer"] = chart_renderer
                report["data"]["config"]["renderer"] = report_renderer
                task = self.terminal(self.engine.submit(self.request(report_renderer, value=value, context=context,
                                                                     chart_data=chart_data))["id"])
                self.assertEqual(task["status"]["state"], "completed", task.get("metadata"))
                result = task["artifacts"][0]["parts"][0]["data"]
                rendered = result["analysis"]
                self.assertEqual(rendered["report_renderer"], report_renderer)
                self.assertTrue(rendered["charts"])
                self.assertTrue(all(item["renderer"] == chart_renderer for item in rendered["charts"]))
                self.assertEqual(rendered["charts"][0]["series"]["observed"], chart_data["series"]["observed"])
                path = Path(result["report_path"])
                html = path.read_text(encoding="utf-8")
                self.assertIn(f"<title>{title}</title>", html)
                events = self.store.events(task["id"])
                svg = next(event["svg"] for event in events if event["kind"] == "chart" and event["step"] == chart["id"])
                self.assertIn(svg, html)
                self.assertEqual("<polyline" in svg, chart_renderer == "chart_line")
                provenance = json.loads(path.with_name("renderers.json").read_text(encoding="utf-8"))
                self.assertEqual(provenance["renderers"][1]["id"], report_renderer)

    def test_prediction_delivery_events_use_the_executed_node_id(self):
        recipients = ["first@example.invalid", "second@example.invalid"]
        settings = self.store.settings()
        settings["mail"].update(transport="file", recipient_allowlist=recipients, allow_synthetic=True)
        self.store.save_settings(settings)
        value = graph()
        key = "deliver-report"
        value["nodes"][-1]["id"] = value["edges"][-2]["target"] = key
        request = self.request("custom-delivery", value=value, notify=True, recipients=recipients)
        task = self.terminal(self.engine.submit(request)["id"])
        self.assertEqual(task["status"]["state"], "completed", task.get("metadata"))
        receipt = task["artifacts"][0]["parts"][0]["data"]["mail"]
        self.assertEqual(receipt["status"], "simulated")
        self.assertEqual([delivery["recipient"] for delivery in receipt["deliveries"]], recipients)
        events = self.store.events(task["id"])
        self.assertEqual([(event["step"], event["recipient"], event["status"]) for event in events if event["kind"] == "mail_recipient"],
                         [(key, recipient, "simulated") for recipient in recipients])
        self.assertEqual([(event["step"], event["status"]) for event in events if event["kind"] == "mail"], [(key, "simulated")])
        self.assertEqual(self.engine.submit(request)["id"], task["id"])
        self.assertEqual(len(list((self.store.root / "sent").glob("*.eml"))), 2)

        request = self.request("custom-delivery-failed", value=value, notify=True, recipient=recipients[0])
        with patch.object(self.engine, "notify_many", side_effect=ServiceError("MAIL_BUSY", "投递正在执行")):
            failed = self.terminal(self.engine.submit(request)["id"])
        self.assertEqual(failed["status"]["state"], "failed")
        self.assertEqual(failed["metadata"]["error"]["code"], "MAIL_BUSY")
        events = self.store.events(failed["id"])
        self.assertEqual([(event["step"], event["status"], event["code"]) for event in events if event["kind"] == "mail"],
                         [(key, "failed", "MAIL_BUSY")])
        self.assertEqual(len(list((self.store.root / "sent").glob("*.eml"))), 2)

    def test_debug_mcp_mail_and_cancel_are_visible_in_task_history(self):
        settings = self.store.settings()
        mcp = self.store.put("mcp", {"name": "Mock MCP", "transport": "stdio", "command": sys.executable,
                                    "args": ["-m", "stock_predict_mailer.control.mock_services"],
                                    "allowed_tools": ["get_context"], "effects": {"get_context": "read"}})
        settings["agents"]["main"]["tools"] = [mcp["id"] + ":get_context"]
        settings["mail"].update({"transport":"file", "recipient_allowlist":["qa@example.invalid"], "allow_synthetic":True})
        self.store.save_settings(settings)
        debug = self.request("debug")
        debug["workflow"]["debug"] = "mcp"
        task = self.terminal(self.engine.submit(debug)["id"])
        self.assertEqual(task["status"]["state"], "completed", task.get("metadata"))
        output = task["artifacts"][0]["parts"][0]["data"]
        self.assertEqual(output["summary"]["facts"], 1)
        self.assertTrue(output["workflow_debug"])
        self.assertFalse((self.store.root / "analysis").exists())

        request = self.request("mail", notify=True, recipient="qa@example.invalid")
        task = self.terminal(self.engine.submit(request)["id"])
        self.assertEqual(task["status"]["state"], "completed", task.get("metadata"))
        self.assertEqual(task["artifacts"][0]["parts"][0]["data"]["mail"]["status"], "simulated")
        self.assertTrue(list((self.store.root / "sent").glob("*.eml")))
        self.assertEqual(self.engine.submit(request)["id"], task["id"])

        async def model_wait(*args, **kwargs):
            await asyncio.sleep(20)

        async def no_tools(prediction, facts, series, *args, **kwargs):
            return facts, series

        with patch.object(self.engine, "collect", side_effect=no_tools), patch.object(
                self.engine.models, "generate", side_effect=model_wait):
            active = self.engine.submit(self.request("cancel"))["id"]
            for _ in range(200):
                if any(event.get("step") == "main" and event.get("status") == "running" for event in self.store.events(active)):
                    break
                time.sleep(.01)
            self.engine.cancel(active)
            canceled = self.terminal(active)
        self.assertEqual(canceled["status"]["state"], "canceled")
        self.assertTrue(any(event.get("step") == "main" and event.get("status") == "canceled" for event in self.store.events(active)))
        self.assertNotIn("token", json.dumps(canceled["metadata"]["workflow"]))

    def test_failing_node_retains_frozen_graph_and_locates_failure(self):
        value = graph()
        value["nodes"][3]["data"]["failurePolicy"] = "stop"

        async def fail(*args, **kwargs):
            await asyncio.sleep(.05)
            raise ServiceError("TEST_MODEL_FAILED", "模拟模型失败")

        with patch.object(self.engine.models, "generate", side_effect=fail):
            tid = self.engine.submit(self.request("failed", value=value))["id"]
            value["nodes"][3]["data"].update(label="edited after submission", config={"model": "changed"})
            task = self.terminal(tid)
        self.assertEqual(task["status"]["state"], "failed")
        self.assertEqual(task["metadata"]["error"]["code"], "TEST_MODEL_FAILED")
        saved = task["metadata"]["workflow"]["graph"]["nodes"][3]["data"]
        self.assertEqual((saved["label"], saved["config"]), ("main", {}))
        events = self.store.events(tid)
        event = next(e for e in events if e.get("step") == "main" and e.get("status") == "failed")
        self.assertGreaterEqual(event["duration_ms"], 0)
        self.assertFalse(any(e.get("step") == "report" for e in events))

    def test_forecast_receipt_survives_downstream_failure_and_reuses_archive(self):
        value = graph()
        value["nodes"].append({"id": "archive", "data": {"type": "forecast", "label": "预测归档"}})
        value["nodes"][3]["data"]["failurePolicy"] = "stop"
        value["edges"][1]["target"] = "archive"
        value["edges"].append({"source": "archive", "target": "mcp"})
        prediction, evaluation = forecast_inputs()
        request = self.request("archive-failed", value=value, prediction=prediction, evaluation_definition=evaluation)
        with patch.object(self.engine.models, "generate", side_effect=ServiceError("TEST_MODEL_FAILED", "模拟模型失败")):
            first = self.terminal(self.engine.submit(request)["id"])
        self.assertEqual(first["status"]["state"], "failed")
        self.assertEqual(first["metadata"]["error"]["code"], "TEST_MODEL_FAILED")
        events = self.store.events(first["id"])
        receipt = next(event for event in events if event["kind"] == "forecast")
        self.assertEqual(receipt["step"], "archive")
        self.assertTrue(receipt["created"])
        detail = forecast_detail(self.store, first["id"])
        self.assertEqual(detail["record"]["forecast_id"], receipt["forecast_id"])
        self.assertEqual(self.engine.submit(request)["id"], first["id"])

        request["workflow"]["key"] = "archive-retry"
        second = self.terminal(self.engine.submit(request)["id"])
        self.assertEqual(second["status"]["state"], "completed", second.get("metadata"))
        summary = next(event["summary"] for event in self.store.events(second["id"])
                       if event["kind"] == "node_result" and event["step"] == "archive")
        self.assertEqual(summary, {"forecast_id": receipt["forecast_id"], "created": False})

        request["workflow"].update(key="archive-debug", debug="report")
        debug = self.terminal(self.engine.submit(request)["id"])
        self.assertEqual(debug["status"]["state"], "completed", debug.get("metadata"))
        self.assertTrue(any(event.get("step") == "archive" and event.get("status") == "skipped"
                            for event in self.store.events(debug["id"])))
        self.assertFalse(any(event["kind"] == "forecast" for event in self.store.events(debug["id"])))

    def test_merge_accepts_the_same_forecast_from_two_archives(self):
        kinds = {"input": "input", "validate": "validation", "archive-a": "forecast", "archive-b": "forecast",
                 "main-a": "analysis", "main-b": "analysis", "merge": "merge", "report": "report"}
        links = [("input", "validate"), ("validate", "archive-a"), ("validate", "archive-b"),
                 ("archive-a", "main-a"), ("archive-b", "main-b"), ("main-a", "merge"), ("main-b", "merge"), ("merge", "report")]
        value = {"version": 2, "nodes": [{"id": key, "data": {"type": kind, "label": key}} for key, kind in kinds.items()],
                 "edges": [{"source": start, "target": end} for start, end in links]}
        prediction, evaluation = forecast_inputs()
        task = self.terminal(self.engine.submit(self.request("merge-archive", value=value, prediction=prediction,
                                                             evaluation_definition=evaluation))["id"])
        self.assertEqual(task["status"]["state"], "completed", task.get("metadata"))
        events = self.store.events(task["id"])
        receipts = [event for event in events if event["kind"] == "forecast"]
        self.assertEqual([(event["step"], event["created"]) for event in receipts], [("archive-a", True), ("archive-b", False)])
        selected = next(event["selected"] for event in events if event["kind"] == "branch" and event["step"] == "merge")
        self.assertEqual(selected, ["main-a", "main-b"])
        result = task["artifacts"][0]["parts"][0]["data"]
        self.assertEqual(result["analysis"]["forecast_evidence"]["forecast_id"], receipts[0]["forecast_id"])

    def test_database_options_filter_history_and_allow_single_node_debug(self):
        subject = self.request()["prediction"]["subject"]
        for tid, symbol, forecast in (("open", subject, None), ("private", subject, "private-id"),
                                      ("archived", subject, "forecast-id"), ("other", "OTHER", None)):
            analysis = {"forecast_evidence": {"forecast_id": forecast}}
            self.store.task(tid, a2a_task(tid, "completed", mode="professional", brief={"subject": symbol, "synthetic": True},
                                          result={"analysis": analysis}))
        self.engine.memory.bind_child("another-owner", "another-conversation", "private")
        self.store.task("standard", a2a_task("standard", "completed", mode="standard", brief={"subject": subject},
                                             result={"analysis": {"forecast_evidence": {"forecast_id": "standard-id"}}}))
        value = graph()
        value["nodes"].append({"id": "db", "data": {"type": "database", "label": "数据库",
                                                   "config": {"query": "archived", "limit": 1, "include_fact": True}}})
        value["edges"][1]["target"] = "db"
        value["edges"].append({"source": "db", "target": "mcp"})
        debug = self.request("db-debug", value=value)
        debug["workflow"]["debug"] = "db"
        task = self.terminal(self.engine.submit(debug)["id"])
        self.assertEqual(task["status"]["state"], "completed")
        detail = task["artifacts"][0]["parts"][0]["data"]["summary"]
        self.assertEqual([row["task_id"] for row in detail["rows"]], ["archived"])
        self.assertFalse(detail["has_more"])
        result = query(self.store, {"prediction": {"subject": subject}, "_owner": "another-owner"},
                       {**DEFAULTS, "scope": "accessible", "limit": 2})
        self.assertEqual([row["task_id"] for row in result["rows"]], ["standard", "other"])
        self.assertTrue(result["has_more"])

        task = self.terminal(self.engine.submit(self.request("db-full", value=value))["id"])
        self.assertEqual(task["status"]["state"], "completed", task.get("metadata"))
        facts = task["artifacts"][0]["parts"][0]["data"]["analysis"]["facts"]
        self.assertEqual([(fact["name"], fact["value"]) for fact in facts], [("本地历史查询返回记录数", 1)])
        bad = deepcopy(value)
        bad["nodes"][-1]["data"]["config"]["limit"] = 31
        with self.assertRaisesRegex(ServiceError, "db ·"):
            self.engine.submit(self.request("db-invalid", value=bad))

    def test_database_node_connects_to_local_sqlite_in_read_only_mode(self):
        path = self.store.root / "market data.sqlite"
        request = self.request("sqlite-debug")
        subject = request["prediction"]["subject"]
        with sqlite3.connect(path) as db:
            db.execute('CREATE TABLE "daily ""quotes""" ("stock symbol" TEXT, payload TEXT)')
            db.executemany('INSERT INTO "daily ""quotes""" VALUES (?,?)',
                           [(subject, "fixture-private-value"), (subject.lower(), "fixture-private-value"), ("OTHER", "outside")])
            db.execute('CREATE VIEW quote_view AS SELECT * FROM "daily ""quotes"""')
        db.close()
        original = path.read_bytes()
        self.assertEqual(inspect(self.store, str(path))["tables"], ['daily "quotes"'])
        with self.assertRaises(ServiceError):
            inspect(self.store, str(self.store.db_path))
        missing = path.with_name("missing.sqlite")
        with self.assertRaises(ServiceError):
            inspect(self.store, str(missing))
        self.assertFalse(missing.exists())

        value = request["workflow"]["graph"]
        config = {"source": "sqlite", "path": str(path), "table": 'daily "quotes"', "symbol_column": "stock symbol",
                  "limit": 1, "include_fact": True}
        value["nodes"].append({"id": "db", "data": {"type": "database", "label": "数据库", "config": config}})
        value["edges"][1]["target"] = "db"
        value["edges"].append({"source": "db", "target": "mcp"})
        request["workflow"]["debug"] = "db"
        task = self.terminal(self.engine.submit(request)["id"])
        self.assertEqual(task["status"]["state"], "completed", task.get("metadata"))
        summary = task["artifacts"][0]["parts"][0]["data"]["summary"]
        self.assertEqual((summary["row_count"], summary["has_more"], summary["subject"]), (1, True, subject))
        self.assertNotIn("fixture-private-value", json.dumps(self.store.events(task["id"])))
        self.assertEqual(path.read_bytes(), original)
        bad = deepcopy(request)
        bad["workflow"]["key"] = "sqlite-bad-column"
        bad["workflow"]["graph"]["nodes"][-1]["data"]["config"]["symbol_column"] = "missing"
        with self.assertRaisesRegex(ServiceError, "db ·"):
            self.engine.submit(bad)

    def test_database_discovery_lists_only_sqlite_files_and_keeps_manual_paths_available(self):
        search = self.store.root / "samples"
        search.mkdir()
        nested = search / "nested"
        nested.mkdir()
        path = nested / "market data.sqlite"
        with sqlite3.connect(path) as db:
            db.execute("CREATE TABLE quotes(symbol TEXT)")
        db.close()
        (search / "schema.sql").write_text("CREATE TABLE quotes(symbol TEXT);", encoding="utf-8")
        (search / "fake.db").write_bytes(b"ordinary text")
        (search / "sqlite-without-extension").write_bytes(path.read_bytes())
        (search / ".private.sqlite").write_bytes(path.read_bytes())
        with patch("stock_predict_mailer.control.workflow_database._search_roots", return_value=(search, search, self.store.root)):
            found = discover(self.store)
        self.assertEqual(found, {"files": [{"name": path.name, "path": str(path.resolve())}], "truncated": False})
        self.assertEqual(inspect(self.store, str(search / "sqlite-without-extension"))["tables"], ["quotes"])

    def test_database_discovery_can_scan_external_directories_and_disks(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder).resolve()
            deep = root / "one" / "two" / "three" / "four" / "five"
            deep.mkdir(parents=True)
            path = deep / "external.db"
            with sqlite3.connect(path) as db:
                db.execute("CREATE TABLE quotes(symbol TEXT)")
            db.close()
            with patch("stock_predict_mailer.control.workflow_database._search_roots", return_value=(root,)):
                self.assertEqual(discover(self.store)["files"], [])
            with patch("stock_predict_mailer.control.workflow_database._disk_roots", return_value=(root,)):
                self.assertEqual(discover(self.store, scope="disks")["files"][0]["path"], str(path))
            self.assertEqual(discover(self.store, scope="directory", directory=str(root))["files"][0]["path"], str(path))
            with self.assertRaises(ServiceError):
                discover(self.store, scope="directory", directory="relative/path")

    def test_workflow_tool_catalog_debug_and_required_checks(self):
        options = catalog()["nodes"]["tool"]["options"]
        self.assertEqual(len(options), 5)
        request = self.request("tools")
        value = request["workflow"]["graph"]
        data = {"type": "tool", "label": "内置工具", "config": {"tool": "facts_audit"}}
        value["nodes"].append({"id": "tool", "data": data})
        value["edges"][1]["target"] = "tool"
        value["edges"].append({"source": "tool", "target": "mcp"})
        request["workflow"]["debug"] = "tool"
        task = self.terminal(self.engine.submit(request)["id"])
        self.assertEqual(task["status"]["state"], "completed")
        detail = task["artifacts"][0]["parts"][0]["data"]["summary"]
        self.assertEqual((detail["tool"], detail["count"], detail["ready"]), ("facts_audit", 0, False))
        request["workflow"]["key"] = "tool-required"
        data["config"]["required"] = True
        denied = self.terminal(self.engine.submit(request)["id"])
        self.assertEqual(denied["metadata"]["error"]["code"], "WORKFLOW_TOOL_NOT_READY")
        request["workflow"]["key"] = "unknown-tool"
        data["config"]["tool"] = "unknown"
        with self.assertRaisesRegex(ServiceError, "tool ·"):
            self.engine.submit(request)

        state = {"request": self.engine.prepare({"prediction": request["prediction"]}), "facts": [], "series": None}
        for tool in options:
            with self.subTest(tool=tool):
                self.assertEqual(call(self.engine, state, {"tool": tool, "required": False}, "tool")["tool"], tool)

    def test_each_builtin_tool_debug_records_verified_business_output(self):
        context = MockContextAdapter().fetch()
        prediction = {**MockPredictionAdapter().fetch(), "confidence": 0}
        recipient = "workflow-tools@example.invalid"
        settings = self.store.settings()
        settings["mail"].update(transport="file", recipient_allowlist=[recipient], allow_synthetic=True)
        self.store.save_settings(settings)
        self.store.task("archived", a2a_task("archived", "completed", mode="professional", brief={"subject": prediction["subject"]},
                                            result={"analysis": {"forecast_evidence": {"forecast_id": "tool-fixture"}}}))
        expected = {
            "prediction_check": ("confidence", 0),
            "facts_audit": ("sources", ["mock"]),
            "series_audit": ("unit", "CNY"),
            "forecast_history": ("row_count", 1),
            "mail_check": ("authorized", 1),
        }
        self.assertEqual(set(expected), set(catalog()["nodes"]["tool"]["options"]))
        for tool, (field, value) in expected.items():
            with self.subTest(tool=tool):
                workflow = graph()
                workflow["nodes"].append({"id": "tool", "data": {"type": "tool", "label": tool,
                                                                 "config": {"tool": tool, "required": True}}})
                workflow["edges"][1]["target"] = "tool"
                workflow["edges"].append({"source": "tool", "target": "mcp"})
                request = self.request(f"debug-{tool}", value=workflow, prediction=prediction,
                                       context={key: val for key, val in context.items() if key != "chart_data"},
                                       chart_data=context["chart_data"], notify=True, recipient=recipient)
                request["workflow"]["debug"] = "tool"
                task = self.terminal(self.engine.submit(request)["id"])
                self.assertEqual(task["status"]["state"], "completed", task.get("metadata"))
                result = task["artifacts"][0]["parts"][0]["data"]["summary"]
                self.assertEqual((result["tool"], result["ready"], result[field]), (tool, True, value))
                event = next(item for item in self.store.events(task["id"]) if item["kind"] == "node_result" and item["step"] == "tool")
                self.assertEqual(event["summary"], result)
        self.assertEqual(list((self.store.root / "sent").glob("*.eml")), [])

    def test_mcp_picker_exposes_only_main_role_enabled_read_tools(self):
        profile = self.store.put("mcp", {"name": "Fixture", "url": "http://127.0.0.1:9001/mcp",
                                         "allowed_tools": ["quotes", "mail", "other"],
                                         "effects": {"quotes": "read", "mail": "email", "other": "read"}})
        settings = self.store.settings()
        settings["agents"]["main"]["tools"] = [profile["id"] + ":quotes", profile["id"] + ":mail"]
        self.store.save_settings(settings)
        self.assertEqual(authorized_mcp(self.store), {profile["id"] + ":quotes": "Fixture · quotes"})

    def test_inherited_tools_skip_stale_grants_in_both_modes(self):
        profiles = [
            self.store.put("mcp", {"name": name, "url": "http://127.0.0.1:9001/mcp",
                                   "enabled": enabled, "allowed_tools": ["context"], "effects": {"context": effect}})
            for name, enabled, effect in (("停用", False, "read"), ("只读", True, "read"), ("邮件", True, "email"))
        ]
        configured = [profile["id"] + ":context" for profile in profiles]
        settings = self.store.settings()
        settings["agents"]["main"]["tools"] = configured
        self.store.save_settings(settings)
        p = MockPredictionAdapter().fetch()
        context = MockContextAdapter().fetch()
        with patch.object(self.engine.mcp, "call", return_value=context) as invoke:
            ordinary = self.engine.submit({"prediction": p})
            self.assertEqual(self.terminal(ordinary["id"])["status"]["state"], "completed")
            professional = self.engine.submit(self.request("inherit-active"))
            self.assertEqual(self.terminal(professional["id"])["status"]["state"], "completed")
        self.assertEqual([call.args[0] for call in invoke.call_args_list], [profiles[1]["id"]] * 2)
        self.assertEqual(self.store.settings()["agents"]["main"]["tools"], configured)
        with self.assertRaisesRegex(ServiceError, "失去只读授权"):
            self.engine.submit({"prediction": p, "tools": [configured[0]]})
        explicit = graph()
        explicit["nodes"][2]["data"]["config"]["binding"] = configured[2]
        with self.assertRaisesRegex(ServiceError, "主 Agent 未获|必须启用并授权为只读"):
            self.engine.submit(self.request("explicit-revoked", value=explicit))

    def test_context_tool_checks_live_role_after_discovery(self):
        profile = self.store.put("mcp", {"name": "Fixture", "url": "http://127.0.0.1:9001/mcp",
                                         "allowed_tools": ["quotes"], "effects": {"quotes": "read"}})
        settings = self.store.settings()
        settings["agents"]["main"]["tools"] = [profile["id"] + ":quotes"]
        self.store.save_settings(settings)
        sent = []

        async def during_discovery(*args, before_call, **kwargs):
            settings["agents"]["main"]["tools"] = []
            self.store.save_settings(settings)
            before_call()
            sent.append(args)

        with patch.object(self.engine.mcp, "call", side_effect=during_discovery):
            task = self.engine.submit({"prediction": MockPredictionAdapter().fetch()})
            self.assertEqual(self.terminal(task["id"])["status"]["state"], "completed")
        self.assertEqual(sent, [])
        self.assertTrue(any(event.get("code") == "PERMISSION_DENIED" for event in self.store.events(task["id"])))
