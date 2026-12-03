"""GitHub repository subscriptions using GitHub's native signed payload."""

import re
from urllib.parse import quote

from ..agent_service.contracts import ServiceError, decode, instant, utcnow
from . import workflow_entry
from .workflow_webhook import IDENT, WorkflowWebhook, denied, valid_utf8_text

BODY_LIMIT = 1024 * 1024
REPOSITORY = re.compile(r"[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*/[A-Za-z0-9_.-]{1,100}")
SHA = re.compile(r"[a-f0-9]{40}")
EVENTS = ("push", "release")


def validate(config):
    if (not isinstance(config, dict) or set(config) - {"provider", "repository", "branch", "knowledge_scope",
                                                      "event", "include_prereleases"}
            or config.get("provider") != "github" or config.get("knowledge_scope", "private") not in ("local", "private")
            or not isinstance(config.get("repository"), str) or len(config["repository"]) > 140
            or not REPOSITORY.fullmatch(config["repository"])):
        raise ServiceError("INVALID_WORKFLOW", "GitHub 订阅需要 owner/repository 格式的仓库及有效资料范围")
    event = config.get("event", "push")
    if event not in EVENTS:
        raise ServiceError("INVALID_WORKFLOW", "请选择分支推送或 Release 发布")
    branch = config.get("branch", "")
    if not isinstance(branch, str) or len(branch) > 240 or re.search(r"[\s\x00-\x1f\x7f]", branch) or branch.startswith("refs/"):
        raise ServiceError("INVALID_WORKFLOW", "分支填写名称，例如 main 或 release/v1")
    if event == "release" and branch:
        raise ServiceError("INVALID_WORKFLOW", "分支筛选仅适用于推送事件")
    if "include_prereleases" in config and (event != "release" or type(config["include_prereleases"]) is not bool):
        raise ServiceError("INVALID_WORKFLOW", "包含预发布仅适用于 Release 发布")


def repository(raw):
    item = raw.get("repository") if isinstance(raw, dict) else None
    if (not isinstance(item, dict) or type(item.get("id")) is not int or not 0 < item["id"] < 2**63
            or not isinstance(item.get("full_name"), str) or len(item["full_name"]) > 140 or not REPOSITORY.fullmatch(item["full_name"])):
        raise ServiceError("INVALID_INPUT", "GitHub 投递缺少有效的仓库信息")
    return item["id"], item["full_name"].lower()


def push_fields(raw, config):
    ref = raw.get("ref")
    changes = ("created", "deleted", "forced")
    if (not valid_utf8_text(ref) or not 1 <= len(ref) <= 255
            or any(not isinstance(raw.get(key), str) or not SHA.fullmatch(raw[key]) for key in ("before", "after"))
            or any(type(raw.get(key)) is not bool for key in changes)):
        raise ServiceError("INVALID_INPUT", "GitHub push 投递的分支、提交 SHA 或变更标记无效")
    branch = ref.removeprefix("refs/heads/")
    if branch == ref or not branch or config.get("branch") and config["branch"] != branch:
        return None
    return {"ref": ref, "branch": branch, **{key: raw[key] for key in ("before", "after", *changes)}}


def release_fields(raw, config, repo):
    if raw.get("action") != "published":
        return None
    release = raw.get("release")
    if (not isinstance(release, dict) or type(release.get("id")) is not int or not 0 < release["id"] < 2**63
            or type(release.get("draft")) is not bool or type(release.get("prerelease")) is not bool):
        raise ServiceError("INVALID_INPUT", "GitHub Release 发布投递缺少版本 ID、草稿或预发布标记")
    if release["draft"] or release["prerelease"] and not config.get("include_prereleases"):
        return None
    tag, name = release.get("tag_name"), release.get("name")
    if (not valid_utf8_text(tag) or not 1 <= len(tag) <= 240 or tag in (".", "..") or re.search(r"[\s\x00-\x1f\x7f]", tag)
            or name is not None and (not valid_utf8_text(name) or len(name) > 512)):
        raise ServiceError("INVALID_INPUT", "GitHub Release 发布投递的标签或名称无效")
    try:
        published = instant(release.get("published_at")).isoformat()
    except ServiceError:
        raise ServiceError("INVALID_INPUT", "GitHub Release 发布投递需要有效的发布时间") from None
    return {"action": "published", "release_id": release["id"], "tag": tag, "name": name or tag,
            "prerelease": release["prerelease"], "published_at": published,
            "url": f"https://github.com/{repo}/releases/tag/{quote(tag, safe='')}"}


