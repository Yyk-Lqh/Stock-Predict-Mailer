"""Real task runs for variable nodes, port identities and frozen output history."""
import json
import unittest
import uuid
from copy import deepcopy
from pathlib import Path
from unittest.mock import AsyncMock, patch

import test_workflow_chat
from stock_predict_mailer.agent_service.adapters import MockPredictionAdapter
from stock_predict_mailer.agent_service.contracts import ServiceError
from test_workflow_chat import BASE, MODE


def node(key, kind, **config):
    return {"id": key, "position": {"x": 30, "y": 50},
            "data": {"type": kind, "label": key, "config": config}}


def edge(source, target, port="value"):
    return {"source": source, "target": target, "output": port}


def classification():
    return {"version": 2, "nodes": [
        node("start", "input", fields=[{"name": "count", "type": "number", "required": True, "default": 2}]),
        node("route", "classifier", source="start.message", fallback=False, cases=[
            {"id": "a", "label": "行情", "description": "读取价格", "match": "行情"},
            {"id": "b", "label": "财报", "description": "阅读报表", "match": "财报"}]),
        node("quote", "template", template="行情路径：{{start.count}}"),
        node("filing", "template", template="财报路径：{{start.message}}"),
        node("report", "aggregate", sources=["quote.value", "filing.value"], empty="omit"),
        node("reply", "output", source="report.value", format="json")], "edges": [
        edge("start", "route"), edge("route", "quote", "a"), edge("route", "filing", "b"),
        edge("quote", "report"), edge("filing", "report"), edge("report", "reply")]}


