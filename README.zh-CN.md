# Stock-Predict-Mailer

**本机股票研究、预测分析与可视化工作流。**

[English](README.md) · 简体中文

[![CI](https://github.com/Yyk-Lqh/Stock-Predict-Mailer/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Yyk-Lqh/Stock-Predict-Mailer/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/tag/Yyk-Lqh/Stock-Predict-Mailer?label=release&color=2563eb)](https://github.com/Yyk-Lqh/Stock-Predict-Mailer/tags)
[![Python 3.11+](https://img.shields.io/badge/Python-3.11%2B-3776AB?logo=python&logoColor=white)](pyproject.toml)
[![MIT license](https://img.shields.io/badge/License-MIT-22c55e)](LICENSE)

Stock-Predict-Mailer 接收上游预测，将校验过的预测与授权资料转化为可追溯的报告、按时点评估和邮件通知。专业模式提供可视化流程，用于股票问答、资料研读和自定义研究任务。应用面向单用户工作区，仅监听本机回环地址。

[快速开始](#快速开始) · [工作流与运行路径](#工作流与运行路径) · [功能与边界](#功能与边界) · [开发与验证](#开发与验证) · [文档导航](#文档导航)

## 快速开始

### 1. 安装

准备 Python **3.11+**、Git 和 [uv](https://docs.astral.sh/uv/getting-started/installation/)。

```shell
git clone https://github.com/Yyk-Lqh/Stock-Predict-Mailer.git
cd Stock-Predict-Mailer
uv sync --locked
```

### 2. 生成报告和模拟邮件

```shell
uv run stock-predict-mailer --config config/agent-example.toml run --send
```

示例配置使用合成预测、确定性分析和文件投递，无需 API 密钥或邮箱。JSON 输出包含报告路径、分析状态和邮件 ID。出现 `simulated` 时，可在 `data/agent-local/sent/` 查看本地 `.eml` 文件。省略 `--send` 时，命令生成报告并将邮件加入队列。

### 3. 打开本机控制台

```shell
uv run stock-predict-mailer --config config/agent-example.toml console --port 8767
```

访问 [127.0.0.1:8767](http://127.0.0.1:8767)。在控制台的模型设置中添加可用的对话模型并设为默认，即可运行股票问答等模型驱动流程。使用示例配置试用时，控制台会在未设置 `STOCK_PREDICT_MAILER_MASTER_KEY` 的情况下使用独立开发库与配套密钥。访问已有加密工作区时，请使用原工作区路径和密钥。[控制台手册](docs/control-console.md)

## 工作流与运行路径

### 从内置流程开始

切换到「专业」模式，在「画布」的流程目录找到模板，点击「在对话中使用」。也可打开画布，查看节点与连线，再另存为自定义流程。

| 内置流程 | 适合的任务 |
| --- | --- |
| 系统分析流程 | 导入上游预测，校验预测与事实，按本轮条件归档、检索资料及调用工具，生成图表和报告。 |
| 股票问答 Agent | 输入带交易所后缀的沪深证券代码及问题。Agent 按需调用只读日线工具，最多读取近期 20 个已收盘交易日，并可绘制收盘走势。 |
| 股票综合研究 | 选择行情研判、资料研读、综合研究或概念解释，也可让模型自动分流。按路径使用授权知识库、行情及最多两份补充文档，可在研究前加入人工确认。生成结果后可确认是否向获准地址发送邮件。 |

可先用「股票问答 Agent」输入「600519.SH 下一交易日怎么看？请画收盘走势图」。走势图使用已取得的历史收盘数据。对下一交易日的回答以条件和可用证据为依据。内置流程、模型和行情源要求见[专业模式手册](docs/professional-workflow.md#系统流程和实际运行)。

### 编辑、运行与回看

- 节点库登记 **29 种节点**，覆盖用户输入、LLM、Agent、知识检索、条件分支、人工介入、循环、回复与输出等。可保存草稿、调试单节点、校验流程并按保存版本运行。
- 除手动运行外，支持 **3 种自动触发**，分别是每日定时、签名 Webhook 和 GitHub 集成（Push、Release）。定时依赖运行中的控制台。接收外部投递需配置获准的回调转发。
- 「流程对话」逐步显示实际到达的节点，运行时可以展开或折叠「正在思考」和执行进度。运行历史按当时的流程版本回放已保存的回复、图表和事件。
- 当回复或文本输出节点直连受支持的模型节点，并直接引用单个文本变量时，正文可边生成边逐字显示。模型档案需声明流式能力。其余文本结果可在生成完成后逐字呈现。ReAct 的工具决策与最终回复分开处理。遇到输出额度导致的 JSON 截断时，每次模型调用可在原任务预算内提高额度重试一次，最高 32,768 token。

[节点配置与触发器](docs/professional-workflow.md) · [逐节点验收](docs/professional-workflow-acceptance.md) · [控制台 API](docs/control-api.md)

### 上游预测如何走到报告和评估

[![预测校验、分析、交付及按时点评估的运行路径](docs/assets/runtime-flow.zh-CN.svg)](docs/assets/runtime-flow.zh-CN.svg)

File、HTTP 或 Mock 输入经过契约、标的和时效检查。显式提供评价定义时，本轮在调用分析服务前固定目标及评分口径。分析使用获准的事实与资料，模型、工具和委派受当前任务预算约束。报告与邮件使用同一份证据，目标到期后可用匹配的观测进行评分。图中的动画用于说明路径。[静态流程与逐阶段解释](docs/runtime-flow.md#chinese)

## 功能与边界

- **研究与行情**。预测分析读取上游预测，股票问答按配置读取行情。日线数据和上游预测都应核对来源与日期。自动交易及收益保证超出项目范围。
- **预测归档与评估**。通过 `run --evaluation-definition definition.json` 或任务字段 `evaluation_definition` 声明本轮评分定义。用 `forecast list`、`forecast show` 查看档案。网页可预览 UTF-8 JSON 或单行 CSV 观测，预览返回 `persisted=false`。正式评估回执只通过 `forecast evaluate` 追加。预测的接收有效期与目标到期时间各自生效。[归档评分](docs/forecast-evaluation.md) · [观测预览](docs/observation-preview.md)
- **知识库**。安装对应可选依赖后，可导入 PDF、DOCX、UTF-8 文本、Markdown、CSV、JSON 和 XLSX。上传先入队，处理、清洗复核和发布按工作区配置执行。Embedding 与语义清洗可分别配置。模型只接收获准的任务资料。原件与服务凭据使用主密钥加密，文本片段和检索索引由本机磁盘权限保护。[私有知识库](docs/private-knowledge.md) · [清洗与复核](docs/cleaning-agent.md)
- **邮件与运维**。默认使用文件模式模拟投递。`mail-list`、`send`、`mail-drain` 和 `mail-resolve` 管理持久化发件箱。启用 SMTP 需配置 TLS 和本地凭据，并遵守合成数据与收件人限制。`submitted` 表示邮件服务器已接收。`uncertain` 等待人工核对后处理。工作区提供只读诊断、加密备份、隔离恢复和迁移预检。[邮件配置](docs/mail-and-running.md) · [运行诊断](docs/runtime-diagnostics.md) · [备份与恢复](docs/workspace-backup.md)
- **扩展**。可选采集器独立运行。插件支持行情源、报告渲染和数据导出。控制台支持从公开 GitHub 仓库导入符合声明契约的数据导出插件。[采集器](docs/crawler-service.md) · [插件](docs/插件系统设计.md)

按需处理知识库队列或查看工作区状态。Worker 与控制台使用相同的工作区配置及密钥。

```shell
uv sync --locked --extra knowledge
uv run stock-predict-mailer --config config/agent-example.toml knowledge-worker --once
uv run stock-predict-mailer --config config/agent-example.toml doctor
uv run stock-predict-mailer --config config/agent-example.toml runtime status console
```

## 开发与验证

当前包版本为 **0.6.0**。CI 在 Linux 和 Windows 上覆盖 Python 3.11 与 3.13 的完整依赖环境，并单独检查基础依赖环境。以下命令安装开发依赖、运行检查和测试，并校验控制台资源及接口契约目录。

```shell
uv sync --locked --all-extras
uv run ruff check src/stock_predict_mailer src/mcp_server tests scripts
uv run python -m unittest discover -s tests -p 'test_workflow*.py' -v
uv run python -m unittest discover -s tests -v
uv run python scripts/build_console.py --check --check-budget
uv run python scripts/build_schema_catalog.py --check
```

修改控制台模块后，运行 `uv run python scripts/build_console.py` 更新生成的 `control/web/memory.js`。工作流浏览器验收使用临时工作区和合成服务。统一的桌面验收入口为 `uv run --locked --all-extras python scripts/check_desktop_delivery.py --full`，省略 `--full` 运行静态检查。[桌面交付验收](docs/desktop-delivery-validation.md) · [真实服务联调记录](docs/real-integration-validation.md)

## 文档导航

- **安装与日常操作** · [文档索引](docs/README.md#chinese) · [控制台手册](docs/control-console.md) · [本地运行手册](docs/本地运行手册.md)
- **工作流与集成** · [专业模式手册](docs/professional-workflow.md) · [专业模式验收](docs/professional-workflow-acceptance.md) · [输入契约](docs/interfaces.md) · [控制台 API](docs/control-api.md)
- **资料与预测** · [知识库](docs/private-knowledge.md) · [预测归档](docs/forecast-evaluation.md) · [原研究工具](docs/legacy-readme.md)
- **运维** · [邮件与运行](docs/mail-and-running.md) · [生命周期](docs/runtime-lifecycle.md) · [备份与恢复](docs/workspace-backup.md) · [数据库迁移](docs/database-migration.md)

## 社区与支持

参与前请阅读[贡献指南](CONTRIBUTING.md#chinese)和[行为准则](CODE_OF_CONDUCT.md#chinese)。使用 [Issues](https://github.com/Yyk-Lqh/Stock-Predict-Mailer/issues) 提交可复现问题或范围明确的建议。敏感报告按[安全策略](SECURITY.md#chinese)处理。

## 许可证

[MIT](LICENSE) · Copyright © 2026 Yyk-Lqh。第三方声明及数据和模型的独立条款仍适用。另附[中文参考译文](LICENSE.zh-CN.md)。
