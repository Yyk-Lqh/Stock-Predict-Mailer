"""Declared variables and staged writes for one workflow conversation turn."""
from __future__ import annotations

from dataclasses import dataclass, field

from ..agent_service.contracts import ServiceError


def declarations(config, key):
    from . import workflow_values as values

    raw = config.get("session_variables", [])
    if not isinstance(raw, list) or any(not isinstance(item, dict) or set(item) != {"name", "type", "default"} for item in raw):
        values.error(key, "会话变量需要名称、类型和默认值", field="session_variables")
    try:
        declared = values.fields({"fields": [{**item, "required": True} for item in raw]}, key)
    except ServiceError as exc:
        values.error(key, exc.message.removeprefix(key + " · "), field="session_variables")
    names = {"value", "message", *(item["name"] for item in config["fields"])}
    if any(item["name"] in names for item in declared):
        values.error(key, "会话变量名不能与入口字段或保留端口重名", field="session_variables")
    if declared and {"schedule", "webhook", "integration"} & config.keys():
        values.error(key, "会话变量需要手动入口", field="session_variables")
    return {item["name"]: item for item in declared}


def conversation_assignment(config):
    return config.get("scope") == "conversation"


def assignments(config):
    return config.get("assignments", (config,))


@dataclass
class Turn:
    declared: dict
    initial: dict
    revision: int | None
    protected: set
    changes: dict = field(default_factory=dict)

    def mask(self, value, node=None):
        return {name: "（会话变量）" if (name if node is None else node + "." + name) in self.protected else item
                for name, item in value.items()}

    def assign(self, node, config, value):
        name = config["name"]
        operation = config.get("operation", "overwrite")
        self.changes[name] = {"node": node, "operation": operation, "type": config["value_type"], "value": value}

    def snapshot(self):
        return {"initial": self.initial, "revision": self.revision, "changes": self.changes}


def open_turn(memory, workflow, request, resume):
    nodes = workflow["graph"]["nodes"]
    entry = next(node for node in nodes if node["data"]["type"] == "input")
    declared = declarations(entry["data"]["config"], entry["id"])
    if not declared:
        return None
    protected = {entry["id"] + "." + name for name in declared}
    for node in nodes:
        config = node["data"]["config"]
        if node["data"]["type"] == "assign":
            protected.update(node["id"] + "." + row["name"] for row in assignments(config) if conversation_assignment(row))
    if resume:
        if not (snapshot := resume["runner"].get("session_variables")):
            raise ServiceError("WORKFLOW_CHECKPOINT_INVALID", "会话变量检查点无法读取")
        return Turn(declared, snapshot["initial"], snapshot["revision"], protected, snapshot["changes"])
    ref, cid = workflow.get("flow"), request.get("conversation_id")
    persisted = (ref and cid and not workflow.get("debug") and ref.get("entry") != "canvas" and not ref.get("trigger"))
    revision, stored = memory.read_workflow_variables(request["_owner"], cid, ref["id"]) if persisted else (None, {})
    initial = {}
    for name, item in declared.items():
        previous = stored.get(name)
        initial[name] = previous["value"] if previous and previous["type"] == item["type"] else item["default"]
    return Turn(declared, initial, revision, protected)