class GitHubIntegration(WorkflowWebhook):
    kind = "integration"
    table = "workflow_integrations"
    path = "/api/workflow-integrations/github/"
    dedupe_content = True

    def status(self, owner, flow_id):
        with self.engine.lock:
            value = super().status(owner, flow_id)
            if value.get("path"):
                with self.store.db() as con:
                    received, = con.execute("SELECT verified_at FROM workflow_integrations WHERE owner=? AND flow=?",
                                            (owner, flow_id)).fetchone()
                current = self.chat.get(owner, flow_id, value["revision"])
                config = workflow_entry.config(current["graph"], self.kind)
                value.update(verified_at=received, repository=config["repository"], event=config.get("event", "push"),
                             branch=config.get("branch", ""), include_prereleases=config.get("include_prereleases", False))
            return value

    def reset_verification(self, con, owner, flow_id):
        con.execute("UPDATE workflow_integrations SET verified_at=NULL WHERE owner=? AND flow=?", (owner, flow_id))

    def should_rotate(self, owner, flow, previous_revision):
        if previous_revision == flow["revision"]:
            return False
        previous = self.chat.get(owner, flow["id"], previous_revision)
        old = workflow_entry.config(previous["graph"], self.kind)
        new = workflow_entry.config(flow["graph"], self.kind)
        return old["repository"].lower() != new["repository"].lower()

    def observe_delivery(self, owner, flow_id, revision):
        with self.store.db() as con:
            con.execute("UPDATE workflow_integrations SET verified_at=? WHERE owner=? AND flow=? AND revision=? AND enabled=1",
                        (utcnow().isoformat(), owner, flow_id, revision))

    def receive(self, endpoint, event_type, event, signature, raw):
        if not IDENT.fullmatch(event):
            raise denied()
        with self.engine.lock:
            hook = self.authenticate(endpoint, signature, raw)
            if event_type not in ("ping", *EVENTS):
                return {"status": "ignored"}
            data = decode(raw, max_bytes=BODY_LIMIT)
            _, name = repository(data)
            owner, flow_id, revision = hook
            config = workflow_entry.config(self.chat.get(owner, flow_id, revision)["graph"], self.kind)
            if name != config["repository"].lower():
                return {"status": "ignored"}
            if event_type == "ping":
                subscription = data.get("hook")
                valid = (isinstance(subscription, dict) and isinstance(subscription.get("events"), list)
                         and config.get("event", "push") in subscription["events"])
                if not valid or not isinstance(data.get("zen"), str):
                    return {"status": "ignored"}
                self.observe_delivery(owner, flow_id, revision)
                return {"status": "verified"}
            return self.deliver(hook, endpoint, event, raw, data, event_type=event_type)

    def delivery_request(self, flow, raw, *, event_type=None):
        config = workflow_entry.config(flow["graph"], self.kind)
        if config is None:
            raise ServiceError("INVALID_WORKFLOW", "需要保存 GitHub 订阅版本")
        rid, name = repository(raw)
        expected = config.get("event", "push")
        if name != config["repository"].lower() or event_type is not None and event_type != expected:
            return None, {}
        fields = push_fields(raw, config) if expected == "push" else release_fields(raw, config, name)
        if fields is None:
            return None, {}
        event = {"provider": "github", "type": expected, "repository": name, "repository_id": rid, **fields}
        caption = fields["branch"] if expected == "push" else fields["tag"]
        return {"message": f"GitHub {expected} {name} · {caption}", "parameters": {}}, {"event": event}

    def test_request(self, flow, raw):
        request, details = self.delivery_request(flow, raw)
        if request is None:
            raise ServiceError("INVALID_INPUT", "测试事件不符合当前仓库、事件类型或筛选配置")
        return request, details
