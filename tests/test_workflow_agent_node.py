"""API and provider-wire regression for the classic Agent node."""
import json
import unittest
from unittest.mock import AsyncMock, patch

import test_workflow_llm as llm
import test_workflow_nodes as graph
from stock_predict_mailer.agent_service.adapters import MockPredictionAdapter
from test_workflow_chat import BASE, MODE


class AgentWorkflowTests(unittest.TestCase):
    setUp = llm.LLMWorkflowTests.setUp
    access = llm.LLMWorkflowTests.access
    save = llm.LLMWorkflowTests.save
    submit = llm.LLMWorkflowTests.submit
    terminal = llm.LLMWorkflowTests.terminal
    run_flow = llm.LLMWorkflowTests.run_flow
    events = llm.LLMWorkflowTests.events
    result = llm.LLMWorkflowTests.result
    model = llm.LLMWorkflowTests.model

    def tool(self):
        service = self.f.mcp()
        binding = service["id"] + ":get_context"
        settings = self.server.store.settings()
        settings["agents"]["main"]["tools"] = [binding]
        self.server.store.save_settings(settings)
        return binding

    @staticmethod
    def flow(config, *, output="text", fields=()):
        return {"version": 2, "nodes": [
            graph.node("start", "input", fields=list(fields)),
            graph.node("agent", "analysis", **config),
            graph.node("result", "output", source=f"agent.{output}", format="json"),
        ], "edges": [graph.edge("start", "agent"), graph.edge("agent", "result", output)]}

    @staticmethod
    def prediction_flow(config, failure="stop"):
        agent = graph.node("agent", "analysis", **config)
        agent["data"]["failurePolicy"] = failure
        return {"version": 2, "nodes": [
            graph.node("start", "input"), graph.node("check", "validation"), agent, graph.node("report", "report")
        ], "edges": [{"source": source, "target": target} for source, target in
                     (("start", "check"), ("check", "agent"), ("agent", "report"))]}

    def test_prediction_native_strategy_runs_report_and_keeps_verified_evidence(self):
        model = self.model("prediction-agent", capabilities=["tool_calls"])
        binding = self.tool()
        prediction = MockPredictionAdapter().fetch()
        receipt = {"conclusion_codes": ["MODEL_" + prediction["direction"].upper()],
                   "evidence_ids": ["prediction:" + prediction["prediction_id"]],
                   "uncertainty_codes": [], "delegate_roles": []}
        self.provider.actions = [
            {"content": None, "tool_calls": [{"id": "forecast_call", "type": "function",
                "function": {"name": "tool_1", "arguments": json.dumps({"subject": prediction["subject"]})}}]},
            json.dumps(receipt),
        ]
        config = {"strategy": "function_calling", "shared_model": model["id"], "tools": [binding],
                  "parameters": {"temperature": 0}, "instruction_mode": "jinja2",
                  "instruction": "检查 {{ vars['request.subject'] }}", "template": "复核 {{request.direction}}"}
        flow = self.save("预测 Agent 原生函数", self.prediction_flow(config))
        mcp = self.server.engine.mcp
        with (patch.object(mcp, "discover", new=AsyncMock(return_value={"tools": [
                {"name": "get_context", "inputSchema": {"type": "object"}}]})),
              patch.object(mcp, "call", new=AsyncMock(return_value={"raw": "provider_observation"})) as call):
            task = self.run_flow(flow, "预测校验", prediction=prediction)
        self.assertEqual(task["status"]["state"], "completed", task.get("metadata"))
        call.assert_awaited_once()
        self.assertEqual(task["artifacts"][0]["parts"][0]["data"]["analysis"]["prediction"], prediction)
        first, final = self.provider.requests
        self.assertEqual(first["temperature"], 0)
        payload = json.loads(first["messages"][-1]["content"])
        self.assertEqual(payload["query"], "复核 " + prediction["direction"])
        self.assertEqual(payload["data"]["task_instruction"], "检查 " + prediction["subject"])
        self.assertEqual(payload["data"]["allowed_evidence_ids"], receipt["evidence_ids"])
        self.assertEqual(final["messages"][-1]["tool_call_id"], "forecast_call")
        events = self.events(task)
        self.assertTrue(any(e["kind"] == "agent_iteration" and e.get("usage", {}).get("total_tokens") == 16 for e in events))
        self.assertTrue(any(e["kind"] == "model" and e.get("model_source") == "shared" for e in events))
        frozen = next(item for item in task["metadata"]["workflow"]["graph"]["nodes"] if item["id"] == "agent")
        self.assertEqual(frozen["data"]["config"], config)

    def test_prediction_react_invalid_evidence_degrades_without_accepting_it(self):
        model = self.model("react-forecast", native=False)
        self.provider.actions = [json.dumps({"final": {"conclusion_codes": ["VERIFY"], "evidence_ids": ["fabricated"],
                                                       "uncertainty_codes": [], "delegate_roles": []}})]
        value = self.prediction_flow({"strategy": "react", "model": model["id"], "max_iterations": 3}, failure="degrade")
        flow = self.save("预测 Agent 证据校验", value)
        task = self.run_flow(flow, "预测校验", prediction=MockPredictionAdapter().fetch())
        self.assertEqual(task["status"]["state"], "completed", task.get("metadata"))
        self.assertTrue(any(e["kind"] == "agent_failure" and e.get("code") == "INVALID_AGENT_RESULT" for e in self.events(task)))
        self.assertNotIn("tools", self.provider.requests[0])
        self.assertIn("INVALID_AGENT_RESULT", str(task["artifacts"][0]["parts"][0]["data"]["analysis"]["limitations"]))

    def test_function_calling_sends_native_schema_and_replays_usage(self):
        model = self.model("native-agent", capabilities=["tool_calls"])
        binding = self.tool()
        schema = {"type": "object", "properties": {"count": {"type": "integer"}}, "required": ["count"]}
        self.provider.actions = [
            {"content": None, "tool_calls": [{"id": "call_one", "type": "function",
                                              "function": {"name": "tool_1", "arguments": '{"count":0}'}}]},
            "已读取资料",
        ]
        value = self.flow({"strategy": "function_calling", "model": model["id"], "tools": [binding],
                           "instruction": "主题 {{ vars['start.message'] }}", "instruction_mode": "jinja2",
                           "template": "查询：{{start.message}}", "format": "text", "max_iterations": 3,
                           "parameters": {"temperature": 0}}, output="text")
        flow = self.save("原生工具执行", value)
        mcp = self.server.engine.mcp
        with (patch.object(mcp, "discover", new=AsyncMock(return_value={"tools": [
                {"name": "get_context", "description": "Read context", "inputSchema": schema}]})) as discover,
              patch.object(mcp, "call", new=AsyncMock(return_value={"count": 0, "token": "sensitive-fixture"})) as call):
            task = self.run_flow(flow, "主题 A")
        self.assertEqual(self.result(task), "已读取资料")
        discover.assert_awaited_once()
        self.assertEqual(call.await_args.args[2], {"count": 0})
        first, followup = self.provider.requests
        self.assertEqual(first["tools"][0]["function"]["parameters"], schema)
        self.assertEqual(first["temperature"], 0)
        self.assertEqual(first["messages"][-2:], [{"role": "system", "content": "主题 主题 A"},
                                                  {"role": "user", "content": "查询：主题 A"}])
        self.assertEqual(followup["messages"][-1]["tool_call_id"], "call_one")
        self.assertEqual(followup["messages"][-1]["role"], "tool")
        self.assertNotIn("sensitive-fixture", followup["messages"][-1]["content"])
        steps = [e for e in self.events(task) if e["kind"] == "agent_iteration"]
        self.assertEqual([e["action"] for e in steps], ["tool", "final"])
        self.assertEqual(steps[-1]["usage"]["total_tokens"], 16)

    def test_react_limit_activates_only_error_port(self):
        model = self.model("react-agent", native=False)
        binding = self.tool()
        nodes = self.flow({"strategy": "react", "model": model["id"], "tools": [binding],
                           "template": "{{start.message}}", "format": "text", "max_iterations": 1,
                           "on_error": {"mode": "branch"}})
        nodes["nodes"].append(graph.node("error", "output", source="agent.error", format="json"))
        nodes["edges"].append(graph.edge("agent", "error", "error"))
        self.provider.actions = ['{"tool":"tool_1","arguments":{}}']
        flow = self.save("ReAct 异常分支", nodes)
        mcp = self.server.engine.mcp
        with (patch.object(mcp, "discover", new=AsyncMock(return_value={"tools": [
                {"name": "get_context", "inputSchema": {"type": "object"}}]})),
              patch.object(mcp, "call", new=AsyncMock()) as call):
            task = self.run_flow(flow, "超出迭代上限")
        call.assert_not_awaited()
        self.assertEqual(self.result(task)["code"], "WORKFLOW_AGENT_LIMIT")
        self.assertNotIn("tools", self.provider.requests[0])
        self.assertTrue(any(e.get("step") == "result" and e.get("status") == "skipped" for e in self.events(task)))
        self.assertTrue(any(e["kind"] == "model_exit" and e["selected"] == "error" for e in self.events(task)))

    def test_allowed_tools_cannot_add_disabled_tool(self):
        model = self.model("restricted-agent")
        binding = self.tool()
        value = self.flow({"strategy": "react", "model": model["id"], "tools": [binding], "disabled_tools": [binding],
                           "allowed_tools": "allowed.value", "template": "{{start.message}}", "format": "text"})
        value["nodes"].append(graph.node("allowed", "aggregate", sources=["start.message"], empty="error"))
        value["edges"] = [graph.edge("start", "allowed"), graph.edge("allowed", "agent"), value["edges"][1]]
        flow = self.save("限制工具范围", value)
        task = self.run_flow(flow, binding)
        self.assertEqual(task["metadata"]["error"]["code"], "FORBIDDEN")
        self.assertEqual(self.provider.requests, [])

    def test_missing_native_capability_rejects_save(self):
        model = self.model("non-native")
        value = self.flow({"strategy": "function_calling", "model": model["id"], "template": "test", "format": "text"})
        blocked = self.client.post(BASE, headers=MODE, json={"name": "不兼容模型", "graph": value})
        self.assertEqual(blocked.status_code, 400)
        self.assertEqual(blocked.json()["error"]["code"], "PARAMETER_UNSUPPORTED")

    def test_existing_json_field_keeps_its_port_when_adopting_agent_settings(self):
        model = self.model("legacy-agent")
        config = {"model": model["id"], "template": "复核 {{start.message}}", "format": "json",
                  "fields": [{"name": "text", "type": "number", "required": True}]}
        self.provider.actions = ['{"text":0}', '{"text":0}']
        old = self.save("旧版 Agent 字段", self.flow(config))
        old_task = self.run_flow(old, "确认旧配置")
        self.assertEqual(self.result(old_task), 0)
        graph_with_settings = self.flow({**config, "strategy": "fixed"})
        graph_with_settings["nodes"].append(graph.node("rendered", "output", source="agent._agent_text", format="json"))
        graph_with_settings["edges"].append(graph.edge("agent", "rendered", "_agent_text"))
        new = self.save("启用 Agent 设置", graph_with_settings)
        task = self.run_flow(new, "确认新配置")
        self.assertEqual(self.result(task), 0)
        results = task["artifacts"][0]["parts"][0]["data"]["workflow_outputs"]
        self.assertEqual(results[1]["value"], '{"text":0}')
        frozen = old_task["metadata"]["workflow"]["graph"]
        self.assertNotIn("strategy", frozen["nodes"][1]["data"]["config"])
