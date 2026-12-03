"""Bounded list filtering, sorting, and selection for typed workflow nodes."""
import asyncio
import json
from pathlib import PurePath

from ..agent_service.contracts import ServiceError

MAX_ITEMS = 200
ITEM_TYPES = ("any", "text", "number", "boolean", "file")
FILE_FIELDS = {"category": "text", "mime": "text", "extension": "text",
               "size": "number", "name": "text", "transfer": "text"}
TEXT_OPERATORS = ("contains", "not_contains", "starts_with", "ends_with")
NUMBER_OPERATORS = ("gt", "ge", "lt", "le")
FILE_MIME = {
    ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp",
    ".pdf": "application/pdf", ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ".txt": "text/plain", ".md": "text/markdown", ".csv": "text/csv", ".json": "application/json",
}
CONFIG = {"source", "source_mode", "operation", "start", "end", "value", "order", "pipeline"}


def file_mode(config):
    pipeline = config.get("pipeline")
    return isinstance(pipeline, dict) and pipeline.get("item_type") == "file"


def input_type(config):
    return "file_list" if file_mode(config) else "list"


def operands(item_type, field):
    return FILE_FIELDS.get(field) if item_type == "file" else item_type if field == "value" else None


def compare_type(field_type, operator):
    return "text" if operator in TEXT_OPERATORS else "number" if operator in NUMBER_OPERATORS else field_type


def validate(config, key):
    from .workflow_values import REFERENCES, error, matches_type

    if "source_mode" in config and config["source_mode"] != "variable":
        error(key, "请选择有效的输入来源", field="source")
    if "pipeline" not in config:
        operation, start, end = (config.get(field) for field in ("operation", "start", "end"))
        if operation not in ("filter", "sort", "slice", "item"):
            error(key, "请选择列表操作", field="operation")
        if "order" in config and (operation != "sort" or config["order"] not in ("asc", "desc")):
            error(key, "请选择有效的排序顺序", field="order")
        if operation in ("slice", "item") and (type(start) is not int or not -MAX_ITEMS <= start <= MAX_ITEMS):
            error(key, f"索引须为 -{MAX_ITEMS} 至 {MAX_ITEMS} 的整数", field="start")
        if operation == "slice" and (type(end) is not int or not -MAX_ITEMS <= end <= MAX_ITEMS):
            error(key, f"结束索引须为 -{MAX_ITEMS} 至 {MAX_ITEMS} 的整数", field="end")
        return
    pipeline = config["pipeline"]
    if ({"operation", "start", "end", "value", "order"} & config.keys()
            or not isinstance(pipeline, dict) or set(pipeline) - {"item_type", "filter", "sort", "selection"}):
        error(key, "列表操作配置无效", field="pipeline")
    item_type = pipeline.get("item_type")
    if item_type not in ITEM_TYPES:
        error(key, "请选择有效的列表元素类型", field="pipeline.item_type")
    if "filter" in pipeline:
        rule = pipeline["filter"]
        field = "pipeline.filter"
        if not isinstance(rule, dict) or set(rule) not in ({"field", "operator", "value"}, {"field", "operator", "ref"}):
            error(key, "筛选条件需要属性、比较方式和一个比较值", field=field)
        prop, operator = rule["field"], rule["operator"]
        field_type = operands(item_type, prop) if isinstance(prop, str) else None
        comparison = compare_type(field_type, operator)
        if field_type is None:
            error(key, "请选择此列表类型可用的筛选属性", field=field + ".field")
        if operator not in ("eq", "ne", *TEXT_OPERATORS, *NUMBER_OPERATORS) or field_type not in ("any", comparison):
            error(key, "请选择与筛选属性匹配的比较方式", field=field + ".operator")
        if "ref" in rule and (not isinstance(rule["ref"], str) or not REFERENCES.fullmatch(rule["ref"])):
            error(key, "请选择有效的上游比较变量", field=field + ".ref")
        if "value" in rule:
            value = rule["value"]
            try:
                size = len(json.dumps(value, ensure_ascii=False, allow_nan=False).encode())
            except (ValueError, TypeError, RecursionError, UnicodeError):
                size = 12_001
            if size > 12_000 or comparison != "any" and not matches_type(value, comparison):
                error(key, "比较值的类型不匹配或超过 12 KB", field=field + ".value")
    if "sort" in pipeline:
        rule = pipeline["sort"]
        if (not isinstance(rule, dict) or set(rule) != {"field", "order"} or not isinstance(rule["field"], str)
                or operands(item_type, rule["field"]) is None or rule["order"] not in ("asc", "desc")):
            error(key, "请选择有效的排序属性和方向", field="pipeline.sort")
    if "selection" in pipeline:
        rule = pipeline["selection"]
        if not isinstance(rule, dict) or set(rule) != {"mode", "count"} or rule["mode"] not in ("nth", "top"):
            error(key, "请选择取第 N 项或取前 N 项", field="pipeline.selection")
        maximum = 20 if rule["mode"] == "top" else MAX_ITEMS
        if type(rule["count"]) is not int or not 1 <= rule["count"] <= maximum:
            error(key, f"N 须为 1 至 {maximum} 的整数", field="pipeline.selection.count")


