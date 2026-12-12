#!/usr/bin/env python3
"""Run console browser acceptance against disposable gstack fixtures."""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TEMP = ROOT / ".tmp"
NO_WINDOW = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
SUCCESS = ("passed", "completed", "restored")
RUN_ERRORS = (OSError, ValueError, RuntimeError, subprocess.SubprocessError)
TOOL_DIRECTORY = "tool-directory"


@dataclass(frozen=True)
class Scenario:
    name: str
    script: str
    port: int
    qa: str = ""
    fixture: str = "browser_console_fixture.py"
    options: tuple[str, ...] = ()
    query: str = ""
    prepare: str = ""
    signal: str = "stage"
    success: tuple[str, ...] = SUCCESS
    reload_on_pass: bool = False
    viewport: str = "1600x1000"


HTTP_FIXTURE = "browser_workflow_http_fixture.py"
CHAT_DELAY = ("--mock-delay", "4")
SEED_KNOWLEDGE = ("--workflow-knowledge-fixtures",)
STOCK = ("--stock-fixture",)
GROUPS = {
    "main": (
        Scenario("catalog", "catalog_consistency", 18807),
        Scenario("input", "start", 18794, "workflowStartQA", reload_on_pass=True),
        Scenario("lifecycle", "lifecycle", 18794, "workflowLifecycleQA"),
        Scenario("knowledge-multi", "knowledge", 18795, "workflowKnowledgeQA", options=SEED_KNOWLEDGE, query="?knowledge=multi"),
        Scenario("knowledge-single", "knowledge", 18795, "workflowKnowledgeQA", options=SEED_KNOWLEDGE),
        Scenario("prediction-panels", "prediction_panels", 18796, "predictionPanelsQA"),
        Scenario("migration", "migration", 18796, "legacyNodesQA"),
        Scenario("upgrade", "node_upgrade", 18796, "workflowUpgradeQA"),
        Scenario("branch", "branch", 18796, "workflowBranchQA"),
        Scenario("llm", "llm", 18864, "workflowLlmQA", options=("--llm-schema-port", "18894"),
                 prepare="sessionStorage.setItem('workflow-llm-schema-port','18894')"),
        Scenario("agent", "agent", 18865, "workflowAgentQA", options=("--agent-provider-port", "18895")),
        Scenario("classifier", "classifier", 18866, "workflowClassifierQA", options=("--classifier-provider-port", "18896")),
    ),
    "extended": (
        Scenario("http", "request_nodes", 20181, "workflowRequestQA", fixture=HTTP_FIXTURE),
        Scenario("code-template", "code_template", 20181, "workflowCodeTemplateQA"),
        Scenario("data", "data_nodes", 20182, "workflowDataNodesQA"),
        Scenario("list", "list_node", 20181, "workflowListQA"),
        Scenario("repeat", "repeat_nodes", 20181, "workflowRepeatQA"),
        Scenario("human-output", "human_output", 20183, "workflowReviewQA"),
        Scenario("subgraph", "subgraph", 20181, "workflowSubgraphQA"),
        Scenario("subgraph-default", "subgraph", 20181, "workflowSubgraphQA", query="?child-default"),
        Scenario("session", "session", 20181, "workflowSessionQA"),
        Scenario("chat", "chat", 18773, "workflowChatQA", options=CHAT_DELAY, success=("ready-narrow",)),
        Scenario("recovery", "recovery", 18773, "workflowRecoveryQA", options=CHAT_DELAY),
        Scenario("validation", "validation", 18799, "validationQA"),
    ),
    "entries": (
        Scenario("console-not-found", "", 19907),
        Scenario("standard-composer-320", "browser_standard_composer_narrow.js", 19918, "standardComposerNarrowQA",
                 options=("--mock-delay", "2.4"), query="#analysis", viewport="320x844"),
        Scenario("standard-composer-390", "browser_standard_composer_narrow.js", 19918, "standardComposerNarrowQA",
                 options=("--mock-delay", "2.4"), query="#analysis", viewport="390x844"),
        Scenario("model-services", "browser_model_services.js", 19871, "modelServicesQA", query="#settings",
                 options=("--model-service-port", "19872")),
        Scenario("usage-guide", "browser_usage_guide.js", 8965, "usageGuideQA", options=("--mock-delay", "1")),
        Scenario("usage-guide-narrow", "browser_usage_guide_narrow.js", 19922, "usageGuideNarrowQA",
                 query="#overview", viewport="390x844"),
        Scenario("schedule", "schedule", 18808, "workflowScheduleQA"),
        Scenario("webhook", "webhook", 18809, "workflowWebhookQA"),
        Scenario("github-push", "github", 18810, "workflowGitHubQA"),
        Scenario("github-release", "github", 18810, "workflowGitHubQA", query="?event=release"),
        Scenario("mode-isolation", "browser_mode_isolation.js", 18768, "modeIsolation", signal="state"),
        Scenario("record-recovery", "browser_record_recovery.js", 19869, "recordRecoveryQA",
                 options=("--record-fixtures",), query="#records"),
    ),
    "templates": (
        Scenario("default-templates", "default_templates", 20196, "workflowTemplateQA", options=STOCK, query="#workflow-catalog"),
        Scenario("stock-research", "research", 20188, "researchWorkflowQA", options=STOCK),
        Scenario("stock-qa", "stock", 20188, "stockWorkflowQA", options=STOCK),
        Scenario("stock-stream", "stock", 20192, "stockWorkflowQA", options=("--stock-stream-fixture",), query="?stock-stream#analysis"),
        Scenario("prediction-agent", "prediction_agent", 9328, "workflowAgentQA", options=("--agent-provider-port", "9428", "--agent-prediction")),
    ),
    "tools": (
        Scenario(TOOL_DIRECTORY, "browser_tool_directory.js", 19530, "toolDirectoryQA", query="#analysis",
                 options=("--expert-fixture", "--tool-http-port", "19531")),
        Scenario("tool-runtime", "browser_tool_runtime.js", 19550, "toolRuntimeQA", query="#analysis",
                 options=("--expert-fixture", "--tool-http-port", "19551", "--tool-runtime-fixture")),
        Scenario("tool-loading", "browser_tool_loading.js", 8952, "toolLoadingQA", query="#analysis",
                 options=("--agent-provider-port", "8953", "--agent-prediction")),
        Scenario("standard-tools", "browser_standard_tools.js", 8947, "standardToolsQA", query="#analysis"),
        Scenario("expert-preparation", "browser_expert_preparation.js", 18783, "expertPreparationQA", query="#analysis",
                 options=("--expert-fixture",)),
        Scenario("openapi-summary", "browser_openapi_summary.js", 19540, "openApiQA", query="#tools"),
        Scenario("finance-tools", "browser_finance_tools.js", 19560, "financeToolsQA", query="#analysis",
                 options=("--expert-fixture",)),
        Scenario("market-context", "browser_market_context.js", 19570, "marketContextQA", query="#analysis",
                 options=("--market-context-fixture", "--expert-fixture")),
        Scenario("finance-context-mcp", "browser_finance_context_mcp.js", 19580, "financeContextQA", query="#analysis",
                 options=("--finance-context-port", "19581", "--expert-fixture")),
        Scenario("finance-source-template", "browser_finance_source_template.js", 19590, "financeSourceQA", query="#tools",
                 options=("--expert-fixture",)),
        Scenario("tool-input-preview", "browser_tool_input_preview.js", 19595, "toolInputPreviewQA", query="#analysis",
                 options=("--tool-http-port", "19596", "--expert-fixture")),
    ),
}


