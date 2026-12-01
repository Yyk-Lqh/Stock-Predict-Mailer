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

In the console, switch to **专业**, open **画布**, and select **在对话中使用** on a template. You can also open the graph and save a copy for editing.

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

### Analysis workspace

Import upstream predictions, inspect numerical or directional forecasts, follow execution events, and review reports and evidence in one conversation. Optional MCP tools and A2A delegation remain permission- and budget-bound. The securities hall distinguishes demonstration displays from configured market sources.

The desktop console starts in a focused workspace with direct model, input, and result actions; the securities hall remains available. Reports offer source-based reading highlights, evidence navigation, focused reading, and a return to the same history position. Session switching protects drafts and explains loading or retry states; keyboard menus close one layer at a time.

Hidden scenes stop continuous drawing, task refreshes share in-flight reads, and loaded lists reuse unchanged rows. Search labels distinguish loaded records from global search. These changes preserve the existing API and four console asset paths.

[Workbench](docs/console-workbench.md) · [Desktop change plan](docs/desktop-frontend-optimization-plan.md) · [Protocols and API](docs/control-api.md) · [Execution and charts](docs/hybrid-execution.md) · [Securities hall](docs/securities-hall.md)

### Forecast archives and observations

Use `run --evaluation-definition definition.json` or provide `evaluation_definition` to a task. Query `forecast list/show`, or inspect authorized task archives in the console. The web observation importer accepts UTF-8 JSON or an explicit single-row CSV, preserves source-content hashes, and gates scoring on maturity and availability.

**Prediction intake expiry and forecast maturity are different.** A mature archived forecast can be evaluated after its original intake expiry. Browser previews return `persisted=false`; official receipts require explicit CLI evaluation.

[Archive and scoring](docs/forecast-evaluation.md) · [Task binding](docs/forecast-tasks.md) · [Console archives](docs/forecast-console.md) · [Observation preview](docs/observation-preview.md)

### Private knowledge

Import PDF, DOCX, UTF-8 text/Markdown/CSV/JSON, and XLSX with the relevant optional dependencies. Cleaning, review, indexing, and publication are separate stages. Optional embeddings and semantic cleaning use separately configured providers; retrieved material reaches an analysis model only through the authorized task flow. Snippets and search indexes are not encrypted at rest.

```shell
uv sync --locked --extra knowledge
uv run stock-predict-mailer --config config/agent-example.toml knowledge-worker --once
```

Uploading queues work; it does not finish ingestion. Run the worker against the **same configuration, workspace, and key** as the console. Advanced semantic cleaning is opt-in.

Desktop knowledge tools expose queue states, actual versions, and candidate/source comparison. Model settings separate saving, connection tests, and default selection; MCP discovery requires explicit permission saving. The intake center shows per-file upload outcomes, explicit failed-item retries, mapping validation, and processing-specific publication receipts.

[Private knowledge](docs/private-knowledge.md) · [Cleaning and review](docs/cleaning-agent.md) · [Conversation memory](docs/conversation-memory.md)

### Email and operations

`mail-list`, `send`, `mail-drain`, and `mail-resolve` expose persistent delivery state. File transport is local simulation. SMTP `submitted` means server acceptance, not inbox delivery; `uncertain` must not be silently resent. Diagnostics and backup plans are read-only; migration and restore operations use explicit gates.

```shell
uv run stock-predict-mailer --config config/agent-example.toml doctor
uv run stock-predict-mailer --config config/agent-example.toml runtime status console
```

[Mail configuration](docs/mail-and-running.md) · [MailCore](docs/mail-core-migration.md) · [Diagnostics](docs/runtime-diagnostics.md) · [Lifecycle](docs/runtime-lifecycle.md) · [Backup/restore](docs/workspace-backup.md) · [Database migration](docs/database-migration.md)

### Optional crawler and legacy research

The default application consumes forecasts. An optional, separately operated crawler and retained research tools are available for explicit workflows; the default CLI does not automatically collect market-wide data or train models.

```shell
uv sync --locked --extra crawler
uv run stock-predict-mailer-crawler-verify
```

[Crawler service](docs/crawler-service.md) · [Crawler jobs](docs/crawler-jobs.md) · [Single-symbol workflow](docs/single-symbol-analysis.md) · [Legacy tools](docs/legacy-readme.md)

## Project status

