# 专业模式工作流节点验收

2026-12-03 复测的矩阵、修复及本轮证据见[逐节点复测记录](professional-workflow-retest-2026-12-03.md)。下文保留 2026-12-01 的验收记录。

2026-12-01 的清单覆盖 **29 个已登记节点、3 种自动触发、5 种兼容卡片和 5 个预测内置工具变体**。节点库和 `GET /api/workflows/catalog` 的节点集合一致。`workflow_values.py` 执行 21 种通用节点，`workflow_runtime.py` 与系统执行器提供 12 种预测节点。`input`、`analysis`、`knowledge`、`tool` 跨两个模式，在清单中各计一次。系统模板依次经过资料输入、资料校验、预测归档、知识检索、MCP 上下文、主分析、结果汇总、图表、报告和邮件交付。运行时会按实际条件跳过可选节点。

节点中 **7 项已完善并验证，22 项已满足且通过回归**。自动触发中 **1 项已完善并验证，2 项已满足且通过回归**。5 种兼容卡片通过导入、草稿保存和重新打开的回归。5 个预测内置工具均有实际单节点调试输出和持久化事件。本文的验收状态以项目当前契约为准。每行保留超出现有适配能力的差距，外部条件见文末。

## 逐节点与触发验收

浏览器证据目录为 [模型、检索、分支、HTTP、预测及兼容](../.tmp/workflow-audit-20261201/)、[入口及触发器](../.gstack/professional-workflow-audit/entries/) 和 [转换及子流程](../.gstack/workflow-transforms-20261201/)。截图目录由 Git 忽略，随本机工作区保留。各独立官方页面通过 gstack 打开并核对正文，以下链接指向实际参考章节所在页。[Dify 节点目录](https://docs.dify.ai/zh/cloud/use-dify/nodes)

| 节点 ID | 支持模式 | 依据与章节 | 已有能力 | 前端差距 | 后端差距 | 改动 | 旧版本行为 | 测试与截图 | 验收状态 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `input` | 通用手动、预测资料 | [用户输入](https://docs.dify.ai/zh/cloud/use-dify/nodes/user-input)「输入变量」「隐藏并预填输入字段」。预测见 `docs/control-api.md`「专业模式的流程对话」、`workflow_runtime.py` | 通用字段支持文本、数字、布尔、选择、对象、列表、文件和文件列表。保存时保留顺序、默认值和预填。API 校验资料范围，拒绝覆盖预填值，保留合法的 `0`、`false`、`{}`、`[]`。预测入口按任务契约使用预测及会话资料 | 文件入口使用项目资料库和文件选择。公共嵌入和远程文件 URL 需独立能力 | 可选字段的 `null` 按缺失处理。保存版本参数和本轮实际原始提交存入快照，运行事件保存应用默认后的输入摘要 | 回归核对配置、错误定位、运行、刷新及替换唯一入口的连线影响 | 旧版无 `fields` 的预测入口仍使用原表单与端口。已保存字段顺序、节点 ID 和旧文本上限保留 | `test_entry_defaults_select_and_prefill_match_both_entry_points`、`test_typed_files_validate_ownership_and_expose_extraction_metadata`、`test_system_default_uses_real_anchor_and_skips_optional_steps`。gstack `browser_workflow_start.js`，`entries/input/{input,error,timeline,restored}.png` | 已满足且通过回归 |
| `input.config.schedule` | 通用自动 | [定时触发器](https://docs.dify.ai/zh/cloud/use-dify/nodes/trigger/schedule-trigger)「配置定时触发器」「测试定时触发器」。项目 `workflow_schedule.py` | 每日时刻、IANA 时区、启停、指定保存版本、立即测试。SQLite 保存到期槽与幂等标识，15 分钟内可补跑，过窗标错过，夏令时回拨每天一次。历史保存计划时间和实际开始时间 | 当前配置提供每日时刻及下次运行。周期规则和多次运行预览待扩展 | 当前调度器按每日槽位运行，Cron、周/月计划待扩展 | 回归启停、测试、冻结版本、时区与补跑 | 当前启用版本及发布后的原历史保持。刷新后仍恢复原调度记录 | `test_workflow_schedule.py`。gstack `browser_workflow_schedule.js` 验证实际定时运行，`entries/schedule/timeline.png` | 已满足且通过回归 |
| `input.config.integration` | 通用 GitHub 自动 | [集成触发器](https://docs.dify.ai/zh/cloud/use-dify/nodes/trigger/plugin-trigger)「创建订阅」「管理订阅」「测试集成触发器」。项目 `workflow_github.py` | 手动配置仓库 webhook 订阅，原生签名、Ping 握手、Push 分支和 Release 发布／预发布筛选，`event` 端口提供规范事件，记录投递 ID 与版本。重复投递幂等，容量阻塞重试锁定原版本 | 测试使用编辑器样例事件。自动 OAuth 订阅需供应商适配 | 当前仅支持 GitHub Push 与 Release，公开投递依赖获准的回调转发和真实仓库配置 | 核对两类真实签名格式在回环控制台的验收、历史和停用 | 已启用原版本继续接收，切换仓库轮换密钥。原交付的重复请求仍维持历史关联 | `test_workflow_github.py`。gstack `browser_workflow_github.js` 默认 Push 与 `?event=release`，`entries/{github-push,github-release}/timeline.png` | 已满足且通过回归 |
| `input.config.webhook` | 通用 Webhook 自动 | [Webhook 触发器](https://docs.dify.ai/zh/cloud/use-dify/nodes/trigger/webhook-trigger)「配置 Webhook 触发器」「参数设置」「测试 Webhook 触发器」。项目 `workflow_webhook.py` | 寻址到已启用版本，要求 JSON POST、带时间戳的 HMAC 签名及事件 ID。通过 `message` 和具名 `parameters` 传值。签名轮换、幂等、测试与正式任务来源均有记录 | 控制台用绑定版本测试，独立测试回调 URL 需额外接收器 | P1 测试 API 走控制台全局请求额度，可接受生产签名入口会拒绝的多字节载荷。可配置多种 HTTP 方法及任意 Header/Query 提取需额外映射契约 | 测试前校验紧凑 UTF-8 JSON 的 16 KiB 上限，越界时返回 400 且不建任务 | 签名正式路径的原始字节计量、去重、密钥与旧版绑定规则一致。仅原先超限的控制台测试提交会拒绝 | `test_workflow_webhook.py` 含超限和同提交标识改正后重试。gstack `browser_workflow_webhook.js`，`entries/webhook/timeline.png` | 已完善并验证 |
| `answer` | 通用手动 | [直接回复](https://docs.dify.ai/zh/cloud/use-dify/nodes/answer)「内容配置」「多个直接回复节点」「变量集成」。项目 `workflow_values.py`、`workflow-chat.js` | 文本和类型化引用可插入模板，多个回复按执行顺序产出，跳过分支不回复。单节点调试预览节点结果，流程对话读取 `workflow_reply`，完成结果另有 `workflow_replies` | 图片或附件作为独立对话内容和模型片段实时直出需交付能力 | 后续节点失败时保留已发送事件，结构化最终产物为空。自动触发用 `output` | 增加成功与部分失败事件顺序的回归证据 | 保留原 `value`、事件格式和历史。失败重开时从本任务事件回放 | `test_manual_reply_order_and_final_output_follow_actual_branches`、`test_answer_replays_reply_before_downstream_failure`、`browser_workflow_llm.js` | 已满足且通过回归 |
| `output` | 通用手动及自动 | [输出](https://docs.dify.ai/zh/cloud/use-dify/nodes/output)「配置输出变量」「支持的变量类型」「多个输出节点」「API 响应结构」。项目 `workflow-node-ui.js`、`workflow_values.py` | 命名字段映射可达上游值，拖动和方向键调整顺序，依据实际分支和必填规则生成值。API、对话及历史保留每个输出节点的产物和顺序 | 字段缺少来源及类型定位可由保存校验打开 | 项目 `workflow_outputs` 保留按节点分组的结果列表，同名字段能够分别追溯。Dify 工作流工具发布和覆盖机制需独立发布能力 | 回归多输出、有效分支、命名引用和保存回放 | 原标量与文本模板升级成 `result`，旧任务仍读原快照。旧模板可以在面板编辑 | `test_named_fields_fan_out_and_rejoin_in_graph_order`、`test_human_actions_timeout_and_named_output_references`、`browser_workflow_start.js`，`entries/input/timeline.png` | 已满足且通过回归 |
| `http` | 通用手动及自动 | [HTTP 请求](https://docs.dify.ai/zh/cloud/use-dify/nodes/http-request)「配置」「身份验证」「请求正文」「响应处理」。项目 `workflow_http.py`、`workflow-node-ui.js` | 服务端登记精确 HTTPS 地址、方法和选用 Bearer。支持获准目标 cURL 导入、变量插值、Header、Query、正文、类型化响应、分项超时、重试、默认和异常出口。签名查询参数由登记值优先。TLS 校验、响应大小、脱敏及预算均启用 | P0 通用画布快照的旧配置脱敏会丢弃登记允许的 Header 行。显示目标的 cURL 导入覆盖内嵌原始文本 | P1 Multipart 文本表单把布尔序列化为 `True`／`False`，与 Query/Form 格式不一致。上传下载二进制及 Basic/Auth 适配依赖实际受控接口 | 保留受配置校验的 HTTP `headers`。Multipart 统一输出 `true`／`false`，保留 `0` 与空字符串。浏览器桩检查收到所配置 Header | `value`、`status`、`body`、`status_code` 和登记授权仍适用。历史显示当时执行结果。依赖历史大小写的 Multipart 接口可明确填写字符串 | `test_http_uses_exact_authorized_target_and_bounded_transport`、`test_http_custom_request_retries_and_routes_with_typed_outputs`、`test_http_multipart_uses_wire_format_for_boolean_and_numeric_fields`。`browser_workflow_request_nodes.js` 验证配置、单节点、成功、异常、重开 | 已完善并验证 |
| `tool` | 通用 MCP、预测内置 | [工具节点](https://docs.dify.ai/zh/cloud/use-dify/nodes/tools)「添加和配置工具节点」。项目 `workflow_tools.py`、`mcp_layer.py`、`docs/control-api.md`「MCP 配置结构及授权」 | 通用提供已启用且获主角色授权的只读绑定和上游对象，执行前及发送前验证授权与版本，SDK 按当前输入及输出 Schema 和响应大小验证。预测走登记变体、已验证上下文、调试报告和失败策略 | 失效绑定保留原 ID 并提示。面板参数使用上游对象，需要可视化 Schema 编辑的需求尚存 | 真实服务需登记 MCP 传输、工具、Schema 和权限。写入类工具由专有流程承接 | 新增真实 stdio 桩的 Schema 校验、授权撤销与调用回执，以及五种内置工具的调试及事件一致性 | 保留旧 `binding`、`config.tool`、`required` 和 `value`。内置工具不改变下游原上下文 | `test_variable_tool_uses_discovered_schema_and_current_authorization`、`test_workflow_tool_catalog_debug_and_required_checks`、`test_each_builtin_tool_debug_records_verified_business_output` | 已满足且通过回归 |
| `llm` | 通用 | [模型参数、共享、上下文、视觉、结构化、流式与错误处理](https://docs.dify.ai/zh/cloud/use-dify/nodes/llm) | 模型继承、档案共享、有序消息、受限模板、对话记忆、Schema、实际用量、SSE、取消、重试和异常出口 | 模型不能开放未声明的供应商能力 | 文本续写、生成文件和独立链接读取依赖适配器 | 本轮回归 | 旧提示词排序和 `value` 保留，旧 JSON 同名字段优先 | `test_workflow_llm.py`。`llm/model.png`、`llm/model-timeline.png`、`llm/failure-branch.png` | 已满足且通过回归 |
| `analysis` | 通用与预测 | [经典策略、模型与工具、迭代及输出](https://docs.dify.ai/zh/cloud/use-dify/nodes/agent) | 通用支持顺序调用、FunctionCalling、ReAct，使用所选只读 MCP、指令、查询、上下文、文件、用量和失败策略。预测模式校验主分析与引用，可降级 | 沿用节点模型与只读工具选择 | 原生调用依赖 `tool_calls`，Dify 新 Agent 的托管档案、沙箱、文件输出与路由需要新适配器 | 本轮回归两个执行模式 | 旧顺序策略、旧 JSON 端口和预测报告契约保留 | `test_workflow_agent_node.py`。`agent/failure.png`、`agent/replay.png`、`prediction-agent/runtime.png`、`prediction-agent/replay.png` | 已满足且通过回归 |
| `knowledge` | 通用与预测 | [查询、选库、召回、元数据、输出与 LLM](https://docs.dify.ai/zh/cloud/use-dify/nodes/knowledge-retrieval)，预测见 `workflow_runtime.py` 的知识检索分支 | 可指定查询、范围和资料截止日期，通用可选多个已授权库、模式、阈值和过滤。预测按生成日期查资料，需本轮授权才能给模型引用 | 通用历史缺库诊断 | 通用检索事件缺回退原因和显式版本 | 通用检索保存实际方式、降级提示与引用版本 | 旧单库配置及 `result`／`hits` 继续执行，历史从原事件回读 | `test_workflow_nodes.py` 检索范围、日期、参数、旧输出。`knowledge/debug.png`、`knowledge/replay.png` | 已完善并验证 |
| `knowledge-retrieval-v2` | 通用 | [选库与局部失败、排序、过滤、无匹配](https://docs.dify.ai/zh/cloud/use-dify/nodes/knowledge-retrieval-v2) | 按库内排名交错合并、去重、限制容量、保留引文和来源。空命中是空数组，权限错误中止 | 旧历史无法指出失败库 | 单库失败没有独立检索诊断。图片检索、Agent 知识库、外部重排依赖适配器 | 记录失败库 ID 和错误码，回退成功保留提示，硬失败无部分输出 | 原端口、合并排序和失败语义保留 | `test_multi_library_retrieval_feeds_deduplicated_citations_to_a_model`。`multi-knowledge/debug.png`、`multi-knowledge/model-context.png`、`multi-knowledge/replay.png` | 已完善并验证 |
| `classifier` | 通用 | [输入和模型、分类定义、指令](https://docs.dify.ai/zh/cloud/use-dify/nodes/question-classifier) | 模型选择、上游变量、授权视觉、独立标题与描述、默认出口、稳定 ID、用量和历史 | 浏览器实点模型、输入、视觉均可操作 | 非法分类 ID、非 JSON 和越权附件均拒绝 | 本轮回归 | 旧关键词仍能执行。升级后保留 ID 和连线，显式输入覆盖已连线的文本来源 | `test_workflow_classifier_node.py`、`test_semantic_classifier_routes_only_to_a_declared_exit`。`classifier/controls.png`、`classifier/runtime.png`、`classifier/replay.png` | 已满足且通过回归 |
| `branch` | 通用 | [分支逻辑、条件类型、复杂条件与变量](https://docs.dify.ai/zh/cloud/use-dify/nodes/ifelse) | IF／ELIF／ELSE、AND／OR、类型比较、上游值、首个命中和短路。判空和存在可处理缺失，直接比较缺失值报错 | 连线删除确认与保留出口 ID 通过回归 | 日期仍按文本表示，数值运算要求数值端口 | 本轮回归 | 旧单条条件及原出口 ID 保留 | `test_workflow_branch_node.py`、`test_presence_branch_accepts_missing_optional_wired_input_and_preserves_falsy_values`。`branch/elif.png`、`branch/debug.png`、`branch/replay.png` | 已满足且通过回归 |
| `human` | 通用 Web 表单 | [提交方式、表单字段、动作、超时](https://docs.dify.ai/zh/cloud/use-dify/nodes/human-input) | 表单、变量、类型化字段、按钮、动作出口、超时、所有者权限、重复提交保护与加密检查点 | 邮件表单、文件上传、由上游生成的选择项需要相应契约和 UI | 重启恢复覆盖已挂起和已接受待接手两种状态 | 本轮回归 | 已挂起旧确认按原快照恢复。旧超时错误与新版 TIMEOUT 出口各自保留 | `test_workflow_extended_nodes.py` 人工等待、提交、重启用例。`review/human.png`、`review/waiting.png`、`review/replay.png` | 已满足且通过回归 |
| `code` | 通用、受限子流程 | [代码](https://docs.dify.ai/zh/cloud/use-dify/nodes/code) 的「配置」「错误处理和重试」「输出限制」 | 命名输入、受限 `main`、字段端口、重试、默认值和异常出口 | 编辑器提供参数同步、行号和输出声明 | 受限求值器的语法范围由 `workflow_code.py` 决定。JavaScript 和通用库需要独立运行器 | 回归确认现有契约 | 旧表达式及其标量 `value` 沿用原求值器 | `test_code_main_outputs_retry_defaults_and_exception_route`，`browser_workflow_code_template.js`，`code-template/code-options.png`、`debug.png`、`replay.png` | 已满足且通过回归 |
| `template` | 通用、受限子流程 | [模板转换](https://docs.dify.ai/zh/cloud/use-dify/nodes/template) 的「变量替换」「条件逻辑」「循环和迭代」「输出限制」 | 受限 Jinja2、命名输入、文本和 JSON 文本、条件、单层循环、错误位置 | 单步运行可预览实际渲染结果 | 受限模板最多 12 KB 输出。官方交互式控件由交付界面提供，项目当前输出文本 | 回归确认现有契约 | `workflow_json` 维持旧引用的序列化行为，保留 `value` | `test_jinja_template_bindings_and_list_records_survive_save_and_run`，`browser_workflow_code_template.js`，`code-template/template.png`、`replay.png` | 已满足且通过回归 |
| `aggregate` | 通用、受限子流程 | [变量聚合器](https://docs.dify.ai/zh/cloud/use-dify/nodes/variable-aggregator) 的「选择要汇聚的变量」「汇聚多组变量」 | 同类型互斥汇合、独立分组、并行列表与命名对象、缺失省略或保留 | 具名输出和来源选择已接通 | 互斥及分组按活动路径校验，多个活动值报错 | 回归确认现有契约 | 旧节点仍按缺省列表模式输出 `value` | `test_assignment_rows_and_grouped_outputs_keep_types_and_persist_together`，`test_named_aggregate_and_list_operations_preserve_typed_values`，`browser_workflow_data_nodes.js`，`data-nodes/aggregate.png`、`replay.png` | 已满足且通过回归 |
| `document` | 通用 | [文档提取器](https://docs.dify.ai/zh/cloud/use-dify/nodes/doc-extractor) 的「支持的文件类型」「输入和输出」「输出结构」 | 授权单文件及列表、解析状态、文本、源 ID 和散列 | 选择文件类型后动态显示对应端口，执行面板显示实际提取项 | P1。相同文本的 `text` 和 `value` 被重复计入 16 KiB 节点预算 | 文本只计一次，来源和文件字段继续计入。项目解析器支持 TXT、MD、CSV、JSON、DOCX、XLSX、PDF | 保留单／多文件的 `text`、`value`、`source` 和文件端口 | `test_document_output_budget_counts_text_aliases_once`，`test_typed_files_validate_ownership_and_expose_extraction_metadata`，`browser_workflow_data_nodes.js`，`data-nodes/document.png`、`runtime.png` | 已完善并验证 |
| `assign` | 通用、受限子流程运行作用域 | [变量赋值器](https://docs.dify.ai/zh/cloud/use-dify/nodes/variable-assigner) 的「会话变量 vs 工作流变量」「配置」「操作模式」 | 多规则、运行或会话作用域、类型化覆盖和固定值、会话列表追加和恢复默认值 | 面板按变量类型和作用域限制操作 | 会话变量加密和原子提交，并发冲突、失败回滚、调试隔离。官方任意数组操作及数字算术无内建规则 | 回归确认现有契约 | 旧单规则保留名称、类型和 `source` | `tests/test_workflow_session.py`，`browser_workflow_data_nodes.js`，`data-nodes/assign.png`、`session/next-turn.png` | 已满足且通过回归 |
| `extract` | 通用 | [参数提取器](https://docs.dify.ai/zh/cloud/use-dify/nodes/parameter-extractor) 的「参数定义」「推理模式」「记忆」「输出变量」 | 模型或本地 JSON 模式、类型和默认值、视觉、记忆、Schema 导入、状态与用量 | 原生调用设置按模型能力显示，Schema 导入使用顶层类型 | 提示词／原生工具模式沿用供应商能力，失败可停止或报告状态 | 回归确认现有契约，并加入实际文件文本到 JSON 提取和子流程的连接验收 | 旧 JSON 模式与已声明字段仍可执行 | `test_parameter_extractor_native_tool_honors_source_guidance_and_reports_usage`，`test_parameter_extractor_visual_files_and_conversation_memory_are_scoped`，`test_files_to_extracted_values_to_iteration_runs_debugs_and_replays`，`extract/settings.png`、`runtime.png`、`restored.png` | 已满足且通过回归 |
| `list` | 通用及普通数组子流程 | [列表操作符](https://docs.dify.ai/zh/cloud/use-dify/nodes/list-operator) 的「筛选」「排序」「选择」「输出变量」 | 固定值或变量过滤、文件属性、稳定排序、取第 N 项／取前 N 项和首尾端口 | 条件和排序字段受类型控制 | 文件列表二次核对权限和解析状态。音视频无文件解析适配器 | 回归确认现有契约 | 旧零基或负数索引仍输出标量 `value` | `tests/test_workflow_list_node.py`，`browser_workflow_list_node.js`，`list-node/settings.png`、`debug.png`、`replay.png` | 已满足且通过回归 |
| `iteration` | 通用，含受限子流程 | [迭代](https://docs.dify.ai/zh/cloud/use-dify/nodes/iteration) 的「内置变量」「处理模式」「错误处理」「输出处理」 | 局部 `item`／`index`、顺序／并行、结果保序、空输入、扁平化、失败策略、逐项历史和共享预算 | 子流程可编辑连接与具名输出，局部节点范围由项目登记 | 通用模型、外部工具或回复逐项流式需要新的子流程能力 | 加入与文件处理链路及旧子流程结果字段校验的回归 | 旧表达式及其 `stop`／`skip` 规则继续执行 | `test_iteration_child_flow_preserves_order_and_shares_parent_budget`，`test_parallel_iteration_selects_and_flattens_named_results`，`test_files_to_extracted_values_to_iteration_runs_debugs_and_replays`，`repeat-nodes/child.png`、`iteration.png`、`debug.png` | 已满足且通过回归 |
| `loop` | 通用，含受限子流程 | [循环](https://docs.dify.ai/zh/cloud/use-dify/nodes/loop) 的「循环变量」「终止条件」「高级循环示例」 | 固定或上游初始状态、零轮退出、条件、轮数上限、标记退出和预算 | 现有状态、终止条件和实际轮次面板可用 | P1。具名状态变更先记录成功再验证类型，回放只显示局部更新 | 合并并校验本轮完整状态后记录成功，类型错误在当前轮记录失败 | 保留旧表达式上限错误、旧子流程端口和原运行事件 | `test_loop_child_flow_carries_state_until_condition_or_round_limit`，`test_named_loop_variables_conditions_and_child_exit`，`browser_workflow_repeat_nodes.js`，`repeat-nodes/loop.png`、`runtime.png`、`replay.png` | 已完善并验证 |
| `validation` | 预测 | `docs/interfaces.md` 的任务数据契约、`orchestrator.prepare`、`workflow_runtime._node` | 校验预测有效期、事实标识和时间、来源、序列及标的一致性。输出已校验上下文 | 配置使用任务契约摘要，可跳到错误节点 | 输入语义由任务入口先校验，节点运行保留实际状态与摘要 | 回归 | 原 `request` → `context` 及系统 `evidence` 节点 ID 保留 | `test_rejects_invalid_graph_and_reports_preflight`、`test_system_default_uses_real_anchor_and_skips_optional_steps`、`lifecycle/passed.png`、`prediction-panels/evidence.png` | 已满足且通过回归 |
| `forecast` | 预测 | `docs/forecast-evaluation.md` 的事前归档、`ForecastArchive.register`、`forecast_views.Reader` | 有评价定义才归档。同一预测和评价定义幂等。调试跳过写入 | 节点执行摘要可显示归档 ID 与是否新建 | P1。自定义预测归档缺少历史关联事件，下游失败时无法从该任务回查 | 写入带实际节点 ID 的回执事件，并输出归档 ID 和 `created` | 归档格式、重复判定及旧运行读取规则保留。新增事件随本轮快照留存 | `test_forecast_receipt_survives_downstream_failure_and_reuses_archive`、`lifecycle/passed.png`、`prediction-panels/forecast.png` | 已完善并验证 |
| `retrieval` | 预测 | `docs/control-api.md`「MCP 配置结构及授权」、`workflow_runtime._node`、`Orchestrator.collect` | 主 Agent 授权继承或单一绑定。只读工具，冻结身份再校验当前授权，按预算补充经验证的事实与序列 | 配置能定位失效绑定 | 供应商输出须符合当前预测上下文 v1 | 回归工具调用及调试历史 | 原 `binding`、事实顺序和条件连线保留 | `test_debug_mcp_mail_and_cancel_are_visible_in_task_history`、`test_mcp_picker_exposes_only_main_role_enabled_read_tools`、`prediction-panels/context.png` | 已满足且通过回归 |
| `merge` | 预测 | `docs/professional-workflow.md`「系统流程和实际运行」、`workflow_runtime._join`／`_analysis` | 同上下文汇合实际活动的分析路径，合并结果、来源及限制。冲突记录留存 | 预测设置提供模型与降级行为 | P1。同一份归档第一次新建与再次读取的回执不同，导致相同上下文被误判为不同 | 用不可变归档内容判断预测上下文一致性，仍校验预测、事实、序列及知识 | 原汇合端口、顺序和快照保留。内容冲突继续报错 | `test_merge_accepts_the_same_forecast_from_two_archives`、`test_conditional_branch_changes_execution_and_version`、`prediction-panels/merge.png` | 已完善并验证 |
| `chart` | 预测 | `docs/hybrid-execution.md`、`plugins.registry.renderer_options`、`workflow_runtime._node` | 读取已校验序列，选择已登记渲染器。空序列保留局限和原因。图表进入报告和运行事件 | 支持配置渲染插件和查看图表事件 | 依赖受支持的时间序列和渲染器 | 回归 | 旧渲染器缺省走项目默认，历史读取当时分析结果 | `test_renderer_config_is_frozen_and_checked_against_node_kind`、`test_chart_data_report_preview_and_mail_share_artifact`、`lifecycle/passed.png`、`prediction-panels/charts.png` | 已满足且通过回归 |
| `report` | 预测 | `docs/hybrid-execution.md` 的报告段、`workflow_runtime._node`、`GET /api/tasks/{id}/report` | 已验证分析、证据与图表进入报告，可从任务预览和下载。单节点调试执行渲染并返回摘要 | 下载入口使用已完成运行的报告 | 调试产物提供节点摘要 | 回归 | 已发布版本仍按当次分析和所选报告渲染配置回放 | `test_task_report_download_and_list`、`test_restore_revision_keeps_original_run_and_current_draft`、`lifecycle/passed.png`、`prediction-panels/report.png` | 已满足且通过回归 |
| `delivery` | 预测 | `docs/mail-and-running.md`、`Orchestrator.notify_many`、任务邮件回执接口 | 读取本轮通知与收件授权，支持跳过、失败定位、文件邮件和幂等回执 | 在运行详情查看跳过或模拟投递状态。单节点调试入口禁用 | 真实发送需要授权地址与可用通道。文件传输用于本轮验收 | 回归本轮授权、失败和幂等 | 原 `report` → `receipt` 及旧邮件历史保留 | `test_prediction_chat_delivery_requires_this_runs_explicit_authorization`、`test_debug_mcp_mail_and_cancel_are_visible_in_task_history`、`lifecycle/passed.png`、`prediction-panels/delivery.png` | 已满足且通过回归 |
| `database` | 预测 | `docs/professional-workflow.md`「连接本机 SQLite」、`workflow_database.py` | 只读本机 SQLite 和项目任务库，分别验证表、标的、查询范围、拥有者和 1–30 条上限。空结果可调试 | 可以发现本机库、测试连接并在结果面板读条数 | 本机 SQLite 当前输出计数和范围元数据。项目库输出授权的任务摘要 | 回归 | 原任务库默认值保留。兼容本机 SQLite 来源和旧可选计数事实 | `test_database_options_filter_history_and_allow_single_node_debug`、`test_database_node_connects_to_local_sqlite_in_read_only_mode`、`prediction-panels/database.png` | 已满足且通过回归 |

## 兼容卡片与版本

| 节点 ID | 支持模式 | 依据与章节 | 已有能力 | 前端差距 | 后端差距 | 改动 | 旧版本行为 | 测试与截图 | 验收状态 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `model` | 兼容草稿 | `desktop-workbench.js` 导入和旧版设置，`workflow_wiring.draft_graph` | 展示原节点及可存配置 | 可从设置换成已登记的节点 | 模型配置由工作区档案管理 | 回归 v1 导入、保存、刷新 | ID、位置、可用配置和历史保留 | `legacy/restored.png` | 已满足且通过回归 |
| `trained` | 兼容草稿 | 同上，模型包见已训练模型注册表 | 展示遗留版本 | 可查看原版本标识 | 模型包继续由独立注册表管理 | 回归 v1 导入和回读 | 模型版本、ID 和位置保留 | `legacy/restored.png` | 已满足且通过回归 |
| `review` | 兼容草稿 | 同上，预测委派见 `Orchestrator.analyze` | 保留风险复核旧卡片 | 可更换类型 | 预测复核由已有的委派执行 | 回归 v1 导入和回读 | 原配置和历史保留 | `legacy/restored.png` | 已满足且通过回归 |
| `custom` | 兼容草稿 | `workflow_wiring.draft_graph`、`workflow.validate_node` | 保留原自定义卡片 | 缺少执行器时显示修复入口 | 自定义类别须登记执行器才可运行 | 回归 v1 导入、保存和回读 | 原配置和连线保留 | `test_invalid_graphs_save_as_drafts_and_block_both_entry_points`、`legacy/restored.png` | 已满足且通过回归 |
| 未知类型 | 兼容草稿 | `desktop-workbench.js` 导入、脱敏及替换，`workflow.validate_node` | 保留未知类型名和可存旧配置，显示草稿 | 支持保留 ID、位置后换成已登记节点 | 阻止未知执行器进入运行 | 回归导入、刷回、替换、敏感字段过滤 | 旧快照和草稿保留。替换会列出受影响项 | `legacy/reload.png`、`legacy/restored.png` | 已满足且通过回归 |

`workflow-node-upgrade.js` 只对编辑图应用确定性转换。旧代码表达式、模板、命名输出及人工操作保留原字段和路径语义。保存新版后，旧任务继续读取自己的图、版本、事件与产物。自动触发按原启用版本执行，需重新启用才切到新版本。兼容信息保留可存字段并过滤凭据。

## 三条跨节点流程与完整预测

1. **输入 → 条件分支 → 多库检索 → LLM → 直接回复和输出**。`test_multi_library_retrieval_feeds_deduplicated_citations_to_a_model` 验证活动路径、模型实际得到的引文、回复和命名输出、旁路不调用检索、失败库诊断和历史。浏览器验证 `multi-knowledge/model-context.png` 和 `multi-knowledge/replay.png`。
2. **文件输入 → 文件列表筛选 → 文档提取 → 参数提取 → 迭代 → 输出**。`test_files_to_extracted_values_to_iteration_runs_debugs_and_replays` 验证已保存版本、子流程结果、目标节点调试及编辑后原运行快照。浏览器配置和历史见转换目录中的 `data-nodes/`、`repeat-nodes/`、`list-node/`、`extract/`。
3. **手动入口 → 授权 HTTP → 成功或异常出口 → 输出**。`browser_workflow_request_nodes.js` 通过实际工作流 API、编辑器与可重复 HTTP 传输桩验证 cURL 导入、请求头和值插值、单节点调试、503 重试、异常出口和刷新。证据见 [HTTP 成功](../.tmp/workflow-audit-20261201/request/success.png)、[失败路径](../.tmp/workflow-audit-20261201/request/failure.png) 和 [回放](../.tmp/workflow-audit-20261201/request/replay.png)。MCP 工具另以 stdio 测试服务校验调用 Schema 和撤销授权。
4. **预测模板和旧流程**。系统默认流程、保存的预测版本、报告、文件邮件和旧图分别通过回归。浏览器运行完成后生成预测归档、两张图表和 `simulated` 邮件回执。保存第二版图后可打开第一版的报告与画布。[预测历史](../.tmp/workflow-audit-20261201/lifecycle/passed.png)

## 实际配置条件与范围

6 类外部条件如下。本轮核对使用保留版本、实际请求和历史事件，供应商实测由相应已授权配置决定。

- 模型供应商的视觉、SSE、原生 JSON Schema 和工具调用按已启用档案的能力声明运行，调用计入原预算。真实档案需要 API Key 和报价。本轮使用 Mock 和本机兼容模型桩。
- 真实知识向量检索和外部重排需要相应的数据源和模型服务。Dify 托管 Agent 知识库、图片检索、托管 Agent 沙箱及文件输出需要独立适配。项目多库检索已验证文本程序链路及降级和失败的区别。
- 真实 GitHub 或 Webhook 投递需要授权的仓库和可抵达的接收器。当前 GitHub 支持 Push 与 Release，计划为日级时区槽位。其他供应商或 Cron 周期需要扩展接收器或调度契约。公开投递以回环签名夹具验收。
- HTTP 使用服务端登记的 HTTPS 目标、允许的方法、正文及 Header，Bearer 凭据从环境提供。画布保存和运行保留已授权请求头，便携 JSON 导出过滤凭据类请求头。二进制流及其他鉴权需要相应适配。MCP 使用已启用且声明为 `read` 的服务，以及工作区主角色授权。浏览器使用隔离的传输桩。
- 邮件使用文件传输验收。真实通知需要本轮启用、已授权收件人和可用投递通道。
- 文件解析以当前知识库处理器为准。PDF 和 XLSX 需要可用的解析依赖。程序、模板和子流程保留本机执行语法、白名单及预算。独立交付音视频、图片或文件，以及外部工具子流程需要对应适配。

## 回归命令与记录

使用 [专业模式本机复跑](professional-workflow.md#本机复跑) 中的临时夹具和启动命令。本轮命令如下。

```powershell
python -m unittest discover -s tests -p 'test_workflow*.py' -q
python -m unittest discover -s tests -p 'test_runtime_lifecycle.py' -q
python -m unittest discover -s tests -p 'test_forecast*.py' -q
python -m unittest discover -s tests -p 'test_backend_fixes.py' -q
python -m unittest discover -s tests -p 'test_plugins.py' -k RendererTests -q
ruff check src/stock_predict_mailer src/mcp_server tests scripts
python scripts/build_console.py
python scripts/build_console.py --check --check-budget
git diff --check
```

- 工作流、运行时、预测归档、报告下载和渲染器通过。预测归档组包含 1 项跳过。
- gstack 共通过 25 个场景，包括 29 个节点类型与 3 种触发的目录比对、20 个通用下游节点的画布插入、12 个预测节点设置、执行和回放。旧 `browser_workflow_execution.js` 的概览页示例和旧画布按钮流程未通过。当前画布模板、分支、版本和预测产物分别由 `browser_workflow_lifecycle.js`、`browser_workflow_validation.js` 和预测运行用例验证。[目录截图](../.tmp/workflow-audit-20261201/catalog/passed.png)
- `test_control.py` 全组运行时，GitHub 插件路由用例遇到 Windows `WinError 10053`。该用例在基线与当前代码的独立运行中均通过。完整插件组有 2 项因缺少 Parquet 插件的 `pyarrow` 依赖失败，受影响的 7 项图表和报告渲染测试单独通过。
- CI 范围的 Ruff、JavaScript 语法检查、控制台构建一致性及资源预算和 Git 差异检查通过。仓库全目录 Ruff 还报告了历史数据面脚本的已有问题。

## 普通模式和专业模式知识库联调

- 普通模式用本机 Mock 选择指定的非默认库并生成报告。分析页和任务记录均打开了同一个文档版本。导出的 HTML 和任务记录的原报告内容一致。[历史来源](assets/knowledge-standard-history.png)
- 专业模式从画布导入并保存[知识库问答样例](../examples/workflows/knowledge-rag.json)。合成资料的向量覆盖为 2/2 段，维度为 768。正例产生混合检索命中，LLM 事件保存同一条引用，历史运行能打开原文。未命中用例的来源数组为空。模型回答环节使用本机 Mock。[历史流程与原文](assets/knowledge-workflow-example.png)
- gstack 单库及多库场景通过，覆盖本机与私有范围隔离、已有节点配置、单节点调试、模型上下文和刷新后回放。后端知识库及工作流回归 68 项通过，模式隔离单独运行 9 项通过。索引使用真实本机模型，权限变更用合成样本验证。

```powershell
$env:PYTHONPATH = 'tests'
python -m unittest -q test_knowledge_cutover test_workflow_nodes test_workflow_llm test_workflow_agent_node test_workflow_chat
python -m unittest -q test_mode_isolation
python scripts/run_workflow_browser.py --case knowledge-multi --case knowledge-single
python scripts/build_console.py --check --check-budget
```
