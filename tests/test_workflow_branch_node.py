"""Grouped conditions run through saved graphs and keep stable branch ports."""
import unittest

import test_workflow_nodes as workspace
from test_workflow_chat import BASE, MODE


def graph():
    node, edge = workspace.node, workspace.edge
    cases = [
        {"id": "if_case", "label": "CASE 1", "logic": "and", "conditions": [
            {"source": "start.message", "operation": "starts_with", "match": "预测"},
            {"source": "start.count", "operation": "gte", "compare_ref": "start.minimum"},
        ]},
        {"id": "elif_case", "label": "CASE 2", "logic": "or", "conditions": [
            {"source": "start.message", "operation": "ends_with", "match": "财报"},
            {"source": "start.count", "operation": "lt", "match": 0},
        ]},
    ]
    return {"version": 2, "nodes": [
        node("start", "input", fields=[
            {"name": "count", "type": "number", "required": True},
            {"name": "minimum", "type": "number", "required": True},
            {"name": "optional_text", "type": "text", "required": False},
        ]),
        node("branch", "branch", source="", fallback=True, cases=cases),
        *[node(name, "output", template=name + " / {{branch.selected}}", format="text")
          for name in ("if_case", "elif_case", "default")],
    ], "edges": [edge("start", "branch"),
                 *[edge("branch", name, name) for name in ("if_case", "elif_case", "default")]]}


class WorkflowBranchTests(unittest.TestCase):
    setUp = workspace.VariableWorkflowTests.setUp
    tearDown = workspace.VariableWorkflowTests.tearDown
    access = workspace.VariableWorkflowTests.access
    save = workspace.VariableWorkflowTests.save
    submit = workspace.VariableWorkflowTests.submit
    terminal = workspace.VariableWorkflowTests.terminal
    run_flow = workspace.VariableWorkflowTests.run_flow
    events = workspace.VariableWorkflowTests.events
    result = workspace.VariableWorkflowTests.result

    def test_ordered_if_elif_else_and_short_circuit_receipt(self):
        self.access()
        flow = self.save("IF ELIF ELSE", graph())
        for message, count, route, conditions in (
            ("预测财报", 5, "if_case", [2]),
            ("阅读财报", 3, "elif_case", [1, 1]),
            ("预测指标", -1, "elif_case", [2, 2]),
            ("普通文本", 0, "default", [1, 2]),
        ):
            with self.subTest(route=route, message=message):
                task = self.run_flow(flow, message, count=count, minimum=0)
                self.assertEqual(self.result(task), f"{route} / {route}")
                receipt = next(item for item in self.events(task) if item["kind"] == "branch_evaluation")
                self.assertEqual(receipt["selected"], route)
                self.assertEqual([len(item["conditions"]) for item in receipt["checks"]], conditions)
                skipped = {e["step"] for e in self.events(task) if e.get("status") == "skipped"}
                self.assertTrue(set(("if_case", "elif_case", "default")) - {route} <= skipped)

    def test_grouped_conditions_can_use_explicit_variables_with_an_optional_wired_input(self):
        self.access()
        value = graph()
        value["edges"][0].update(output="optional_text", input="source")
        flow = self.save("多来源条件", value)
        task = self.run_flow(flow, "预测数据", count=0, minimum=0)
        self.assertEqual(self.result(task), "if_case / if_case")
        self.assertEqual(task["metadata"]["workflow"]["graph"]["edges"][0]["input"], "source")

    def test_non_numeric_input_reports_the_condition_path(self):
        self.access()
        value = graph()
        value["nodes"][1]["data"]["config"]["cases"][0]["conditions"][1]["source"] = "start.message"
        rejected = self.client.post(BASE, headers=MODE, json={"name": "无效条件", "graph": value})
        self.assertEqual(rejected.status_code, 400, rejected.text)
        self.assertEqual(rejected.json()["error"]["issues"][0]["field"], "cases.if_case.1")

    def test_grouped_conditions_distinguish_booleans_from_numbers_inside_json(self):
        self.access()
        value = graph()
        value["nodes"][0]["data"]["config"]["fields"] = [
            {"name": "payload", "type": "object", "required": True},
            {"name": "items", "type": "list", "required": True},
        ]
        value["nodes"][1]["data"]["config"]["cases"][0]["conditions"] = [
            {"source": "start.payload", "operation": "equals", "match": {"nested": [False, 1]}},
            {"source": "start.items", "operation": "contains", "match": {"nested": [False, 1]}},
        ]
        value["nodes"][1]["data"]["config"]["cases"].pop()
        value["nodes"].pop(3)
        value["edges"].pop(2)
        flow = self.save("精确比较嵌套 JSON", value)
        matching, different = {"nested": [False, 1.0]}, {"nested": [0, 1]}
        for payload, items, route in ((matching, [matching], "if_case"), (different, [matching], "default"),
                                      (matching, [different], "default")):
            with self.subTest(payload=payload, items=items):
                task = self.run_flow(flow, "", payload=payload, items=items)
                self.assertEqual(self.result(task), f"{route} / {route}")
                receipt = next(item for item in self.events(task) if item["kind"] == "branch_evaluation")
                self.assertEqual(receipt["selected"], route)
