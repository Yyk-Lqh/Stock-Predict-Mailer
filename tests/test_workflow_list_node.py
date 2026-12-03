"""Exercise list processing through saved graphs, task events and file permissions."""
import unittest
import uuid
from copy import deepcopy

import test_workflow_chat
import test_workflow_nodes
from test_workflow_chat import BASE, MODE
from test_workflow_nodes import edge, node


def field(name, kind, *, source=None, required=True):
    return {"name": name, "type": kind, "required": required, **({"source": source} if source else {})}


def pipeline_graph(inputs, config, outputs, *, wired=None):
    upstream = {**edge("start", "list", wired), "input": "source"} if wired else edge("start", "list")
    return {"version": 2, "nodes": [
        node("start", "input", fields=inputs),
        node("list", "list", **config),
        node("out", "output", format="json", fields=outputs),
    ], "edges": [upstream, edge("list", "out")]}


class ListOperatorTests(unittest.TestCase):
    setUp = test_workflow_chat.WorkflowChatTests.setUp
    tearDown = test_workflow_chat.WorkflowChatTests.tearDown
    access = test_workflow_chat.WorkflowChatTests.access
    save = test_workflow_chat.WorkflowChatTests.save
    submit = test_workflow_chat.WorkflowChatTests.submit
    terminal = test_workflow_chat.WorkflowChatTests.terminal
    events = test_workflow_nodes.VariableWorkflowTests.events
    result = test_workflow_nodes.VariableWorkflowTests.result

    @staticmethod
    def request(flow, **parameters):
        return {"key": uuid.uuid4().hex, "message": "", "revision": flow["revision"],
                "parameters": parameters, "conversation": False}

    def run_saved(self, flow, **parameters):
        return self.terminal(self.submit(flow, self.request(flow, **parameters)))

    def test_filter_sort_and_top_n_with_typed_variable_and_saved_history(self):
        self.access()
        config = {"source": "start.items", "pipeline": {
            "item_type": "number",
            "filter": {"field": "value", "operator": "ge", "ref": "start.floor"},
            "sort": {"field": "value", "order": "desc"},
            "selection": {"mode": "top", "count": 2},
        }}
        graph = pipeline_graph([field("items", "list"), field("floor", "number")], config, [
            field("values", "list", source="list.result"),
            field("alias", "list", source="list.value"),
            field("last", "number", source="list.last_record"),
            field("first", "number"),
        ])
        graph["edges"].append({**edge("list", "out", "first_record"), "input": "first"})
        saved = self.save("筛选排序后取前两项", graph)
        numbers = [-4, 0, 5, 0, 3]
        task = self.run_saved(saved, items=numbers, floor=0)
        self.assertEqual(self.result(task), {"values": [5, 3], "alias": [5, 3], "first": 5, "last": 3})
        applied = next(item for item in self.events(task) if item["kind"] == "workflow_list")
        self.assertEqual((applied["input_count"], applied["filtered_count"], applied["output_count"]), (5, 4, 2))
        self.assertEqual(applied["filter"], {"field": "value", "operator": "ge", "source": "variable"})
        self.assertEqual(applied["selection"], config["pipeline"]["selection"])
        frozen = task["metadata"]["workflow"]["graph"]["nodes"][1]["data"]["config"]
        self.assertEqual(frozen, config)
        trace = self.client.get(f"{BASE}/{saved['id']}/runs/{task['id']}", headers=MODE)
        self.assertEqual(trace.status_code, 200, trace.text)
        definitions = self.client.get(BASE, headers=MODE).json()["items"]
        current = next(item for item in definitions if item["id"] == saved["id"])
        self.assertEqual(current["graph"]["nodes"][1]["data"]["config"], config)

    def test_select_nth_keeps_original_type_and_ignores_a_superseded_wire(self):
        self.access()
        config = {"source": "start.items", "source_mode": "variable",
                  "pipeline": {"item_type": "any", "selection": {"mode": "nth", "count": 2}}}
        graph = pipeline_graph([field("items", "list"), field("alternative", "list")], config, [
            field("values", "list", source="list.result"),
            field("first", "any", source="list.first_record", required=False),
            field("last", "any", source="list.last_record", required=False),
        ], wired="alternative")
        saved = self.save("手选变量覆盖旧连线", graph)
        result = self.result(self.run_saved(saved, items=[0, False, ""], alternative=[1, 2]))
        self.assertEqual(result, {"values": [False], "first": False, "last": False})
        self.assertIs(result["values"][0], False)
        self.assertEqual(self.result(self.run_saved(saved, items=[0], alternative=[1, 2])),
                         {"values": [], "first": None, "last": None})

    def test_filter_keeps_nested_boolean_and_number_values_distinct(self):
        self.access()
        config = {"source": "start.items", "pipeline": {"item_type": "any", "filter": {
            "field": "value", "operator": "eq", "value": {"nested": [False, 1.0]},
        }}}
        graph = pipeline_graph([field("items", "list")], config, [field("values", "list", source="list.result")])
        saved = self.save("精确筛选嵌套 JSON", graph)
        matching = {"nested": [False, 1]}
        task = self.run_saved(saved, items=[{"nested": [0, 1]}, matching])
        self.assertEqual(self.result(task), {"values": [matching]})
        receipt = next(item for item in self.events(task) if item["kind"] == "workflow_list")
        self.assertEqual((receipt["input_count"], receipt["filtered_count"]), (2, 1))

    def test_list_output_budget_counts_values_once_across_output_aliases(self):
        self.access()
        graph = pipeline_graph([field("items", "list")],
                               {"source": "start.items", "pipeline": {"item_type": "text"}},
                               [field("values", "list", source="list.result")])
        saved = self.save("较长列表", graph)
        items = [character * 2900 for character in "ABC"]
        self.assertEqual(self.result(self.run_saved(saved, items=items)), {"values": items})

    def test_file_metadata_filter_routes_an_authorized_typed_record(self):
        owner_key = self.access()
        owner = self.server.engine.memory.owner(owner_key)
        knowledge = self.server.engine.knowledge
        report = knowledge.upload(owner, "review.txt", b"Approved stock report.", None)
        self.assertEqual(knowledge.process_one()["status"], "ready")
        attachment = knowledge.upload(owner, "image.png", b"\x89PNG\r\n\x1a\nfixture-image", None)
        config = {"pipeline": {
            "item_type": "file", "filter": {"field": "category", "operator": "eq", "value": "document"},
            "sort": {"field": "size", "order": "asc"},
        }}
        graph = pipeline_graph([field("files", "file_list")], config, [
            field("files", "file_list", source="list.result"),
            field("text", "text", source="document.text"),
        ], wired="files")
        graph["nodes"].insert(2, node("document", "document"))
        graph["edges"].extend([
            {**edge("list", "document", "first_record"), "input": "source"},
            edge("document", "out"),
        ])
        saved = self.save("筛出文档后交给提取器", graph)
        task = self.run_saved(saved, files=[attachment["id"], report["id"]])
        self.assertEqual(self.result(task), {"files": [report["id"]], "text": "Approved stock report."})

        self.access()
        isolated = self.save("另一个工作区的文件列表", graph)
        denied = self.client.post(f"{BASE}/{isolated['id']}/runs", headers=MODE,
                                  json=self.request(isolated, files=[report["id"]]))
        self.assertEqual(denied.status_code, 403, denied.text)
        self.assertEqual(denied.json()["error"]["issues"][0]["field"], "files")

    def test_file_pipeline_rechecks_authorization_for_indirect_generic_values(self):
        owner = self.server.engine.memory.owner(self.access())
        knowledge = self.server.engine.knowledge
        report = knowledge.upload(owner, "private.txt", b"Scoped report content.", None)
        self.assertEqual(knowledge.process_one()["status"], "ready")
        graph = pipeline_graph([field("containers", "list")], {
            "source": "select.value", "pipeline": {"item_type": "file"},
        }, [field("result", "file_list", source="list.result")])
        graph["nodes"].insert(1, node("select", "list", source="start.containers", operation="item", start=0))
        graph["edges"] = [edge("start", "select"), edge("select", "list"), edge("list", "out")]
        visible = self.save("间接文件列表", graph)
        params = {"containers": [[report["id"]]]}
        self.assertEqual(self.result(self.run_saved(visible, **params)), {"result": [report["id"]]})
        self.access()
        isolated = self.save("间接列表跨工作区", graph)
        failed = self.run_saved(isolated, **params)
        self.assertEqual(failed["status"]["state"], "failed")
        self.assertEqual(failed["metadata"]["error"]["code"], "FORBIDDEN")
        stopped = next(item for item in self.events(failed) if item["kind"] == "node_result" and item["step"] == "list")
        self.assertEqual(stopped["field"], "source")

    def test_text_and_boolean_filters_reject_other_element_types(self):
        self.access()
        for item_type, values, operator, compare, expected in (
            ("text", ["设备乙", "钢铁甲", "钢铁丙"], "starts_with", "钢铁", ["钢铁甲", "钢铁丙"]),
            ("boolean", [True, False, False], "eq", False, [False, False]),
        ):
            with self.subTest(item_type=item_type):
                config = {"source": "start.items", "pipeline": {
                    "item_type": item_type, "filter": {"field": "value", "operator": operator, "value": compare},
                }}
                graph = pipeline_graph([field("items", "list")], config, [field("result", "list", source="list.result")])
                flow = self.save("类型化列表 " + item_type, graph)
                self.assertEqual(self.result(self.run_saved(flow, items=values)), {"result": expected})
                failed = self.run_saved(flow, items=[0, *(values[:1])])
                self.assertEqual(failed["metadata"]["error"]["code"], "WORKFLOW_VALUE")

    def test_draft_rejects_incompatible_filter_reference_and_selection(self):
        self.access()
        base_config = {"source": "start.items", "pipeline": {"item_type": "number"}}
        output = [field("result", "list", source="list.result")]
        for update, location in (
            ({"filter": {"field": "value", "operator": "ge", "ref": "start.message"}}, "pipeline.filter.ref"),
            ({"selection": {"mode": "top", "count": 21}}, "pipeline.selection"),
            ({"sort": {"field": "name", "order": "asc"}}, "pipeline.sort"),
        ):
            with self.subTest(location=location):
                config = deepcopy(base_config)
                config["pipeline"].update(update)
                graph = pipeline_graph([field("items", "list")], config, output)
                response = self.client.post(BASE, headers=MODE, json={
                    "name": "错误列表配置 " + location, "graph": graph, "draft": True,
                })
                self.assertEqual(response.status_code, 201, response.text)
                stored = response.json()
                self.assertTrue(stored["draft"])
                self.assertTrue(any(item.get("node") == "list" and item.get("field", "").startswith(location)
                                    for item in stored["issues"]), stored["issues"])

    def test_legacy_item_still_returns_scalar_with_negative_index(self):
        self.access()
        graph = pipeline_graph([field("items", "list")], {
            "source": "start.items", "operation": "item", "start": -1,
        }, [field("item", "any", source="list.value", required=False)])
        saved = self.save("保留旧版负数索引", graph)
        one = self.result(self.run_saved(saved, items=[1, False]))
        self.assertIs(one["item"], False)
        self.assertEqual(self.result(self.run_saved(saved, items=[])), {"item": None})
