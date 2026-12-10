"""Read-only MCP snapshots from a user-supplied local JSON file."""
from __future__ import annotations

import argparse
from datetime import timedelta
from pathlib import Path
from typing import Annotated, Literal

from mcp.server.fastmcp import FastMCP
from mcp.types import ToolAnnotations
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, StrictBool, ValidationError, model_validator

from stock_predict_mailer.agent_service.contracts import utcnow
from stock_predict_mailer.cli_io import utf8_console

MAX_BYTES = 1024 * 1024
FRESHNESS = timedelta(hours=24)
Symbol = Annotated[str, Field(pattern=r"^[A-Za-z0-9][A-Za-z0-9.-]{0,31}$")]
Currency = Annotated[str, Field(pattern=r"^[A-Z]{3}$")]


class StrictObject(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class Snapshot(StrictObject):
    symbol: Symbol
    observed_at: AwareDatetime
    available_at: AwareDatetime
    source: Annotated[str, Field(min_length=1, max_length=160, pattern=r"\S")]
    currency: Currency

    @model_validator(mode="after")
    def check_time(self):
        if self.observed_at > self.available_at:
            raise ValueError("available_at 必须等于或晚于 observed_at")
        return self


class Quote(Snapshot):
    close: Annotated[float, Field(strict=True, gt=0)]
    volume: Annotated[int, Field(strict=True, ge=0)]


class Filing(Snapshot):
    period: Annotated[str, Field(pattern=r"^[0-9]{4}Q[1-4]$")]
    revenue: Annotated[float, Field(strict=True, ge=0)]
    net_income: Annotated[float, Field(strict=True)]


class Dataset(StrictObject):
    namespace: Annotated[str, Field(pattern=r"^[a-z][a-z0-9_.-]{0,31}$")]
    synthetic: StrictBool
    quotes: Annotated[list[Quote], Field(max_length=2000)]
    filings: Annotated[list[Filing], Field(max_length=2000)]


class Fact(BaseModel):
    id: str
    name: str
    value: int | float
    unit: str
    source: str
    observed_at: AwareDatetime
    available_at: AwareDatetime


class ContextResult(BaseModel):
    schema_version: Literal["1"] = "1"
    context_id: str
    subject: str
    facts: list[Fact]
    synthetic: bool


def demo_data():
    now = utcnow()
    asset = {"symbol": "DEMO.SZ", "observed_at": now - timedelta(hours=1), "available_at": now - timedelta(minutes=55), "currency": "CNY"}
    return Dataset(namespace="demo", synthetic=True,
                   quotes=[Quote(**asset, source="本地合成行情示例", close=103.25, volume=250000)],
                   filings=[Filing(**asset, source="本地合成财报示例", period=f"{now.year - 1}Q4", revenue=1200000, net_income=150000)])


def load_data(path):
    with path.open("rb") as stream:
        data = stream.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise ValueError("资料文件超过 1 MiB")
    return Dataset.model_validate_json(data, strict=True)


def _latest(rows, subject, as_of):
    now = utcnow()
    if as_of > now:
        raise ValueError("as_of 不得晚于当前时间")
    return max((row for row in rows if row.symbol.casefold() == subject.casefold()
                and row.observed_at >= now - FRESHNESS and row.available_at <= as_of),
               key=lambda row: (row.observed_at, row.available_at), default=None)


def _result(dataset, kind, subject, snapshot, fields):
    prefix = f"local-finance.{dataset.namespace}.{kind}"
    facts = [Fact(id=f"{prefix}.{key}", name=label, value=getattr(snapshot, key), unit=unit,
                  source=snapshot.source, observed_at=snapshot.observed_at, available_at=snapshot.available_at)
             for key, label, unit in fields] if snapshot else []
    return ContextResult(context_id=prefix, subject=subject, facts=facts, synthetic=dataset.synthetic)


def build(dataset, port=8769):
    server = FastMCP("local-finance-context", host="127.0.0.1", port=port, log_level="WARNING", json_response=True, stateless_http=True)

    @server.tool(title="价格与成交量快照", description="读取本地资料中本轮标的在截止时间前已可用的收盘价与成交量。",
                 annotations=ToolAnnotations(readOnlyHint=True))
    def quote_snapshot(subject: Symbol, as_of: AwareDatetime) -> ContextResult:
        quote = _latest(dataset.quotes, subject, as_of)
        fields = [("close", "收盘价", quote.currency), ("volume", "成交量", "股")] if quote else []
        return _result(dataset, "quote", subject, quote, fields)

    @server.tool(title="财报披露快照", description="读取本地资料中本轮标的在截止时间前已披露的营收和净利润。",
                 annotations=ToolAnnotations(readOnlyHint=True))
    def filing_snapshot(subject: Symbol, as_of: AwareDatetime) -> ContextResult:
        filing = _latest(dataset.filings, subject, as_of)
        fields = [("revenue", f"{filing.period} 营业收入", filing.currency),
                  ("net_income", f"{filing.period} 净利润", filing.currency)] if filing else []
        return _result(dataset, "filing", subject, filing, fields)

    return server


def main(argv=None):
    utf8_console()
    parser = argparse.ArgumentParser(description="本地金融资料 MCP（只读）")
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--demo", action="store_true", help="加载明确标为合成的示例资料")
    source.add_argument("--data", type=Path, help="本地 UTF-8 JSON 资料文件")
    parser.add_argument("--http", action="store_true", help="使用本机 Streamable HTTP，默认 stdio")
    parser.add_argument("--port", type=int, default=8769)
    args = parser.parse_args(argv)
    if not 1 <= args.port <= 65535:
        parser.error("端口须为 1–65535")
    try:
        dataset = demo_data() if args.demo else load_data(args.data)
    except ValidationError as exc:
        parser.error(f"资料格式无效：{exc.errors(include_input=False, include_context=False, include_url=False)}")
    except (ValueError, OSError) as exc:
        parser.error(f"读取资料失败：{exc}")
    build(dataset, args.port).run(transport="streamable-http" if args.http else "stdio")


if __name__ == "__main__":
    main()
