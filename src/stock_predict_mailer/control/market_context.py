"""Opt-in, as-of closing prices for an ordinary analysis round."""
from __future__ import annotations

import asyncio
import re
from time import monotonic

from ..agent_service.charts import chart_data
from ..agent_service.contracts import ServiceError, context, instant
from . import workflow_stock
from .finance_tools import price_points
from .market_feed import TIMEOUT_SECONDS, _settings

TOOL = "stock:market_context"
LABEL = "沪深收盘行情"
ENTRY = {
    "id": TOOL, "kind": "builtin", "name": LABEL, "source": "工作区行情源",
    "description": "观测价格不足时，查询本轮沪深标的已经收盘的日线。",
    "tags": ["金融股票", "行情分析", "内置工具"],
    "parameters": [{"name": "subject", "type": "string", "required": True}],
    "result": "截至预测生成时点的最多 20 个未复权收盘价、来源与截至日期",
    "requirements": "通用分析 · 填写沪深代码并授权本轮查询",
    "general_only": True,
}
SYMBOL = re.compile(workflow_stock.DEFINITION["parameters"]["properties"]["symbol"]["pattern"])
CURRENCIES = {"CNY", "RMB", "人民币", "元"}


def _symbol(value):
    if not isinstance(value, str) or not SYMBOL.fullmatch(value):
        return None
    return re.sub(r"^([0-9]{6})\.(sh|sz)$", r"\2\1", value.lower())


def authorized_symbol(request):
    read = _symbol(request["prediction"]["subject"])
    if request.get("_expert", {}).get("id", "general") != "general" or not read or read != _symbol(request.get("market_subject")):
        raise ServiceError("TOOL_UNAVAILABLE", "沪深收盘行情需要通用分析、有效的沪深代码和与本轮标的匹配的查询授权")
    return read


def enabled(store):
    return _settings(store.root)[2]


def _observed(request, raw, series, cutoff):
    points = workflow_stock.close_points(raw["closes"])
    points = [point for point in points if instant(point["at"]) <= cutoff][-20:]
    if len(points) < 2:
        return None
    source = raw["source"]
    unit = series["unit"] if series else "CNY"
    observed = {"observed": {"source": source, "points": points}}
    merged = chart_data({"unit": unit, "series": {**(series or {}).get("series", {}), **observed}}, request["prediction"])
    return merged, merged["series"]["observed"]["points"]


async def prefetch(engine, request, facts, series, budget, notes, receipts):
    from .analysis_tools import record_dispatch, require_current

    def finish(status, **fields):
        item = {"binding": TOOL, "status": status, **fields}
        receipts[TOOL] = item
        budget.progress.emit("tool_receipt", step="tools", label=LABEL, **item)
        return series

    cutoff = instant(request["prediction"]["generated_at"])
    existing = price_points(series, cutoff)
    if len(existing) >= 2:
        return finish("not_called", code="MARKET_OBSERVED_AVAILABLE",
                      source=series["series"]["observed"]["source"], as_of=existing[-1]["at"])
    try:
        symbol = authorized_symbol(request)
        if series and series["unit"].upper() not in CURRENCIES:
            raise ServiceError("MARKET_UNIT_MISMATCH", "本轮价格序列的单位与人民币行情不兼容")
        with budget.progress.tool("tools", LABEL, tool=TOOL, transport="market"):
            with engine.store.lock:
                require_current(engine.store, request, TOOL)
                if not enabled(engine.store):
                    raise ServiceError("MARKET_DISABLED", "工作区已停用行情")
                budget.check()
                record_dispatch(budget.progress, request, TOOL, "tools")
            timeout = min(TIMEOUT_SECONDS, max(0, budget.deadline - monotonic()))
            try:
                raw = await asyncio.to_thread(workflow_stock.daily_bars, engine.store.root, symbol, timeout, as_of=cutoff)
            except ValueError:
                raise ServiceError("MARKET_CONFIG", "工作区行情源配置无效") from None
            budget.check()
            observed = _observed(request, raw, series, cutoff) if raw["status"] == "ok" else None
            if observed:
                merged, points = observed
                last = points[-1]
                stamp = cutoff.isoformat()
                source = merged["series"]["observed"]["source"]
                result = context({"schema_version": "1", "context_id": TOOL, "subject": request["prediction"]["subject"],
                                  "facts": [{"id": TOOL + ":close", "name": "预测时点前最后一个交易日收盘价",
                                             "value": last["value"], "unit": merged["unit"],
                                             "source": f"{source[:150]} · {last['at'][:10]}", "observed_at": stamp,
                                             "available_at": stamp}]}, request["prediction"]["subject"])
                incoming, = result["facts"]
                if incoming["id"] in {fact["id"] for fact in facts}:
                    raise ServiceError("INVALID_TOOL_DATA", "收盘行情事实标识与本轮既有事实重复")
                facts.append(incoming)
                synthetic = bool(raw.get("synthetic", False))
                request["_market_context_synthetic"] = synthetic
                finish("returned", source=source, as_of=last["at"], synthetic=synthetic, evidence_ids=[incoming["id"]])
                return merged
    except ServiceError as exc:
        if exc.code in ("CANCELLED", "TASK_TIMEOUT"):
            raise
        notes.append(f"{exc.code}：{exc.message}，本轮使用已有资料。")
        return finish("failed", code=exc.code)
    notes.append("MARKET_NO_DATA：预测时点前可用的收盘行情不足，本轮使用已有资料。")
    return finish("empty", code="MARKET_NO_DATA")
