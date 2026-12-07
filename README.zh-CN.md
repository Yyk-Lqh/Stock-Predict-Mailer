# Stock-Research-Workbench

**本机股票研究、预测分析与可追溯的可视化工作流。**

[English](README.md) · 简体中文

[![主分支 CI](https://github.com/Yyk-Lqh/Stock-Research-Workbench/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Yyk-Lqh/Stock-Research-Workbench/actions/workflows/ci.yml)
[![源码版本 0.6.0](https://img.shields.io/badge/source-0.6.0-2563eb)](src/stock_predict_mailer/__init__.py)
[![最新 Git 标签](https://img.shields.io/github/v/tag/Yyk-Lqh/Stock-Research-Workbench?label=latest%20tag)](https://github.com/Yyk-Lqh/Stock-Research-Workbench/tags)
[![Python 3.11+](https://img.shields.io/badge/Python-3.11%2B-3776AB?logo=python&logoColor=white)](pyproject.toml)
[![Linux 与 Windows CI](https://img.shields.io/badge/CI%20platforms-Linux%20%7C%20Windows-475569)](.github/workflows/ci.yml)
[![MIT 许可证](https://img.shields.io/badge/License-MIT-22c55e)](LICENSE)

在本机控制台分析上游股票预测、运行研究流程，并打开报告引用对应的文档版本。普通模式和专业模式共用一套知识库发布与检索服务。

[快速开始](#快速开始) · [控制台模式](#控制台模式) · [知识库与 RAG](#知识库与-rag) · [运行流程](#运行流程) · [开发与验证](#开发与验证) · [文档导航](#文档导航)

## 快速开始

准备 Git、Python 3.11 或更高版本，以及 [uv](https://docs.astral.sh/uv/getting-started/installation/)。

```shell
git clone https://github.com/Yyk-Lqh/Stock-Research-Workbench.git
cd Stock-Research-Workbench
uv sync --locked
uv run stock-research-workbench --config config/agent-example.toml console --port 8767
```

已有脚本可继续运行 `stock-predict-mailer`。Python 发行包、导入名和环境变量沿用原标识。

访问 [127.0.0.1:8767](http://127.0.0.1:8767)，点击「准备离线示例」加载合成预测和 Mock 模型。使用真实模型时，在设置中添加可用的模型档案并选择应用到分析或流程。控制台在未配置 `STOCK_PREDICT_MAILER_MASTER_KEY` 时使用开发数据库和本机开发密钥。打开已有加密工作区需要原工作区路径和密钥。 [控制台手册](docs/control-console.md)

也可从 CLI 生成报告和模拟邮件。依赖安装完成后，示例可离线运行。

```shell
uv run stock-research-workbench --config config/agent-example.toml run --send
```

命令返回报告路径和邮件回执。`simulated` 表示工作区内生成了本地 `.eml` 文件。 [邮件手册](docs/mail-and-running.md)

### 从已安装的 wheel 启动

如果安装的是通过 `uv build --wheel` 构建的包，可在准备放置工作区的目录中执行下面的命令。第一条生成 Mock 配置，同名文件存在时会拒绝覆盖。工作区路径相对于配置文件。

```shell
stock-research-workbench init-config
stock-research-workbench --config workbench.toml run --send
stock-research-workbench --config workbench.toml console --port 8767
```

可给 `init-config` 传入文件名。打开已有工作区时，用 `--config` 指向原配置。

## 控制台模式

| 模式 | 入口与产物 |
| --- | --- |
| **普通模式** | 导入或填写预测，可为本轮选择知识库并填写检索问题。检索以预测生成日期为截止，勾选本轮授权后才向分析模型发送原文。报告和任务记录都能打开命中的文档版本。 |
| **专业模式** | 在流程对话中使用模板，或在画布上编辑节点。配置多个获准知识库、选择模型、调试单节点，并用已保存的流程版本回看执行事件和引用。 |

流程目录包含「系统分析流程」「股票问答 Agent」和「股票综合研究」。画布支持类型化输入输出、LLM、Agent、条件分支、知识检索、有界循环和人工介入。已保存的流程也可使用每日定时、签名 Webhook 和已配置的 GitHub 事件触发。 [专业模式手册](docs/professional-workflow.md)

## 知识库与 RAG

从左侧「知识库」创建或选择库，添加文件或已配置的数据来源，核对分段和公司标签后提交。处理进程解析、分段、生成向量，向量齐全后发布对应版本。失败可在文档详情重试，更新失败时仍可使用先前发布的版本。 [知识库手册](docs/private-knowledge.md)

```shell
uv sync --locked --extra knowledge
ollama pull embeddinggemma:latest
uv run stock-research-workbench --config config/agent-example.toml knowledge-worker --poll 2
```

先启动本机 Ollama。处理进程与控制台使用相同的配置和密钥。已发布的资料支持关键词与混合检索，可选择「通用资料」或「股票研究」。父子分段使用子块匹配，命中后可展开父块上下文。召回测试可打开每条引用的来源。 [向量配置与检索](docs/private-knowledge.md) · [升级和回滚](docs/knowledge-cutover-runbook.md)

要复跑专业模式 RAG，在默认库发布[合成资料](examples/workflows/knowledge-rag-sample.txt)，再向画布导入[流程 JSON](examples/workflows/knowledge-rag.json)。流程依次运行「开始 → 知识检索 → LLM → 输出回答与来源」。用 Mock 运行「光锥仓位复核」可核对实际命中和引用。 [验收记录](docs/professional-workflow-acceptance.md)

## 运行流程

[![预测分析、知识入库、专业工作流及按时点评估运行图](docs/assets/runtime-flow.zh-CN.svg)](docs/assets/runtime-flow.zh-CN.svg)

预测分析在输入校验后生成 JSON 和 HTML 报告。专业流程可接收文本问题独立运行。两种模式均检索权限和截止时间允许的已发布版本。需要邮件时走持久化发件箱。已显式归档的预测可在之后根据匹配的观测评分。 [运行细节](docs/runtime-flow.md#chinese) · [预测评估](docs/forecast-evaluation.md)

## 开发与验证

```shell
uv sync --locked --all-extras
uv run ruff check src/stock_predict_mailer src/mcp_server tests scripts
uv run python -m unittest discover -s tests -v
uv run python scripts/build_console.py --check --check-budget
uv run python scripts/build_schema_catalog.py --check
uv run python scripts/build_runtime_diagram.py --check
uv run --locked python scripts/check_installed_wheel.py
```

CI 的完整依赖矩阵覆盖 Linux 和 Windows 上的 Python 3.11 与 3.13。修改控制台模块后，运行 `uv run python scripts/build_console.py` 更新生成资源。 [本机浏览器验收](docs/professional-workflow.md#本机复跑)

## 文档导航

- [文档索引](docs/README.md#chinese) · [输入契约](docs/interfaces.md) · [控制台 API](docs/control-api.md)
- [工作流手册](docs/professional-workflow.md) · [知识库手册](docs/private-knowledge.md) · [对话记忆](docs/conversation-memory.md)
- [运行状态与组件启停](docs/runtime-lifecycle.md) · [备份与恢复](docs/workspace-backup.md) · [安全策略](SECURITY.md#chinese)
- [贡献指南](CONTRIBUTING.md#chinese) · [行为准则](CODE_OF_CONDUCT.md#chinese) · [问题反馈](https://github.com/Yyk-Lqh/Stock-Research-Workbench/issues) · [MIT 许可证](LICENSE)

控制台面向本机单用户工作区。知识库原件和服务凭据加密保存，索引和文本片段依赖本机文件权限保护。真实行情、模型回答和邮件投递取决于已配置的服务。 [真实服务联调记录](docs/real-integration-validation.md)
