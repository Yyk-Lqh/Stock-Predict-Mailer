# Stock-Predict-Mailer

**本机股票研究、预测分析与可视化工作流。**

[English](README.md) · 简体中文

[![CI](https://github.com/Yyk-Lqh/Stock-Predict-Mailer/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Yyk-Lqh/Stock-Predict-Mailer/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/tag/Yyk-Lqh/Stock-Predict-Mailer?label=release&color=2563eb)](https://github.com/Yyk-Lqh/Stock-Predict-Mailer/tags)
[![Python 3.11+](https://img.shields.io/badge/Python-3.11%2B-3776AB?logo=python&logoColor=white)](pyproject.toml)
[![MIT license](https://img.shields.io/badge/License-MIT-22c55e)](LICENSE)

Stock-Predict-Mailer 接收上游预测，将校验过的预测与授权资料转化为可追溯的报告、按时点评估和邮件通知。专业模式提供可视化流程，用于股票问答、资料研读和自定义研究任务。应用面向单用户工作区，仅监听本机回环地址。

[快速开始](#快速开始) · [工作流与运行路径](#工作流与运行路径) · [文档导航](#文档导航)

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

## 核心能力

### 分析工作台

导入上游数值或方向预测，在同一会话中跟进执行事件、报告和来源证据。可选 MCP 工具及 A2A 委派受授权与预算控制；证券大厅明确区分演示内容和已配置的行情来源。

桌面控制台默认进入专注工作区，直接提供模型、资料和结果入口，也可切换证券大厅。报告支持原文重点、证据往返、专注阅读及返回原历史位置。切换会话保护草稿，明确显示加载和重试状态；键盘菜单逐层关闭。

隐藏场景暂停持续绘制，任务刷新合并在途读取，已加载列表复用未变化的行。搜索提示区分已加载记录与全局搜索，保留现有 API 和控制台四个静态资源路径。

[会话式工作台](docs/console-workbench.md) · [桌面优化计划](docs/desktop-frontend-optimization-plan.md) · [协议与 API](docs/control-api.md) · [执行与图表](docs/hybrid-execution.md) · [证券大厅](docs/securities-hall.md)

### 预测归档与观测

使用 `run --evaluation-definition definition.json`，或向任务提供 `evaluation_definition`。通过 `forecast list/show` 查询，或在控制台查看有权访问任务的预测。网页接受 UTF-8 JSON 或明确字段的单行 CSV，保留来源内容摘要，并按到期/可用时点控制评分。

**预测接收有效期和目标到期时间不同。** 归档预测即使已过原接收有效期，也可按事前定义评价到期结果。网页预览返回 `persisted=false`；正式回执仍需显式 CLI 评估。

[归档与评分](docs/forecast-evaluation.md) · [任务绑定](docs/forecast-tasks.md) · [控制台档案](docs/forecast-console.md) · [观测预览](docs/observation-preview.md)

### 私有知识库

按需安装依赖后导入 PDF、DOCX、UTF-8 文本/Markdown/CSV/JSON 和 XLSX。清洗、复核、索引及发布分开运行。Embedding 和语义清洗分别配置服务；资料仅通过获准的任务流程进入分析模型。片段和全文检索索引并非静态加密存储。

```shell
uv sync --locked --extra knowledge
uv run stock-predict-mailer --config config/agent-example.toml knowledge-worker --once
```

上传表示排队，不等于完成入库。Worker 必须与控制台沿用**同一配置、工作区和密钥**，高级语义清洗需显式开启。

桌面知识工具展示队列状态、实际版本及候选/来源对照。模型设置区分保存、连接测试和默认选择，MCP 发现结果需显式保存权限。数据接入中心提供逐文件上传结果、失败项显式重传、映射校验及按处理批次记录的发布回执。

[私有知识库](docs/private-knowledge.md) · [清洗与审批](docs/cleaning-agent.md) · [会话记忆](docs/conversation-memory.md)

### 邮件与运行管理

`mail-list`、`send`、`mail-drain` 和 `mail-resolve` 管理持久化投递。文件投递是本地模拟；SMTP 的 `submitted` 仅代表服务器接收，`uncertain` 不可静默重发。诊断与备份计划只读，迁移和恢复使用显式门禁。

```shell
uv run stock-predict-mailer --config config/agent-example.toml doctor
uv run stock-predict-mailer --config config/agent-example.toml runtime status console
```

[邮件配置](docs/mail-and-running.md) · [MailCore](docs/mail-core-migration.md) · [诊断](docs/runtime-diagnostics.md) · [启停](docs/runtime-lifecycle.md) · [备份恢复](docs/workspace-backup.md) · [数据库迁移](docs/database-migration.md)

### 可选采集与历史研究工具

默认应用消费预测。独立采集器及保留的研究工具用于显式工作流；默认 CLI 不会自动采集全市场数据或训练模型。

```shell
uv sync --locked --extra crawler
uv run stock-predict-mailer-crawler-verify
```

[采集服务](docs/crawler-service.md) · [持久化采集任务](docs/crawler-jobs.md) · [单标的流程](docs/single-symbol-analysis.md) · [历史工具](docs/legacy-readme.md)

## 项目状态

版本 **0.6.0**。这是可用的本机工具，不是托管服务。下表区分当前确实演练过的能力与仍未验证的部分。

| 范围 | 状态 | 说明 |
| --- | --- | --- |
| CLI、控制台与报告 | 可用 | Mock 输入、确定性分析、本地 `.eml` 投递 |
| 桌面工作台 | 已完成本地验证 | 专注/大厅视图、报告证据导航、草稿保护和持续重试反馈 |
| 真实模型与项目 MCP | 已完成有界联调 | 合成输入下通过 DeepSeek Flash 结构化输出及项目 MCP 发现/只读状态；其他配置与强度需分别验证 |
| 预测归档与评分 | 可用 | 正式回执只能通过显式 CLI 命令写入 |
| 私有知识库与会话记忆 | 安装可选依赖后可用 | Embedding 与语义清洗分别配置 |
| 邮件投递 | 默认文件模拟 | QQ SMTP 接受单封测试，用户已确认收到；送达率、退信、配额与批量发送未评估 |
| 行情数据 | 可采集，长期可用性未验证 | 大厅报价仅用于显示；`bars-fetch` 从东方财富取不复权日线写成契约 CSV，`legacy bars-audit` 核对后经快照才进入训练；公开页无授权、无 SLA |
| 插件系统 | 行情源、报告渲染和数据导出 | 默认行情链为腾讯和新浪，东方财富可选。控制台支持从公开 GitHub 仓库添加 CSV 或 JSON 数组导出插件。`dataset-export` 还内置 CSV、JSON Lines 和 Parquet 格式。 |
| 托管多用户 | 非目标 | 除本机 principal 外没有认证层 |
| 分支保护 | 尚未启用 | 在启用仓库规则集前，审查与合并属于约定 |

[真实联调记录](docs/real-integration-validation.md)区分供应商响应、应用预算、SMTP 提交和用户确认收件。发布内容不包含真实凭据和工作区配置；持续 SMTP 运行仍需在本机注入凭据、明确选择通道，并在后端改动后重载服务。

## 开发

```shell
uv sync --all-extras --locked
uv run ruff check src/stock_predict_mailer src/mcp_server tests scripts
uv run python -m unittest discover -s tests -v
uv run python scripts/build_console.py --check --check-budget
```

使用 `unittest`。CI 覆盖 Linux/Windows 的 Python 3.11/3.13 完整环境，以及不安装研究依赖的环境。全量测试需安装可选依赖。通过 `scripts/build_console.py` 同步生成的 `control/web/memory.js`。

统一本地入口为 `uv run --locked --all-extras python scripts/check_desktop_delivery.py --full`；省略 `--full` 只执行静态检查。首个步骤失败后停止，逐步日志和 JSON 汇总保存在被忽略的 `.tmp/desktop-delivery/`。独立 gstack 浏览器夹具、系统权限跳过及实际结果见[桌面交付验收](docs/desktop-delivery-validation.md)。

发行名和命令为 `stock-predict-mailer`，导入名为 `stock_predict_mailer`，环境变量使用 `STOCK_PREDICT_MAILER_` 前缀。检查、命名、合成测试资料及 PR 要求见[贡献指南](CONTRIBUTING.md#chinese)。

## 文档导航

- **入门：** [文档索引](docs/README.md#chinese)、[输入契约](docs/interfaces.md)、[前端交接](docs/frontend-handoff.md)。
- **理解运行：** [流程与架构](docs/runtime-flow.md#chinese)、[优化路线](docs/optimization-roadmap.md)。
- **日常运维：** [安全策略](SECURITY.md#chinese)、[迁移预检](docs/migration-preflight.md)、[结构演练](docs/schema-planning.md)。
- **历史记录：** [原研究工具说明](docs/legacy-readme.md)、[远程集成记录](docs/remote-update-2026-11-15.md)。

部分专题手册目前仅提供中文；中英文首页链接同一份行为依据，避免两套说明漂移。

## 社区与支持

参与前阅读[贡献指南](CONTRIBUTING.md#chinese)与[行为准则](CODE_OF_CONDUCT.md#chinese)。通过 [Issues](https://github.com/Yyk-Lqh/Stock-Predict-Mailer/issues) 报告可复现问题或提出范围明确的建议。敏感问题按[安全策略](SECURITY.md#chinese)联系，不在公开 Issue 发布凭据或私有资料。

## 许可证

[MIT](LICENSE) · Copyright © 2026 Yyk-Lqh。第三方声明及数据/模型的独立条款仍需保留。英文许可原文保持不变，另提供[中文参考译文](LICENSE.zh-CN.md)。
