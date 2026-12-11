"""Focused, editable stock research templates for the professional workflow directory."""

from ..agent_service.analysis import identity
from .workflow_stock import TOOL


def _node(key, kind, label, column, *, y=160, **config):
    return {"id": key, "position": {"x": 36 + 285 * column, "y": y},
            "data": {"type": kind, "label": label, "config": config}}


def _edge(source, target, output="value", **ports):
    return {"source": source, "target": target, "output": output, **ports}


def _definition(key, name, description, nodes, edges):
    graph = {"version": 2, "nodes": nodes, "edges": edges}
    version = identity(graph)
    return {"id": key, "mode": "custom", "builtin": True, "name": name, "description": description,
            "revision": version, "graph_version": version, "graph": graph,
            "start": nodes[0]["id"], "fields": nodes[0]["data"]["config"]["fields"], "inputs": {}}


def market_snapshot():
    return _definition("stock-market-snapshot", "个股行情速览",
                       "输入沪深证券代码，查看近期日线收盘价、数据来源和截止日，可选收盘走势图。", [
        _node("request", "input", "证券与图表", 0, fields=[
            {"name": "symbol", "type": "text", "label": "沪深证券代码", "required": True,
             "description": "例如 600519.SH 或 000001.SZ。"},
            {"name": "chart", "type": "boolean", "label": "显示收盘走势图", "required": False, "default": True},
        ]),
        _node("arguments", "code", "整理行情查询参数", 1, bindings=[
            {"name": "symbol", "source": "request.symbol"}, {"name": "chart", "source": "request.chart"},
        ], program='def main(symbol, chart):\n    return {"query": {"symbol": symbol, "chart": chart}}',
              fields=[{"name": "query", "type": "object", "required": True}]),
        _node("market", "tool", "读取沪深日线", 2, binding=TOOL),
        _node("summary", "template", "整理收盘数据", 3, mode="jinja2",
              bindings=[{"name": "quote", "source": "market.value"}],
              template=("{% if quote.status == 'ok' %}{{ quote.symbol }} · {{ quote.source }} · 截至 {{ quote.as_of }}\n"
                        "历史收盘价\n{% for bar in quote.closes %}{{ bar[0] }} · {{ bar[1] }} 元\n{% endfor %}"
                        "{% else %}行情暂不可用。{{ quote.reason }}{% endif %}")),
        _node("reply", "answer", "交付行情速览", 4, template="{{summary.output}}"),
    ], [_edge("request", "arguments"), _edge("arguments", "market", "query", input="source"),
        _edge("market", "summary"), _edge("summary", "reply")])


DEFINITIONS = {
    "stock-market-snapshot": market_snapshot,
}
