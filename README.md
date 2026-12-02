# Stock-Predict-Mailer

**A local workbench for stock research, forecast evaluation, and evidence-linked reports.**

English · [简体中文](README.zh-CN.md)

[![CI](https://github.com/Yyk-Lqh/Stock-Predict-Mailer/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Yyk-Lqh/Stock-Predict-Mailer/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/tag/Yyk-Lqh/Stock-Predict-Mailer?label=release&color=2563eb)](https://github.com/Yyk-Lqh/Stock-Predict-Mailer/tags)
[![Python 3.11+](https://img.shields.io/badge/Python-3.11%2B-3776AB?logo=python&logoColor=white)](pyproject.toml)
[![MIT license](https://img.shields.io/badge/License-MIT-22c55e)](LICENSE)

Run the sample from the CLI or open the console to ask stock questions, configure a workflow, and review its evidence and execution history. The project runs as a single-user service on the local loopback interface.

[Quick start](#quick-start) · [Professional workflows](#professional-workflows) · [Runtime flow](#runtime-flow) · [Capabilities](#capabilities) · [Project status](#project-status) · [Development](#development) · [Documentation](#documentation)

## Quick start

### 1. Install

Install Git, Python 3.11 or later, and [uv](https://docs.astral.sh/uv/getting-started/installation/).

```shell
git clone https://github.com/Yyk-Lqh/Stock-Predict-Mailer.git
cd Stock-Predict-Mailer
uv sync --locked
```

### 2. Open the console

```shell
uv run stock-predict-mailer --config config/agent-example.toml console --port 8767
```

Open [127.0.0.1:8767](http://127.0.0.1:8767). Add a model in Settings and select a default model to run model-driven workflows. Keep the workspace path and encryption key together when moving an existing workspace. A console launched without `STOCK_PREDICT_MAILER_MASTER_KEY` uses a separate development database and local key. [Console guide](docs/control-console.md)

### 3. Try the offline CLI demo

```shell
uv run stock-predict-mailer --config config/agent-example.toml run --send
```

The sample uses synthetic forecasts, deterministic analysis, and file delivery. It can run offline after installation. The command prints the analysis status, report path, and mail ID. A `simulated` receipt corresponds to a local `.eml` under `data/agent-local/sent/`. Omit `--send` to generate the report and enqueue delivery.

## Professional workflows

In the console, switch to **专业**, open **流程目录**, and select **在对话中使用** on a template. You can also open the graph and save a copy for editing.

| Built-in template | Use it to |
| --- | --- |
| **系统分析流程** · System analysis | Validate an upstream forecast, gather evidence, produce a report, and optionally archive or deliver it. |
| **股票问答 Agent** · Stock Q&A | Ask about a Shanghai or Shenzhen ticker and request a chart of its recent daily closes. |
| **股票综合研究** · Stock research | Route a question to market analysis, document review, combined research, or a concept explanation. The workflow can use processed documents and knowledge sources, ask for human confirmation, and offer email delivery. |

Try asking the Stock Q&A template in Chinese, for example `600519.SH 近期收盘价走势如何？请画走势图。` The chart shows observed daily closes from the configured market source. Any discussion of a future session is a conditional interpretation of the evidence.

The canvas offers 29 node types, including typed inputs and outputs, models and Agents, branches, retrieval, bounded iteration and loops, and human input. Inspect saved revisions and recorded runs in the canvas. Three automatic entry types are available: schedules, webhooks, and configured GitHub integration events.

Workflow chat lists nodes as they execute. The process section can be expanded while the model is thinking and reviewed after the reply. Eligible direct text replies arrive incrementally when the provider supports streaming and the model profile declares `stream`. Other text replies can render character by character once the complete result arrives. ReAct calls can make one budget-checked retry with a higher output limit when the JSON response is truncated.

[Workflow guide](docs/professional-workflow.md) · [API contract](docs/control-api.md#专业模式的流程对话) · [Node acceptance record](docs/professional-workflow-acceptance.md)

## Runtime flow

[![Forecast path from input validation to evidence, report, delivery, and evaluation](docs/assets/runtime-flow.en.svg)](docs/assets/runtime-flow.en.svg)

The diagram illustrates the forecast-analysis path. Its animation is illustrative. Task progress and results are available in the console. [Runtime stages and Mermaid diagram](docs/runtime-flow.md)

1. **Validate input.** File, HTTP, or Mock forecasts and optional context pass contract, subject, date, and freshness checks. An explicit evaluation definition can freeze the target and scoring rules before research starts.
2. **Collect evidence and analyze.** Configured tools and models operate within task permissions, time, and cost limits. Optional failures are recorded in the report or execution history.
3. **Publish and deliver.** The CLI and console expose reports and their evidence. Authorized email delivery uses a persistent outbox with frozen message content and endpoint identity.
4. **Evaluate later.** The observation preview checks an eligible outcome against the archived definition. A separate CLI command records the official evaluation.

## Capabilities

| Area | What you can do |
| --- | --- |
| Analysis workspace | Review input data, evidence, execution events, and HTML reports. Configured MCP and A2A integrations run within their authorization and budget. [Workbench](docs/console-workbench.md) · [Reports and charts](docs/hybrid-execution.md) |
| Forecast archives | Supply `evaluation_definition` in a task or use `run --evaluation-definition definition.json`. Inspect archives with `forecast list/show` and preview matching JSON or single-row UTF-8 CSV observations. Official receipts are recorded explicitly through the CLI. [Scoring and receipts](docs/forecast-evaluation.md) · [Observation preview](docs/observation-preview.md) |
| Private knowledge | Queue files for extraction, review, indexing, and publication. Use the same configuration, workspace, and key for the console and worker. Configure embeddings and semantic cleaning separately. Snippets and search indexes are stored unencrypted on disk. [Knowledge guide](docs/private-knowledge.md) · [Conversation memory](docs/conversation-memory.md) |
| Email and operations | Inspect the outbox with `mail-list`, `mail-drain`, and `mail-resolve`. A real SMTP `submitted` receipt records server acceptance. Resolve `uncertain` outcomes before retrying. [Mail guide](docs/mail-and-running.md) · [Diagnostics](docs/runtime-diagnostics.md) · [Backup and restore](docs/workspace-backup.md) |
| Data tools | Run the optional crawler, collect daily bars through configured sources, or export datasets through built-in and declarative plugins. Collection and legacy research are explicit workflows with their own setup. [Crawler](docs/crawler-service.md) · [Single-symbol workflow](docs/single-symbol-analysis.md) · [Plugin guide](docs/插件系统设计.md) · [Legacy research](docs/legacy-readme.md) |

To enable the knowledge worker for a local run:

```shell
uv sync --locked --extra knowledge
uv run stock-predict-mailer --config config/agent-example.toml knowledge-worker --once
```

## Project status

The source package is at **0.6.0**. The sample runs with synthetic inputs and file delivery. Professional workflows have node, trigger, and cross-node acceptance coverage with local fixtures. Real model, plugin, market-data, and mail behavior depends on the workspace configuration and provider.

See the [workflow acceptance record](docs/professional-workflow-acceptance.md) for the tested paths and limitations, and the [live integration record](docs/real-integration-validation.md) for the scope of external provider and SMTP checks.

## Development

The full suite uses optional research, knowledge, and integration dependencies. CI runs `unittest` on Linux and Windows, including an agent-only configuration.

```shell
uv sync --all-extras --locked
uv run ruff check src/stock_predict_mailer src/mcp_server tests scripts
uv run python -m unittest discover -s tests -v
uv run python scripts/build_console.py --check --check-budget
uv run python scripts/build_schema_catalog.py --check
```

For workflow changes, run `uv run python -m unittest discover -s tests -p 'test_workflow*.py'`. Regenerate `control/web/memory.js` with `uv run python scripts/build_console.py` after editing console modules. The [workflow guide](docs/professional-workflow.md#本机复跑) documents local browser fixtures. The [desktop delivery check](docs/desktop-delivery-validation.md) bundles verification and saves local step logs.

The distribution and CLI name is `stock-predict-mailer`, the import package is `stock_predict_mailer`, and environment variables use the `STOCK_PREDICT_MAILER_` prefix.

## Documentation

- [Documentation index](docs/README.md) · [Input contracts](docs/interfaces.md) · [Console API](docs/control-api.md)
- [Professional workflows](docs/professional-workflow.md) · [Architecture and runtime stages](docs/runtime-flow.md)
- [Lifecycle and service status](docs/runtime-lifecycle.md) · [Migration preflight](docs/migration-preflight.md) · [Database migration](docs/database-migration.md)

Both README editions link to the same guides. Some detailed manuals are currently in Chinese.

## Community and support

Read [Contributing](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md). Use [Issues](https://github.com/Yyk-Lqh/Stock-Predict-Mailer/issues) for reproducible bugs and scoped proposals. Send sensitive reports through the [security policy](SECURITY.md).

## License

[MIT](LICENSE) · Copyright © 2026 Yyk-Lqh. Preserve third-party notices and separate data or model terms. [Chinese reference translation](LICENSE.zh-CN.md)
