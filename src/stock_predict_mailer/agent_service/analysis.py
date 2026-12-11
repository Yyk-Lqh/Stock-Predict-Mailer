"""Grounded analysis: external agents select evidence and bounded conclusions."""
from __future__ import annotations

import json
import re

from ..core import digest
from .adapters import http_json
from .charts import build_charts, chart_data
from .contracts import ServiceError, context, fail, keys, prediction, string
from .forecast_contracts import binding as forecast_binding
from .input_evidence import validate as validate_input_evidence

INFERENCES = {
    "MODEL_UP": "模型方向为上行；这不是收益保证，也不能据此判断上涨概率。",
    "MODEL_DOWN": "模型方向为下行；需关注回撤风险，不能据此判断下跌概率。",
    "MODEL_FLAT": "模型方向为持平；仍可能出现显著波动。",
    "INSUFFICIENT": "现有信息不足以解释价格变化原因或评估预测可靠性。",
}
RECOMMENDATIONS = {
    "VERIFY": "核对模型适用范围、数据时效及独立资料后再作决策。",
    "DIVERSIFY": "结合个人风险承受能力评估集中持仓风险。",
    "WAIT": "在补充证据前避免仅凭单次预测采取行动。",
}
EXPERT_SECTION_IDS = ("assessment", "drivers", "implications")


def identity(value):
    return digest(json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False).encode())


class AnalysisAgent:
    def __init__(self, settings=None):
        self.settings = settings or {}

    def analyze(self, raw_prediction, raw_context=None, *, forecast_record=None):
        p = prediction(raw_prediction, max_age=self.settings.get("max_age_seconds", 86400))
        forecast_evidence = None
        if forecast_record is not None:
            # Validate the entire supplied record before any analysis provider call.
            from .forecast_contracts import registration
            record = registration(forecast_record)
            if identity(record["prediction"]) != identity(p):
                fail("归档预测与本次分析输入不同")
            forecast_evidence = forecast_binding({k: v for k, v in record.items() if k != "prediction"}, p)
        evidence_present = isinstance(raw_context, dict) and "input_evidence" in raw_context
        evidence = raw_context.get("input_evidence") if evidence_present else None
        if evidence_present:
            raw_context = {k: v for k, v in raw_context.items() if k != "input_evidence"}
        # chart_data rides alongside the context contract; strip it before validation.
        series = raw_context.get("chart_data") if isinstance(raw_context, dict) else None
        if series is not None:
            raw_context = {k: v for k, v in raw_context.items() if k != "chart_data"}
        c = context(raw_context, p["subject"], max_age=self.settings.get("max_context_age_seconds", 86400))
        facts = c["facts"] if c else []
        if evidence_present:
            validate_input_evidence(evidence, p, facts, self.settings, full_context=c)
        direction_code = "MODEL_" + p["direction"].upper() if "direction" in p else "INSUFFICIENT"
        selected = {"evidence_ids": [f["id"] for f in facts], "inference_codes": [direction_code],
                    "recommendation_codes": ["VERIFY", "WAIT"]}
        limitations = list(evidence["snapshot"]["source"]["warnings"]) if evidence_present else []
        if not facts:
            limitations.append("未提供客观上下文，无法解释预测原因或交叉验证模型结果。")
        if p["confidence"] is None:
            limitations.append("上游未提供置信度，未作估计。")
        else:
            limitations.append("置信度由上游提供，其校准方法尚未独立验证，不能直接理解为收益概率。")
        status, mode = "ok", "deterministic_no_llm"
        if self.settings.get("provider", "deterministic") == "http":
            try:
                selected = http_json(self.settings["url"], payload={"prediction": p, "context": c},
                                     timeout=self.settings.get("timeout_seconds", 15), token_env=self.settings.get("token_env", ""))
                keys(selected, ("evidence_ids", "inference_codes", "recommendation_codes"))
                for field, allowed in (("evidence_ids", [f["id"] for f in facts]),
                                       ("inference_codes", [direction_code, "INSUFFICIENT"]),
                                       ("recommendation_codes", RECOMMENDATIONS)):
                    values = selected[field]
                    if not isinstance(values, list) or any(not isinstance(v, str) or v not in allowed for v in values):
                        fail("Agent 返回了无依据的内容")
                if not selected["inference_codes"] or not selected["recommendation_codes"]:
                    fail("Agent 返回空分析")
                mode = "http_bounded_agent"
            except ServiceError as exc:
                selected = {"evidence_ids": [f["id"] for f in facts], "inference_codes": [direction_code],
                            "recommendation_codes": ["VERIFY", "WAIT"]}
                status = "degraded"
                code = "AGENT_UNAVAILABLE" if exc.code == "UPSTREAM_UNAVAILABLE" else "AGENT_INVALID"
                limitations.append(f"{code}：Agent 调用失败或响应不合规，已降级为确定性分析。")
        result = {"schema_version": "1", "generated_at": p["generated_at"], "status": status, "mode": mode,
                  "prediction": p, "facts": facts,
                  "inferences": [{"code": code, "text": INFERENCES[code], "evidence_ids": ["prediction:" + p["prediction_id"]]}
                                 for code in selected["inference_codes"]],
                  "recommendations": [RECOMMENDATIONS[code] for code in selected["recommendation_codes"]],
                  "limitations": limitations,
                  "risks": ["股票价格存在波动与损失风险；历史或模型表现不代表未来收益。",
                            "合成演示结果不能作为真实投资依据。" if p["synthetic"] else "模型可能存在偏差、分布漂移及未覆盖的市场风险。"]}
        # Selected facts remain visible as objective data; no causal claim is generated from them.
        result["facts"] = [f for f in facts if f["id"] in selected["evidence_ids"]]
        if facts and not result["facts"]:
            result["limitations"].append("Agent 未选取可用于交叉验证的上下文证据。")
        if series is not None:
            # Invalid upstream chart data must fail loudly, never silently drop the figure.
            figures, chart_notes = build_charts(chart_data(series, p))
            if figures:
                result["charts"] = figures
            result["limitations"] += chart_notes
        if evidence_present:
            result["input_evidence"] = evidence
        if forecast_evidence is not None:
            result["forecast_evidence"] = forecast_evidence
        result["analysis_id"] = identity(result)
        return result


