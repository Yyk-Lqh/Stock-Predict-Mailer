# 普通与专业模式的工具和插件验收

基线为 `codex/account-pages-full-width` 的工作区。保留已有的控制台、工作流及记忆管理修改。网页验收用 gstack 和一次性临时控制台，模型与行情服务使用 Mock。

## 审计与实施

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
