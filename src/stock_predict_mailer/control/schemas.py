"""Closed configuration schemas. Capabilities are explicit, not guessed from names."""
from __future__ import annotations

import math
from typing import Literal
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, Field, model_validator

from .execution import DEFAULT_EFFORT, PRESETS, Effort
from .models import WORKFLOW_CAPABILITIES, WORKFLOW_PARAMETERS, valid_workflow_parameter
from .ollama_models import PROBE_CAPABILITIES, loopback_url

ROLES = ("main", "prediction", "risk", "advice")
PARAMETERS = {*WORKFLOW_PARAMETERS, "response_format", "seed"}


def endpoint(value):
    try:
        p = urlsplit(value)
        if p.username or p.password or p.query or p.fragment or not p.hostname:
            raise ValueError()
        if p.scheme != "https" and not (p.scheme == "http" and p.hostname in ("localhost", "127.0.0.1", "::1")):
            raise ValueError()
        _ = p.port
    except ValueError:
        raise ValueError("地址须为 HTTPS 或本机 HTTP，且不能内嵌凭据/query/fragment") from None
    return value.rstrip("/")


class Closed(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False, str_strip_whitespace=True)


class PriorityPricing(Closed):
    input_usd_per_million: float = Field(ge=0, le=100000)
    output_usd_per_million: float = Field(ge=0, le=100000)


class ModelProfile(Closed):
    reasoning_effort_map: dict[Effort, str] = Field(default_factory=dict)
    name: str = Field(min_length=1, max_length=100)
    provider: Literal["mock", "openai_compatible", "ollama"] = "mock"
    base_url: str = "https://api.openai.com/v1"
    model: str = Field(default="mock-analysis", min_length=1, max_length=200)
    timeout_seconds: int = Field(default=20, ge=1, le=120)
    retries: int = Field(default=1, ge=0, le=3)
    supported_parameters: list[str] = Field(default_factory=lambda: ["temperature", "max_tokens", "response_format"])
    workflow_capabilities: list[str] = Field(default_factory=list)
    temperature_min: float = Field(default=0.0, ge=0, le=2)
    temperature_max: float = Field(default=2.0, ge=0, le=2)
    parameters: dict = Field(default_factory=lambda: {"max_tokens": 512})
    input_usd_per_million: float | None = Field(default=None, ge=0, le=100000)
    output_usd_per_million: float | None = Field(default=None, ge=0, le=100000)
    priority_pricing: PriorityPricing | None = None
    enabled: bool = True

    @model_validator(mode="after")
    def compatible(self):
        self.base_url = loopback_url(self.base_url) if self.provider == "ollama" else endpoint(self.base_url)
        if self.provider == "ollama":
            if set(self.workflow_capabilities) - PROBE_CAPABILITIES:
                raise ValueError("当前 Ollama 路径无法验证声明的模型能力")
            if self.input_usd_per_million is None:
                self.input_usd_per_million = 0.0
            if self.output_usd_per_million is None:
                self.output_usd_per_million = 0.0
        if self.priority_pricing and (
                self.provider != "openai_compatible" or self.input_usd_per_million is None or self.output_usd_per_million is None
                or self.priority_pricing.input_usd_per_million < self.input_usd_per_million
                or self.priority_pricing.output_usd_per_million < self.output_usd_per_million):
            raise ValueError("优先处理须有常规报价，优先档输入及输出单价分别不得低于常规单价")
        if set(self.reasoning_effort_map) - PRESETS.keys() or any(
            v not in ("none", "minimal", "low", "medium", "high", "xhigh", "max") for v in self.reasoning_effort_map.values()
        ):
            raise ValueError("推理强度映射无效")
        if set(self.supported_parameters) - PARAMETERS or set(self.parameters) - set(self.supported_parameters):
            raise ValueError("生成参数不在模型声明的支持范围内")
        if (set(self.workflow_capabilities) - set(WORKFLOW_CAPABILITIES)
                or "stream_usage" in self.workflow_capabilities and "stream" not in self.workflow_capabilities
                or self.provider == "mock" and self.workflow_capabilities):
            raise ValueError("工作流模型能力声明无效")
        if self.temperature_min > self.temperature_max:
            raise ValueError("温度范围无效")
        if "max_tokens" in self.parameters and "max_completion_tokens" in self.parameters:
            raise ValueError("不能同时设置两种 token 上限")
        if not any(k in self.parameters for k in ("max_tokens", "max_completion_tokens")):
            raise ValueError("必须设置模型支持的输出 token 上限")
        for k, v in self.parameters.items():
            if k == "response_format":
                if v not in ({"type": "json_object"},):
                    raise ValueError("仅支持 json_object 响应格式")
            elif k in ("stop", "enable_thinking", "reasoning_effort", "enable_search"):
                if not valid_workflow_parameter(k, v):
                    raise ValueError(f"{k} 的生成参数无效")
            elif k in ("max_tokens", "max_completion_tokens", "seed"):
                if type(v) is not int or not 0 <= v <= 32768 or (k != "seed" and v == 0):
                    raise ValueError("无效整数生成参数")
            elif type(v) not in (int, float) or not math.isfinite(v):
                raise ValueError("生成参数必须为有限数值")
            elif k == "temperature" and not self.temperature_min <= v <= self.temperature_max:
                raise ValueError("temperature 超出声明范围")
            elif k == "top_p" and not 0 <= v <= 1:
                raise ValueError("top_p 必须在 0..1")
            elif k in ("presence_penalty", "frequency_penalty") and not -2 <= v <= 2:
                raise ValueError("penalty 必须在 -2..2")
        return self