def _review_section_ids(sections):
    if not isinstance(sections, list) or len(sections) != len(EXPERT_SECTION_IDS):
        fail("专家研判专题列表无效")
    for item, section_id in zip(sections, EXPERT_SECTION_IDS, strict=True):
        keys(item, ("id", "title"))
        title = item["title"]
        if item["id"] != section_id or not isinstance(title, str) or not title.strip() or len(title) > 32:
            fail("专家研判专题标题或标识无效")
    return EXPERT_SECTION_IDS


def validate_expert_review(review, allowed, *, section_ids=(), saved=False):
    keys(review, ("findings", "missing_inputs", "verification"), ("sections",) if saved else ())
    if saved and "sections" in review:
        section_ids = _review_section_ids(review["sections"])
    findings = review["findings"]
    if not isinstance(findings, list) or not 1 <= len(findings) <= 6:
        fail("专家研判须包含 1 至 6 项")
    for item in findings:
        keys(item, ("kind", "text", "evidence_ids"), ("section",))
        if "section" in item and item["section"] not in section_ids:
            fail("专家研判专题标识无效")
        kind, refs = item["kind"], item["evidence_ids"]
        if kind not in ("fact", "inference", "scenario", "risk"):
            fail("专家研判类型无效")
        if not isinstance(item["text"], str) or not item["text"].strip() or len(item["text"]) > 320:
            fail("专家研判文本无效")
        if (not isinstance(refs, list) or len(refs) > 5 or (kind in ("fact", "inference") and not refs)
                or any(not isinstance(ref, str) or ref not in allowed for ref in refs)):
            fail("专家研判引用不在本轮授权证据内")
    for key in ("missing_inputs", "verification"):
        items = review[key]
        if not isinstance(items, list) or len(items) > 5 or any(
            not isinstance(item, str) or not item.strip() or len(item) > 160 for item in items
        ):
            fail("专家研判的缺失资料或验证条件无效")


