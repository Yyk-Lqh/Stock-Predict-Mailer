"""End-to-end LLM workflows against a loopback OpenAI-compatible provider."""
import json
import threading
import time
import unittest
import uuid
from dataclasses import dataclass
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import test_workflow_nodes as workflows
from stock_predict_mailer.control.models import ReasoningSplitter, response_usage, workflow_response
from test_workflow_chat import BASE, MODE


@dataclass(frozen=True)
class ModelReply:
    content: str | tuple[str, ...] | None
    finish_reason: str | None = None
    completion_tokens: int | None = None


class Provider(BaseHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def do_POST(self):
        assert self.path == "/v1/chat/completions"
        request = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        self.server.requests.append(request)
        actions = self.server.actions
        action = actions.pop(0) if actions else self.server.reply(request) if hasattr(self.server, "reply") else "answer"
        if isinstance(action, int):
            self.send_response(action)
            self.end_headers()
            return
        usage = {"prompt_tokens": 8, "completion_tokens": 0, "total_tokens": 8}
        finish_reason = None
        if isinstance(action, ModelReply):
            finish_reason, tokens, action = action.finish_reason, action.completion_tokens, action.content
            usage = {} if tokens is None else {"prompt_tokens": 8, "completion_tokens": tokens, "total_tokens": 8 + tokens}
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream" if request.get("stream") else "application/json")
        self.end_headers()
        if not request.get("stream"):
            message = action if isinstance(action, dict) else {"content": action}
            self.wfile.write(json.dumps({"choices": [{"message": message, "finish_reason": finish_reason}], "usage": usage}).encode())
            return
        try:
            pieces = action if isinstance(action, tuple) else ("丢弃草稿",) if action == "interrupted" else (
                "lead <th", "ink>reason", "</thi", "nk> answer")
            for piece in pieces:
                value = json.dumps({"choices": [{"delta": {"content": piece}}]})
                event = f"data: {value}\r\n\r\n".encode()
                self.wfile.write(event[:9])
                self.wfile.write(event[9:])
                self.wfile.flush()
                if action == "slow":
                    self.server.started.set()
                    self.server.release.wait(4)
            if action == "interrupted":
                return
            if finish_reason:
                value = json.dumps({"choices": [{"delta": {}, "finish_reason": finish_reason}]})
                self.wfile.write(f"data: {value}\n\n".encode())
            self.wfile.write(f'data: {json.dumps({"choices": [], "usage": usage})}\n\ndata: [DONE]\n\n'.encode())
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass


class LLMWorkflowTests(unittest.TestCase):
    access = workflows.VariableWorkflowTests.access
    save = workflows.VariableWorkflowTests.save
    submit = workflows.VariableWorkflowTests.submit
    terminal = workflows.VariableWorkflowTests.terminal
    run_flow = workflows.VariableWorkflowTests.run_flow
    events = workflows.VariableWorkflowTests.events
    result = workflows.VariableWorkflowTests.result

    def setUp(self):
        workflows.VariableWorkflowTests.setUp(self)
        self.addCleanup(workflows.VariableWorkflowTests.tearDown, self)
        self.access()
        provider = self.provider = ThreadingHTTPServer(("127.0.0.1", 0), Provider)
        provider.requests, provider.actions = [], []
        provider.started, provider.release = threading.Event(), threading.Event()
        worker = threading.Thread(target=provider.serve_forever, daemon=True)
        worker.start()
        self.addCleanup(provider.server_close)
        self.addCleanup(provider.shutdown)
        self.addCleanup(provider.release.set)

    def model(self, name, *, capabilities=(), native=True):
        return self.server.store.put("models", {
            "name": name, "model": name, "provider": "openai_compatible", "api_key": "fixture-credential",
            "base_url": f"http://127.0.0.1:{self.provider.server_port}/v1",
            "input_usd_per_million": 0.0, "output_usd_per_million": 0.0, "retries": 2,
            "supported_parameters": ["max_tokens", "temperature", "top_p", "enable_thinking", "enable_search",
                                     "stop", *(["response_format"] if native else [])],
            "workflow_capabilities": list(capabilities),
        })

    def graph(self, cfg, *, fields=(), source="llm.value", output="value", failure=False):
        n, e = workflows.node, workflows.edge
        result = {"version": 2, "nodes": [n("start", "input", fields=list(fields)), n("llm", "llm", **cfg),
                            n("ok", "output", source=source, format=cfg["format"])],
                  "edges": [e("start", "llm"), e("llm", "ok", output)]}
        if failure:
            result["nodes"].append(n("fail", "output", source="llm.error", format="json"))
            result["edges"].append(e("llm", "fail", "error"))
        return result

    def test_shared_messages_jinja_usage_history_and_memory_isolation(self):
        model = self.model("shared-fixture")
        cfg = {"shared_model": model["id"], "format": "text", "memory_turns": 2,
               "parameters": {"temperature": 0, "top_p": 0, "enable_thinking": False, "enable_search": False, "stop": ["STOP"]},
               "messages": [{"role": "system", "mode": "plain", "content": "policy"},
                            {"role": "user", "mode": "plain", "content": "example one"},
                            {"role": "assistant", "mode": "plain", "content": "example two"},
                            {"role": "user", "mode": "jinja2", "content":
                             '{% for item in vars["start.items"] %}{% if item %}{{ item }} {% endif %}{% endfor %}{{start.message}}'}]}
        fields = [{"name": "items", "type": "list", "required": True}]
        graph = self.graph(cfg, fields=fields, source="llm.text", output="text")
        flow = self.save("shared memory", graph)
        first = self.run_flow(flow, "round one", items=["a", "", "b"])
        self.assertEqual(self.result(first), "answer")
        request = self.provider.requests[0]
        self.assertEqual([(m["role"], m["content"]) for m in request["messages"][1:]],
                         [("system", "policy"), ("user", "example one"), ("assistant", "example two"), ("user", "a b round one")])
        for field, expected in cfg["parameters"].items():
            self.assertEqual(request[field], expected)
            self.assertIs(type(request[field]), type(expected))
        self.server.store.put("models", {**model, "model": "updated"}, model["id"])
        second = self.run_flow(flow, "round two", items=["c"])
        self.assertEqual(self.result(second), "answer")
        request = self.provider.requests[1]
        self.assertEqual(request["model"], "updated")
        self.assertEqual([m["content"] for m in request["messages"][-3:]], ["a b round one", "answer", "c round two"])
        first_model = next(event for event in self.events(first) if event["kind"] == "model")
        self.assertEqual((first_model["model"], first_model["model_source"]), ("shared-fixture", "shared"))
        self.assertEqual(next(event for event in self.events(second) if event["kind"] == "model_attempt")["usage"]["completion_tokens"], 0)
        other = self.save("different conversation", graph)
        self.assertEqual(self.result(self.run_flow(other, "other", items=[])), "answer")
        canvas = self.submit(flow, {"revision": flow["revision"], "key": uuid.uuid4().hex, "message": "canvas",
                                    "parameters": {"items": []}, "conversation": False})
        self.assertEqual(self.result(self.terminal(canvas)), "answer")
        debug = self.client.post("/api/tasks", headers=MODE, json={"message": "debug", "parameters": {"items": []},
            "workflow": {"mode": "custom", "graph": graph, "key": uuid.uuid4().hex, "debug": "llm"}})
        self.assertEqual(debug.status_code, 202, debug.text)
        self.assertEqual(self.terminal(debug.json()["id"])["status"]["state"], "completed")
        self.assertTrue(all(len(item["messages"]) == 5 for item in self.provider.requests[2:]))
        self.access()
        isolated = self.client.get(f"{BASE}/{flow['id']}/runs", headers=MODE)
        self.assertEqual(isolated.status_code, 404)

    def test_schema_modes_legacy_collision_retries_and_failure_exit(self):
        schema = {"type": "object", "properties": {"text": {"type": "number"}, "rows": {
            "type": "array", "items": {"type": "object", "properties": {"state": {"type": "string", "enum": ["ready"]}},
                                      "required": ["state"]}}}, "required": ["text", "rows"]}
        for name, caps, native, mode in (("native schema", ("json_schema",), True, "native_schema"),
                                         ("native object", (), True, "native_json"), ("prompted", (), False, "prompt_json")):
            with self.subTest(mode=mode):
                model = self.model(name, capabilities=caps, native=native)
                cfg = {"model": model["id"], "format": "json", "template": "{{start.message}}", "schema": schema,
                       "fields": [{"name": "text", "type": "number", "required": True},
                                  {"name": "rows", "type": "list", "required": True}],
                       "on_error": {"mode": "branch"}, "retry": {"count": 1, "interval_ms": 0, "backoff": 1}}
                flow = self.save(name, self.graph(cfg, source="llm.structured", output="structured", failure=True))
                self.provider.actions[:] = [429, '{"text":0,"rows":[{"state":"ready"}]}',
                                            '{"text":0,"rows":[{"state":"wrong"}]}']
                start = len(self.provider.requests)
                success = self.run_flow(flow, "ok")
                self.assertEqual(self.result(success), {"text": 0, "rows": [{"state": "ready"}]})
                events = self.events(success)
                self.assertEqual([event["status"] for event in events if event["kind"] == "model_attempt"], ["failed", "completed"])
                call = self.provider.requests[start]
                if mode == "native_schema":
                    self.assertEqual(call["response_format"]["json_schema"]["schema"], schema)
                elif mode == "native_json":
                    self.assertEqual(call["response_format"]["type"], "json_object")
                else:
                    self.assertNotIn("response_format", call)
                    self.assertIn("Match this JSON Schema", call["messages"][0]["content"])
                self.assertEqual(next(event for event in events if event["kind"] == "model")["response_mode"], mode)
                summary = next(event["summary"] for event in events if event["kind"] == "node_result" and event["step"] == "llm")
                self.assertEqual(summary["text"], 0)
                self.assertIsInstance(summary["_llm_text"], str)
                failure = self.run_flow(flow, "invalid")
                self.assertEqual(self.result(failure)["code"], "WORKFLOW_MODEL_SCHEMA")
                self.assertIn("$.rows[0].state", self.result(failure)["message"])
                self.assertEqual(len(self.provider.requests) - start, 3)
                evidence = self.events(failure)
                self.assertTrue(any(event.get("step") == "ok" and event.get("status") == "skipped" for event in evidence))
                self.assertTrue(any(event["kind"] == "model_exit" and event["selected"] == "error" for event in evidence))

    def test_stream_replay_and_cancel_do_not_deliver_unvalidated_output(self):
        model = self.model("stream-fixture", capabilities=("stream", "stream_usage"))
        flow = self.save("stream", self.graph({"model": model["id"], "format": "text", "template": "{{start.message}}",
                                               "stream": True, "separate_reasoning": True}))
        task = self.run_flow(flow, "stream")
        self.assertEqual(self.result(task), "lead  answer")
        events = self.events(task)
        previews = [e for e in events if e["kind"] == "workflow_reply_delta"]
        self.assertEqual("".join(e["delta"] for e in previews), "lead  answer")
        self.assertTrue(all((e["step"], e["node"]) == ("llm", "ok") for e in previews))
        self.assertEqual("".join(e["delta"] for e in events if e["kind"] == "model_delta" and e["channel"] == "reasoning_content"), "reason")
        event = next(e for e in events if e["kind"] == "model_delta")
        replay = self.client.get(f"/api/tasks/{task['id']}/events?after={event['seq']}", headers=MODE).json()["events"]
        self.assertTrue(all(e["seq"] > event["seq"] for e in replay))
        self.assertEqual(self.provider.requests[0]["stream_options"], {"include_usage": True})
        self.provider.actions[:] = ["slow"]
        payload = {"revision": flow["revision"], "key": uuid.uuid4().hex, "message": "cancel", "parameters": {}}
        tid = self.submit(flow, payload)
        self.assertTrue(self.provider.started.wait(4))
        for _ in range(100):
            if any(event["kind"] == "workflow_reply_delta" for event in self.events({"id": tid})):
                break
            time.sleep(.015)
        else:
            self.fail("no streamed event during request")
        canceled = self.client.post(f"/api/tasks/{tid}/cancel", headers=MODE, json={})
        self.assertEqual(canceled.status_code, 200, canceled.text)
        self.provider.release.set()
        canceled = self.terminal(tid)
        self.assertEqual(canceled["status"]["state"], "canceled")
        self.assertFalse(canceled.get("artifacts"))
        self.assertTrue(any(e["kind"] == "workflow_reply_reset" for e in self.events(canceled)))
        self.assertEqual(self.submit(flow, payload), tid)
        self.assertEqual(len(self.provider.requests), 2)

    def test_automatic_reply_stream_resets_partial_retry(self):
        model = self.model("reply-stream-automatic", capabilities=("stream",))
        cfg = {"model": model["id"], "format": "text", "template": "{{start.message}}"}
        flow = self.save("reply stream automatic", self.graph(cfg))
        self.provider.actions[:] = ["interrupted", ("重试", "完成")]
        task = self.run_flow(flow, "stream")
        self.assertEqual(self.result(task), "重试完成")
        events = [e for e in self.events(task) if e["kind"] in ("workflow_reply_delta", "workflow_reply_reset", "model_delta")]
        self.assertEqual(
            [(e["kind"], e.get("delta")) for e in events],
            [("workflow_reply_delta", "丢弃草稿"), ("workflow_reply_reset", None),
             ("workflow_reply_delta", "重试"), ("workflow_reply_delta", "完成")],
        )
        self.assertTrue(all(call["stream"] is True for call in self.provider.requests))

    def test_error_value_cannot_be_wired_to_the_success_exit(self):
        from stock_predict_mailer.control.workflow import workflow_issues

        model = self.model("wired-errors")
        graph = self.graph({"model": model["id"], "format": "text", "template": "{{start.message}}",
                            "on_error": {"mode": "branch"}}, failure=True)
        graph["nodes"][-1]["data"]["config"] = {
            "format": "json", "fields": [{"name": "failure", "type": "object", "required": True}]}
        graph["edges"][-1].update(output="value", input="failure", field="error")
        store = self.server.store
        issues = workflow_issues({"mode": "custom", "key": "check", "graph": graph}, self.server.engine, store.settings())
        self.assertTrue(any(item["code"] == "PORT" and item.get("node") == "fail" for item in issues))
        graph["edges"][-1]["output"] = "error"
        flow = self.save("类型化异常出口", graph)
        self.provider.actions[:] = [400]
        task = self.run_flow(flow, "fixture")
        self.assertIn("code", self.result(task)["failure"])
        self.assertTrue(any(event["kind"] == "model_exit" and event["selected"] == "error" for event in self.events(task)))

    def test_defaults_fallback_and_terminal_budget(self):
        first = self.model("primary")
        second = self.model("backup")
        cfg = {"model": first["id"], "format": "text", "template": "input {{start.message}}",
               "retry": {"count": 0, "interval_ms": 0, "backoff": 1}}
        default = self.save("default", self.graph({**cfg, "on_error": {"mode": "default", "value": "recovered"}}))
        self.provider.actions[:] = [500]
        self.assertEqual(self.result(self.run_flow(default, "default")), "recovered")
        self.assertEqual(len(self.provider.requests), 1)

        fallback = self.save("fallback", self.graph({**cfg, "on_error": {"mode": "model", "model": second["id"]}}))
        self.provider.actions[:] = [503, "fallback output"]
        recovered = self.run_flow(fallback, "fallback")
        self.assertEqual(self.result(recovered), "fallback output")
        self.assertEqual([e["model_source"] for e in self.events(recovered) if e["kind"] == "model"], ["node", "fallback"])
        self.assertEqual(self.provider.requests[-1]["messages"], self.provider.requests[-2]["messages"])

        settings = self.server.store.settings()
        settings["limits"]["max_calls"] = 1
        self.server.store.save_settings(settings)
        self.provider.actions[:] = [503]
        failed = self.run_flow(fallback, "budget")
        self.assertEqual(failed["metadata"]["error"]["code"], "BUDGET_EXHAUSTED")
        self.assertEqual(len(self.provider.requests), 4)

    def test_template_rejects_missing_reference_and_calls_before_request(self):
        model = self.model("blocked")
        for template in ('{{ vars["missing.field"] }}', '{{ vars["start.message"].upper() }}'):
            graph = self.graph({"model": model["id"], "format": "text",
                                "messages": [{"role": "user", "mode": "jinja2", "content": template}]})
            result = self.client.post("/api/tasks", headers=MODE, json={"message": "input", "parameters": {},
                "workflow": {"mode": "custom", "graph": graph, "key": uuid.uuid4().hex}})
            self.assertEqual(result.status_code, 400, result.text)
            self.assertEqual(result.json()["error"]["issues"][0]["field"], "messages.0")
        self.assertFalse(self.provider.requests)

    def test_exception_route_cannot_read_success_only_output(self):
        model = self.model("branches")
        graph = self.graph({"model": model["id"], "format": "text", "template": "question", "on_error": {"mode": "branch"}},
                           failure=True)
        graph["nodes"][-1]["data"]["config"]["source"] = "llm.text"
        result = self.client.post("/api/tasks", headers=MODE, json={"message": "input", "parameters": {},
            "workflow": {"mode": "custom", "graph": graph, "key": uuid.uuid4().hex}})
        if result.status_code == 202:
            self.terminal(result.json()["id"])
        self.assertEqual(result.status_code, 400, result.text)
        self.assertEqual(result.json()["error"]["issues"][0]["code"], "VARIABLE_PATH")

    def test_visual_input_requires_owned_supported_file(self):
        model = self.model("visual", capabilities=("image_url",))
        store = self.server.engine.knowledge
        png = b"\x89PNG\r\n\x1a\n" + b"fixture"
        local_owner = self.server.engine.memory.local_knowledge_owner()
        image = store.upload(local_owner, "photo.png", png)
        other_owner = self.server.engine.memory.owner(self.client.headers["X-Memory-Key"])
        other = store.upload(other_owner, "photo.png", png)
        graph = self.graph({"model": model["id"], "format": "text", "template": "Describe.",
                            "vision": {"source": "start.photo", "detail": "low"}},
                           fields=[{"name": "photo", "type": "file", "required": True}])
        flow = self.save("vision", graph)
        payload = {"revision": flow["revision"], "key": uuid.uuid4().hex, "message": "look",
                   "parameters": {"photo": image["id"]}}
        endpoint = f"{BASE}/{flow['id']}/runs"
        headers = {**MODE, "X-Knowledge-Scope": "local"}
        sent = self.client.post(endpoint, headers=headers, json=payload)
        self.assertEqual(sent.status_code, 202, sent.text)
        self.assertEqual(self.result(self.terminal(sent.json()["id"])), "answer")
        data = self.provider.requests[0]["messages"][-1]["content"][1]["image_url"]
        self.assertEqual(data["detail"], "low")
        self.assertTrue(data["url"].startswith("data:image/png;base64,"))
        payload.update(key=uuid.uuid4().hex, parameters={"photo": other["id"]})
        denied = self.client.post(endpoint, headers=headers, json=payload)
        self.assertEqual(denied.status_code, 403, denied.text)
        self.assertEqual(len(self.provider.requests), 1)


class ReasoningOutputTests(unittest.TestCase):
    def test_tags_and_default_behavior(self):
        for original, expected in (("plain", ("plain", "")), ("x<think></think>y", ("xy", "")),
                                   ("<thinking>plain", ("<thinking>plain", "")), ("a<think>b</think>c", ("ac", "b"))):
            with self.subTest(original=original):
                usage = response_usage({})
                response = workflow_response(original, "", usage, True)
                self.assertEqual((response["text"], response["reasoning_content"]), expected)
                self.assertEqual(workflow_response(original, "hidden", usage, False)["text"], original)
                self.assertIsNone(usage["total_tokens"])
        splitter = ReasoningSplitter()
        parts = [item for piece in ("<t", "hink>r", "</thi", "nk>y") for item in splitter.feed(piece)]
        self.assertEqual(parts, [("reasoning_content", "r"), ("text", "y")])
