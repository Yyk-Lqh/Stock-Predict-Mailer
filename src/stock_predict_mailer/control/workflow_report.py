"""Standalone HTML from a built-in stock workflow's saved answer."""
import json
from base64 import b64encode
from html import escape
from zoneinfo import ZoneInfo

from ..agent_service.contracts import ServiceError, instant
from .workflow_research import FLOW_ID as RESEARCH_ID
from .workflow_stock import FLOW_ID as QA_ID

TITLES = {QA_ID: "股票问答报告", RESEARCH_ID: "股票综合研究报告"}
MAX_CHARTS = 8
MAX_CHART_BYTES = 16_384
SAVED_REPLY_SQL = """json_extract(e.body,'$.kind')='workflow_reply'
    AND json_extract(e.body,'$.node')='reply' AND json_type(e.body,'$.value')='text'
    AND length(trim(json_extract(e.body,'$.value'), char(9,10,13,32)))>0"""


def _text(value):
    return escape(value) if isinstance(value, str) else ""


def _term(label, value):
    return f"<dt>{label}</dt><dd>{_text(value)}</dd>" if isinstance(value, str) and value else ""


def _names(title, entries, *, citations=False):
    items = []
    for entry in entries:
        name = _text(entry.get("filename"))
        citation = _text(entry.get("citation_id")) if citations else ""
        if name:
            items.append(f"<li>{name}" + (f" · <code>{citation}</code>" if citation else "") + "</li>")
    return f"<h3>{title}</h3><ul>{''.join(items)}</ul>" if items else ""


def _market_details(market):
    return "".join((_term("证券代码", market.get("symbol")), _term("行情来源", market.get("source")),
                    _term("行情截止日期", market.get("as_of")), _term("行情说明", market.get("reason"))))


def _observations(store, tid):
    with store.db() as con:
        rows = con.execute("""SELECT body FROM task_events WHERE task_id=?
            AND json_extract(body,'$.kind')='market_observation' ORDER BY seq LIMIT 8""", (tid,)).fetchall()
    return "".join(dict.fromkeys(_market_details(json.loads(body)) for (body,) in rows))


def _evidence(result, observations):
    evidence = next((item["value"] for item in result.get("workflow_outputs", ())
                     if item.get("node") == "output" and item.get("format") == "json"
                     and isinstance(item.get("value"), dict)), {})
    details = _term("研究类型", evidence.get("topic")) + (observations or _market_details(evidence.get("market", {})))
    names = (_names("知识库引用", evidence.get("citations", ()), citations=True)
             + _names("参考文件", evidence.get("documents", ())))
    if not (details or names):
        return ""
    return "<section><h2>来源摘要</h2>" + (f"<dl>{details}</dl>" if details else "") + names + "</section>"


def _charts(store, tid):
    with store.db() as con:
        rows = con.execute("""
            SELECT json_extract(body,'$.label'), json_extract(body,'$.caption'), json_extract(body,'$.svg')
            FROM task_events WHERE task_id=? AND json_extract(body,'$.kind')='chart'
                AND json_type(body,'$.svg')='text' AND length(CAST(json_extract(body,'$.svg') AS BLOB))<=?
            ORDER BY seq LIMIT ?
        """, (tid, MAX_CHART_BYTES, MAX_CHARTS)).fetchall()
    figures = []
    for label, caption, svg in rows:
        if svg.startswith("<svg ") and svg.endswith("</svg>"):
            image = b64encode(svg.encode("utf-8")).decode("ascii")
            figures.append(f'<figure><img alt="{_text(label)}" src="data:image/svg+xml;base64,{image}">'
                           f"<figcaption>{_text(caption)}</figcaption></figure>")
    return f"<section><h2>历史行情图</h2>{''.join(figures)}</section>" if figures else ""


def _replies(result):
    return [item["value"] for item in result.get("workflow_replies", ())
            if item.get("node") == "reply" and isinstance(item.get("value"), str) and item["value"].strip()]


