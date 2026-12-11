"""Send real requests through the control API and replay persisted model receipts."""

import time
import unittest

import model_service_fixture as fixtures
import test_control
from stock_predict_mailer.agent_service.adapters import MockPredictionAdapter
from stock_predict_mailer.control.prediction_catalog import dependencies

DIRECTORY = "/api/model-directory"


class ModelDirectoryTests(unittest.TestCase):
    setUp = test_control.ConsoleAPITests.setUp
    tearDown = test_control.ConsoleAPITests.tearDown

    def task(self, payload, headers=None):
        created = self.client.post("/api/tasks", json=payload, headers=headers)
        self.assertEqual(created.status_code, 202, created.text)
        tid = created.json()["id"]
        for _ in range(180):
            task = self.client.get("/api/tasks/" + tid, headers=headers).json()
            if task["status"]["state"] in ("completed", "failed"):
                self.assertEqual(task["status"]["state"], "completed", task)
                return task
            time.sleep(.03)
        self.fail("Task did not terminate")

    def test_ollama_discovery_two_profiles_revision_receipts_and_real_requests(self):
        stub = fixtures.provider()
        self.addCleanup(stub.server_close)
        self.addCleanup(stub.shutdown)
        url = f"http://127.0.0.1:{stub.server_port}"
        result = self.client.post(DIRECTORY + "/ollama/discover", json={"base_url": url})
        self.assertEqual(set(item["model"] for item in result.json()["models"]), set(fixtures.CATALOG))
        selection = {"base_url": url, "models": [{"model": name, "workflow_capabilities": ["tool_calls"]} for name in fixtures.CATALOG]}
        result = self.client.post(DIRECTORY + "/ollama/import", json=selection)
        self.assertEqual(result.status_code, 200, result.text)
        first, second = result.json()["models"]
        self.assertEqual(self.client.post(DIRECTORY + "/ollama/import", json=selection).json()["models"], [first, second])
        body = {"prediction": MockPredictionAdapter().fetch(), "model_id": first["id"]}
        self.assertEqual(self.client.post("/api/tasks", json=body).json()["error"]["code"], "MODEL_UNVERIFIED")
        receipt = self.client.post("/api/models/" + first["id"] + "/test")
        self.assertEqual(receipt.status_code, 200, receipt.text)
        self.assertIn("tool_calls", receipt.json()["verified_capabilities"])
        task = self.task(body)
        binding = task["artifacts"][0]["parts"][0]["data"]["analysis"]["analysis_model"]
        self.assertEqual(binding["id"], first["id"])
        self.assertFalse(stub.requests[-1]["credential_present"])
        self.assertEqual(stub.requests[-1]["model"], first["model"])
        stub.names.remove(second["model"])
        response = self.client.post("/api/models/" + second["id"] + "/test")
        self.assertEqual(response.json()["error"]["code"], "MODEL_NOT_FOUND")
        directory = {item["id"]: item for item in self.client.get(DIRECTORY).json()["analysis"]}
        self.assertTrue(directory[first["id"]]["analysis_available"])
        self.assertEqual(directory[second["id"]]["test"]["code"], "MODEL_NOT_FOUND")
        self.client.put("/api/models/" + first["id"], json={**first, "name": "Changed"})
        self.assertEqual(self.client.post("/api/tasks", json=body).json()["error"]["code"], "MODEL_UNVERIFIED")

    def test_external_auth_timeout_and_budget_errors_are_distinct(self):
        stub = fixtures.provider()
        self.addCleanup(stub.server_close)
        self.addCleanup(stub.shutdown)
        profile = self.client.post("/api/models", json={
            "provider": "openai_compatible", "name": "External", "model": "fixture-api",
            "base_url": f"http://127.0.0.1:{stub.server_port}/v1", "api_key": "wrong-synthetic-key",
            "input_usd_per_million": 1, "output_usd_per_million": 1, "retries": 0, "timeout_seconds": 1,
        }).json()
        path = "/api/models/" + profile["id"]
        auth = self.client.post(path + "/test").json()
        self.assertEqual(auth["error"]["code"], "AUTH_FAILED")
        self.client.put(path, json={**profile, "api_key": fixtures.FIXTURE_KEY})
        stub.delay = 1.4
        reply = self.client.post(path + "/test").json()
        self.assertEqual(reply["error"]["code"], "CALL_TIMEOUT")
        stub.delay = 0
        settings = self.server.store.settings()
        self.server.store.save_settings({**settings, "limits": {**settings["limits"], "budget_usd": 0.0}})
        reply = self.client.post(path + "/test").json()
        self.assertEqual(reply["error"]["code"], "BUDGET_EXHAUSTED")

    @unittest.skipIf(dependencies(), "requires research dependencies")
    def test_ridge_prediction_enters_standard_report_and_uses_owned_snapshots(self):
        arguments = fixtures.train_fixture(self.server.store.root)
        keys = [self.client.post("/api/memory/access").json() for _ in range(2)]
        owner, other = [{"X-Memory-Key": key["key"]} for key in keys]
        fixtures.grant_fixture_snapshot(self.server.store.root, keys[0]["owner"], arguments["snapshot"])
        version = DIRECTORY + "/predictions/" + arguments["version"]
        self.assertEqual(self.client.put(version, json={"enabled": True}, headers=owner).status_code, 200)
        response = self.client.post(DIRECTORY + "/predictions/run", json=arguments, headers=owner)
        self.assertEqual(response.status_code, 201, response.text)
        receipt = response.json()
        self.assertEqual(receipt["source"]["algorithm"], "ridge")
        self.assertFalse(receipt["source"]["training_performed"])
        self.assertTrue(receipt["prediction"]["synthetic"])
        self.assertEqual(receipt["source"]["data_date"], arguments["cutoff"])
        self.assertEqual(self.client.get(DIRECTORY + "/predictions/snapshots", headers=other).json()["items"], [])
        data = {"prediction": receipt["prediction"]}
        self.assertEqual(self.client.post("/api/tasks", json=data, headers=other).status_code, 403)
        task = self.task(data, owner)
        analysis = task["artifacts"][0]["parts"][0]["data"]["analysis"]
        self.assertEqual(analysis["prediction_run"], receipt["source"])
        self.assertEqual(analysis["analysis_model"]["provider"], "mock")
        self.assertEqual(self.client.put(version, json={"enabled": True}, headers=other).status_code, 200)
        unauthorized = self.client.post(DIRECTORY + "/predictions/run", json=arguments, headers=other)
        self.assertEqual(unauthorized.status_code, 403)
        artifact = self.server.store.root / "registry" / "versions" / arguments["version"] / "model.json"
        artifact.unlink()
        broken = self.client.post(DIRECTORY + "/predictions/run", json=arguments, headers=owner)
        self.assertEqual(broken.json()["error"]["code"], "MODEL_ARTIFACT_INVALID")