def find_browse(path: Path | None) -> Path:
    if path is not None:
        if path.is_file():
            return path.resolve()
        raise RuntimeError(f"gstack executable does not exist: {path}")
    if command := shutil.which("browse"):
        return Path(command).resolve()
    filename = "browse.exe" if os.name == "nt" else "browse"
    for base in (ROOT, Path.home()):
        for folder in (".agents", ".Codex"):
            candidate = base / folder / "skills" / "gstack" / "browse" / "dist" / filename
            if candidate.is_file():
                return candidate.resolve()
    raise RuntimeError("Could not find gstack /browse. Pass the installed executable with --browse.")


def browser_command(browse: Path, env: dict, *args: str) -> str:
    result = subprocess.run([browse, *args], cwd=ROOT, env=env, text=True, encoding="utf-8", errors="replace",
                            capture_output=True, timeout=35, creationflags=NO_WINDOW)
    if result.returncode:
        raise RuntimeError(f"gstack {args[0]} exited {result.returncode}: {result.stderr.strip() or result.stdout.strip()}")
    return result.stdout.strip()


def read_object(raw: str) -> dict:
    result = json.loads(raw)
    if not isinstance(result, dict):
        raise RuntimeError("Browser script did not return a JSON object")
    return result


def wait_ready(process: subprocess.Popen, description: str, ready):
    deadline = time.monotonic() + 20
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise RuntimeError(f"{description} exited with status {process.returncode}; see its log")
        if ready():
            return
        time.sleep(.1)
    raise RuntimeError(f"{description} did not become ready; see its log")


