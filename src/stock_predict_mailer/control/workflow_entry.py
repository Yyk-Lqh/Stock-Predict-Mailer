"""Shared entry rules for manual, scheduled and HTTP-triggered workflows."""

from .memory import LOCAL_KNOWLEDGE_OWNER


def config(graph, kind):
    for node in graph["nodes"]:
        data = node["data"]
        if data["type"] == "input":
            return data.get("config", {}).get(kind)
    return None


def kind(graph):
    return next((name for name in ("schedule", "webhook", "integration") if config(graph, name) is not None), "manual")


def knowledge_owner(owner, entry, *, default):
    return owner if entry.get("knowledge_scope", default) == "private" else LOCAL_KNOWLEDGE_OWNER
