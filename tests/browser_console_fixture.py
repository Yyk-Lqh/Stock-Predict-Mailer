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
from typing import Annotated

from cryptography.fernet import Fernet
from pydantic import Field

from stock_predict_mailer.agent_service.adapters import MockContextAdapter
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


def start_agent_provider(server, port, prediction=False, *, expert=False, tool_timeline=None):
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
            if tool_timeline is not None:
                tool_timeline.append({"kind": "model", "index": len(provider.requests) - 1})
            data = json.loads(payload["messages"][-1]["content"])["data"]
            question = data.get("question", "")
            evidence = data.get("tool_evidence", [])
            declared = payload.get("tools", [])
            if question.startswith("先查日线再算") and declared:
                tools = declared[-1:] if not evidence else declared[:1]
            elif (declared and (tool_timeline is None or not data["facts"]) and
                  (not evidence or question.startswith("逐项补查") and all(item["status"] == "empty" for item in evidence))):
                tools = declared[:2 if question.startswith("同时补查") else 1]
            else:
                tools = []
            if tools:
                return {"content": None, "tool_calls": [{"id": f"fixture-expert-context-{index}", "type": "function", "function": {
                    "name": tool["function"]["name"], "arguments": json.dumps({"subject": data["prediction"]["subject"]}),
                }} for index, tool in enumerate(tools)]}
            selected = [data["allowed_evidence_ids"][0],
                        *(fact["id"] for fact in data.get("facts", [])[:1]),
                        *(item["citation_id"] for item in data.get("source_material", {}).get("results", [])[:1]),
                        *(item["id"] for item in data.get("tool_evidence", []) if item["status"] == "returned")]
            answer = {"conclusion_codes": ["INSUFFICIENT"], "evidence_ids": selected,
                      "uncertainty_codes": ["MODEL_UNVERIFIED"], "delegate_roles": []}
            if "question" in data:
                answer["expert_review"] = {
                                   "findings": [
                                       {"kind": "inference", "text": "合成资料需核对现金流口径。", "evidence_ids": selected, "section": "drivers"},
                                       {"kind": "scenario", "text": "以所示报告期为范围整理研究问题。", "evidence_ids": [], "section": "assessment"},
                                       {"kind": "risk", "text": "材料齐备后才能校验现金流的持续性。", "evidence_ids": []},
                                   ],
                                   "missing_inputs": ["经营现金流明细"], "verification": ["检查原文与回执"],
                }
            return json.dumps(answer)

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


def start_tool_directory_provider(port, timeline, *, runtime_tools=False):
    import uvicorn
    from mcp.server.fastmcp import FastMCP

    app = FastMCP("Local analysis tool fixture", host="127.0.0.1", port=port, json_response=True, stateless_http=True)
    calls = []

    def read(tool, subject):
        calls.append({"tool": tool, "arguments": {"subject": subject}})
        timeline.append({"kind": "mcp", "index": len(calls) - 1})
        data = MockContextAdapter().fetch()
        data.pop("chart_data")
        data["subject"] = subject
        data["synthetic"] = True
        data["facts"][0]["id"] = f"fixture-{tool}"
        return data

    @app.tool()
    def closes(subject: str) -> dict:
        """Synthetic pricing context used to verify tool selection."""
        return read("closes", subject)

    @app.tool()
    def fundamentals(subject: str) -> dict:
        """Synthetic company context used to verify a second selected tool."""
        return read("fundamentals", subject)

    @app.tool()
    def wrong_parameter(region: str) -> dict:
        """Incompatible context tool used to verify contract screening."""
        return {"region": region}

    @app.tool()
    def china_equity(subject: Annotated[str, Field(pattern=r"^[0-9]{6}\.(SH|SZ)$")]) -> dict:
        """Synthetic tool with a restricted equity identifier."""
        return read("china_equity", subject)

    if runtime_tools:
        @app.tool()
        def empty_context(subject: str) -> dict:
            """Return a valid synthetic context without observations."""
            return {**read("empty_context", subject), "facts": []}

        @app.tool()
        async def delayed_context(subject: str) -> dict:
            """Pause after recording arrival so the console can revoke or cancel."""
            value = read("delayed_context", subject)
            await asyncio.sleep(6)
            return value

        @app.resource("fixture://runtime/calls")
        def observations() -> str:
            return json.dumps(calls)

    provider = uvicorn.Server(uvicorn.Config(app.streamable_http_app(), host="127.0.0.1", port=port, log_level="error"))
    worker = threading.Thread(target=provider.run, daemon=True)
    worker.start()
    return provider, worker, calls


