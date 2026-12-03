#!/usr/bin/env python3
"""Run professional workflow browser acceptance against disposable gstack fixtures."""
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
        Scenario("schedule", "schedule", 18808, "workflowScheduleQA"),
        Scenario("webhook", "webhook", 18809, "workflowWebhookQA"),
        Scenario("github-push", "github", 18810, "workflowGitHubQA"),
        Scenario("github-release", "github", 18810, "workflowGitHubQA", query="?event=release"),
        Scenario("mode-isolation", "mode_isolation", 18768, "modeIsolation", signal="state"),
    ),
    "templates": (
        Scenario("stock-research", "research", 20188, "researchWorkflowQA", options=STOCK),
        Scenario("stock-qa", "stock", 20188, "stockWorkflowQA", options=STOCK),
        Scenario("stock-stream", "stock", 20192, "stockWorkflowQA", options=("--stock-stream-fixture",), query="?stock-stream#analysis"),
        Scenario("prediction-agent", "prediction_agent", 9328, "workflowAgentQA", options=("--agent-provider-port", "9428", "--agent-prediction")),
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


def run_checks(scenario: Scenario, origin: str, folder: Path, browse: Path, env: dict) -> dict:
    def browser(*args):
        return browser_command(browse, env, *args)

    script = "browser_mode_isolation.js" if scenario.script == "mode_isolation" else f"browser_workflow_{scenario.script}.js"
    browser("viewport", "1600x1000")
    # Clear the preceding test's origin state on a static asset, before the console initializes.
    browser("goto", origin + "/style.css")
    browser("js", "localStorage.clear(); sessionStorage.clear();")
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
                browser("screenshot", str(folder / f"{stage}.png"))
                browser("js", f"window.{signal}={json.dumps(stage)}")
        time.sleep(.18)
    raise RuntimeError(f"Scenario timed out at {last or 'initialization'}")


def run_scenario(scenario: Scenario, folder: Path, browse: Path, env: dict) -> dict:
    folder.mkdir()
    log = folder / "fixture.log"
    screenshot = folder / "final.png"
    origin = f"http://127.0.0.1:{scenario.port}"
    with log.open("wb") as output:
        fixture = subprocess.Popen([sys.executable, "-u", "tests/" + scenario.fixture, "--port", str(scenario.port),
                                    "--stop-on-stdin-eof", *scenario.options], cwd=ROOT, env=env, stdin=subprocess.PIPE,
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
