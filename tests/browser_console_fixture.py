"""Disposable loopback console for gstack browser checks; never calls a real model.

Run: uv run python tests/browser_console_fixture.py --port 8768
"""
from __future__ import annotations

import argparse
import asyncio
import json
import sys
import tempfile
import threading
from datetime import timedelta
from http.server import ThreadingHTTPServer
from pathlib import Path

from cryptography.fernet import Fernet

from stock_predict_mailer.agent_service.analysis import AnalysisAgent
from stock_predict_mailer.agent_service.contracts import utcnow
from stock_predict_mailer.agent_service.forecast_archive import ForecastArchive
from stock_predict_mailer.control.market_feed import MarketFeed
from stock_predict_mailer.control.orchestrator import a2a_task
from stock_predict_mailer.control.server import make_server
from test_cleaning_agent import RELATION, FakeCleaner, candidate
from test_knowledge_sources import SyntheticSources
from test_workflow_llm import Provider


def seed_forecasts(server):
    """Synthetic historical receipts for read-only browser state checks."""
    archive = ForecastArchive(server.engine.store.root)
    now = utcnow()
    for name, hours in (("pending", 0), ("due", 2), ("evaluated", 3)):
        generated = now - timedelta(hours=hours, minutes=1)
        p = {"schema_version": "1", "prediction_id": "browser-" + name, "subject": "DEMO.SZ", "generated_at": generated.isoformat(),
             "valid_until": (now + timedelta(hours=1)).isoformat(), "horizon": {"value": 1, "unit": "hours"},
             "model_version": "browser-synthetic", "synthetic": True, "direction": "up", "value": 110, "value_unit": "CNY"}
        d = {"schema_version": "1", "target_at": (generated + timedelta(hours=1)).isoformat(), "timezone": "Asia/Shanghai", "metric": "close_unadjusted",
             "unit": "CNY", "flat_tolerance": .1, "reference": {"value": 100, "observed_at": generated.isoformat(),
             "available_at": generated.isoformat(), "source": "<img src=x onerror=alert(1)>", "synthetic": True}}
        record = archive.register(p, d, now=generated + timedelta(seconds=10))["record"]
        analysis = AnalysisAgent().analyze(p, forecast_record=record)
        tid = "browser-" + name
        task = a2a_task(tid, "completed", result={"analysis": analysis, "children": [], "mail": None, "usage": {"calls": 0}})
        task.setdefault("metadata", {})["mode"] = "standard"
        server.engine.store.task(tid, task)
        if name == "evaluated":
            archive.evaluate(record["forecast_id"], {"schema_version": "1", "subject": p["subject"], "metric": d["metric"], "unit": d["unit"],
                "value": 112, "observed_at": d["target_at"], "available_at": d["target_at"], "source": "browser synthetic observation", "synthetic": True})


def seed_records(server):
    """Synthetic terminal rows for actual HTTP pagination checks, without running agents."""
    for index in range(70):
        tid = f"browser-record-{index:03d}"
        task = a2a_task(tid, "completed")
        task["metadata"] = {"request": {"subject": f"PAGE-{index:03d}", "direction": "up"}}
        server.engine.store.task(tid, task)


def start_agent_provider(server, port, prediction=False):
    provider = ThreadingHTTPServer(("127.0.0.1", port), Provider)
    provider.requests = []
    tool_call = {"content": None, "tool_calls": [{"id": "browser_call", "type": "function",
        "function": {"name": "tool_1", "arguments": '{"subject":"DEMO.SZ"}'}}]}
    provider.actions = [tool_call, "已读取演示资料（单节点）", tool_call, "已读取演示资料（完整流程）", tool_call]
    if prediction:
        receipt = json.dumps({"conclusion_codes": ["MODEL_UP"], "evidence_ids": ["prediction:browser-agent-prediction"],
                              "uncertainty_codes": [], "delegate_roles": []})
        provider.actions = [tool_call, receipt, tool_call, receipt]
    worker = threading.Thread(target=provider.serve_forever, daemon=True)
    worker.start()
    model = server.store.put("models", {"name": "deepseek-v4-flash", "provider": "openai_compatible",
                                "model": "deepseek-v4-flash", "base_url": f"http://127.0.0.1:{port}/v1",
                                "api_key": "browser-agent-fixture", "input_usd_per_million": 0, "output_usd_per_million": 0,
                                "supported_parameters": ["temperature", "max_tokens", "top_p"],
                                "workflow_capabilities": ["tool_calls"]})
    mcp = server.store.put("mcp", {"name": "演示资料", "transport": "stdio", "command": sys.executable,
                                  "args": ["-m", "stock_predict_mailer.control.mock_services"],
                                  "allowed_tools": ["get_context"], "effects": {"get_context": "read"}})
    settings = server.store.settings()
    if prediction:
        settings["default_model_id"] = model["id"]
    settings["agents"]["main"]["tools"] = [mcp["id"] + ":get_context"]
    server.store.save_settings(settings)
    return provider


