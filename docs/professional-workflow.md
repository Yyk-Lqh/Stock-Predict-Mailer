# 桌面专业模式工作流

## 数据契约、入口和交付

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
7. **经典知识检索 `knowledge`（通用）**。授权资料库和文本查询输出 `hits`，默认取 4 段，可设 1–8。可按起始日期、截止日期、股票代码和实体过滤。命中包含文档 ID、引用、位置、哈希和可用元数据，失效库在配置和运行中提示。证据为 `test_retrieval_uses_selected_library_and_time_window`、`test_document_and_knowledge_follow_the_run_scope` 和 LLM 请求测试。[经典知识检索](https://docs.dify.ai/zh/cloud/use-dify/nodes/knowledge-retrieval)
8. **直接回复 `answer`（通用手动）**。新增空回复模板，支持连线可达的上游值，产生 `value` 和独立文本回复事件。可串联或分支，历史只呈现运行过的回复，并支持继续流向输出。自动触发使用 `output`。图像、文件及模型流式片段需要专用交付支持。证据为 `test_manual_reply_order_and_final_output_follow_actual_branches` 和 `browser_workflow_llm.js`。[直接回复](https://docs.dify.ai/zh/cloud/use-dify/nodes/answer)
9. **输出 `output`（通用）**。支持单个上游值、文本模板或唯一命名的结构化字段，默认文本。服务端校验名称、类型、必填和可达路径。多个输出按实际执行顺序保存。证据为 `test_named_fields_fan_out_and_rejoin_in_graph_order`、`test_run_both_ports_and_preserve_prior_snapshot` 和 `browser_workflow_validation.js`。[输出](https://docs.dify.ai/zh/cloud/use-dify/nodes/output)
10. **Agent `analysis`（通用）**。可选择 FunctionCalling、ReAct 或顺序调用。在节点面板配置模型、授权只读 MCP 工具、指令、知识上下文、查询、当前轮文件、迭代上限、输出和异常处理。单节点调试与整图运行均记录模型、工具、用量和出口。[Agent](https://docs.dify.ai/zh/cloud/use-dify/nodes/agent)
11. **问题分类器 `classifier`（通用）**。可按界面顺序匹配关键词，也可调用工作区模型根据分类说明识别上游文本。两种方式共用分类出口和默认出口，策略切换和重排保留出口 ID。运行记录显示所用策略、实际模型和命中出口。回归覆盖旧版规则、模型响应校验及停用模型。 [问题分类器](https://docs.dify.ai/zh/cloud/use-dify/nodes/question-classifier)
12. **条件分支 `branch`（通用）**。支持类型一致的 JSON 等于、文本包含和变量存在，默认可设置兜底。界面按来源提示比较类型，校验服务执行同一规则，命中首个出口。证据为 `test_port_reference_types_and_conditions` 和 `test_catalog_computation_branch_and_bounds`。[If-Else](https://docs.dify.ai/zh/cloud/use-dify/nodes/ifelse)
13. **人工介入 `human`（通用）**。保存处理说明、声明字段和等待时间，默认 300 秒，可设置 5–900 秒。等待、继续、超时和取消会保留运行事件。等待检查点在本机加密保存，控制台进程重启后，所有者可继续提交原任务的人工请求。证据为 `test_pause_validate_resume_cancel_and_timeout` 和 `test_restart_resumes_same_revision_and_keeps_model_usage_and_replies`。[人工介入](https://docs.dify.ai/zh/cloud/use-dify/nodes/human-input)
14. **迭代 `iteration`（通用）**。上游列表在受限表达式中暴露 `item` 和从 0 开始的 `index`，输出结果列表、已处理和跳过数。默认最多 20 项且单项失败即停止，可设 1–50 项和跳过策略。完整子图执行需要另行实现执行作用域。证据为 `test_catalog_computation_branch_and_bounds`。[迭代](https://docs.dify.ai/zh/cloud/use-dify/nodes/iteration)
15. **循环 `loop`（通用）**。上游值初始化 `state`，每轮更新前检查布尔条件，输出状态与轮次，默认最多 10 轮，可设 1–50。失败和取消沿用运行事件。证据为 `test_catalog_computation_branch_and_bounds`。[循环](https://docs.dify.ai/zh/cloud/use-dify/nodes/loop)
16. **代码 `code`（通用）**。只开放项目现有的受限表达式，`value` 为上游输入。默认表达式为 `value`，需声明输出类型，配置及运行均校验允许的操作和预算。证据为 `test_catalog_computation_branch_and_bounds`。[代码](https://docs.dify.ai/zh/cloud/use-dify/nodes/code)
17. **模板转换 `template`（通用）**。使用 `{{节点ID.字段名}}` 选择上游值，对象和列表渲染为 JSON。模板默认空白，运行前校验语法、字段和路径。单节点调试显示真实渲染结果。证据为 `test_run_both_ports_and_preserve_prior_snapshot` 和 `browser_workflow_start.js`。[模板转换](https://docs.dify.ai/zh/cloud/use-dify/nodes/template)
18. **变量聚合 `aggregate`（通用）**。保留默认列表与旧互斥单值配置，新增命名对象。列表按配置或连线顺序收集，命名对象按唯一键收集。两者可选择省略、保留 null 或报错。互斥模式在服务端验证同类型且只收到一个活动来源。证据为 `test_named_aggregate_and_list_operations_preserve_typed_values`、`test_scalar_aggregator_checks_paths_and_keeps_the_selected_value`、`browser_workflow_start.js` 和 `browser_workflow_validation.js`。[变量聚合器](https://docs.dify.ai/zh/cloud/use-dify/nodes/variable-aggregator)
19. **文档提取 `document`（通用）**。默认读取一个已就绪文件，可配置文件列表。以当前资料范围和文件 ID 校验权限，兼容旧文本引用。输出提取文本、文件与来源哈希。可解析格式沿用知识库导入处理能力。证据为 `test_typed_files_validate_ownership_and_expose_extraction_metadata` 和 `browser_workflow_start.js`。[文档提取器](https://docs.dify.ai/zh/cloud/use-dify/nodes/doc-extractor)
20. **变量赋值 `assign`（通用）**。选择上游字段、变量名和类型，默认名为 `result`，默认文本。新值只对本轮连接的下游可见。跨轮变量需要会话存储和并发控制。证据为 `test_extraction_list_assignment_and_mock_model`。[变量赋值器](https://docs.dify.ai/zh/cloud/use-dify/nodes/variable-assigner)
21. **参数提取 `extract`（通用）**。可解析 JSON 对象文本，也可使用工作区模型从自然语言提取已声明的字段。两种方式输出相同的类型化端口。运行记录显示字段诊断及实际调用的模型。回归覆盖默认值、必填字段、类型校验和旧版流程。[参数提取器](https://docs.dify.ai/zh/cloud/use-dify/nodes/parameter-extractor)
22. **HTTP 请求 `http`（通用）**。服务端授权的 HTTPS 目标决定 GET 或 POST。上游对象映射为查询参数或 JSON 请求体，凭据由服务端提供。默认超时 10 秒，可设 1–30。记录耗时、响应状态、JSON 或 UTF‑8 文本摘要及失败原因。证据为 `test_http_uses_exact_authorized_target_and_bounded_transport`，使用受控 HTTP 传输替身。[HTTP 请求](https://docs.dify.ai/zh/cloud/use-dify/nodes/http-request)
23. **列表操作 `list`（通用）**。支持等值筛选、同类数值或文本升序、切片及按索引取值。负索引沿用现有语义，越界单项返回 null，其余操作对空列表返回空列表。证据为 `test_named_aggregate_and_list_operations_preserve_typed_values`，一次真实图运行中检查四个结果。[列表操作符](https://docs.dify.ai/zh/cloud/use-dify/nodes/list-operator)
24. **工具 `tool`（通用 MCP／预测内置）**。通用流程仅列工作区主角色授权的只读 MCP，绑定失效时保留原标识。上游对象经 MCP 工具当前的输入 schema 和调用预算校验。预测模式走登记的内置工具和业务上下文端口。证据为 `test_variable_agent_tool_and_structured_model_are_checked`、`test_mcp_picker_exposes_only_main_role_enabled_read_tools` 和 `test_workflow_tool_catalog_debug_and_required_checks`。[工具](https://docs.dify.ai/zh/cloud/use-dify/nodes/tools)

### 预测专属与兼容节点

- **资料输入 `input`** 从任务或会话沿用标的、预测时间、有效期、周期、事实、目标和约束。保留系统模板的 `prediction` ID。证据为 `test_system_default_uses_real_anchor_and_skips_optional_steps`、`test_pinned_versions_inputs_owner_scope_and_idempotence`。
- **资料校验 `validation`** 执行预测、可用时间、来源、序列和事实约束，从请求产生已验证的上下文。证据为 `test_rejects_invalid_graph_and_reports_preflight` 及预测任务契约测试 `test_forecast_tasks.py`。
- **预测归档 `forecast`** 有评价定义时固定预测、参考数据和评价口径。缺评价定义及单节点调试跳过归档。完整运行保留归档证据及版本身份。证据为 `test_forecast_tasks.py` 和 `test_forecast_console.py`。
- **预测知识检索 `knowledge`** 使用预测日期和当前资料范围。需本轮授权才将经过校验的原引用和版本交给预测模型。证据为 `test_knowledge_reference_requires_explicit_allowlist` 和 `test_system_default_uses_real_anchor_and_skips_optional_steps`。
- **MCP 上下文 `retrieval`** 默认继承主角色工具，可指定已授权只读工具，预算和调用结果写入事件。证据为 `test_debug_mcp_mail_and_cancel_are_visible_in_task_history`、`test_mcp_picker_exposes_only_main_role_enabled_read_tools`。
- **主分析 `analysis`** 继续使用预测、事实、来源和协作任务契约。系统流程继承启用的主角色或工作区模型，自定义图可指定模型和指令。工作区设置将 A2A 服务绑定用于子 Agent，主 Agent 在本机使用模型档案。运行详情记录实际调用的模型、工具和降级。证据为 `test_system_analysis_uses_the_main_role_model_without_workspace_default`、`test_analysis_agent_instruction_and_read_tool_authorization` 和 `test_subagent_count_and_depth`。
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

在「调试」中可以单独调用工具，运行记录会保存检查结果。MCP 上下文节点的输入框可选择已启用且授权给主 Agent 的只读工具，留空则继承主 Agent 的已授权工具。

## 变量流程的计算与人工节点

从「专业模式 → 画布 → 新建流程」进入变量画布，可将以下节点接在用户输入与输出之间。每个节点的结果和失败原因会写入本次运行记录。

- **人工介入**可以要求确认或填写带类型的字段。任务所有者可从流程对话或画布节点的「上次运行」提交。等待默认 300 秒，界面显示原截止时间，停机时间计入等待期限。恢复沿用任务 ID、提交版本、上游结果及已用调用预算。已落盘且尚未交给执行器的回复在启动后继续处理，重复请求不会产生第二次执行。服务在后续节点开始执行后再次中断时，任务沿用原有的中断规则。
- **迭代**以 `item` 和从 0 开始的 `index` 逐项计算，输出列表及处理、跳过数量。空列表直接返回空列表。最多处理 50 项，单项失败可停止或跳过。
- **循环**以 `state` 和已执行的 `round` 检查停止条件并更新状态，输出最终状态和执行轮数。初始轮数为 0，最多运行 50 轮，达到上限且未满足条件时报错。
- **代码执行**用 `value` 读取上游数据，按声明的类型返回单个 JSON 值。它和迭代、循环使用相同的表达式语法，支持字面量、索引、算术、比较与条件运算。
- **HTTP 请求**从控制台服务端已授权的目标中选择方法与地址。可传入一个上游对象，GET 将它作为查询参数，POST 将它作为 JSON 请求体。成功时输出状态码与响应内容，连接、超时与状态码错误遵循任务失败记录机制。

控制台管理员可在服务进程环境变量 `STOCK_PREDICT_MAILER_WORKFLOW_HTTP_TARGETS` 登记 HTTP 目标。例如 `{"market":{"url":"https://example.com/api/quote","method":"GET","token_env":"STOCK_PREDICT_MAILER_WORKFLOW_HTTP_TOKEN_MARKET"}}`。`token_env` 可省略，使用时将 Bearer 凭据放在对应的服务端环境变量。画布只显示目标名称与方法。请求禁用重定向，每次调用计入工具预算，响应上限为 10 KB。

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

- **用户输入**复用原有 `input` 和 `config.fields`。结构化字段和文件引用在服务端校验。旧预测入口仍按原任务契约和分析资料表单运行。
- **LLM**通过消息使用上游变量，可从正文、用量、结构化结果或异常出口连接下游。设置、调试和「上次运行」均在节点详情中。
- **Agent** 复用 `analysis`。预测流程的同类型节点继续使用项目约定的预测、事实、证据、模型和协作设置。

- **知识检索**在变量流程可选已授权的知识库、查询变量、Top K、起始和截止日期，输出命中片段、引文 ID、文档 ID 及内容版本。预测流程按预测时点检索，模型取用资料遵循原有授权。
- **多库知识检索**使用一个上游文本变量，按运行所选的本机或私有资料范围检查 1 至 10 个知识库。可沿用各库的检索方式，也可统一指定自动或词法检索。支持起始日期、截止日期、股票代码和实体过滤。结果按各库排名交错合并，同名次按配置顺序取用，重复来源片段只保留一次。合并输出 `hits` 最多 8 段，总计最多 8,000 字节，包含知识库 ID、引用 ID 和来源版本。可在 LLM 的「知识检索结果」选用 `hits`。运行记录显示实际检索库、检索方式和命中引用。
- **问题分类器**默认按关键词顺序匹配。使用「模型分类」时，为每个出口填写能区分意图的说明，可选填分类指令。上游文本、分类名称和说明会发送给所选模型，并计入运行预算。模型须返回已声明的出口 ID，启用默认出口后才接受 `default`。空文本可直接走默认出口，非法响应会停止节点。Mock 模型固定选择首个分类，可用于验证连线和运行记录。
- **参数提取器**默认解析 JSON 对象文本。使用「模型提取」需声明至少一个字段，可选填提取指令。上游文本与字段说明会发送给所选模型，并计入运行预算。模型返回的 `null` 按缺失处理，由节点填充已配置的默认值。缺少必填字段、类型不符或模型返回未声明字段时，节点停止并记录诊断。Mock 模型返回空对象，可用来验证默认值与必填规则。
- **文档提取器**读取一个文件引用或文件列表。列表模式按引用顺序输出文本和来源。输出文本合计最多 12 KB。内容由知识库既有文档处理机制生成。
- **问题分类器**以逗号分隔的关键词按规则顺序匹配。**条件分支**支持等于、文本包含和变量存在。两者输出实际命中的稳定端口及标签，可配置默认出口。问题分类器使用关键词策略。
- **变量聚合器**默认沿用列表收集模式，按配置或连线顺序收集本轮结果。互斥模式要求所有执行路径上恰有一个同类型值。可并行到达的多来源会在验证阶段标出，改用列表收集或分字段汇合后可执行。当前执行器按拓扑顺序处理可同时激活的路径，并在其依赖完成后执行汇合。
- **模板转换**使用 `{{节点ID.字段名}}` 语法。**变量赋值**在本轮下游作用域输出指定类型。**参数提取器**从 JSON 对象文本提取声明的字段，记录已提取、待补齐与校验失败的字段。**列表操作**支持筛选、升序、切片和取值。
- **迭代、循环、代码执行**复用受限表达式。迭代和循环上限均为 50，支持节点实际错误、取消和运行详情。每个计算节点的作用域和示例可见于配置面板。
- **人工介入**保留等待事件、运行所有者提交、超时、取消和重复提交校验。对话刷新后可继续原任务。单节点调试遇到人工介入会打开对应运行和待处理节点。
- **HTTP 请求**提供已授权的 HTTPS 目标、请求参数与超时。**工具**在变量流程可绑定工作区授权的只读 MCP，调用时检验配置、输入和输出契约，并记录实际调用状态。
- **输出**支持直接输出单个变量、使用模板组装文本，或从多个上游端口组装 JSON 对象。最终输出和过程事件分别展示。
- **资料校验、预测归档、MCP 上下文、结果汇总、图表、报告、邮件交付、数据库及预测内置工具**复用预测流程各自的业务契约与稳定类型。自定义预测流程可声明邮件授权与收件人字段。重复运行需要重新授权，沿用原提交标识恢复同一请求时保留该次授权。本地测试使用文件投递回执。

旧流程按入口配置识别运行方式。无 `fields` 的预测入口沿用旧任务表单。旧变量聚合器默认输出列表，原有字段、节点 ID、分支 ID、文件文本 ID 和运行快照继续按历史版本读取。草稿可保留未配置参数或错误连线，后端在提交时针对选定版本校验。

行为参考见 [Dify 开始节点](https://docs.dify.ai/zh/cloud/use-dify/nodes/start)、[用户输入](https://docs.dify.ai/zh/cloud/use-dify/nodes/user-input)、[变量聚合器](https://docs.dify.ai/zh/cloud/use-dify/nodes/variable-aggregator)、[文档提取器](https://docs.dify.ai/zh/cloud/use-dify/nodes/doc-extractor)及[人工介入](https://docs.dify.ai/zh/cloud/use-dify/nodes/human-input)。

## 配置通用变量流程的 Agent

- **策略**。旧节点以「顺序调用」打开。该策略按列表顺序调用启用的工具，调用参数可来自同一个上游对象，留空使用空对象。FunctionCalling 需要在模型档案声明 `tool_calls`，每轮接收一个供应商原生工具调用或最终回答。ReAct 用提示词要求模型返回工具决策或最终回答，使用 JSON 解析。动态策略默认 3 轮，可设为 1 至 10 轮，最终回答占一轮。工具发现、调用和模型请求使用当前运行预算。
- **模型与工具**。模型可节点指定、跟随现有继承规则，或引用共享模型档案并启用节点参数覆盖。工具列表来自工作区授权给主 Agent 的只读 MCP 绑定，工具开关可单独停用。可选「允许的工具」接收上游绑定 ID 列表，仅能缩小已启用工具的范围。
- **指令、查询和资料**。指令支持普通 `{{节点ID.字段名}}` 语法和受限 Jinja2（`vars['节点ID.字段名']`）。查询沿用普通模板。上下文选择上游知识检索的 `hits`。当前轮文件选择可访问的上游附件，模型档案须声明相应的 `image_url` 或 `pdf_file` 能力。
- **输出与历史**。沿用 `value` 及原有 JSON 字段，应用新版配置后支持 `text`、供应商实际 `usage` 和 `json` 工具回执。旧字段重名时，新端口使用 `_agent_` 前缀。异常处理可停止、返回类型匹配的默认值或激活异常出口。上次运行展示脱敏输入、处理和输出，以及实际模型、用量和出口。供应商未返回用量时界面明确显示「未返回」。
- **回归**。执行 `python -m unittest discover -s tests -p "test_workflow_agent_node.py" -v`，通过真实工作流 API 与本地 OpenAI 兼容测试桩检查请求和历史。浏览器验收以 `python tests/browser_console_fixture.py --port 8788 --agent-provider-port 8808` 启动隔离环境，再通过 gstack `/browse` 的 `eval` 加载 `tests/browser_workflow_agent.js`。可读取 `window.workflowAgentQA.stage` 获取当前阶段。截图后将 `window.workflowAgentContinue` 设为当前阶段名。到达 `reload` 时刷新页面并再次加载脚本。模型名沿用录屏示例，数据和工具由本机测试桩提供。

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

- 用户输入、文档提取、知识检索和输出通过双入口、类型校验、文件归属、文档就绪与检索时间窗用例。
- 问题分类器、条件分支、变量聚合器和模板转换通过分支命中、历史分支状态、互斥汇合和并行汇合用例。
- LLM、Agent、工具、参数提取器、变量赋值和列表操作通过授权绑定、响应字段校验、字段提取记录和类型转换用例。
- HTTP 请求、代码执行、迭代、循环和人工介入通过授权目标、受限表达式、执行上限、取消、超时及继续运行用例。
- 资料校验、预测归档、MCP 上下文、结果汇总、图表、报告、邮件交付、数据库与预测内置工具通过项目工作流回归。邮件验收使用合成预测和本地文件投递。

gstack 浏览器脚本位于 `tests/browser_workflow_start.js`、`tests/browser_workflow_validation.js` 和 `tests/browser_workflow_lifecycle.js`。前两项验证节点配置、文件选择、分支与多对多连线、草稿错误定位、保存刷新、双模式隔离和两个运行入口。第三项验证循环上限、取消、刷新恢复人工介入和旧版预测运行快照。

使用测试工作区、Mock 模型、本机 stdio MCP 和文件邮件。服务端测试为 tests/test_workflow.py，桌面测试为 tests/browser_workflow_execution.js，通过 gstack browse 在端口 18768 的一次性控制台上执行。行为参考为 [RAGFlow 的可追溯引文](https://github.com/infiniflow/ragflow)、[Dify 的单节点调试](https://docs.dify.ai/en/use-dify/debug/step-run)和 [Coze Studio 的可视化执行与调试](https://github.com/coze-dev/coze-studio)。运行证据以任务 ID、节点事件和版本为准。
