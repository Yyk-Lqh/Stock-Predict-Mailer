"""Question classifier configuration and provider-wire regression."""
import json
import unittest
import uuid

import test_workflow_llm as llm
import test_workflow_nodes as workflow
from test_workflow_chat import BASE, MODE


class QuestionClassifierTests(unittest.TestCase):
    setUp = llm.LLMWorkflowTests.setUp
    access = llm.LLMWorkflowTests.access
    save = llm.LLMWorkflowTests.save
    submit = llm.LLMWorkflowTests.submit
    terminal = llm.LLMWorkflowTests.terminal
    run_flow = llm.LLMWorkflowTests.run_flow
    events = llm.LLMWorkflowTests.events
    result = llm.LLMWorkflowTests.result
    model = llm.LLMWorkflowTests.model

    def graph(self, config, *, fields=()):
        node, edge = workflow.node, workflow.edge
        cases = [{"id": "markets", "label": "市场", "description": "交易和市场 {{start.message}}", "match": "市场"},
                 {"id": "filings", "label": "财报", "description": "财务报告", "match": "财报"}]
        return {"version": 2, "nodes": [
            node("start", "input", fields=list(fields)),
            node("route", "classifier", source="start.message", cases=cases, fallback=False, **config),
            node("markets_out", "output", template="{{route.class_label}} / {{route.class_name}} / {{route.class_id}}", format="text"),
            node("filings_out", "output", source="route.usage", format="json"),
        ], "edges": [edge("start", "route"), edge("route", "markets_out", "markets"), edge("route", "filings_out", "filings")]}

    def test_model_routes_using_rendered_descriptions_and_reports_actual_usage(self):
        model = self.model("question-classifier")
        graph = self.graph({"strategy": "model", "shared_model": model["id"], "prompt_variables": True,
                            "parameters": {"temperature": 0}, "instruction": "复核 {{start.message}}"})
        flow = self.save("问题分类器模型", graph)
        self.provider.actions = ['{"selected":"markets"}', '{"selected":"filings"}']
        routed = self.run_flow(flow, "期货")
        self.assertEqual(self.result(routed), "市场 / 交易和市场 期货 / markets")
        event = next(item for item in self.events(routed) if item["kind"] == "classifier_request")
        self.assertEqual(event["source"], "start.message")
        self.assertEqual(event["input_length"], 2)
        request = self.provider.requests[0]
        self.assertEqual(request["temperature"], 0)
        self.assertIn("交易和市场 期货", request["messages"][0]["content"])
        self.assertIn("复核 期货", request["messages"][0]["content"])
        self.assertEqual(json.loads(request["messages"][1]["content"]), {"text": "期货"})
        self.assertEqual(self.result(self.run_flow(flow, "上一季度"))["total_tokens"], 8)

    def test_old_keyword_workflow_retains_ports_and_literal_description(self):
        graph = self.graph({})
        flow = self.save("旧版关键词分类器", graph)
        task = self.run_flow(flow, "市场")
        self.assertEqual(self.result(task), "市场 / 交易和市场 {{start.message}} / markets")
        self.assertEqual(self.provider.requests, [])
        self.assertTrue(any(item["kind"] == "branch" and item.get("selected") == ["markets"] for item in self.events(task)))

    def test_explicit_variable_overrides_wired_input_without_removing_the_edge(self):
        model = self.model("classifier-selectable-source")
        graph = self.graph({"strategy": "model", "model": model["id"]},
                           fields=[{"name": "topic", "type": "text", "required": True}])
        graph["edges"][0].update(output="message", input="source")
        config = graph["nodes"][1]["data"]["config"]
        config["source"] = "start.topic"
        wired = self.save("旧版连线来源", graph)
        config["source_mode"] = "variable"
        selected = self.save("显式变量来源", graph)
        self.provider.actions = ['{"selected":"markets"}', '{"selected":"filings"}']
        self.result(self.run_flow(wired, "连线文本", topic="显式文本"))
        task = self.run_flow(selected, "连线文本", topic="显式文本")
        self.assertEqual(self.result(task)["total_tokens"], 8)
        for request, actual in zip(self.provider.requests, ("连线文本", "显式文本"), strict=True):
            self.assertEqual(json.loads(request["messages"][-1]["content"]), {"text": actual})
        self.assertEqual(task["metadata"]["workflow"]["graph"]["edges"][0]["input"], "source")

    def test_classifier_visual_file_ownership_and_model_capability(self):
        model = self.model("classifier-vision", capabilities=("image_url",))
        knowledge, memory = self.server.engine.knowledge, self.server.engine.memory
        content = b"\x89PNG\r\n\x1a\nfixture"
        image = knowledge.upload(memory.local_knowledge_owner(), "photo.png", content)
        other = knowledge.upload(memory.owner(self.client.headers["X-Memory-Key"]), "other.png", content)
        config = {"strategy": "model", "model": model["id"], "vision": {"source": "start.photo", "detail": "low"}}
        graph = self.graph(config, fields=[{"name": "photo", "type": "file", "required": True}])
        flow = self.save("问题分类器视觉", graph)
        self.provider.actions = ['{"selected":"filings"}']
        endpoint = f"{BASE}/{flow['id']}/runs"
        headers = {**MODE, "X-Knowledge-Scope": "local"}
        payload = {"revision": flow["revision"], "key": uuid.uuid4().hex, "message": "看图",
                   "parameters": {"photo": image["id"]}}
        sent = self.client.post(endpoint, headers=headers, json=payload)
        self.assertEqual(sent.status_code, 202, sent.text)
        self.assertEqual(self.result(self.terminal(sent.json()["id"]))["total_tokens"], 8)
        attachment = self.provider.requests[0]["messages"][-1]["content"][1]["image_url"]
        self.assertEqual(attachment["detail"], "low")
        self.assertTrue(attachment["url"].startswith("data:image/png;base64,"))
        payload.update(key=uuid.uuid4().hex, parameters={"photo": other["id"]})
        denied = self.client.post(endpoint, headers=headers, json=payload)
        self.assertEqual(denied.status_code, 403, denied.text)
        self.assertEqual(len(self.provider.requests), 1)