def terminate_process(process: subprocess.Popen) -> None:
    if process.poll() is None:
        if os.name == "nt":
            subprocess.run(["taskkill", "/PID", str(process.pid), "/T", "/F"], stdout=subprocess.DEVNULL,
                           stderr=subprocess.DEVNULL, timeout=10, creationflags=NO_WINDOW)
        else:
            process.kill()
    process.wait(timeout=10)


def stop_fixture(process: subprocess.Popen) -> None:
    process.stdin.close()
    try:
        process.wait(timeout=12)
    except subprocess.TimeoutExpired:
        terminate_process(process)
        raise RuntimeError("Fixture failed to stop gracefully; see fixture.log") from None


def capture_tool_stage(browser, stage, folder):
    if stage == "directory":
        installed = '[data-tools-tab="installed"]'
        browser("js", f"document.querySelector('{installed}').focus()")
        browser("press", "ArrowRight")
        browser("wait", '[data-tools-tab="analysis"][aria-selected="true"]')
        browser("press", "ArrowLeft")
        browser("wait", installed + '[aria-selected="true"]')
        for width, label, expected in ((1600, "desktop", 3), (820, "tablet", 2), (390, "narrow", 1)):
            browser("viewport", f"{width}x950")
            columns = browser("js", "getComputedStyle(document.querySelector('#tools-resource-grid')).gridTemplateColumns.split(' ').length")
            if columns != str(expected):
                raise RuntimeError(f"Tool directory at {width}px: expected {expected} columns, got {columns}")
            browser("screenshot", str(folder / f"{label}.png"))
        browser("viewport", "1600x1000")
        browser("click", "#theme-toggle")
        browser("wait", 'html[data-theme="dark"]')
        browser("screenshot", str(folder / "dark.png"))
        browser("click", "#theme-toggle")
        browser("wait", 'html[data-theme="light"]')
    elif stage == "selection":
        browser("press", "Escape")
        if browser("js", "document.activeElement.id") != "composer-tools":
            raise RuntimeError("Closing ordinary tool selection with Escape did not return focus")
        browser("click", "#composer-tools")
        browser("wait", "#composer-popover .composer-tool-choices label:first-child input")
    browser("screenshot", str(folder / f"{stage}.png"))