def reference_specs(config, bound):
    if "source" not in bound or config.get("source_mode") == "variable":
        yield config.get("source"), input_type(config), "source"
    pipeline = config.get("pipeline", {})
    rule = pipeline.get("filter", {})
    if "ref" in rule:
        expected = compare_type(operands(pipeline["item_type"], rule["field"]), rule["operator"])
        yield rule["ref"], expected, "pipeline.filter.ref"


def outputs(config):
    if config.get("operation") == "item":
        return {"value": "any"}
    item_type = config.get("pipeline", {}).get("item_type", "any")
    collection = input_type(config)
    return {"value": collection, "result": collection, "first_record": item_type, "last_record": item_type}


def output(items):
    return {"value": items, "result": items, "first_record": items[0] if items else None,
            "last_record": items[-1] if items else None}


def evaluate_legacy(items, config, progress, key):
    from .workflow_values import equal, error

    if not isinstance(items, list) or len(items) > MAX_ITEMS:
        error(key, f"列表操作需要不超过 {MAX_ITEMS} 项的列表", "WORKFLOW_VALUE")
    op = config["operation"]
    size = len(items)
    if op == "filter":
        selected = [item for item in items if equal(item, config.get("value"), nested=False)]
        progress.emit("workflow_list", step=key, item_type="any", input_count=size,
                      filtered_count=len(selected), output_count=len(selected),
                      filter={"field": "value", "operator": "eq", "source": "constant"})
        return output(selected)
    if op == "sort":
        order = config.get("order", "asc")
        try:
            if any(type(item) not in (str, int, float) for item in items):
                raise TypeError
            selected = sorted(items, reverse=order == "desc")
        except TypeError:
            error(key, "排序需要同类文本或数值", "WORKFLOW_VALUE")
        progress.emit("workflow_list", step=key, item_type="any", input_count=size, filtered_count=size,
                      output_count=len(selected), sort={"field": "value", "order": order})
        return output(selected)
    start = config["start"]
    if op == "slice":
        end = config["end"]
        selected = items[start:end]
        progress.emit("workflow_list", step=key, item_type="any", input_count=size, filtered_count=size,
                      output_count=len(selected), selection={"mode": "slice", "start": start, "end": end})
        return output(selected)
    found = -size <= start < size
    progress.emit("workflow_list", step=key, item_type="any", input_count=size, filtered_count=size,
                  output_count=int(found), selection={"mode": "index", "start": start})
    return {"value": items[start] if found else None}


def _matches(left, right, operator):
    from .workflow_values import equal

    if operator in ("eq", "ne"):
        return equal(left, right) == (operator == "eq")
    if operator == "contains":
        return right in left
    if operator == "not_contains":
        return right not in left
    if operator == "starts_with":
        return left.startswith(right)
    if operator == "ends_with":
        return left.endswith(right)
    if operator == "gt":
        return left > right
    if operator == "ge":
        return left >= right
    if operator == "lt":
        return left < right
    return left <= right