class MCPProfile(Closed):
    name: str = Field(min_length=1, max_length=100)
    transport: Literal["stdio", "streamable_http"] = "streamable_http"
    url: str = "http://127.0.0.1:8766/mcp"
    command: str = ""
    args: list[str] = Field(default_factory=list, max_length=30)
    enabled: bool = True
    timeout_seconds: int = Field(default=15, ge=1, le=120)
    allowed_tools: list[str] = Field(default_factory=list, max_length=50)
    allowed_resources: list[str] = Field(default_factory=list, max_length=50)
    effects: dict[str, Literal["read", "email", "deny"]] = Field(default_factory=dict)

    @model_validator(mode="after")
    def connection(self):
        if self.transport == "streamable_http":
            self.url = endpoint(self.url)
        elif not self.command.strip() or any(c in self.command for c in "\r\n"):
            raise ValueError("stdio 必须配置启动命令，不使用 shell")
        if any(not isinstance(v, str) or len(v) > 2000 for v in self.args):
            raise ValueError("无效启动参数")
        return self


class AgentEndpoint(Closed):
    name: str = Field(min_length=1, max_length=100)
    url: str
    enabled: bool = True
    timeout_seconds: int = Field(default=20, ge=1, le=120)
    cost_ceiling_usd: float = Field(default=0.01, ge=0, le=100)

    @model_validator(mode="after")
    def address(self):
        self.url = endpoint(self.url)
        return self


class RoleConfig(Closed):
    model_id: str | None = None
    endpoint_id: str | None = None
    temperature: float | None = Field(default=None, ge=0, le=2)
    tools: list[str] = Field(default_factory=list)
    # A2A 知识检索的一级域白名单（logical 第一段）。空表示禁止该角色读取任何资料。
    knowledge_domains: list[str] = Field(default_factory=list, max_length=8)

    @model_validator(mode="after")
    def scopes(self):
        cleaned = []
        for domain in self.knowledge_domains:
            if not isinstance(domain, str) or not 1 <= len(domain.strip()) <= 20 or "/" in domain:
                raise ValueError("资料域须为一级域名，不含 /，长度 1–20")
            if domain.strip() not in cleaned:
                cleaned.append(domain.strip())
        self.knowledge_domains = cleaned
        return self


class Limits(Closed):
    max_subagents: int = Field(default=3, ge=0, le=3)
    max_depth: int = Field(default=1, ge=0, le=3)
    max_calls: int = Field(default=8, ge=1, le=50)
    timeout_seconds: int = Field(default=90, ge=1, le=600)
    child_timeout_seconds: int = Field(default=20, ge=1, le=120)
    budget_usd: float = Field(default=0.1, ge=0, le=100)


class MailPolicy(Closed):
    chart_delivery: Literal["inline", "attachment"] = "inline"
    transport: Literal["file", "smtp", "mcp"] = "file"
    sender: str = "research@example.invalid"
    recipient_allowlist: list[str] = Field(default_factory=list)
    allow_synthetic: bool = False
    mcp_server_id: str | None = None
    mcp_tool: str | None = None
    host: str = ""
    port: int = Field(default=587, ge=1, le=65535)
    tls: Literal["starttls", "ssl"] = "starttls"
    user_env: str = "SMTP_USER"
    password_env: str = "SMTP_PASSWORD"


class Settings(Closed):
    default_reasoning_effort: Effort = DEFAULT_EFFORT
    default_model_id: str | None = None
    global_temperature: float = Field(default=0.2, ge=0, le=2)
    agents: dict[str, RoleConfig] = Field(default_factory=lambda: {r: RoleConfig() for r in ROLES})
    limits: Limits = Field(default_factory=Limits)
    mail: MailPolicy = Field(default_factory=MailPolicy)

    @model_validator(mode="after")
    def roles(self):
        if self.mail.transport == "mcp" and self.mail.chart_delivery == "attachment":
            raise ValueError("当前 MCP 邮件工具契约支持 HTML 内嵌图表")
        if set(self.agents) != set(ROLES):
            raise ValueError("必须配置 main/prediction/risk/advice 四个角色")
        return self
