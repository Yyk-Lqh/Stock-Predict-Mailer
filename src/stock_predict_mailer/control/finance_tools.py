"""Installable, bounded tools for financial context from workspace data."""
from __future__ import annotations

import asyncio
from itertools import pairwise
from math import isfinite, log
from statistics import fmean, stdev

from ..agent_service.contracts import ServiceError, context, instant
from .forecast_views import Reader
from .workflow_database import DEFAULTS, query

PERFORMANCE = "stock:price_performance"
AVERAGES = "stock:price_averages"
VOLATILITY = "stock:price_volatility"
ARCHIVE = "stock:forecast_history"
EVALUATIONS = "stock:forecast_evaluations"
ERRORS = "stock:forecast_errors"
PRICE_TOOLS = (PERFORMANCE, AVERAGES, VOLATILITY)

CATALOG = {
    PERFORMANCE: ("收益与回撤", "行情分析", "从本轮观测价格计算区间收益与最大回撤。",
                  "最多 20 个观测点的区间收益、最大回撤与样本数", "需要至少两个正数观测价格"),
    AVERAGES: ("均线与价格区间", "技术指标", "根据本轮观测价格计算均线与区间高低。",
               "最多 20 个观测点的区间高低与 5、10、20 点移动平均", "均线需要完整窗口，窗口按观测点计算"),
    VOLATILITY: ("历史波动与下行频率", "行情分析", "从本轮观测价格计算区间波动和下跌频率。",
                 "相邻观测间隔的样本数、下跌占比和对数收益样本标准差",
                 "下跌占比至少需要 2 个价格，波动率至少需要 3 个价格，按观测间隔计算"),
    ARCHIVE: ("同标的预测归档", "预测复盘", "查看本轮预测时点之前已经完成的同标的归档。",
              "去重归档数量、最近预测日期和方向", "仅读取当前身份、普通模式及相同合成标记的归档"),
    EVALUATIONS: ("历史预测评价", "预测复盘", "汇总本轮预测时点之前已可见的历史方向评价。",
                  "已评价数量、方向可比较样本数与相符比例", "仅使用已保存且可见的评价，比例代表该批历史样本"),
    ERRORS: ("历史数值预测误差", "预测复盘", "汇总同模型、同周期、同一指标和单位的历史数值评价。",
             "评价指标、样本数、平均绝对误差和平均偏差（实际减预测）",
             "需要同标的、同模型、同周期的数值评价。优先使用本轮评价定义，否则使用最近可比评价的口径"),
}


def entries():
    return {binding: {"id": binding, "kind": "builtin", "name": name, "source": "本地行情与预测资料",
                      "description": description, "tags": ["金融股票", category, "内置工具"],
                      "parameters": [{"name": "subject", "type": "string", "required": True}],
                      "result": result, "requirements": requirements}
            for binding, (name, category, description, result, requirements) in CATALOG.items()}


def price_points(series, cutoff):
    observed = (series or {}).get("series", {}).get("observed", {})
    return [point for point in observed.get("points", []) if instant(point["at"]) <= cutoff and point["value"] > 0][-20:]


def _volatility(prices):
    pairs = list(pairwise(prices))
    values = [("sample", "相邻价格观测间隔数", len(pairs), "个"),
              ("decline_share", "价格下跌的观测间隔占比", sum(after < before for before, after in pairs) / len(pairs) * 100, "%")]
    if len(pairs) >= 2:
        changes = [log(after) - log(before) for before, after in pairs]
        values.append(("volatility", "相邻观测间隔对数收益的样本标准差", stdev(changes) * 100, "%"))
    return values


def price_observations(binding, series, cutoff):
    observed = (series or {}).get("series", {}).get("observed", {})
    points = price_points(series, cutoff)
    if len(points) < 2:
        return [], "", observed.get("source", "")
    prices = [point["value"] for point in points]
    unit = series["unit"]
    if binding == PERFORMANCE:
        peak, drawdown = prices[0], 0
        for price in prices:
            peak = max(peak, price)
            drawdown = max(drawdown, 1 - price / peak)
        values = [("return", f"{len(prices)} 个观测点的区间收益率", (prices[-1] / prices[0] - 1) * 100, "%"),
                  ("drawdown", "区间最大回撤", drawdown * 100, "%")]
    elif binding == AVERAGES:
        values = [("high", "观测价格区间最高值", max(prices), unit), ("low", "观测价格区间最低值", min(prices), unit)]
        values.extend((f"mean{size}", f"{size} 个观测点的移动平均", fmean(prices[-size:]), unit)
                      for size in (5, 10, 20) if len(prices) >= size)
    else:
        values = _volatility(prices)
    if not all(isfinite(value) for _, _, value, _ in values):
        raise ServiceError("INVALID_TOOL_DATA", "输入价格的数量级超出可计算范围")
    return [(key, name, round(value, 6), metric_unit) for key, name, value, metric_unit in values], points[-1]["at"], observed["source"]