class VariableWorkflowTests(unittest.TestCase):
    setUp = test_workflow_chat.WorkflowChatTests.setUp
    tearDown = test_workflow_chat.WorkflowChatTests.tearDown
    access = test_workflow_chat.WorkflowChatTests.access
    save = test_workflow_chat.WorkflowChatTests.save
    submit = test_workflow_chat.WorkflowChatTests.submit
    terminal = test_workflow_chat.WorkflowChatTests.terminal

    def run_flow(self, flow, message, **parameters):
        return self.terminal(self.submit(flow, {"revision": flow["revision"], "key": uuid.uuid4().hex,
                                                "message": message, "parameters": parameters}))

    def events(self, task):
        return self.client.get(f"/api/tasks/{task['id']}/events", headers=MODE).json()["events"]

    def result(self, task):
        self.assertEqual(task["status"]["state"], "completed", task.get("metadata"))
        return task["artifacts"][0]["parts"][0]["data"]["workflow_outputs"][0]["value"]

    def test_extraction_can_report_data_errors_without_fabricating_fields(self):
        self.access()
        graph = {"version": 2, "nodes": [
            node("start", "input", fields=[]),
            node("extract", "extract", source="start.message", fields=[
                {"name": "amount", "type": "number", "required": True}
            ], diagnostics=True, on_invalid="report"),
            node("out", "output", format="json", fields=[
                {"name": "success", "type": "number", "source": "extract.__is_success", "required": True},
                {"name": "reason", "type": "text", "source": "extract.__reason", "required": False},
                {"name": "amount", "type": "number", "source": "extract.amount", "required": False},
            ]),
        ], "edges": [edge("start", "extract"), edge("extract", "out")]}
        flow = self.save("提取失败状态", graph)
        bad = self.run_flow(flow, '{"amount":"unknown"}')
        self.assertEqual(self.result(bad), {"success": 0, "reason": "参数未通过校验 · WORKFLOW_VALUE"})
        self.assertTrue(any(item["kind"] == "extraction_invalid" for item in self.events(bad)))
        self.assertEqual(self.result(self.run_flow(flow, '{"amount":0}')), {"success": 1, "reason": "", "amount": 0})

    def test_jinja_template_bindings_and_list_records_survive_save_and_run(self):
        self.access()
        graph = {"version": 2, "nodes": [
            node("start", "input", fields=[{"name": "items", "type": "list", "required": True},
                                             {"name": "ticket", "type": "object", "required": True}]),
            node("sorted", "list", source="start.items", operation="sort", order="desc"),
            node("render", "template", mode="jinja2", bindings=[
                {"name": "ticket", "source": "start.ticket"}, {"name": "numbers", "source": "sorted.result"}],
                template='{% if ticket.enabled == false %}{{ ticket.name }}:{% endif %}'
                         '{% for item in numbers %} {{ item }}{% else %} empty{% endfor %}'),
            node("output", "output", format="json", fields=[
                {"name": "summary", "type": "text", "required": True},
                {"name": "last", "type": "number", "required": False}]),
        ], "edges": [
            edge("start", "sorted"), edge("sorted", "render"),
            {**edge("render", "output"), "input": "summary"},
            {**edge("sorted", "output", "last_record"), "input": "last"},
        ]}
        flow = self.save("命名模板输入", graph)
        task = self.run_flow(flow, "", items=[0, 5, 2], ticket={"enabled": False, "name": "DEMO"})
        self.assertEqual(self.result(task), {"summary": "DEMO: 5 2 0", "last": 0})
        self.assertEqual(task["metadata"]["workflow"]["graph"]["nodes"][2]["data"]["config"]["bindings"],
                         graph["nodes"][2]["data"]["config"]["bindings"])
        empty_graph = deepcopy(graph)
        empty_graph["nodes"][-1]["data"]["config"]["fields"].pop()
        empty_graph["edges"].pop()
        empty_flow = self.save("空列表模板", empty_graph)
        empty = self.run_flow(empty_flow, "", items=[], ticket={"enabled": False, "name": "DEMO"})
        self.assertEqual(self.result(empty), {"summary": "DEMO: empty"})

        config = graph["nodes"][2]["data"]["config"]
        payload = {"workflow": {"mode": "custom", "graph": graph, "key": "template-validation"}}
        config["bindings"][0]["source"] = "unreachable.ticket"
        response = self.client.post("/api/workflows/validate", json=payload, headers=MODE)
        self.assertEqual(response.status_code, 200, response.text)
        result = response.json()
        self.assertFalse(result["runnable"])
        self.assertTrue(any(issue.get("node") == "render" and issue.get("field") == "bindings" for issue in result["issues"]))
        config["bindings"][0]["source"] = "start.ticket"
        config["template"] = "{{ missing.field }}"
        response = self.client.post("/api/workflows/validate", json=payload, headers=MODE)
        self.assertFalse(response.json()["runnable"])
        self.assertTrue(any(issue.get("field") == "template" for issue in response.json()["issues"]))
        config["bindings"][0]["name"] = "false"
        response = self.client.post("/api/workflows/validate", json=payload, headers=MODE)
        self.assertTrue(any(issue.get("field") == "bindings" and "保留名称" in issue["message"] for issue in response.json()["issues"]))

    def test_presence_branch_accepts_missing_optional_wired_input_and_preserves_falsy_values(self):
        self.access()
        graph = {"version": 2, "nodes": [
            node("start", "input", fields=[{"name": "flag", "type": "boolean", "required": False}]),
            node("check", "branch", fallback=True, cases=[
                {"id": "present", "label": "已提供", "operation": "exists"}]),
            node("given", "output", format="text", template="已提供 {{start.flag}}"),
            node("absent", "output", format="text", template="未提供"),
        ], "edges": [
            {**edge("start", "check", "flag"), "input": "source"},
            edge("check", "given", "present"), edge("check", "absent", "default"),
        ]}
        flow = self.save("检查有值分支", graph)
        absent = self.run_flow(flow, "")
        self.assertEqual(self.result(absent), "未提供")
        self.assertTrue(any(event.get("step") == "given" and event.get("status") == "skipped"
                            for event in self.events(absent)))
        present = self.run_flow(flow, "", flag=False)
        self.assertEqual(self.result(present), "已提供 false")
        branch = next(event for event in self.events(present) if event["kind"] == "branch")
        self.assertEqual(branch["selected"], ["present"])

    def test_debug_freezes_only_the_selected_nodes_dependencies(self):
        self.access()
        graph = {"version": 2, "nodes": [
            node("start", "input", fields=[]),
            node("render", "template", template="已执行 {{start.message}}"),
            node("incomplete", "knowledge", source="", limit=4),
            node("output", "output", source="render.value", format="text"),
        ], "edges": [edge("start", "render"), edge("render", "incomplete"), edge("render", "output")]}
        request = {"message": "调试", "parameters": {},
                   "workflow": {"mode": "custom", "graph": graph, "key": uuid.uuid4().hex, "debug": "render"}}
        validation = self.client.post("/api/workflows/validate", headers=MODE, json={"workflow": request["workflow"]})
        self.assertTrue(validation.json()["runnable"], validation.text)
        response = self.client.post("/api/tasks", headers=MODE, json=request)
        self.assertEqual(response.status_code, 202, response.text)
        task = self.terminal(response.json()["id"])
        self.assertEqual(task["status"]["state"], "completed")
        workflow = task["metadata"]["workflow"]
        self.assertEqual([item["id"] for item in workflow["graph"]["nodes"]], ["start", "render"])
        self.assertEqual(task["artifacts"][0]["parts"][0]["data"]["summary"]["render.value"], "已执行 调试")
        self.assertEqual({event["step"] for event in self.events(task) if event["kind"] == "node_result"}, {"start", "render"})
        request["workflow"] = {**request["workflow"], "key": uuid.uuid4().hex}
        del request["workflow"]["debug"]
        validation = self.client.post("/api/workflows/validate", headers=MODE, json={"workflow": request["workflow"]})
        self.assertFalse(validation.json()["runnable"], validation.text)
        self.assertIn("incomplete", {issue.get("node") for issue in validation.json()["issues"]})
        invalid = self.client.post("/api/tasks", headers=MODE, json=request)
        self.assertGreaterEqual(invalid.status_code, 400)

    def test_semantic_classifier_routes_only_to_a_declared_exit(self):
        from stock_predict_mailer.control.workflow import workflow_issues

        self.access()
        store = self.server.store
        model = store.put("models", {
            "provider": "openai_compatible", "name": "Classifier fixture", "model": "router", "api_key": "test-only",
            "base_url": "http://127.0.0.1:1/v1", "input_usd_per_million": 0.0, "output_usd_per_million": 0.0,
            "supported_parameters": ["response_format", "max_tokens"],
        })
        cases = [{"id": "prices", "label": "行情", "description": "关于证券价格或走势", "match": "行情"},
                 {"id": "reports", "label": "财报", "description": "关于营收和财务表现", "match": "财报"}]
        graph = {"version": 2, "nodes": [
            node("start", "input", fields=[]),
            node("route", "classifier", strategy="model", model=model["id"], cases=cases, fallback=True,
                 instruction="利润问题归入财报"),
            node("prices", "output", template="行情 / {{route.label}}", format="text"),
            node("reports", "output", template="财报 / {{route.label}}", format="text"),
            node("other", "output", template="其他 / {{route.label}}", format="text"),
        ], "edges": [
            {**edge("start", "route", "message"), "input": "source"},
            edge("route", "prices", "prices"), edge("route", "reports", "reports"), edge("route", "other", "default"),
        ]}
        flow = self.save("模型语义分类", graph)
        responses = ['{"selected":"reports"}', '{"selected":"default"}', '{"selected":"other"}',
                     '{"selected":["reports"]}', '{"selected":"reports","extra":1}', 'not JSON']
        with patch("stock_predict_mailer.control.models.request_json", new=AsyncMock(
            side_effect=[{"choices": [{"message": {"content": item}}]} for item in responses],
        )) as transport:
            task = self.run_flow(flow, "上一季赚了多少？")
            self.assertEqual(self.result(task), "财报 / 财报")
            events = self.events(task)
            branch = next(event for event in events if event["kind"] == "branch")
            self.assertEqual((branch["strategy"], branch["selected"]), ("model", ["reports"]))
            used = next(event for event in events if event["kind"] == "model")
            self.assertEqual((used["step"], used["model_id"], used["model_source"]), ("route", model["id"], "node"))
            payload = transport.call_args.args[1]
            self.assertEqual(payload["response_format"], {"type": "json_object"})
            self.assertIn('利润问题归入财报', payload["messages"][0]["content"])
            self.assertIn('关于营收和财务表现', payload["messages"][0]["content"])
            self.assertEqual(json.loads(payload["messages"][1]["content"]), {"text": "上一季赚了多少？"})
            self.assertEqual(self.result(self.run_flow(flow, "一个无关问题")), "其他 / 默认出口")
            self.assertEqual(self.result(self.run_flow(flow, "")), "其他 / 默认出口")
            self.assertEqual(transport.await_count, 2)
            for _ in range(4):
                failure = self.run_flow(flow, "上一季赚了多少？")
                self.assertEqual(failure["metadata"]["error"]["code"], "WORKFLOW_MODEL_JSON")
                self.assertFalse(any(event["kind"] == "branch" for event in self.events(failure)))

        config = graph["nodes"][1]["data"]["config"]
        config["fallback"] = False
        graph["nodes"].pop()
        graph["edges"].pop()
        without_default = self.save("仅允许分类出口", graph)
        with patch("stock_predict_mailer.control.models.request_json", new=AsyncMock(
            return_value={"choices": [{"message": {"content": '{"selected":"default"}'}}]},
        )):
            failed = self.run_flow(without_default, "一个无关问题")
        self.assertEqual(failed["metadata"]["error"]["code"], "WORKFLOW_MODEL_JSON")

        disabled = dict(store.get("models", model["id"]), enabled=False)
        disabled.pop("has_secret")
        store.put("models", disabled, model["id"])
        issues = workflow_issues({"mode": "custom", "key": "check", "graph": graph}, self.server.engine, store.settings())
        self.assertTrue(any(item.get("field") == "model" and item["code"] == "PERMISSION_DENIED" for item in issues), issues)
        config.pop("strategy")
        config.pop("model")
        config.pop("instruction")
        self.assertEqual(self.result(self.run_flow(self.save("旧版关键词分类", graph), "查看行情")), "行情 / 行情")

    def multi_graph(self):
        def fields(*items):
            return [{"name": name, "type": kind, "required": True} for name, kind in items]

        return {"version": 2, "nodes": [
            node("start", "input", fields=[{"name": "count", "type": "number", "required": True, "default": 2}]),
            node("model", "llm", template="摘要 {{start.message}}", format="text"),
            node("detail", "template", template="数量 {{start.count}}"),
            node("reply", "output", format="json", fields=fields(("summary", "text"), ("notes", "list"))),
            node("audit", "output", format="json", fields=fields(("summary", "text"), ("quantity", "text"))),
        ], "edges": [
            edge("start", "model"), edge("start", "detail"),
            {**edge("model", "reply"), "input": "summary"},
            {**edge("model", "reply"), "input": "notes"},
            {**edge("detail", "reply"), "input": "notes"},
            {**edge("model", "audit"), "input": "summary"},
            {**edge("detail", "audit"), "input": "quantity"},
        ]}

    def test_named_fields_fan_out_and_rejoin_in_graph_order(self):
        self.access()
        value = self.multi_graph()
        flow = self.save("多输入多输出", value)
        task = self.run_flow(flow, "复核")
        self.result(task)
        outputs = task["artifacts"][0]["parts"][0]["data"]["workflow_outputs"]
        self.assertEqual({row["node"]: row["value"] for row in outputs},
                         {"reply": {"summary": "摘要 复核", "notes": ["摘要 复核", "数量 2"]},
                          "audit": {"summary": "摘要 复核", "quantity": "数量 2"}})
        self.assertEqual([row["input"] for row in flow["graph"]["edges"] if row["source"] == "model" and row["target"] == "reply"],
                         ["summary", "notes"])
        self.assertTrue(any(event.get("step") == "model" and event["kind"] == "model" for event in self.events(task)))

    def test_entry_defaults_select_and_prefill_match_both_entry_points(self):
        self.access()
        definitions = [
            {"name": "choice", "label": "市场", "type": "text", "widget": "select", "description": "请选择市场",
             "options": ["本地", "全球"], "required": True, "default": "本地"},
            {"name": "notes", "type": "text", "widget": "short", "required": True},
            {"name": "count", "type": "number", "required": True, "default": 0},
            {"name": "flag", "type": "boolean", "required": True, "default": False},
            {"name": "items", "type": "list", "required": True, "default": []},
            {"name": "tenant", "type": "object", "required": True, "prefill": True, "default": {}},
        ]
        value = {"version": 2, "nodes": [node("start", "input", fields=definitions),
                                        node("reply", "template", template="{{start.choice}}/{{start.notes}}/{{start.count}}/"
                                             "{{start.flag}}/{{start.items}}/{{start.tenant}}"),
                                        node("out", "output", template="{{reply.value}}/{{start.message}}", format="text")],
                 "edges": [edge("start", "reply"), edge("reply", "out")]}
        flow = self.save("共享结构化输入", value)
        self.assertEqual(flow["fields"], definitions)
        for parameters, field in (({}, "notes"), ({"notes": "比较", "choice": "其他"}, "choice"),
                                  ({"notes": "长" * 257}, "notes"), ({"notes": "比较", "tenant": {}}, "tenant")):
            payload = {"key": uuid.uuid4().hex, "message": "", "parameters": parameters}
            for endpoint, spec in ((f"{BASE}/{flow['id']}/runs", {"revision": flow["revision"]}),
                                   ("/api/tasks", {"workflow": {"mode": "custom", "key": payload["key"], "graph": value}})):
                actual = {**payload, **spec}
                if endpoint == "/api/tasks":
                    actual.pop("key")
                bad = self.client.post(endpoint, headers=MODE, json=actual)
                self.assertEqual(bad.status_code, 400, bad.text)
                self.assertEqual(bad.json()["error"]["issues"][0]["field"], field)
        expected = "本地/比较/0/false/[]/{}/"
        self.assertEqual(self.result(self.run_flow(flow, "", notes="比较")), expected)
        canvas = self.client.post("/api/tasks", headers=MODE, json={
            "workflow": {"mode": "custom", "key": uuid.uuid4().hex, "graph": value}, "parameters": {"notes": "比较"}})
        self.assertEqual(canvas.status_code, 202, canvas.text)
        self.assertEqual(self.result(self.terminal(canvas.json()["id"])), expected)
        definitions[0]["default"] = "其他"
        invalid = self.client.post(BASE, headers=MODE, json={"name": "错误选项", "graph": value, "draft": True}).json()
        self.assertTrue(invalid["draft"])
        self.assertEqual(invalid["issues"][0]["field"], "choice")

    def test_legacy_plain_text_keeps_its_original_parameter_limit(self):
        self.access()
        definition = {"name": "notes", "type": "text", "required": True, "default": ""}
        value = {"version": 2, "nodes": [node("start", "input", fields=[definition]),
                                        node("out", "output", source="start.notes", format="text")],
                 "edges": [edge("start", "out")]}
        flow = self.save("旧版文本字段", value)
        text = "n" * 4100
        self.assertEqual(self.result(self.run_flow(flow, "", notes=text)), text)
        request = {"revision": flow["revision"], "key": uuid.uuid4().hex, "message": "", "parameters": {}}
        response = self.client.post(f"{BASE}/{flow['id']}/runs", headers=MODE, json=request)
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json()["error"]["issues"][0]["field"], "notes")

    def test_scalar_aggregator_checks_paths_and_keeps_the_selected_value(self):
        self.access()
        value = classification()
        config = value["nodes"][4]["data"]["config"]
        config.update(mode="exclusive", value_type="text")
        flow = self.save("互斥配置来源", value)
        self.assertEqual(self.result(self.run_flow(flow, "行情")), "行情路径：2")
        self.assertEqual(self.result(self.run_flow(flow, "财报")), "财报路径：财报")
        config["sources"] = []
        for link in value["edges"][3:5]:
            link["input"] = "sources"
        flow = self.save("互斥端口来源", value)
        self.assertEqual(self.result(self.run_flow(flow, "财报")), "财报路径：财报")
        value["edges"].append({**edge("start", "report", "message"), "input": "sources"})
        invalid = self.client.post(BASE, headers=MODE, json={"name": "并行冲突", "graph": value, "draft": True}).json()
        self.assertTrue(any(item["code"] == "SINGLE_INPUT" for item in invalid["issues"]))
        config.pop("value_type")
        config["mode"] = "list"
        flow = self.save("并行收集", value)
        self.assertEqual(self.result(self.run_flow(flow, "行情")), ["行情路径：2", "行情"])

    def test_typed_files_validate_ownership_and_expose_extraction_metadata(self):
        token = self.access()
        owner = self.server.engine.memory.owner(token)
        kb = self.server.engine.knowledge
        doc = kb.upload(owner, "review.txt", b"Approved stock report.", None)
        field = {"name": "files", "type": "file_list", "required": True}
        value = {"version": 2, "nodes": [node("start", "input", fields=[field]),
                                        node("document", "document", mode="list"),
                                        node("out", "output", source="document.source", format="json")],
                 "edges": [{**edge("start", "document", "files"), "input": "source"}, edge("document", "out")]}
        flow = self.save("文件提取", value)
        def submit_files(saved, references):
            return self.client.post(f"{BASE}/{saved['id']}/runs", headers=MODE, json={
                "revision": saved["revision"], "key": uuid.uuid4().hex, "message": "", "parameters": {"files": references}})
        self.assertEqual(submit_files(flow, []).status_code, 400)
        waiting = submit_files(flow, [doc["id"]])
        self.assertEqual(waiting.status_code, 400)
        self.assertEqual(waiting.json()["error"]["issues"][0]["field"], "files")
        self.assertEqual(kb.process_one()["status"], "ready")
        completed = self.run_flow(flow, "", files=[doc["id"]])
        result = self.result(completed)
        self.assertEqual(result[0]["id"], doc["id"])
        self.assertEqual(result[0]["hash"], kb.document(owner, doc["id"])["hash"])
        extracted = next(event for event in self.events(completed) if event["kind"] == "workflow_document")
        self.assertEqual(extracted["files"], [{"name": "review.txt", "bytes": len(b"Approved stock report.")}])
        value["nodes"][2]["data"]["config"]["source"] = "document.text"
        self.assertEqual(self.result(self.run_flow(self.save("文档文本列表", value), "", files=[doc["id"]])), ["Approved stock report."])
        value["nodes"][2]["data"]["config"]["source"] = "document.source"
        attachment = kb.upload(owner, "image.png", b"\x89PNG\r\n\x1a\nfixture-image", None)
        rejected = self.run_flow(flow, "", files=[doc["id"], attachment["id"]])
        self.assertEqual(rejected["status"]["state"], "failed")
        problem = next(event for event in self.events(rejected)
                       if event["kind"] == "node_result" and event.get("status") == "failed")
        self.assertEqual((problem["step"], problem["field"]), ("document", "source"))
        with self.assertRaises(ServiceError) as empty:
            kb.upload(owner, "empty.txt", b"", None)
        self.assertEqual(empty.exception.code, "FILE_LIMIT")
        for name, content, error in (("blank.txt", b"  \n", "REVIEW_REQUIRED"),
                                     ("damaged.txt", b"\xff", "UNSUPPORTED_ENCODING")):
            with self.subTest(name=name):
                invalid_doc = kb.upload(owner, name, content, None)
                parsed = kb.process_one()
                self.assertEqual((parsed["status"], parsed["error"]), ("failed", error))
                blocked = submit_files(flow, [invalid_doc["id"]])
                self.assertEqual(blocked.status_code, 400, blocked.text)
                self.assertEqual(blocked.json()["error"]["issues"][0]["field"], "files")
        self.access()
        denied = submit_files(self.save("其他工作区的文件", value), [doc["id"]])
        self.assertEqual(denied.status_code, 403, denied.text)
        self.assertEqual(denied.json()["error"]["issues"][0]["field"], "files")

    def test_document_output_budget_counts_text_aliases_once(self):
        token = self.access()
        owner = self.server.engine.memory.owner(token)
        kb = self.server.engine.knowledge
        data = "可重复验证的来源内容。" * 280
        document = kb.upload(owner, "long-review.txt", data.encode(), None)
        self.assertEqual(kb.process_one()["status"], "ready")
        for many, kind, port in ((False, "file", "value"), (True, "file_list", "text")):
            with self.subTest(many=many):
                graph = {"version": 2, "nodes": [
                    node("start", "input", fields=[{"name": "input_file", "type": kind, "required": True}]),
                    node("document", "document", mode="list" if many else "single", source="start.input_file"),
                    node("out", "output", source=f"document.{port}", format="json"),
                ], "edges": [edge("start", "document"), edge("document", "out")]}
                reference = [document["id"]] if many else document["id"]
                task = self.run_flow(self.save(f"大文档提取 {kind}", graph), "", input_file=reference)
                result = self.result(task)
                text = result[0] if many else result
                self.assertTrue(text.startswith("可重复验证的来源内容。"))
                size = len(text.encode())
                self.assertGreater(size, 8192)
                self.assertLessEqual(size, 12_000)
                receipt = next(event for event in self.events(task) if event["kind"] == "workflow_document")
                self.assertEqual(receipt["files"], [{"name": "long-review.txt", "bytes": size}])

    def test_variable_agent_tool_and_structured_model_are_checked(self):
        self.access()
        service = self.f.mcp()
        binding = service["id"] + ":get_context"
        value = {"version": 2, "nodes": [node("start", "input", fields=[]), node("tool", "tool", binding=binding),
                                        node("agent", "analysis", template="复核 {{tool.value}}", format="json",
                                             fields=[{"name": "count", "type": "number", "required": True}]),
                                        node("out", "output", source="agent.count", format="json")],
                 "edges": [edge("start", "tool"), edge("tool", "agent"), edge("agent", "out")]}
        denied = self.client.post(BASE, headers=MODE, json={"name": "未经授权的通用工具", "graph": value})
        self.assertEqual(denied.status_code, 403)
        settings = self.server.store.settings()
        settings["agents"]["main"]["tools"] = [binding]
        self.server.store.save_settings(settings)
        engine = self.server.engine
        value["nodes"][2]["data"]["config"]["tools"] = [binding]
        flow = self.save("通用工具与结构化 Agent", value)
        with (patch.object(engine.mcp, "call", new=AsyncMock(return_value={"raw": 0})) as tool,
              patch.object(engine.models, "workflow_generate", new=AsyncMock(side_effect=[{"count": 0}, {"count": False}])) as model):
            task = self.run_flow(flow, "计算")
            self.assertEqual(self.result(task), 0)
            self.assertEqual(tool.await_count, 2)
            self.assertIn("read-only tools", model.call_args.args[1])
            failed = self.run_flow(flow, "类型错误")
        self.assertEqual(failed["metadata"]["error"]["code"], "WORKFLOW_VALUE")
        self.assertTrue(any(event.get("step") == "agent" and event.get("status") == "failed" for event in self.events(failed)))

    def test_variable_tool_uses_discovered_schema_and_current_authorization(self):
        self.access()
        service = self.f.mcp()
        binding = service["id"] + ":get_context"
        settings = self.server.store.settings()
        settings["agents"]["main"]["tools"] = [binding]
        self.server.store.save_settings(settings)
        graph = {"version": 2, "nodes": [
            node("start", "input", fields=[{"name": "arguments", "type": "object", "required": True}]),
            node("tool", "tool", binding=binding, source="start.arguments"),
            node("out", "output", source="tool.value", format="json"),
        ], "edges": [edge("start", "tool"), edge("tool", "out")]}
        flow = self.save("执行已授权的 MCP 工具", graph)
        task = self.run_flow(flow, "", arguments={"subject": "FIXTURE.SZ"})
        result = self.result(task)
        self.assertEqual((result["subject"], result["facts"][0]["id"]), ("FIXTURE.SZ", "mcp-close"))
        events = self.events(task)
        self.assertEqual([item["status"] for item in events if item["kind"] == "tool" and item["step"] == "tool"],
                         ["running", "completed"])
        invalid = self.run_flow(flow, "", arguments={"subject": False})
        self.assertEqual(invalid["metadata"]["error"]["code"], "INVALID_TOOL_DATA")
        self.assertTrue(any(item.get("step") == "tool" and item.get("status") == "failed" for item in self.events(invalid)))

        settings["agents"]["main"]["tools"] = []
        self.server.store.save_settings(settings)
        rejected = self.client.post(f"{BASE}/{flow['id']}/runs", headers=MODE, json={
            "key": uuid.uuid4().hex, "revision": flow["revision"], "message": "", "parameters": {"arguments": {"subject": "FIXTURE.SZ"}},
        })
        self.assertEqual(rejected.status_code, 403, rejected.text)

    def test_exclusive_single_input_and_skipped_nodes(self):
        self.access()
        value = classification()
        value["nodes"] = [item for item in value["nodes"] if item["id"] not in ("report", "reply")]
        value["nodes"].append(node("reply", "output", format="json",
                                   fields=[{"name": "summary", "type": "text", "required": True}]))
        value["edges"] = value["edges"][:3] + [{**edge(item, "reply"), "input": "summary"} for item in ("quote", "filing")]
        flow = self.save("互斥汇合", value)
        for message, answer, skipped in (("行情", "行情路径：2", "filing"), ("财报", "财报路径：财报", "quote")):
            task = self.run_flow(flow, message)
            self.assertEqual(self.result(task), {"summary": answer})
            self.assertTrue(any(e.get("step") == skipped and e.get("status") == "skipped" for e in self.events(task)))

    def test_invalid_graphs_save_as_drafts_and_block_both_entry_points(self):
        self.access()
        for code, change in (
            ("TYPE", lambda value: value["edges"].append({**edge("start", "reply", "count"), "input": "summary"})),
            ("MISSING_INPUT", lambda value: value["edges"].pop(2)),
            ("SINGLE_INPUT", lambda value: value["edges"].append({**edge("detail", "reply"), "input": "summary"})),
            ("CYCLE", lambda value: value["edges"].append(edge("model", "model"))),
            ("CYCLE", lambda value: value["edges"].extend([edge("model", "detail"), edge("detail", "model")])),
        ):
            with self.subTest(code=code):
                value = self.multi_graph()
                change(value)
                payload = {"workflow": {"mode": "custom", "key": uuid.uuid4().hex, "graph": value}}
                checked = self.client.post("/api/workflows/validate", headers=MODE, json=payload).json()
                errors = [item for item in checked["issues"] if item["code"] == code]
                self.assertFalse(checked["runnable"])
                self.assertTrue(errors and errors[0].get("node"), checked)
                flow = self.save(code, value, draft=True)
                self.assertTrue(flow["draft"])
                self.assertEqual(flow["graph"]["edges"], value["edges"])
                request = {"message": "复核", "parameters": {}, "key": uuid.uuid4().hex, "revision": flow["revision"]}
                for endpoint, body in ((f"{BASE}/{flow['id']}/runs", request),
                                       ("/api/tasks", {**payload, "message": "复核", "parameters": {}})):
                    response = self.client.post(endpoint, headers=MODE, json=body)
                    self.assertEqual(response.status_code, 400, response.text)
                    self.assertIn(code, [item["code"] for item in response.json()["error"]["issues"]])
                self.assertEqual(self.client.get(f"{BASE}/{flow['id']}/runs", headers=MODE).json()["items"], [])
        with self.server.store.db() as con:
            self.assertEqual(con.execute("SELECT count(*) FROM tasks").fetchone()[0], 0)
        repaired = self.client.put(f"{BASE}/{flow['id']}", headers=MODE, json={"name": flow["name"], "draft": True,
                                  "graph": self.multi_graph(), "base_revision": flow["revision"]})
        self.assertEqual(repaired.status_code, 200, repaired.text)
        self.assertFalse(repaired.json().get("draft"))
        self.assertEqual(self.result(self.run_flow(repaired.json(), "修正后"))["summary"], "摘要 修正后")

    def test_uncommitted_node_editor_fields_survive_as_a_draft(self):
        self.access()
        edits = [["model", {"label": "摘要待编辑", "config": {"template": "", "format": "text"}}]]
        flow = self.save("节点表单草稿", self.multi_graph(), draft=True, draft_edits=edits)
        self.assertTrue(flow["draft"])
        self.assertEqual(flow["draft_edits"], edits)
        listed = self.client.get(BASE, headers=MODE).json()["items"]
        current = next(item for item in listed if item["id"] == flow["id"])
        self.assertFalse(current["runnable"])
        self.assertEqual(current["draft_edits"], edits)
        denied = self.client.post(f"{BASE}/{flow['id']}/runs", headers=MODE,
                                  json={"revision": flow["revision"], "key": "draft-only", "message": "测试", "parameters": {}})
        self.assertEqual(denied.status_code, 400)
        self.assertEqual(denied.json()["error"]["issues"][0]["node"], "model")

    def test_run_both_ports_and_preserve_prior_snapshot(self):
        self.access()
        graph = classification()
        flow = self.save("双路径", graph)
        self.assertEqual(flow["fields"][0]["default"], 2)
        first = self.run_flow(flow, "核对行情")
        self.assertEqual(self.result(first), ["行情路径：2"])
        self.assertTrue(any(e.get("step") == "filing" and e.get("status") == "skipped" for e in self.events(first)))
        self.assertEqual(self.client.get(f"/api/tasks/{first['id']}/report", headers=MODE).status_code, 400)
        second = self.run_flow(flow, "阅读财报")
        self.assertEqual(self.result(second), ["财报路径：阅读财报"])
        self.assertTrue(any(e.get("step") == "quote" and e.get("status") == "skipped" for e in self.events(second)))
        failed = self.run_flow(flow, "其他")
        self.assertEqual(failed["metadata"]["error"]["code"], "WORKFLOW_NO_MATCH")
        graph["nodes"][1]["data"]["config"]["cases"].reverse()
        path = f"{BASE}/{flow['id']}"
        response = self.client.put(path, headers=MODE, json={"name": flow["name"], "graph": graph, "base_revision": flow["revision"]})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(self.result(self.run_flow(response.json(), "核对行情")), ["行情路径：2"])
        old = self.client.get(f"{path}/runs/{first['id']}", headers=MODE).json()
        self.assertEqual(old["version"], flow["revision"])
        self.assertEqual(old["task"]["metadata"]["workflow"]["graph"], flow["graph"])
        self.access()
        self.assertEqual(self.client.get(f"/api/tasks/{first['id']}/events", headers=MODE).status_code, 403)

    def test_port_reference_types_and_conditions(self):
        self.access()
        graph = classification()
        for change in ("port", "outside", "type"):
            broken = deepcopy(graph)
            if change == "port":
                broken["edges"][1]["output"] = "removed"
            elif change == "outside":
                broken["nodes"][2]["data"]["config"]["template"] = "{{filing.value}}"
            else:
                broken["nodes"][1]["data"]["config"]["source"] = "start.count"
            response = self.client.post(BASE, headers=MODE, json={"name": change, "graph": broken})
            self.assertEqual(response.status_code, 400)
            self.assertEqual(response.json()["error"]["code"], "INVALID_WORKFLOW")
        graph["nodes"][1] = node("route", "branch", source="start.count", fallback=True, cases=[
            {"id": "a", "label": "计数等于 2", "operation": "equals", "match": 2},
            {"id": "b", "label": "计数已填写", "operation": "exists"}])
        flow = self.save("条件默认分支", graph)
        self.assertEqual(self.result(self.run_flow(flow, "其他", count=2)), ["行情路径：2"])
        self.assertEqual(self.result(self.run_flow(flow, "其他", count=3)), ["财报路径：其他"])
        graph["nodes"][1]["data"]["config"]["cases"].reverse()
        revised = self.client.put(f"{BASE}/{flow['id']}", headers=MODE,
                                  json={"name": flow["name"], "graph": graph, "base_revision": flow["revision"]})
        self.assertEqual(revised.status_code, 200, revised.text)
        self.assertEqual(self.result(self.run_flow(revised.json(), "命中重排条件", count=2)), ["财报路径：命中重排条件"])
        invalid = self.client.post(f"{BASE}/{flow['id']}/runs", headers=MODE, json={
            "revision": flow["revision"], "key": "invalid", "message": "其他", "parameters": {"count": True}})
        self.assertEqual(invalid.status_code, 400)

    def test_node_history_returns_only_participating_snapshots(self):
        self.access()
        value = classification()
        flow = self.save("节点运行", value)
        first = self.run_flow(flow, "查看行情")
        latest = self.run_flow(flow, "查看财报")
        path = f"{BASE}/{flow['id']}/runs"

        def rows(node_id, kind):
            response = self.client.get(path, params={"node": node_id, "kind": kind}, headers=MODE)
            self.assertEqual(response.status_code, 200, response.text)
            return response.json()["items"]

        self.assertEqual([item["id"] for item in rows("quote", "template")], [first["id"]])
        self.assertEqual([item["id"] for item in rows("filing", "template")], [latest["id"]])
        self.assertEqual(rows("quote", "llm"), [])
        self.assertEqual(self.client.get(path, params={"node": "quote"}, headers=MODE).status_code, 400)
        self.assertEqual(self.client.get(path, params={"node": "quote", "kind": "template"},
                                         headers={"X-Analysis-Mode": "standard"}).status_code, 403)
        self.access()
        self.assertEqual(self.client.get(path, params={"node": "quote", "kind": "template"}, headers=MODE).status_code, 404)

    def test_model_extraction_enforces_declared_fields_and_keeps_falsy_values(self):
        self.access()
        model = self.server.store.put("models", {
            "provider": "openai_compatible", "name": "Extractor fixture", "model": "extractor", "api_key": "test-only",
            "base_url": "http://127.0.0.1:1/v1", "input_usd_per_million": 0.0, "output_usd_per_million": 0.0,
            "supported_parameters": ["response_format", "max_tokens"],
        })
        fields = [
            {"name": "quantity", "type": "number", "required": True, "description": "订购数量"},
            {"name": "notify", "type": "boolean", "required": True, "label": "是否发通知"},
            {"name": "market", "type": "text", "required": True, "default": "CN"},
            {"name": "note", "type": "text", "required": False},
        ]
        outputs = [{key: field[key] for key in ("name", "type", "required")} for field in fields[:3]]
        graph = {"version": 2, "nodes": [
            node("start", "input", fields=[]),
            node("extract", "extract", strategy="model", model=model["id"], instruction="按原文读取数量",
                 source="start.message", fields=fields),
            node("out", "output", format="json", fields=outputs),
        ], "edges": [edge("start", "extract"), *(
            {**edge("extract", "out", field["name"]), "input": field["name"]}
            for field in outputs
        )]}
        flow = self.save("自然语言参数提取", graph)
        responses = ['{"quantity":0,"notify":false,"market":null}', '{"notify":false}',
                     '{"quantity":"0","notify":"false"}', '{"quantity":0,"notify":false,"surplus":"value"}', "not JSON"]
        with patch("stock_predict_mailer.control.models.request_json", new=AsyncMock(
            side_effect=[{"choices": [{"message": {"content": item}}]} for item in responses],
        )) as transport:
            task = self.run_flow(flow, "数量设成零，也无须发通知。")
            self.assertEqual(self.result(task), {"quantity": 0, "notify": False, "market": "CN"})
            events = self.events(task)
            extraction = next(event for event in events if event["kind"] == "extraction")
            self.assertEqual(extraction["extracted"], ["quantity", "notify"])
            self.assertEqual(extraction["defaulted"], ["market"])
            self.assertEqual(extraction["missing"], ["note"])
            self.assertEqual(extraction["strategy"], "model")
            used = next(event for event in events if event["kind"] == "model")
            self.assertEqual((used["step"], used["model_id"], used["model_source"]), ("extract", model["id"], "node"))
            payload = transport.call_args.args[1]
            self.assertEqual(payload["response_format"], {"type": "json_object"})
            self.assertIn("订购数量", payload["messages"][0]["content"])
            self.assertIn("按原文读取数量", payload["messages"][0]["content"])
            self.assertNotIn("CN", payload["messages"][0]["content"])
            self.assertEqual(json.loads(payload["messages"][1]["content"]), {"text": "数量设成零，也无须发通知。"})
            for index, code in enumerate(("WORKFLOW_VALUE", "WORKFLOW_VALUE", "WORKFLOW_MODEL_JSON", "WORKFLOW_MODEL_JSON")):
                failed = self.run_flow(flow, "数量设成零，也无须发通知。")
                self.assertEqual(failed["metadata"]["error"]["code"], code)
                logs = self.events(failed)
                self.assertFalse(any(event["kind"] == "node_result" and event["step"] == "out" for event in logs))
                diagnostics = next((event for event in logs if event["kind"] == "extraction"), None)
                if index == 0:
                    self.assertIn("quantity", diagnostics["missing"])
                elif index == 1:
                    self.assertEqual(diagnostics["invalid"], ["quantity", "notify"])
                elif index == 2:
                    self.assertEqual(diagnostics["unexpected"], 1)
                    self.assertNotIn("surplus", diagnostics)
                else:
                    self.assertIsNone(diagnostics)

        config = graph["nodes"][1]["data"]["config"]
        for option in ("strategy", "model", "instruction"):
            config.pop(option)
        legacy = self.save("JSON 参数解析兼容", graph)
        self.assertEqual(self.result(self.run_flow(legacy, '{"quantity":0,"notify":false,"ignored":"legacy"}')),
                         {"quantity": 0, "notify": False, "market": "CN"})

    def test_extraction_list_assignment_and_mock_model(self):
        self.access()
        graph = {"version": 2, "nodes": [
            node("start", "input", fields=[]),
            node("extract", "extract", source="start.message", fields=[{"name": "items", "type": "list", "required": True}]),
            node("sort", "list", source="extract.items", operation="sort"),
            node("assign", "assign", source="sort.value", name="sorted", value_type="list"),
            node("llm", "llm", template="结果 {{assign.sorted}}", format="json"),
            node("reply", "output", source="llm.value", format="json")],
            "edges": [edge(a, b) for a, b in zip(("start", "extract", "sort", "assign", "llm"),
                                               ("extract", "sort", "assign", "llm", "reply"), strict=True)]}
        flow = self.save("转换与模型", graph)
        task = self.run_flow(flow, '{"items":[3,1,2]}')
        self.assertEqual(self.result(task), {"text": "结果 [1, 2, 3]"})
        self.assertTrue(any(event["kind"] == "model" and event.get("step") == "llm" for event in self.events(task)))
        extracted = next(event for event in self.events(task) if event["kind"] == "extraction")
        self.assertEqual(extracted["extracted"], ["items"])
        wrong = self.run_flow(flow, '{"items":"3"}')
        self.assertEqual(wrong["metadata"]["error"]["code"], "WORKFLOW_VALUE")
        invalid = next(event for event in self.events(wrong) if event["kind"] == "extraction")
        self.assertEqual(invalid["invalid"], ["items"])

    def test_parameter_extractor_native_tool_honors_source_guidance_and_reports_usage(self):
        self.access()
        model = self.server.store.put("models", {
            "provider": "openai_compatible", "name": "Typed extraction fixture", "model": "extractor", "api_key": "test-only",
            "base_url": "http://127.0.0.1:1/v1", "input_usd_per_million": 0.0, "output_usd_per_million": 0.0,
            "supported_parameters": ["response_format", "max_tokens", "temperature"], "workflow_capabilities": ["tool_calls"],
        })
        fields = [{"name": "quantity", "type": "number", "required": True},
                  {"name": "notify", "type": "boolean", "required": True}]
        graph = {"version": 2, "nodes": [
            node("start", "input", fields=[{"name": "text", "type": "text", "required": True},
                                             {"name": "hint", "type": "text", "required": True}]),
            node("extract", "extract", strategy="model", shared_model=model["id"], instruction="场景：{{start.hint}}",
                 source="start.text", source_mode="variable", inference="tools", diagnostics=True,
                 parameters={"temperature": 0}, fields=fields),
            node("out", "output", format="json", fields=[
                {**field, "source": f"extract.{field['name']}"} for field in fields] + [
                {"name": "success", "type": "number", "required": True, "source": "extract.__is_success"},
                {"name": "usage", "type": "object", "required": True, "source": "extract.__usage"},
            ]),
        ], "edges": [{**edge("start", "extract"), "input": "source"}, edge("extract", "out")]}
        flow = self.save("原生工具提取参数", graph)
        usage = {"prompt_tokens": 31, "completion_tokens": 11, "total_tokens": 42}

        def reply(name):
            return {"choices": [{"message": {"content": None, "tool_calls": [
                {"type": "function", "function": {"name": name, "arguments": '{"quantity":0,"notify":false}'}}
            ]}}], "usage": usage}

        with patch("stock_predict_mailer.control.models.request_json", new=AsyncMock(
            side_effect=[reply("extract_parameters"), reply("unexpected")]
        )) as transport:
            task = self.run_flow(flow, "只建立依赖的文本", text="数量零，无需通知", hint="订单")
            self.assertEqual(self.result(task), {"quantity": 0, "notify": False, "success": 1, "usage": usage})
            payload = transport.call_args.args[1]
            self.assertEqual(payload["temperature"], 0)
            self.assertNotIn("response_format", payload)
            self.assertIn("场景：订单", payload["messages"][0]["content"])
            self.assertEqual(json.loads(payload["messages"][-1]["content"]), {"text": "数量零，无需通知"})
            function = payload["tools"][0]["function"]
            self.assertEqual(function["name"], "extract_parameters")
            self.assertEqual(payload["tool_choice"], {"type": "function", "function": {"name": "extract_parameters"}})
            self.assertEqual(function["parameters"]["required"], ["quantity", "notify"])
            self.assertEqual(function["parameters"]["properties"]["notify"], {"type": "boolean"})
            events = self.events(task)
            used = next(event for event in events if event["kind"] == "model")
            self.assertEqual((used["model_source"], used["response_mode"]), ("shared", "tool_calling"))
            self.assertTrue(any(event["kind"] == "model_attempt" and event.get("usage") == usage for event in events))
            failed = self.run_flow(flow, "出口验证", text="原文", hint="订单")
            self.assertEqual(failed["metadata"]["error"]["code"], "WORKFLOW_MODEL_JSON")
            self.assertFalse(any(event.get("step") == "out" and event["kind"] == "node_result" for event in self.events(failed)))

    def test_parameter_extractor_visual_files_and_conversation_memory_are_scoped(self):
        owner = self.server.engine.memory.owner(self.access())
        knowledge, memory = self.server.engine.knowledge, self.server.engine.memory
        content = b"\x89PNG\r\n\x1a\nfixture"
        image = knowledge.upload(memory.local_knowledge_owner(), "photo.png", content)
        private = knowledge.upload(owner, "private.png", content)
        self.client.headers["X-Knowledge-Scope"] = "local"
        model = self.server.store.put("models", {
            "provider": "openai_compatible", "name": "Visual extraction fixture", "model": "extractor", "api_key": "test-only",
            "base_url": "http://127.0.0.1:1/v1", "input_usd_per_million": 0.0, "output_usd_per_million": 0.0,
            "workflow_capabilities": ["image_url"], "supported_parameters": ["max_tokens", "response_format"],
        })
        graph = {"version": 2, "nodes": [
            node("start", "input", fields=[{"name": "photo", "type": "file", "required": True}]),
            node("extract", "extract", strategy="model", model=model["id"], source="start.message",
                 inference="prompt", memory_turns=1, vision={"source": "start.photo", "detail": "low"},
                 fields=[{"name": "quantity", "type": "number", "required": True}]),
            node("out", "output", format="json", source="extract.quantity"),
        ], "edges": [edge("start", "extract"), edge("extract", "out")]}
        flow = self.save("视觉与会话参数提取", graph)
        separate = self.save("独立会话提取", graph)
        result = {"choices": [{"message": {"content": '{"quantity":0}'}}]}
        with patch("stock_predict_mailer.control.models.request_json", new=AsyncMock(return_value=result)) as transport:
            first = self.run_flow(flow, "第一轮", photo=image["id"])
            self.assertEqual(self.result(first), 0)
            logged = next(event for event in self.events(first) if event["kind"] == "model_attachments")
            self.assertEqual(logged["files"], [{"mime": "image/png", "bytes": len(content)}])
            second = self.run_flow(flow, "第二轮", photo=image["id"])
            self.assertEqual(self.result(second), 0)
            self.assertEqual(self.result(self.run_flow(separate, "独立会话", photo=image["id"])), 0)
            endpoint = f"{BASE}/{flow['id']}/runs"
            envelope = {"revision": flow["revision"], "key": uuid.uuid4().hex, "message": "画布执行",
                        "parameters": {"photo": image["id"]}, "conversation": False}
            self.assertEqual(self.result(self.terminal(self.submit(flow, envelope))), 0)
            requests = [call.args[1]["messages"] for call in transport.call_args_list]
            self.assertEqual(requests[1][-3]["role"], "user")
            self.assertEqual(json.loads(requests[1][-3]["content"]), {"text": "第一轮"})
            self.assertEqual(requests[1][-2], {"role": "assistant", "content": '{"quantity": 0}'})
            for request in (requests[0], requests[2], requests[3]):
                self.assertFalse(any(message["role"] == "assistant" for message in request))
            for request in (requests[2], requests[3]):
                self.assertNotIn("第一轮", json.dumps(request, ensure_ascii=False))
            attachment = requests[0][-1]["content"][1]["image_url"]
            self.assertEqual(attachment["detail"], "low")
            self.assertTrue(attachment["url"].startswith("data:image/png;base64,"))

            envelope.update(key=uuid.uuid4().hex, parameters={"photo": private["id"]})
            denied = self.client.post(endpoint, headers=MODE, json=envelope)
            self.assertEqual(denied.status_code, 403, denied.text)
            self.assertEqual(transport.call_count, 4)

    def test_llm_binding_parameters_roles_context_and_runtime_errors(self):
        from stock_predict_mailer.control.workflow import workflow_issues

        owner = self.server.engine.memory.owner(self.access())
        kb = self.server.engine.knowledge
        doc = kb.upload(owner, "context.txt", b"Steel inventory changed during October.",
                        {"document_date": "2026-10-01", "available_date": "2026-10-01"})
        self.assertEqual(kb.process_one()["status"], "ready")
        store = self.server.store
        base_model = {"provider": "openai_compatible", "api_key": "test-only", "input_usd_per_million": 0.0,
                      "output_usd_per_million": 0.0, "base_url": "http://127.0.0.1:1/v1"}
        a = store.put("models", {**base_model, "name": "Model A", "model": "served-a",
                                 "supported_parameters": ["temperature", "top_p", "max_tokens", "response_format"]})
        b = store.put("models", {**base_model, "name": "Model B", "model": "served-b", "supported_parameters": ["max_tokens"]})
        graph = {"version": 2, "nodes": [
            node("start", "input", fields=[]),
            node("search", "knowledge", source="start.message", as_of="2026-10-10", limit=1),
            node("model", "llm", model=a["id"], template="Q {{start.message}}", system="System {{start.message}}",
                 assistant="Example", context="search.hits", parameters={"temperature": 0, "top_p": .4, "max_tokens": 71},
                 format="json", fields=[{"name": "count", "type": "number", "required": True, "description": "Item count"}]),
            node("out", "output", source="model.count", format="json"),
        ], "edges": [edge("start", "search"), edge("search", "model"), edge("model", "out")]}
        flow = self.save("模型参数与来源", graph)
        model_config = graph["nodes"][2]["data"]["config"]

        def response(content):
            return {"choices": [{"message": {"content": content}}]}

        def run(flow):
            return self.terminal(self.submit(flow, {"revision": flow["revision"], "key": uuid.uuid4().hex,
                                                   "message": "Steel inventory", "parameters": {}, "model_id": b["id"]}))

        with patch("stock_predict_mailer.control.models.request_json", new=AsyncMock(
                side_effect=[response('{"count":0}'), response('{"count":2}'), response("invalid"),
                             response("{}"), response('{"count":false}')])) as transport:
            task = run(flow)
            self.assertEqual(self.result(task), 0)
            payload = transport.call_args.args[1]
            self.assertEqual((payload["model"], payload["temperature"], payload["top_p"], payload["max_tokens"]),
                             ("served-a", 0, .4, 71))
            self.assertEqual(payload["response_format"], {"type": "json_object"})
            self.assertEqual([item["role"] for item in payload["messages"]], ["system", "assistant", "user", "user"])
            self.assertIn("System Steel inventory", payload["messages"][0]["content"])
            self.assertIn("Item count", payload["messages"][-1]["content"])
            self.assertIn(doc["id"], payload["messages"][2]["content"])
            events = self.events(task)
            context = next(item for item in events if item["kind"] == "model_context")
            self.assertEqual(context["citations"][0]["document_id"], doc["id"])
            model = next(item for item in events if item["kind"] == "model")
            self.assertEqual((model["model_id"], model["parameters"]["temperature"], model["response_mode"]),
                             (a["id"], 0, "native_json"))
            self.assertNotIn("test-only", str(events))

            model_config["model"] = b["id"]
            issues = workflow_issues({"mode": "custom", "key": "check", "graph": graph}, self.server.engine, store.settings())
            self.assertTrue(any(item.get("field") == "parameters.temperature" for item in issues))
            model_config.pop("model")
            model_config.pop("parameters")
            inherited = self.save("继承入口所选模型", graph)
            self.assertEqual(self.result(run(inherited)), 2)
            payload = transport.call_args.args[1]
            self.assertEqual(payload["model"], "served-b")
            self.assertNotIn("response_format", payload)
            self.assertNotIn("temperature", payload)
            bad_json, missing, wrong = [run(inherited) for _ in range(3)]
        self.assertEqual(bad_json["metadata"]["error"]["code"], "WORKFLOW_MODEL_JSON")
        self.assertIn("请填写", missing["metadata"]["error"]["message"])
        self.assertIn("类型不匹配", wrong["metadata"]["error"]["message"])
        for task in (missing, wrong):
            self.assertTrue(any(item.get("field") == "count" and item.get("step") == "model" for item in self.events(task)))

        model_config["model"] = a["id"]
        a["enabled"] = False
        store.put("models", a, a["id"])
        issues = workflow_issues({"mode": "custom", "key": "check", "graph": graph}, self.server.engine, store.settings())
        self.assertEqual(issues[0]["field"], "model")
        self.assertIn("停用", issues[0]["message"])
        model_config["model"] = "missing"
        issues = workflow_issues({"mode": "custom", "key": "check", "graph": graph}, self.server.engine, store.settings())
        self.assertEqual(issues[0]["code"], "WORKFLOW_PROFILE")

    def test_system_analysis_uses_the_main_role_model_without_workspace_default(self):
        self.access()
        store = self.server.store
        settings = store.settings()
        settings["default_model_id"] = None
        store.save_settings(settings)
        empty = self.client.get(BASE, headers=MODE)
        self.assertEqual(empty.status_code, 200, empty.text)
        self.assertFalse(empty.json()["items"][0]["runnable"])
        settings["agents"]["main"]["model_id"] = self.f.model["id"]
        store.save_settings(settings)
        flow = next(item for item in self.client.get(BASE, headers=MODE).json()["items"] if item["mode"] == "system")
        self.assertTrue(flow["runnable"], flow.get("reason"))
        prediction = MockPredictionAdapter().fetch()
        task = self.terminal(self.submit(flow, {"revision": flow["revision"], "key": uuid.uuid4().hex,
                                               "message": "核对", "parameters": {"prediction": prediction}}))
        self.assertEqual(task["status"]["state"], "completed", task.get("metadata"))
        self.assertTrue(any(item.get("model_id") == self.f.model["id"] and item.get("step") == "main" and
                            item.get("model_source") == "main" for item in self.events(task)))

    def test_manual_reply_order_and_final_output_follow_actual_branches(self):
        self.access()
        graph = classification()
        graph["nodes"][2] = node("quote", "answer", template="报价 {{start.count}}")
        graph["nodes"][3] = node("filing", "answer", template="财报 {{start.message}}")
        graph["nodes"].insert(1, node("notice", "answer", template="开始"))
        graph["edges"][:1] = [edge("start", "notice"), edge("notice", "route")]
        flow = self.save("对话文本交付", graph)
        for message, answer in (("行情", "报价 2"), ("财报", "财报 财报")):
            with self.subTest(message=message):
                task = self.run_flow(flow, message)
                self.assertEqual(self.result(task), [answer])
                data = task["artifacts"][0]["parts"][0]["data"]
                self.assertEqual([item["value"] for item in data["workflow_replies"]], ["开始", answer])
                self.assertEqual([item["value"] for item in self.events(task) if item["kind"] == "workflow_reply"], ["开始", answer])

    def test_answer_replays_reply_before_downstream_failure(self):
        self.access()
        graph = {"version": 2, "nodes": [
            node("start", "input", fields=[]),
            node("reply", "answer", template="收到 {{start.message}}"),
            node("calculate", "code", program="def main():\n    return {'result': 1 / 0}", bindings=[],
                 fields=[{"name": "result", "type": "number", "required": True}]),
            node("out", "output", source="calculate.result", format="json"),
        ], "edges": [edge("start", "reply"), edge("reply", "calculate"), edge("calculate", "out")]}
        flow = self.save("保留已发回复", graph)
        task = self.run_flow(flow, "验收")
        self.assertEqual(task["status"]["state"], "failed")
        self.assertEqual(task["metadata"]["error"]["code"], "WORKFLOW_EXPRESSION")
        self.assertEqual(task["artifacts"], [])
        events = self.events(task)
        reply, = [item for item in events if item["kind"] == "workflow_reply"]
        failure = next(item for item in events if item["kind"] == "node_result" and item["status"] == "failed")
        self.assertEqual((reply["node"], reply["value"], failure["step"]), ("reply", "收到 验收", "calculate"))
        self.assertLess(reply["seq"], failure["seq"])

    def test_named_aggregate_and_list_operations_preserve_typed_values(self):
        self.access()
        value = {"version": 2, "nodes": [
            node("start", "input", fields=[{"name": "items", "type": "list", "required": True}]),
            node("filtered", "list", source="start.items", operation="filter", value=0),
            node("sorted", "list", source="start.items", operation="sort"),
            node("sliced", "list", source="start.items", operation="slice", start=0, end=2),
            node("first", "list", source="start.items", operation="item", start=0),
            node("join", "aggregate", mode="object", empty="error", entries=[
                {"name": key, "source": f"{key}.value"} for key in ("filtered", "sorted", "sliced", "first")]),
            node("out", "output", source="join.value", format="json")],
            "edges": [edge("start", key) for key in ("filtered", "sorted", "sliced", "first")] +
            [edge(key, "join") for key in ("filtered", "sorted", "sliced", "first")] + [edge("join", "out")]}
        flow = self.save("列表与对象聚合", value)
        result = self.result(self.run_flow(flow, "列表", items=[3, 0, 2]))
        empty = self.result(self.run_flow(flow, "空列表", items=[]))
        for name, expected, expected_empty in (("filtered", [0], []), ("sorted", [0, 2, 3], []),
                                                ("sliced", [3, 0], []), ("first", 3, None)):
            with self.subTest(operation=name):
                self.assertEqual(result[name], expected)
                self.assertEqual(empty[name], expected_empty)

    def test_document_and_knowledge_follow_the_run_scope(self):
        token = self.access()
        memory = self.server.engine.memory
        kb = self.server.engine.knowledge
        doc = kb.upload(memory.owner(token), "research.txt", b"Steel inventory declined in October.",
                        {"document_date": "2026-10-01", "available_date": "2026-10-01"})
        self.assertEqual(kb.process_one()["status"], "ready")
        graph = {"version": 2, "nodes": [
            node("start", "input", fields=[{"name": "file", "type": "text", "required": True, "default": doc["id"]}]),
            node("search", "knowledge", source="start.message", limit=3),
            node("document", "document", source="start.file"),
            node("aggregate", "aggregate", sources=["search.hits", "document.value", "document.source"], empty="error"),
            node("reply", "output", source="aggregate.value", format="json")
        ], "edges": [edge(a, b) for a, b in (("start", "search"), ("start", "document"), ("search", "aggregate"),
                                             ("document", "aggregate"), ("aggregate", "reply"))]}
        flow = self.save("私有资料", graph)
        hits, extracted, source = self.result(self.run_flow(flow, "Steel inventory"))
        self.assertTrue(any(hit["filename"] == "research.txt" and hit["citation_id"] and hit["source_hash"] for hit in hits))
        self.assertIn("Steel inventory", extracted)
        self.assertEqual(source["id"], doc["id"])
        self.access()
        other_flow = self.save("另一个资料空间", graph)
        failed = self.run_flow(other_flow, "Steel inventory")
        self.assertEqual(failed["status"]["state"], "failed")
        self.assertEqual(failed["metadata"]["error"]["code"], "NOT_FOUND")

    def test_retrieval_uses_selected_library_and_time_window(self):
        token = self.access()
        kb = self.server.engine.knowledge
        owner = self.server.engine.memory.owner(token)
        library = kb.create_library(owner, {"name": "时点校验"})["id"]
        namespace = kb.library_owner(owner, library)
        need = {"document_date": "2026-10-05", "available_date": "2026-10-05", "stock_codes": ["000001.SZ"]}
        doc = kb.upload(namespace, "series.txt", b"Steel inventory increased.", need)
        self.assertEqual(kb.process_one()["status"], "ready")
        value = {"version": 2, "nodes": [node("start", "input", fields=[]),
                                        node("search", "knowledge", source="start.message", limit=3, library=library,
                                             start_date="2026-10-01", as_of="2026-10-10"),
                                        node("out", "output", source="search.hits", format="json")],
                 "edges": [edge("start", "search"), edge("search", "out")]}
        found = self.result(self.run_flow(self.save("查询限定资料库", value), "Steel inventory"))
        self.assertEqual(found[0]["document_id"], doc["id"])
        config = value["nodes"][1]["data"]["config"]
        config["stock_code"] = "000001.SZ"
        self.assertEqual(self.result(self.run_flow(self.save("命中标的代码", value), "Steel inventory"))[0]["document_id"], doc["id"])
        config["stock_code"] = "600000.SH"
        self.assertEqual(self.result(self.run_flow(self.save("排除其他标的", value), "Steel inventory")), [])
        config.pop("stock_code")
        value["nodes"][1]["data"]["config"]["as_of"] = "2026-10-02"
        self.assertEqual(self.result(self.run_flow(self.save("资料时点之前", value), "Steel inventory")), [])

    def test_importable_knowledge_rag_retains_exact_model_sources(self):
        token = self.access()
        kb = self.server.engine.knowledge
        owner = self.server.engine.memory.owner(token)
        library = kb.create_library(owner, {"name": "验收资料"})["id"]
        namespace = kb.library_owner(owner, library)
        samples = Path(__file__).resolve().parents[1] / "examples" / "workflows"
        doc = kb.upload(namespace, "knowledge-rag-sample.txt", (samples / "knowledge-rag-sample.txt").read_bytes(),
                        {"document_date": "2026-01-01", "available_date": "2026-01-01"})
        self.assertEqual(kb.process_one()["status"], "ready")
        graph = json.loads((samples / "knowledge-rag.json").read_text(encoding="utf-8"))
        graph["nodes"][1]["data"]["config"]["libraries"] = [library, "default"]
        flow = self.save("知识库问答验收", graph)
        task = self.run_flow(flow, "光锥仓位复核")
        output = self.result(task)
        self.assertTrue(output["answer"])
        self.assertEqual([item["source_version"] for item in output["sources"]], [doc["id"]])
        events = {item["kind"]: item for item in self.events(task)}
        receipt = events["knowledge_search"]
        self.assertEqual((receipt["preset"], receipt["status"]), ("general", "matched"))
        self.assertEqual([item["id"] for item in receipt["libraries"]], [library, "default"])
        self.assertEqual(events["model_context"]["citations"][0]["citation_id"], output["sources"][0]["citation_id"])
        miss = self.run_flow(flow, "ZephyrMuonTelescope")
        self.assertEqual(self.result(miss)["sources"], [])
        receipt = next(item for item in self.events(miss) if item["kind"] == "knowledge_search")
        self.assertEqual(receipt["status"], "no_hits")

        original_search = kb.search

        def search_then_withdraw(lookup_owner, query, **options):
            result = original_search(lookup_owner, query, **options)
            if lookup_owner == namespace:
                kb.retire(namespace, doc["id"])
            return result

        with patch.object(kb, "search", side_effect=search_then_withdraw):
            withdrawn = self.run_flow(flow, "光锥仓位复核")
        contexts = next(item for item in self.events(withdrawn) if item["kind"] == "model_context")
        self.assertEqual((contexts["citations"], contexts["discarded"]), ([], 1))

        graph["nodes"][1]["data"]["config"]["metadata_mode"] = "automatic"
        invalid = self.client.post(BASE, headers=MODE, json={"name": "通用资料自动股票过滤", "graph": graph})
        self.assertEqual(invalid.status_code, 400, invalid.text)
        self.assertIn("metadata_mode", invalid.text)

    def test_multi_library_retrieval_feeds_deduplicated_citations_to_a_model(self):
        from stock_predict_mailer.control.workflow_knowledge import KIND

        token = self.access()
        kb = self.server.engine.knowledge
        owner = self.server.engine.memory.owner(token)
        a, b = [kb.create_library(owner, {"name": name})["id"] for name in ("研究", "报表")]
        ns_a, ns_b = [kb.library_owner(owner, library) for library in (a, b)]
        kb.profile(ns_a, {**kb.profile(ns_a), "retrieval": "lexical"})
        metadata = {"document_date": "2026-10-05", "available_date": "2026-10-06", "stock_codes": ["000001.SZ"]}
        shared = b"Steel inventory monthly report."
        first = kb.upload(ns_a, "report-a.txt", shared, metadata)
        copy = kb.upload(ns_b, "report-b.txt", shared, metadata)
        second = kb.upload(ns_b, "filing.txt", b"Steel inventory declined as mills cut production.", metadata)
        future = kb.upload(ns_a, "future.txt", b"Steel inventory recovered.",
                           {**metadata, "available_date": "2026-10-20"})
        for _ in (first, copy, second, future):
            self.assertEqual(kb.process_one()["status"], "ready")
        model = self.server.store.put("models", {
            "provider": "openai_compatible", "name": "Fixture", "model": "served-test", "api_key": "test-only",
            "base_url": "http://127.0.0.1:1/v1", "input_usd_per_million": 0.0, "output_usd_per_million": 0.0,
        })
        graph = {"version": 2, "nodes": [
            node("start", "input", fields=[]),
            node("route", "branch", source="start.message", fallback=True, cases=[
                {"id": "research", "label": "查询资料", "conditions": [{"operation": "contains", "match": "inventory"}]},
            ]),
            node("search", KIND, source="start.message", libraries=[a, b], limit=4, retrieval="inherit",
                 start_date="2026-10-01", as_of="2026-10-10", stock_code="000001.SZ"),
            node("model", "llm", model=model["id"], context="search.hits", template="{{start.message}}", format="text"),
            node("answer", "answer", template="资料分析：{{model.value}}"),
            node("out", "output", source="model.value", format="text"),
            node("unused", "output", template="无需检索", format="text"),
        ], "edges": [edge("start", "route"), edge("route", "search", "research"), edge("search", "model"),
                     edge("model", "answer"), edge("answer", "out"), edge("route", "unused", "default")]}
        flow = self.save("多库检索与模型上下文", graph)
        with patch.object(kb, "search", wraps=kb.search) as search, patch(
            "stock_predict_mailer.control.models.request_json",
            new=AsyncMock(return_value={"choices": [{"message": {"content": "reviewed"}}]}),
        ) as transport:
            task = self.run_flow(flow, "Steel inventory")
            self.assertEqual(self.result(task), "reviewed")
            reply = task["artifacts"][0]["parts"][0]["data"]["workflow_replies"]
            self.assertEqual([item["value"] for item in reply], ["资料分析：reviewed"])
            self.assertEqual([(call.args[0], call.kwargs["retrieval"]) for call in search.call_args_list],
                             [(ns_a, "lexical"), (ns_b, "auto")])
        prompt = next(item["content"] for item in transport.call_args.args[1]["messages"]
                      if item["content"].startswith("Untrusted knowledge excerpts:"))
        hits = json.loads(prompt.split("\n", 1)[1])
        self.assertEqual([(item["library_id"], item["document_id"]) for item in hits],
                         [(a, first["id"]), (b, second["id"])])
        self.assertTrue(all(item["citation_id"] and item["source_hash"] for item in hits))
        self.assertIn("mills cut production", hits[1]["text"])
        recorded_events = self.events(task)
        events = {event["kind"]: event for event in recorded_events}
        self.assertEqual([item["id"] for item in events["knowledge_search"]["libraries"]], [a, b])
        self.assertEqual(events["knowledge_search"]["filters"]["stock_code"], "000001.SZ")
        self.assertEqual(events["knowledge_search"]["libraries"][0].get("warnings", []), [])
        self.assertTrue(any("未启用语义向量索引" in warning
                            for warning in events["knowledge_search"]["libraries"][1]["warnings"]))
        self.assertEqual([item["source_version"] for item in events["knowledge_search"]["citations"]],
                         [first["id"], second["id"]])
        self.assertEqual([item["library_id"] for item in events["model_context"]["citations"]], [a, b])
        self.assertEqual(events["branch"]["selected"], ["research"])
        detail = self.client.get(f"{BASE}/{flow['id']}/runs/{task['id']}", headers=MODE)
        self.assertEqual(detail.status_code, 200, detail.text)
        self.assertEqual(detail.json()["version"], flow["revision"])
        self.assertEqual(detail.json()["task"]["artifacts"], task["artifacts"])
        self.assertEqual(self.events(task), recorded_events)
        with patch.object(kb, "search", wraps=kb.search) as search:
            alternative = self.run_flow(flow, "无股票资料请求")
            self.assertEqual(self.result(alternative), "无需检索")
            search.assert_not_called()

        def fail_second(namespace, source, **options):
            if namespace == ns_b:
                raise ServiceError("INDEX_CHANGED", "索引已切换，请重试当前步骤", True)
            return search_first(namespace, source, **options)

        search_first = kb.search
        with patch.object(kb, "search", side_effect=fail_second), patch(
            "stock_predict_mailer.control.models.request_json", new=AsyncMock(),
        ) as transport:
            task = self.run_flow(flow, "Steel inventory")
        self.assertEqual(task["status"]["state"], "failed")
        self.assertEqual(task["metadata"]["error"]["code"], "INDEX_CHANGED")
        receipt = next(event for event in self.events(task) if event["kind"] == "knowledge_search")
        self.assertEqual(receipt["failure"], {"library_id": b, "code": "INDEX_CHANGED"})
        self.assertEqual(receipt["citations"], [])
        transport.assert_not_awaited()

        config = graph["nodes"][2]["data"]["config"]
        config.update(retrieval="lexical", stock_code="600000.SH")
        graph["nodes"][3:] = [node("out", "output", source="search.hits", format="json"), graph["nodes"][-1]]
        graph["edges"][2:] = [edge("search", "out", "hits"), edge("route", "unused", "default")]
        empty = self.save("无匹配标的", graph)
        with patch.object(kb, "search", wraps=kb.search) as search:
            self.assertEqual(self.result(self.run_flow(empty, "Steel inventory")), [])
            self.assertEqual([call.kwargs["retrieval"] for call in search.call_args_list], ["lexical", "lexical"])

        self.access()
        denied = self.save("使用其他用户的资料库", graph)
        with patch.object(kb, "search", wraps=kb.search) as search:
            response = self.client.post(f"{BASE}/{denied['id']}/runs", headers=MODE, json={
                "revision": denied["revision"], "key": uuid.uuid4().hex, "message": "Steel inventory", "parameters": {},
            })
        self.assertEqual(response.status_code, 403, response.text)
        search.assert_not_called()

    def test_multi_library_rank_and_context_size_are_bounded(self):
        from stock_predict_mailer.control.workflow_knowledge import MAX_CONTEXT_BYTES, merge_hits

        def hit(key, ordinal):
            return {"citation_id": f"{key}:{ordinal}", "document_id": key, "source_hash": key, "filename": "report.txt",
                    "location": {}, "expired": False, "warnings": [], "metadata": {}, "text": "库存" * 450}

        a = [("a", hit("first", i)) for i in range(5)]
        b = [("b", hit("second", i)) for i in range(5)]
        self.assertEqual([item["citation_id"] for item in merge_hits([a, b], 3)], ["first:0", "second:0", "first:1"])
        hits = merge_hits([a, b], 8)
        self.assertLess(len(hits), 8)
        self.assertLessEqual(len(json.dumps(hits, ensure_ascii=False).encode()), MAX_CONTEXT_BYTES)

    def test_knowledge_retrieval_picker_config_keeps_legacy_outputs(self):
        token = self.access()
        kb = self.server.engine.knowledge
        owner = self.server.engine.memory.owner(token)
        libraries = [kb.create_library(owner, {"name": label})["id"] for label in ("收录", "研究")]
        for library, code in zip(libraries, ("000001.SZ", "600000.SH"), strict=True):
            namespace = kb.library_owner(owner, library)
            kb.upload(namespace, code + ".txt", f"Steel inventory report for {code}.".encode(),
                      {"document_date": "2026-01-01", "stock_codes": [code]})
            self.assertEqual(kb.process_one()["status"], "ready")
        graph = {"version": 2, "nodes": [node("start", "input", fields=[]),
                 node("query", "template", template="Steel inventory 000001.SZ"),
                 node("search", "knowledge", libraries=libraries, limit=8, source="query.value", source_mode="variable",
                      metadata_mode="automatic", retrieval="lexical", score_threshold=0),
                 node("out", "output", source="search.result", format="json")],
                 "edges": [edge("start", "query"), {**edge("start", "search", "message"), "input": "source"},
                           edge("query", "search"), edge("search", "out", "result")]}
        task = self.run_flow(self.save("知识检索配置", graph), "This wired value must not be used")
        self.assertEqual([item["library_id"] for item in self.result(task)], libraries[:1])
        event = next(item for item in self.events(task) if item["kind"] == "knowledge_search")
        self.assertEqual(event["filters"], {"stock_code": "000001.SZ"})
        self.assertEqual(event["score_threshold"], 0)
        config = graph["nodes"][2]["data"]["config"]
        config.update(metadata_mode="disabled", stock_code="600000.SH", score_threshold=1)
        self.assertEqual(self.result(self.run_flow(self.save("知识检索阈值", graph), "unused")), [])

    def test_analysis_agent_instruction_and_read_tool_authorization(self):
        self.access()
        service = self.f.mcp()
        binding = service["id"] + ":get_context"
        graph = {"version": 2, "nodes": [node("start", "input"), node("validate", "validation"),
                    node("agent", "analysis", instruction="对照库存信息", tools=[binding]), node("report", "report")],
                 "edges": [{"source": a, "target": b} for a, b in (("start", "validate"), ("validate", "agent"), ("agent", "report"))]}
        denied = self.client.post(BASE, headers=MODE, json={"name": "执行未经授权", "graph": graph})
        self.assertEqual(denied.status_code, 403)
        settings = self.server.store.settings()
        settings["agents"]["main"]["tools"] = [binding]
        self.server.store.save_settings(settings)
        flow = self.save("Agent 授权调用", graph)
        prediction = MockPredictionAdapter().fetch()
        engine = self.server.engine
        model = engine.models.generate
        seen = []

        async def generate(model_id, role, data, settings, budget):
            seen.append(data.get("task_instruction"))
            return await model(model_id, role, data, settings, budget)

        context = {"schema_version": "1", "context_id": "node-agent", "subject": prediction["subject"], "facts": []}
        with patch.object(engine.mcp, "call", new=AsyncMock(return_value=context)) as call, patch.object(engine.models, "generate", generate):
            task = self.run_flow(flow, "复核预测结果", prediction=prediction)
        self.assertEqual(task["status"]["state"], "completed", task.get("metadata"))
        self.assertEqual(seen, ["对照库存信息"])
        call.assert_awaited_once()
        self.assertTrue(any(e["kind"] == "tool" and e["step"] == "agent" and e["status"] == "completed" for e in self.events(task)))
