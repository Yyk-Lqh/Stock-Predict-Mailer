"""Typed IF/ELIF rules, preserving the original single-condition case format."""

NO_VALUE = {"exists", "not_exists", "empty", "not_empty"}
OPERATIONS = NO_VALUE | {"equals", "not_equals", "contains", "not_contains", "starts_with", "ends_with",
                         "gt", "gte", "lt", "lte"}
ORDERED = {"gt", "gte", "lt", "lte"}
TEXT = {"starts_with", "ends_with"}
CONTAINS = {"contains", "not_contains"}


def rules(case):
    return case["conditions"] if "conditions" in case else (case,)


def validate(case, key):
    from .workflow_values import REFERENCES, error, matches_type

    path = f"cases.{case['id']}"
    tests = case["conditions"]
    if case.get("logic", "and") not in ("and", "or") or not isinstance(tests, list) or not 1 <= len(tests) <= 8:
        error(key, f"{case['label']} · 请设置 1 至 8 项条件和 AND/OR 组合", field=path)
    for index, test in enumerate(tests):
        location = f"{path}.{index}"
        if not isinstance(test, dict) or set(test) - {"source", "operation", "match", "compare_ref"}:
            error(key, "条件无效", field=location)
        operation = test.get("operation")
        if not isinstance(operation, str) or operation not in OPERATIONS:
            error(key, "请选择判断运算符", field=location)
        for name in ("source", "compare_ref"):
            if name in test and (not isinstance(test[name], str) or not REFERENCES.fullmatch(test[name])):
                error(key, "请选择有效的上游变量", field=location)
        arguments = set(test) & {"match", "compare_ref"}
        if len(arguments) != int(operation not in NO_VALUE):
            error(key, "请填写条件的比较值或上游变量", field=location)
        if "match" in test and (operation in ORDERED and not matches_type(test["match"], "number") or
                                operation in TEXT and not isinstance(test["match"], str)):
            error(key, "比较值与运算符要求的类型不匹配", field=location)


def default_rules(config):
    return [test for case in config["cases"] for test in rules(case) if "source" not in test]


def reference_specs(config, bound):
    for case in config["cases"]:
        for i, test in enumerate(rules(case)):
            operation = test["operation"]
            expected = "number" if operation in ORDERED else "text" if operation in TEXT or (
                "conditions" not in case and operation == "contains") else "any"
            field = f"cases.{case['id']}.{i}" if "conditions" in case else "source"
            if "source" in test or "source" not in bound:
                yield test.get("source", config.get("source")), expected, field
            if "compare_ref" in test:
                yield test["compare_ref"], expected, field


def compatible_operation(operation, kind):
    if operation in ORDERED:
        return kind in ("number", "any")
    if operation in TEXT:
        return kind in ("text", "any")
    if operation in CONTAINS:
        return kind in ("text", "list", "any")
    if operation in ("empty", "not_empty"):
        return kind in ("text", "list", "object", "any")
    return True


def validate_types(config, actual_types, key, wired_kind=None):
    from .workflow_values import error, matches_type

    for case in config["cases"]:
        for index, test in enumerate(rules(case)):
            ref = test.get("source", config.get("source"))
            kind = wired_kind if wired_kind and "source" not in test else actual_types.get(ref, "any")
            operation = test["operation"]
            field = f"cases.{case['id']}.{index}"
            if not compatible_operation(operation, kind):
                error(key, f"选定运算符不适用于 {kind} 变量", field=field)
            expected = ("number" if operation in ORDERED else "text" if operation in TEXT or
                        operation in CONTAINS and kind == "text" else kind if operation in ("equals", "not_equals") else "any")
            if expected == "any":
                continue
            if ("match" in test and not matches_type(test["match"], expected) or
                    "compare_ref" in test and actual_types.get(test["compare_ref"]) not in (None, expected, "any")):
                error(key, f"比较值须为 {expected} 类型", field=field)


def check(test, ref, values, key, field, *, legacy):
    from .workflow_values import equal, error, matches_type, resolve

    op = test["operation"]
    present = ref in values and values[ref] is not None
    if op in ("exists", "not_exists"):
        return present == (op == "exists")
    if op in ("empty", "not_empty"):
        actual = values.get(ref)
        if actual is not None and not isinstance(actual, (str, list, dict)):
            error(key, "判空条件须使用文本、列表或对象", "WORKFLOW_VALUE", field=field)
        return (not bool(actual)) == (op == "empty")
    actual = resolve(values, ref, key)
    wanted = resolve(values, test["compare_ref"], key) if "compare_ref" in test else test["match"]
    if op in ("equals", "not_equals"):
        return equal(wanted, actual, nested=not legacy) == (op == "equals")
    if legacy:
        return isinstance(actual, str) and wanted in actual
    if op in CONTAINS and isinstance(actual, list):
        return any(equal(wanted, item) for item in actual) == (op == "contains")
    if isinstance(actual, str) and isinstance(wanted, str):
        if op in CONTAINS:
            return (wanted in actual) == (op == "contains")
        if op in TEXT:
            return actual.startswith(wanted) if op == "starts_with" else actual.endswith(wanted)
    if op in ORDERED and matches_type(actual, "number") and matches_type(wanted, "number"):
        return {"gt": actual > wanted, "gte": actual >= wanted, "lt": actual < wanted, "lte": actual <= wanted}[op]
    error(key, "条件比较值与输入类型不匹配", "WORKFLOW_VALUE", field=field)


def select(config, values, key, progress):
    from .workflow_values import error

    checks = []
    for case in config["cases"]:
        tested = []
        logic = case.get("logic", "and")
        for index, test in enumerate(rules(case)):
            ref = test.get("source", config.get("source"))
            field = f"cases.{case['id']}.{index}"
            matched = check(test, ref, values, key, field, legacy="conditions" not in case)
            tested.append({"condition": index + 1, "operation": test["operation"], "matched": matched})
            if matched == (logic == "or"):
                break
        matched = any(item["matched"] for item in tested) if logic == "or" else all(item["matched"] for item in tested)
        checks.append({"case": case["id"], "label": case["label"], "logic": logic, "matched": matched, "conditions": tested})
        if matched:
            progress.emit("branch_evaluation", step=key, checks=checks, selected=case["id"])
            return case["id"]
    selected = "default" if config["fallback"] else None
    progress.emit("branch_evaluation", step=key, checks=checks, selected=selected)
    if selected is None:
        error(key, "没有匹配的出口，请补充规则或启用默认出口", "WORKFLOW_NO_MATCH")
    return selected