def report_kind(task, *, saved_reply=False):
    workflow = task.get("metadata", {}).get("workflow") or {}
    flow = workflow.get("flow") or {}
    if workflow.get("debug"):
        return None
    if task["status"]["state"] in ("failed", "canceled"):
        return "research" if flow.get("id") in TITLES and saved_reply else None
    if task["status"]["state"] != "completed" or not task.get("artifacts"):
        return None
    result = task["artifacts"][0]["parts"][0]["data"]
    if result.get("workflow_debug"):
        return None
    if "analysis" in result:
        return "analysis"
    if flow.get("id") in TITLES and _replies(result):
        return "research"
    return None


def saved_result(store, task):
    """Recover a published reply and its evidence from a terminal partial run."""
    if report_kind(task, saved_reply=True) != "research":
        raise ServiceError("NOT_READY", "任务尚无正式报告")
    with store.db() as con:
        replies = [value for (value,) in con.execute(f"""
            SELECT json_extract(e.body,'$.value') FROM task_events e
            WHERE e.task_id=? AND {SAVED_REPLY_SQL} ORDER BY seq LIMIT 8
        """, (task["id"],))]
        output = con.execute("""
            SELECT body FROM task_events WHERE task_id=?
            AND json_extract(body,'$.kind')='workflow_report_evidence' ORDER BY seq DESC LIMIT 1
        """, (task["id"],)).fetchone()
    result = {"workflow_replies": [{"node": "reply", "value": value} for value in replies]}
    if output:
        result["workflow_outputs"] = [json.loads(output[0])["output"]]
    return result


def capture_evidence(progress, value):
    """Keep the same public source fields for a report interrupted after this node."""
    market = value.get("market", {})
    evidence = {
        "topic": value.get("topic"),
        "market": {key: market[key] for key in ("symbol", "source", "as_of", "reason") if key in market},
    }
    for key in ("citations", "documents"):
        evidence[key] = [{field: item[field] for field in ("filename", "citation_id") if field in item}
                         for item in value.get(key, []) if isinstance(item, dict)]
    progress.emit("workflow_report_evidence", step="output", label="保存报告来源摘要",
                  output={"node": "output", "format": "json", "value": evidence})


def render(store, task, result):
    """Use only explicitly selected fields and inline chart images from the saved run."""
    workflow = task.get("metadata", {}).get("workflow") or {}
    flow = workflow.get("flow") or {}
    title = TITLES.get(flow.get("id"))
    replies = _replies(result)
    if not title or not replies:
        raise ServiceError("NOT_READY", "该任务只提供工作流输出和运行记录")
    question = _text(flow.get("input", {}).get("message"))
    completed = instant(task["status"]["timestamp"]).astimezone(ZoneInfo("Asia/Shanghai"))
    state = task["status"]["state"]
    details = (_term("运行版本", flow.get("revision")) + _term("结束时间", completed.isoformat(timespec="seconds"))
               + _term("运行状态", {"failed": "失败 · 已保留回答", "canceled": "取消 · 已保留回答"}.get(state, "已完成")))
    answer = "".join(f'<p class="text">{escape(reply)}</p>' for reply in replies)
    charts = _charts(store, task["id"])
    evidence = _evidence(result, _observations(store, task["id"]))
    html = f"""<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>{title}</title><style>
body{{max-width:54rem;margin:2rem auto;padding:0 1.2rem;color:#15283a;background:#fff;font:1rem/1.65 system-ui,sans-serif}}
header,section{{border-bottom:1px solid #d5dce3;padding-bottom:1rem;margin-bottom:1.5rem}}
h1,h2,h3,figure,dl{{margin:0.5em 0}} dt{{font-weight:600}} dd{{margin:0 0 0.4em;overflow-wrap:anywhere}}
.text{{white-space:pre-wrap;overflow-wrap:anywhere}} img{{display:block;max-width:100%;height:auto}} code{{overflow-wrap:anywhere}}
</style></head><body><main>
<header><h1>{title}</h1><dl>{details}</dl></header>
<section><h2>本轮问题</h2><p class="text">{question}</p></section>
<section><h2>研究回答</h2>{answer}</section>
{charts}{evidence}</main></body></html>"""
    return html.encode("utf-8")