Version **0.6.0**. This is a working local tool, not a hosted service. The table separates what is exercised today from what remains unverified.

| Area | Status | Notes |
| --- | --- | --- |
| CLI, console, reports | Available | Mock input, deterministic analysis, local `.eml` delivery |
| Desktop workbench | Locally verified | Focus/hall views, report evidence navigation, draft protection, and persistent retry feedback |
| Real model and project MCP | Bounded integration verified | DeepSeek Flash structured output and project MCP discovery/read-only status passed with synthetic inputs; other profiles and modes need their own validation |
| Forecast archive and scoring | Available | Official receipts only through the explicit CLI command |
| Private knowledge and memory | Available with optional extras | Embeddings and semantic cleaning are configured separately |
| Mail delivery | Simulated by default | One QQ SMTP test was accepted and receipt confirmed by the user; deliverability, bounces, quotas, and bulk sending were not evaluated |
| Market data | Collectable, long-term reliability unverified | Hall quotes are display-only; `bars-fetch` pulls unadjusted daily bars from Eastmoney, `legacy bars-audit` checks them, and only a snapshot reaches training; no licence or SLA |
| Plugin system | Quote sources, report renderers, and dataset exporters | Tencent/Sina form the default quote chain and Eastmoney is opt-in. The console imports declarative CSV or JSON array exporters from public GitHub repositories. `dataset-export` also provides built-in CSV, JSON Lines, and Parquet formats. [Manifest and usage](docs/插件系统设计.md#12-从-github-添加声明式插件) |
| Hosted multi-user use | Out of scope | No authentication layer beyond the local principal |
| Branch protection | Not enforced yet | Review and merge rules are conventions until repository rulesets are enabled |

The [live integration record](docs/real-integration-validation.md) separates provider responses, application budgets, SMTP submission, and user-confirmed receipt. Live credentials and workspace configuration are not bundled. Continuing SMTP operation requires local credential injection, explicit transport selection, and a service reload after backend changes.

## Development

```shell
uv sync --all-extras --locked
uv run ruff check src/stock_predict_mailer src/mcp_server tests scripts
uv run python -m unittest discover -s tests -v
uv run python scripts/build_console.py --check --check-budget
```

Tests use `unittest`. CI covers Linux and Windows, Python 3.11/3.13 full environments, and environments without research dependencies. Optional-dependency installation is required for the full suite. Keep generated `control/web/memory.js` synchronized using `scripts/build_console.py`.

For one local entry point, run `uv run --locked --all-extras python scripts/check_desktop_delivery.py --full`. Omit `--full` for static checks. Each run stops on the first failure and keeps step logs and a JSON summary under the ignored `.tmp/desktop-delivery/` directory. See [desktop delivery validation](docs/desktop-delivery-validation.md) for isolated gstack browser fixtures, OS-privilege skips, and actual results.

The distribution/CLI is `stock-predict-mailer`, the import package is `stock_predict_mailer`, and environment variables use `STOCK_PREDICT_MAILER_`. Follow the [contribution guide](CONTRIBUTING.md) for checks, naming, synthetic fixtures, and PR requirements.

## Documentation

- **Start here:** [documentation index](docs/README.md), [input contracts](docs/interfaces.md), [frontend handoff](docs/frontend-handoff.md).
- **Understand the flow:** [runtime architecture](docs/runtime-flow.md), [current roadmap](docs/optimization-roadmap.md).
- **Operate safely:** [security policy](SECURITY.md), [migration preflight](docs/migration-preflight.md), [schema rehearsal](docs/schema-planning.md).
- **Explore history:** [legacy README](docs/legacy-readme.md), [remote integration record](docs/remote-update-2026-11-15.md).

Some detailed operational manuals are currently Chinese. Both landing pages link to the same source documents so their behavior stays aligned.

## Community and support

Read [Contributing](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md) before participating. Use [Issues](https://github.com/Yyk-Lqh/Stock-Predict-Mailer/issues) for reproducible bugs or scoped proposals. Follow [Security](SECURITY.md) for sensitive reports; never publish credentials or private datasets in an issue.

## License

[MIT](LICENSE) · Copyright © 2026 Yyk-Lqh. Preserve third-party notices and any separate data/model terms. The canonical English license remains unchanged; a [Chinese reference translation](LICENSE.zh-CN.md) is available.