def file_properties(knowledge, owner, reference, requested, key):
    from .workflow_values import error

    try:
        doc = knowledge.document(owner, reference)
        if doc["status"] != "ready":
            error(key, "文件尚未处理完成", "WORKFLOW_VALUE", field="source")
        if "size" in requested:
            _, original = knowledge.original(owner, reference)
    except (FileNotFoundError, ServiceError) as exc:
        if isinstance(exc, ServiceError) and exc.code != "NOT_FOUND":
            raise
        error(key, "列表包含不可访问的文件", "FORBIDDEN", field="source")
    suffix = PurePath(doc["filename"]).suffix.lower()
    mime = FILE_MIME.get(suffix)
    if mime is None:
        error(key, "此文件格式不支持列表操作", "WORKFLOW_VALUE", field="source")
    return {"category": "image" if mime.startswith("image/") else "document", "mime": mime,
            "extension": suffix, "size": len(original) if "size" in requested else None, "name": doc["filename"],
            "transfer": "remote_url" if doc["metadata"].get("origin", {}).get("url") else "local_file"}


async def evaluate(engine, config, items, request, values, budget, progress, key):
    from .workflow_values import error, matches_type, resolve

    if not isinstance(items, list) or len(items) > MAX_ITEMS:
        error(key, f"列表操作需要不超过 {MAX_ITEMS} 项的列表", "WORKFLOW_VALUE", field="source")
    pipeline = config["pipeline"]
    item_type = pipeline["item_type"]
    condition, ordering, selection = (pipeline.get(name) for name in ("filter", "sort", "selection"))
    if item_type == "file":
        if not matches_type(items, "file_list"):
            error(key, "请选择包含至多 5 个有效且不重复文件的列表", "WORKFLOW_VALUE", field="source")
        owner = request.get("_knowledge_owner")
        if not owner:
            error(key, "请选择有访问权限的文件范围", "FORBIDDEN", field="source")
        requested = {rule["field"] for rule in (condition, ordering) if rule}
        entries = []
        for reference in items:
            budget.check()
            props = await asyncio.to_thread(file_properties, engine.knowledge, owner, reference, requested, key)
            entries.append((reference, props))
    else:
        if item_type != "any" and any(not matches_type(item, item_type) for item in items):
            error(key, f"列表元素须为 {item_type} 类型", "WORKFLOW_VALUE", field="source")
        entries = [(item, {"value": item}) for item in items]
    summary = {"item_type": item_type, "input_count": len(items)}
    if condition:
        field, op = condition["field"], condition["operator"]
        expected = compare_type(operands(item_type, field), op)
        right = resolve(values, condition["ref"], key) if "ref" in condition else condition["value"]
        if expected != "any" and not matches_type(right, expected):
            error(key, "比较变量的值与筛选类型不匹配", "WORKFLOW_VALUE", field="pipeline.filter.ref")
        if field == "extension":
            right = "." + right.lower().lstrip(".") if op in ("eq", "ne") else right.lower()
        elif field in ("mime", "category", "transfer"):
            right = right.lower()
        entries = [entry for entry in entries if (expected == "any" or matches_type(entry[1][field], expected))
                   and _matches(entry[1][field], right, op)]
        summary["filter"] = {"field": field, "operator": op, "source": "variable" if "ref" in condition else "constant"}
    summary["filtered_count"] = len(entries)
    if ordering:
        field = ordering["field"]
        keys = [entry[1][field] for entry in entries]
        if keys and not any(all(matches_type(value, kind) for value in keys) for kind in ("number", "text", "boolean")):
            error(key, "排序需要同类文本、数值或布尔值", "WORKFLOW_VALUE", field="pipeline.sort")
        entries.sort(key=lambda entry: entry[1][field], reverse=ordering["order"] == "desc")
        summary["sort"] = ordering
    if selection:
        count = selection["count"]
        entries = entries[:count] if selection["mode"] == "top" else entries[count - 1:count]
        summary["selection"] = selection
    budget.check()
    progress.emit("workflow_list", step=key, output_count=len(entries), **summary)
    return output([item for item, _ in entries])
