# 专业模式工作流复测 · 2026-12-03

## 逐节点检测方案

基线为 `3f62fdb` 和当前工作区。2026-12-01 的验收记录作为用例索引。以 `GET /api/workflows/catalog`、`workflow.py`、`workflow_values.py`、`workflow_subgraph.py`、画布节点库与配置面板核对类型。V 表示通用变量流程，P 表示预测分析流程，S 表示迭代或循环的受限子流程。V 节点的手动入口包括画布和保存后的流程对话，单节点调试、自动入口和子图按各自约束检查。P 包含系统默认和自定义预测流程。V/P 共用类型分别检查。表内的测试位置是复跑入口，结果单独记在文末。

从左侧导航进入专业模式，对节点检查库中可见性、插入位置、默认值、可选的变量和端口、保存后刷新及错误定位。用保存版本运行，修改草稿后对比旧任务中的图、版本、事件、报告和触发绑定。用正常的下游读取与未执行路径共同断言结果。涉及资料、任务、会话变量及确认时，用独立所有者和模式进行拒绝路径测试。浏览器使用 `tests/browser_console_fixture.py` 和 gstack `/browse`，网络服务及邮件使用隔离夹具。

| 节点类型 / 名称 | 支持的流程与入口 | 最小测试流程 | 准备的输入和夹具 | 正常用例的预期输出 | 异常或边界用例 | 如何核对运行记录 | 现有测试位置 / 待补项 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `input` 用户输入 | V 手动，P 资料，S 局部输入 | 输入 → 输出，预测输入 → 校验，子图入口 → 输出 | 默认值、选择项、授权文本文件及 `0`、`false`、`[]` | 具名字段保留原类型，P 提供 `request`，S 提供 `item`、`index` 或状态变量 | 缺必填、非法选择、跨所有者文件、禁止覆盖预填 | 比较画布和对话的应用值及冻结输入，检查错误节点 | `test_workflow_nodes.py`、`browser_workflow_start.js`、`test_workflow_extended_nodes.py` |
| `input.config.schedule` 定时 | V 自动，每日槽；可启用保存版本 | 定时输入 → 输出 | 手动推进时钟、IANA 时区、同槽双次扫描 | 一条任务，参数为已启用版本的输入 | 错过窗口、重复、夏令时及停用 | 计划时间、实际开始、来源、版本及产物 | `test_workflow_schedule.py`、`browser_workflow_schedule.js` |
| `input.config.webhook` Webhook | V 自动；可启用保存版本 | Webhook → 输出 | 本地签名 JSON、事件 ID、具名参数 | `message` 字符串和参数原类型，重复关联同任务 | 错签、超长、过期、停用 | 任务来源、事件 ID、版本及下游数据 | `test_workflow_webhook.py`、`browser_workflow_webhook.js` |
| `input.config.integration` GitHub | V 自动；`push`、`release`，`ping` 握手 | GitHub → 输出 | 回环 GitHub 签名、仓库、分支、发布状态和投递 ID | `event` 对象含仓库与事件字段；Ping 不建任务 | 错签、事件不符、重复及更换仓库 | 投递 ID、版本、来源、实际参数与任务事件 | `test_workflow_github.py`、`browser_workflow_github.js` |
| `answer` 直接回复 | V 手动 | 输入 → 回复 A → 回复 B → 输出 | 固定消息及互斥分支 | 文本 `value`，两条 `workflow_reply` 依次交付 | 未命中分支无回复；下游失败仍保留已回复 | 对话与任务按事件顺序回放 | `test_workflow_nodes.py`、`browser_workflow_llm.js` |
| `output` 输出 | V 手动和自动，S 具名结果 | 两分支 → 两输出或同一输出 | 数字、空列表、布尔及同名输出 | `workflow_outputs` 按实际节点记录，S 返回具名字段 | 缺必填来源、未执行路径、旧标量模板 | 对比节点输出顺序、类型和再次打开的历史 | `test_workflow_nodes.py`、`browser_workflow_start.js`、`browser_workflow_human_output.js` |
| `llm` | V 通用模型入口 | 检索 → LLM → 输出 | Mock 与本地兼容 SSE/JSON、模型档案 | `text`、`usage`、`structured` 按模式输出，模型读取实际引文 | 错 Schema、覆盖不兼容、重试、流式取消和离页恢复 | 实际模型、输入、用量、尝试、最终出口 | `test_workflow_llm.py`、`browser_workflow_llm.js` |
| `analysis` Agent | V 通用，P 主分析 | 输入 → Agent → 输出；预测上下文 → 主分析 → 报告 | 本地函数调用模型、已授权只读 MCP、预测证据 | V `text`、`usage`、工具回执；P `analysis` 和可核对引用 | 未声明工具能力、非法工具、调用上限、降级 | 比较实际工具参数、结果、模型、异常出口和报告 | `test_workflow_agent_node.py`、`test_workflow.py`、`browser_workflow_agent.js`、`browser_workflow_prediction_agent.js` |
| `tool` 工具调用 | V 授权只读 MCP，P 内置工具 | 对象输入 → 工具 → 输出；预测上下文 → 工具 → 报告 | stdio 工具、参数 Schema、当前授权；P 见工具变体 | V `value` 为工具业务结果；P 保留 `context`，结果进入事件 | Schema 错、撤销授权、未就绪必需工具 | 对比真实调用参数和输出、拒绝时的失败事件 | `test_workflow_nodes.py`、`test_workflow.py`、`browser_workflow_request_nodes.js` |
| `http` HTTP 请求 | V 手动和自动 | 输入 → HTTP → 成功／异常输出 | 已登记 HTTPS 目标、受控传输、带变量的请求头和请求体 | `status_code` 数字、`body` JSON 或文本，成功口消费真实结果 | 未登记目标、503 重试、分项超时、缺变量 | 请求桩收值、逐次尝试、异常口和脱敏历史 | `test_workflow_extended_nodes.py`、`browser_workflow_request_nodes.js` |
| `knowledge` 知识检索 | V 变量，P 预测日上下文 | 输入 → 知识检索 → LLM；预测 → 检索 → 主分析 | 同所有者文档、含时间截止的查询 | V `hits` 数组含版本和引用，P `context` 携带本轮授权资料 | 无匹配、越权、不可用索引 | 方法、回退原因、引用版本及实际模型上下文 | `test_workflow_nodes.py`、`test_workflow.py`、`browser_workflow_knowledge.js` |
| `knowledge-retrieval-v2` 多库知识检索 | V 手动和自动 | 分支 → 多库 → LLM → 输出 | 两库含重复引文与单库错误桩 | `hits` 去重保序，引文传到模型上下文 | 空数组、部分失败和权限拒绝 | 可见实际活动分支、失败库 ID、引用版本 | `test_workflow_nodes.py`、`browser_workflow_knowledge.js` |
| `classifier` 问题分类器 | V 手动和自动，兼容关键词配置 | 输入 → 分类 → 两输出 | 关键词或本地语义模型，固定分类 ID | 命中声明出口，只有对应下游产物 | 未命中走默认，模型返回未声明 ID 报错 | 分类 ID、实际模型/用量、被跳过节点 | `test_workflow_classifier_node.py`、`browser_workflow_classifier.js` |
| `template` 模板转换 | V、S | 具名输入 → 模板 → 输出 | 固定对象、列表、受限 Jinja 条件 | `value` 为确定文本，JSON 模式产物仍为文本 | 缺变量、非法语法、输出界限 | 检查渲染预览、错误位置及下游文本 | `test_workflow_nodes.py`、`browser_workflow_code_template.js` |
| `code` 代码执行 | V、S | 输入 → 受限 Python `main` → 输出 | 数值 `0`、固定命名参数、已声明输出端口 | 具名数字或指定类型，旧表达式仍走 `value` | 非支持语法、类型不符、重试和失败出口 | 对比尝试结果、默认值及实际消费口 | `test_workflow_extended_nodes.py`、`browser_workflow_code_template.js` |
| `document` 文档提取 | V | 文件输入 → 文档提取 → 参数提取 | 同所有者已解析 TXT、多个有序文件 | 单文件 `text` 字符串、多文件 `text` 列表，来源版本保留 | 未就绪、越权、大文本按一次计量 | 对比实际文本与下游字段、文件来源 | `test_workflow_nodes.py`、`test_workflow_extended_nodes.py`、`browser_workflow_data_nodes.js` |
| `extract` 参数提取 | V | 文档文本 → JSON／模型提取 → 输出 | 固定 JSON、必填定义、默认值、Mock 原生工具 | 具名类型字段和提取状态，模型模式记录用量 | 无匹配或错误类型，按策略继续或停止 | 按字段核对状态、实际输入和模型用量 | `test_workflow_nodes.py`、`test_workflow_extended_nodes.py`、`browser_workflow_data_nodes.js` |
| `list` 列表操作 | V、S 普通数组 | 列表 → 筛选／排序／取项 → 输出 | 同排序键对象、空列表、授权文件元数据 | `value`、`first_record`、`last_record` 按配置和实际顺序返回 | 无匹配、越界、缺字段、文件权限 | 核对项顺序、首尾和空返回 | `test_workflow_list_node.py`、`browser_workflow_list_node.js` |
| `assign` 变量赋值 | V 运行/会话；S 运行作用域 | 两轮会话或子图 → 赋值 → 输出 | 声明的布尔、数值和列表，两个会话 | 本轮读取已赋值字段，成功结束后次轮读到会话值 | 类型错误、失败回滚、并发、调试与他人隔离 | 确认作用域、产物与安全回读 | `test_workflow_session.py`、`browser_workflow_session.js`、`browser_workflow_data_nodes.js` |
| `aggregate` 变量聚合 | V、S | 两支路 → 聚合 → 输出 | 互斥/并行支路、分组或命名映射 | `value` 或具名端口保留活跃来源与类型 | 无命中、多个活动值触发互斥错误 | 活跃来源、输出顺序、失败路径和跳过节点 | `test_workflow_nodes.py`、`browser_workflow_data_nodes.js` |
| `branch` 条件分支 | V、S；P 使用图边业务条件 | 输入 → IF/ELIF/ELSE → 聚合/输出 | 多条件同时满足，`0`、`false` 和缺失 | 首条命中出口，未命中走 ELSE | 判空能识别缺失，比较缺失报错 | 出口 ID、未执行支路及汇合结果 | `test_workflow_branch_node.py`、`browser_workflow_branch.js` |
| `iteration` 迭代 | V 父节点，附 S | 列表 → 迭代子图 → 输出 | 并行 `[3,1,2]`，子节点计算 `item`/`index` | `value` 列表按输入顺序，具名结果可扁平化 | 空列表、单项失败、取消、预算 | 子图逐项状态和父任务保序结果 | `test_workflow_extended_nodes.py`、`browser_workflow_repeat_nodes.js`、`browser_workflow_subgraph.js` |
| `loop` 循环 | V 父节点，附 S | 初值 → 循环更新 → 输出 | 初始 `0`，每轮加一，固定退出阈值 | `value` 或具名状态，记录累计轮数和终止原因 | 零轮、轮数上限、错误状态、取消 | 每轮完整合法状态、失败轮、最终出口 | `test_workflow_extended_nodes.py`、`browser_workflow_repeat_nodes.js`、`browser_workflow_lifecycle.js` |
| `human` 人工介入 | V Web 表单 | 输入 → 等待 → 动作或超时 → 输出 | 两个操作者、类型字段、短时限 | 保存确认字段，按动作出口续跑同任务 | 重复、他人、超时、取消、刷新或重启 | 冻结版本、等待与恢复事件、无重复续跑 | `test_workflow_extended_nodes.py`、`browser_workflow_human_output.js`、`browser_workflow_lifecycle.js` |
| `validation` 资料校验 | P 系统和自定义，可调试 | 资料输入 → 校验 → 归档或主分析 | 合成预测、事实及带日期的序列 | `context` 的标的、来源及时间均通过校验 | 标的不一致、过期、事实/序列无效 | 前置校验错误或节点定位、下游已验证输入 | `test_workflow.py`、`browser_workflow_prediction_panels.js` |
| `forecast` 预测归档 | P 整图；调试不写 | 校验 → 归档 → 主分析 | 同一预测及评价定义提交两次 | 保留 `context`、同一 `forecast_id`，`created` 从真到假 | 无定义自动跳过，下游故障仍留回执 | 比较归档事件、节点 ID 和已存记录 | `test_workflow.py`、`browser_workflow_lifecycle.js` |
| `retrieval` MCP 上下文 | P 系统和自定义，可调试 | 已验证资料 → MCP → 主分析 | 只读 stdio 事实和序列，继承/指定绑定 | `context` 追加经验证证据，下游引用可追踪 | 撤权、格式错误、预算或无可用工具 | 实际绑定、工具收发和跳过原因 | `test_workflow.py`、`browser_workflow_prediction_panels.js` |
| `merge` 结果汇总 | P 系统和自定义，可调试 | 预测条件分支 → 合流 → 报告 | 相同预测的两份回执、实际活动分支 | `analysis` 包含活动结论与引文；同归档可汇合 | 不同上下文或冲突，未选路径不参与 | 活动节点、合并来源和最终报告 | `test_workflow.py`、`browser_workflow_prediction_panels.js` |
| `chart` 图表 | P 系统和自定义，可调试 | 主分析 → 图表 → 报告 | 固定有序时间点与单位 | `analysis.charts` 使用该序列，报告含实际图形 | 空序列留限制，错误类型插件被拒绝 | 点数、渲染器 ID、报告图形与版本 | `test_workflow.py`、`test_backend_fixes.py`、`browser_workflow_lifecycle.js` |
| `report` 报告 | P 系统和自定义，可调试 | 图表 → 报告 → 预览／下载 | 预测、证据、合成图表 | HTML 含标的、证据与图表，下载与预览对应 | 错插件、未完成或其他所有者不可取 | 从旧任务重开产物，对比冻结版本和图形 | `test_workflow.py`、`test_backend_fixes.py`、`browser_workflow_lifecycle.js` |
| `delivery` 邮件交付 | P 整图，V 支持来源和收件人引用，含研究模板 | 报告或研究结果 → 邮件 → 回执 | 文件 transport、允许地址、合成数据许可 | `receipt` 为 `simulated`，内容对应报告或研究结果 | 未确认、取消、未授权收件人、重复和本地失败 | 回执状态、任务/节点 ID 与投递文件数量 | `test_workflow.py`、`test_workflow_chat.py`、`test_workflow_research.py`、`browser_workflow_lifecycle.js` |
| `database` 数据库 | P 自定义，可调试 | 校验 → 数据库 → 主分析 | 一次性 SQLite 和带所有者的项目任务库 | `context` 增补允许的计数或归档摘要 | 无匹配/表缺失、查询范围与所有者、只读验证 | 运行摘要中的条数、范围和授权结果 | `test_workflow.py`、`browser_workflow_prediction_panels.js` |
| `model` 旧模型卡片 | 旧草稿导入/回读、替换 | 导入 → 保存 → 刷新 → 替换 | v1 原配置与连线 | 原 ID 与位置保留，替换后可走登记类型 | 原类型阻止发布/运行，列出受影响引用 | 从草稿恢复，已保存历史读原图 | `browser_workflow_migration.js` |
| `trained` 旧训练模型卡片 | 旧草稿导入/回读、替换 | 导入 → 保存 → 刷新 | v1 带版本字段 | 版本字段和位置可读 | 无执行器，保留修复入口 | 草稿与原图版本 | `browser_workflow_migration.js` |
| `review` 旧复核卡片 | 旧草稿导入/回读、替换 | 导入 → 保存 → 刷新 | v1 风险复核配置 | 原字段和连线可读 | 无执行器，替换定位 | 草稿与原历史 | `browser_workflow_migration.js` |
| `custom` 旧自定义卡片 | 旧草稿导入/回读、替换 | 导入 → 保存 → 校验 | 本地虚构类型配置 | 保留卡片与可保存配置 | 校验拒绝未登记执行器 | 草稿回读和按节点定位 | `browser_workflow_migration.js`、`test_workflow_nodes.py` |
| 未知类型 | 旧草稿导入/回读、替换 | 导入 → 刷新 → 替换 | 未知类型、敏感字段和下游引用 | 原类型名及可保存字段保留，替换沿用 ID | 清除敏感字段、阻止旧卡执行 | 比较导入导出、受影响引用、历史快照 | `browser_workflow_migration.js`、`browser_workflow_node_upgrade.js` |
| `tool.config.tool=prediction_check` | P 调试/运行 | 校验 → 工具 | 置信度 `0.8`、无置信度 | `confidence=0.8`，`ready=true` | 无置信度时未就绪，必需时失败 | `node_result.summary`、调试产物 `data.summary` | `test_workflow.py` |
| `tool.config.tool=facts_audit` | P 调试/运行 | 校验 → 工具 | 有来源的事实、空事实 | `count` 数字、`sources` 列表 | 空事实未就绪 | 同名工具事件与实际来源 | `test_workflow.py` |
| `tool.config.tool=series_audit` | P 调试/运行 | 校验 → 工具 | 固定序列、空序列 | `series` 列表含 `points`、首末时间 | 空序列未就绪 | 同名工具事件核对点数和单位 | `test_workflow.py` |
| `tool.config.tool=forecast_history` | P 调试/运行 | 校验 → 工具 | 两所有者的同标的归档 | `rows` 只含获准归档 | 其他所有者或无结果未就绪 | 同名工具事件和归档来源 | `test_workflow.py` |
| `tool.config.tool=mail_check` | P 调试/运行 | 校验 → 工具 | 文件传输与白名单 | `requested`、授权计数、`ready` | 未开启或未允许收件人 | 同名工具事件，邮件预检无投递副作用 | `test_workflow.py` |
| `chart.config.renderer=chart_line` | P 新建配置/运行 | 主分析 → 折线 → 报告 | 两个以上有序点，空序列 | 报告包含折线数据及正确单位 | 空序列跳过并记录原因 | 图表事件、报告和实际点 | `test_workflow.py`、`test_plugins.py` |
| `chart.config.renderer=chart_bar` | P 新建配置/运行 | 主分析 → 分组柱状图 → 报告 | 已验证多序列，错误渲染器配置 | 图表产物使用指定分组渲染器 | 禁止使用报告插件充当图表插件 | 冻结渲染器 ID、报告和数据 | `test_workflow.py`、`test_plugins.py` |
| `report.config.renderer=report_html` | P 新建配置/运行 | 图表 → HTML → 下载 | 报告内容含证据和图形 | HTML 报告可读、可下载 | 无报告或越权访问被拒绝 | 版本、报告预览、下载内容 | `test_workflow.py`、`test_backend_fixes.py` |
| `report.config.renderer=report_dashboard` | P 新建配置/运行 | 数据与分析 → 概览报告 → 下载 | 合成模型输出与已校验时间序列 | 概览 HTML 含预测与分析数据 | 未知渲染器定位到报告 | 实际 renderer ID 与报告产物 | `test_workflow.py`、`test_plugins.py` |
| `report.config.renderer=report_evidence` | P 新建配置/运行 | 数据与分析 → 来源核对报告 → 下载 | 带引文的分析及空证据样本 | 来源核对 HTML 含实际引文 | 无证据时呈现当前限制 | 实际 renderer ID、证据与报告产物 | `test_workflow.py`、`test_plugins.py` |
| `report_text` | 插件注册表，工作流要求 HTML | 插件渲染；尝试选择文本渲染器 | 合成报告 | 文本插件单独可用 | 工作流节点库不提供，配置校验拒绝 | 无工作流运行事件，错误定位到报告节点 | `test_plugins.py`、`test_workflow.py` |
| `tool.binding=stock:daily_bars` | V 股票问答 Agent、综合研究模板 | 标的输入 → 日线工具 → 分析 → 输出 | 固定合成交易日、越界日期 | 日线来源、窗口及点数可追溯，分析读取实际结果 | 无行情、缺标的、查询边界 | 核对工具执行次数、参数、来源和报告 | `test_workflow_stock.py`、`test_workflow_research.py`、`browser_workflow_stock.js` |
| `human.config.dialog=mail_confirm` 研究邮件确认 | V 综合研究模板预设 | 回复 → 确认 → 收件人 | 文件传输、已生成的研究结果 | 发送动作进入收件人表单 | 取消后保留研究结果 | 同一任务等待、确认动作与后续路径 | `test_workflow_research.py`、`browser_workflow_research.js` |
| `human.config.dialog=mail_recipient` 研究邮件收件人 | V 综合研究模板预设 | 确认 → 收件人 → 交付 | 文件传输、授权邮箱 | 具名 `recipient` 交给邮件节点，只创建一份回执 | 取消、非法邮箱、重复提交、刷新 | 同一任务第二次等待、动作及对应回执 | `test_workflow_research.py`、`browser_workflow_research.js` |

