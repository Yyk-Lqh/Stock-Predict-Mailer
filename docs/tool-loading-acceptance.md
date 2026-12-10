# 普通与专业模式的工具和插件验收

基线为 `codex/account-pages-full-width` 的工作区。保留已有的控制台、工作流及记忆管理修改。网页验收用 gstack 和一次性临时控制台，模型与行情服务使用 Mock。

## 工具目录与本轮选择验收

主导航和「设置 → 工具与插件」进入同一个目录。主 Agent 工具标识可从 MCP 工具卡详情复制。安装状态按工作区和身份保存，普通模式选择继续保存在该身份的当前会话草稿中。旧接口省略 `tools` 时继续继承主 Agent，本轮显式选择使用 [安装工具接口](control-api.md#mcp-配置结构及授权)。

| 场景 | 一次性环境中的结果 |
| --- | --- |
| 目录与配置 | 1600、820、390 px 分别三列、两列、一列。验证浅色、深色、长中文来源、筛选无结果、读取失败、安装失败重试、重复点击和工具面板 Escape 焦点回归 |
| 安装与权限 | 内置沪深日线可安装。通过 UI 添加本地 Streamable HTTP MCP、发现并逐项安装、设置只读及契约复核、从角色协作保存读取绑定。不兼容工具显示原因 |
| 选择与恢复 | 安装幂等，重新打开工作区存储恢复。浏览器验证刷新、会话、身份与模式隔离，卸载提示和历史回执仍可读 |
| 通用分析 | 单选只调用 `closes`。双选调用 `closes` 和 `fundamentals`。显式空数组未调用，两条工具每次只接收 `{"subject":"DEMO.SZ"}` |
| 专家分析 | 同一个本地 OpenAI 兼容 Mock 收到选中工具声明。证据不足时发起补查并引用 `expert-tool:1`，已有证据时直接研判且回执显示未调用 |
| 授权与降级 | Python 定向测试覆盖停用服务、端点凭据变化、发现中接口变化、实际调用前撤权、通过工具 Schema 检查参数、空结果、超时、取消、预算和模型能力边界 |

用仓库自带的 gstack runner 复跑工具验收。

```sh
python scripts/run_workflow_browser.py --group tools
```

工具组覆盖目录、普通选择、运行中的工具回执、旧工具授权、专家准备、OpenAPI 摘要和金融工具。它会在 `.tmp/workflow-browser/run-*` 下写入 `run.json` 与 `summary.json`。其中 `tool-directory` 保存不同视口和主题的截图、`browser-rounds.json`、`model-and-mcp.json` 及逐轮核对后的 `observations.json`。运行器会把提交选择、报告回执、模型声明和 MCP 调用顺序及参数逐轮对照，发现偏差即标记用例失败。

`--case finance-tools` 验证六项金融工具的按需安装、普通模式多选、波动事实进报告、预算耗尽与空归档回执，以及有工具能力的专家模型按需补查和引用。Python 的 `test_finance_tools.py` 使用本地已校验归档验证去重、身份、模式、标的、合成标记、截止时间和数值误差的可比口径。

`--case market-context` 使用本地合成行情验证安装、标的授权、报告中的价格及行情来源、已有序列时跳过查询，以及修改标的和刷新后重新授权。Python 的 `test_market_context.py` 覆盖未复权取数、预测时点当天收盘前后的切分、安装校验、行情停用、卸载、无结果降级，以及旧请求无法复用本轮授权读取的行情。

该场景也验证专家同时请求日线与指标时会先取得日线，随后计算并追溯来源。另覆盖模型分两次请求、已有序列优先、日线失败和未选日线。`test_expert_installation_tools.py` 验证派生指标排除截止后的行情，且不能指向自身或其他工具的回执。

`--case finance-context-mcp` 运行项目自带的金融资料 Streamable HTTP 服务，验证发现、逐项安装、只读与主 Agent 授权、截止时间和未知标的的空结果。专家从「本轮准备」进入工具面板，验证零选、单选、同次模型响应双选及首项无结果后继续补查。运行器核对实际 MCP 入参和 Mock 模型声明，报告截图显示引用状态。`test_finance_context_mcp.py` 通过真实 stdio 进程读取用户 JSON，并验证截止时间后才可用的事实会被拒绝。

`--case finance-source-template` 从工具中心配置合成示例和本机 JSON，覆盖窄屏、非法文件反馈、重复配置、逐工具授权、手动新建与编辑 stdio 服务，以及普通分析实际读取所选文件。`test_mcp_presets.py` 验证配置复用、文件校验、路径参数和真实 stdio 发现。

`--case tool-input-preview` 使用只接收沪深代码的 MCP 工具，验收工具面板的匹配状态、读取失败重试、丢弃迟到响应及更正标的后成功提交。运行器对比工具桩实际收到的请求，确认预检和拒绝的任务均未发起调用。Python 的专家安装接口测试另验证身份隔离和截止时间要求。

`--case tool-runtime` 验证空结果、运行中撤权、用户从任务详情取消及任务超时。用例读取本地 MCP 工具桩收到的参数和任务详情中的发起次数，检查取消和超时后仍可核对已发起的工具和尚未调用的选项。截图与实际工具请求保存在该用例的输出目录中。

可以用 `--case tool-directory` 单独运行目录用例。专业 Agent 和模式隔离的关联回归使用 `--case mode-isolation --case prediction-agent --case agent`。

控制台重建、资源预算、Ruff、JavaScript 语法及 Git 空白检查通过。定向工具与降级回归 12 项通过，最后一次安装与调用测试 7 项通过。较大工作流回归有一个 Windows 回环连接中断，触发器隔离用例单独复测通过。

模型、MCP 与行情取数均为本地合成样本。OpenAPI 只验证摘要入口，GitHub 清单与收件渠道使用既有模拟验收。实际外部模型的工具声明支持、外部 MCP 接口和凭据、行情供应商与真实邮件投递依赖部署配置。

## 旧版审计与实施

| 优先级 | 入口 | 发现 | 改动与验收 |
| --- | --- | --- | --- |
| P0 | 普通分析、专业流程 | 普通模式的草稿选项可以保留已停用的服务。专业 MCP 上下文节点继承整个旧名单时会因失效项阻断 | 默认继承服务启用、工具有只读用途且主 Agent 获准的交集。显式请求失效工具或显式节点绑定给出权限错误。验证停用、邮件用途、空选择和真实调用 |
| P0 | 运行中撤权 | 初始化工具调用时使用本轮快照，工具发现与真正执行之间可发生授权变化 | 普通和专业预测的事实工具调用在打开服务前及发现后重查当前工作区权限。已提交给工具的请求继续按原回执记录 |
| P1 | 插件面板、工具中心 | 两个入口各读各的目录。工具中心将移除操作也显示给内置插件 | 两种模式的插件面板与工具中心复用目录加载及刷新。只有 GitHub 导入的清单提供移除操作。验证合成安装、移除和跨入口回读 |
| P1 | 专业画布 | MCP 上下文选择器把读取失败当成空名单。工具中心直达画布时，应用动作可能先于画布目录完成 | 加载、无工具、失效和失败分别反馈。刷新保留显式绑定。并发目录请求共用一个读取，加入工具时等待目录并校验当前页面范围 |
| P1 | 应用插件 | 在变量流程上应用只适用于预测流程的工具或渲染器会切换画布 | 保持原画布并引导选择预测流程。为已有节点换渲染器时保留其他配置字段 |
| P2 | 授权与本地工具 | 卡片只显示服务启用，无法判断实际可用工具数。OpenAPI 入口文案暗示可以直接运行 | 展示只读和可用于分析的数量，提供主 Agent 设置入口。普通模式可恢复默认名单。OpenAPI 卡片说明用途为本地摘要 |

第一批统一有效工具名单和运行期复查。第二批完成插件与工作流目录共用加载、工具卡片和选择器的异常反馈。第三批验证真实 Mock MCP 调用、插件跨入口刷新和画布应用。实现沿用现有 API、存储、授权字段及工作流配置，已有保存项会继续显示并提示失效原因。

## 用户路径

在「工具中心 → MCP」启用服务，再使用「测试与发现 → 编辑授权」显式选为只读。通过卡片上的「主 Agent 授权」进入角色协作，将对应工具加入主 Agent 的读取工具。发现和授权仍是两个独立步骤。

- 普通模式在「对话工具 → 连接器」选择可用工具。全部取消表示本轮选择为空。「恢复主 Agent 默认工具」清除本模式的个别选择。
- 专业模式可在 MCP 上下文节点绑定单项或继承本次可用名单。Agent 节点和变量流程工具节点从授权目录选用工具。连接或授权失效时可以刷新并重新选择。
- 插件目录显示工作区共享的内置插件及导入清单。专业预测画布可应用支持的报告或图表渲染器，也可从插件面板或工具中心插入已登记的预测检查等节点。变量流程继续使用自己的工具节点。

## 验收记录

- 重建和预算检查使用 `python scripts/build_console.py`、`python scripts/build_console.py --check --check-budget`。Ruff、JavaScript 语法和 Git whitespace 检查一并执行。
- 使用 `python -m unittest test_workflow test_workflow_agent_node test_workflow_nodes test_mode_isolation -q` 验证工作流与模式隔离，71 项通过。另加 `test_memory test_control` 的 145 项回归中，141 项通过、1 项可选依赖跳过，3 次错误来自同一触发器用例的 Windows 回环连接中断，该用例单独重跑通过。记录在 `.tmp/tool-loading-qa/workflow-tests.log` 和 `.tmp/tool-loading-qa/core-tests.log`。
- gstack 回归使用 `python scripts/run_workflow_browser.py --case mode-isolation --case prediction-agent --case agent`，三个场景通过。最终记录在 `.tmp/workflow-browser/run-lk2yhrv6`。
- 新增浏览器用例使用 `python tests/browser_console_fixture.py --port 8952 --agent-provider-port 8953 --agent-prediction`。gstack 进入 `http://127.0.0.1:8952/#analysis` 后执行 `eval tests/browser_tool_loading.js`。覆盖普通和专业各一次实际 Mock MCP 调用、选择器失败恢复、插件并发读取合并、合成安装和移除，以及渲染器与内置工具应用。记录在 `.tmp/tool-loading-qa/browser-result.json`。
- 既有工具中心授权浏览器用例通过，记录在 `.tmp/tool-loading-qa/existing-tools-browser.json`。修改前后截图及 390 px 窄屏记录均在 `.tmp/tool-loading-qa`。

插件列表基线的两项测试在当前环境报告 Parquet 缺少可选 `pyarrow`，GitHub 清单和插件接线的定向测试通过。较大测试组的工作流触发器隔离用例曾遇到 Windows 回环连接中断，单独重跑通过。浏览器插件导入和移除使用合成 GitHub 回执，真实外部服务待验。

## 产品边界

继续使用工作区原有授权规则。GitHub 导入为声明式导出清单，OpenAPI 保存为浏览器接口摘要。执行第三方代码、通用 OpenAPI 运行和自动授予主 Agent 权限，分别涉及执行隔离、凭据模型与授权审批，需要单独决策。