def validate_analysis(value, settings=None):
    settings = settings or {}
    keys(value, ("schema_version", "analysis_id", "generated_at", "status", "mode", "prediction", "facts", "inferences",
                 "recommendations", "limitations", "risks"), ("charts", "report_format", "user_constraints", "knowledge_evidence",
                 "input_evidence", "forecast_evidence", "report_renderer", "expert", "expert_review", "expert_tools", "tool_receipts", "prediction_run", "analysis_model"))
    if "report_renderer" in value:
        _validate_renderer(value["report_renderer"], "report")
    if "knowledge_evidence" in value:
        evidence = value["knowledge_evidence"]
        keys(evidence, ("as_of", "results", "used_ids"))
        if not isinstance(evidence["as_of"], str) or not isinstance(evidence["results"], list) or len(json.dumps(evidence, ensure_ascii=False).encode()) > 6000:
            fail("知识证据包无效")
        ids = []
        for item in evidence["results"]:
            keys(item, ("citation_id", "document_id", "source_hash", "filename", "location", "text", "metadata", "warnings", "trust"),
                 ("library_id",))
            library = item.get("library_id", "default")
            if not isinstance(library, str) or not re.fullmatch(r"default|[a-f0-9]{32}", library):
                fail("知识证据所属知识库无效")
            if item["trust"] != "untrusted_source_material" or not all(isinstance(item[k], str) for k in ("citation_id", "document_id", "source_hash", "filename", "text")):
                fail("知识证据来源无效")
            if not isinstance(item["location"], dict) or not isinstance(item["metadata"], dict) or not isinstance(item["warnings"], list):
                fail("知识证据定位无效")
            if item["metadata"].get("available_date", "9999") > evidence["as_of"]:
                fail("知识证据超出截止日期")
            ids.append(item["citation_id"])
        if not isinstance(evidence["used_ids"], list) or any(eid not in ids for eid in evidence["used_ids"]):
            fail("知识引用无效")
    if "expert" in value:
        keys(value["expert"], ("id", "name", "version"))
        if any(not isinstance(part, str) or not 1 <= len(part) <= 64 for part in value["expert"].values()):
            fail("专家标识无效")
    unsigned = {k: v for k, v in value.items() if k != "analysis_id"}
    if identity(unsigned) != value["analysis_id"] or value["schema_version"] != "1" or value["status"] not in ("ok", "degraded"):
        fail("分析摘要、版本或状态无效")
    prediction(value["prediction"], max_age=settings.get("max_age_seconds", 86400))
    if "forecast_evidence" in value:
        forecast_binding(value["forecast_evidence"], value["prediction"])
    if "charts" in value:
        if not isinstance(value["charts"], list) or len(value["charts"]) > 2:
            fail("图表数量无效")
        for chart in value["charts"]:
            keys(chart, ("title", "caption", "series", "unit"), ("renderer",))
            if "renderer" in chart:
                _validate_renderer(chart["renderer"], "chart")
            chart_data({"series": chart["series"], "unit": chart["unit"]}, value["prediction"])
    context({"schema_version": "1", "context_id": "analysis", "subject": value["prediction"]["subject"], "facts": value["facts"]},
            value["prediction"]["subject"], max_age=settings.get("max_context_age_seconds", 86400))
    tool_ids = set()
    market_ids = set()
    tool_inputs = {}
    if "expert_tools" in value:
        receipts = value["expert_tools"]
        if "expert" not in value or not isinstance(receipts, list) or not 1 <= len(receipts) <= 2:
            fail("专家工具回执无效")
        for index, receipt in enumerate(receipts, 1):
            keys(receipt, ("id", "tool", "status", "source", "as_of", "synthetic"), ("code", "data", "binding", "input_evidence_id"))
            if (receipt["id"] != f"expert-tool:{index}" or receipt["status"] not in ("returned", "empty", "failed")
                    or type(receipt["synthetic"]) is not bool or any(
                        not isinstance(receipt[key], str) for key in ("tool", "source", "as_of")
                    )):
                fail("专家工具回执字段无效")
            if "input_evidence_id" in receipt:
                ref = receipt["input_evidence_id"]
                if receipt["status"] != "returned" or not isinstance(ref, str) or ref not in market_ids:
                    fail("专家指标须引用本轮较早取得的沪深日线证据")
                tool_inputs[receipt["id"]] = ref
            if receipt["status"] == "returned":
                tool_ids.add(receipt["id"])
                if receipt.get("binding") == "stock:daily_bars":
                    market_ids.add(receipt["id"])
    if "analysis_model" in value:
        model = value["analysis_model"]
        keys(model, ("id", "name", "provider"), ("model", "config_revision"))
        for field in ("id", "name", "provider"):
            string(model[field])
        for field in ("model", "config_revision"):
            if model.get(field) is not None:
                string(model[field])
    if "prediction_run" in value:
        origin = value["prediction_run"]
        keys(origin, ("model_version", "snapshot", "cutoff", "data_date", "channel", "contract_id",
                      "synthetic", "training_performed", "algorithm", "horizon"))
        for field in ("model_version", "snapshot", "cutoff", "data_date", "channel", "contract_id", "algorithm"):
            string(origin[field])
        if (origin["model_version"] != value["prediction"]["model_version"]
                or origin["horizon"] != value["prediction"]["horizon"]
                or origin["synthetic"] is not value["prediction"]["synthetic"] or origin["training_performed"] is not False):
            fail("训练预测版本或来源与报告不一致")
    if "tool_receipts" in value:
        receipts = value["tool_receipts"]
        if not isinstance(receipts, list) or len(receipts) > 12:
            fail("本轮工具回执无效")
        facts = {fact["id"] for fact in value["facts"]}
        bindings = set()
        for item in receipts:
            keys(item, ("binding", "name", "source", "status"), ("id", "tool", "as_of", "synthetic", "code", "evidence_ids", "input_evidence_id"))
            if (any(not isinstance(item[key], str) for key in ("binding", "name", "source", "id", "tool", "as_of", "code") if key in item)
                    or item["binding"] in bindings or item["status"] not in ("returned", "empty", "failed", "not_called")
                    or (item.get("synthetic") is not None and type(item["synthetic"]) is not bool)):
                fail("本轮工具回执字段无效")
            if "input_evidence_id" in item and (item["status"] != "returned" or item.get("id") not in tool_inputs
                                                or item["input_evidence_id"] != tool_inputs[item["id"]]):
                fail("本轮工具回执的输入证据不一致")
            bindings.add(item["binding"])
            evidence_ids = item.get("evidence_ids", [])
            if (not isinstance(evidence_ids, list) or (evidence_ids and item["status"] != "returned")
                    or any(not isinstance(eid, str) or eid not in facts for eid in evidence_ids)):
                fail("本轮工具回执引用了未保存的事实")
    if "expert_review" in value:
        if "expert" not in value:
            fail("专家研判缺少角色标识")
        evidence_ids = [item["citation_id"] for item in value.get("knowledge_evidence", {}).get("results", [])]
        allowed = {"prediction:" + value["prediction"]["prediction_id"], *(f["id"] for f in value["facts"]), *evidence_ids, *tool_ids}
        validate_expert_review(value["expert_review"], allowed, saved=True)
    if value["generated_at"] != value["prediction"]["generated_at"] or value["mode"] not in ("deterministic_no_llm", "http_bounded_agent", "orchestrated_bounded"):
        fail("分析时间或模式无效")
    for field in ("inferences", "recommendations", "limitations", "risks"):
        if not isinstance(value[field], list):
            fail("分析输出字段必须为数组")
    for item in value["inferences"]:
        keys(item, ("code", "text", "evidence_ids"))
        code = item["code"]
        expected = "MODEL_" + value["prediction"].get("direction", "").upper()
        if code not in (expected, "INSUFFICIENT") or item["text"] != INFERENCES.get(code):
            fail("分析推断与预测不一致")
        if item["evidence_ids"] != ["prediction:" + value["prediction"]["prediction_id"]]:
            fail("分析依据不匹配")
    if any(v not in RECOMMENDATIONS.values() for v in value["recommendations"]):
        fail("分析建议不合规")
    if not value["inferences"] or not value["recommendations"] or not value["risks"]:
        fail("分析缺少推断、建议或风险")
    for field in ("recommendations", "limitations", "risks"):
        if any(not isinstance(v, str) or not v.strip() for v in value[field]):
            fail("分析文本无效")
    if "input_evidence" in value:
        evidence = validate_input_evidence(value["input_evidence"], value["prediction"], value["facts"], settings)
        if any(note not in value["limitations"] for note in evidence["snapshot"]["source"]["warnings"]):
            fail("分析遗漏来源限制声明")
    return value


def _validate_renderer(value, kind):
    from ..plugins.registry import renderer_options

    if not isinstance(value, str) or value not in renderer_options(kind):
        fail("分析中的渲染插件无效")