系统模板的 10 个 `actualKey` 按相同类型逐项核对。它们是 `input`、`validate`、`forecast`、`knowledge`、`tools`、`main`、`merge`、`charts`、`report`、`mail`。子流程允许 `input`、`output`、`code`、`template`、`list`、`branch`、`aggregate`、`assign`。另外用旧代码表达式、旧模板、旧输出和旧人工出口覆盖确定性升级，核对原节点 ID、端口边与历史结果。独立插件登记且未暴露为节点配置的插件，以工作流目录排除验证为准。

## 实际清点

- 目录 API 与画布共 **29 个登记类型、3 个自动入口、5 类旧草稿兼容卡片**。目录探查实插入了 **21 个通用下游类型**，另建用户输入。预测设置逐一打开了 **12 种**节点配置。`input`、`analysis`、`knowledge`、`tool`、`delivery` 跨两种流程。子图内部的 8 种类型不重复计数。
- 工作流登记 **5 个预测只读工具变体、5 个可绑定的渲染插件**，另有股票日线工具绑定。`report_text` 登记在独立插件目录，工作流报告要求具有 HTML 能力。通用 `delivery` 要求实际的授权确认路径。预测 `forecast` 和 `delivery` 不开放直接单节点调试。
- 左侧流程目录有 **3 个内置模板**，分别为系统分析、股票问答 Agent 和股票综合研究。研究模板另包含邮件确认与收件人两个预设。系统预测模板的可选知识、MCP、归档和通知按任务输入和授权启用。

