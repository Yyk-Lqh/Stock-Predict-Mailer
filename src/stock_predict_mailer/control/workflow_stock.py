"""Built-in stock question workflow and its bounded read-only market tool."""
import asyncio
import math
import re
from datetime import date, datetime, timedelta
from time import monotonic

from ..agent_service.analysis import identity
from ..agent_service.charts import chart_svg
from ..agent_service.contracts import ServiceError, instant
from ..plugins import registry
from ..plugins.errors import PluginError
from .market_feed import SHANGHAI, TIMEOUT_SECONDS, MarketError, _settings, _sources
from .mcp_layer import validate_data

FLOW_ID = "stock-qa"
TOOL = "stock:daily_bars"
TOOL_NAME = "行情插件 · 沪深日线"
DEFINITION = {
    "description": "Fetch up to 20 recent daily closes for one mainland China symbol. Supply a confirmed ticker such as 600519.SH. Set chart=true to show the observed closing prices as a chart when useful.",
    "parameters": {"type": "object", "properties": {
        "symbol": {"type": "string", "pattern": r"^(?:[sS][hHzZ][0-9]{6}|[0-9]{6}\.[sS][hHzZ])$"},
        "chart": {"type": "boolean"},
    }, "required": ["symbol"], "additionalProperties": False},
}


def definition():
    instruction = (
        "你是沪深股票问答助手，用中文简明回答。涉及具体标的的价格、涨跌或下一交易日走势时，先调用日线工具，"
        "确认证券代码和交易所，标的不明确时请用户补充。用户要求图或趋势需要可视化时，在工具参数中设置 chart=true。"
        "把历史走势与下一交易日的条件分析分开，注明数据来源和最后交易日。日线属于历史收盘数据。"
        "依据实际数据给出观察和可能情景，避免承诺涨跌、编造价格、日期、消息或预测概率。"
        "行情不可用时说明原因和分析限制。除非有可靠交易日信息，不把自然日当成交易日。"
    )
    nodes = [
        {"id": "question", "position": {"x": 36, "y": 160}, "data": {
            "type": "input", "label": "股票问题", "config": {"fields": []},
        }},
        {"id": "agent", "position": {"x": 315, "y": 160}, "data": {
            "type": "analysis", "label": "股票问答 Agent", "config": {
                "strategy": "react", "max_iterations": 4, "tools": [TOOL], "format": "text",
                "template": "{{question.message}}", "instruction": instruction,
            },
        }},
        {"id": "reply", "position": {"x": 594, "y": 160}, "data": {
            "type": "answer", "label": "股票问答", "config": {"template": "{{agent.text}}"},
        }},
    ]
    graph = {"version": 2, "nodes": nodes, "edges": [
        {"source": "question", "target": "agent"}, {"source": "agent", "target": "reply"},
    ]}
    version = identity(graph)
    return {"id": FLOW_ID, "mode": "custom", "builtin": True, "name": "股票问答 Agent", "revision": version, "graph_version": version,
            "description": "查询沪深股票日线，回答走势问题，并按需生成收盘走势图。", "graph": graph,
            "start": "question", "fields": [], "inputs": {}}


def close_points(closes):
    return [{"at": instant(day + "T15:00:00+08:00").isoformat(), "value": value} for day, value in closes]


def daily_bars(root, symbol, timeout, *, as_of=None):
    _, _, enabled, raw = _settings(root)
    if not enabled:
        return {"status": "unavailable", "reason": "工作区已停用行情"}
    deadline = monotonic() + timeout
    now = datetime.now(SHANGHAI)
    if as_of is not None:
        now = min(now, as_of.astimezone(SHANGHAI))
    capability = "bars" if as_of is not None else "candles"
    last_closed = now.date() if now.hour >= 15 else now.date() - timedelta(days=1)
    for plugin_id in _sources(raw) or registry.DEFAULT_MARKET_SOURCES:
        remaining = deadline - monotonic()
        if remaining <= 0:
            break
        try:
            adapter = registry.resolve(plugin_id, "market_source")
            if capability not in adapter.manifest.capabilities:
                continue
            # A later corporate action can change today's forward-adjusted history.
            rows = (adapter.bars(symbol, last_closed - timedelta(days=59), last_closed, remaining)
                    if capability == "bars" else adapter.candles(symbol, remaining))
            closes = {}
            for row in rows:
                day, close = date.fromisoformat(row["at"]), row["close"]
                if day <= last_closed and type(close) in (float, int) and math.isfinite(close) and 0 < close <= 1e9:
                    closes[day.isoformat()] = close
        except (PluginError, MarketError, OSError, ValueError, TypeError, KeyError):
            continue
        if len(closes) >= 2:
            points = sorted(closes.items())[-20:]
            return {"status": "ok", "source": adapter.manifest.label, "as_of": points[-1][0],
                    "symbol": symbol[2:] + "." + symbol[:2].upper(), "closes": points}
    return {"status": "unavailable", "reason": "所配置的行情源未返回足够的日线"}


async def execute(root, arguments, budget, key, *, on_dispatch=None, as_of=None):
    with budget.progress.tool(key, TOOL_NAME, tool=TOOL, transport="market"):
        try:
            validate_data(DEFINITION["parameters"], arguments)
        except ServiceError as exc:
            if exc.code != "INVALID_TOOL_DATA":
                raise
            return {"status": "invalid_symbol", "reason": "请提供有效的沪深股票代码，例如 600519.SH"}
        ticker = arguments["symbol"].lower()
        symbol = re.sub(r"^([0-9]{6})\.(sh|sz)$", r"\2\1", ticker)
        timeout = min(TIMEOUT_SECONDS, max(0, budget.deadline - monotonic()))
        if on_dispatch is not None:
            on_dispatch()
        try:
            clock = {"as_of": as_of} if as_of is not None else {}
            result = await asyncio.to_thread(daily_bars, root, symbol, timeout, **clock)
        except ValueError:
            result = {"status": "unavailable", "reason": "工作区行情源配置无效"}
        budget.check()
        observation = {field: result[field] for field in ("status", "source", "as_of", "reason") if field in result}
        observation["symbol"] = result.get("symbol") or f"{symbol[2:]}.{symbol[:2].upper()}"
        label = " · ".join(observation[field] for field in ("symbol", "source", "as_of") if observation.get(field))
        budget.progress.emit("market_observation", step=key, label=label, **observation)
        if result["status"] == "ok" and arguments.get("chart"):
            title = f"{result['symbol']} · 日线收盘价"
            caption = f"历史收盘数据 · {result['source']} · 截至 {result['as_of']}"
            points = close_points(result["closes"])
            chart = {"title": title, "caption": caption, "unit": "CNY",
                     "series": {"observed": {"source": result["source"], "points": points}}}
            budget.progress.emit("chart", step=key, label=title, caption=caption, svg=chart_svg(chart))
    return result