def _numeric_errors(views, request, source):
    p = request["prediction"]
    definition = request.get("evaluation_definition")
    groups = {}
    for view in views:
        record, evaluations = view["record"], view["evaluations"]
        model = record["prediction"]
        if (model["horizon"] != p["horizon"] or model["model_version"] != p["model_version"]
                or not evaluations or "absolute_error" not in evaluations[-1]["metrics"]):
            continue
        metric, unit = record["definition"]["metric"], record["definition"]["unit"]
        if p.get("value_unit", unit) == unit:
            groups.setdefault((metric, unit), []).append(evaluations[-1])
    if not groups:
        return [], "", source
    if definition:
        metric, unit = definition["metric"], definition["unit"]
        group = groups.get((metric, unit), [])
        if not group:
            return [], "", source
    else:
        (metric, unit), group = max(groups.items(), key=lambda pair: max(instant(row["evaluated_at"]) for row in pair[1]))
    try:
        absolute = fmean(row["metrics"]["absolute_error"] for row in group)
        signed = fmean(row["metrics"]["signed_error"] for row in group)
    except OverflowError:
        raise ServiceError("INVALID_TOOL_DATA", "历史误差的数量级超出可计算范围") from None
    values = [("metric", "历史数值评价指标", metric, "指标"), ("sample", "可比数值评价样本数", len(group), "条"),
              ("mae", "历史平均绝对误差", round(absolute, 6), unit), ("bias", "历史平均偏差（实际减预测）", round(signed, 6), unit)]
    as_of = max((row["evaluated_at"] for row in group), key=instant)
    return values, as_of, source


def archive_observations(store, request, binding, cutoff):
    source = "工作区预测归档"
    rows = query(store, request, {**DEFAULTS, "query": "archived", "limit": 20}, archive_before=cutoff.isoformat())["rows"]
    keys = list(dict.fromkeys(row["forecast_id"] for row in rows if instant(row["completed_at"]) <= cutoff))[:10]
    if not keys:
        return [], "", source
    reader = Reader(store)
    views = [reader.view(key, as_of=cutoff.isoformat()) for key in keys]
    p = request["prediction"]
    if any(view["record"]["prediction"]["subject"].casefold() != p["subject"].casefold()
           or view["record"]["prediction"]["synthetic"] != p["synthetic"] for view in views):
        raise ServiceError("FINANCE_ARCHIVE_SCOPE", "关联归档的标的或合成标记与本轮不一致")
    if binding == ARCHIVE:
        latest = max((view["record"] for view in views), key=lambda record: instant(record["prediction"]["generated_at"]))
        values = [("count", "最近窗口中的去重预测归档数量", len(views), "条"),
                  ("latest", "最近归档的预测生成时点", latest["prediction"]["generated_at"], "时间")]
        if direction := latest["prediction"].get("direction"):
            values.append(("direction", "最新历史预测方向", {"up": "上升", "down": "下降", "flat": "持平"}[direction], "方向"))
        return values, latest["registered_at"], source
    if binding == ERRORS:
        return _numeric_errors(views, request, source)
    evaluated = [view["evaluations"][-1] for view in views if view["evaluations"]]
    if not evaluated:
        return [], "", source
    matches = [item["metrics"]["direction_correct"] for item in evaluated if item["metrics"]["direction_correct"] is not None]
    values = [("evaluated", "有已保存评价的历史预测数量", len(evaluated), "条"),
              ("sample", "方向可比较的历史样本数量", len(matches), "条")]
    if matches:
        values.append(("hit", "所读历史样本的方向相符比例", round(sum(matches) / len(matches) * 100, 6), "%"))
    return values, max((item["evaluated_at"] for item in evaluated), key=instant), source


def observations(store, request, binding, series):
    p = request["prediction"]
    cutoff = instant(p["generated_at"])
    if binding in PRICE_TOOLS:
        values, as_of, source = price_observations(binding, series, cutoff)
    else:
        values, as_of, source = archive_observations(store, request, binding, cutoff)
    stamp = cutoff.isoformat()
    facts = [{"id": f"{binding}:{key}", "name": name, "value": value, "unit": unit,
              "source": f"{source[:150]} · 数据截至 {as_of[:10]}", "observed_at": stamp, "available_at": stamp}
             for key, name, value, unit in values]
    checked = context({"schema_version": "1", "context_id": binding, "subject": p["subject"], "facts": facts}, p["subject"])
    synthetic = request.get("_market_context_synthetic", p["synthetic"]) if binding in PRICE_TOOLS else p["synthetic"]
    return {"status": "returned" if facts else "empty", "as_of": as_of, "source": source[:240] or "本轮观测价格",
            "synthetic": synthetic, "data": {"facts": checked["facts"]},
            **({} if facts else {"code": "FINANCE_NO_DATA"})}


async def read(engine, request, binding, series, budget, step):
    from .analysis_tools import record_dispatch, require_current

    with budget.progress.tool(step, CATALOG[binding][0], tool=binding, transport="local"):
        with engine.store.lock:
            require_current(engine.store, request, binding)
            record_dispatch(budget.progress, request, binding, step)
        result = await asyncio.to_thread(observations, engine.store, request, binding, series)
        budget.check()
        return result


async def prefetch(engine, request, tools, facts, series, budget, notes, receipts):
    known = {fact["id"] for fact in facts}
    for binding in tools:
        try:
            receipt = await read(engine, request, binding, series, budget, "tools")
            incoming = receipt.pop("data")["facts"]
            if known.intersection(f["id"] for f in incoming):
                raise ServiceError("INVALID_TOOL_DATA", "金融工具事实 ID 与本轮既有事实重复")
            known.update(f["id"] for f in incoming)
            facts.extend(incoming)
            receipt["evidence_ids"] = [fact["id"] for fact in incoming]
        except ServiceError as exc:
            if exc.code in ("CANCELLED", "TASK_TIMEOUT"):
                raise
            receipt = {"status": "failed", "code": exc.code}
        name = CATALOG[binding][0]
        if receipt["status"] != "returned":
            notes.append(f"{receipt['code']}：{name}未获得有效资料，使用本轮已有资料。")
        receipts[binding] = {"binding": binding, **receipt}
        budget.progress.emit("tool_receipt", step="tools", label=name, **receipts[binding])