def verify_tool_observations(result, trace):
    """Compare the browser's five rounds with independent model and MCP observations."""
    expected = [
        (("closes",), ("returned",)),
        (("closes", "fundamentals"), ("returned", "returned")),
        ((), ()),
        (("closes",), ("returned",)),
        (("closes",), ("not_called",)),
    ]
    requests, receipts = result["requests"], result["receipts"]
    models, calls = trace["model_requests"], trace["mcp_calls"]
    if len(requests) != len(expected) or len(receipts) != len(expected) or len(models) != 6 or len(calls) != 4:
        raise RuntimeError("Expected five submitted rounds, six model requests and four MCP calls")
    timeline = [(item["kind"], item["index"]) for item in trace["timeline"]]
    rounds = [
        [("mcp", 0), ("model", 0)],
        [("mcp", 1), ("mcp", 2), ("model", 1)],
        [("model", 2)],
        [("model", 3), ("mcp", 3), ("model", 4)],
        [("model", 5)],
    ]
    if timeline != [event for round_events in rounds for event in round_events]:
        raise RuntimeError("Model and MCP events do not match the five browser rounds in order")
    if len({model["model"] for model in models}) != 1:
        raise RuntimeError("Ordinary and expert rounds did not use the same model fixture")
    subjects = [request["prediction"]["subject"] for request in requests]
    observations = []
    for index, ((names, statuses), request, receipt, events) in enumerate(zip(expected, requests, receipts, rounds, strict=True)):
        bindings = request["tools"]
        selected = tuple(binding.rsplit(":", 1)[-1] for binding in bindings)
        results = receipt["receipts"]
        if (request.get("tool_selection") != "installed" or selected != names
                or [item["id"] for item in receipt["selected"]] != bindings
                or [item["binding"] for item in results] != bindings
                or tuple(item["status"] for item in results) != statuses):
            raise RuntimeError(f"Tool selection and report do not agree for browser round {index + 1}")
        invoked = [calls[number] for kind, number in events if kind == "mcp"]
        expected_calls = [{"tool": name, "arguments": {"subject": subjects[index]}}
                          for name, status in zip(names, statuses, strict=True) if status == "returned"]
        if invoked != expected_calls:
            raise RuntimeError(f"MCP arguments or selected tools differ in browser round {index + 1}")
        declarations = []
        for kind, number in events:
            if kind != "model":
                continue
            model = models[number]
            data = json.loads(model["messages"][-1]["content"])["data"]
            if data["prediction"]["subject"] != subjects[index]:
                raise RuntimeError(f"Model received a different subject in browser round {index + 1}")
            tools = model.get("tools", [])
            if number in (3, 5):
                specs = [item["function"] for item in tools]
                if len(specs) != 1 or specs[0]["name"] != "context_1" or not specs[0]["description"].endswith(names[0]):
                    raise RuntimeError("Expert model did not receive exactly the selected context tool")
                schema = specs[0]["parameters"]
                if (schema["properties"] != {"subject": {"type": "string", "enum": [subjects[index]]}}
                        or schema["required"] != ["subject"] or schema["additionalProperties"] is not False):
                    raise RuntimeError("Expert tool declaration did not constrain arguments to the selected subject")
            elif tools:
                raise RuntimeError(f"Unexpected tool declarations for model request {number + 1}")
            if number == 4 and not any(
                item["id"] == "expert-tool:1" and item["status"] == "returned" for item in data.get("tool_evidence", [])
            ):
                raise RuntimeError("The expert follow-up did not receive the returned tool evidence")
            declarations.append(tools)
        citations = {ref for finding in receipt.get("references") or [] for ref in finding}
        if ("expert-tool:1" in citations) != (index == 3):
            raise RuntimeError(f"Expert tool citation does not match observed evidence in browser round {index + 1}")
        observations.append({"task": receipt["id"], "selection": bindings, "receipts": results,
                             "model_declarations": declarations, "mcp_calls": invoked, "citations": sorted(citations)})
    return {"model": models[0]["model"], "rounds": observations}


def check_console_not_found(browser, origin: str, folder: Path) -> dict:
    def wait_for_page(selector):
        deadline = time.monotonic() + 10
        last = "selector missing"
        while time.monotonic() < deadline:
            try:
                if browser("js", f"Boolean(document.querySelector({json.dumps(selector)}))") == "true":
                    return
            except RuntimeError as exc:
                # A top-level redirect can replace the execution context mid-command.
                last = str(exc)
            time.sleep(.1)
        raise RuntimeError(f"Console page did not reach {selector}: {last}")

    def missing_page():
        wait_for_page("main.not-found")
        result = read_object(browser("js", """JSON.stringify({
          path: location.pathname,
          status: performance.getEntriesByType('navigation')[0].responseStatus,
          heading: document.querySelector('main h1').textContent,
          home: document.querySelector('.return-home').getAttribute('href'),
          fits: document.documentElement.scrollWidth === innerWidth
        })"""))
        if (result["status"], result["heading"], result["home"], result["fits"]) != (404, "Page Not Found", "/", True):
            raise RuntimeError(f"Missing console page did not provide a usable recovery link: {result}")
        return result

    browser("viewport", "1440x900")
    browser("goto", origin + "/#removed-workbench-page")
    bookmark = missing_page()
    if bookmark["path"] != "/404":
        raise RuntimeError(f"Unknown console bookmark did not open /404: {bookmark}")
    browser("screenshot", str(folder / "desktop.png"))
    browser("goto", origin + "/removed/workbench-page")
    missing_path = missing_page()

    browser("goto", origin + "/#overview/retired-chapter")
    wait_for_page('body[data-view="overview"]')
    guide = browser("js", "location.hash")
    if guide != "#overview":
        raise RuntimeError(f"Retired guide chapter did not open the guide index: {guide}")
    browser("goto", origin + "/#models")
    wait_for_page('body[data-view="settings"]')
    alias = browser("js", "location.hash")
    if alias != "#settings/models":
        raise RuntimeError(f"Legacy model bookmark did not reopen model settings: {alias}")

    browser("viewport", "390x844")
    browser("js", "location.hash = 'removed-workbench-page'")
    missing_page()
    browser("back")
    wait_for_page('body[data-view="settings"]')
    restored = browser("js", "location.hash")
    if restored != alias:
        raise RuntimeError(f"Browser Back did not restore model settings: {restored}")
    browser("forward")
    narrow = missing_page()
    browser("press", "Tab")
    focus = browser("js", "document.activeElement.matches('.return-home:focus-visible')")
    if focus != "true":
        raise RuntimeError("Tab did not focus the return link on the 404 page")
    browser("screenshot", str(folder / "narrow-keyboard.png"))
    browser("press", "Enter")
    wait_for_page("#main-content")
    home = read_object(browser("js", """JSON.stringify({
      path: location.pathname,
      status: performance.getEntriesByType('navigation')[0].responseStatus
    })"""))
    if home != {"path": "/", "status": 200}:
        raise RuntimeError(f"Return Home did not reopen the console: {home}")
    return {"bookmark": bookmark, "missing_path": missing_path, "guide": guide, "alias": alias,
            "browser_back": restored, "narrow": narrow, "keyboard_focus": True, "home": home}


