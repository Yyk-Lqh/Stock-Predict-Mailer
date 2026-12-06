"""Owner-scoped search and updated-time pagination for the task records page."""
import json
import re
from datetime import date, timedelta

from ..agent_service.contracts import ServiceError
from .modes import LEGACY, MODES, TASK_MODE_SQL, with_task_mode

ACTIVE = ("submitted", "working")
STATES = (*ACTIVE, "completed", "failed", "canceled")
ACTIVITY_DAYS = 365
CURSOR = re.compile(r"(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z)?\|(\d{1,19})")
STATE = "json_extract(t.body,'$.status.state')"
TIMESTAMP = "json_extract(t.body,'$.status.timestamp')"
UPDATED = f"COALESCE(strftime('%Y-%m-%dT%H:%M:%fZ',{TIMESTAMP}), '')"
DAY = f"date({TIMESTAMP})"
MAIN_RUN = """
    json_extract(t.body,'$.metadata.workflow.debug') IS NULL
    AND coalesce(nullif(json_extract(t.body,'$.contextId'), ''), t.id)=t.id
"""
MAIL = """COALESCE(json_extract(t.body,'$.artifacts[0].parts[0].data.mail.status'),
    (SELECT json_extract(e.body,'$.status') FROM task_events e
     WHERE e.task_id=t.id AND json_extract(e.body,'$.kind')='mail'
     ORDER BY e.seq DESC LIMIT 1))"""
SEARCH = (
    "t.id",
    "json_extract(t.body,'$.metadata.request.subject')",
    "json_extract(t.body,'$.artifacts[0].parts[0].data.analysis.prediction.subject')",
    "json_extract(t.body,'$.metadata.request.name')",
    "json_extract(t.body,'$.metadata.workflow.flow.name')",
    "json_extract(t.body,'$.metadata.error.code')",
    f"""CASE {STATE} WHEN 'submitted' THEN '已提交' WHEN 'working' THEN '运行中'
    WHEN 'completed' THEN '已完成' WHEN 'failed' THEN '失败' WHEN 'canceled' THEN '已取消' END""",
    f"""CASE {MAIL} WHEN 'not_requested' THEN '未请求通知' WHEN 'simulated' THEN '模拟投递'
    WHEN 'submitted' THEN '已提交服务器' WHEN 'retry' THEN '等待重试' WHEN 'not_due' THEN '等待到期'
    WHEN 'failed' THEN '投递失败' WHEN 'uncertain' THEN '结果未知' WHEN 'pending' THEN '待发送'
    WHEN 'sending' THEN '发送中' WHEN 'partial' THEN '部分投递完成，查看逐邮箱结果' END""",
)
ELIGIBLE = f"""
    FROM tasks t LEFT JOIN memory_tasks m ON m.task=t.id
    WHERE (m.owner IS NULL OR m.owner=:owner)
      AND (:header IS NULL OR {TASK_MODE_SQL}=:header)
      AND (:mode='all' OR {TASK_MODE_SQL}=:mode)
      AND {MAIN_RUN}
      AND (:day IS NULL OR (m.owner=:owner AND {DAY}=:day))
      AND (:updated_day IS NULL OR {DAY}=:updated_day)
      AND (:q='' OR ({" OR ".join(f"instr(record_fold({field}), :q)>0" for field in SEARCH)}))
"""
MATCH_STATE = f"(:state='all' OR {STATE}=:state OR (:state='active' AND {STATE} IN ('submitted','working')))"


def utc_day(value):
    if value is not None:
        try:
            if date.fromisoformat(value).isoformat() != value:
                raise ValueError()
        except ValueError:
            raise ServiceError("INVALID_INPUT", "任务日期须为 YYYY-MM-DD 格式的 UTC 日期") from None
    return value


def listing(store, owner, header_mode, query):
    if set(query) - {"mode", "state", "q", "day", "updated_day", "activity", "before", "limit"} or any(len(values) != 1 for values in query.values()):
        raise ServiceError("INVALID_INPUT", "任务记录的筛选或分页参数无效")
    filters = {key: values[0] for key, values in query.items()}
    mode, state = filters.get("mode", "all"), filters.get("state", "all")
    term = filters.get("q", "").strip()
    if mode not in ("all", *MODES, LEGACY) or state not in ("all", "active", *STATES):
        raise ServiceError("INVALID_INPUT", "任务记录模式或状态无效")
    if len(term) > 128 or any(ord(char) < 32 for char in term):
        raise ServiceError("INVALID_INPUT", "搜索词应为 128 字以内的单行文字")
    day, updated_day = (utc_day(filters.get(key)) for key in ("day", "updated_day"))
    activity = filters.get("activity")
    if activity not in (None, "1") or (day is not None and (updated_day is not None or activity)):
        raise ServiceError("INVALID_INPUT", "任务贡献图日期参数无效")
    try:
        limit = int(filters.get("limit", "30"))
        if not 1 <= limit <= 100:
            raise ValueError()
        if "before" in filters:
            match = CURSOR.fullmatch(filters["before"])
            if match is None or not 1 <= int(match[2]) < 2**63:
                raise ValueError()
            updated, rowid = match[1] or "", int(match[2])
        else:
            updated, rowid = None, None
    except ValueError:
        raise ServiceError("INVALID_INPUT", "任务记录分页大小或游标无效") from None

    params = {"owner": owner, "header": header_mode, "mode": mode, "state": state, "day": day, "updated_day": updated_day,
              "q": term.casefold(), "updated": updated, "rowid": rowid, "limit": limit + 1}
    with store.db() as con:
        con.create_function("record_fold", 1, lambda value: "" if value is None else str(value).casefold(),
                            deterministic=True)
        con.execute("BEGIN")
        counts = dict(con.execute(f"SELECT {STATE}, count(*) {ELIGIBLE} GROUP BY {STATE}", params))
        rows = con.execute(f"""
            WITH page AS (
                SELECT t.rowid AS position, {UPDATED} AS updated {ELIGIBLE}
                  AND {MATCH_STATE}
                  AND (:updated IS NULL OR ({UPDATED}, t.rowid)<(:updated,:rowid))
                ORDER BY updated DESC, position DESC LIMIT :limit
            )
            SELECT p.position, p.updated, t.body FROM page p JOIN tasks t ON t.rowid=p.position
            ORDER BY p.updated DESC, p.position DESC
        """, params).fetchall()
        if activity:
            end = date.fromisoformat(con.execute("SELECT date('now')").fetchone()[0])
            start = end - timedelta(days=ACTIVITY_DAYS - 1)
            days = con.execute(f"""
                SELECT {DAY} AS date, count(*) {ELIGIBLE}
                  AND {MATCH_STATE} AND {DAY} BETWEEN :start AND :end
                GROUP BY {DAY} ORDER BY date
            """, {**params, "updated_day": None, "start": start.isoformat(), "end": end.isoformat()}).fetchall()
    groups = {"all": sum(counts.values()), "active": sum(counts.get(status, 0) for status in ACTIVE),
              **{status: counts.get(status, 0) for status in STATES}}
    result = {"items": [with_task_mode(json.loads(body)) for _, _, body in rows[:limit]], "counts": groups,
              "next_before": f"{rows[limit - 1][1]}|{rows[limit - 1][0]}" if len(rows) > limit else None}
    if activity:
        result["activity"] = {"start": start.isoformat(), "end": end.isoformat(),
                              "days": [{"date": key, "count": count} for key, count in days]}
    return result
