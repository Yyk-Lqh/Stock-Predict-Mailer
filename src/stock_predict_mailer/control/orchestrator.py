"""Bounded orchestration is independent of A2A transport and model providers."""
from __future__ import annotations

import asyncio
import json
import re
import sqlite3
import threading
import time
import uuid
from typing import Literal

from pydantic import Field, ValidationError

from ..agent_service.analysis import INFERENCES, RECOMMENDATIONS, AnalysisAgent, identity, validate_analysis, validate_expert_review
from ..agent_service.charts import build_charts, chart_data, chart_svg
from ..agent_service.contracts import ServiceError, context, prediction, utcnow
from ..agent_service.forecast_archive import ForecastArchive
from ..agent_service.forecast_contracts import definition as forecast_definition
from ..agent_service.mail import MailService
from ..agent_service.reporting import save_report
from ..delivery import address
from ..mail_core.transports import MCPTransport
from ..private_knowledge.service import Knowledge
from . import analysis_tools, finance_tools, market_context
from .a2a import A2AClient
from .analysis_experts import installations as expert_installations
from .analysis_experts import resolve as resolve_expert
from .execution import DEFAULT_EFFORT, LABELS, Effort, Progress, envelope
from .mcp_layer import MCPLayer
from .memory import LOCAL_KNOWLEDGE_OWNER, Memory, MemoryEntry, ReportFormat, explicit_memory
from .models import Budget, ModelAdapter
from .modes import MODES, PROFESSIONAL, STANDARD, require_mode, task_mode
from .schemas import Closed
from .workflow import check_system_analysis, check_tool, freeze
from .workflow_pauses import WorkflowPauses
from .workflow_tools import authorized_mcp

RISK_TEXT = {"DATA_LIMITED": "现有事实不足以验证模型可靠性，应补充独立资料。", "MARKET_RISK": "市场波动、模型偏差及分布漂移可能导致损失。"}
UNCERTAINTY = {"NO_CONFIDENCE": "上游未提供置信度。", "NO_CONTEXT": "未提供可验证上下文。", "MODEL_UNVERIFIED": "模型输出尚未独立验证。"}


class TaskRequest(Closed):
    prediction: dict | None = None
    evaluation_definition: dict | None = None
    context: dict | None = None
    complexity: Literal["auto", "simple", "complex"] = "auto"
    notify: bool = False
    recipient: str | None = None
    recipients: list[str] = Field(default_factory=list, max_length=50)
    depth: int = Field(default=0, ge=0, le=3)
    reasoning_effort: Effort | None = None
    priority_processing: bool = False
    model_id: str | None = None
    expert_id: str | None = None
    expert_market: bool = False
    market_subject: str | None = Field(default=None, max_length=12)
    tools: list[str] | None = None
    tool_selection: Literal["installed"] | None = None
    chart_data: dict | None = None
    goal: Literal["overview", "risk", "comparison"] = "overview"
    conversation_id: str | None = None
    message: str = Field(default="", max_length=4000)
    constraints: list[str] = Field(default_factory=list, max_length=12)
    report_format: ReportFormat | None = None
    remember: list[MemoryEntry] = Field(default_factory=list, max_length=10)
    fresh_context: bool = False
    knowledge_query: str = Field(default="", max_length=4000)
    knowledge_library: str = Field(default="default", pattern=r"^(default|[a-f0-9]{32})$")
    knowledge_to_model: bool = False


def validate_result(raw, role, p, facts, knowledge_ids=(), *, expert=False, section_ids=()):
    fields = {"conclusion_codes", "evidence_ids", "uncertainty_codes", "delegate_roles"}
    allowed = set(INFERENCES) | set(RECOMMENDATIONS) | set(RISK_TEXT)
    if not isinstance(raw, dict) or set(raw) != (fields | {"expert_review"} if expert else fields):
        raise ServiceError("INVALID_AGENT_RESULT", "Agent 返回字段不合规")
    for k in fields:
        if not isinstance(raw[k], list) or len(raw[k]) > 20 or any(not isinstance(v, str) for v in raw[k]):
            raise ServiceError("INVALID_AGENT_RESULT", "Agent 返回必须为有限字符串数组")
    stray = [code for code in raw["conclusion_codes"] if code in UNCERTAINTY]
    if stray:
        raw = {**raw, "conclusion_codes": [code for code in raw["conclusion_codes"] if code not in UNCERTAINTY],
               "uncertainty_codes": list(dict.fromkeys([*raw["uncertainty_codes"], *stray]))}
    references = {"prediction:" + p["prediction_id"], *(f["id"] for f in facts), *knowledge_ids}
    if not raw["conclusion_codes"] or set(raw["conclusion_codes"]) - allowed or set(raw["evidence_ids"]) - references:
        raise ServiceError("INVALID_AGENT_RESULT", "Agent 结论或依据不在允许范围内")
    if not raw["evidence_ids"] or set(raw["uncertainty_codes"]) - set(UNCERTAINTY):
        raise ServiceError("INVALID_AGENT_RESULT", "Agent 缺少依据或不确定性不合规")
    if ("NO_CONFIDENCE" in raw["uncertainty_codes"] and p["confidence"] is not None) or ("NO_CONTEXT" in raw["uncertainty_codes"] and facts):
        raise ServiceError("INVALID_AGENT_RESULT", "Agent 的缺失数据声明与输入不一致")
    if set(raw["delegate_roles"]) - {"prediction", "risk", "advice"} or (role != "main" and raw["delegate_roles"]):
        raise ServiceError("DEPTH_LIMIT", "子 Agent 不能继续委派")
    review = {}
    if expert:
        try:
            validate_expert_review(raw["expert_review"], references, section_ids=section_ids)
        except ServiceError as exc:
            raise ServiceError("INVALID_AGENT_RESULT", exc.message) from None
        review = {"expert_review": raw["expert_review"]}
    return {"role": role, "status": "completed", "conclusions": raw["conclusion_codes"], "evidence_ids": raw["evidence_ids"], **review,
            "uncertainty": raw["uncertainty_codes"], "delegate_roles": list(dict.fromkeys(raw["delegate_roles"]))}


def _expert_model_settings(settings, snapshot):
    method = resolve_expert(snapshot["id"], version=snapshot["version"])
    return {**settings, "expert_instruction": method.prompt(), "expert_sections": method.section_snapshot()}


def a2a_task(tid, state, *, context_id=None, result=None, error=None, brief=None, workflow=None, mode=None):
    value = {"kind": "task", "id": tid, "contextId": context_id or tid,
             "status": {"state": state, "timestamp": utcnow().isoformat()}, "artifacts": []}
    if result is not None:
        value["artifacts"] = [{"artifactId": tid + "-result", "name": "analysis", "parts": [{"kind": "data", "data": result}]}]
    metadata = {}
    # 任务清单只读元数据：让列表在不解析产物的前提下显示标的与方向。
    if brief:
        metadata["request"] = brief
    if error:
        metadata["error"] = error
    if workflow:
        metadata["workflow"] = workflow
    if mode:
        metadata["mode"] = mode
    if metadata:
        value["metadata"] = metadata
    return value


def task_brief(request):
    p = request.get("prediction") or {}
    knowledge_owner = request.get("_knowledge_owner")
    return {"subject": p.get("subject"), "direction": p.get("direction"),
            "horizon": p.get("horizon"), "confidence": p.get("confidence"),
            "synthetic": p.get("synthetic"), "notify": bool(request.get("notify")),
            "recipient": request.get("recipient"), "recipients": request.get("recipients", []), "goal": request.get("goal"),
            "conversation_id": request.get("conversation_id"), "model_id": request.get("model_id"),
            **({"expert": request["_expert"]} if "_expert" in request else {}),
            **({"prediction_run": request["_prediction_run"]} if "_prediction_run" in request else {}),
            **({"analysis_model_selection": request["_model_admission"]} if "_model_admission" in request else {}),
            **({"tools": [{"id": key, "name": item["name"], "source": item["source"]}
                          for key, item in request["_installed_tools"].items()],
                "tool_dispatch_tracking": True} if "_installed_tools" in request else {}),
            **({"submission": request["_submission"]} if "_submission" in request else {}),
            **({"knowledge_scope": "local" if knowledge_owner == LOCAL_KNOWLEDGE_OWNER else "private",
                "knowledge_library": request.get("knowledge_library", "default")}
               if knowledge_owner else {})}


