"""Compile a bounded Python main function into the workflow expression interpreter."""
from __future__ import annotations

import ast
import keyword

from ..agent_service.contracts import ServiceError
from . import workflow_expression


def compile_program(text, bindings, key):
    def invalid(message):
        return ServiceError("INVALID_WORKFLOW", f"{key} · {message}")

    if not isinstance(text, str) or not text.strip() or len(text) > 4000:
        raise invalid("代码须为 1 至 4000 字")
    try:
        module = ast.parse(text.strip(), mode="exec")
    except (SyntaxError, ValueError, RecursionError) as exc:
        line = getattr(exc, "lineno", None)
        raise invalid(f"Python3 语法无效（第 {line} 行）" if line else "Python3 语法无效") from None
    if len(module.body) != 1 or not isinstance(module.body[0], ast.FunctionDef):
        raise invalid("代码必须定义一个 main 函数")
    function = module.body[0]
    args = function.args
    parameters = [item.arg for item in args.args]
    if (function.name != "main" or function.decorator_list or args.posonlyargs or args.kwonlyargs
            or args.vararg or args.kwarg or args.defaults or args.kw_defaults or set(parameters) != set(bindings)
            or any(keyword.iskeyword(name) for name in bindings)):
        raise invalid("main 的参数名必须与输入变量一致，且不能使用默认参数或装饰器")
    for annotation in [function.returns, *(arg.annotation for arg in args.args)]:
        if annotation is not None and not (isinstance(annotation, ast.Name)
                                           and annotation.id in ("str", "int", "float", "bool", "dict", "list", "object")):
            raise invalid("仅支持常见的 JSON 类型标注")
    body = function.body
    if not 1 <= len(body) <= 16 or not isinstance(body[-1], ast.Return) or body[-1].value is None:
        raise invalid("main 最多包含 16 条语句，最后须 return 一个对象")
    names, assignments = set(parameters), []
    for statement in body[:-1]:
        if (not isinstance(statement, ast.Assign) or len(statement.targets) != 1
                or not isinstance(statement.targets[0], ast.Name)):
            raise invalid(f"第 {statement.lineno} 行只允许给局部变量赋值")
        name = statement.targets[0].id
        compiled = workflow_expression.compile_expression(ast.unparse(statement.value), names, key, f"第 {statement.lineno} 行")
        assignments.append((name, compiled))
        names.add(name)
    returned = workflow_expression.compile_expression(ast.unparse(body[-1].value), names, key, f"第 {body[-1].lineno} 行")
    return assignments, returned


def evaluate(compiled, inputs, key, budget):
    assignments, returned = compiled
    names = dict(inputs)
    for name, expression in assignments:
        budget.check()
        names[name] = workflow_expression.evaluate(expression, names, key)
    budget.check()
    return workflow_expression.evaluate(returned, names, key)
