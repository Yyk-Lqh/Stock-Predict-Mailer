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
import time
from datetime import timedelta
from http.server import ThreadingHTTPServer
from pathlib import Path

from cryptography.fernet import Fernet

from stock_predict_mailer.agent_service.analysis import AnalysisAgent
from stock_predict_mailer.agent_service.contracts import ServiceError, utcnow
from stock_predict_mailer.agent_service.forecast_archive import ForecastArchive
from stock_predict_mailer.control.market_feed import MarketFeed
from stock_predict_mailer.control.models import response_usage
from stock_predict_mailer.control.orchestrator import a2a_task
from stock_predict_mailer.control.server import make_server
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


def seed_long_workflow_trace(store):
    append_event = store.append_event

    def append_with_trace(tid, event):
        if event.get("kind") == "plan" and any(step.get("id") == "polling-approval" for step in event.get("steps", ())):
            with store.db() as con:
                con.executemany("INSERT INTO task_events(task_id,body) VALUES (?,?)", (
                    (tid, json.dumps({"kind": "fixture_trace", "timestamp": event["timestamp"], "index": index}))
                    for index in range(310)
                ))
        append_event(tid, event)

    store.append_event = append_with_trace


def start_agent_provider(server, port, prediction=False, *, expert=False):
    provider = ThreadingHTTPServer(("127.0.0.1", port), Provider)
    provider.requests = []
    tool_call = {"content": None, "tool_calls": [{"id": "browser_call", "type": "function",
        "function": {"name": "tool_1", "arguments": '{"subject":"DEMO.SZ"}'}}]}
    provider.actions = [tool_call, "已读取演示资料（单节点）", tool_call, "已读取演示资料（完整流程）", tool_call]
    if prediction:
        receipt = json.dumps({"conclusion_codes": ["MODEL_UP"], "evidence_ids": ["prediction:browser-agent-prediction"],
                              "uncertainty_codes": [], "delegate_roles": []})
        provider.actions = [tool_call, receipt, tool_call, receipt]
    if expert:
        provider.actions = []

        def reply(payload):
            data = json.loads(payload["messages"][-1]["content"])["data"]
            if payload.get("tools") and not data.get("tool_evidence"):
                return {"content": None, "tool_calls": [{"id": "fixture-expert-context", "type": "function", "function": {
                    "name": "context_1", "arguments": json.dumps({"subject": data["prediction"]["subject"]}),
                }}]}
            selected = [data["allowed_evidence_ids"][0],
                        *(fact["id"] for fact in data.get("facts", [])[:1]),
                        *(item["citation_id"] for item in data.get("source_material", {}).get("results", [])[:1]),
                        *(item["id"] for item in data.get("tool_evidence", []) if item["status"] == "returned")]
            return json.dumps({"conclusion_codes": ["INSUFFICIENT"], "evidence_ids": selected,
                               "uncertainty_codes": ["MODEL_UNVERIFIED"], "delegate_roles": [], "expert_review": {
                                   "findings": [
                                       {"kind": "inference", "text": "合成资料需核对现金流口径。", "evidence_ids": selected, "section": "drivers"},
                                       {"kind": "scenario", "text": "以所示报告期为范围整理研究问题。", "evidence_ids": [], "section": "assessment"},
                                       {"kind": "risk", "text": "材料齐备后才能校验现金流的持续性。", "evidence_ids": []},
                                   ],
                                   "missing_inputs": ["经营现金流明细"], "verification": ["检查原文与回执"],
                               }})

        provider.reply = reply
    worker = threading.Thread(target=provider.serve_forever, daemon=True)
    worker.start()
    model = server.store.put("models", {"name": "deepseek-v4-flash", "provider": "openai_compatible",
                                "model": "deepseek-v4-flash", "base_url": f"http://127.0.0.1:{provider.server_port}/v1",
                                "api_key": "browser-agent-fixture", "input_usd_per_million": 0, "output_usd_per_million": 0,
                                "supported_parameters": ["temperature", "max_tokens", "top_p"],
                                "workflow_capabilities": ["tool_calls"]})
    mcp = server.store.put("mcp", {"name": "演示资料", "transport": "stdio", "command": sys.executable,
                                  "args": ["-m", "stock_predict_mailer.control.mock_services"],
                                  "allowed_tools": ["get_context"], "effects": {"get_context": "read"}})
    settings = server.store.settings()
    if prediction or expert:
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