## 逐节点结果

后端证据见[最终回归索引](../.tmp/workflow-retest-20261203/verification.md)。下表的截图和结果来自本轮一次性控制台。多个类型共用一个场景时，依据该场景内的节点配置、事件和最终产物判断。

| 节点或入口 | 本轮状态 | 实测结果与证据 |
| --- | --- | --- |
| `input` | 通过 | 文件选择、必填错误、默认 `0`/`false`、双入口、刷新恢复、替换入口保留节点 ID 并可撤销。[输入回读](../.tmp/workflow-retest-20261203/input/passed.png) |
| `input.config.schedule` | 通过 | 编辑入口配置、测试运行、真实到期一次、停止及版本绑定。[定时任务](../.tmp/workflow-retest-20261203/schedule/timeline.png) |
| `input.config.webhook` | 修复后通过 | 回环签名收件及回放。无效 UTF-8 返回 400，修正后可用原事件 ID 提交。[Webhook 历史](../.tmp/workflow-retest-20261203/webhook/timeline.png) |
| `input.config.integration` | 修复后通过 | Push、Release、Ping、事件筛选与去重。无效展示字段在登记投递前拒绝。[Push](../.tmp/workflow-retest-20261203/github-push/timeline.png) · [Release](../.tmp/workflow-retest-20261203/github-release/timeline.png) |
| `answer` | 通过 | 流程对话有序回复，后续失败保留已发事件，未命中路径不交付。股票问答流式结果刷新后可读。[股票回复](../.tmp/workflow-retest-20261203/stock-stream/answer.png) |
| `output` | 通过 | 命名输出、输入类型、排序、活动支路与最终产物一致。[具名输出](../.tmp/workflow-retest-20261203/human-output/output.png) |
| `llm` | 通过 | 档案、Schema、调试、推理与用量、异常出口、SSE 和终止用例。检索引文实际进入模型节点。[模型回放](../.tmp/workflow-retest-20261203/llm/model-timeline.png) |
| `analysis` | 通过 | 通用 Agent 使用只读工具与异常出口，预测 Agent 用模型调用记录及证据生成报告。[通用](../.tmp/workflow-retest-20261203/agent/passed.png) · [预测](../.tmp/workflow-retest-20261203/prediction-agent/replay.png) |
| `tool` | 通过 | 通用 MCP 桩断言实际 Schema、输出与撤权。预测 5 个变体实调并留下摘要。股票工具绑定在内置流程中读取合成日线。 |
| `http` | 通过 | cURL、实际请求 Header、查询插值、类型化正文、503 重试及异常口。[HTTP 成功](../.tmp/workflow-retest-20261203/http/success.png) · [异常](../.tmp/workflow-retest-20261203/http/failure.png) |
| `knowledge` | 通过 | 查询/条件/库配置、两份资料分别命中、历史保留版本。预测在当前任务授权范围内补充上下文。[知识回放](../.tmp/workflow-retest-20261203/knowledge-single/replay.png) |
| `knowledge-retrieval-v2` | 通过 | 分支命中检索和模型，旁路只产出 `bypassed`，两条分支均检查跳过项。API 断言部分失败、引文去重。[旁路](../.tmp/workflow-retest-20261203/knowledge-multi/bypass.png) · [模型引用](../.tmp/workflow-retest-20261203/knowledge-multi/model-context.png) |
| `classifier` | 通过 | 模型档案、视觉、词法兼容、稳定分类 ID 和真实路由。[分类回放](../.tmp/workflow-retest-20261203/classifier/replay.png) |
| `template` | 通过 | Jinja2 文本、具名绑定、缺值错误、下游、刷新回放和子图。[模板执行](../.tmp/workflow-retest-20261203/code-template/replay.png) |
| `code` | 修复后通过 | 上游绑定、命名结果、异常策略。子图中的实际重试与默认出口保存在逐轮记录。[代码回放](../.tmp/workflow-retest-20261203/code-template/replay.png) |
| `document` | 通过 | 选入已解析文件，提取结果进入参数节点，ACL 拒绝与输出预算用例通过。[文档流程](../.tmp/workflow-retest-20261203/data/runtime.png) |
| `extract` | 通过 | 本地 JSON 和模型提取、字段校验/用量、文件到提取和迭代的产物。[调试](../.tmp/workflow-retest-20261203/data/debug.png) |
| `list` | 修复后通过 | 筛选、排序、选择、空结果、文件属性与回放。嵌套布尔值和数字按类型比较。[列表回放](../.tmp/workflow-retest-20261203/list/replay.png) |
| `assign` | 通过 | 布尔 `false` 与文本赋值跨节点读取，会话值跨轮、失败回滚、身份及调试隔离。[会话赋值](../.tmp/workflow-retest-20261203/session/passed.png) |
| `aggregate` | 通过 | 两组具名输出保留文本和布尔类型，分支独占及缺失策略有回归。[聚合配置](../.tmp/workflow-retest-20261203/data/aggregate.png) |
| `branch` | 修复后通过 | IF/ELIF/ELSE、短路、未执行出口、旧路径与嵌套 JSON 类型比较。[分支回放](../.tmp/workflow-retest-20261203/branch/replay.png) |
| `iteration` | 修复后通过 | 并行保序、子图具名输出、失败轮及取消。新增用例断言 `[4,0]` 和默认值所经历的两次尝试。[迭代与循环](../.tmp/workflow-retest-20261203/repeat/replay.png) · [子图默认值回放](../.tmp/workflow-retest-20261203/subgraph-default/child-default.png) |
| `loop` | 修复后通过 | 零轮、上限、状态更新、退出原因和子图逐轮回放使用同一事件收集逻辑。[子图回放](../.tmp/workflow-retest-20261203/subgraph/replay.png) |
| `human` | 修复后通过 | 新动作立即产生出口，字段必填，刷新恢复暂停，超时、取消、重复提交、所有者和续跑受控。[等待](../.tmp/workflow-retest-20261203/human-output/waiting.png) · [回放](../.tmp/workflow-retest-20261203/human-output/replay.png) |
| `validation` | 通过 | 预测、事实、序列进入预测流程，坏数据前置阻断；配置和校验记录可见。[校验配置](../.tmp/workflow-retest-20261203/prediction-panels/evidence.png) |
| `forecast` | 通过 | 发布预测归档，重复键复用、下游失败留回执、无定义跳过。[归档配置](../.tmp/workflow-retest-20261203/prediction-panels/forecast.png) |
| `retrieval` | 通过 | 可选授权工具、Mock MCP 事实/证据、当前权限和预算生效。[上下文配置](../.tmp/workflow-retest-20261203/prediction-panels/context.png) |
| `merge` | 通过 | 活跃路径、相同预测两个归档回执可汇合，冲突或非法图有定位。[汇总配置](../.tmp/workflow-retest-20261203/prediction-panels/merge.png) |
| `chart` | 通过 | 确定序列生成两张图，分别检查实际 SVG 与报告，空序列及错误插件按契约处理。[图表配置](../.tmp/workflow-retest-20261203/prediction-panels/charts.png) |
| `report` | 修复后通过 | 预测模板生成带图的 HTML，任务回看原版本。研究报告可从流程对话、任务详情及历史菜单下载，取消保留的报告也通过内容检查。[预测运行](../.tmp/workflow-retest-20261203/lifecycle/passed.png) · [研究历史菜单](../.tmp/workflow-retest-20261203/stock-research/history-menu.png) |
| `delivery` | 修复后通过 | 文件通道返回 `simulated`，两收件人的回执和错误按实际节点 ID 归档，重复提交无额外文件。研究确认的分支也通过回归。[邮件配置](../.tmp/workflow-retest-20261203/prediction-panels/delivery.png) |
| `database` | 通过 | 一次性 SQLite 只读查询、项目任务库归属、标的和限制、调试。另验连接 UI。[数据库配置](../.tmp/workflow-retest-20261203/prediction-panels/database.png) |
| `model` | 兼容通过 | 导入已存配置，保存刷新保留原类型及修复入口。[兼容回读](../.tmp/workflow-retest-20261203/migration/passed.png) |
| `trained` | 兼容通过 | 旧卡和模型标识保留，可替换为登记类型。[兼容回读](../.tmp/workflow-retest-20261203/migration/passed.png) |
| `review` | 兼容通过 | 展示旧复核卡及修复路径，旧类型校验阻止执行。[兼容回读](../.tmp/workflow-retest-20261203/migration/passed.png) |
| `custom` | 兼容通过 | 保存并回读自定义旧卡，校验定位缺少执行器。[兼容回读](../.tmp/workflow-retest-20261203/migration/passed.png) |
| 未知类型 | 兼容通过 | 旧类型名、ID、位置及可存配置保留，可替换，敏感数据过滤。[兼容回读](../.tmp/workflow-retest-20261203/migration/passed.png) |
| `prediction_check` | 通过 | 调试 `confidence` 值与 `ready`，同一 `node_result` 能回读。 |
| `facts_audit` | 通过 | `count` 与来源真实对应，空事实 `required` 检查拦截。 |
| `series_audit` | 通过 | 点数、首末时间来自合成序列，缺失序列可诊断。 |
| `forecast_history` | 通过 | 同标的授权历史的行数和边界校验，已归档记录可消费。 |
| `mail_check` | 通过 | 文件模式和授权计数正确，无通知返回未就绪，预检无投递。 |
| `chart_line` | 通过 | 指定渲染器执行，报告实际 SVG 含折线元素。 |
| `chart_bar` | 通过 | 指定柱状渲染器执行，HTML 内数据与登记版本一致。 |
| `report_html` | 通过 | 原 HTML 报告与实际渲染来源记录相符。 |
| `report_dashboard` | 通过 | 预测 run 内渲染 HTML，产物文件记录插件 ID。 |
| `report_evidence` | 通过 | 预测 run 内渲染来源报告，产物文件记录插件 ID。 |
| `report_text` | 条件限制 | 独立渲染通过，预测工作流目录和校验要求可渲染 HTML。 |
| `stock:daily_bars` | 通过 | 问答、流式问答和研究夹具使用两条行情，产物与图表含 `1490.0`。[股票图表](../.tmp/workflow-retest-20261203/stock-qa/answer.png) |
| `mail_confirm` | 通过 | 选派后才进入收件人，拒绝保留研究结果。[确认](../.tmp/workflow-retest-20261203/stock-research/mail-confirm.png) |
| `mail_recipient` | 通过 | 回执对应输入地址，取消及重放无额外邮件。[收件人](../.tmp/workflow-retest-20261203/stock-research/mail-recipient.png) |

