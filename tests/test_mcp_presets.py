"""Local finance presets create ordinary MCP profiles without granting access."""
import sys
import unittest

import test_control
from mcp_server.finance_context import demo_data
from stock_predict_mailer.control.mcp_presets import FINANCE_ARGS


class FinancePresetTests(unittest.TestCase):
    endpoint = "/api/mcp/presets/local-finance"

    def setUp(self):
        self.fixture = test_control.ConsoleAPITests()
        self.fixture.setUp()
        self.addCleanup(self.fixture.tearDown)
        self.client = self.fixture.client
        self.store = self.fixture.f.store

    def test_demo_creation_reuses_profile_without_changing_authorization(self):
        reply = self.client.post(self.endpoint, json={"source": "demo"})
        self.assertEqual(reply.status_code, 201)
        profile = reply.json()["profile"]
        self.assertEqual((profile["transport"], profile["command"], profile["args"]), ("stdio", sys.executable, [*FINANCE_ARGS, "--demo"]))
        self.assertEqual((profile["allowed_tools"], profile["effects"]), ([], {}))
        edited = {**profile, "enabled": False, "allowed_tools": ["quote_snapshot"], "effects": {"quote_snapshot": "read"}}
        self.store.put("mcp", edited, profile["id"])
        replay = self.client.post(self.endpoint, json={"source": "demo"})
        self.assertEqual(replay.status_code, 200)
        self.assertEqual(replay.json(), {"profile": self.store.get("mcp", profile["id"]), "created": False})
        self.assertFalse(replay.json()["profile"]["enabled"])

    def test_file_validation_precedes_profile_creation_and_keeps_path_as_one_argument(self):
        path = self.fixture.f.root / "股票 数据.json"
        before = self.store.list("mcp")
        for invalid, code in (("relative.json", "INVALID_INPUT"), (str(path), "FINANCE_SOURCE_FILE")):
            response = self.client.post(self.endpoint, json={"source": "file", "path": invalid})
            self.assertEqual((response.status_code, response.json()["error"]["code"]), (400, code))
        path.write_text('{"synthetic": true}', encoding="utf-8")
        response = self.client.post(self.endpoint, json={"source": "file", "path": str(path)})
        self.assertEqual((response.status_code, response.json()["error"]["code"]), (400, "FINANCE_SOURCE_FORMAT"))
        self.assertEqual(self.store.list("mcp"), before)

        contents = demo_data().model_dump_json()
        path.write_text(contents, encoding="utf-8")
        response = self.client.post(self.endpoint, json={"source": "file", "path": str(path)})
        self.assertEqual(response.status_code, 201)
        profile = response.json()["profile"]
        self.assertEqual(profile["args"], [*FINANCE_ARGS, "--data", str(path.resolve())])
        found = self.client.post(f"/api/mcp/{profile['id']}/test")
        found.raise_for_status()
        self.assertEqual({tool["name"] for tool in found.json()["tools"]}, {"quote_snapshot", "filing_snapshot"})
        duplicate = self.client.post(self.endpoint, json={"source": "file", "path": str(path)})
        self.assertEqual(duplicate.json()["profile"]["id"], profile["id"])
        self.assertEqual(path.read_text(encoding="utf-8"), contents)