def run_checks(scenario: Scenario, origin: str, folder: Path, browse: Path, env: dict) -> dict:
    def browser(*args):
        return browser_command(browse, env, *args)

    script = scenario.script if scenario.script.endswith(".js") else f"browser_workflow_{scenario.script}.js"
    browser("viewport", scenario.viewport)
    # Clear the preceding test's origin state on a static asset, before the console initializes.
    browser("goto", origin + "/style.css")
    browser("js", "localStorage.clear(); sessionStorage.clear();")
    if scenario.name == "console-not-found":
        return check_console_not_found(browser, origin, folder)
    if scenario.name == "finance-source-template":
        from mcp_server.finance_context import demo_data

        dataset = demo_data()
        dataset.namespace = "source-template"
        dataset.quotes[0].close = 105.75
        source = folder / "股票 资料.json"
        broken = folder / "无效格式.json"
        source.write_text(dataset.model_dump_json(), encoding="utf-8")
        broken.write_text('{"synthetic": true}', encoding="utf-8")
        paths = json.dumps({"good": str(source), "bad": str(broken)})
        browser("js", f"sessionStorage.setItem('finance-source-fixture', {json.dumps(paths)});")
    browser("goto", origin + "/" + scenario.query)
    browser("wait", "--networkidle")
    if scenario.prepare:
        browser("js", scenario.prepare)
    browser("eval", "tests/" + script)
    if not scenario.qa:
        result = read_object(browser("js", "window.checkWorkflowCatalog()"))
        if result.get("registered") is not True:
            raise RuntimeError(f"Catalog comparison failed: {result}")
        return result

    last = ""
    reloaded = False
    signal = scenario.qa.removesuffix("QA") + "Continue"
    deadline = time.monotonic() + 145
    while time.monotonic() < deadline:
        result = read_object(browser("js", f"JSON.stringify(window.{scenario.qa} || {{}})"))
        stage = result.get(scenario.signal, "")
        if not isinstance(stage, str):
            raise RuntimeError(f"Invalid scenario stage: {stage!r}")
        if stage and stage != last:
            last = stage
            if stage == "failed":
                raise RuntimeError(json.dumps(result, ensure_ascii=False))
            if stage == "reload" or (scenario.reload_on_pass and stage == "passed" and not reloaded):
                browser("screenshot", str(folder / "before-reload.png"))
                browser("reload")
                browser("wait", "--networkidle")
                browser("eval", "tests/" + script)
                reloaded = True
            elif stage in scenario.success:
                if stage == "ready-narrow":
                    browser("screenshot", str(folder / "desktop.png"))
                    browser("viewport", "760x920")
                    narrow = read_object(browser("js", "window.workflowChatNarrow().then(JSON.stringify)"))
                    if not (narrow.get("viewport") == 760 and narrow.get("sent") and
                            all(narrow.get(check) is True for check in ("flow", "history", "report"))):
                        raise RuntimeError(f"Narrow workflow chat checks failed: {narrow}")
                    result["narrow"] = narrow
                return result
            elif stage != "starting" and (stage != "running" or scenario.name == "chat"):
                if not re.fullmatch(r"[A-Za-z0-9_-]+", stage):
                    raise RuntimeError(f"Invalid screenshot stage: {stage!r}")
                if scenario.name == TOOL_DIRECTORY:
                    capture_tool_stage(browser, stage, folder)
                elif stage == "model-services-mobile":
                    browser("viewport", "390x844")
                    if browser("js", "document.documentElement.scrollWidth <= innerWidth") != "true":
                        raise RuntimeError("The model directory exceeds the narrow viewport")
                    browser("screenshot", str(folder / f"{stage}.png"))
                    browser("viewport", "1600x1000")
                elif stage == "template-picker":
                    browser("screenshot", str(folder / "template-picker.png"))
                    browser("viewport", "390x844")
                    fits = browser("js", """(() => {
                        const box = document.querySelector('dialog[aria-label="默认流程模板"][open]').getBoundingClientRect();
                        return box.left >= 0 && box.right <= innerWidth && box.bottom <= innerHeight;
                    })()""")
                    if fits.strip() != "true":
                        raise RuntimeError("The workflow template picker exceeds the narrow viewport")
                    browser("press", "Tab")
                    focused = browser("js", "Boolean(document.activeElement.closest('[data-template]'))")
                    if focused.strip() != "true":
                        raise RuntimeError("Keyboard focus did not move from search to a template action")
                    browser("press", "Shift+Tab")
                    browser("screenshot", str(folder / "template-picker-narrow.png"))
                    browser("viewport", "1600x1000")
                elif stage == "template-run-input":
                    browser("screenshot", str(folder / f"{stage}.png"))
                    browser("viewport", "390x844")
                    fits = browser("js", """(() => {
                        const field = document.getElementById('workflow-chat-input-symbol').getBoundingClientRect();
                        return field.width > 0 && field.left >= 0 && field.right <= innerWidth &&
                            field.top >= 0 && field.bottom <= innerHeight;
                    })()""")
                    if fits.strip() != "true":
                        raise RuntimeError("The required ticker field is outside the narrow viewport")
                    browser("screenshot", str(folder / "template-run-input-narrow.png"))
                    browser("viewport", "1600x1000")
                elif stage == "canvas-narrow":
                    browser("viewport", "390x844")
                    narrow = read_object(browser("js", "window.checkResearchCanvasNarrow().then(JSON.stringify)"))
                    if not all(narrow.get(check) is True for check in ("fits", "hasMessage", "isolated")):
                        raise RuntimeError(f"Narrow canvas checks failed: {narrow}")
                    browser("screenshot", str(folder / f"{stage}.png"))
                    browser("viewport", "1600x1000")
                elif stage == "finance-source-narrow":
                    browser("viewport", "390x844")
                    fitted = browser("js", "document.querySelector('.tools-dialog-finance-source').getBoundingClientRect().width < innerWidth")
                    if fitted.strip() != "true":
                        raise RuntimeError("The financial source dialog exceeds the narrow viewport")
                    browser("screenshot", str(folder / f"{stage}.png"))
                    browser("viewport", "1600x1000")
                else:
                    browser("screenshot", str(folder / f"{stage}.png"))
                browser("js", f"window.{signal}={json.dumps(stage)}")
        time.sleep(.18)
    raise RuntimeError(f"Scenario timed out at {last or 'initialization'}")


