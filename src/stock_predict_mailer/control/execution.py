"""Execution envelopes and persisted, user-facing operation events."""
from __future__ import annotations

import asyncio
import time
from contextlib import contextmanager
from typing import Literal

from ..agent_service.contracts import ServiceError, utcnow

Effort = Literal["light", "medium", "high", "extreme", "ultra"]
DEFAULT_EFFORT = "extreme"
PRESETS = {
    "light": (7, 1, 3, 20, 0),
    "medium": (8, 2, 5, 45, 0),
    "high": (10, 3, 8, 75, 0),
    "extreme": (14, 5, 12, 120, 3),
    "ultra": (18, 8, 24, 240, 3),
}
LABELS = dict(zip(PRESETS, ("轻度", "中", "高", "极高", "Ultra"), strict=True))


def envelope(level, limits):
    steps, tools, calls, seconds, children = PRESETS[level]
    return {**limits, "max_steps": steps, "max_tool_calls": tools,
            "max_calls": min(calls, limits["max_calls"]), "timeout_seconds": min(seconds, limits["timeout_seconds"]),
            "max_subagents": min(children, limits["max_subagents"])}


class Progress:
    def __init__(self, store, tid, budget):
        self.store, self.tid, self.budget = store, tid, budget
        self.steps = 0
        self.tools = 0
        self.retries = {}

    def tool_attempt(self):
        if self.tools >= self.budget.limits["max_tool_calls"]:
            raise ServiceError("TOOL_LIMIT", "工具调用额度已用完")
        self.budget.reserve()
        self.tools += 1

    @contextmanager
    def tool(self, step, label, **details):
        self.tool_attempt()
        started = time.monotonic()
        self.emit("tool", step=step, label=label, status="running", **details)
        try:
            yield
        except BaseException as exc:
            code = exc.code if isinstance(exc, ServiceError) else type(exc).__name__
            status = "canceled" if isinstance(exc, asyncio.CancelledError) or code == "CANCELLED" else "failed"
            self.emit("tool", step=step, label=label, status=status, code=code,
                      duration_ms=round((time.monotonic() - started) * 1000), **details)
            raise
        else:
            self.emit("tool", step=step, label=label, status="completed",
                      duration_ms=round((time.monotonic() - started) * 1000), **details)

    def emit(self, kind, **data):
        self.store.append_event(self.tid, {"kind": kind, "timestamp": utcnow().isoformat(), **data})

    def reserve_step(self, count=True):
        self.budget.check()
        if count and self.steps >= self.budget.limits["max_steps"]:
            raise ServiceError("STEP_LIMIT", "执行步骤额度已用完")
        self.steps += int(count)

    def start_step(self, key, label, *, count=True, **details):
        self.reserve_step(count)
        self.emit("step", step=key, status="running", label=label, **details)

    @contextmanager
    def step(self, key, label, *, count=True, **details):
        started = time.monotonic()
        self.start_step(key, label, count=count, **details)
        try:
            yield
        except BaseException as exc:
            code = exc.code if isinstance(exc, ServiceError) else type(exc).__name__
            canceled = isinstance(exc, asyncio.CancelledError) or code == "CANCELLED"
            self.emit("step", step=key, status="canceled" if canceled else "failed", label=label, code=code,
                      duration_ms=round((time.monotonic() - started) * 1000))
            raise
        else:
            self.emit("step", step=key, status="completed", label=label, duration_ms=round((time.monotonic() - started) * 1000))