## 问题与修正

| 复现 | 实际与原因 | 修复与回归 |
| --- | --- | --- |
| 新建人工节点，选择 Web 应用，添加操作 | 依赖未定义的 `config`，草稿序列化提前失败，画布不生成动作出口 | 从当前 `cfg` 读取邮件对话预设。完整配置、调试选动作、保存、刷新和回放通过。`workflow-node-ui.js`，`browser_workflow_human_output.js` |
| 预测图改邮件节点 ID，向两个授权地址做文件投递 | 逐收件人事件挂到 `mail` 固定 ID，且自定义图缺少汇总回执 | 通知链记录实际节点 ID 与投递状态。成功、失败、同键复用和两份文件实测。`test_prediction_delivery_events_use_the_executed_node_id` |
| 迭代 `[3,0]`，子代码 `12/item`，失败重试一次并使用默认 `0` | 产物 `[4,0]` 正确，但回放没有子代码尝试和所用出口 | 逐轮事件保留尝试、错误码和出口，面板可展开。`test_iteration_replays_child_code_attempts_and_default_exit` |
| IF 条件和列表筛选比较嵌套 JSON 的 `false` 与 `0` | 容器相等性沿用了 Python 的布尔数值等价，进入错误出口或选中多余项 | 现代分组条件和列表管线按嵌套变量类型比较。数值 `1` 和 `1.0` 仍相等，旧单条条件与旧列表过滤沿用其原比较语义。`test_grouped_conditions_distinguish_booleans_from_numbers_inside_json`、`test_filter_keeps_nested_boolean_and_number_values_distinct` |
| 已签名触发含无法编码的文本，再修正文本重送相同 ID | 计算指纹或者显示链接时报错，某些投递 ID 已被占用 | 签名 Webhook 和编辑器测试共同验证 UTF-8 JSON，GitHub 检查分支及 Release 文本。拒绝发生在登记前，原 ID 修正后可重试。`test_workflow_webhook.py`、`test_workflow_github.py` |
| 打开工作流历史菜单下载研究报告、读取历史或切换记录身份 | 历史回调引用未定义的 `deletedRecords`，任务记录切换还清理了不存在的状态 | 工作流历史的删除标记按所有者管理，记录页清除错误引用，旧请求不能重新加入刚删除的记录。`workflow-chat.js`、`desktop-records.js`，浏览器研究流程及模式切换 |

