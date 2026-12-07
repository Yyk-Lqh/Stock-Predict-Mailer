# Stock-Research-Workbench

**Local stock research, forecast analysis, and visual workflows with traceable evidence.**

English · [简体中文](README.zh-CN.md)

[![CI on main](https://github.com/Yyk-Lqh/Stock-Research-Workbench/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Yyk-Lqh/Stock-Research-Workbench/actions/workflows/ci.yml)
[![Source version 0.6.0](https://img.shields.io/badge/source-0.6.0-2563eb)](src/stock_predict_mailer/__init__.py)
[![Latest tagged version](https://img.shields.io/github/v/tag/Yyk-Lqh/Stock-Research-Workbench?label=latest%20tag)](https://github.com/Yyk-Lqh/Stock-Research-Workbench/tags)
[![Python 3.11+](https://img.shields.io/badge/Python-3.11%2B-3776AB?logo=python&logoColor=white)](pyproject.toml)
[![CI on Linux and Windows](https://img.shields.io/badge/CI%20platforms-Linux%20%7C%20Windows-475569)](.github/workflows/ci.yml)
[![MIT license](https://img.shields.io/badge/License-MIT-22c55e)](LICENSE)

Open the loopback console to analyze an upstream stock prediction, run a research workflow, or inspect the exact document version behind a citation. A shared knowledge service handles publication and retrieval across the two console modes.

[Quick start](#quick-start) · [Console modes](#console-modes) · [Knowledge and RAG](#knowledge-and-rag) · [Runtime flow](#runtime-flow) · [Development](#development) · [Documentation](#documentation)

## Quick start

Install Git, Python 3.11 or later, and [uv](https://docs.astral.sh/uv/getting-started/installation/).

```shell
git clone https://github.com/Yyk-Lqh/Stock-Research-Workbench.git
cd Stock-Research-Workbench
uv sync --locked
uv run stock-research-workbench --config config/agent-example.toml console --port 8767
```

Existing installations can keep using the `stock-predict-mailer` command. The Python distribution, import package, and environment variables retain their established identifiers.

Open [127.0.0.1:8767](http://127.0.0.1:8767) and choose **准备离线示例** (Prepare offline example) to load a synthetic forecast and a Mock model. For a real model, configure a model profile in Settings and select it for the task or workflow. The console without `STOCK_PREDICT_MAILER_MASTER_KEY` uses a development database and key. Reopening an existing encrypted workspace requires its original path and key. [Console guide](docs/control-console.md)

The standalone CLI demo generates a report and a simulated email without network services after installation.

```shell
uv run stock-research-workbench --config config/agent-example.toml run --send
```

The command prints the report path and mail receipt. A `simulated` receipt points to a local `.eml` under the configured workspace. [Mail guide](docs/mail-and-running.md)

### Start from an installed wheel

If you installed a wheel built with `uv build --wheel`, run the following in a directory for your local workspace. The first command creates a Mock configuration and leaves any existing file intact. The workspace is relative to that configuration file.

```shell
stock-research-workbench init-config
stock-research-workbench --config workbench.toml run --send
stock-research-workbench --config workbench.toml console --port 8767
```

Pass a filename to `init-config` to write it elsewhere. For an existing workspace, pass its original configuration to `--config`.

## Console modes

| Mode | Entry point and result |
| --- | --- |
| **Standard** | Import or enter a forecast, optionally select one knowledge library and ask a retrieval question, then run the analysis. The forecast timestamp determines the evidence cutoff. Explicit consent permits sending excerpts to the analysis model. The report and task record can open the source version. |
| **Professional** | Run a template in Workflow Chat or edit a graph in the canvas. Configure knowledge retrieval across authorized libraries, select a model, debug individual nodes, and replay a saved run with its original events and citations. |

The workflow directory includes **系统分析流程** (System analysis), **股票问答 Agent** (Stock Q&A), and **股票综合研究** (Stock research). The canvas supports typed inputs and outputs, models and agents, conditions, retrieval, bounded loops, and human review. Saved workflows can also use schedules, signed webhooks, and configured GitHub events. [Workflow guide](docs/professional-workflow.md)

## Knowledge and RAG

Open **知识库** (Knowledge) from the sidebar. Create or select a library, add files or a configured source, review the segmentation and company labels, then submit. The worker parses, chunks, embeds, and publishes each version after its vector index is complete. Retry a failed version from the document view. An earlier published version remains available if an update fails. [Knowledge guide](docs/private-knowledge.md)

```shell
uv sync --locked --extra knowledge
ollama pull embeddinggemma:latest
uv run stock-research-workbench --config config/agent-example.toml knowledge-worker --poll 2
```

Start Ollama locally and run the worker alongside the console using the same configuration and key. Published libraries support keyword and hybrid retrieval, with separate **General** and **Stock research** presets. With parent-child chunking, child chunks match the query and parent chunks provide context. The console's retrieval test can open the exact cited source. [Embedding setup and retrieval](docs/private-knowledge.md) · [Upgrade and rollback](docs/knowledge-cutover-runbook.md)

To reproduce the professional RAG path, publish the [synthetic sample](examples/workflows/knowledge-rag-sample.txt) in the default library and import the [workflow JSON](examples/workflows/knowledge-rag.json) into the canvas. The graph connects Start → Knowledge retrieval → LLM → Answer and sources. With Mock selected, ask `光锥仓位复核` to verify retrieval and citation flow. [Acceptance record](docs/professional-workflow-acceptance.md)

## Runtime flow

[![Runtime overview showing forecast analysis, knowledge publication, professional workflows and later forecast evaluation](docs/assets/runtime-flow.en.svg)](docs/assets/runtime-flow.en.svg)

Forecast analysis validates inputs before producing a JSON/HTML report. Professional workflows can run independently from a text question. Both modes retrieve authorized, time-eligible versions from published libraries. Optional delivery uses a durable outbox. An explicit forecast archive can later be scored against a matching observation. [Runtime details](docs/runtime-flow.md) · [Forecast evaluation](docs/forecast-evaluation.md)

## Development

```shell
uv sync --locked --all-extras
uv run ruff check src/stock_predict_mailer src/mcp_server tests scripts
uv run python -m unittest discover -s tests -v
uv run python scripts/build_console.py --check --check-budget
uv run python scripts/build_schema_catalog.py --check
uv run python scripts/build_runtime_diagram.py --check
uv run --locked python scripts/check_installed_wheel.py
```

CI covers Linux and Windows, with Python 3.11 and 3.13 in the full matrix. Regenerate the console bundle with `uv run python scripts/build_console.py` after editing web modules. [Local browser acceptance](docs/professional-workflow.md#本机复跑)

## Documentation

- [Documentation index](docs/README.md) · [Input contracts](docs/interfaces.md) · [Console API](docs/control-api.md)
- [Workflow guide](docs/professional-workflow.md) · [Knowledge guide](docs/private-knowledge.md) · [Conversation memory](docs/conversation-memory.md)
- [Runtime and service status](docs/runtime-lifecycle.md) · [Backup and restore](docs/workspace-backup.md) · [Security policy](SECURITY.md)
- [Contributing](CONTRIBUTING.md) · [Code of conduct](CODE_OF_CONDUCT.md) · [Issues](https://github.com/Yyk-Lqh/Stock-Research-Workbench/issues) · [MIT license](LICENSE)

The console is designed for a single local workspace. Original knowledge files and service credentials use encryption. Local file permissions protect indexes and text excerpts. Real market data, model calls, and mail delivery require the corresponding configured services. [Live integration record](docs/real-integration-validation.md)
