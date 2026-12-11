# 桌面专业模式工作流

通用变量流程可添加「训练模型预测」节点。原 `trained` 卡片继续以兼容草稿显示，迁移时在新节点中绑定训练版本及快照。参见[统一模型目录和节点配置](model-services.md)。

[2026-12-01 逐节点验收](professional-workflow-acceptance.md) 覆盖 29 种节点、3 种自动触发、5 种兼容卡片和 5 个预测内置工具变体，并附复跑结果和截图。

## 数据契约、入口和交付

### 节点版本规则

专业模式工作台中的 LLM、Agent、问题分类器、条件分支、知识检索、人工介入、输出、模板转换、代码执行、文档提取器、变量聚合器、变量赋值、循环和迭代统一使用新版面板。后续重构的节点沿用同一规则，新建和编辑只提供当前配置入口。

打开旧流程、导入或恢复草稿时，画布会转换能识别的配置。原保存版本和历史快照仍可查看。流程目录会将待升级的已保存流程标为「待保存新版」，从画布保存后可从流程对话启动。已启用的自动触发器绑定原发布版本，保存新版后通过原入口重新启用该版本。

- LLM 保留原来 SYSTEM、ASSISTANT、USER 的顺序，写成有序消息。Agent 使用当前策略配置。旧关键词分类保留分类名称和出口，关键词转入分类说明，由模型执行分类。需提供可用模型，并复核转换后的分类结果。
- 条件分支将单条规则转换为条件组。知识检索将单库引用纳入统一的知识库列表。人工确认转换为 Web 表单和提交流程动作。
- 模板转换将原占位符转换为受限 Jinja2 表达式，保留原有 JSON 文本格式。旧代码表达式转换为 `main`，下游原标量引用改为命名结果 `result`。
- 输出统一采用命名字段。原单值或模板保存为命名结果 `result`，保留原文本或 JSON 类型。迭代和循环的子流程会继续从该字段取原单值。遇到多条候选输入连线且无法唯一推断来源时，画布会要求重新选择来源。

画布状态栏和流程目录显示「通用变量流程」或「预测分析流程」。通用画布中的分析专属节点会注明需要的上游数据。节点库中的「打开预测分析模板」切换到本机分析模板草稿，「打开通用变量草稿」可以回来继续。内置工具和图表、报告插件在预测画布应用，切换时保存原草稿和视口。

通用流程从唯一的 `input` 节点读取字段定义。手动入口可用于画布调试或流程对话，保存的可运行手动版本可从对话目录启动。计划、Webhook 和 GitHub 通过启用的版本启动。通用流程可使用 `output` 交付命名结果，也可使用 `answer` 在手动流程中交付有序文本。在一次成功运行中，回复按节点实际执行顺序回放，结构化输出单独保存在运行产物中。执行到回复后发生后续错误时，已经执行的回复仍可从事件中读取。预测分析沿用预测请求、校验后上下文、分析结果、报告及授权送达回执的端口契约。

服务端按提交快照校验入口、可达交付、类型化端口、活动分支、变量作用域及已登记依赖。汇合节点等待其活动上游，执行器按拓扑顺序处理分支。错误草稿仍可保存。更改字段时，设置面板列出受影响的连线和变量引用。沿用项目现有的节点 ID、出口 ID、配置键和快照格式。旧流程缺省模型配置仍按运行入口所选模型、主角色模型、工作区默认模型依次继承。历史快照继续使用原图、版本、节点和任务 ID，旧记录中的模型详情以当时持久化的事件为准。