本次修复基于 `codex/account-pages-full-width` 上的 `3f62fdb` 和当前工作区，保留原先的账户页、日历和构建脚本改动。没做数据迁移。旧快照继续使用保存时的图、报告和事件，新增事件只在后续运行产生。触发器仍按已启用的版本运行，原签名、收件人授权、所有者和模式校验保持。嵌套 JSON 的现代条件与列表筛选会在新版执行代码下获得修正后的匹配结果。

## 复跑与范围

最终按测试文件分组运行，同一批代码上工作流 **153 项通过**。模式隔离 **9 项**、运行生命周期 **36 项**、报告下载 **1 项**、渲染器 **7 项**均通过。预测组运行 **76 项**，其中 **1 项**因 Windows 缺少符号链接权限跳过。控制台已重建，资源一致性和增长预算检查、Ruff、修改的浏览器脚本语法检查及 `git diff --check` 均通过。

gstack 浏览器 **33 个场景通过**。从目录中的默认系统模板完成预测，再从可编辑的预测版本验证两张图、归档 ID、`simulated` 回执及旧版本回放。通用组合流程实跑检索命中及旁路，保留模型实际收到的引文。挂起运行离页、刷新、进入任务记录并取消后恢复成只读历史。流程对话模拟提交回执断线并用原标识恢复。任务 ID 和各截图链接见[最终回归索引](../.tmp/workflow-retest-20261203/verification.md)。