def run_scenario(scenario: Scenario, folder: Path, browse: Path, env: dict) -> dict:
    folder.mkdir()
    log = folder / "fixture.log"
    screenshot = folder / "final.png"
    origin = f"http://127.0.0.1:{scenario.port}"
    trace_path = folder / ("model-and-market.json" if scenario.name == "market-context" else "model-and-mcp.json")
    traced = scenario.name in (TOOL_DIRECTORY, "finance-context-mcp", "market-context", "tool-input-preview")
    options = scenario.options + (("--tool-evidence", str(trace_path)) if traced else ())
    if scenario.name == "model-services":
        options += ("--model-service-evidence", str(folder / "model-requests.json"))
    with log.open("wb") as output:
        fixture = subprocess.Popen([sys.executable, "-u", "tests/" + scenario.fixture, "--port", str(scenario.port),
                                    "--stop-on-stdin-eof", *options], cwd=ROOT, env=env, stdin=subprocess.PIPE,
                                   stdout=output, stderr=subprocess.STDOUT, creationflags=NO_WINDOW)
        opened = False
        failure = None
        try:
            wait_ready(fixture, "Console fixture",
                       lambda: f"Disposable browser fixture: {origin} " in log.read_text(encoding="utf-8", errors="replace"))
            opened = True
            result = run_checks(scenario, origin, folder, browse, env)
            browser_command(browse, env, "screenshot", str(screenshot))
        except RUN_ERRORS as exc:
            failure = exc
            if opened:
                try:
                    browser_command(browse, env, "screenshot", str(folder / "failed.png"))
                except RUN_ERRORS:
                    pass
            raise
        except KeyboardInterrupt as exc:
            failure = exc
            raise
        finally:
            try:
                stop_fixture(fixture)
            except RUN_ERRORS as exc:
                if isinstance(failure, KeyboardInterrupt):
                    print(f"Fixture cleanup: {exc}", file=sys.stderr)
                elif failure is not None:
                    raise RuntimeError(f"{failure}\nFixture cleanup: {exc}") from failure
                else:
                    raise
    if fixture.returncode:
        raise RuntimeError(f"Console fixture exited with status {fixture.returncode}; see fixture.log")
    if scenario.name == TOOL_DIRECTORY:
        save_json(folder / "browser-rounds.json", result)
        try:
            observations = verify_tool_observations(result, read_object(trace_path.read_text(encoding="utf-8")))
        except (KeyError, TypeError, IndexError) as exc:
            raise RuntimeError(f"Tool evidence has missing or invalid fields: {exc}") from exc
        save_json(folder / "observations.json", observations)
        result["observations"] = "observations.json"
    if scenario.name == "finance-context-mcp":
        trace = read_object(trace_path.read_text(encoding="utf-8"))
        if trace["mcp_calls"] != result["expected_calls"]:
            raise RuntimeError(f"Local financial MCP calls differ from the selected rounds: {trace['mcp_calls']}")
        model_tools = [tool["function"] for call in trace["model_requests"] for tool in call.get("tools", [])]
        if not model_tools or any(set(tool["parameters"]["properties"]) != {"subject"} for tool in model_tools):
            raise RuntimeError("The model's tool declarations must stay subject-only")
        result["trace"] = trace_path.name
    if scenario.name == "tool-input-preview":
        trace = read_object(trace_path.read_text(encoding="utf-8"))
        if trace["mcp_calls"] != result["expected_calls"]:
            raise RuntimeError("MCP tool ran during preview or received arguments from the wrong round")
        result["trace"] = trace_path.name
    if scenario.name == "market-context":
        trace = read_object(trace_path.read_text(encoding="utf-8"))
        expected = []
        for task in result["tasks"]:
            request = task["request"]
            code, exchange = request["subject"].lower().split(".")
            expected.extend({"symbol": exchange + code, "as_of": request["generated_at"]} for item in task["activity"]
                            if item["binding"] in ("stock:daily_bars", "stock:market_context") and item["attempts"] == 1)
        if trace["market_calls"] != expected:
            raise RuntimeError("Actual market calls differ from the task subjects, cutoffs or dispatch receipts")
        result["trace"] = trace_path.name
    screenshot.rename(folder / "passed.png")
    return result