设计参考 [Workflow 与 Chatflow](https://docs.dify.ai/zh/cloud/use-dify/build/workflow-chatflow)、[编排逻辑](https://docs.dify.ai/zh/cloud/use-dify/build/orchestrate-node)、[开始节点](https://docs.dify.ai/zh/cloud/use-dify/nodes/start) 和 [版本控制](https://docs.dify.ai/zh/cloud/use-dify/build/version-control)。以下每项记录项目可用的实际语义和可复跑的验证入口。

### 官方目录的 24 项核对

1. **用户输入 `input`（通用）**。手动入口默认声明空字段列表，正文进入 `message`。字段可设标签、说明、类型、必填、选项、默认值和预填。服务端检查重复、类型、大小与资料归属，保留合法的 `0`、`false`、空对象和空列表。必填文件列表需要文件。证据为 `test_entry_defaults_select_and_prefill_match_both_entry_points`、`test_typed_files_validate_ownership_and_expose_extraction_metadata` 和 `browser_workflow_start.js`。[用户输入](https://docs.dify.ai/zh/cloud/use-dify/nodes/user-input)
2. **定时触发 `input.config.schedule`（通用）**。支持每日、IANA 时区、触发消息和字段默认值，初始时刻为 09:00，时区为 Asia/Shanghai。启用与测试使用指定版本，SQLite 保存下次触发和已触发槽位。重启后处理持久化的到期槽位，超出补跑窗口则标记错过，随后计算下一次时刻。历史显示计划时刻、实际开始、执行版本。证据为 `test_due_slot_is_persistent_deduplicated_and_frozen` 和夏令时测试。[定时触发器](https://docs.dify.ai/zh/cloud/use-dify/nodes/trigger/schedule-trigger)
3. **集成触发 `input.config.integration`（通用）**。GitHub 支持仓库握手确认、分支推送过滤、Release 发布及预发布选择。验证原生签名、仓库标识、投递去重与首次接收的版本。历史包含仓库、事件、投递 ID、分支或标签。其他供应商需要独立接收器和订阅实现。证据为 `test_workflow_github.py` 和 `browser_workflow_github.js` 的 Push、Release 两种用例。[集成触发器](https://docs.dify.ai/zh/cloud/use-dify/nodes/trigger/plugin-trigger)
4. **Webhook `input.config.webhook`（通用）**。默认使用私有资料范围。用配置中的回调地址、HMAC 签名和请求约定接收 JSON，验证载荷大小、幂等键和启用版本。轮换密钥保留去重记录。测试入口和真实投递各自记录来源。证据为 `test_workflow_webhook.py` 和 `browser_workflow_webhook.js`。[Webhook 触发器](https://docs.dify.ai/zh/cloud/use-dify/nodes/trigger/webhook-trigger)
5. **大语言模型 `llm`（通用）**。支持继承、节点指定和共享模型档案，有序消息、知识引用、按能力启用的视觉与流式响应，以及本地校验的结构化输出。可单节点调试，也可从保存版本运行并重开执行记录。详见下文“配置 LLM 节点”。[大语言模型](https://docs.dify.ai/zh/cloud/use-dify/nodes/llm)
6. **多库知识检索 `knowledge-retrieval-v2`**。在通用变量流程中同时检索多个工作区知识库，合并文本命中并保留各自的可追溯引用。图片检索、Dify Agent 知识库接入和外部重排属于后续集成范围。[Dify Agent 知识检索](https://docs.dify.ai/zh/cloud/use-dify/nodes/knowledge-retrieval-v2)
7. **经典知识检索 `knowledge`（通用）**。面板选择文本变量和当前资料范围内的一到多个知识库。`result` 和 `hits` 输出相同的命中数组，包含引文和来源版本。可调召回条数、分数阈值和元数据过滤。[经典知识检索](https://docs.dify.ai/zh/cloud/use-dify/nodes/knowledge-retrieval)
8. **直接回复 `answer`（通用手动）**。新增空回复模板，支持连线可达的上游值，产生 `value` 和独立文本回复事件。可串联或分支，历史只呈现运行过的回复，并支持继续流向输出。自动触发使用 `output`。图像、文件及模型流式片段需要专用交付支持。证据为 `test_manual_reply_order_and_final_output_follow_actual_branches` 和 `browser_workflow_llm.js`。[直接回复](https://docs.dify.ai/zh/cloud/use-dify/nodes/answer)
9. **输出 `output`（通用）**。在两列编辑器中将输出名称映射到上游变量，支持拖动排序。服务端校验名称、类型和可达路径，各节点的实际结果按执行顺序保存。[输出](https://docs.dify.ai/zh/cloud/use-dify/nodes/output)
10. **Agent `analysis`（通用）**。可选择 FunctionCalling、ReAct 或顺序调用。在节点面板配置模型、授权只读 MCP 工具、指令、知识上下文、查询、当前轮文件、迭代上限、输出和异常处理。单节点调试与整图运行均记录模型、工具、用量和出口。[Agent](https://docs.dify.ai/zh/cloud/use-dify/nodes/agent)
11. **问题分类器 `classifier`（通用）**。使用模型语义分类，初始提供两个分类卡片。分类标题、描述和出口 ID 独立，模型、输入变量、视觉、高级设置、输出和下一步按节点专用面板配置。上次运行显示命中的出口、实际模型和供应商用量。 [问题分类器](https://docs.dify.ai/zh/cloud/use-dify/nodes/question-classifier)
12. **条件分支 `branch`（通用）**。专用面板提供 IF、ELIF、ELSE 和分支下游入口。每个 IF／ELIF 可用 AND 或 OR 组合条件，按顺序只运行首个命中的出口。支持按类型比较文本、数字和列表，运行记录显示实际检查和命中结果。升级时保留出口 ID。 [If-Else](https://docs.dify.ai/zh/cloud/use-dify/nodes/ifelse)
13. **人工介入 `human`（通用）**。配置 Web 应用表单、用户操作、按钮样式和超时。运行所有者可提交响应，流程沿所选操作或 TIMEOUT 继续。加密等待检查点支持恢复已挂起的运行。[人工介入](https://docs.dify.ai/zh/cloud/use-dify/nodes/human-input)
14. **迭代 `iteration`（通用）**。子流程以 `item` 和从 0 开始的 `index` 为局部输入，可选择结果字段、顺序或并行执行、错误响应与单层扁平化。输出保持输入顺序，并记录处理和失败项数量。[迭代](https://docs.dify.ai/zh/cloud/use-dify/nodes/iteration)
15. **循环 `loop`（通用）**。可用固定值或上游变量初始化具名状态，按轮传递并输出最终值。可组合终止条件、设置轮数上限或使用子流程的布尔退出标记。[循环](https://docs.dify.ai/zh/cloud/use-dify/nodes/loop)
16. **代码 `code`（通用）**。通过 `main` 接收命名输入并返回声明过的字段。配置及运行均校验允许的操作、输出类型和预算。证据为 `test_code_main_outputs_retry_defaults_and_exception_route`。[代码](https://docs.dify.ai/zh/cloud/use-dify/nodes/code)
17. **模板转换 `template`（通用）**。使用受限 Jinja2，可绑定最多 12 个命名输入，在模板内访问嵌套字段，也可插入 `vars["节点ID.字段名"]`。支持条件、比较与单层循环，输出类型为文本。证据为 `test_jinja_template_bindings_and_list_records_survive_save_and_run` 和 `browser_workflow_transform.js`。[模板转换](https://docs.dify.ai/zh/cloud/use-dify/nodes/template)
18. **变量聚合 `aggregate`（通用）**。新节点默认互斥汇合，可启用分组，每组独立输出一个活动分支的同类型值。列表收集和命名对象可合并并行来源。旧流程按已保存的模式运行。[变量聚合器](https://docs.dify.ai/zh/cloud/use-dify/nodes/variable-aggregator)
19. **文档提取 `document`（通用）**。同一个选择器接收单文件或文件列表，`text` 分别输出字符串和字符串列表。原 `value`、文件和来源字段仍可读取。文件按资料范围和所有权校验，解析格式取决于项目的知识库处理能力。[文档提取器](https://docs.dify.ai/zh/cloud/use-dify/nodes/doc-extractor)
20. **变量赋值 `assign`（通用）**。一个节点可配置多条赋值规则，分别选择本次运行或流程对话作用域。支持上游覆盖、设置固定 JSON 值、恢复会话默认值和追加会话列表。[变量赋值器](https://docs.dify.ai/zh/cloud/use-dify/nodes/variable-assigner)
21. **参数提取 `extract`（通用）**。从自然语言或 JSON 文本提取具名字段。新版面板支持模型参数、视觉文件、参数编辑、工具 Schema 导入和会话记忆。下游按字段读取，诊断信息可在运行记录中查看。[参数提取器](https://docs.dify.ai/zh/cloud/use-dify/nodes/parameter-extractor)
22. **HTTP 请求 `http`（通用）**。从服务端授权的 HTTPS 目标中选择方法和地址，支持 cURL 导入、变量插值、正文类型、分项超时、重试和异常出口。成功时输出状态码、正文和响应头。[HTTP 请求](https://docs.dify.ai/zh/cloud/use-dify/nodes/http-request)
23. **列表操作符 `list`（通用）**。从上游列表或文件列表选取数组，组合筛选、排序与取项。具名端口提供结果列表及首尾记录，旧版流程继续读取原有输出。[列表操作符](https://docs.dify.ai/zh/cloud/use-dify/nodes/list-operator)
24. **工具 `tool`（通用 MCP／预测内置）**。通用流程仅列工作区主角色授权的只读 MCP，绑定失效时保留原标识。上游对象经 MCP 工具当前的输入 schema 和调用预算校验。预测模式走登记的内置工具和业务上下文端口。证据为 `test_variable_agent_tool_and_structured_model_are_checked`、`test_mcp_picker_exposes_only_main_role_enabled_read_tools` 和 `test_workflow_tool_catalog_debug_and_required_checks`。[工具](https://docs.dify.ai/zh/cloud/use-dify/nodes/tools)

### 预测专属与兼容节点

- **资料输入 `input`** 从任务或会话沿用标的、预测时间、有效期、周期、事实、目标和约束。保留系统模板的 `prediction` ID。证据为 `test_system_default_uses_real_anchor_and_skips_optional_steps`、`test_pinned_versions_inputs_owner_scope_and_idempotence`。
- **资料校验 `validation`** 执行预测、可用时间、来源、序列和事实约束，从请求产生已验证的上下文。证据为 `test_rejects_invalid_graph_and_reports_preflight` 及预测任务契约测试 `test_forecast_tasks.py`。
- **预测归档 `forecast`** 有评价定义时固定预测、参考数据和评价口径。缺评价定义及单节点调试跳过归档。完整运行保留归档证据及版本身份。证据为 `test_forecast_tasks.py` 和 `test_forecast_console.py`。
- **预测知识检索 `knowledge`** 使用预测日期和当前资料范围。需本轮授权才将经过校验的原引用和版本交给预测模型。证据为 `test_knowledge_reference_requires_explicit_allowlist` 和 `test_system_default_uses_real_anchor_and_skips_optional_steps`。
- **MCP 上下文 `retrieval`** 默认继承主角色工具，可指定已授权只读工具，预算和调用结果写入事件。证据为 `test_debug_mcp_mail_and_cancel_are_visible_in_task_history`、`test_mcp_picker_exposes_only_main_role_enabled_read_tools`。
- **主分析 `analysis`** 使用预测、事实、来源和协作任务契约。画布显示 Agent 卡片，可打开策略、模型、授权工具和指令配置。自定义预测流程的本地模型可以运行 FunctionCalling 或 ReAct，结果校验后交给报告。运行详情记录实际模型、工具、用量和降级。证据为 `test_analysis_agent_instruction_and_read_tool_authorization`、`test_prediction_native_strategy_runs_report_and_keeps_verified_evidence` 和 `test_prediction_react_invalid_evidence_degrades_without_accepting_it`。
- **结果汇总 `merge`** 合并相同预测上下文的分析，按已验证的结论和证据汇总。多路分析由同一上下文进入，冲突在汇总保留。证据为 `test_conditional_branch_changes_execution_and_version` 和 `test_subagent_count_and_depth`。
- **数据库 `database`** 通过预测画布入口添加。可选择项目任务库或本机 SQLite，支持表、标的、查询范围、1–30 条上限及结果计数事实。只读查询。证据为 `test_database_options_filter_history_and_allow_single_node_debug`、`test_database_node_connects_to_local_sqlite_in_read_only_mode` 和 `browser_workflow_llm.js` 的画布切换。
- **预测检查 `tool:prediction_check`** 输出上游模型版本、周期、有效期和置信度，缺少置信度时可配置拦截。可从预测节点库或插件入口绑定。证据为 `test_workflow_tool_catalog_debug_and_required_checks`。
- **事实来源盘点 `tool:facts_audit`** 输出来源、数量及最近观测时间。证据为 `test_workflow_tool_catalog_debug_and_required_checks` 中实际调试与必需项失败。
- **时间序列盘点 `tool:series_audit`** 输出已验证序列来源、各组点数和覆盖范围。证据为 `test_workflow_tool_catalog_debug_and_required_checks`。
- **历史归档查询 `tool:forecast_history`** 返回当前标的最近 5 条可访问的归档分析。证据为 `test_workflow_tool_catalog_debug_and_required_checks`、`test_database_options_filter_history_and_allow_single_node_debug`。
- **邮件交付检查 `tool:mail_check`** 只读检查本轮通知、收件授权和合成数据策略。证据为 `test_workflow_tool_catalog_debug_and_required_checks`。
- **图表 `chart`** 根据已校验序列应用已登记图表渲染插件，记录无数据原因和实际图表。插件可从对应节点或插件入口写入同一配置。证据为 `test_renderer_config_is_frozen_and_checked_against_node_kind`、`test_chart_data_report_preview_and_mail_share_artifact`。
- **报告 `report`** 复用分析结果、证据、图表和实际 HTML 报告渲染器，调试只渲染。旧报告经版本化的任务产物打开。证据为 `test_task_report_download_and_list`、`test_restore_revision_keeps_original_run_and_current_draft`。
- **邮件交付 `delivery`** 接收已生成的报告。通知要求本轮显式授权与有效收件人，保留跳过、失败、幂等和回执。证据为 `test_prediction_chat_delivery_requires_this_runs_explicit_authorization`、`test_debug_mcp_mail_and_cancel_are_visible_in_task_history` 和 `test_file_mail_idempotent`，使用文件邮件及测试传输。
- **旧模型卡片 `model`** 保留画布原 ID、位置与旧绑定。当前显示为草稿，可在画布更换为已登记节点。模型档案由工作区模型设置管理。兼容性证据入口为 `browser_workflow_migration.js`。
- **已训练模型卡片 `trained`** 在兼容信息中保留模型版本和原配置。模型包由已训练模型注册表管理，画布卡片以草稿保存。证据入口为 `browser_workflow_migration.js`、`test_registry_endpoint_lists_trained_models`。
- **风险复核 `review`** 保留旧卡片。系统模板实际风险复核使用运行时委派与明细事件。证据入口为 `browser_workflow_migration.js`、`test_subagent_count_and_depth`。
- **自定义 `custom`**。保留原配置、ID、位置和历史。类型仍需登记执行器，画布允许保留为草稿或替换为可执行节点。证据入口为 `test_invalid_graphs_save_as_drafts_and_block_both_entry_points`。
- **导入的未知类型**。保留类型名、ID、位置和可保存的原配置。卡片显示草稿及缺少执行器的原因，可在保留原节点标识的前提下替换类型。证据为 `browser_workflow_migration.js`。

自动化验收使用回环控制台、临时 SQLite、签名样例、Mock 模型及受控的 HTTP、MCP、邮件替身。真实模型须有启用档案、API Key 和报价，真实 MCP 须完成服务及工具授权，真实 GitHub 要有可达的订阅地址，真实邮件要有授权收件人及运作中的配置通道。

### 当前工作树的契约补充

- 单节点调试校验目标节点及其上游依赖，执行记录保存该次实际使用的子图。未完成的下游草稿仍可编辑，整图运行时继续校验全部节点。调试读取上游所需的授权资料和调用配额。证据见 `test_debug_freezes_only_the_selected_nodes_dependencies`。
- 只有存在性条件的分支可把可选变量接到「数据输入」端口。缺省或 `null` 走兜底，`0` 和 `false` 仍算已提供。条件分支、模型异常出口和必填汇合均由服务端校验活动路径。LLM 的异常字段须从异常出口传递，变量选择器按该出口显示错误字段。证据见 `test_presence_branch_accepts_missing_optional_wired_input_and_preserves_falsy_values` 和 `test_error_value_cannot_be_wired_to_the_success_exit`。
- 修改配置时，设置面板定位受影响的端口及引用。兼容的类型变化保留现有连线，文本模板可渲染上游 JSON。对旧草稿中缺执行器的节点，面板提供替换入口。预测画布上的通用节点会说明执行需使用通用变量流程。
- 文档提取读取已解析的文件及来源，支持单文件和文件列表。仅供模型视觉使用的图片附件在提取节点报告输入错误，授权的视觉模型仍可读取这些附件。证据见 `test_typed_files_validate_ownership_and_expose_extraction_metadata`。
- HTTP 节点只调用服务端预登记的 HTTPS 目标，保留目标 ID、方法、完成状态、耗时及错误码。GET 接收文本、数值或布尔查询参数，POST 接收 JSON 对象。MCP 使用工具声明的参数 schema 和既有授权。流程画布与对话时间线显示实际调用。节点输入和输出摘要按结构化键隐藏凭据，任务产物按原交付契约保存。证据见 `test_http_uses_exact_authorized_target_and_bounded_transport` 和 `test_variable_agent_tool_and_structured_model_are_checked`。
- LLM 的回放独立呈现异常策略及实际出口，供应商调用前的视觉准备失败也可定位。提示词和上下文构建失败走任务的校验或执行错误。可同时打开当前版本的设置和旧运行快照，历史使用当次事件记录。
- 人工介入恢复覆盖等待中及已经落盘、尚未接管的回复。工作线程接管后，进程中断遵循任务中断规则。该边界避免重启后重复执行已开始的节点。

### 模板、列表与类型化配置

1. 将模板转换连接到能产生所需变量的上游。添加 Jinja2 命名输入，填写唯一的名称并选择来源。例如将文档提取器的 `value` 绑定为 `excerpt`，模板可写成 `{% if excerpt %}摘要：{{ excerpt }}{% endif %}`。
2. Jinja2 使用与模型提示词相同的受限执行器，模板正文最多 4,000 字，Jinja2 输入和输出各限制 12 KB。可用语法包括属性或索引、字面量、比较、条件和单层循环。升级后的旧模板使用 `workflow_json` 保留原有变量文本格式。
3. 变量赋值和互斥聚合会按当前目标类型筛选可达的上游变量。切换类型时仍显示原来保存的失效引用，供用户修复。保存或运行校验会定位无效来源或模板，旧版本与历史继续按当时的快照打开。

### 配置列表操作符

1. 在「输入变量」中选择可达的上游列表或文件列表，也可使用已连接的输入端口。普通列表最多 200 项，文件列表最多 5 个已处理的文件。读取文件前检查当前资料范围及归属。
2. 「过滤条件」可用固定值或上游变量作比较值。所有类型支持等于或不等于，文本还支持包含、不包含、开头和结尾匹配，数值支持大小比较。「排序」可按同类文本、数值或布尔值升降序排列，同值保持输入顺序。执行先筛选，再排序，最后取项。
3. 「取第 N 项」接受 1 至 200，「取前 N 项」接受 1 至 20。两种取项方式互斥。第 N 项超出结果长度时返回空列表。两项都关闭时，输出全部筛选和排序结果。
4. `result` 返回结果列表，`first_record` 和 `last_record` 分别返回首尾元素，空结果的首尾为 `null`。文件输入的列表端口保留文件列表类型，首尾端口保持单文件类型，可连接文档提取器。旧 `value` 端口仍可使用。
5. 保存节点后可单步调试，或从「下一步」连接对应的输出端口。「上次运行」显示实际处理的结果和执行记录。旧版流程保留原有的筛选、排序、切片和索引行为，旧索引节点按保留标量设置继续输出单个 `value`。

文件列表可按文件类型、MIME 类型、扩展名、大小（字节）、文件名和传输方式筛选或排序。文件类型值为 `image` 或 `document`。扩展名等值比较忽略大小写，`PDF` 和 `.pdf` 等价。传输方式对应文件已记录的来源，取值为 `local_file` 或 `remote_url`。文件模式在常规工作流中读取项目已有文件及其来源记录。迭代、循环的计算子流程可使用普通列表模式。

### 在流程对话中读写会话变量

1. 在手动「用户输入」节点展开「会话变量」。填写独立名称、类型和 JSON 默认值。支持文本、数值、布尔、对象和列表。会话变量与普通输入字段分开声明，通过输入节点的输出端口读取本轮开始时的值。
2. 在赋值节点添加规则，将作用域选为「流程对话」，再选定已声明的变量。覆盖使用同类型的上游值，固定值使用类型匹配的 JSON，列表追加按执行顺序合并，恢复默认值读取当前版本的声明。下游可读取每条规则的具名输出。输入节点的快照在本轮保持稳定，下轮才会读到已提交的新值。
3. 保存流程并在对话中运行。任务成功和会话写入在同一个数据库事务提交。两个任务基于同一快照写入时，先提交的结果保留，另一次运行返回可重试的会话冲突。失败、取消、画布测试和单节点调试不提交写入。画布和调试从默认值开始。
4. 「上次运行」显示读到的会话版本、变量名以及写入是否提交。回放读取当时的运行记录。直接的会话变量输入输出摘要隐藏变量值，显式交付的流程结果沿用原有产物权限。存储使用工作区加密密钥，空值、历史和失败任务沿用各自的工作流契约。

当前每位用户对每个流程有一个独立流程会话。名称和类型均相同的变量可跨该流程版本读取，类型改变后使用相应版本的默认值。声明最多 12 项，保存的变量合计最多 12 KB。自动触发流程和迭代、循环子流程仍使用各自的输入作用域。

用 `python -m unittest discover -s tests -p test_workflow_session.py` 复跑隔离、并发、失败回滚和人工等待恢复。gstack 脚本 `tests/browser_workflow_session.js` 使用 `window.workflowSessionQA` 和 `window.workflowSessionContinue` 推进截图阶段，到达 `reload` 时刷新并重跑脚本。本次截图位于 `.gstack/workflow-session-variables/session/`。

### 本机复跑

```powershell
uv run python scripts/build_console.py
uv run python scripts/build_console.py --check --check-budget
uv run python -m unittest discover -s tests -p 'test_workflow*.py'
uv run python -m unittest discover -s tests -p test_runtime_lifecycle.py
uv run ruff check src/stock_predict_mailer src/mcp_server tests scripts
uv run python tests/browser_console_fixture.py --port 8768
```

用 gstack `/browse` 打开 `http://127.0.0.1:8768`，通过 `eval tests/browser_workflow_transform.js` 开始文件、模板与列表流程。在每个截图阶段读取 `window.workflowTransformQA`，将阶段名赋给 `window.workflowTransformContinue`。到达 `reload` 时刷新并再次执行脚本。

夹具使用临时数据库和合成文件。知识检索场景可加 `--workflow-knowledge-fixtures`，并运行 `tests/browser_workflow_knowledge.js`。页面地址带 `?knowledge=multi` 时，脚本改用项目多库检索，检查本次运行中传给 LLM 的实际引用。模型和工具场景可用 `--llm-schema-port`、`--classifier-provider-port` 或 `--agent-provider-port` 启动各自的回环桩，每个场景使用独立夹具。

- HTTP 请求及参数提取使用 `python tests/browser_workflow_http_fixture.py --port 20181`。用 gstack `/browse` 打开本机地址并 `eval tests/browser_workflow_request_nodes.js`。读取 `window.workflowRequestQA.stage`，将阶段写到 `window.workflowRequestContinue`。遇到 `reload` 时刷新并重新执行脚本，直到 `completed`。夹具在收到实际请求后回显测试 Header，并模拟 503 验证重试和异常出口。
- 人工等待、预测归档和报告回放使用 `python tests/browser_console_fixture.py --port 18794 --forecast-fixtures`。执行 `tests/browser_workflow_lifecycle.js`，查询 `window.workflowLifecycleQA.stage`。在 `reload` 刷新后再次执行。`passed` 回执包含图表数、归档 ID 和 `simulated` 邮件状态。
- 预测设置检查使用 `tests/browser_workflow_prediction_panels.js`。每到一个节点，读 `window.predictionPanelsQA.stage` 后截图，将节点 ID 赋给 `window.predictionPanelsContinue`，直到 `passed`。该用例从实际目录加载模板、数据库和内置工具。
- 旧卡片使用任一全新的回环控制台。执行 `tests/browser_workflow_migration.js`，查询 `window.legacyNodesQA.stage`。在 `reload` 刷新后再次执行，到 `restored` 时已核对草稿的原节点位置、配置、连线和修复入口。
- Windows 上如果 gstack 无法自动启动，可按已安装的 Windows 版本从 `browse/dist` 启动其 `server-node.mjs` 和随附的 `bun-polyfill.cjs`，为每组设置独立 `BROWSE_STATE_FILE`，待状态文件生成后使用 `browse.exe`。工作流 API 测试需要能访问回环端口，预测夹具需要在临时目录创建硬链接。

本次工作区的 `.gstack/dify-workflow-audit/report.md` 记录逐节点结果，并链接官方参考与浏览器截图。配置、运行和回放通过情况按各用例列出，视觉对照仍有项目界面差异或参考缺口。

### 2026-11-29 回归记录

- `test_workflow*.py` 运行 76 项，全部通过。`test_runtime_lifecycle.py` 运行 36 项，全部通过。预测协作委派和文件邮件幂等分别通过补测。当前环境缺少 NumPy，已训练模型注册表的补充用例跳过。已训练模型卡片的保存与展示沿用兼容语义。
- gstack 从 Dify 中文节点目录打开 24 个详情页和触发器总览，并对照 Agent、多库知识检索、迭代与人工介入英文页。各节点上方链接对应具体配置与支持范围。[Dify 节点目录](https://docs.dify.ai/zh/cloud/use-dify/nodes/)
- 本机 gstack 验收使用一次性控制台。输入表单、命名输出、条件路径、草稿与版本、LLM 单测及异常出口、多库检索、参数提取、人工等待恢复、报告和文件邮件回执均通过实际 API 和事件复核。GitHub Push、Release 与 Webhook 使用签名样例，定时测试覆盖已启用版本的实际到期运行。检查器覆盖 32 类卡片，900 像素下通过旧草稿导入、保存、回读和替换。
- Figma 通过 `1:3`、`1:4`、`2:2` 读取参数浮层、设置与卡片。浅色主题及 100% 画布缩放下，实际卡片为 240×86 CSS px，设置内容宽 358 CSS px，浮层为 348×418 CSS px。Figma 浮层截图为 522×626 px，对照时按宽度比例归一化，实际浮层高度相差约 1 个图像像素。参考图中的供应商上限、配置值、滚动位置及系统字体会影响内部像素。当前编辑器依照本机模型和预算显示可用参数。[LLM 参考](https://www.figma.com/design/WDBqlT8VoInHhBGLpSbBoo)
- 本机验收资料保存在 `.tmp/pro-nodes-qa/`、`.tmp/pro-nodes-delivery/` 和 `.tmp/pro-nodes-acceptance/`。运行界面分别记录成功、模型异常、人工等待和预测产物。控制台资源预算检查包含这次新增的节点诊断与工具回放。

### 2026-11-28 验收记录

- 专业工作流测试共 58 项，全部通过。包含定时槽位恢复及错过、Webhook 轮换与版本重试、GitHub 两类投递、模型请求载荷与 JSON 校验、人工等待超时或继续、只读 SQLite、图表和邮件回执。
- gstack 使用一次性工作区验证了模型选择、温度 0、资源读取失败与重新读取、停用绑定、保存刷新、分析模板入口和草稿恢复。通用画布与对话都返回了真实节点结果。文件选择、两路分支、汇合、单值端口冲突定位、多对多连线及快照回放也通过浏览器检查。
- 浏览器回归完成了已就绪文件提取、按股票代码检索、LLM 引用和实际文本回复，并使用受控 HTTPS 返回值完成了迭代、循环、代码、HTTP、人工等待、刷新和本轮继续。预测分析回归生成了归档、两张图表和测试邮件回执，旧版本报告可重新打开。
- 定时触发在上海时区 2026-11-28 23:06 实际到期，历史显示计划时刻和启用版本，之后通过界面停用。Webhook、GitHub 分支推送和 Release 使用本机签名样例通过，产生独立的投递历史。900 像素视口下验证了旧版流程导入、未知节点草稿、旧配置可见及敏感键过滤。
- 仓库全量测试首轮运行 990 项，跳过 32 项。模型注册表用例遇到 Windows 回环连接中断，单独复跑已通过。控制台资源重建及一致性、大小预算、JavaScript 语法、Ruff 和仓库卫生检查均通过。

专业模式有「编辑」「调试」和「运行记录」。继续使用左侧导航、小马大厅、会话历史、资料和报告。流程图使用控制台现有 DOM、SVG、画布坐标和颜色，蓝图中的节点库、端口、表单连线与键盘移动落在同一套画布上。

## 改版前的节点对照

| 旧节点 | 配置或输入 | 后端能力与状态来源 | 旧版执行状态 |
| --- | --- | --- | --- |
| 模型选择 | 默认模型、主角色覆盖、启用状态 | 模型配置页、运行限制和模型调用 | 配置入口，非独立运行步骤 |
| 预测资料 | 标的、预测时间与有效期、周期、上游模型版本、可选置信度 | 任务请求、会话沿用、预测契约 | 表单已接入任务 |
| 事实与证据校验 | 事实来源与观测时间、预测、图表序列 | 任务校验和 validate 事件 | 编排器执行 |
| 上下文 | 主角色工具名单和 MCP 配置 | tools 步骤和逐次工具事件；行情墙另有行情快照 | 编排器按授权执行，画布混合显示行情墙数据 |
| 主分析 | 主角色模型或 A2A、风险目标、预算 | main 事件及最终分析；必要时使用确定性降级 | 编排器执行 |
| 风险核对 | 子角色、复杂度、深度、委派预算 | risk 子任务或最终报告风险字段 | 实际风险子任务按需串行；旧卡片也可能仅从产物推断状态 |
| 图表 | 已校验的观测、预测和回测序列 | charts 步骤与 chart 事件、报告图表 | 编排器执行，缺数据时可能无图 |
| 报告 | 分析、限制、证据、图表及格式偏好 | report 事件和任务报告接口 | 编排器执行 |
| 邮件 | 通知开关、授权收件人、配置通道、幂等键 | mail 等事件及投递回执 | 已授权时执行 |
| 归档、知识、子 Agent 汇总 | 事前评价定义、私有查询及引用、结构化子任务 | 后端已有能力；旧图没有完整的独立节点 | 编排器按需执行 |
| 自定义与已训练模型卡片 | 名称、说明、旧条件、模型版本 | 本机浏览器图配置，已训练模型来自注册表 | 草稿 |

## 系统流程和实际运行

「股票问答 Agent」是专业模式流程目录中的内置模板，也可从画布另存副本。选择「在对话中使用」，输入证券代码和问题，例如「600519.SH 下一交易日怎么看？请画收盘走势图」。ReAct Agent 使用本轮所选或继承的模型，按需调用只读的「行情插件 · 沪深日线」，查询工作区配置的行情源。支持沪深证券代码及交易所后缀，最多取最近 20 个已收盘日。选择出图时，控制台将真实收盘序列绘制为历史走势图，图和回复可在运行历史中回看。

「股票综合研究」也是内置模板。选择「在对话中使用」，可让模型自动分流，也可在补充参数中选择行情研判、资料研读、综合研究或概念解释。比如选择「综合研究」，输入「结合已处理公告和近期收盘价，分析 600519.SH 下一交易日可能的情景」，再选择资料范围、可选文档和出图选项。

综合路径调用行情插件、检索所选范围的默认知识库，并可筛选、读取和逐份提取最多两份文档的片段。流程汇合证据交给 Agent 作答，并记录行情日期、知识库引用和文件来源。选择人工确认时，流程在调用模型和读取研究证据前暂停。历史行情图和回答可在运行记录中回看。内置版本默认使用 Ultra 推理强度。另存的自定义流程在运行完整路径时可在对话中选择 Ultra。

研究回答和证据生成后会询问是否发送邮件。选择「需要发送」后，填写一个在邮件设置中授权的收件邮箱，再点击「发送邮件」。邮件正文包含本轮问题和研究回答，发送回执显示在本次运行中。选择不用发送、取消发送或等待超时，流程保留研究结果。实际投递使用工作区设置的 SMTP 或 MCP 邮件服务，文件模式只在本机生成模拟投递记录。

「股票综合研究」和「股票问答 Agent」的运行结束后，如已生成最终回答，可在流程对话或任务记录中选择「下载研究报告」。在回答生成后取消或遇到后续步骤失败，报告会标明运行状态并保留已生成的内容。HTML 文件可离线打开，包含本轮问题、最终回复及本次留存的图表和行情来源。综合研究报告还列出留存的知识库引用和文件名。行情来源及截止日期独立于图表生成。

在流程对话的「运行历史」中打开一条运行的菜单，可查看运行详情、画布快照或可用报告，也可复制任务 ID。已结束的运行可在菜单中确认删除记录。对话从服务端恢复仍在执行的会话运行。也可从历史或任务记录打开活动运行并继续人工确认。

行情停用、来源无数据或标的不明确时，Agent 会说明限制。要执行实际的问答和插件决策，需要配置可用的对话模型。模板使用历史价格进行条件分析，图表展示实际取得的历史价格。

从流程目录打开「系统分析流程」时，预测节点显示各自的设置。归档、检索和邮件显示本轮执行条件，主分析沿用新版 Agent 面板。端口以预测任务、已校验的预测与事实、分析结果、分析报告和交付回执标注。节点名称和支持的执行策略可在「节点设置」修改。系统模板及旧运行按原来的节点 ID 和连线读取。

系统模板走现有编排器。资料入口完成后校验预测、上下文与来源。满足条件时依次归档预测、检索私有资料和调用授权 MCP，再交给主 Agent。子 Agent 仅在编排器作出委派决定时加入，并按预测、风险或建议的实际事件顺序串行显示。存在子任务结果才汇总，随后生成图表和报告。邮件是报告提交后的授权步骤。旧任务仍从原事件和产物回放，发生在版本化之前的任务显示「旧任务 · 无图版本」。

「校验计划」显示可运行、跳过、受阻和运行时才可判断的条件。「运行记录」保存快照的图版本和配置版本，并显示节点状态、上游路径、来源、输入输出摘要、耗时、错误和重试次数。运行中的图使用提交时的版本。模板复制后可以在「自定义流程」中另存为有名称的副本。

## 可执行节点

| 节点 | 输入 → 输出 | 执行条件与配置 | 单节点调试 |
| --- | --- | --- | --- |
| 资料输入 | 任务 → request | 唯一入口。预测可来自当前资料或原会话 | 支持 |
| 资料校验 | request → context | 校验预测、事实和序列的契约 | 支持 |
| 预测归档 | context → context | 有事前评价定义时写入归档 | 调试跳过写入 |
| 知识检索 | context → context | 私有会话、查询、预测时点；将证据交给模型还需任务勾选授权 | 支持 |
| MCP 上下文 | context → context | 显式工具或继承主角色授权列表，服务必须启用且副作用为 read | 支持，消耗正常调用预算 |
| 数据库 | context → context | 选择本机 SQLite 文件或项目任务库。可设置 1 至 30 条查询上限，并选择将返回条数作为事实传给下游 | 支持 |
| 内置工具 | context → context | 在专业模式「插件 → 可调用的工作流工具」添加。工具保存检查结果并传递原上下文，可在缺少所需数据时触发节点失败策略 | 支持 |
| 主分析 | context → analysis | 继承主角色，或选择本机已启用模型；可配置确定性降级 | 支持 |
| 结果汇总 | analysis → analysis | 复核模型结果，可汇合同一上下文的多条分析结果 | 支持 |
| 图表 | analysis → analysis | 使用校验时间序列；缺少序列时保留空状态 | 支持 |
| 报告 | analysis → report | 校验分析并渲染报告 | 仅渲染测试，不写报告 |
| 邮件交付 | report → receipt | 必须显式启用并通过实时授权；复用投递幂等规则 | 调试跳过投递 |

自定义图按实际连线顺序执行。可用的连线条件是始终、有事实、无事实、启用邮件、未启用邮件。只有已选中的上游才传递数据。普通汇合节点遇到多个不同结果会报错，结果汇总可合并来源于同一上下文的分析结果。服务端拒绝循环、自连、重复边、断链、端口类型不符、未知节点和缺少权限。只读 MCP 的可重试失败沿用预算内的既有重试逻辑。调试接受任务 JSON，沿所选节点的依赖运行，并读取同一次调试生成的上游输出。

「选择与平移」工具可通过点击选择节点，拖动节点调整位置，拖动空白平移画布。按住 Shift 拖动空白可临时框选，也可以点击工具按钮开启框选，再次点击或按 Esc 退出。画布获得键盘焦点时，按住空格可从节点处拖动平移。

点击画布上的连线后，可拖动线上的圆形手柄更换起点或终点。改接保留原分支条件，可用「撤销」恢复。

## 连接本机 SQLite

选择「本机 SQLite 文件」后，节点会先查找项目目录、桌面、文档和下载目录。可将「扫描范围」切换为「指定目录」或「本机磁盘」后点击「重新扫描」，查找项目外的数据库。磁盘扫描有时间和结果数量上限。结果部分显示时，可缩小到数据库所在目录再扫描。

选择候选项会填入绝对路径并读取表列表。已知文件位置时，也可手动填写绝对路径，如 `D:\data\quotes.sqlite`，再点「测试连接」。文本 `.sql` 脚本需要先导入 SQLite 数据库。

选择要查询的数据表。标的列可选，用来匹配当前预测标的。留空时查询全表，仍受条数上限约束。运行记录显示表名、筛选条件、实际返回条数和是否还有匹配记录。启用下游事实时，模型只收到本次查询返回条数。

## 可调用的工作流工具

- **预测检查**显示上游模型、置信度、周期及有效期。
- **事实来源盘点**统计已校验事实并显示来源和最近观测时间。
- **时间序列盘点**显示序列来源、点数及覆盖时间。
- **历史归档查询**显示当前标的最近五条可访问的归档分析。
- **邮件交付检查**核对通知开关、当前收件人授权和合成数据投递策略。

在「调试」中可以单独调用工具，运行记录会保存检查结果。MCP 上下文节点可选择已启用且授权给主 Agent 的只读工具，留空时继承本次仍可用的工具。目录失败可刷新重试，显式绑定失效时保留其值供检查和更换。预测检查和渲染器应用到预测分析流程，变量流程使用各自的工具节点。

## 变量流程的计算与人工节点

从「专业模式 → 流程目录 → 新建流程」进入变量画布，可将以下节点接在用户输入与输出之间。每个节点的结果和失败原因会写入本次运行记录。

- **人工介入**由运行所有者从流程对话或画布节点的「上次运行」提交。新节点默认等待 3 天，旧节点沿用已保存的秒数。界面显示原截止时间，停机时间计入等待期限。恢复沿用任务 ID、提交版本、上游结果及已用调用预算。已落盘且尚未交给执行器的回复在启动后继续处理，重复请求不会产生第二次执行。
- **迭代**以 `item` 和从 0 开始的 `index` 逐项运行，输出结果列表、`processed`（输入项数）和 `skipped`（失败后继续的项数）。空列表直接返回空列表。默认最多 20 项，可设置 1 至 50 项。
- **循环**以 `state` 和已执行的 `round` 检查停止条件并更新状态，输出最终状态和执行轮数。初始轮数为 0，默认最多 10 轮，可设置 1 至 50 轮。受限表达式在轮次用尽且条件仍未满足时沿用原有报错。子流程模式在满足条件或达到上限时返回最后的状态，并记录停止原因。
- **代码执行**通过 `main` 的命名参数读取上游数据，并返回包含已声明输出字段的对象。表达式升级后使用 `value` 作为 `main` 的参数名，仍由同一受限求值器执行。
- **HTTP 请求**的请求方法、地址、凭据和操作权限来自服务端目标登记。节点配置、单步调试和流程运行共用该授权。

### 配置参数提取器

1. 选择一个可达的上游文本字段。已有显式输入连线时可沿用该连线。新节点默认为模型提取，旧流程保留其保存的提取方式。JSON 解析方式直接读取对象文本，适用于上游已产生结构化文本的流程。
2. 从工作区继承模型或选择已启用的模型。模型设置按供应商声明显示可用的参数覆盖。启用视觉时可选择已授权的单文件或文件列表。最多传入 3 个文件，合计原始大小不超过 1.5 MB。模型需声明图片或 PDF 输入能力，其他文档可先由文档提取器处理。
3. 使用「添加参数」定义名称、值类型、说明、必填和可选的 JSON 默认值，也可粘贴工具参数的对象 JSON Schema 导入。最多配置 12 个参数，支持文本、数值、布尔、对象和列表。导入读取属性定义与必填列表，校验以选定的顶层类型为准。
4. 在提取指令中指定规则，可插入 `{{节点ID.字段名}}`。高级设置可选提示词 JSON 或原生工具调用，后者要求模型声明 `tool_calls`。会话记忆为 0 至 5 轮，按用户、会话和节点隔离，仅用于有会话的流程对话运行。
5. 运行时按参数定义校验输出字段。模型返回 `null` 按缺失处理，已配置的默认值由节点填入，合法的 `0` 和 `false` 会保留。缺少必填值、类型不符或模型返回未声明字段时，默认停止。公开提取状态后，成功时返回 `__is_success=1`、空的 `__reason` 和 `__usage`。可在「高级设置」选择校验失败后输出 `__is_success=0` 并继续。此时只发布状态和原因，下游应先判断状态再引用提取字段。失败原因与字段诊断可在「上次运行」中查看。

### 配置 HTTP 请求

控制台管理员可在服务进程环境变量 `STOCK_PREDICT_MAILER_WORKFLOW_HTTP_TARGETS` 中登记目标。以下示例使用保留的示例域名，`token_env` 是存放 Bearer 凭据的服务端变量名，可按目标省略。

```json
{
  "market": {
    "url": "https://api.example.com/v1/quote?market=CN",
    "method": "GET",
    "token_env": "STOCK_PREDICT_MAILER_WORKFLOW_HTTP_TOKEN_MARKET",
    "headers": ["X-Client-Tag"],
    "body_modes": ["none"],
    "retry_safe": true,
    "show_endpoint": true
  }
}
```

- 支持登记 GET、HEAD、POST、PUT、PATCH、DELETE 和 OPTIONS。画布默认显示目标名称、方法和鉴权方式。只有目标显式启用 `show_endpoint: true` 时，画布才显示地址和路径。含凭据的路径应保留默认设置，固定查询参数始终由服务端保管。请求始终验证 HTTPS 证书并禁用重定向。
- 「导入 cURL」仅匹配已启用 `show_endpoint: true` 的授权目标，将方法和地址、命令中的查询参数、获准的请求头及内嵌文本填入面板。默认情况下 GET 和 HEAD 将上游对象作为查询参数，其他方法发送 JSON 对象。可配置无正文、JSON、URL 编码表单、Multipart 文本表单或原始文本，实际选项取决于目标的 `body_modes`。项目支持 JSON 和 UTF-8 响应，Multipart 只支持文本字段。
- 请求头、查询参数和原始正文可引用上游变量。GET 和 HEAD 同名变量由查询参数表覆盖，服务端登记的固定查询参数优先。配置后请求参数合计上限 8 KB，响应正文上限 10 KB。总超时默认 10 秒，可设 1 至 30 秒。连接、读取、写入各自可设分项超时。
- 自动重试仅用于获准目标，默认 GET 和 HEAD 可开启。连接失败、超时及 429 或 5xx 状态支持重试。可配置 1 至 10 次及 0 至 5000 毫秒间隔，每次请求均占用运行和工具预算。
- 正常端口输出 `body`、`status_code` 与筛选后的 `headers`，既有 `value` 和 `status` 仍可使用。异常处理可选择停止流程、用自定义文本和状态码从正常出口继续，或从 `error` 端口输出错误。运行记录显示请求尝试、耗时和最终出口。

### 编辑迭代和循环的子流程

1. 从卡片的「添加子节点」打开子流程编辑器。选择并配置内部节点，设置连线和输出，然后应用。迭代的局部输入为 `item` 和 `index`，循环为 `state` 和 `round`。可在「处理方式与子流程导入」中导入第 2 版 JSON。已有表达式和导入流程沿用原运行语义。
2. 迭代选择上游列表和每项输出字段。并行模式支持 2 至 10 项同时运行，结果始终按输入顺序收集。单项失败可中止、删除该项或保留 null。「扁平化输出」展开一层列表，保留失败项的 null。
3. 循环填写局部变量的名称、类型和初始值。子流程输出对象中的同名字段更新下一轮状态，省略的字段保留本轮值。终止条件可使用局部变量、已执行轮数和可达的上游变量，可选「全部满足」或「任一满足」。布尔型退出标记为真时结束。每轮开始前检查已填写的终止条件。
4. 子流程最多 8 个节点、16 条连线。编辑器支持代码、模板、条件分支、列表、聚合和赋值，共享父任务的步骤额度、总时限和取消状态。单节点调试或整图运行后，在「上次运行」查看每项或每轮的结果、耗时、实际分支和错误。

用 gstack 连接一次性控制台后执行 `eval tests/browser_workflow_repeat_nodes.js`。读取 `window.workflowRepeatQA` 并用 `window.workflowRepeatContinue` 推进截图阶段。到 `reload` 时刷新并重新执行脚本。旧版 JSON 导入通过 `tests/browser_workflow_subgraph.js` 回归。

## 草稿迁移和修复

旧版本从原浏览器存储读取。已知步骤迁移到登记类型。无法识别的节点保留显示名、位置和旧版配置，可在详情中查看。旧自由文本条件不会作为执行表达式。按节点 ID 定位问题后，改选可执行类型或移除节点，再用类型化条件重连。已训练模型、独立预测推理和任意自定义动作仍是草稿。系统选用的 A2A 子角色可在系统运行中回放；自定义图当前可选择主角色分析与结果汇总。

草稿、流程导出和运行证据引用模型或工具 ID。连接凭据留在既有加密配置中。行情墙引用显示来源、观测时间、时区和实时性。任务图表说明序列来源和观测点。置信度仅取上游提供的值。合成预测和 Mock 测试保留原标记。

## 用户输入与运行入口

手动流程需要一个用户输入节点。变量流程的对话正文传入该节点的 `message` 文本变量。正文可留空，额外必填字段通过同一套结构化控件在画布测试运行和流程对话中收集。预测分析继续使用预测、事实、目标和约束等原有任务参数。

- 每个字段可配置显示标签、变量名、说明、必填状态和默认值。文本、数值、布尔、对象与列表沿用原有类型。短文本限制 256 字，长文本限制 4000 字，单选使用配置的选项列表。默认值使用 JSON，数值 `0`、布尔 `false`、空对象与空列表可作为对应类型的默认值。字段上限为 12 个，参数合计上限为 12 KB。
- 「隐藏并预填」从当前版本读取固定默认值。对话隐藏该字段，画布测试运行以只读方式展示。参数提交若试图覆盖预填值，会返回对应字段的错误。
- 单文件和文件列表使用所选资料范围默认知识库中的文件版本 ID，列表最多选择 5 个文件。选择器展示处理状态，服务端在提交时检查归属和就绪状态。文档提取器在执行时重新检查访问范围，分别输出原始引用、提取文本和来源。单文件节点兼容旧版文本 ID。文件上传和资料处理使用现有知识库入口。
- 编辑字段名或删除字段时，面板列出受影响的节点和连线。分支重新排序保留稳定出口 ID。右键「更改节点」在入口节点上展示手动入口规则、当前受影响连线和自动触发器状态。缺少入口的草稿可将一个节点改为用户输入，并撤销该次修改。
- 流程目录保留草稿、版本和历史。对话的「选择流程」只包含当前配置可执行的手动流程。历史运行打开时使用原执行快照，节点面板显示运行版本及其实际事件。

### 定时触发

变量流程可从节点库添加「定时触发」，也可在现有入口的「入口方式」切换。切换保留节点 ID、变量和连线。设置每日时刻、IANA 时区及触发消息，默认使用 `Asia/Shanghai`。所有必填字段需要有效默认值。定时触发通过默认值提供输入，文件引用仍由手动运行时提供。

保存后从「运行流程」打开定时设置，可测试触发、启用当前版本、停用和查看最近运行。启用绑定当前保存版本。编辑或保存后，已启用的旧版本继续运行，直到停用或启用新版本。流程卡片显示当前启用的版本。定时入口版本保留在流程目录中，流程对话的选择器仅列出手动入口。

调度由运行中的本机控制台执行。计划到期后按保存版本和计划时刻去重，重启后可处理 15 分钟内尚未处理的到期计划。超过窗口的到期计划标记为错过，并计算下一次运行。夏令时跳过当地不存在的时刻，重复时刻当天只选第一次。运行历史分别标注定时测试及正式定时触发，正式记录保留计划时刻。

定时入口的交互参考 [Dify 定时触发](https://docs.dify.ai/zh/cloud/use-dify/nodes/trigger/schedule-trigger)。

### Webhook 触发

变量流程可选择「Webhook 触发」。保存后在「运行流程」测试事件 JSON、启用指定版本、停用或轮换密钥。首次启用与轮换时展示签名密钥，地址保持稳定。密钥加密保存，发送方使用最新密钥签名。启用 Webhook 会停用同一流程的定时计划，反向切换同样适用。

事件发送方对管理界面显示的地址发起 `POST`，请求体为最多 16 KiB 的 `application/json`。顶层接受 `message` 和 `parameters`，按保存版本校验输入字段。请求使用以下签名头。

- `X-Workflow-Timestamp` 使用 Unix 秒，与控制台时钟最多相差 5 分钟。
- `X-Workflow-Event-Id` 使用事件唯一标识，允许 1 至 96 个字母、数字、下划线和短横线。
- `X-Workflow-Signature` 使用 `sha256=` 加 HMAC-SHA256 的小写十六进制摘要。密钥使用界面显示的原始文本。签名内容依次为地址末段的端点 ID、时间戳、事件 ID 和原始请求体字节，前三项分别以一个换行符结尾。

HTTP 202 返回任务 ID。相同事件 ID 与相同请求体返回原任务 ID。相同 ID 携带不同请求体返回 409。容量不足时返回 503，发送方可使用原事件 ID 和原请求体重新签名重试，事件保留首次接收时的目标版本。运行历史展示触发来源和事件 ID。

控制台继续绑定本机回环地址。接收外部服务事件时，由部署方配置经过授权的入口转发到这个专用路由。流程管理接口、任务详情和签名密钥仍受控制台工作区权限保护。参考 [Dify Webhook 触发](https://docs.dify.ai/zh/cloud/use-dify/nodes/trigger/webhook-trigger)。

### GitHub 集成事件

变量流程可从节点库选择「GitHub 集成事件」。填写 `owner/repository`、事件类型和资料范围，保存后从「运行流程」启用当前版本。每个启用版本对应一种 GitHub 事件。已有订阅沿用分支推送。

- **分支推送**支持可选分支筛选，留空时匹配所有分支推送。`event` 包含仓库、仓库 ID、分支、引用、变更前后 SHA、创建、删除与强制推送标记。
- **Release 发布**接收 `published` 动作，默认只运行正式发布。开启「包含预发布」后，已发布的预发布版本也可运行。草稿和其他动作会忽略。`event` 包含仓库、Release ID、标签、名称、发布时间、发布页和预发布标记。参考 [GitHub Release 事件](https://docs.github.com/en/webhooks/webhook-events-and-payloads#release)。

在 GitHub 仓库的 Webhooks 设置中创建订阅，填写控制台生成的回调地址和签名密钥，选择 `application/json`，再勾选对应的 Pushes 或 Releases。外部投递需要将该专用路由转发到本机控制台。提交的请求体上限为 1 MiB。控制台验证 GitHub 对原始请求体的 `X-Hub-Signature-256`，再按保存版本匹配签名覆盖的仓库和事件字段。参考 [GitHub 推送负载](https://docs.github.com/en/webhooks/webhook-events-and-payloads#push) 和 [GitHub 签名验证](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries)。

订阅状态区分「等待 GitHub 投递」与「已收到」。签名有效且匹配仓库及订阅事件的 ping 可更新状态。运行记录展示仓库、分支或标签、投递 ID 和执行版本。控制台使用当前事件类型生成测试样例，测试运行标记为「GitHub 集成测试」。工作流的其他必填字段使用其默认值。

相同投递 ID 和相同签名内容都可用于去重。相同投递 ID 携带不同内容返回 409。容量不足时返回 503，重新投递保留首次接收时的流程版本。GitHub 的失败投递可从仓库的投递记录重新发送。启用任一自动触发入口会停用同一流程里的其他自动入口。轮换密钥后需同步到 GitHub，重新绑定不同仓库也会换发密钥。参考 [GitHub 失败投递处理](https://docs.github.com/en/webhooks/using-webhooks/handling-failed-webhook-deliveries)。

## 节点核对与执行条件

本轮核对了节点登记、配置与端口契约、连线校验、执行器和历史记录。资料校验、预测归档、MCP 上下文、结果汇总、图表、报告、邮件、数据库及预测内置工具已有独立业务执行器。分类与分支、模板、赋值、列表操作、计算节点和人工介入已有基础执行与事件记录。重点补齐了用户输入表单、文件引用、互斥单值汇合、模型输出字段、变量工具、资料库选择与运行诊断。自动触发器的运行前置条件见上一节。

- **用户输入**复用原有 `input` 和 `config.fields`。结构化字段和文件引用在服务端校验。预测流程用画布的「编辑流程输入」或「运行流程」提交预测 JSON，也支持完整的预测任务 JSON。
- **LLM**通过消息使用上游变量，可从正文、用量、结构化结果或异常出口连接下游。设置、调试和「上次运行」均在节点详情中。
- **Agent** 复用 `analysis`。预测分析和通用变量流程共享卡片、设置和上次运行布局。端口由流程的输入和输出契约决定。

- **知识检索**在变量流程可选已授权的知识库、查询变量、Top K、起始和截止日期，输出命中片段、引文 ID、文档 ID 及内容版本。预测流程按预测时点检索，模型取用资料遵循原有授权。
- **知识检索**使用上游文本变量和运行资料范围授权的一到十个知识库。LLM 的「知识检索结果」可选 `result` 或原有 `hits`。运行记录会显示实际检索库、检索方式和命中引用。
- **问题分类器**默认对新节点启用模型分类。为每类填写可区分意图的说明，可在高级设置补充指令。上游文本、分类标题和说明会发送给所选模型，并计入运行预算。模型须返回已声明的出口 ID，启用默认出口后才接受 `default`。无视觉输入的空文本可走默认出口，非法响应会停止节点。Mock 模型固定选择首个分类，可用于验证连线和运行记录。
- **参数提取器**使用模型时将上游文本和字段说明发送给所选模型，并计入运行预算。Mock 模型的提示词 JSON 方式默认返回空对象，可用来验证默认值与必填规则。
- **文档提取器**读取一个文件引用或文件列表。列表模式按引用顺序输出文本和来源。输出文本合计最多 12 KB。内容由知识库既有文档处理机制生成。
- **条件分支**支持条件组和逐条变量选择，输出实际命中的稳定端口和标签。没有 IF 或 ELIF 命中时执行 ELSE。
- **变量聚合器**默认互斥汇合。启用「聚合分组」后，每组设置名称、类型和来源。各组分别校验每条活动路径恰有一个值。下游可读取各组的具名端口，也可从 `value` 读取所有组组成的对象。列表收集按配置或连线顺序处理，命名对象按字段处理。
- **模板转换**使用 `{{节点ID.字段名}}` 语法。**变量赋值**在本轮下游作用域输出指定类型。
- **迭代、循环、代码执行**复用受限表达式。迭代和循环上限均为 50，支持节点实际错误、取消和运行详情。每个计算节点的作用域和示例可见于配置面板。
- **人工介入**保留等待事件、运行所有者提交、超时、取消和重复提交校验。对话刷新后可继续原任务。单节点调试遇到人工介入会打开对应运行和待处理节点。
- **工具**在变量流程可绑定工作区授权的只读 MCP，调用时检验配置、输入和输出契约，并记录实际调用状态。
- **输出**支持直接输出单个变量、使用模板组装文本，或从多个上游端口组装 JSON 对象。最终输出和过程事件分别展示。
- **资料校验、预测归档、MCP 上下文、结果汇总、图表、报告、邮件交付、数据库及预测内置工具**复用预测流程各自的业务契约与稳定类型。自定义预测流程可声明邮件授权与收件人字段。重复运行需要重新授权，沿用原提交标识恢复同一请求时保留该次授权。本地测试使用文件投递回执。

旧流程按入口配置识别运行方式。无 `fields` 的预测入口沿用旧任务表单。旧变量聚合器默认输出列表，原有字段、节点 ID、分支 ID、文件文本 ID 和运行快照继续按历史版本读取。草稿可保留未配置参数或错误连线，后端在提交时针对选定版本校验。

行为参考见 [Dify 开始节点](https://docs.dify.ai/zh/cloud/use-dify/nodes/start)、[用户输入](https://docs.dify.ai/zh/cloud/use-dify/nodes/user-input)、[变量聚合器](https://docs.dify.ai/zh/cloud/use-dify/nodes/variable-aggregator)、[文档提取器](https://docs.dify.ai/zh/cloud/use-dify/nodes/doc-extractor)及[人工介入](https://docs.dify.ai/zh/cloud/use-dify/nodes/human-input)。

## 配置模板转换和代码执行

- 模板转换使用 Jinja2。通过「输入变量」为可达的上游值命名，然后在模板中使用 `{{ arg1 }}` 等引用。编辑器可显示行号、复制、展开并插入上游引用。渲染文本可通过 `output` 或兼容字段 `value` 获取。
- 代码执行选择命名输入，编写 `def main(...):`，并声明返回对象的字段及类型。可用「从 main 同步输入变量」更新参数行，同名已有绑定会保留。正常出口支持整个对象 `value` 和各个命名字段。由旧表达式升级的节点通过 `result` 输出原标量。
- `main` 在项目受限求值器中执行，支持 JSON 值、索引、算术、比较、条件表达式、局部赋值与对象返回。当前执行器不开放通用 Python、外部库、文件或网络能力。JavaScript 需要独立沙箱。
- 可配置最多 10 次重试和 0–5000 毫秒间隔。默认输出按已声明字段校验。异常分支只激活错误出口，输出包含错误代码和说明的 `error` 对象。「上次运行」显示实际尝试次数、错误和最终出口。
- 浏览器验收脚本为 `tests/browser_workflow_code_template.js`。在隔离控制台通过 gstack `/browse eval` 加载，读取 `window.workflowCodeTemplateQA.stage` 并将 `window.workflowCodeTemplateContinue` 设为当前截图阶段，到达 `reload` 时刷新并重新加载脚本。API 回归见 `test_code_main_outputs_retry_defaults_and_exception_route`。

## 配置人工介入和输出

- 人工介入按「提交方式」「表单内容」「用户操作」「超时设置」配置。选择 Web 应用后，可用 Markdown 和上游变量描述审核内容，也可为表单添加带类型的字段。操作 ID 对应画布出口，按钮文本和按钮样式用于实际提交表单。提交者必须是运行所有者。当前交付渠道为项目 Web 界面，邮件表单与文件上传需要对应适配。
- 节点输出 `__action_id`、`__action_value`、`__rendered_content` 和已提交字段。超时沿 TIMEOUT 出口执行，未连接时结束该路径。已挂起的旧版确认按当次运行快照恢复。API `POST /api/tasks/{id}/continue` 接受 `action`，取值为保存版本定义的操作 ID。
- 点击「输出变量」旁的加号，逐行填写名称并选择可达的上游变量。可以拖动手柄或用方向键排序。只有实际执行路径提供的变量才会进入对应节点的命名结果。由旧输出模板升级的行可点击「文本模板」编辑文本，或选取上游变量作为来源。
- 浏览器验收在隔离服务运行 `python tests/browser_console_fixture.py --port 9668` 后，通过 gstack `/browse eval tests/browser_workflow_human_output.js` 启动。通过 `window.workflowReviewQA.stage` 读取阶段，截图后将 `window.workflowReviewContinue` 设为阶段名。到达 `reload` 时刷新并重新加载脚本。API 回归见 `test_human_actions_timeout_and_named_output_references`。

## 配置知识检索

- 在「查询文本」选择可达的上游变量，搜索框只显示文本或可在运行时解析为文本的变量。已接入查询端口的旧节点可以保留原连线输入，显式选择变量后以所选变量为准。
- 点击知识库区域的「＋」打开选择弹窗。可选择当前本机或私有资料范围内的一到十个已授权知识库。点击「召回设置」可沿用各库设置或选择自动、词法检索，并设置 Top K（1–8）、可选 Score 阈值（0–1）和资料截止日期。多库结果按各库排名交错合并，去重后最多返回 8 段、8,000 字节。阈值使用本地倒数排名融合的归一化分数。
- 元数据过滤可禁用、自动或手动。自动模式识别查询中唯一一个带市场后缀的股票代码，例如 `000001.SZ`。手动模式可填起始日期、股票代码和实体。资料截止日期始终生效。当前执行器提供文本检索，图片查询、Agent 知识库和外部重排需要另接适配器。
- `result` 与 `hits` 都可用于下游变量和已有通过端口连线的流程。「上次运行」显示输入摘要、库和筛选条件、候选数、引用及输出。API 回归在 `tests/test_workflow_nodes.py`，浏览器可执行 `python tests/browser_console_fixture.py --port 9618 --workflow-knowledge-fixtures` 后用 gstack `/browse eval tests/browser_workflow_knowledge.js` 验收。
- 节点面板的「资料范围」同时用于选库、单节点调试和画布运行。流程对话可从本轮表单明确选范围。切换后仍显示流程原有库引用，缺少授权时需要切回正确范围或重新选库。
- 「召回设置」可选「通用资料」或「股票研究」。已有流程省略此配置时按股票研究执行。自动识别代码和手动股票代码筛选属于股票研究。运行记录显示实际场景、检索库、命中状态与来源版本。LLM 和 Agent 取用知识上下文时重新校验来源，资料在运行中停用或失去访问权会从入模上下文排除。

#### 知识库问答验收流程

在当前范围的默认库导入[合成资料](../examples/workflows/knowledge-rag-sample.txt)，确认发布。进入「专业模式 → 流程画布 → 新建流程」，导入[知识库问答样例](../examples/workflows/knowledge-rag.json)。按需替换节点中的默认库或添加其他库。验收时把工作区默认模型设为 Mock，也可在 LLM 节点指定 Mock。

流程从「开始」接收问题，经「多库知识检索」把命中送入 LLM 的「知识上下文」，最后输出回答与检索来源。保存后运行 `光锥仓位复核`。在知识检索节点查看命中，点击「查看来源定位」核对版本。再运行 `ZephyrMuonTelescope` 核对空来源列表。Mock 用来验证数据传递，输出文字可通过真实回答模型单独评估。

## 配置条件分支

- 新节点自带 IF 和 ELSE。点击「添加条件」，为每条规则选择可达的上游变量、运算符和比较值。输入已连线的旧节点可以选用连线输入，也可以逐条件指定变量。可在比较值中输入 `{{节点ID.变量名}}` 引用另一个上游值。
- 同一分支的多条规则可选 AND 或 OR。条件类型决定可用运算符。文本支持包含、开头、结尾和精确比较，数字支持大小比较，列表支持检查元素。比较保持类型一致，`0` 和 `false` 算作已提供。存在和判空条件可处理未提供的可选输入。
- 「＋ ELIF」立即增加画布出口和「下一步」入口。提交节点设置前须完成每个 IF／ELIF 的条件。删除已连线分支会提示确认，可以撤销。已有节点的端口 ID 和自定义标签可以继续使用，关闭过默认出口的旧流程可在 ELSE 区域重新启用它。
- 单节点调试和整图运行按 IF、ELIF、ELSE 顺序选择路径。「上次运行」显示实际执行的条件检查和命中出口，未执行的条件不会记为命中。API 回归位于 `tests/test_workflow_branch_node.py`。
- 浏览器验收用 `python tests/browser_console_fixture.py --port 9588` 启动隔离工作区，再用 gstack `/browse eval tests/browser_workflow_branch.js` 执行。读取 `window.workflowBranchQA.stage` 查看阶段，每阶段截图后将 `window.workflowBranchContinue` 设为阶段名，到达 `reload` 时刷新页面并再次加载脚本。

## 配置问题分类器

- 模型分类可以选择指定、共享或继承的模型档案。输入变量可以选择已连接的文本，或显式选择可达的上游文本变量。显式选择只改变分类文本来源，原连线继续决定节点的执行依赖。视觉开关打开附件配置，保存前须选择声明 `image_url` 或 `pdf_file` 的模型，附件沿用工作区文件范围和所有权校验。
- 分类卡片分别编辑标题和描述。可插入可达变量、复制内容、展开编辑，拖动卡片头部或在标题中按 Alt 和方向键调序。保存时沿用原有出口 ID。旧关键词会转入分类描述，可在保存前修改。
- 下游可读取 `class_name`（描述）、`class_label`（标题）、`class_id`（出口 ID）及 `usage`（供应商用量），既有 `label` 和 `selected` 引用也可继续使用。上次运行显示脱敏输入、分类处理、命中输出及实际用量。
- API 回归覆盖变量渲染、旧分类规则、稳定出口、真实模型用量及视觉权限。浏览器验收可运行 `python tests/browser_console_fixture.py --port 9478 --classifier-provider-port 9578`，再用 gstack `/browse eval` 加载 `tests/browser_workflow_classifier.js`。

## 配置通用变量流程的 Agent

- **策略**。旧节点以「顺序调用」打开。该策略按列表顺序调用启用的工具，调用参数可来自同一个上游对象，留空使用空对象。FunctionCalling 需要在模型档案声明 `tool_calls`，每轮接收一个供应商原生工具调用或最终回答。ReAct 用提示词要求模型返回工具决策或最终回答，使用 JSON 解析。动态策略默认 3 轮，可设为 1 至 10 轮，最终回答占一轮。工具发现、调用和模型请求使用当前运行预算。
- **模型与工具**。模型可节点指定、跟随现有继承规则，或引用共享模型档案并启用节点参数覆盖。工具列表来自工作区授权给主 Agent 的只读 MCP 绑定，工具开关可单独停用。可选「允许的工具」接收上游绑定 ID 列表，仅能缩小已启用工具的范围。
- **指令、查询和资料**。指令支持普通 `{{节点ID.字段名}}` 语法和受限 Jinja2（`vars['节点ID.字段名']`）。查询沿用普通模板。上下文选择上游知识检索的 `hits`。当前轮文件选择可访问的上游附件，模型档案须声明相应的 `image_url` 或 `pdf_file` 能力。
- **输出与历史**。沿用 `value` 及原有 JSON 字段，应用新版配置后支持 `text`、供应商实际 `usage` 和 `json` 工具回执。旧字段重名时，新端口使用 `_agent_` 前缀。异常处理可停止、返回类型匹配的默认值或激活异常出口。上次运行展示脱敏输入、处理和输出，以及实际模型、用量和出口。供应商未返回用量时界面明确显示「未返回」。
- **回归**。执行 `python -m unittest discover -s tests -p "test_workflow_agent_node.py" -v`，通过真实工作流 API 与本地 OpenAI 兼容测试桩检查请求和历史。浏览器验收以 `python tests/browser_console_fixture.py --port 8788 --agent-provider-port 8808` 启动隔离环境，再通过 gstack `/browse` 的 `eval` 加载 `tests/browser_workflow_agent.js`。可读取 `window.workflowAgentQA.stage` 获取当前阶段。截图后将 `window.workflowAgentContinue` 设为当前阶段名。到达 `reload` 时刷新页面并再次加载脚本。模型名沿用录屏示例，数据和工具由本机测试桩提供。

## 配置预测分析流程的 Agent

- 旧配置以「顺序调用」打开。现有预测事实工具按原工作流规则执行。继承的主 A2A Agent 服务使用原服务契约。要使用 FunctionCalling、ReAct 或节点模型参数，请选择可用的工作区模型。FunctionCalling 需要模型档案声明 `tool_calls`。
- 「工具列表」显示工作区授予主 Agent 的只读 MCP 工具，每项可开关。动态策略的工具返回作为模型观察资料使用，预测分析结果中的引用仍须来自原预测、已校验事实或本轮获准知识。
- 「查询」留空时取本轮分析目标。提示词可引用 `request.subject`、`request.direction`、`request.goal`、`request.facts`、`request.constraints`，指令也支持受限 Jinja2。「上下文」可选择上游事实和获准知识，或仅上游事实。文件变量来自通用变量流程的文件输入。
- 输出变量为预测分析结果 `analysis`，报告、图表和汇总继续接收既有输出。异常处理可选择停止流程或按已校验证据降级。上次运行可查看本次输入、工具调用、实际模型与用量。
- gstack 验收可用 `python tests/browser_console_fixture.py --port 9328 --agent-provider-port 9428 --agent-prediction` 启动隔离环境，加载 `tests/browser_workflow_prediction_agent.js`，覆盖预测画布的设置、真实工具请求、报告生成和回放。

## 配置 LLM 节点

在专业模式的通用变量画布连接用户输入与 LLM。选择模型并保存节点后，可点节点顶部的运行图标调试。调试会执行依赖上游。配置好下游后，保存流程版本，再从画布或流程对话运行。「上次运行」可重开保存版本和历史任务，显示实际模型、参数、响应模式、引用、用量、各次尝试与最终出口。

卡片显示配置的模型和聊天类型。点击模型右侧的参数图标可打开模型设置浮层。消息工具栏可以插入变量、复制、展开，或调用所选模型生成提示词草稿。草稿经预览和应用后才写入节点编辑器，再通过「保存节点」提交。

### 模型和供应商能力

- 模型留空时依次使用本轮入口选择、主角色模型、工作区默认。选择模型并勾选「作为共享模型配置引用」后，可在多个节点引用同一工作区模型档案。跨节点修改请在「管理模型」编辑该档案。新运行读取最新档案，已受理的运行检查档案身份，历史记录使用当次事件中的实际参数。
- 节点覆盖优先于模型参数。未覆盖的温度沿用主角色温度、模型档案和全局温度的既有顺序。数值 `0` 和布尔值 `false` 都按原值发送。切换模型时，清除标记为不兼容的覆盖或换回支持的档案。工作流表单不会自动删除受影响连线。
- OpenAI 兼容聊天适配器发送 `temperature`（模型档案的温度范围）、`top_p`（0 到 1）、`max_tokens` 或 `max_completion_tokens`（1 到 32768，二选一）、`frequency_penalty` 和 `presence_penalty`（−2 到 2）、`stop`（1 到 4 项，每项最多 128 字）。所选模型须在支持参数中声明对应请求字段。
- 兼容端点支持时，可声明布尔请求字段 `enable_thinking` 和 `enable_search`，以及 `reasoning_effort`（`none`、`minimal`、`low`、`medium`、`high`、`xhigh`、`max`）。值须符合实际端点接受的范围。原生推理映射作为未覆盖时的后备来源。联网搜索需要在节点显式开启，应用本身不会执行检索请求或访问链接。
- 「工作流模型能力」接受 `json_schema`、`stream`、`stream_usage`、`reasoning_content`、`image_url`、`pdf_file`。仅声明已经确认支持相应 OpenAI 兼容请求和响应格式的模型。Mock 可用于测试画布、模板和分支，实际用量为未知。
- 当前适配器使用聊天接口。文本续写、独立的链接读取、供应商内容安全选项、会话标题和模型生成文件，需要对应供应商适配及工件契约。各模型可接受的推理强度、结构化 Schema 子集和多模态细节由供应商决定。真实调用沿用模型档案的加密凭据和输入、输出报价。

### 消息、资料和记忆

- 旧节点继续读取 `system`、`assistant`、`template`，按系统、助手示例、资料、用户的顺序组装。选择「改用有序消息」后按配置顺序发送 SYSTEM、USER、ASSISTANT，至少包含一条 USER。新增消息后可复制、移动、删除、展开或插入上游变量。
- 普通消息使用 `{{节点ID.字段名}}`。Jinja2 还可用 `vars["节点ID.字段名"]` 写条件和单层循环。环境限制模板语法、源长度、数据大小、执行时间和输出字节数。变量须由可达且实际执行的上游提供。模板错误会标记对应消息。
- 经典检索和多库检索的 `hits` 都可选为上下文。检索内容作为单独的资料消息发送一次，提示词里的同一上下文引用表示引用该资料。历史记录包含库 ID、引用 ID、资料版本 ID 和哈希。
- 在有资料访问权的范围中，通过知识库上传可用文件并将其绑定为用户输入的文件变量。图像通过 `image_url`（PNG、JPEG、WebP）发送。PDF 通过支持 `file` 消息部分的模型直传。需要文本的文档通过文档提取器连接提示词。视觉每次最多 3 个文件、合计 1.5 MB，需要校验所有权、状态和 MIME 签名。运行记录只显示附件类型及字节数。
- 节点记忆只在保存流程的手动对话中使用。按所有者、会话、节点隔离，最多读取 5 个已完成轮次，每条用户或助手消息最多 400 字节。记忆内容加密保存。画布整图运行、单节点调试和自动触发不会读取对话记忆。

### 输出、失败和回放

- `text` 为生成正文，`reasoning_content` 为显式开启分离后的供应商可展示推理，`usage` 对象保存实际输入、输出与总 Token 数。供应商缺失的计数显示为 `null`。预算预留单独记录。关闭推理分离时，正文中的原始 `<think>` 标签保留。
- 旧 `value` 在文本模式仍是文本，JSON 模式仍是对象。配置了旧字段列表时，声明字段继续单独输出。`text`、`reasoning_content`、`usage`、`structured` 或 `error` 与旧字段同名时，旧字段保留原名。新变量使用 `_llm_` 前缀，遇到同名继续在前方加下划线。
- 在结构化 JSON 模式展开「配置结构化输出」，可以从字段生成 Schema、直接填写 Schema，或提交一条合成 Schema 草稿的模型任务。草稿可编辑，保存时与运行时均经过本地校验。Schema 支持对象、数组、嵌套属性、必填、描述及枚举。执行优先使用已声明的原生 Schema，然后尝试原生 JSON 对象，最后使用提示词约束。实际采用的响应模式与错误字段路径出现在历史中。
- 流式端点通过兼容聊天 SSE 返回分片。界面按事件游标更新正文和可展示推理的预览，每个通道最多留存 4,000 字。最终结果经过校验才交付下游。取消会中断请求，重新打开运行记录只读取事件。
- 节点重试可设置 0 至 3 次、间隔和退避，启用后替代档案重试。旧配置缺少节点重试时沿用档案。请求次数、预留费用和运行时长都计入原任务预算。失败策略可停止、使用同类型默认值、激活异常出口，或在同一预算内调用一次显式选择的备用模型。非重试错误直接进入配置的异常策略。权限拒绝、取消和总预算耗尽直接终止。

### 可重复验证

使用 `python -m unittest discover -s tests -p 'test_workflow*.py'` 验证工作流及兼容性。新增 `test_workflow_llm.py` 通过真实工作流 HTTP API 调用本机 OpenAI 兼容测试桩，检查消息、模型字段、能力契约、失败与流式 SSE。浏览器使用 `tests/browser_console_fixture.py` 和 `tests/browser_workflow_llm.js` 验证配置、调试、运行、保存、刷新与异常出口。

## 本地验收

工作流服务端回归使用一次性测试工作区、Mock 模型和受控工具。

```sh
uv run --no-sync python scripts/build_console.py
uv run --no-sync python scripts/build_console.py --check --check-budget
uv run --no-sync python -m unittest discover -s tests -p "test_workflow*.py" -q
uv run --no-sync python -m unittest discover -s tests -p "test_runtime_lifecycle.py" -q
git diff --check
```

### 批量复跑浏览器场景

使用项目的 Python 环境和已安装的 gstack `/browse`。先重建控制台资源，再按名称、分组或整套复跑。

```sh
python scripts/run_workflow_browser.py --list
python scripts/run_workflow_browser.py --case catalog --case lifecycle
python scripts/run_workflow_browser.py --group entries
python scripts/run_workflow_browser.py
```

可用 `--browse` 指定 gstack 可执行文件的路径。Windows 安装若随附 `server-node.mjs`，脚本通过 PATH 中的 Node.js 启动该守护进程。每个场景会启动一个一次性控制台，并按场景需要启动本机模型、HTTP 或行情测试桩。运行前应空出所选场景使用的回环端口。端口已被占用时，该场景失败并保留夹具启动日志，其他场景继续执行。

每批输出独立的 `.tmp/workflow-browser/run-*` 目录。`run.json` 记录整批状态、退出码、各状态的场景数，以及启动、执行或清理错误。`summary.json` 保留按名称索引的场景结果，尚未启动的场景标为 `not_run`，按下 Ctrl+C 时正在执行的场景标为 `interrupted`。已执行的场景有 `result.json` 和 `fixture.log`。成功场景有截图，浏览器已打开的失败场景也会尝试截图。整批通过返回 `0`，失败返回 `1`，中断返回 `130`。即使场景全部通过，gstack 清理失败也会让整批失败。

复跑工具的故障用例由 `test_workflow_browser_runner.py` 覆盖，现有轻量 CI 在 Linux 和 Windows 上执行这些用例。浏览器场景仍通过上述 gstack 命令执行。单脚本调试可用以下入口。

- 用户输入、文档提取、知识检索和输出通过双入口、类型校验、文件归属、文档就绪与检索时间窗用例。
- 问题分类器、条件分支、变量聚合器和模板转换通过分支命中、历史分支状态、互斥汇合和并行汇合用例。
- LLM、Agent、工具、参数提取器、变量赋值和列表操作通过授权绑定、响应字段校验、字段提取记录和类型转换用例。
- HTTP 请求、代码执行、迭代、循环和人工介入通过授权目标、受限表达式、执行上限、取消、超时及继续运行用例。
- 资料校验、预测归档、MCP 上下文、结果汇总、图表、报告、邮件交付、数据库与预测内置工具通过项目工作流回归。邮件验收使用合成预测和本地文件投递。

gstack 浏览器脚本位于 `tests/browser_workflow_start.js`、`tests/browser_workflow_validation.js` 和 `tests/browser_workflow_lifecycle.js`。前两项验证节点配置、文件选择、分支与多对多连线、草稿错误定位、保存刷新、双模式隔离和两个运行入口。第三项验证循环上限、取消、刷新恢复人工介入和旧版预测运行快照。

使用测试工作区、Mock 模型、本机 stdio MCP 和文件邮件。服务端测试为 tests/test_workflow.py，桌面测试为 tests/browser_workflow_execution.js，通过 gstack browse 在端口 18768 的一次性控制台上执行。行为参考为 [RAGFlow 的可追溯引文](https://github.com/infiniflow/ragflow)、[Dify 的单节点调试](https://docs.dify.ai/en/use-dify/debug/step-run)和 [Coze Studio 的可视化执行与调试](https://github.com/coze-dev/coze-studio)。运行证据以任务 ID、节点事件和版本为准。