class Orchestrator:
    def __init__(self, store, *, require_embeddings=False):
        self.store, self.models, self.mcp, self.a2a = store, ModelAdapter(store), MCPLayer(store), A2AClient(store)
        self.memory = Memory(store)
        self.knowledge = Knowledge(store, require_embeddings=require_embeddings)
        self.active = {}
        self.accepting = True
        self.lock = threading.RLock()
        self.pauses = WorkflowPauses(store)
        parked = self.pauses.ids()
        with self.store.db() as con:
            previous_tasks = con.execute("SELECT id,body FROM tasks WHERE json_valid(body)").fetchall()
        for tid, body in previous_tasks:
            previous = json.loads(body)
            if previous["status"]["state"] in ("working", "submitted"):
                if tid in parked:
                    continue
                meta = previous.get("metadata", {})
                self.store.task(tid, a2a_task(tid, "failed", context_id=previous.get("contextId"),
                                             brief=meta.get("request"), workflow=meta.get("workflow"), mode=task_mode(previous),
                                             error={"code": "INTERRUPTED", "message": "进程重启，中断任务未自动重跑"}))
        self.maintain_workflow_inputs()

    def prepare(self, raw, owner=None, *, knowledge_owner=None, mode=STANDARD):
        expert = resolve_expert(raw.get("expert_id", "general")) if mode == STANDARD else None
        cid = raw.get("conversation_id")
        state = {}
        if cid is not None:
            if not owner:
                raise ServiceError("FORBIDDEN", "会话任务需要记忆访问密钥")
            if not isinstance(cid, str):
                raise ServiceError("INVALID_INPUT", "会话 ID 无效")
            state = self.memory.state(owner, cid, mode)
        elif raw.get("remember") or raw.get("message"):
            raise ServiceError("INVALID_INPUT", "请先创建会话")
        raw = dict(raw)
        previous = state.get("request", {})
        replacement = raw.get("prediction")
        same_subject = replacement is None or (isinstance(replacement, dict) and
                                               replacement.get("subject") == previous.get("prediction", {}).get("subject"))
        if cid and previous and same_subject:
            for key in ("constraints", "goal", "complexity", "reasoning_effort", "report_format"):
                if key in previous:
                    raw.setdefault(key, previous[key])
        if cid and previous and replacement is None:
            raw["prediction"] = previous["prediction"]
            if not raw.get("fresh_context") and "context" not in raw:
                raw["context"] = previous.get("context")
            if "chart_data" not in raw:
                raw["chart_data"] = previous.get("chart_data")
        try:
            request = TaskRequest.model_validate(raw).model_dump()
        except ValidationError:
            raise ServiceError("INVALID_INPUT", "任务字段无效") from None
        request["_mode"] = mode
        if expert:
            request["_expert"] = expert.snapshot()
        if request["knowledge_query"]:
            if not cid and knowledge_owner != LOCAL_KNOWLEDGE_OWNER:
                raise ServiceError("FORBIDDEN", "引用私有资料需要所属会话")
            request["_knowledge_owner"] = knowledge_owner or owner
            self.knowledge.library_owner(request["_knowledge_owner"], request["knowledge_library"])
        if request["prediction"] is None:
            raise ServiceError("INVALID_INPUT", "请先提供该会话的预测结果")
        request["prediction"] = prediction(request["prediction"])
        from .prediction_catalog import verify

        if receipt := verify(self.store, owner, request["prediction"]):
            request["_prediction_run"] = receipt
        if request["evaluation_definition"] is not None:
            request["evaluation_definition"] = forecast_definition(request["evaluation_definition"], request["prediction"], utcnow())
        if any(not item or len(item) > 240 for item in request["constraints"]):
            raise ServiceError("INVALID_INPUT", "每条约束须为 1 至 240 字符")
        request["context"] = context(request["context"], request["prediction"]["subject"])
        request["chart_data"] = chart_data(request["chart_data"], request["prediction"])
        if cid:
            request["_owner"] = owner
            memory_enabled = self.memory.settings(owner)["enabled"]
            if request["remember"] and not memory_enabled:
                raise ServiceError("MEMORY_DISABLED", "长期记忆已关闭，请开启后再保存")
            if memory_enabled and not request["remember"]:
                explicit = explicit_memory(request["message"], request["prediction"]["subject"])
                if explicit:
                    request["remember"] = [explicit]
            request["fresh_context"] = request["fresh_context"] or ("context" in raw and raw["context"] != previous.get("context"))
            for item in request["remember"]:
                if item["kind"] == "prediction":
                    p = request["prediction"]
                    item.update(subject=p["subject"], applies_at=p["generated_at"], data_version=p["model_version"],
                                content=json.dumps(p, ensure_ascii=False)[:800])
        if request["notify"]:
            policy = self.store.settings()["mail"]
            try:
                request["recipients"] = list(dict.fromkeys(address(item) for item in
                    (request["recipients"] or ([request["recipient"]] if request["recipient"] else []))))
            except ValueError:
                raise ServiceError("INVALID_INPUT", "收件邮箱格式无效") from None
            if not request["recipients"]:
                raise ServiceError("INVALID_INPUT", "请至少填写一个收件邮箱")
            request["recipient"] = request["recipients"][0]
            if any(item not in policy["recipient_allowlist"] for item in request["recipients"]):
                raise ServiceError("PERMISSION_DENIED", "收件人不在预授权范围内")
            if request["prediction"]["synthetic"] and not policy["allow_synthetic"]:
                raise ServiceError("PERMISSION_DENIED", "未授权合成报告邮件投递")
        return request

    def close_admission(self):
        with self.lock:
            self.accepting = False
            paused = self.pauses.ids()
            return [tid for tid in self.active if tid not in paused]

    def execution_settings(self, settings, model=None, tools=None, *, priority_processing=False):
        main = dict(settings["agents"]["main"])
        if model is not None:
            if not isinstance(model, str) or not self.store.get("models", model)["enabled"]:
                raise ServiceError("MODEL_REQUIRED", "所选模型不可用")
            main["model_id"] = model
            settings = {**settings, "default_model_id": model}
        if tools is not None:
            if not isinstance(tools, list) or any(not isinstance(tool, str) or tool not in main["tools"] for tool in tools):
                raise ServiceError("PERMISSION_DENIED", "本轮仅可使用主 Agent 已授权的工具")
        selected = main["tools"] if tools is None else tools
        available = authorized_mcp(self.store, selected)
        if tools is not None and any(tool not in available for tool in tools):
            raise ServiceError("PERMISSION_DENIED", "本轮有工具已停用或失去只读授权，请刷新工具选择")
        main["tools"] = list(dict.fromkeys(tool for tool in selected if tool in available))
        if priority_processing:
            mid = main["model_id"] or settings["default_model_id"]
            profile = self.store.get("models", mid) if mid and not main["endpoint_id"] else {}
            if not profile.get("enabled") or (profile["provider"] != "mock" and not profile.get("priority_pricing")):
                raise ServiceError("PRIORITY_UNAVAILABLE", "主分析模型未启用优先处理，请检查模型与优先档报价")
            settings = {**settings, "priority_model_id": mid}
        return {**settings, "agents": {**settings["agents"], "main": main}}

    def submit(self, raw, owner=None, *, knowledge_owner=None, mode=None, workflow_ref=None):
        tid = uuid.uuid4().hex
        raw = dict(raw)
        graph = raw.pop("workflow", None)
        mode = mode or (PROFESSIONAL if graph is not None else STANDARD)
        if mode not in MODES or (graph is not None) != (mode == PROFESSIONAL):
            raise ServiceError("INVALID_INPUT", "任务模式与工作流输入不匹配")
        if mode != STANDARD and ({"expert_id", "expert_market", "tool_selection"} & raw.keys()):
            raise ServiceError("INVALID_INPUT", "专家选择仅用于普通分析")
        if mode != STANDARD and "market_subject" in raw:
            raise ServiceError("INVALID_INPUT", "本轮行情授权仅用于通用分析")
        if type(raw.get("expert_market", False)) is not bool:
            raise ServiceError("INVALID_INPUT", "行情授权必须为布尔值")
        priority = raw.get("priority_processing", False)
        if type(priority) is not bool or (priority and mode != STANDARD):
            raise ServiceError("INVALID_INPUT", "优先处理开关仅用于普通分析，参数须为布尔值")
        submission = None
        if "submission_id" in raw:
            key = raw.pop("submission_id")
            cid = raw.get("conversation_id")
            if (mode != STANDARD or not isinstance(cid, str) or not cid or
                    not isinstance(key, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", key)):
                raise ServiceError("INVALID_INPUT", "提交标识须用于普通分析会话，并包含 1 至 128 个字母、数字、横线或下划线")
            if not owner:
                raise ServiceError("FORBIDDEN", "使用提交标识需要会话所有者身份")
            submission = {"scope": identity([owner, cid, key]), "fingerprint": identity([raw, knowledge_owner])}
        workflow = None
        with self.lock:
            if isinstance(raw.get("conversation_id"), str) and owner:
                self.memory.state(owner, raw["conversation_id"], mode)
                bound_workflow = self.memory.flow_for(owner, raw["conversation_id"])
                if bound_workflow != (workflow_ref["id"] if workflow_ref else None):
                    raise ServiceError("FORBIDDEN", "会话属于其他流程")
            if submission:
                with self.store.db() as con:
                    prior = con.execute("""
                        SELECT t.body FROM tasks t JOIN memory_tasks m ON m.task=t.id
                        WHERE m.owner=? AND m.conversation=?
                          AND json_extract(t.body,'$.metadata.request.submission.scope')=?
                    """, (owner, cid, submission["scope"])).fetchone()
                if prior:
                    saved = json.loads(prior[0])
                    require_mode(task_mode(saved), mode)
                    if saved["metadata"]["request"]["submission"]["fingerprint"] != submission["fingerprint"]:
                        raise ServiceError("TASK_CONFLICT", "此提交标识已用于其他输入，请重新提交")
                    return saved
            if graph is not None:
                key = graph.get("key") if isinstance(graph, dict) else None
                scope = identity([owner, "workflow-chat", workflow_ref["id"], key]) if workflow_ref else identity([owner, raw.get("conversation_id"), key])
                fingerprint = identity([workflow_ref, graph, knowledge_owner] if workflow_ref else
                                       [raw, graph, knowledge_owner] if knowledge_owner else [raw, graph])
                if isinstance(key, str):
                    with self.store.db() as con:
                        prior = con.execute("SELECT body FROM tasks WHERE json_extract(body,'$.metadata.workflow.submission')=?",
                                            (scope,)).fetchone()
                    if prior:
                        saved = json.loads(prior[0])
                        require_mode(task_mode(saved), mode)
                        if saved["metadata"]["workflow"]["fingerprint"] != fingerprint:
                            raise ServiceError("WORKFLOW_CONFLICT", "此提交标识已用于其他输入或流程版本")
                        return saved
            if not self.accepting:
                raise ServiceError("SERVICE_STOPPING", "控制台正在停止，不再接收新的分析任务", True)
            self.expire_workflow_inputs()
            if len(self.active.keys() | self.pauses.ids()) >= 4:
                raise ServiceError("BUSY", "最多同时运行 4 个主任务，请稍后再试", True)
            installed_selection = raw.get("tool_selection") == "installed"
            settings = self.execution_settings(self.store.settings(), raw.get("model_id"),
                                               [] if installed_selection else raw.get("tools"), priority_processing=priority)
            if graph is None:
                main = settings["agents"]["main"]
                if raw.get("model_id") is not None:
                    main["endpoint_id"] = None
                model = main["model_id"] or settings["default_model_id"]
                if model and not main["endpoint_id"]:
                    profile = (self.models.profile(model, settings, "analysis") if raw.get("model_id") is not None
                               else self.store.get("models", model))
                    settings["_model_admission"] = {key: profile.get(key) for key in ("id", "name", "provider", "model", "config_revision")}
            if graph is not None:
                workflow = freeze(graph, self, settings, owner=owner)
                if workflow["mode"] == "system":
                    check_system_analysis(self, settings)
                workflow.update(submission=scope, fingerprint=fingerprint, started_at=utcnow().isoformat())
                if workflow_ref:
                    main = settings["agents"]["main"]
                    workflow["flow"] = {**workflow_ref, "selection": {
                        "model_id": main["model_id"] or settings["default_model_id"], "tools": main["tools"],
                        "knowledge_scope": workflow_ref["choices"].get("knowledge_scope")}}
            variables = workflow and workflow.get("variables")
            if variables:
                from .workflow_entry import kind
                from .workflow_values import prepare

                if not owner:
                    raise ServiceError("FORBIDDEN", "变量流程运行需要所属工作区")
                if kind(workflow["graph"]) != "manual" and not (workflow_ref and workflow_ref.get("trigger")):
                    raise ServiceError("WORKFLOW_TRIGGER_REQUIRED", "请保存版本后从流程配置的触发入口运行")
                request = {**prepare(workflow["graph"], raw, knowledge_owner, self.knowledge), "_mode": mode, "_owner": owner}
            else:
                request = self.prepare(raw, owner, knowledge_owner=knowledge_owner, mode=mode)
                if owner:
                    request["_owner"] = owner
            expert_id = request.get("_expert", {}).get("id", "general")
            if expert_id != "general":
                if not owner or expert_id not in expert_installations(self.store, owner):
                    raise ServiceError("EXPERT_NOT_INSTALLED", "此专家未安装或已卸载，请安装后重试或重新选择专家")
                if settings["agents"]["main"]["endpoint_id"]:
                    raise ServiceError("EXPERT_MODEL_REQUIRED", "当前外部主 Agent 不支持专家视角，请在角色协作中配置本机主 Agent，或使用通用分析")
                settings = _expert_model_settings(settings, request["_expert"])
            if installed_selection:
                selection = request["_installed_tools"] = analysis_tools.freeze(self.store, owner, raw.get("tools"), request)
                settings["agents"]["main"]["tools"] = [key for key in selection if key not in analysis_tools.BUILTINS]
            if request.get("market_subject") is not None and market_context.TOOL not in request.get("_installed_tools", {}):
                raise ServiceError("INVALID_INPUT", "行情授权需要选择本轮沪深收盘行情工具")
            if admission := settings.get("_model_admission"):
                request["_model_admission"] = admission
            if submission:
                request["_submission"] = submission
            brief = task_brief(request)
            submitted = a2a_task(tid, "submitted", brief=brief, workflow=workflow, mode=mode)
            if (cid := request["conversation_id"]) and not (workflow and (workflow["debug"] or variables)):
                previous = self.memory.state(owner, cid)
                if previous.get("task") in self.active:
                    raise ServiceError("BUSY", "会话任务正在收尾", True)
                self.memory.begin(owner, cid, tid, request, submitted)
            elif owner:
                self.memory.bind_child(owner, cid or "", tid, task=submitted)
            else:
                self.store.task(tid, submitted)
            try:
                self._launch(tid, request, workflow, settings)
            except RuntimeError:
                error = ServiceError("TASK_START_FAILED", "任务执行器暂无法启动，请重试", True).as_dict()["error"]
                self.store.task(tid, a2a_task(tid, "failed", error=error, brief=brief, workflow=workflow, mode=mode))
        return self.store.task(tid)

    def _launch(self, tid, request, workflow, settings, *, pending=None, resume=None):
        entry = {"event": threading.Event()}
        self.active[tid] = entry

        def worker():
            try:
                if pending:
                    try:
                        with self.lock:
                            claimed = self.accepting and not entry["event"].is_set() and self.pauses.claim(pending)
                    except sqlite3.OperationalError:
                        return
                    if not claimed:
                        return
                asyncio.run(self.execute(tid, request, entry["event"], workflow=workflow, frozen_settings=settings, resume=resume))
            finally:
                with self.lock:
                    if self.active.get(tid) is entry:
                        self.active.pop(tid)

        thread = threading.Thread(target=worker, daemon=True, name="analysis-" + tid[:8])
        try:
            thread.start()
        except RuntimeError:
            self.active.pop(tid, None)
            raise

    def cancel(self, tid, mode=None):
        with self.lock:
            task = self.store.task(tid)
            require_mode(task_mode(task), mode)
            running = self.active.get(tid)
            if task["status"]["state"] in ("completed", "failed", "canceled"):
                raise ServiceError("TASK_NOT_CANCELABLE", "任务已经结束")
            if pending := self.pauses.get(tid):
                if running:
                    running["event"].set()
                return self.pauses.finish(pending, task, "canceled")
            task["status"].update(state="canceled", timestamp=utcnow().isoformat())
            self.store.task(tid, task)
            if running:
                running["event"].set()
                if running.get("loop") and running.get("task"):
                    try:
                        running["loop"].call_soon_threadsafe(running["task"].cancel)
                    except RuntimeError:
                        pass  # The worker has already closed its event loop.
            return task

    def delete_task(self, tid, mode):
        with self.lock:
            task = self.store.task(tid)
            require_mode(task_mode(task), mode)
            if tid in self.active or task["status"]["state"] in ("submitted", "working"):
                raise ServiceError("BUSY", "请先取消或等待任务结束", True)
            self.memory.delete_task(tid)
        return {"status": "deleted"}

    def park_workflow(self, node, label, config, request, settings, runner, budget, progress):
        with self.lock:
            budget.check()
            if not self.accepting:
                raise ServiceError("CANCELLED", "控制台正在停止")
            checkpoint = {"request": request, "settings": settings, "runner": runner,
                          "remaining": budget.deadline - time.monotonic(),
                          "calls": budget.calls, "reserved": budget.reserved_usd,
                          "steps": progress.steps, "tools": progress.tools, "retries": progress.retries}
            self.pauses.park(progress.tid, uuid.uuid4().hex, node, label, config, checkpoint, utcnow())
            self.active.pop(progress.tid, None)

    def expire_workflow_inputs(self):
        with self.lock:
            now = utcnow().timestamp()
            for pending in self.pauses.expired(now):
                if not self.accepting:
                    break
                try:
                    checkpoint = self.pauses.checkpoint(pending)
                except ServiceError as exc:
                    self.pauses.finish(pending, self.store.task(pending.task), "failed", exc)
                    continue
                if "actions" in checkpoint:
                    timed_out = self.pauses.timeout(pending, now)
                    if timed_out and pending.task not in self.active:
                        self._resume_paused(timed_out, checkpoint)
                    continue
                error = ServiceError("WORKFLOW_INPUT_TIMEOUT", f"{pending.node} · 等待用户处理超时", True)
                self.pauses.finish(pending, self.store.task(pending.task), "failed", error)

    def maintain_workflow_inputs(self):
        with self.lock:
            self.expire_workflow_inputs()
            if self.accepting:
                for pending in self.pauses.ready():
                    if pending.task not in self.active:
                        self._resume_paused(pending)

    def _resume_paused(self, pending, checkpoint=None):
        task = self.store.task(pending.task)
        try:
            state = self.pauses.checkpoint(pending) if checkpoint is None else checkpoint
            values = self.pauses.response(pending)
        except ServiceError as exc:
            self.pauses.finish(pending, task, "failed", exc)
            return
        try:
            self._launch(pending.task, state["request"], task["metadata"]["workflow"], state["settings"],
                         pending=pending, resume={**state, "answer": values})
        except RuntimeError:
            # The response is durable. Admission maintenance retries thread creation.
            return

    def continue_workflow(self, tid, owner, body):
        from . import workflow_delivery
        from .workflow_values import bind_fields

        if (not owner or self.memory.task_owner(tid) != owner):
            raise ServiceError("FORBIDDEN", "仅运行所有者可以提交人工输入")
        require_mode(task_mode(self.store.task(tid)), PROFESSIONAL)
        if (set(body) - {"action"} != {"request_id", "node", "values"} or not isinstance(body["request_id"], str)
                or not isinstance(body["node"], str) or not isinstance(body["values"], dict)):
            raise ServiceError("INVALID_INPUT", "人工输入需要请求标识、节点和字段值")
        with self.lock:
            if not self.accepting:
                raise ServiceError("SERVICE_STOPPING", "控制台正在停止，请在重启后继续", True)
            self.expire_workflow_inputs()
            pending = self.pauses.get(tid)
            if (not pending or pending.response is not None or pending.request_id != body["request_id"]
                    or pending.node != body["node"]):
                raise ServiceError("WORKFLOW_CONFLICT", "此节点已处理或本次运行已停止", True)
            try:
                checkpoint = self.pauses.checkpoint(pending)
            except ServiceError as exc:
                self.pauses.finish(pending, self.store.task(tid), "failed", exc)
                raise
            action = body.get("action")
            if "actions" in checkpoint:
                if not any(item["id"] == action for item in checkpoint["actions"]):
                    raise ServiceError("INVALID_INPUT", "请选择有效的用户操作")
            elif "action" in body:
                raise ServiceError("INVALID_INPUT", "旧版人工处理仅接受字段值")
            mail_form = checkpoint.get("dialog") == workflow_delivery.RECIPIENT
            values = {} if mail_form and action == "skip" else bind_fields(checkpoint["fields"], body["values"], pending.node)
            if len(json.dumps(values, ensure_ascii=False, allow_nan=False).encode()) > 4000:
                raise ServiceError("INVALID_INPUT", "人工输入超过 4 KB")
            if mail_form and action == "send":
                values["recipient"] = workflow_delivery.recipient_for(values["recipient"], self.store.settings()["mail"])
            if "actions" in checkpoint:
                values["@action"] = action
            accepted = self.pauses.accept(pending, values, utcnow().timestamp())
            self._resume_paused(accepted, checkpoint)
        return {"status": "accepted"}

    async def execute(self, tid, request, event=None, *, workflow=None, frozen_settings=None, resume=None):
        settings = frozen_settings or self.execution_settings(self.store.settings(), request.get("model_id"), request.get("tools"),
                                                              priority_processing=request.get("priority_processing", False))
        mode = request.get("_mode", STANDARD)
        brief = task_brief(request)
        level = request.get("reasoning_effort") or settings.get("default_reasoning_effort", DEFAULT_EFFORT)
        limits = settings["limits"] if resume else envelope(level, settings["limits"])
        settings = {**settings, "reasoning_effort": level, "limits": limits}
        budget = Budget(limits, event)
        progress = Progress(self.store, tid, budget)
        budget.progress = progress
        if resume:
            budget.deadline = time.monotonic() + resume["remaining"]
            budget.calls, budget.reserved_usd = resume["calls"], resume["reserved"]
            progress.steps, progress.tools, progress.retries = resume["steps"], resume["tools"], resume["retries"]
        if (cid := request.get("conversation_id")) and not (workflow and workflow.get("variables")):
            owner = request["_owner"]
            budget.memory_context = lambda size: self.memory.context(owner, cid, request, size, progress)
        entry = self.active.get(tid)

        def persist(state, **details):
            value = a2a_task(tid, state, brief=brief, workflow=workflow, mode=mode, **details)
            self.store.task(tid, value, keep_terminal=entry is not None)

        session = None
        try:
            with self.lock:
                budget.check()
                if entry is not None:
                    entry.update(loop=asyncio.get_running_loop(), task=asyncio.current_task())
                persist("working")
            async with asyncio.timeout(resume["remaining"] if resume else limits["timeout_seconds"]):
                if workflow and workflow.get("variables"):
                    from .workflow_session import open_turn
                    from .workflow_values import run

                    session = open_turn(self.memory, workflow, request, resume)
                    output = await run(self, workflow, request, settings, budget, progress, resume=resume, session=session)
                    if output is None:
                        return self.store.task(tid)
                elif workflow and workflow["mode"] == "custom":
                    from .workflow_runtime import run

                    output = await run(self, workflow, request, settings, budget, progress)
                else:
                    output = await self.analyze(tid, request, settings, budget, progress)
                with self.lock:
                    budget.check()
                    if session and session.revision is not None and session.changes:
                        completed = a2a_task(tid, "completed", result=output, brief=brief, workflow=workflow, mode=mode)
                        self.memory.complete_workflow_variables(request["_owner"], cid, workflow["flow"]["id"],
                                                                session.revision, session.changes, completed)
                    else:
                        persist("completed", result=output)
        except (ServiceError, TimeoutError) as exc:
            error = exc.as_dict()["error"] if isinstance(exc, ServiceError) else {"code": "TASK_TIMEOUT", "message": "任务超时", "retryable": True}
            if session and error["code"] in ("WORKFLOW_SESSION_CONFLICT", "WORKFLOW_SESSION_LIMIT"):
                for name, change in session.changes.items():
                    progress.emit("workflow_session", step=change["node"], name=name, operation=change["operation"],
                                  status="rejected", code=error["code"])
            persist("canceled" if error["code"] == "CANCELLED" else "failed", **({} if error["code"] == "CANCELLED" else {"error": error}))
        except asyncio.CancelledError:
            persist("canceled")
        except Exception:
            persist("failed", error={"code": "INTERNAL_ERROR", "message": "任务执行失败", "retryable": False})
        return self.store.task(tid)

    async def role(self, role, data, settings, budget, *, local_only=False, workflow_step=None, expert_context=None):
        budget.check()
        conf = settings["agents"][role]
        binding = None
        if conf["endpoint_id"] and not local_only:
            endpoint = self.store.get("agents", conf["endpoint_id"])
            binding = {"id": endpoint["id"], "name": endpoint["name"], "provider": "a2a"}
            if workflow_step and budget.progress:
                budget.progress.emit("agent_endpoint", step=workflow_step, label="调用主分析 Agent 服务",
                                     agent_id=endpoint["id"], agent_name=endpoint["name"])
            raw = await self.a2a.delegate(conf["endpoint_id"], {"role": role, "prediction": data["prediction"],
                                           "facts": data.get("facts", []), "depth": 1, "tools": [],
                                           "cost_ceiling_usd": endpoint["cost_ceiling_usd"]}, budget)
        else:
            mid = conf["model_id"] or settings["default_model_id"]
            if not mid:
                if role == "main" and budget.memory_context:
                    budget.recalled = budget.memory_context(0)["recalled"]
                raise ServiceError("MODEL_REQUIRED", "请先配置默认模型或此角色模型")
            profile = self.models.profile(mid, settings, "analysis")
            binding = {key: profile.get(key) for key in ("id", "name", "provider", "model", "config_revision")}
            if budget.progress:
                budget.progress.emit("model" if workflow_step else "model_binding",
                                     step=workflow_step or "analysis", label="解析预测分析模型", model_id=mid,
                                     model_name=profile["name"], provider=profile["provider"], model=profile["model"],
                                     model_source="node" if local_only else "main" if conf["model_id"] else "workspace")
            if expert_context:
                from .expert_tools import analyze as analyze_expert

                request, notes, receipts = expert_context
                raw = await analyze_expert(self, profile, request, data, settings, budget, notes, receipts)
            else:
                raw = await self.models.generate(mid, role, data, settings, budget)
        budget.check()
        knowledge_ids = [r["citation_id"] for r in data.get("source_material", {}).get("results", [])] if role == "main" else []
        if role == "main":
            knowledge_ids.extend(item["id"] for item in data.get("tool_evidence", []) if item["status"] == "returned")
        specialist = role == "main" and bool(settings.get("expert_instruction"))
        sections = settings.get("expert_sections", ()) if specialist else ()
        result = validate_result(raw, role, data["prediction"], data.get("facts", []), knowledge_ids,
                                 expert=specialist, section_ids=tuple(section["id"] for section in sections))
        if binding and role == "main":
            result["model_binding"] = binding
        return result

    async def peer(self, role, data, inline=None):
        if role not in ("prediction", "risk", "advice"):
            raise ServiceError("INVALID_PARAMS", "未知 Agent 角色")
        if not isinstance(data, dict) or set(data) - {"role", "prediction", "facts", "depth", "tools", "cost_ceiling_usd"}:
            raise ServiceError("INVALID_PARAMS", "子任务数据字段无效")
        if data.get("tools", []) or type(data.get("depth", 1)) is not int or data.get("depth", 1) != 1:
            raise ServiceError("DEPTH_LIMIT", "当前子 Agent 仅接受深度 1 且无外部工具的任务")
        p = prediction(data.get("prediction"))
        c = context({"schema_version": "1", "context_id": "peer", "subject": p["subject"], "facts": data.get("facts", [])}, p["subject"])
        tid = inline[2] if inline and len(inline) > 2 else uuid.uuid4().hex
        self.store.task(tid, a2a_task(tid, "working"))
        settings, budget = inline[:2] if inline else (self.store.settings(), None)
        peer_event = threading.Event()
        if budget is None:
            limits = {**settings["limits"]}
            ceiling = data.get("cost_ceiling_usd", limits["budget_usd"])
            if type(ceiling) not in (int, float) or not 0 <= ceiling <= 100:
                raise ServiceError("INVALID_PARAMS", "子任务费用上限无效")
            limits["budget_usd"] = min(limits["budget_usd"], ceiling)
            limits["max_calls"] = min(limits["max_calls"], 1)
            budget = Budget(limits, peer_event)
            with self.lock:
                if len(self.active) >= 4:
                    raise ServiceError("BUSY", "本机 Agent 并发上限已达到", True)
                self.active[tid] = {"event": peer_event, "loop": asyncio.get_running_loop(), "task": asyncio.current_task()}
        try:
            async with asyncio.timeout(settings["limits"]["child_timeout_seconds"]):
                result = await self.role(role, {"prediction": p, "facts": c["facts"]}, settings, budget, local_only=True)
            raw = {"conclusion_codes": result["conclusions"], "evidence_ids": result["evidence_ids"],
                   "uncertainty_codes": result["uncertainty"], "delegate_roles": []}
            task = a2a_task(tid, "completed", result=raw)
            self.store.task(tid, task)
            return task
        except asyncio.CancelledError:
            self.store.task(tid, a2a_task(tid, "canceled"))
            raise
        except (ServiceError, TimeoutError) as exc:
            code = exc.code if isinstance(exc, ServiceError) else "CHILD_TIMEOUT"
            self.store.task(tid, a2a_task(tid, "failed", error={"code": code}))
            raise ServiceError(code, "子 Agent 执行失败或超时") from None
        except Exception:
            self.store.task(tid, a2a_task(tid, "failed", error={"code": "CHILD_FAILED"}))
            raise
        finally:
            if not inline:
                with self.lock:
                    self.active.pop(tid, None)

    async def collect(self, p, facts, series, tools, progress, notes, *, step="tools", request=None, receipts=None):
        selected = (request or {}).get("_installed_tools")

        def record(binding, status, **details):
            if receipts is not None:
                item = {"binding": binding, "status": status, **details}
                receipts[binding] = item
                progress.emit("tool_receipt", step=step, label=selected[binding]["name"], **item)

        for index, binding in enumerate(tools):
            sid, name = binding.split(":", 1)
            safe_name = name if re.fullmatch(r"[\w.-]{1,80}", name) else "已授权行情工具"

            def authorize(binding=binding):
                progress.budget.check()
                check_tool(self, binding, self.store.settings(), step)
                if selected is not None:
                    analysis_tools.require_current(self.store, request, binding)

            def check_contract(tool, binding=binding):
                analysis_tools.require_current(self.store, request, binding, tool)

            def dispatch(binding=binding):
                with self.store.lock:
                    authorize(binding)
                    analysis_tools.record_dispatch(progress, request, binding, step)

            for attempt in range(1, 3):
                try:
                    progress.tool_attempt()
                except ServiceError as exc:
                    if exc.code in ("CANCELLED", "TASK_TIMEOUT"):
                        raise
                    notes.append(f"{exc.code}：停止补查，报告使用已校验的数据。")
                    progress.emit("adjustment", label=notes[-1], step=step, code=exc.code)
                    return facts, series
                label = f"{'准备调用' if selected is not None else '调用'} {safe_name} 补充上下文"
                progress.emit("tool", step=step, status="running", label=label, attempt=attempt)
                try:
                    authorize()
                    contract_check = {"check_contract": check_contract} if selected is not None else {}
                    arguments = analysis_tools.call_arguments(request, binding, p["subject"])
                    raw = await self.mcp.call(sid, name, arguments, role_tools=tools,
                                              before_call=dispatch, **contract_check)
                    extra = chart_data(raw.get("chart_data"), p)
                    synthetic = raw.get("synthetic")
                    if synthetic is not None and type(synthetic) is not bool:
                        raise ServiceError("INVALID_TOOL_DATA", "工具合成标记无效")
                    incoming = analysis_tools.context_facts(raw, arguments)
                    if {f["id"] for f in facts} & {f["id"] for f in incoming}:
                        raise ServiceError("INVALID_TOOL_DATA", "外部事实 ID 与已有事实冲突")
                except ServiceError as exc:
                    if exc.code in ("CANCELLED", "TASK_TIMEOUT"):
                        raise
                    progress.emit("tool", step=step, status="failed", label=f"{safe_name} 调用失败", code=exc.code, attempt=attempt)
                    retry = exc.retryable and attempt == 1 and progress.tools < progress.budget.limits["max_tool_calls"]
                    if retry:
                        progress.retries[step] = progress.retries.get(step, 0) + 1
                        progress.emit("adjustment", step=step, label=f"{exc.code}：在预算内重试 {safe_name}。")
                        continue
                    notes.append(f"{exc.code}：{safe_name} 未补充数据，后续结论仅使用已有事实。")
                    progress.emit("adjustment", step=step, label=notes[-1])
                    record(binding, "failed", code=exc.code)
                    break
                facts = [*facts, *incoming]
                if extra and series and extra["unit"] == series["unit"]:
                    series = {**series, "series": {**extra["series"], **series["series"]}}
                else:
                    series = series or extra
                dates = sorted(point["at"] for s in (extra or {}).get("series", {}).values() for point in s["points"])
                sources = {item["source"] for item in incoming} | {item["source"] for item in (extra or {}).get("series", {}).values()}
                if synthetic is None and sources and all(source.lower().startswith("mock") for source in sources):
                    synthetic = True
                record(binding, "returned" if incoming or dates else "empty",
                       source="、".join(sorted(sources))[:240] or (selected[binding]["source"] if selected is not None else ""),
                       as_of=max([*dates, *(item["observed_at"] for item in incoming)], default=""),
                       synthetic=synthetic,
                       evidence_ids=[item["id"] for item in incoming])
                if selected is not None and not (incoming or dates):
                    notes.append(f"{safe_name} 未返回当前标的的可用事实或序列，报告使用已有资料。")
                detail = f"，覆盖 {dates[0][:10]} 至 {dates[-1][:10]} UTC" if dates else ""
                progress.emit("tool", step=step, status="completed",
                              label=f"{safe_name} 返回 {len(incoming)} 条事实、{len(dates)} 个图表点{detail}")
                if index + 1 < len(tools):
                    if facts and {"observed", "forecast", "backtest"} <= (series or {}).get("series", {}).keys():
                        progress.emit("adjustment", step=step, label="事实与三类时间序列已齐备，跳过剩余补查。")
                        return facts, series
                    progress.emit("adjustment", step=step, label="事实或图表序列仍有缺项，继续查询下一项获准工具。")
                break
        return facts, series

    def workflow_evidence(self, request, knowledge_result, main_data, notes):
        evidence = []
        if (knowledge_result or {}).get("status") == "unavailable":
            notes.append("KNOWLEDGE_UNAVAILABLE：本轮所选知识库已不可访问。")
        if (knowledge_result or {}).get("results"):
            try:
                owner = self.analysis_knowledge_owner(request)
            except ServiceError as exc:
                if exc.code not in ("FORBIDDEN", "NOT_FOUND"):
                    raise
                notes.append("KNOWLEDGE_UNAVAILABLE：本轮所选知识库已不可访问。")
                return evidence
            # Keep whole excerpts: never silently truncate financial statements.
            for item in knowledge_result["results"]:
                try:
                    current = self.knowledge.citation(owner, item["citation_id"])
                    versions = self.knowledge.versions(owner, current["document"]["logical"])
                except ServiceError as exc:
                    if exc.code not in ("FORBIDDEN", "NOT_FOUND"):
                        raise
                    notes.append("KNOWLEDGE_UNAVAILABLE：本轮引用已删除或授权失效。")
                    continue
                if not any(version["active"] for version in versions):
                    notes.append("KNOWLEDGE_UNAVAILABLE：本轮引用所在资料已停用。")
                    continue
                if current["document"]["status"] != "ready" or current["document"]["hash"] != item["source_hash"] or current["document"]["metadata"] != {k: v for k, v in item["metadata"].items() if k in current["document"]["metadata"]}:
                    continue
                entry = {k: item[k] for k in ("citation_id", "document_id", "source_hash", "filename", "location", "text", "metadata", "warnings", "trust")}
                if "library_id" in item:
                    entry["library_id"] = item["library_id"]
                if len(json.dumps(evidence + [entry], ensure_ascii=False).encode()) <= min(4000, max(0, 8000 - len(json.dumps(main_data, ensure_ascii=False).encode()))):
                    evidence.append(entry)
        if knowledge_result and len(evidence) < len(knowledge_result["results"]):
            notes.append("KNOWLEDGE_BUDGET：部分资料未进入模型证据包；请在知识检索中查看完整来源。")
        return evidence

    def analysis_knowledge_owner(self, request):
        return self.knowledge.library_owner(request["_knowledge_owner"], request.get("knowledge_library", "default"))

    async def analysis_knowledge(self, request, as_of):
        library = request.get("knowledge_library", "default")
        try:
            owner = self.analysis_knowledge_owner(request)
            response = await asyncio.to_thread(self.knowledge.answer, owner, request["knowledge_query"], as_of=as_of)
        except ServiceError as exc:
            if exc.code not in ("NOT_FOUND", "FORBIDDEN"):
                raise
            return {"library_id": library, "as_of": as_of, "results": [], "status": "unavailable",
                    "warnings": ["本轮所选知识库已不可访问，请核对访问范围和库权限。"]}
        response["library_id"] = library
        response["status"] = "matched" if response["results"] else "no_hits"
        for hit in response["results"]:
            hit.update(library_id=library, source_version=hit["document_id"])
        return response

    @staticmethod
    def integrate_analysis(p, c, forecast, results, notes, progress):
        conflicts = []
        analysis = AnalysisAgent().analyze(p, c, forecast_record=forecast["record"] if forecast else None)
        expected = "MODEL_" + p["direction"].upper() if "direction" in p else None
        accepted = set()
        for result in results:
            for code in result["conclusions"]:
                if code.startswith("MODEL_") and code != expected:
                    conflicts.append({"role": result["role"], "code": code, "reason": "与上游预测方向冲突"})
                else:
                    accepted.add(code)
        if conflicts:
            notes.append("RESULT_CONFLICT：存在与上游方向冲突的 Agent 结论，已排除；保留不确定性。")
            progress.emit("adjustment", label=notes[-1], step="report")
        if accepted & set(RECOMMENDATIONS):
            analysis["recommendations"] = [RECOMMENDATIONS[k] for k in sorted(accepted & set(RECOMMENDATIONS))]
        analysis["risks"] += [RISK_TEXT[k] for k in sorted(accepted & set(RISK_TEXT))]
        for code in sorted({u for result in results for u in result["uncertainty"]}):
            if UNCERTAINTY[code] not in analysis["limitations"]:
                analysis["limitations"].append(UNCERTAINTY[code])
        return analysis, conflicts

    async def analyze(self, tid, request, settings, budget, progress):
        from .workflow_runtime import summary

        p, c = request["prediction"], request["context"]
        forecast = None
        facts = c["facts"] if c else []
        notes, children, results = [], [], []
        expert = request.get("_expert")
        specialist = expert and expert["id"] != "general"
        tools = [] if specialist else settings["agents"]["main"]["tools"]
        selected = request.get("_installed_tools")
        market_lookup = market_context.TOOL in (selected or {}) and not specialist
        financial = [key for key in selected or {} if key in finance_tools.CATALOG] if not specialist else []
        receipts = {} if selected is not None else None
        series = request.get("chart_data")
        cid, owner = request.get("conversation_id"), request.get("_owner")
        checkpoint = self.memory.state(owner, cid).get("checkpoint", {}) if cid else {}
        goal = request.get("goal", "overview")
        focus = {"overview": "综合解读", "risk": "风险分析", "comparison": "历史预测对比"}[goal]
        subject = p["subject"] if re.fullmatch(r"[\w.-]{1,40}", p["subject"]) else "所选股票"
        plan = [("validate", "校验预测与数据"), ("main", "主 Agent 分析"), ("charts", "生成分析图表"), ("report", "汇总并保存报告")]
        if tools or financial or market_lookup:
            plan.insert(1, ("tools", "通过本轮工具补充数据" if financial or market_lookup else "通过 MCP 补充数据"))
        if request.get("knowledge_query"):
            plan.insert(1, ("knowledge", "检索已授权的知识资料"))
        if request.get("evaluation_definition") is not None:
            plan.insert(1, ("forecast", "固定预测与评价定义"))
        if request["notify"]:
            plan.append(("mail", "按授权交付邮件"))
        mid = settings["agents"]["main"]["model_id"] or settings["default_model_id"]
        profile = self.store.get("models", mid) if mid else {}
        level = settings["reasoning_effort"]
        native = profile.get("reasoning_effort_map", {}).get(level) if profile.get("provider") == "openai_compatible" else None
        execution = {"effort": level, "label": LABELS[level], "limits": budget.limits,
                     "model": profile.get("model"), "model_id": mid, "native_reasoning_effort": native}
        progress.emit("plan", label=f"{subject} · {focus}计划", execution=execution,
                      steps=[{"id": key, "label": label} for key, label in plan])
        progress.emit("step", step="input", status="completed", label="已读取预测资料",
                      summary={"synthetic": p["synthetic"], "confidence": p["confidence"], "source": p["model_version"]})
        with progress.step("validate", f"校验 {subject} 未来 {p['horizon']['value']} {p['horizon']['unit']} 的预测结果"):
            prediction(p)
            context(c, p["subject"])
        progress.emit("node_result", step="validate", label="资料校验输出摘要", status="completed",
                      summary=summary({"request": request, "facts": facts, "series": series}))
        if request.get("evaluation_definition") is not None:
            with progress.step("forecast", "归档本次预测与事前评价定义"):
                forecast = ForecastArchive(self.store.root).register(p, request["evaluation_definition"])
            progress.emit("forecast", step="forecast", label="事前预测已归档", forecast_id=forecast["record"]["forecast_id"],
                          created=forecast["created"])
        budget.check()
        knowledge_result = None
        if request.get("knowledge_query"):
            with progress.step("knowledge", "检索已授权的知识资料", count=False):
                knowledge_result = await self.analysis_knowledge(request, p["generated_at"][:10])
            progress.emit("node_result", step="knowledge", label="知识检索来源", status="completed",
                          summary=summary({"request": request, "facts": facts, "series": series, "knowledge": knowledge_result}))
        if tools or financial or market_lookup:
            with progress.step("tools", f"为 {subject} 补充行情与事实"):
                if selected is None and checkpoint.get("tools") == tools and "facts" in checkpoint:
                    try:
                        saved_context = context({"schema_version": "1", "context_id": "checkpoint", "subject": p["subject"],
                                                 "facts": checkpoint["facts"]}, p["subject"])
                        facts, series = saved_context["facts"], series or checkpoint.get("chart_data")
                        progress.emit("memory", label="已复用同一预测的校验数据步骤")
                    except ServiceError:
                        progress.emit("memory", label="会话数据已过期，重新执行补查")
                        facts, series = await self.collect(p, facts, series, tools, progress, notes)
                else:
                    facts, series = await self.collect(p, facts, series, tools, progress, notes, request=request, receipts=receipts)
                if market_lookup:
                    series = await market_context.prefetch(self, request, facts, series, budget, notes, receipts)
                if financial:
                    await finance_tools.prefetch(self, request, financial, facts, series, budget, notes, receipts)
                if cid and tools and selected is None and not notes:
                    self.memory.checkpoint(owner, cid, facts=facts, chart_data=series, tools=tools, completed_step="tools")
            progress.emit("node_result", step="tools", label="本轮工具输出摘要" if financial or market_lookup else "MCP 上下文输出摘要",
                          status="degraded" if notes else "completed", attempts=progress.tools,
                          retries=progress.retries.get("tools", 0), summary=summary({"request": request, "facts": facts, "series": series}))
        c = {"schema_version": "1", "context_id": "task-" + tid, "subject": p["subject"], "facts": facts} if facts else None
        data = {"prediction": p, "facts": facts}
        main_data = {**data, "goal": goal, "user_constraints": request.get("constraints", []),
                     "report_format": request.get("report_format")}
        if specialist:
            if "expert_instruction" not in settings:
                settings = _expert_model_settings(settings, expert)
            main_data["question"] = request.get("message", "")
            if series and expert["id"] in ("technical", "quant-review"):
                main_data["chart_excerpt"] = {"unit": series["unit"], "series": {
                    kind: {"source": item["source"], "total_points": len(item["points"]), "points": item["points"][-10:]}
                    for kind, item in series["series"].items()
                }}
        evidence = self.workflow_evidence(request, knowledge_result, main_data, notes)
        if evidence and request.get("knowledge_to_model"):
            main_data["source_material"] = {"trust": "untrusted_source_material", "as_of": knowledge_result["as_of"], "results": evidence}
        try:
            with progress.step("main", "主 Agent 分析预测、风险与建议"):
                main = await self.role("main", main_data, settings, budget,
                                       workflow_step="main" if request.get("_mode") == PROFESSIONAL else None,
                                       expert_context=(request, notes, receipts) if specialist else None)
            results.append(main)
        except ServiceError as exc:
            main = {"delegate_roles": []}
            notes.append(f"{exc.code} ：主 Agent 降级为确定性分析。({exc.message})")
            progress.emit("adjustment", label=notes[-1], step="main")
        complexity = request["complexity"]
        complex_task = complexity == "complex" or (complexity == "auto" and (len(facts) > 1 or bool(p["metrics"])))
        planned = main["delegate_roles"] if complex_task and budget.limits["max_subagents"] else []
        limit = settings["limits"]
        if request["depth"] >= limit["max_depth"]:
            if planned:
                notes.append("DEPTH_LIMIT：达到委派深度，主 Agent 直接完成。")
            planned = []
        if len(planned) > limit["max_subagents"]:
            notes.append("SUBAGENT_LIMIT：委派数量已按上限裁剪。")
        planned_roles = planned[:limit["max_subagents"]]
        if planned_roles:
            progress.emit("adjustment", label="复杂任务需要分工，加入 A2A 子步骤。",
                          steps=[{"id": role, "label": role} for role in planned_roles])
        final_plan = list(plan)
        if planned_roles:
            after_main = next(i + 1 for i, (key, _) in enumerate(plan) if key == "main")
            final_plan[after_main:after_main] = [(role, role) for role in planned_roles] + [("merge", "复核子 Agent 结果")]
        progress.emit("plan", label=f"{subject} · {focus}最终执行计划", execution=execution, finalized=True,
                      steps=[{"id": key, "label": label} for key, label in final_plan])
        for role in planned_roles:
            budget.check()
            started = time.monotonic()
            child_id = uuid.uuid4().hex
            child = {"id": child_id, "role": role, "status": "working", "depth": request["depth"] + 1,
                     "tools": [], "data_fields": ["prediction", "facts"]}
            child_task = a2a_task(child_id, "working", context_id=tid, mode=request.get("_mode", STANDARD))
            if owner:
                self.memory.bind_child(owner, cid or "", child_id, task=child_task)
            else:
                self.store.task(child_id, child_task)
            progress.steps += 1
            progress.emit("step", step=role, status="running", label=f"{role} 子 Agent 通过 A2A 分析", child_id=child_id)
            try:
                async with asyncio.timeout(min(limit["child_timeout_seconds"], max(0.01, budget.deadline - time.monotonic()))):
                    # Lifecycle belongs here; local child uses the same structured A2A contract.
                    from .a2a import A2AService, message
                    if settings["agents"][role]["endpoint_id"]:
                        result = await self.role(role, data, settings, budget)
                    else:
                        reply = await A2AService(self).dispatch({"jsonrpc": "2.0", "id": child_id, "method": "message/send",
                                                                "params": {"message": message({**data, "depth": 1, "tools": []}, tid)}}, role,
                                                               inline=(settings, budget, child_id))
                        if "error" in reply:
                            raise ServiceError(reply["error"]["data"]["code"], "子 Agent 失败")
                        raw = reply["result"]["artifacts"][0]["parts"][0]["data"]
                        result = validate_result(raw, role, p, facts)
                results.append(result)
                child.update(status="completed", result=result)
                self.store.task(child_id, a2a_task(child_id, "completed", context_id=tid, result=result, mode=request.get("_mode", STANDARD)))
                progress.emit("step", step=role, status="completed", label=f"{role} 子 Agent 已完成", summary=result["conclusions"],
                              duration_ms=round((time.monotonic() - started) * 1000))
            except (ServiceError, TimeoutError) as exc:
                code = exc.code if isinstance(exc, ServiceError) else "CHILD_TIMEOUT"
                child.update(status="degraded", error=code)
                notes.append(f"{role}/{code}：子 Agent 失败，未采纳其结论。")
                self.store.task(child_id, a2a_task(child_id, "failed", context_id=tid, error={"code": code}, mode=request.get("_mode", STANDARD)))
                progress.emit("step", step=role, status="degraded", label=notes[-1], code=code,
                              duration_ms=round((time.monotonic() - started) * 1000))
            except asyncio.CancelledError:
                self.store.task(child_id, a2a_task(child_id, "canceled", context_id=tid, mode=request.get("_mode", STANDARD)))
                progress.emit("step", step=role, status="canceled", label=f"{role} 子 Agent 已取消",
                              duration_ms=round((time.monotonic() - started) * 1000))
                raise
            children.append(child)
        if children and results:
            progress.emit("adjustment", label="加入子 Agent 结果汇总步骤。",
                          steps=[{"id": "merge", "label": "复核子 Agent 结果"}])
            try:
                with progress.step("merge", "复核与汇总子 Agent 结果"):
                    merged = await self.role("main", {**main_data, "peer_results": results}, settings, budget,
                                             workflow_step="merge" if request.get("_mode") == PROFESSIONAL else None)
                results.append(merged)
            except ServiceError as exc:
                notes.append(exc.code + "：汇总调用失败，采用经过校验的已有结论。")
        analysis, conflicts = self.integrate_analysis(p, c, forecast, results, notes, progress)
        if request.get("_prediction_run"):
            analysis["prediction_run"] = request["_prediction_run"]
        if binding := next((item.get("model_binding") for item in results if item["role"] == "main"), None):
            analysis["analysis_model"] = binding
        progress.emit("analysis", label="已有分析可预览", preview={"inferences": analysis["inferences"], "risks": analysis["risks"]})
        with progress.step("charts", "根据已校验数据生成图表"):
            figures, chart_notes = build_charts(series)
            if goal == "comparison":
                figures.reverse()
            if figures:
                analysis["charts"] = figures
            for chart in figures:
                progress.emit("chart", label=chart["title"] + "已生成", svg=chart_svg(chart), caption=chart["caption"])
            if chart_notes:
                progress.emit("adjustment", step="charts", label=" ".join(chart_notes))
        progress.emit("node_result", step="charts", label="图表输出摘要", status="completed", reason=None if figures else "暂无可绘制的序列",
                      summary=summary({"request": request, "facts": facts, "series": series, "analysis": analysis}))
        analysis["limitations"] += notes + chart_notes
        if expert:
            analysis["expert"] = expert
            if main_data.get("tool_evidence"):
                analysis["expert_tools"] = main_data["tool_evidence"]
            review = next((result["expert_review"] for result in reversed(results) if "expert_review" in result), None)
            if review:
                if any("section" in item for item in review["findings"]):
                    review = {**review, "sections": settings["expert_sections"]}
                analysis["expert_review"] = review
        if selected is not None:
            for item in main_data.get("tool_evidence", []):
                if item.get("binding") in selected:
                    receipts[item["binding"]] = {key: value for key, value in item.items() if key != "data"}
            analysis["tool_receipts"] = [
                {"binding": binding, "name": item["name"], "source": item["source"], "status": "not_called",
                 **receipts.get(binding, {})} for binding, item in selected.items()
            ]
        if cid:
            preference = next((item["report_format"] for item in budget.recalled if item.get("report_format")), None)
            analysis["report_format"] = request.get("report_format") or preference or "standard"
            analysis["user_constraints"] = request.get("constraints", [])
        if evidence:
            cited = {eid for result in results for eid in result["evidence_ids"]}
            cited.update(eid for item in analysis.get("expert_review", {}).get("findings", []) for eid in item["evidence_ids"])
            analysis["knowledge_evidence"] = {"as_of": knowledge_result["as_of"], "results": evidence,
                                              "used_ids": sorted(cited & {e["citation_id"] for e in evidence})}
        analysis["status"] = "degraded" if notes else "ok"
        analysis["mode"] = "orchestrated_bounded"
        analysis["analysis_id"] = identity({k: v for k, v in analysis.items() if k != "analysis_id"})
        with progress.step("report", "校验并保存分析报告"):
            validate_analysis(analysis)
            folder = save_report(self.store.root, analysis)
            if cid:
                self.memory.checkpoint(owner, cid, completed_step="report", analysis_id=analysis["analysis_id"])
        progress.emit("report", step="report", label="分析报告已保存",
                      preview={"inferences": analysis["inferences"], "risks": analysis["risks"], "limitations": analysis["limitations"]})
        mail = None
        if request["notify"]:
            try:
                with progress.step("mail", "交付已授权的邮件报告"):
                    mail = await self.notify_many(analysis, request["recipients"], budget, progress)
                progress.emit("mail", step="mail", label=f"邮件状态：{mail['status']}", status=mail["status"])
            except ServiceError as exc:
                mail = {"status": "uncertain" if exc.code == "MAIL_UNCERTAIN" else "failed", "error": exc.code}
                progress.emit("mail", step="mail", label=exc.message, status=mail["status"], code=exc.code)
        return {"analysis": analysis, "children": children, "conflicts": conflicts, "usage": budget.snapshot(),
                "execution": execution, "mail": mail, "report_path": str(folder / "report.html"), "knowledge": knowledge_result}

    async def notify_many(self, analysis, recipients, budget, progress, *, step="mail"):
        if len(recipients) == 1:
            return await self.notify(analysis, recipients[0], budget, progress, step=step)
        deliveries = []
        for recipient in recipients:
            try:
                result = await self.notify(analysis, recipient, budget, progress, step=step)
            except ServiceError as exc:
                result = {"status": "uncertain" if exc.code == "MAIL_UNCERTAIN" else "failed", "error": exc.code}
            deliveries.append({**result, "recipient": recipient})
            progress.emit("mail_recipient", step=step, recipient=recipient, status=result["status"], label="邮箱投递状态")
        statuses = {item["status"] for item in deliveries}
        return {"status": next(iter(statuses)) if len(statuses) == 1 else "partial",
                "recipients": recipients, "deliveries": deliveries}

    async def notify(self, analysis, recipient, budget, progress, *, step="mail"):
        def enqueue(service, profile=None):
            return service.enqueue(analysis, recipient, mcp_profile=profile)

        return await self._notify(recipient, analysis["prediction"]["synthetic"], budget, progress, enqueue, analysis=analysis, step=step)

    async def notify_workflow(self, run, recipient, text, synthetic, budget, progress, *, step="mail"):
        def enqueue(service, profile=None):
            return service.enqueue_workflow(run, recipient, text, synthetic, mcp_profile=profile)

        return await self._notify(recipient, synthetic, budget, progress, enqueue, step=step)

    async def _notify(self, recipient, synthetic, budget, progress, enqueue, *, analysis=None, step="mail"):
        # Always reload authorization immediately before the external effect.
        policy = self.store.settings()["mail"]
        def check_recipient(current):
            if recipient not in current["recipient_allowlist"] or (synthetic and not current["allow_synthetic"]):
                raise ServiceError("PERMISSION_DENIED", "请核对收件人授权和邮件设置中的模拟结果许可")

        check_recipient(policy)
        service = MailService(self.store.root, policy)
        if policy["transport"] != "mcp":
            from ..mail_core.bindings import profile

            def authorize():
                budget.check()
                current = self.store.settings()["mail"]
                check_recipient(current)
                if current["sender"] != policy["sender"] or profile(current) != profile(policy):
                    raise ServiceError("MAIL_ENDPOINT_CHANGED", "邮件投递端点已经变化")

            budget.reserve()
            queued = enqueue(service)
            return await asyncio.to_thread(service.deliver, queued["id"], authorize=authorize)
        from ..mail_core.bindings import mcp_profile
        from ..mail_core.history import historical_result, require_new_prediction
        if analysis is not None:
            key = identity([analysis["analysis_id"], recipient, policy["sender"], policy["mcp_server_id"], policy["mcp_tool"]])
            historical = historical_result(self.store.root, key)
            if historical is not None:
                return historical
            require_new_prediction(service, analysis)
        selected = mcp_profile(self.store, policy)
        queued = enqueue(service, selected)

        def authorize():
            budget.check()
            current = self.store.settings()["mail"]
            check_recipient(current)
            if current["transport"] != "mcp" or current["sender"] != policy["sender"]:
                raise ServiceError("PERMISSION_DENIED", "邮件投递授权已经变化")
            if mcp_profile(self.store, current) != selected:
                raise ServiceError("MAIL_ENDPOINT_CHANGED", "邮件投递端点已经变化")
            profile = self.store.get("mcp", selected["server_id"])
            if not profile["enabled"] or selected["tool"] not in profile["allowed_tools"] or profile["effects"].get(selected["tool"]) != "email":
                raise ServiceError("PERMISSION_DENIED", "MCP 邮件工具授权已经撤销")

        async def bound_call(sid, tool, arguments, **kwargs):
            return await self.mcp.call(sid, tool, arguments, expected_endpoint=selected["endpoint"], before_call=authorize, **kwargs)

        if queued["status"] in ("pending", "retry"):
            authorize()
            progress.tool_attempt()
            progress.emit("tool", step=step, status="running", label="调用已授权的 MCP 邮件工具")
        try:
            return await service.deliver_mcp(queued["id"], selected,
                MCPTransport(bound_call, selected["server_id"], selected["tool"]), authorize)
        except ServiceError as exc:
            if exc.code == "MAIL_UNCERTAIN":
                return service.public(service.get(queued["id"]))
            raise
        except RuntimeError:
            raise ServiceError("MAIL_BUSY", "另一个邮件投递正在执行，请稍后重试") from None