def save_json(path: Path, result) -> None:
    path.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def stop_browser(browse: Path, env: dict, state: Path, daemon: subprocess.Popen | None) -> None:
    error = None
    try:
        if state.is_file():
            try:
                browser_command(browse, env, "stop")
            except RUN_ERRORS as exc:
                # Some daemon versions close the connection before acknowledging stop.
                if state.is_file():
                    error = exc
    finally:
        if daemon and daemon.poll() is None:
            try:
                daemon.wait(timeout=5)
            except subprocess.TimeoutExpired:
                terminate_process(daemon)
                if error is None:
                    error = RuntimeError("gstack daemon did not stop gracefully")
    if error is not None:
        raise error
    if state.is_file():
        raise RuntimeError("gstack state remained after stop; see daemon.log")


def run_suite(scenarios: list[Scenario], browse: Path | None, folder: Path) -> int:
    state = folder / "browse.json"
    env = {**os.environ, "BROWSE_STATE_FILE": str(state), "BROWSE_PARENT_PID": "0", "BROWSE_NO_AUTOSTART": "0", "GSTACK_HOME": str(folder / "gstack"),
           "CHROMIUM_PROFILE": str(folder / "chromium"), "TMP": str(TEMP), "TEMP": str(TEMP), "TMPDIR": str(TEMP),
           "NO_PROXY": "127.0.0.1,localhost", "PYTHONIOENCODING": "utf-8"}
    env["no_proxy"] = env["NO_PROXY"]
    results = {scenario.name: {"status": "not_run"} for scenario in scenarios}
    errors = []
    phase = "startup"
    interrupted = False
    gstack = None
    daemon = None
    try:
        gstack = find_browse(browse)
        # Some Windows gstack releases ship this separate Node daemon.
        server = gstack.with_name("server-node.mjs")
        with (folder / "daemon.log").open("wb") as daemon_log:
            if os.name == "nt" and server.is_file():
                # Node cannot spawn npm's Windows .cmd shim as a native Bun process.
                if not shutil.which("bun.exe") and (shim := shutil.which("bun.cmd")):
                    bun = Path(shim).parent / "node_modules" / "bun" / "bin" / "bun.exe"
                    if bun.is_file():
                        env["PATH"] = str(bun.parent) + os.pathsep + env["PATH"]
                daemon = subprocess.Popen(["node", server], cwd=ROOT, env=env, stdout=daemon_log, stderr=subprocess.STDOUT,
                                          creationflags=NO_WINDOW)
                wait_ready(daemon, "gstack daemon", state.is_file)
            browser_command(gstack, env, "viewport", "1600x1000")
            phase = "run"
            env["BROWSE_NO_AUTOSTART"] = "1"
            for scenario in scenarios:
                case = folder / scenario.name
                try:
                    result = {"status": "passed", "evidence": run_scenario(scenario, case, gstack, env)}
                except RUN_ERRORS as exc:
                    result = {"status": "failed", "error": str(exc)}
                except KeyboardInterrupt:
                    result = {"status": "interrupted"}
                    interrupted = True
                results[scenario.name] = result
                if case.is_dir():
                    save_json(case / "result.json", result)
                print(f"{scenario.name}: {result['status']}" + (f" · {result['error']}" if "error" in result else ""), flush=True)
                if interrupted:
                    break
    except RUN_ERRORS as exc:
        errors.append({"phase": phase, "message": str(exc)})
        print(f"Workflow browser {phase}: {exc}", file=sys.stderr)
    except KeyboardInterrupt:
        interrupted = True
    finally:
        if gstack is not None:
            try:
                stop_browser(gstack, env, state, daemon)
            except RUN_ERRORS as exc:
                errors.append({"phase": "cleanup", "message": str(exc)})
                print(f"gstack cleanup: {exc}", file=sys.stderr)
            except KeyboardInterrupt:
                interrupted = True
        counts = dict.fromkeys(("passed", "failed", "interrupted", "not_run"), 0)
        for result in results.values():
            counts[result["status"]] += 1
        status = "interrupted" if interrupted else "failed" if errors or counts["passed"] != len(scenarios) else "passed"
        code = {"passed": 0, "failed": 1, "interrupted": 130}[status]
        save_json(folder / "summary.json", results)
        save_json(folder / "run.json", {"status": status, "exit_code": code, "counts": counts, "errors": errors})
    return code


def main() -> int:
    names = [scenario.name for group in GROUPS.values() for scenario in group]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browse", type=Path, help="Path to the installed gstack executable")
    parser.add_argument("--group", choices=GROUPS, help="Run a single group")
    parser.add_argument("--case", choices=names, action="append", help="Run selected scenarios (repeatable)")
    parser.add_argument("--list", action="store_true", help="List scenarios without starting gstack")
    args = parser.parse_args()
    scenarios = [scenario for name, group in GROUPS.items() if not args.group or name == args.group for scenario in group
                 if not args.case or scenario.name in args.case]
    if not scenarios or args.case and set(args.case) - {scenario.name for scenario in scenarios}:
        parser.error("Selected cases must belong to the selected group")
    if args.list:
        print("\n".join(scenario.name for scenario in scenarios))
        return 0
    try:
        outputs = TEMP / "workflow-browser"
        outputs.mkdir(parents=True, exist_ok=True)
        folder = Path(tempfile.mkdtemp(prefix="run-", dir=outputs))
        print(f"Evidence: {folder}", flush=True)
        return run_suite(scenarios, args.browse, folder)
    except (OSError, RuntimeError, subprocess.SubprocessError) as exc:
        print(f"Workflow browser acceptance: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