def start_classifier_provider(server, port):
    provider = ThreadingHTTPServer(("127.0.0.1", port), Provider)
    provider.requests, provider.actions = [], []

    def reply(request):
        messages = request["messages"]
        cases = json.loads(messages[0]["content"].split("\nCategories: ", 1)[1].split("\n", 1)[0])
        user = json.loads(messages[-1]["content"])["text"]
        return json.dumps({"selected": cases[1 if "财报" in user else 0]["id"]})

    provider.reply = reply
    threading.Thread(target=provider.serve_forever, daemon=True).start()
    model = server.store.put("models", {"name": "deepseek-v4-flash", "provider": "openai_compatible",
                                "model": "deepseek-v4-flash", "base_url": f"http://127.0.0.1:{port}/v1",
                                "api_key": "browser-classifier-fixture", "input_usd_per_million": 0, "output_usd_per_million": 0,
                                "supported_parameters": ["temperature", "max_tokens", "top_p", "response_format"],
                                "workflow_capabilities": ["image_url"]})
    settings = server.store.settings()
    settings["default_model_id"] = model["id"]
    server.store.save_settings(settings)
    return provider


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8768)
    parser.add_argument("--forecast-fixtures", action="store_true")
    parser.add_argument("--record-fixtures", action="store_true")
    parser.add_argument("--knowledge-source-fixtures", action="store_true")
    parser.add_argument("--workflow-knowledge-fixtures", action="store_true")
    parser.add_argument("--llm-schema-port", type=int, help="Serve a deterministic OpenAI-compatible schema draft on loopback.")
    parser.add_argument("--agent-provider-port", type=int, help="Serve local Agent model and read-only MCP fixtures.")
    parser.add_argument("--agent-prediction", action="store_true", help="Return an Agent result with verified forecast evidence.")
    parser.add_argument("--classifier-provider-port", type=int, help="Serve a deterministic semantic classifier on loopback.")
    parser.add_argument("--mock-delay", type=float, default=0, help="Synthetic model latency in seconds, for cancellation checks (0–5).")
    args = parser.parse_args()
    if not 0 <= args.mock_delay <= 5:
        parser.error("--mock-delay must be between 0 and 5")
    stopped = threading.Event()
    schema_provider = None
    with tempfile.TemporaryDirectory(prefix="console-browser-") as folder:
        server = make_server(Path(folder), args.port, Fernet.generate_key(), MarketFeed(fetchers=()))
        if args.forecast_fixtures:
            seed_forecasts(server)
        if args.record_fixtures:
            seed_records(server)
        if args.knowledge_source_fixtures:
            server.knowledge_sources.adapter = SyntheticSources().adapter
        if args.workflow_knowledge_fixtures:
            knowledge = server.engine.knowledge
            owner = server.engine.memory.local_knowledge_owner()
            for label, filename, code in (("技术知识问答与文档解读", "runtime-guide.txt", "000001.SZ"),
                                          ("研究资料", "research-notes.txt", "600000.SH")):
                item = knowledge.create_library(owner, {"name": label})
                namespace = knowledge.library_owner(owner, item["id"])
                knowledge.profile(namespace, {**knowledge.profile(namespace), "retrieval": "lexical"})
                knowledge.upload(namespace, filename, f"Retriever sample market inventory receipt for {code}.".encode(),
                                 {"document_date": "2026-01-01", "available_date": "2026-01-05", "stock_codes": [code]})
                assert knowledge.process_one()["status"] == "ready"
        server.engine.knowledge.cleaner = FakeCleaner([candidate(RELATION, valid_from="2026-01-01")])
        if args.mock_delay:
            generate = server.engine.models.generate

            async def delayed(*params, **kwargs):
                await asyncio.sleep(args.mock_delay)
                return await generate(*params, **kwargs)

            server.engine.models.generate = delayed

        def worker():
            while not stopped.wait(.1):
                server.engine.knowledge.process_one()

        thread = threading.Thread(target=worker, daemon=True)
        thread.start()
        if args.llm_schema_port:
            schema_provider = ThreadingHTTPServer(("127.0.0.1", args.llm_schema_port), Provider)
            schema_provider.requests = []
            schema_provider.actions = [json.dumps({"type": "object", "properties": {
                "market_state": {"type": "string", "enum": ["open", "closed"]}}, "required": ["market_state"]}),
                "检查需求并给出可验证的步骤。"]
            threading.Thread(target=schema_provider.serve_forever, daemon=True).start()
        agent_provider = start_agent_provider(server, args.agent_provider_port, args.agent_prediction) if args.agent_provider_port else None
        classifier_provider = start_classifier_provider(server, args.classifier_provider_port) if args.classifier_provider_port else None
        print(f"Disposable browser fixture: http://127.0.0.1:{args.port} (synthetic cleaner only)", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            stopped.set()
            thread.join(timeout=5)
            for task_id in list(server.engine.active):
                server.engine.cancel(task_id)
            server.server_close()
            if schema_provider:
                schema_provider.shutdown()
                schema_provider.server_close()
            if agent_provider:
                agent_provider.shutdown()
                agent_provider.server_close()
            if classifier_provider:
                classifier_provider.shutdown()
                classifier_provider.server_close()


if __name__ == "__main__":
    main()