```powershell
.venv/Scripts/python.exe scripts/build_console.py
.venv/Scripts/python.exe scripts/build_console.py --check --check-budget
.venv/Scripts/python.exe -m unittest discover -s tests -p 'test_workflow*.py' -v
.venv/Scripts/python.exe -m unittest discover -s tests -p 'test_mode_isolation.py' -v
.venv/Scripts/python.exe -m unittest discover -s tests -p 'test_runtime_lifecycle.py' -v
.venv/Scripts/python.exe -m unittest discover -s tests -p 'test_forecast*.py' -v
.venv/Scripts/python.exe -m unittest discover -s tests -p 'test_backend_fixes.py' -v
.venv/Scripts/python.exe -m unittest discover -s tests -p 'test_plugins.py' -k RendererTests -v
git diff --check
```

Windows 运行时用短的仓库临时目录设置 `TMP` 和 `TEMP`，用 `NO_PROXY=127.0.0.1,localhost` 保留回环访问。gstack 使用本机已安装的 Windows daemon。场景、启动参数、继续阶段和截图由[本轮浏览器脚本](../.tmp/workflow-retest-20261203/run-browser.ps1)记录。自动触发、LLM、知识、行情和邮件使用回环、合成数据、受控传输和本机文件。真实 SMTP、互联网模型、行情供应商、GitHub 公开回调、外部向量检索服务受配置条件限制。

