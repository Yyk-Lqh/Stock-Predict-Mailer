"""Saved workflow versions run through the real task and event APIs."""
import asyncio
import base64
import time
import unittest
import uuid
from unittest.mock import patch

import test_control
from stock_predict_mailer.agent_service.adapters import MockPredictionAdapter
from test_workflow import graph

MODE = {"X-Analysis-Mode": "professional"}
BASE = "/api/workflows/definitions"


class WorkflowChatTests(unittest.TestCase):
    setUp = test_control.ConsoleAPITests.setUp
    tearDown = test_control.ConsoleAPITests.tearDown

    def access(self):
        result = self.client.post("/api/memory/access").json()
        self.client.headers["X-Memory-Key"] = result["key"]
        return result["key"]

    def save(self, name, value=None, **extra):
        response = self.client.post(BASE, headers=MODE, json={"name": name, "graph": value or graph(), **extra})
        self.assertEqual(response.status_code, 201, response.text)
        return response.json()

    def payload(self, flow, **parameters):
        return {"revision": flow["revision"], "key": uuid.uuid4().hex, "message": "核对预测和风险",
                "parameters": {"prediction": MockPredictionAdapter().fetch(), **parameters}}

    def submit(self, flow, payload):
        response = self.client.post(f"{BASE}/{flow['id']}/runs", headers=MODE, json=payload)
        self.assertEqual(response.status_code, 202, response.text)
        return response.json()["id"]

    def terminal(self, tid):
        for _ in range(250):
            task = self.client.get(f"/api/tasks/{tid}", headers=MODE).json()
            if task["status"]["state"] in ("completed", "failed", "canceled") and tid not in self.server.engine.active:
                return task
            time.sleep(.02)
        self.fail("run was not terminal")

    def history(self, flow):
        return self.client.get(f"{BASE}/{flow['id']}/runs", headers=MODE).json()["items"]

    def test_catalog_shares_one_settings_snapshot_between_definitions(self):
        self.access()
        for index in range(5):
            self.save(f"目录测试 {index}")
        with patch.object(self.server.store, "settings", wraps=self.server.store.settings) as settings:
            response = self.client.get(BASE, headers=MODE)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(sum(flow["name"].startswith("目录测试 ") for flow in response.json()["items"]), 5)
        self.assertEqual(settings.call_count, 1)

    def test_standalone_professional_run_binds_supplied_owner(self):
        request = {"prediction": MockPredictionAdapter().fetch(),
                   "workflow": {"mode": "custom", "key": "standalone-owner", "graph": graph()}}
        first_owner = self.access()
        created = self.client.post("/api/tasks", headers=MODE, json=request)
        self.assertEqual(created.status_code, 202, created.text)
        tid = created.json()["id"]
        self.assertEqual(self.terminal(tid)["status"]["state"], "completed")
        self.assertEqual(self.client.post("/api/tasks", headers=MODE, json=request).json()["id"], tid)
        for suffix in ("", "/events", "/report"):
            with self.subTest(endpoint=suffix):
                self.assertEqual(self.client.get(f"/api/tasks/{tid}{suffix}", headers=MODE).status_code, 200)

        self.assertNotEqual(self.access(), first_owner)
        for suffix in ("", "/events", "/report"):
            with self.subTest(endpoint=suffix):
                self.assertEqual(self.client.get(f"/api/tasks/{tid}{suffix}", headers=MODE).status_code, 403)
        records = self.client.get("/api/tasks/records", headers=MODE).json()["items"]
        self.assertNotIn(tid, {item["id"] for item in records})
        self.assertEqual(self.client.delete(f"/api/tasks/{tid}", headers=MODE).status_code, 403)

        del self.client.headers["X-Memory-Key"]
        legacy = self.client.post("/api/tasks", headers=MODE, json=request)
        self.assertEqual(legacy.status_code, 202, legacy.text)
        self.assertNotEqual(legacy.json()["id"], tid)
        self.assertEqual(self.terminal(legacy.json()["id"])["status"]["state"], "completed")

    def test_prediction_chat_delivery_requires_this_runs_explicit_authorization(self):
        self.access()
        settings = self.server.store.settings()
        settings["mail"].update(transport="file", recipient_allowlist=["qa@example.invalid"], allow_synthetic=True)
        self.server.store.save_settings(settings)
        flow = self.save("邮件回执", inputs={"prediction": True, "notify": False, "recipients": False})
        endpoint = f"{BASE}/{flow['id']}/runs"
        denied = self.client.post(endpoint, headers=MODE, json=self.payload(flow, notify=True, recipients=["other@example.invalid"]))
        self.assertEqual(denied.status_code, 403)
        task = self.terminal(self.submit(flow, self.payload(flow, notify=True, recipients=["qa@example.invalid"])))
        self.assertEqual(task["artifacts"][0]["parts"][0]["data"]["mail"]["status"], "simulated")
        later = self.terminal(self.submit(flow, self.payload(flow, recipients=["qa@example.invalid"])))
        self.assertEqual(later["status"]["state"], "completed")
        self.assertIsNone(later["artifacts"][0]["parts"][0]["data"]["mail"])

    def test_canvas_annotations_follow_the_owner_and_revision_without_changing_execution(self):
        owner_key = self.access()
        value = graph()
        base = self.save("带画布说明", value)
        note = {"id": "note-1", "x": 123.5, "y": 61, "width": 280, "height": 150, "font": 16,
                "color": "green", "body": "**核对** [来源](https://example.test)"}
        comment = {"id": "comment-1", "x": -12, "y": 82, "body": "请核对来源", "author": "untrusted"}
        value["canvas"] = {"notes": [note], "comments": [comment]}
        response = self.client.put(f"{BASE}/{base['id']}", headers=MODE,
                                   json={"name": base["name"], "base_revision": base["revision"], "graph": value})
        self.assertEqual(response.status_code, 200, response.text)
        saved = response.json()
        comment.pop("author")
        self.assertEqual(saved["graph"]["canvas"], {"notes": [note], "comments": [comment]})
        self.assertNotEqual(saved["revision"], base["revision"])
        self.assertEqual(saved["graph_version"], base["graph_version"])
        stored = next(item for item in self.client.get(BASE, headers=MODE).json()["items"] if item["id"] == base["id"])
        self.assertEqual(stored["graph"]["canvas"], saved["graph"]["canvas"])
        task = self.terminal(self.submit(saved, self.payload(saved)))
        self.assertEqual(task["status"]["state"], "completed", task["metadata"])
        self.assertNotIn("canvas", task["metadata"]["workflow"]["graph"])
        note["width"] = 1
        update = {"name": base["name"], "base_revision": saved["revision"], "graph": value, "draft": True}
        self.assertEqual(self.client.put(f"{BASE}/{base['id']}", headers=MODE, json=update).status_code, 400)
        self.access()
        self.assertEqual(self.client.put(f"{BASE}/{base['id']}", headers=MODE, json=update).status_code, 404)
        self.client.headers["X-Memory-Key"] = owner_key

    def test_restore_revision_keeps_original_run_and_current_draft(self):
        owner_key = self.access()
        value = graph()
        value["canvas"] = {"notes": [{"id": "note-1", "x": 123, "y": 61, "width": 280, "height": 150,
                                      "font": 16, "color": "green", "body": "原版说明"}], "comments": []}
        image = {"mime": "image/png", "data": base64.b64encode(b"\x89PNG\r\n\x1a\n").decode()}
        source = self.save("原版", value, image=image, inputs={"prediction": True, "constraints": True})
        old_run = self.submit(source, self.payload(source, constraints=["只隔离本轮约束"]))
        self.assertEqual(self.terminal(old_run)["status"]["state"], "completed")
        definition = f"{BASE}/{source['id']}"
        revisions = definition + "/revisions"
        value["nodes"][3]["data"]["label"] = "调整后"
        current = self.client.put(definition, headers=MODE, json={
            "name": "当前草稿", "graph": value, "base_revision": source["revision"], "draft": True, "image": None,
            "draft_edits": [["main", {"label": "仍在编辑"}]],
        }).json()
        old_path = revisions + "/" + source["revision"]
        restore_path = old_path + "/restore"
        payload = {"base_revision": current["revision"]}
        self.assertEqual(self.client.get(old_path, headers=MODE).json(), source)
        self.assertEqual(self.client.get(revisions, headers={"X-Analysis-Mode": "standard"}).status_code, 403)
        self.assertEqual(self.client.post(restore_path, headers=MODE, json={"base_revision": "stale"}).json()
                         ["error"]["code"], "WORKFLOW_CONFLICT")
        self.access()
        self.assertEqual(self.client.get(revisions, headers=MODE).status_code, 404)
        self.assertEqual(self.client.get(old_path, headers=MODE).status_code, 404)
        self.assertEqual(self.client.post(restore_path, headers=MODE, json=payload).status_code, 404)
        self.client.headers["X-Memory-Key"] = owner_key

        response = self.client.post(restore_path, headers=MODE, json=payload)
        self.assertEqual(response.status_code, 201, response.text)
        restored = response.json()
        self.assertEqual(restored["restored_from"], source["revision"])
        for key in ("id", "name", "graph", "graph_version", "image", "inputs"):
            self.assertEqual(restored[key], source[key], key)
        self.assertEqual(self.client.post(restore_path, headers=MODE, json=payload).json()
                         ["error"]["code"], "WORKFLOW_CONFLICT")
        listing = self.client.get(revisions, headers=MODE).json()["items"]
        self.assertEqual([row["revision"] for row in listing],
                         [restored["revision"], current["revision"], source["revision"]])
        self.assertTrue(listing[1]["draft"])
        self.assertNotIn("graph", listing[0])
        self.assertNotIn("image", listing[0])
        detail = self.client.get(f"{definition}/runs/{old_run}", headers=MODE).json()
        self.assertEqual(detail["version"], source["revision"])
        self.assertEqual(detail["task"]["metadata"]["workflow"]["graph"]["nodes"], source["graph"]["nodes"])
        self.assertEqual(self.client.get(BASE, headers=MODE).json()["items"][1]["revision"], restored["revision"])
        draft_restore = self.client.post(f"{revisions}/{current['revision']}/restore", headers=MODE,
                                         json={"base_revision": restored["revision"]}).json()
        self.assertTrue(draft_restore["draft"])
        self.assertEqual(draft_restore["draft_edits"], current["draft_edits"])

    def test_revision_listing_pages_without_duplicates(self):
        self.access()
        first = self.save("版本 0")
        definition = f"{BASE}/{first['id']}"
        revision = first["revision"]
        for index in range(1, 22):
            response = self.client.put(definition, headers=MODE, json={
                "name": f"版本 {index}", "graph": first["graph"], "base_revision": revision,
            })
            self.assertEqual(response.status_code, 200, response.text)
            revision = response.json()["revision"]
        path = definition + "/revisions"
        page = self.client.get(path, headers=MODE).json()
        second = self.client.get(f"{path}?before={page['next_before']}", headers=MODE).json()
        self.assertEqual(len(page["items"]), 20)
        self.assertEqual(second["next_before"], None)
        self.assertEqual([row["name"] for row in page["items"] + second["items"]],
                         [f"版本 {index}" for index in range(21, -1, -1)])
        self.assertEqual(self.client.get(f"{path}?before=0", headers=MODE).status_code, 400)

    def test_pinned_versions_inputs_owner_scope_and_idempotence(self):
        key = self.access()
        first = self.save("流程甲", inputs={"prediction": True, "constraints": True})
        value = graph()
        value["nodes"][3]["id"] = "review"
        for edge in value["edges"]:
            for name in ("source", "target"):
                if edge[name] == "main":
                    edge[name] = "review"
        second = self.save("流程乙", value)
        missing = self.client.post(f"{BASE}/{first['id']}/runs", headers=MODE, json=self.payload(first))
        self.assertEqual(missing.status_code, 400)
        invalid_effort = self.client.post(f"{BASE}/{first['id']}/runs", headers=MODE,
                                         json={**self.payload(first, constraints=["核对数据"]), "reasoning_effort": "unknown"})
        self.assertEqual(invalid_effort.status_code, 400)
        self.assertEqual(self.history(first), [])
        a = {**self.payload(first, constraints=["只分析现有事实"]), "reasoning_effort": "ultra"}
        b = self.payload(second)
        tid = self.submit(first, a)
        self.assertEqual(self.submit(first, a), tid)
        effort_conflict = self.client.post(f"{BASE}/{first['id']}/runs", headers=MODE, json={**a, "reasoning_effort": "high"})
        self.assertEqual(effort_conflict.status_code, 400)
        conflict = self.client.post(f"{BASE}/{first['id']}/runs", headers=MODE, json={**a, "message": "其他需求"})
        self.assertEqual(conflict.status_code, 400)
        other = self.submit(second, b)
        self.assertNotEqual(tid, other)
        for fid, task_id, step in ((first, tid, "main"), (second, other, "review")):
            task = self.terminal(task_id)
            self.assertEqual(task["status"]["state"], "completed", task.get("metadata"))
            self.assertEqual(task["metadata"]["workflow"]["flow"]["revision"], fid["revision"])
            self.assertEqual([row["id"] for row in self.history(fid)], [task_id])
            events = self.client.get(f"/api/tasks/{task_id}/events", headers=MODE).json()["events"]
            self.assertTrue(any(e.get("step") == step and e.get("status") == "completed" for e in events))
            if task_id == tid:
                self.assertTrue(any(e.get("execution", {}).get("effort") == "ultra" for e in events))
        self.assertEqual(self.client.get("/api/conversations", headers=MODE).json(), [])
        cid = self.terminal(tid)["metadata"]["request"]["conversation_id"]
        bypass = self.client.post("/api/tasks", headers=MODE, json={
            "conversation_id": cid, "prediction": a["parameters"]["prediction"],
            "workflow": {"mode": "system", "key": "wrong-context"},
        })
        self.assertEqual(bypass.status_code, 403)
        value = graph()
        value["nodes"][3]["data"]["label"] = "已更新节点"
        path = f"{BASE}/{first['id']}"
        revision = self.client.put(path, headers=MODE, json={"name": first["name"], "graph": value,
                                   "base_revision": first["revision"], "inputs": first["inputs"]}).json()
        self.assertNotEqual(revision["revision"], first["revision"])
        self.assertEqual(self.submit(first, a), tid)
        detail = self.client.get(f"{path}/runs/{tid}", headers=MODE).json()
        self.assertEqual(detail["input"]["parameters"], a["parameters"])
        self.assertEqual(detail["choices"]["reasoning_effort"], "ultra")
        self.assertEqual(detail["version"], first["revision"])
        self.assertEqual(detail["task"]["metadata"]["workflow"]["graph"], first["graph"])
        self.assertIn("duration_ms", detail)
        self.assertEqual(self.client.get(f"{path}/runs/{other}", headers=MODE).status_code, 404)
        self.assertEqual(self.client.get(BASE, headers={"X-Analysis-Mode": "standard"}).status_code, 403)
        self.access()
        self.assertEqual(self.client.get(f"{path}/runs/{tid}", headers=MODE).status_code, 404)
        self.assertEqual(self.client.get(f"/api/tasks/{tid}/events", headers=MODE).status_code, 403)
        self.client.headers["X-Memory-Key"] = key

    def test_delete_hides_owned_definition_and_preserves_its_run(self):
        owner_key = self.access()
        flow = self.save("待删除的流程", import_key="delete-fixture")
        task = self.terminal(self.submit(flow, self.payload(flow)))
        path = f"{BASE}/{flow['id']}"
        body = {"base_revision": flow["revision"]}
        self.access()
        self.assertEqual(self.client.request("DELETE", path, headers=MODE, json=body).status_code, 404)
        self.client.headers["X-Memory-Key"] = owner_key
        stale = self.client.request("DELETE", path, headers=MODE, json={"base_revision": "stale"})
        self.assertEqual(stale.json()["error"]["code"], "WORKFLOW_CONFLICT")
        for builtin in ("system", "stock-qa", "stock-research"):
            self.assertEqual(self.client.request("DELETE", f"{BASE}/{builtin}", headers=MODE, json=body).status_code, 403)
        removed = self.client.request("DELETE", path, headers=MODE, json=body)
        self.assertEqual(removed.status_code, 200, removed.text)
        self.assertNotIn(flow["id"], {item["id"] for item in self.client.get(BASE, headers=MODE).json()["items"]})
        self.assertEqual(self.client.get(f"{path}/revisions", headers=MODE).status_code, 404)
        self.assertEqual(self.client.post(f"{path}/runs", headers=MODE, json=self.payload(flow)).status_code, 404)
        imported = self.client.post(BASE, headers=MODE, json={"name": "再次导入", "graph": graph(), "import_key": "delete-fixture"})
        self.assertEqual(imported.status_code, 404)
        receipt = self.client.get(f"{path}/runs/{task['id']}", headers=MODE)
        self.assertEqual(receipt.status_code, 200)
        self.assertEqual(receipt.json()["version"], flow["revision"])

    def test_cancel_retry_and_legacy_version_matching(self):
        self.access()
        first = self.save("核对事实")
        self.assertEqual(self.save("导入的流程", import_key="local").get("id"),
                         self.save("重新迁移", import_key="local").get("id"))
        old = self.server.engine.submit({"prediction": MockPredictionAdapter().fetch(),
                                         "workflow": {"mode": "custom", "key": "old", "graph": graph()}})
        self.terminal(old["id"])
        self.assertEqual(self.history(first), [])  # Several definitions share the old graph.
        value = graph()
        value["nodes"][3]["data"]["label"] = "可唯一匹配的旧节点"
        unique = self.save("可匹配旧运行", value)
        legacy = self.server.engine.submit({"prediction": MockPredictionAdapter().fetch(),
                                            "workflow": {"mode": "custom", "key": "legacy", "graph": value}})
        self.terminal(legacy["id"])
        self.assertEqual([row["id"] for row in self.history(unique)], [legacy["id"]])
        generate = self.server.engine.models.generate

        async def slow(*args, **kwargs):
            await asyncio.sleep(.25)
            return await generate(*args, **kwargs)

        with patch.object(self.server.engine.models, "generate", slow):
            request = self.payload(first)
            cancelled = self.submit(first, request)
            other = self.submit(unique, self.payload(unique))
            self.assertEqual(self.client.post(f"/api/tasks/{cancelled}/cancel", headers=MODE, json={}).status_code, 200)
            self.assertEqual(self.terminal(cancelled)["status"]["state"], "canceled")
            self.assertEqual(self.terminal(other)["status"]["state"], "completed")
        later = self.submit(first, {**request, "key": uuid.uuid4().hex})
        self.assertEqual(self.terminal(later)["status"]["state"], "completed")
        self.assertEqual([item["id"] for item in self.history(first)], [later, cancelled])

    def test_recalled_memory_stays_in_its_workflow(self):
        self.access()
        first = self.save("简版", import_key="brief")
        second = self.save("标准版", import_key="full")
        initial = self.payload(first)
        initial["message"] = "请记住我偏好简版报告"
        own = self.terminal(self.submit(first, initial))
        separate = self.terminal(self.submit(second, self.payload(second)))
        self.assertEqual(own["status"]["state"], "completed", own.get("metadata"))
        self.assertEqual(separate["status"]["state"], "completed", separate.get("metadata"))
        events = self.client.get(f"/api/tasks/{separate['id']}/events", headers=MODE).json()["events"]
        self.assertFalse(any("preference" in event.get("types", []) for event in events))
        followup = self.terminal(self.submit(first, self.payload(first)))
        events = self.client.get(f"/api/tasks/{followup['id']}/events", headers=MODE).json()["events"]
        self.assertTrue(any("preference" in event.get("types", []) for event in events))

    def test_flow_card_image_is_validated_persisted_and_updatable(self):
        self.access()
        png = base64.b64encode(b"\x89PNG\r\n\x1a\ncard").decode()
        flow = self.save("带图流程", image={"mime": "image/png", "data": png})
        listed = next(item for item in self.client.get(BASE, headers=MODE).json()["items"] if item["id"] == flow["id"])
        self.assertEqual(listed["image"], {"mime": "image/png", "data": png})
        invalid = self.client.put(f"{BASE}/{flow['id']}", headers=MODE, json={"name": flow["name"], "graph": graph(),
            "inputs": flow["inputs"], "base_revision": flow["revision"], "image":{"mime":"image/png","data":base64.b64encode(b"bad").decode()}})
        self.assertEqual(invalid.status_code, 400)
        changed = self.client.put(f"{BASE}/{flow['id']}", headers=MODE, json={"name": "无图流程", "graph": graph(),
            "inputs": flow["inputs"], "base_revision": flow["revision"], "image": None}).json()
        self.assertEqual(changed["image"], None)
        self.assertEqual(next(item for item in self.client.get(BASE, headers=MODE).json()["items"] if item["id"] == flow["id"])["name"], "无图流程")
