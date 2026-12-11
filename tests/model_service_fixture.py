"""Synthetic HTTP providers plus a real, locally trained and published Ridge fixture."""

import json
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

CATALOG = ["fixture-ollama:latest", "fixture-ollama-alt:latest"]
FIXTURE_KEY = "synthetic-fixture-api-key"


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def output(self, body, status=200):
        payload = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        try:
            self.wfile.write(payload)
        except ConnectionError:
            pass

    def do_GET(self):
        if self.path != "/api/tags":
            self.output({}, 404)
        else:
            self.output({"models": [{"name": name, "size": 5, "details": {"family": "fixture"}} for name in self.server.names]})

    def do_POST(self):
        request = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        model = request["model"]
        auth = self.headers.get("Authorization")
        if self.path != "/v1/chat/completions" or model not in (*self.server.names, "fixture-api"):
            self.output({}, 404)
            return
        if model == "fixture-api" and auth != "Bearer " + FIXTURE_KEY:
            self.output({}, 401)
            return
        if model in self.server.names and auth:
            self.output({}, 403)
            return
        if self.server.delay:
            time.sleep(self.server.delay)
        content = request["messages"][-1]["content"]
        try:
            data = json.loads(content).get("data", {}) if isinstance(content, str) else {}
        except (ValueError, AttributeError):
            data = {}
        self.server.requests.append({"model": model, "path": self.path, "credential_present": bool(auth),
                                     "parameters": {key: request[key] for key in ("temperature", "max_tokens", "response_format") if key in request},
                                     "prediction": data.get("prediction"), "expert": "question" in data, "tools": request.get("tools", [])})
        tools = request.get("tools", [])
        answer = {"content": "READY"}
        if tools:
            answer = {"content": None, "tool_calls": [{"id": "fixture-tool", "type": "function",
                       "function": {"name": tools[0]["function"]["name"], "arguments": "{}"}}]}
        elif "prediction" in data:
            result = {"conclusion_codes": ["VERIFY"], "evidence_ids": [data["allowed_evidence_ids"][0]],
                      "uncertainty_codes": ["MODEL_UNVERIFIED"], "delegate_roles": []}
            if "question" in data:
                result["expert_review"] = {
                    "findings": [{"kind": "inference", "text": "合成模型已读取登记的预测分数。", "evidence_ids": result["evidence_ids"]}],
                    "missing_inputs": [], "verification": ["核对合成行情快照"],
                }
            answer = {"content": json.dumps(result)}
        elif request.get("response_format", {}).get("type") == "json_schema":
            answer = {"content": '{"ready":true}'}
        self.output({"choices": [{"message": answer}], "usage": {"prompt_tokens": 20, "completion_tokens": 12, "total_tokens": 32}})


def provider(port=0):
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    server.names = list(CATALOG)
    server.requests = []
    server.delay = 0
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def train_fixture(root):
    from stock_predict_mailer.contracts import read_contract
    from stock_predict_mailer.core import Config
    from stock_predict_mailer.data import demo_csv, import_csv, load_snapshot
    from stock_predict_mailer.model_registry import evaluate_model, publish_demo, train_platform

    cfg = Config(root)
    snapshot = import_csv(cfg, demo_csv(root / "model-service-bars.csv", 200, 6), synthetic=True)["snapshot_id"]
    dates = sorted({row["date"] for row in load_snapshot(cfg, snapshot)[1]})
    contract = read_contract(Path("config/task-demo.json"))
    model = train_platform(cfg, snapshot, contract, dates[110] + "T20:00:00+08:00", confirm_platform_data=True)
    evaluation = evaluate_model(cfg, model["version"], snapshot, dates[-1] + "T20:00:00+08:00")
    publish_demo(cfg, model["version"], evaluation["evaluation_id"])
    return {"version": model["version"], "snapshot": snapshot, "subject": "SYN001", "cutoff": dates[-1],
            "horizon": contract["horizon"]}


def grant_fixture_snapshot(root, owner, snapshot):
    from stock_predict_mailer.core import Config
    from stock_predict_mailer.dataset_auth import record_import

    record_import(Config(root, principal=owner), snapshot, synthetic=True)