## 后续实施计划

- [x] 将 33 个 gstack 场景的夹具参数、阶段信号及回读流程收进仓库，提供列表、指定场景和整组运行入口。用目录、流程回放、模型和签名触发场景验证正常路径。
- [x] 每场使用一次性工作区，等待端口就绪后打开控制台，结束时关闭夹具和浏览器。失败保留截图及错误、返回非零状态。用占用端口的夹具验证失败路径及进程归属。
- [x] 使用新入口分四组复跑，33 项通过。核对每场结果、截图、夹具日志和退出状态，并检查了 27 个回环端口。窄屏对话通过实际提交验证，端口占用实验返回非零且后续场景通过。[复跑入口](../scripts/run_workflow_browser.py) · [使用说明](professional-workflow.md#批量复跑浏览器场景) · [本轮验证证据](../.tmp/workflow-browser/verification.md)

## 复跑工具的结果校验计划

- [x] 复现两个证据缺口。gstack 启动失败时场景摘要为空，场景都通过但清理失败时，JSON 只显示已通过的场景。
- [x] 保留 `summary.json` 的场景索引，新增 `run.json` 批次状态、退出码、场景计数和错误阶段。启动失败、单项失败后继续、清理失败和中断均有回归。
- [x] 将 7 项故障回归用例接入现有 Linux 与 Windows 轻量 CI。本机单元测试和 4 个 gstack 场景通过。缺少 gstack 时报告启动失败；占用 Webhook 端口时，批次记一失败一通过，且 8 个核对端口在复跑结束后均无监听。GitHub 托管矩阵尚未运行。[通过批次](../.tmp/workflow-browser/run-3ydzbnga/run.json) · [启动失败](../.tmp/workflow-browser/run-hqyheiir/run.json) · [混合结果](../.tmp/workflow-browser/run-135xyuu2/run.json)
