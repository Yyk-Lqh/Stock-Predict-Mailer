"""Mail delivery authorized by a workflow owner's two form submissions."""
from ..agent_service.contracts import ServiceError
from ..delivery import address
from . import workflow_entry

CONFIRM = "mail_confirm"
RECIPIENT = "mail_recipient"
DIALOGS = (CONFIRM, RECIPIENT)


def saved_receipt(result, workflow):
    if result.get("mail"):
        return result["mail"]
    graph = (workflow or {}).get("graph") or {}
    delivery_nodes = {node["id"] for node in graph.get("nodes", []) if node["data"].get("type") == "delivery"}
    return next((item["receipt"] for item in result.get("workflow_outputs", [])
                 if item.get("node") in delivery_nodes and isinstance(item.get("receipt"), dict)), None)


def is_control(node):
    return node["type"] == "delivery" or node["type"] == "human" and node["config"].get("dialog") in DIALOGS


def validate_form(config, fields, key):
    from .workflow_values import error

    kind = config["dialog"]
    actions = {item["id"] for item in config.get("actions", [])}
    if (kind not in DIALOGS or actions != {"send", "skip"} or
            (kind == CONFIRM and fields) or (kind == RECIPIENT and
             (len(fields) != 1 or fields[0]["name"] != "recipient" or fields[0]["type"] != "text"
              or not fields[0]["required"] or "default" in fields[0]))):
        error(key, "邮件表单须提供发送、跳过操作及对应的收件地址字段", field="dialog")


def validate_graph(graph, debug):
    from .workflow_values import error

    controls = [(node["id"], node["data"]) for node in graph["nodes"] if is_control(node["data"])]
    if not controls:
        return
    key = controls[-1][0]
    if debug or workflow_entry.kind(graph) != "manual":
        error(key, "邮件交付需要在手动流程中等待运行所有者确认，不能通过单节点调试发送")
    forms = {node["config"].get("dialog", node["type"]): key for key, node in controls}
    if len(controls) != 3 or set(forms) != {*DIALOGS, "delivery"}:
        error(key, "邮件交付需要一个发送确认和一个收件人表单")
    for source, target in ((CONFIRM, RECIPIENT), (RECIPIENT, "delivery")):
        incoming = [(edge["source"], edge.get("output", "value")) for edge in graph["edges"] if edge["target"] == forms[target]]
        outbound = [edge for edge in graph["edges"] if edge["source"] == forms[source]]
        if incoming != [(forms[source], "send")] or len(outbound) != 1:
            error(forms[target], "此节点须仅连接上一步人工表单的发送出口")
    delivery = next(node for node in graph["nodes"] if node["id"] == forms["delivery"])["data"]["config"]
    if delivery.get("recipient") != forms[RECIPIENT] + ".recipient":
        error(forms["delivery"], "收件邮箱须来自上一步人工填写的地址", field="recipient")


def recipient_for(value, policy):
    try:
        if not isinstance(value, str) or len(value.strip()) > 254:
            raise ValueError
        recipient = address(value.strip())
    except ValueError:
        raise ServiceError("INVALID_INPUT", "请输入一个有效的收件邮箱地址") from None
    if recipient not in policy["recipient_allowlist"]:
        raise ServiceError("PERMISSION_DENIED", "该邮箱未获授权，请填写已在邮件设置中授权的地址")
    return recipient


async def send(engine, values, config, request, budget, progress, key):
    from .workflow_values import resolve

    recipient = resolve(values, config["recipient"], key)
    reply = resolve(values, config["source"], key)
    text = f"本轮问题\n{request['message']}\n\n研究回答\n{reply}"
    with engine.store.db() as con:
        synthetic = con.execute("""SELECT 1 FROM task_events WHERE task_id=?
            AND json_extract(body,'$.kind')='model' AND json_extract(body,'$.provider')='mock' LIMIT 1""",
                                (progress.tid,)).fetchone() is not None
    try:
        receipt = await engine.notify_workflow(progress.tid, recipient, text, synthetic, budget, progress, step=key)
    except ServiceError as exc:
        receipt = {"status": "uncertain" if exc.code == "MAIL_UNCERTAIN" else "failed", "error": exc.code}
        message = exc.message
    except (OSError, RuntimeError):
        receipt = {"status": "failed", "error": "MAIL_UNAVAILABLE"}
        message = "邮件投递服务暂不可用，请检查邮件服务和发件队列。"
    else:
        message = {"submitted": "邮件已提交给邮件服务。", "simulated": "邮件已在本机生成模拟投递记录。",
                   "uncertain": "邮件投递结果待确认。", "retry": "邮件发送暂时失败。",
                   "not_due": "邮件尚未到达重试时间。"}.get(receipt["status"], "邮件发送失败，请检查邮件设置。")
    progress.emit("mail", step=key, status=receipt["status"], label=message, **({"code": receipt["error"]} if receipt.get("error") else {}))
    return {"value": message, "receipt": receipt}