def start_finance_context_provider(port):
    from unittest.mock import patch

    import uvicorn

    from mcp_server import finance_context

    data = finance_context.demo_data()
    recent = utcnow() - timedelta(minutes=4)
    data.quotes.append(data.quotes[0].model_copy(update={"close": 9999, "observed_at": recent, "available_at": recent}))
    data.filings.append(data.filings[0].model_copy(update={"revenue": 9999, "observed_at": recent, "available_at": recent}))
    data.filings.append(data.filings[0].model_copy(update={"symbol": "000001.SZ"}))
    calls = []
    lookup = finance_context._latest

    def record(rows, subject, as_of):
        tool = "quote_snapshot" if rows is data.quotes else "filing_snapshot"
        calls.append({"tool": tool, "arguments": {"subject": subject, "as_of": as_of.isoformat()}})
        return lookup(rows, subject, as_of)

    app = finance_context.build(data, port)
    provider = uvicorn.Server(uvicorn.Config(app.streamable_http_app(), host="127.0.0.1", port=port, log_level="error"))
    lookup_patch = patch.object(finance_context, "_latest", record)
    lookup_patch.start()
    worker = threading.Thread(target=provider.run, daemon=True)
    worker.start()
    return provider, worker, lookup_patch, calls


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


def market_context_fixture(server):
    from unittest.mock import patch

    from stock_predict_mailer.control import workflow_stock
    from stock_predict_mailer.control.market_feed import SHANGHAI
    from stock_predict_mailer.core import write_json

    oracle = workflow_stock.daily_bars
    write_json(server.store.root / "market.json", {"sources": ["market_tencent"]})

    def bars(symbol, start, end, timeout):
        assert symbol in ("sh600519", "sz000001") and (end - start).days + 1 == 60 and timeout > 0
        if symbol == "sz000001":
            return []
        today = utcnow().astimezone(SHANGHAI).date()
        prices = [{"at": (today - timedelta(days=index)).isoformat(), "close": 131 - index}
                  for index in range(11, 0, -1)]
        return [*prices, {"at": (today + timedelta(days=1)).isoformat(), "close": 9999}]

    def synthetic(*args, **kwargs):
        result = oracle(*args, **kwargs)
        return {**result, "source": "本地合成收盘行情", "synthetic": True} if result["status"] == "ok" else result

    return (patch("stock_predict_mailer.plugins.builtin.market.TencentSource.bars", side_effect=bars),
            patch.object(workflow_stock, "daily_bars", side_effect=synthetic))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8768)
    parser.add_argument("--model-service-port", type=int)
    parser.add_argument("--model-service-evidence", type=Path)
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
    parser.add_argument("--tool-http-port", type=int, help="Run a local analysis MCP tool fixture on this port.")
    parser.add_argument("--tool-evidence", type=Path, help="Save synthetic model and MCP observations when the fixture exits.")
    parser.add_argument("--tool-runtime-fixture", action="store_true", help="Expose local empty and delayed tools for runtime checks.")
    parser.add_argument("--market-context-fixture", action="store_true", help="Return dated synthetic bars for ordinary analysis.")
    parser.add_argument("--finance-context-port", type=int, help="Serve the local finance MCP example on this port.")
    parser.add_argument("--classifier-provider-port", type=int, help="Serve a deterministic semantic classifier on loopback.")
    parser.add_argument("--mock-delay", type=float, default=0, help="Synthetic model latency in seconds, for cancellation checks (0–5).")
    parser.add_argument("--stop-on-stdin-eof", action="store_true", help="Stop and clean up when the browser runner closes stdin.")
    args = parser.parse_args()
    if not 0 <= args.mock_delay <= 5:
        parser.error("--mock-delay must be between 0 and 5")
    if args.expert_fixture and (args.agent_provider_port or args.agent_prediction):
        parser.error("--expert-fixture uses its own local Agent provider")
    if ((args.tool_http_port or args.finance_context_port or args.tool_evidence) and not args.expert_fixture
            or args.tool_evidence and not (args.tool_http_port or args.finance_context_port or args.market_context_fixture)):
        parser.error("tool evidence needs a tool fixture and --expert-fixture")
    if args.tool_runtime_fixture and not args.tool_http_port:
        parser.error("--tool-runtime-fixture needs --tool-http-port")
    stopped = threading.Event()
    schema_provider = None
    stock_provider = None
    synthetic_stock = args.stock_fixture or args.stock_stream_fixture
    with tempfile.TemporaryDirectory(prefix="console-browser-") as folder:
        server = make_server(Path(folder), args.port, Fernet.generate_key(), MarketFeed(fetchers=()),
                             require_embeddings=args.knowledge_embeddings)
        market_patches = market_context_fixture(server) if args.market_context_fixture else ()
        market_mocks = [market_patch.start() for market_patch in market_patches]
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
                if step == "review":
                    return {"text": "样例公告对照研读", "reasoning_content": "", "usage": response_usage({})}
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
            def stock_bars(_root, symbol, _timeout, **_kwargs):
                close = (100.0, 100.0) if symbol == "sz000001" else (1480.5, 1490.0)
                return {"status": "ok", "symbol": f"{symbol[2:]}.{symbol[:2].upper()}",
                        "source": "样例市场", "as_of": "2025-11-26",
                        "closes": [("2025-11-25", close[0]), ("2025-11-26", close[1])]}

            stock_patch = patch("stock_predict_mailer.control.workflow_stock.daily_bars", side_effect=stock_bars)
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
        model_provider = None
        if args.model_service_port:
            from model_service_fixture import grant_fixture_snapshot, provider, train_fixture

            trained = train_fixture(server.store.root)
            create_owner = server.engine.memory.create_owner

            def create_model_fixture_owner():
                identity = create_owner()
                grant_fixture_snapshot(server.store.root, identity["owner"], trained["snapshot"])
                return identity

            server.engine.memory.create_owner = create_model_fixture_owner
            model_provider = provider(args.model_service_port)
        tool_timeline = [] if args.tool_http_port else None
        agent_provider = (start_agent_provider(server, args.agent_provider_port or 0, args.agent_prediction, expert=args.expert_fixture,
                                               tool_timeline=tool_timeline)
                          if args.agent_provider_port or args.expert_fixture else None)
        tools = (start_tool_directory_provider(args.tool_http_port, tool_timeline, runtime_tools=args.tool_runtime_fixture)
                 if args.tool_http_port else None)
        finance_tools = start_finance_context_provider(args.finance_context_port) if args.finance_context_port else None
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
            for market_patch in reversed(market_patches):
                market_patch.stop()
            if model_provider:
                model_provider.shutdown()
                model_provider.server_close()
                if args.model_service_evidence:
                    args.model_service_evidence.write_text(json.dumps(
                        {"trained": trained, "model_requests": model_provider.requests}, ensure_ascii=False, indent=2), encoding="utf-8")
            if stock_provider:
                stock_provider.shutdown()
                stock_provider.server_close()
            if schema_provider:
                schema_provider.shutdown()
                schema_provider.server_close()
            if agent_provider:
                agent_provider.shutdown()
                agent_provider.server_close()
            if market_mocks and args.tool_evidence:
                calls = [{"symbol": call.args[1], "as_of": call.kwargs["as_of"].isoformat()} for call in market_mocks[1].call_args_list]
                args.tool_evidence.write_text(json.dumps({"market_calls": calls, "model_requests": agent_provider.requests},
                                                         ensure_ascii=False, indent=2), encoding="utf-8")
            if tools:
                provider, worker, calls = tools
                provider.should_exit = True
                worker.join(timeout=5)
                if args.tool_evidence:
                    args.tool_evidence.write_text(json.dumps({"mcp_calls": calls, "model_requests": agent_provider.requests,
                                                             "timeline": tool_timeline},
                                                             ensure_ascii=False, indent=2), encoding="utf-8")
            if finance_tools:
                provider, worker, lookup_patch, calls = finance_tools
                provider.should_exit = True
                worker.join(timeout=5)
                lookup_patch.stop()
                if args.tool_evidence:
                    args.tool_evidence.write_text(json.dumps({"mcp_calls": calls, "model_requests": agent_provider.requests},
                                                             ensure_ascii=False, indent=2), encoding="utf-8")
            if classifier_provider:
                classifier_provider.shutdown()
                classifier_provider.server_close()


if __name__ == "__main__":
    main()