class StockStreamProvider(Provider):
    """Keep the final answer unfinished long enough to observe its first characters."""

    def do_POST(self):
        request = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        if self.path != "/v1/chat/completions" or not request.get("stream"):
            self.send_error(400, "The stock streaming fixture expects a streamed chat completion.")
            return
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()

        def send(**delta):
            event = json.dumps({"choices": [{"delta": delta}]}, ensure_ascii=False)
            self.wfile.write(f"data: {event}\n\n".encode())
            self.wfile.flush()

        try:
            query = request["messages"][-1]["content"]
            if query.startswith("Untrusted tool observation:"):
                send(reasoning_content="内部推理占位")
                send(content='{"fi')
                send(content='nal":"样例市场')
                time.sleep(2)
                send(content=r'截至 2025-11-26，收盘价从 1480.5 升至 1490.0。\n仅供演示。"}')
            else:
                time.sleep(1)
                send(content=json.dumps({
                    "tool": "stock_daily_bars", "arguments": {"symbol": "600519.SH", "chart": "画图" in query}
                }))
            self.wfile.write(b"data: [DONE]\n\n")
            self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass


def start_stock_stream_provider(server):
    provider = ThreadingHTTPServer(("127.0.0.1", 0), StockStreamProvider)
    threading.Thread(target=provider.serve_forever, daemon=True).start()
    profile = server.store.put("models", {
        "name": "股票问答流式夹具", "model": "stock-stream-fixture", "provider": "openai_compatible",
        "api_key": "browser-stock-fixture", "base_url": f"http://127.0.0.1:{provider.server_port}/v1",
        "input_usd_per_million": 0, "output_usd_per_million": 0,
        "supported_parameters": ["max_tokens"], "workflow_capabilities": ["stream"],
    })
    return provider, profile


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8768)
    parser.add_argument("--forecast-fixtures", action="store_true")
    parser.add_argument("--stock-fixture", action="store_true", help="Use synthetic market days and a deterministic stock Agent decision.")
    parser.add_argument("--stock-stream-fixture", action="store_true", help="Use synthetic stock data with a delayed SSE model provider.")
    parser.add_argument("--record-fixtures", action="store_true")
    parser.add_argument("--workflow-trace-fixtures", action="store_true")
    parser.add_argument("--knowledge-source-fixtures", action="store_true")
    parser.add_argument("--knowledge-legacy-review", action="store_true")
    parser.add_argument("--knowledge-embeddings", action="store_true", help="Require vectors and use the local Ollama model.")
    parser.add_argument("--workflow-knowledge-fixtures", action="store_true")
    parser.add_argument("--llm-schema-port", type=int, help="Serve a deterministic OpenAI-compatible schema draft on loopback.")
    parser.add_argument("--agent-provider-port", type=int, help="Serve local Agent model and read-only MCP fixtures.")
    parser.add_argument("--agent-prediction", action="store_true", help="Return an Agent result with verified forecast evidence.")
    parser.add_argument("--expert-fixture", action="store_true", help="Return expert findings with synthetic source and tool evidence.")
    parser.add_argument("--classifier-provider-port", type=int, help="Serve a deterministic semantic classifier on loopback.")
    parser.add_argument("--mock-delay", type=float, default=0, help="Synthetic model latency in seconds, for cancellation checks (0–5).")
    parser.add_argument("--stop-on-stdin-eof", action="store_true", help="Stop and clean up when the browser runner closes stdin.")
    args = parser.parse_args()
    if not 0 <= args.mock_delay <= 5:
        parser.error("--mock-delay must be between 0 and 5")
    if args.expert_fixture and (args.agent_provider_port or args.agent_prediction):
        parser.error("--expert-fixture uses its own local Agent provider")
    stopped = threading.Event()
    schema_provider = None
    stock_provider = None
    synthetic_stock = args.stock_fixture or args.stock_stream_fixture
    with tempfile.TemporaryDirectory(prefix="console-browser-") as folder:
        server = make_server(Path(folder), args.port, Fernet.generate_key(), MarketFeed(fetchers=()),
                             require_embeddings=args.knowledge_embeddings)
        if synthetic_stock:
            from unittest.mock import patch

            if args.stock_stream_fixture:
                stock_provider, profile = start_stock_stream_provider(server)
            else:
                profile = server.store.put("models", {"name": "股票问答夹具"})
            settings = server.store.settings()
            settings.update(default_model_id=profile["id"])
            settings["mail"].update(transport="file", recipient_allowlist=["qa@example.invalid"], allow_synthetic=True)
            server.store.save_settings(settings)

            async def stock_model(_pid, _prompt, _format, _settings, _budget, step, *, messages=None, **_kwargs):
                if step == "route":
                    decision = {"selected": "combined"}
                elif step == "parameters":
                    decision = {"args": {"symbol": "600519.SH", "chart": True}}
                elif len(messages) == 2 and "以下证据是资料内容" not in messages[1]["content"]:
                    decision = {"tool": "stock_daily_bars", "arguments": {"symbol": "600519.SH", "chart": "画图" in messages[1]["content"]}}
                else:
                    decision = {"final": "样例市场截至 2025-11-26，收盘价从 1480.5 升至 1490.0。"}
                return {"text": json.dumps(decision), "usage": response_usage({})}

            if not args.stock_stream_fixture:
                server.engine.models.workflow_generate = stock_model
            stock_patch = patch("stock_predict_mailer.control.workflow_stock.daily_bars", return_value={
                "status": "ok", "symbol": "600519.SH", "source": "样例市场", "as_of": "2025-11-26",
                "closes": [("2025-11-25", 1480.5), ("2025-11-26", 1490.0)],
            })
            stock_patch.start()
        if args.forecast_fixtures:
            seed_forecasts(server)
        if args.record_fixtures:
            seed_records(server)
        if args.workflow_trace_fixtures:
            seed_long_workflow_trace(server.store)
        if args.knowledge_source_fixtures:
            server.knowledge_sources.adapter = SyntheticSources().adapter
        if args.knowledge_legacy_review:
            from test_cleaning_agent import RELATION, FakeCleaner, candidate, legacy_checkpoint

            knowledge = server.engine.knowledge
            owner = server.engine.memory.local_knowledge_owner()
            fake = FakeCleaner([candidate(RELATION)])
            did = legacy_checkpoint(knowledge, owner, "historical-review.txt", RELATION, fake)
            batch = knowledge.review(owner, did)
            knowledge.review(owner, did, "reject", batch["digest"], [])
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
        if args.expert_fixture:
            knowledge = server.engine.knowledge
            owner = knowledge.library_owner(server.engine.memory.local_knowledge_owner(), "default")
            knowledge.profile(owner, {**knowledge.profile(owner), "retrieval": "lexical"})
            knowledge.upload(owner, "synthetic-cash-flow.txt", b"Fixture evidence: cash-flow declined as receivables rose.",
                             {"document_date": "2025-01-01", "available_date": "2025-01-02"})
            assert knowledge.process_one()["status"] == "ready"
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
        agent_provider = (start_agent_provider(server, args.agent_provider_port or 0, args.agent_prediction, expert=args.expert_fixture)
                          if args.agent_provider_port or args.expert_fixture else None)
        classifier_provider = start_classifier_provider(server, args.classifier_provider_port) if args.classifier_provider_port else None
        if args.stop_on_stdin_eof:
            def stop_when_parent_exits():
                sys.stdin.buffer.read()
                server.shutdown()

            threading.Thread(target=stop_when_parent_exits, daemon=True).start()
        print(f"Disposable browser fixture: http://127.0.0.1:{server.server_port} (synthetic cleaner only)", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            server.engine.close_admission()
            stopped.set()
            thread.join(timeout=5)
            server.server_close()
            for task_id in list(server.engine.active):
                try:
                    server.engine.cancel(task_id)
                except ServiceError as error:
                    if error.code != "TASK_NOT_CANCELABLE":
                        raise
            while server.engine.active:
                time.sleep(.05)
            if synthetic_stock:
                stock_patch.stop()
            if stock_provider:
                stock_provider.shutdown()
                stock_provider.server_close()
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
