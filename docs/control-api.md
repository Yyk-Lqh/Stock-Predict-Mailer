# 控制台配置、MCP 与 A2A 接口 v1

这是现有 [预测/事实/分析契约](interfaces.md) 的扩展。所有接口仅在本机服务开放；JSON UTF-8，请求/业务响应最大 1 MiB；未知配置字段拒绝。时间沿用 UTC offset/Z 约定。错误为 `{"error":{"code":"…","message":"已脱敏说明","retryable":false}}`。HTTP 400 表示输入/配置/服务调用失败，403 越权，404 不存在；任务失败使用其 status/metadata，不把 failed 当成 HTTP 成功分析。

## 配置 API 与会话

`GET /api/session` 返回稳定的 `workspace_id`。请求携带有效记忆密钥时也返回 `owner`，用于浏览器按工作区与身份保存本地状态。浏览器恢复接口 `POST /api/memory/browser-access` 返回 `key`、`owner` 和表示身份是否由已有密钥恢复的 `restored`。浏览器对会话、任务及记忆请求发送 `X-Analysis-Mode: standard` 或 `professional`。任务响应在 `metadata.mode` 返回归属，会话和记忆条目使用 `mode`。带模式的读取会校验归属，列表按模式过滤。省略请求头可汇总可访问的历史。新会话和维护操作默认使用普通模式，旧的任务提交仍可通过有无 `workflow` 推断模式。未能归类的记录可通过 `legacy` 读取和导出。

普通模式的 `POST /api/tasks` 可以在已创建的会话中携带 `submission_id`，需用会话所有者的 `X-Memory-Key`。标识可包含 1 至 128 个 ASCII 字母、数字、横线或下划线。在同一工作区、身份和会话中，用相同参数及标识重试会返回原任务当前的收据，只记录一次会话消息。复用标识但更改输入会收到 HTTP 409 `TASK_CONFLICT`。任务记录保留期间可在重启后重放收据。主动重新执行须使用新标识，省略标识的既有提交仍按原方式处理。

任务记录使用 `GET /api/tasks/records` 查询可访问的主任务。支持 `mode`（`all`、`standard`、`professional`、`legacy`）、`state`（`all`、`active` 或任务状态）、`q`（最多 128 字）、`day`（`YYYY-MM-DD`）、`limit`（1–100）与 `before`。关键词按字面匹配标的、任务或流程名称、任务 ID 和错误码。传入 `day` 时按任务状态更新的 UTC 日期筛选，仅返回当前身份明确拥有的任务，与个人资料活动图的统计口径一致。结果按状态更新时间倒序分页，保持筛选条件并为下一页传入 `next_before`。`counts` 统计当前模式、关键词和日期下各状态的完整匹配数。原 `/api/tasks` 继续按提交顺序提供游标。

`GET /api/session` 的 `task_records_activity: true` 表示当前进程支持任务贡献图。贡献图请求 `activity=1`，返回 `activity.start`、`activity.end` 和有任务的 `activity.days`（`date`、`count`）。统计最近 365 个 UTC 日，沿用任务记录的身份、模式、状态和搜索条件，覆盖全部分页。点选日期用 `updated_day=YYYY-MM-DD` 筛选同一记录范围，图表仍展示整个期间。`updated_day` 和 `activity` 均不可与个人资料使用的 `day` 同传。旧后端缺少该能力标记时，控制台使用原任务列表参数。

普通分析可在 `POST /api/tasks` 提交 `expert_id`。`GET /api/session` 的 `analysis_experts` 返回内置目录，提示词由服务端登记。当前身份用 `GET /api/memory/experts` 读取 `catalog` 和 `installed`，并用 `PUT /api/memory/experts/{id}` 安装、`DELETE` 卸载。安装和卸载幂等，使用现有身份和 CSRF 校验。省略字段或提交 `general` 沿用通用分析，未知 ID 或专业任务携带该字段返回 `INVALID_INPUT`，未安装的专科返回 `EXPERT_NOT_INSTALLED`。配置了外部 A2A 主 Agent 时，专科请求返回 `EXPERT_MODEL_REQUIRED`，该服务可继续处理通用分析。

专家发现可选填 `expert_review.findings[].section`。当本轮至少有一条发现归入专题时，服务端将该提示词版本的有序 `expert_review.sections`（`id`、`title`）随报告保存。阅读和导出按保存的顺序显示有发现的专题，未归类的发现显示为补充研判。缺少专题字段的报告继续使用原有发现列表，证据引用仍按本轮授权范围校验。

目录条目还返回分类、别名、能力标签、必需及可选输入、交付结果、示例和工具前提，用于设置和普通模式显示。新分析始终由服务端按当前注册表解析提示词。

设置为 `tool_calls` 的工作区模型可按需使用本轮已授权的标的 MCP 上下文工具。可使用行情的专科须显式传 `expert_market: true`，且当轮标的是工具支持的沪深代码。工具执行时复核主 Agent 与 MCP 的只读授权，只传当轮标的；私有资料依旧使用本轮独立的知识查询与外发开关。专科最多执行两轮补查，在现有模型、工具次数、时间和费用限额内工作。只有真正返回的证据可被专家研判引用。无能力、无结果或调用失败时，报告使用已有证据并记录限制。

普通任务的 `metadata.request.expert` 保存提交时的 `id`、`name` 和 `version`，报告用同一快照。`analysis.expert_review` 区分来源陈述、推断、情景和风险。`analysis.expert_tools` 保存本轮补查的状态、来源、截止时间和有界结果，`execution` 保存实际模型。相同 `submission_id` 与原输入直接返回现有任务，更换专家属于新输入。卸载只影响新提交，运行中任务仍使用提交时的提示词，历史报告读取原快照，旧任务可以没有专家字段。

专业任务提交包含 `workflow`。带有效 `X-Memory-Key` 提交的新任务由该所有者访问，包括独立普通分析、独立画布和单节点调试。旧无主任务及省略密钥的兼容预测入口沿用既有规则。两种模式均可传入 `model_id` 和 `tools`，后者只接受主 Agent 已授权的 MCP 工具。工具配置、模型配置和知识库仍使用原有权限。使用知识检索的任务在 `metadata.request.knowledge_scope` 写入实际检索范围。任务已保存但执行器无法启动时，任务收据为 `failed` 并带有可重试的 `TASK_START_FAILED`。重放原提交标识可读取原收据，重新执行使用新标识。`DELETE /api/tasks/{id}` 删除指定模式的终态任务及其进度，保留会话消息。取消、删除、人工继续及邮件回执更正均校验模式及原有权限。`GET /api/forecasts` 也接受模式请求头，在扫描和分页前过滤关联任务。

普通分析的可选字段 `knowledge_library` 接受当前访问范围内的库 ID，省略时使用 `default`。请求的 `X-Knowledge-Scope` 和私有身份凭据决定可访问范围。任务回执保存 `metadata.request.knowledge_library` 与 `knowledge_scope`。历史任务缺少库 ID 时仍可按默认库查引用。

普通分析的 `knowledge.status` 取值为 `matched`、`no_hits` 或 `unavailable`。最后一种表示已提交的运行无法继续访问所选库，分析报告记录降级原因。提交时发现所选库无权访问会直接返回错误。专业变量流程的知识检索配置可选 `preset: "general" | "stock"`，省略时沿用 `stock`。检索事件记录实际场景、状态、库 ID 和版本引用，模型上下文事件记录实际保留的引用及排除数量。

`POST /api/knowledge/documents` 接受 `metadata.companies`，`POST /api/knowledge/import/submit` 接受 `companies`。每份资料最多 40 个公司标签，每个最多 100 个字符。`POST /api/knowledge/companies/preview` 是同库只读预检，接受 `companies`、`limit` 和 `offset`，候选名单留空时使用本库已有标签。返回 `items`、`total` 和分页信息。`items[].status` 区分单一候选、多公司或名称重叠、未匹配、只检查部分分段、无候选和无分段。`items[].matches` 给出公司名称、摘录和 `citation_id`。该入口沿用库 ID、身份与会话校验。

`POST /api/knowledge/documents/{id}/company-labels` 接受 `{"companies":["公司全称"]}`，将人工确认的标签提交为一个版本化处理任务。`{id}` 指预检时选中的已发布版本。待处理返回 `202`，已处理的同一确认可返回 `200` 和原任务回执。源版本变化或同一资料已有处理中版本时返回 `409`。预检列表通过 `label_version` 返回已提交版本的状态，文档详情的 `metadata.company_labels_from` 指向补标前版本。

### 专业模式的流程对话

`GET /api/workflows/definitions` 返回当前所有者的命名流程、系统模板、开始节点的参数定义和可运行状态。`POST /api/workflows/definitions` 保存流程，`PUT /api/workflows/definitions/{id}` 使用 `base_revision` 更新，并保留以前的版本。提交 `draft: true` 可保存未通过执行校验的图，`draft_edits` 可保存尚未提交的节点表单。运行前会重新校验所提交的流程快照。

自定义流程卡片的「版本记录」使用 `GET /api/workflows/definitions/{id}/revisions`，按保存顺序倒序返回，使用 `next_before` 继续分页。追加 `/{revision}` 可读取该版本的定义。向 `/{revision}/restore` 提交当前的 `base_revision`，可将旧定义按现行校验规则保存为同一流程的新版本。新版本的 `restored_from` 指向来源版本，保留原版本和独立的运行记录。

`DELETE /api/workflows/definitions/{id}` 接收当前的 `base_revision`。流程所有者确认删除后，目录移除该自定义流程，自动触发停止，运行记录保留。内置流程受保护。

「与当前版本对比」读取打开版本记录时确认的当前版本和所选版本。对比方向是当前版本到所选版本，节点以 ID 匹配，连线按端口、字段和条件匹配。对比读取已保存的定义，恢复时仍以服务端校验为准。

`POST /api/workflows/validate` 接收 `workflow`，可附带本轮 `model_id` 和 `tools`，返回 `runnable` 和 `issues`。自定义图提供 `workflow.debug` 时，按实际调试范围校验目标节点及其上游。问题包含严重级别、原因，以及适用的节点、连线和端口定位信息。错误阻止创建任务，提醒可在运行前核对。

流程定义可带 `image: {mime, data}`。服务端只接受不超过 512 KiB 且文件头匹配的 PNG、JPEG 或 WebP，图像随流程版本持久化。省略图像会保留原图像，传入 `null` 会恢复默认图标。

`POST /api/workflows/definitions/{id}/runs` 接收 `revision`、`key`、`message` 与 `parameters`，可附带 `model_id`、`tools` 和 `reasoning_effort`。响应是既有任务对象，其中 `metadata.workflow` 保存执行图快照、流程归属与本轮选择。同一个提交标识在同一流程内重放会返回原任务。用户主动重试使用新的标识。执行状态、事件、取消和报告沿用 `/api/tasks/{id}` 及其子接口。

`GET /api/workflows/definitions/{id}/runs` 按最近运行分页，使用 `before` 继续读取。`GET /api/workflows/definitions/{id}/runs/{task_id}` 返回该次输入、版本与任务产物。运行记录可带 `entry: "canvas"` 或自动触发信息 `trigger`。流程对话用运行记录恢复活动手动会话，并允许继续待确认或取消运行。已绑定流程的历史按稳定 ID 归属，早期历史在图版本能唯一匹配时接入。每个流程使用独立的专业会话，普通和画布会话继续使用原有入口。

`GET /api/tasks/{id}/report` 也为已保存最终回复的内置股票流程提供 HTML 报告。已完成运行读最终产物，失败或取消的运行读已保存的回复和来源事件，报告标明终态。运行中、单节点调试及尚无最终回复的运行返回 `NOT_READY`。报告、行情来源、图表沿用同次运行的快照和任务权限。`GET /api/tasks/{id}/mail` 支持读取变量流程的投递回执，包括原先只存入投递节点输出的历史回执。

#### 变量工作流

手动输入节点可通过 `config.session_variables` 声明 `[{name,type,default}]`。这些字段出现在输入节点的输出中，流程对话的 `parameters` 仍只接收普通输入字段。赋值节点配置 `scope: "conversation"`、`name`、`value_type` 和可选的 `operation`。`overwrite` 使用上游 `source`，`reset` 使用本版本默认值。

已保存的手动流程通过定义运行接口启动对话时使用当前所有者的流程会话。`conversation: false` 的画布运行及单节点调试从默认值开始。成功任务和会话更新原子提交。并发更新后，使用旧快照的写入任务终态为 `failed`，错误码为 `WORKFLOW_SESSION_CONFLICT`，可用新的提交标识重试。`workflow_session` 事件记录会话版本、变量名称和读写状态。历史查询不会重新执行该任务。

专业模式的「流程目录 → 新建流程」可创建以自定义字段开头的变量流程，「分析模板」可打开预测分析画布。仍使用第 2 版流程图。开始节点的 `config.fields` 声明字段 `name`、`label`、`type`、`required` 和可选 `default`。类型包括 `text`、`number`、`boolean`、`object` 和 `list`。已保存定义回显 `fields`。需求正文自动映射为开始节点的 `message` 字段，补充字段放在运行请求的 `parameters` 中。没有 `config.fields` 的旧流程继续使用原有预测参数和报告执行契约。

画布可直接运行变量流程。未保存的图通过 `POST /api/tasks` 提交，附带 `message`、`parameters` 和 `workflow` 图快照。已保存且没有草稿修改的流程使用定义运行接口，结果归入该流程历史。

- 变量引用使用 `节点ID.字段名`。模板与 LLM 提示词使用 `{{节点ID.字段名}}`。服务端检查引用属于上游及类型匹配，实际运行只传递命中路径上的值。
- 新版分类器使用 `config.strategy: "model"`，模型必须返回已声明的分类 ID 或显式启用的默认出口 ID。旧关键词节点按配置顺序匹配。新版条件分支按 IF、ELIF 顺序评估 AND／OR 条件组，只执行首个命中的分支。每个出口有稳定 ID，连线使用 `output` 保存其 ID，默认出口的 ID 为 `default`。普通数据端口可使用字段名，`input` 将数据映射到目标字段，`value` 表示默认依赖。
- 输出节点可用 `config.fields` 声明结构化返回字段。单值字段可以汇合互斥路径，列表字段按连线顺序收集本轮活跃路径的值。多条可能同时写入同一单值字段的连线会产生校验错误。
- 聚合器能省略缺失值、保留 `null` 或报错。赋值节点声明本次运行中本节点的输出变量。参数提取器校验 JSON 对象中的声明字段。列表操作支持等值筛选、升序、切片和取值。
- 知识检索和文档提取沿用本机或私有知识库的运行授权。检索事件 `knowledge_search` 保存各库实际采用的检索方式、降级提示和引用版本。多库检索一旦有库返回检索错误即停止，事件通过 `failure.library_id` 和 `failure.code` 标明失败来源。文档输入为已处理文件的 ID。LLM 沿用配置的模型、调用和费用预算。原有分析型 Agent 支持本地模型的任务指令与显式选择已获授权的只读 MCP 工具。
- 变量输出写入任务产物的 `workflow_outputs`。每条输出包含节点 ID、名称、格式和值。变量流程执行记录由所属工作区保护，输入独立保存在该次运行内。分析报告仍使用原报告节点与接口。

访问 GET `/` 建立 HttpOnly/SameSite=Strict Cookie。GET `/api/session` 返回 csrf_token；所有 POST/PUT/DELETE 都需要同源 Cookie 及 `X-CSRF-Token`。不开放 CORS；校验 Host/Origin，拒绝 DNS rebinding。控制台假设本机账户可信，不是多租户登录系统，不应反向代理到公网。

- GET `/api/{models|mcp|agents}`：列出配置；POST 同路径创建，返回 201。
- GET `/api/{collection}/{id}`：查看；PUT 完整替换配置，未提交的凭据保留；DELETE 删除，无引用才允许。
- POST `/api/models/{id}/test` 使用示例预测测试连接与结构化输出，沿用调用及费用预算。可提交模型的 `config_revision`，成功响应标记测试对应的配置版本。配置更新会生成新的版本标识。
- POST `/api/mcp/{id}/test`：MCP initialize + tools/list + resources/list，返回工具输入/输出 Schema、资源及协商版本。此操作不赋予工具调用权限。
- POST `/api/mcp/{id}/call`：`{"tool":"get_context","arguments":{"subject":"DEMO.SZ"}}`，仅允许被用户标记 read 的白名单工具。
- POST `/api/mcp/{id}/read`：`{"uri":"stock://demo/contract"}`，精确 URI 白名单。
- GET/PUT `/api/settings`：默认模型、角色覆盖、温度、运行限额、邮件授权。
- POST `/api/settings/reset-temperature`：全局恢复 0.2，清空全部角色温度覆盖；模型 profile.parameters 中显式温度保留，可在模型编辑中清除。

配置 id 为服务端生成的 UUID hex。响应增加 id、has_secret、secret_mask、env_keys，绝不返回 api_key/auth_token/env 内容。PUT 时凭据为空字符串/null/未提交均保留；`clear_secrets:["api_key"]` 或 `["auth_token","env"]` 明确清除。API Key 仅在写入请求出现，经服务端 Fernet 加密保存，主密钥不存入数据库。原有数据和环境凭据不迁移。

## 模型配置结构

必填 name；其他字段默认值见 [示例](../examples/control-model.json)。provider 为 mock、openai_compatible 或 ollama；base_url 为 HTTPS 基础地址（例如 `https://api.openai.com/v1`，本机 HTTP 例外）；model 非空；timeout_seconds 1..120，retries 0..3，enabled 布尔。api_key 为写入专用字段。

supported_parameters 声明允许参数，当前支持 temperature、top_p、max_tokens、max_completion_tokens、response_format、seed、presence_penalty、frequency_penalty；parameters 为实际参数映射，须属于支持清单。输出上限 max_tokens 或 max_completion_tokens 必须且只能设置一个（1..32768）。response_format 仅支持 json_object；不支持时通过提示词要求 JSON 并严格解析。不支持任意透传工具调用或未知参数。

temperature_min/max 在 0..2 且 min≤max；不支持温度时从 supported_parameters 排除 temperature，适配器不发送它。实际温度优先级：角色覆盖 > 模型 parameters.temperature > global_temperature。全局默认 0.2，角色 null 表示继承；越界或对不支持模型设置角色覆盖会报 PARAMETER_UNSUPPORTED。模型能力来自用户按厂商资料声明和连接测试，不声称能自动发现所有厂商能力。温度只控制生成随机性，与股票置信度或准确率无关。

input_usd_per_million/output_usd_per_million 仅真实服务必需（每百万 token 的美元单价，非自动报价）；两者缺失时禁止真实推理。每次请求和重试预留 `(UTF8请求字节数+1024)*输入价 + 输出token上限*输出价` / 1e6，不回收预留预算，宁可提前降级。模型输入上限 16 KiB。此为应用侧保守额度，不是厂商账单/实际 token 保证，应同时配置服务商账户限额。

请求 POST `<base_url>/chat/completions`，Bearer API Key；system 指令固定，预测/事实/工具文本/同伴产物只出现在 user 数据中。模型必须输出 `{"conclusion_codes":["MODEL_UP"],"evidence_ids":["prediction:pred-001"],"uncertainty_codes":["MODEL_UNVERIFIED"],"delegate_roles":["prediction","risk","advice"]}`。允许的结论为 MODEL_UP/DOWN/FLAT、INSUFFICIENT、DATA_LIMITED、MARKET_RISK、VERIFY、WAIT、DIVERSIFY；不确定性为 NO_CONFIDENCE/NO_CONTEXT/MODEL_UNVERIFIED。未知内容和证据拒绝，自由文本不进入最终结论；方向冲突记录并排除。无效凭据不重试，429/5xx/网络超时仅在次数/时间/预算范围内重试。

请求的 `data.allowed_evidence_ids` 由适配器根据本轮预测、事实和主角色实际提供的知识片段生成。调用方传入的同名列表会被覆盖，历史记忆不加入当前证据；子角色不增加主角色知识引用。模型返回的 `evidence_ids` 必须为该清单的非空子集，即使结论是 `INSUFFICIENT` 也应标识正在评估的预测。引用预测只标识输入，不代表其准确性已验证。清单在记忆预算估算前生成，仍受同一16KiB输入上限约束。

### 统一模型目录

`GET /api/model-directory` 返回共享分析档案摘要 `analysis` 和当前身份可见的训练版本 `predictions`。分析摘要包括档案 ID、来源、用途、启用状态、聊天与普通分析的可用性、有效能力和与配置版本绑定的测试回执。调用方继续通过原 `/api/models` 管理分析档案。Ollama 档案使用本机服务根地址和可选的本机报价，分析调用不发送 Bearer 密钥。

- `POST /api/model-directory/ollama/discover` 接收 `base_url`。 `POST /api/model-directory/ollama/import` 另外接收 `models` 数组，每项包含 `model` 及可选的 `name` 和 `workflow_capabilities`。同地址同模型重复导入沿用原档案。
- `PUT /api/model-directory/predictions/{version}` 接收布尔 `enabled`，归当前控制台身份。 `GET /api/model-directory/predictions/snapshots` 列出该身份已登记的输入快照。
- `POST /api/model-directory/predictions/run` 接收 `version`、`snapshot`、`subject`、日期 `cutoff` 和交易日 `horizon`。返回 v1 `prediction` 和 `source` 回执。任务提交时校验来源回执归属和内容。
- 连接回执及训练版本启用状态使用现有工作区状态表。旧档案无需迁移。缺少测试回执解释为尚未验证，旧任务缺少新来源字段时照常回看。

## MCP 配置结构及授权

name 必填；transport=streamable_http（默认）或 stdio；前者 url 必填且是 HTTPS/本机 HTTP，可写 auth_token；后者 command 必填，args 字符串数组，env 字符串映射（写入专用、加密），不执行 shell，stdio 子进程在会话退出/超时后由 SDK 回收。命令行参数不是凭据字段，不应放密钥。timeout_seconds 默认 15，范围 1..120。

`POST /api/mcp/presets/local-finance` 接受 `{"source":"demo"}` 或 `{"source":"file","path":"本机 JSON 文件绝对路径"}`，创建一个未授予工具权限的本地金融 stdio 配置。保存前会校验文件结构。响应包含 `profile` 和 `created`。同一来源已存在时返回原配置，各项授权和启用状态随该配置保留。工具发现仍使用 `POST /api/mcp/{id}/test`。

enabled 默认 true；allowed_tools 和 allowed_resources 默认空数组。effects 是工具名到 read/email/deny 的映射，未声明等价 deny。工具白名单和效果类型必须同时匹配；角色工具权限必须是服务授权的子集。主 Agent tools 使用 `<server_id>:<tool_name>`。普通分析的上下文工具接收 `{"subject":预测对象}` 并返回 v1 上下文契约。其他结构需要薄适配器。子 Agent 当前只获得预测与校验事实，无工具、无密钥，也不能再委派。

兼容请求与专业流程省略 `tools` 时，继承启用服务中仍具只读授权的主 Agent 工具。显式传入 `tools: []` 表示此次不调用继承工具。兼容请求显式引用已停用、未授权或用途变更的工具会返回 `PERMISSION_DENIED`。工作流工具目录由 `GET /api/workflows/tools/mcp` 提供。

普通控制台提交 `tool_selection: "installed"` 和显式 `tools` 数组。此路径需要有效的 `X-Memory-Key`，每轮最多 12 项，服务端去重。MCP 使用 `<server_id>:<tool_name>`。内置沪深日线使用 `stock:daily_bars`，并要求适用的已安装专家、本轮沪深标的及 `expert_market: true`。任务接收时校验安装、服务启用、只读白名单、当前契约复核、主 Agent 读取权限及本轮标的。调用前重新校验，并与实际服务发现的工具契约对照。旧请求保留原来的沪深日线授权入口。

- `GET /api/memory/tools` 返回普通分析工具目录及当前身份的 `installed`、`available`、`state` 和 `reason`。内置行情还需确认专家、模型和标的。
- `POST /api/memory/tools/preview` 接收 `subject` 和可选的 `generated_at`，返回 `checks`，每项含 `binding`、`reason` 及失败时的 `code`。仅检查当前身份已安装且获准读取的 MCP 工具，兼容项的 `reason` 为 `null`。预检读取本地发现契约并复用任务提交的参数校验，不连接 MCP 服务或修改授权。该接口适用于普通模式。
- `PUT /api/memory/tools/{binding}` 安装指定绑定，`DELETE` 卸载。操作幂等，都返回更新后的目录。安装状态按工作区与身份持久化。
- 行情计算工具 `stock:price_performance`、`stock:price_averages` 和 `stock:price_volatility` 读取最多 20 个已校验的观测点。`stock:price_volatility` 返回相邻观测区间样本数、下跌占比，以及至少三个价格时的对数收益样本标准差。普通分析获得本地计算事实，适用专家可按需提取结果作为工具证据。
- 预测复盘工具 `stock:forecast_history`、`stock:forecast_evaluations` 和 `stock:forecast_errors` 读取当前身份、同标的、同合成标记、普通模式下已完成的关联归档，最多使用 10 个去重预测。数据和评价均以本轮预测生成时间为截止点。`stock:forecast_errors` 限同一模型版本和周期，有本轮评价定义时使用其指标和单位，否则采用最近可比评价的指标和单位。结果包括样本数、平均绝对误差和实际值减预测值的平均偏差。
- 通用分析选择已安装的 `stock:market_context` 时，须同轮提交 `market_subject`，并与本轮预测的沪深代码匹配。工具先检查本轮是否已有至少两个可用的观测价格。已有时记录 `not_called`，其余价格工具继续使用原序列。需要补齐时，使用工作区 `market.json` 支持未复权日线的行情源，从最近 60 个自然日取最多 20 个截至预测生成时点的未复权收盘价，再执行选中的本地价格计算工具。安装状态及行情启用状态在发起查询前重新校验。
- `POST /api/mcp/{id}/test` 记录发现结果并返回 `discovery_token`。`POST /api/mcp/{id}/tool-review` 接受 `{"discovery_token":"…","tools":["get_context"]}`。复核仅适用于本次发现且已在服务中配置为只读的工具。端点、凭据或工具契约改变时须重新发现并复核。服务授权及主 Agent 设置仍由原接口管理。
- 使用 `tool_selection: "installed"` 时，若已复核的 MCP 入参 Schema 将 `as_of` 声明为必填的 `string`（`format: "date-time"`），主 Agent 执行适配器会传入本轮 `prediction.generated_at`。专家模型的工具声明仍只提供受限的 `subject`。服务端拒绝任何 `available_at` 晚于截止时间的事实，回执代码为 `TOOL_FUTURE_DATA`。通用上下文的 24 小时事实时效规则仍适用。仅接收 `subject` 的工具、旧请求和专业节点沿用各自的参数契约。可运行示例见 [本地金融资料 MCP](console-workbench.md#安装本地金融资料-mcp)。
- 新式普通任务的 `metadata.request.tools` 保存提交时的绑定、工具名和来源。报告的 `analysis.tool_receipts` 区分 `returned`、`empty`、`failed` 和 `not_called`。证据回执记录来源、数据截止时间及合成标记。专家的 `expert_tools` 保留可引用的证据 ID。卸载后仍可按任务原有权限读取历史。
- 专家每轮最多产生两条工具补查回执。模型可在同一次响应提出两项查询，服务端逐项检查授权和额度，再执行已选工具。专家沪深日线以 `prediction.generated_at` 为截止，使用未复权收盘价。新式选择中，未调用的工具可带 `EXPERT_TOOL_NOT_NEEDED`、`EXPERT_TOOL_UNAVAILABLE`、`EXPERT_TOOL_LIMIT` 或实际权限错误码。只有取得证据的 `expert-tool:*` 可作为研判引用。
- 专家同时请求 `stock:daily_bars` 与已选价格指标时，先执行日线查询。指标优先使用当前已校验的观测价格，所需样本不足时可消费本轮较早成功返回的日线。使用该来源的指标回执带 `input_evidence_id`，指向同一报告中的日线回执。
- `GET /api/tasks/{id}` 的 `metadata.tool_activity` 按提交顺序返回每个工具的绑定、来源、状态及本地客户端发起次数 `attempts`。调用前权限或契约校验失败显示 `before_dispatch_failed`，发起次数为 0。已发起的调用在任务取消或异常结束时仍无回执，分别显示 `canceled` 或 `interrupted`。任务尚未结束且未发起的工具显示 `pending`。旧任务沿用保存的回执，无法确定次数时返回 `attempts: null`。此视图沿用任务读取权限。

官方 SDK 负责 MCP initialize、版本协商、stdio/Streamable HTTP 会话、SSE 和回收。发现分页最多 10 页；输入/输出按 JSON Schema 校验，不接受会触发外部网络读取的 Schema 引用。支持 structuredContent 或单个 JSON text 对象；非 JSON 文本不能用作事实。资源内容按受限 JSON 包装返回 UI，作为不可信数据展示，不进入 system 指令。工具 schema/描述不授予权限，服务声明 readOnlyHint 也不替代用户授权。服务配置本身可启停/编辑/删除，停用后调用拒绝。

MCP 邮件工具须接受 `recipient,subject,text,html,idempotency_key`，返回 `{status:"submitted"|"sent"|"simulated"}`；其他状态按 uncertain 处理。工具不匹配此契约时需服务端薄适配，不假装通用服务都能发送。邮件调用同时要求工具白名单、effects=email、settings.mail 指定此服务/工具、recipient_allowlist 精确匹配和 synthetic 授权；每个任务最多一封。持久化发送标记避免重复；MCP 异常结果不确定时不自动重发。file/smtp 沿用原邮件 outbox 重试；普通 API 通过原适配器接入，不能在 MCP 配置里假称已经支持协议。

## 协作配置与任务 API

settings.default_model_id 可空（运行时将明确降级），agents 包含 main/prediction/risk/advice，每项为 model_id、endpoint_id、temperature（均可 null）和 tools 数组。main 固定本机编排，子 Agent 可指定外部 endpoint。外部 agents 配置必填 name/url，可选 enabled、timeout_seconds（默认20）、cost_ceiling_usd（默认0.01）、auth_token（加密）。远端调用按配置费用上限预留，向远端传同一额度，远端必须同意执行相应预算；不把第三方自报费用当可强制控制的账单。

limits 默认 `{max_subagents:3,max_depth:1,max_calls:8,timeout_seconds:90,child_timeout_seconds:20,budget_usd:0.1}`。支持最多3个叶子子 Agent、总深度上限0..3（当前叶子禁止递归，因此有效深度最多1），全局最多4个同时运行的主任务。所有模型尝试、MCP 工具及外部 A2A 委派均计入调用预算；发现/读取为用户直接操作，以各自超时控制；其连接测试单独计预算。子任务顺序执行以便共享预算与审计，失败降级；主模型仅对复杂任务请求委派，简单任务忽略委派建议。auto 在事实多于1条或 metrics 非空时视为复杂，complex 允许主 Agent 自行决定，simple 强制不委派。

- POST `/api/tasks`：必填 prediction（v1）；可选 context=null、complexity=auto/simple/complex、notify=false、recipient=null、depth=0。返回202 A2A Task；状态持久化。
- GET `/api/tasks`：分页列出任务，默认升序（旧到新），`?after=<rowid>&limit=≤100`，响应为 `{items,next_after}`。传 `order=desc` 时改为从新到旧，游标改用 `before`，响应为 `{items,next_before}`；两个参数可跨页续取，不要同时理解成同一种语义。查询串只接受 after / before / limit / order，其他键或重复键返回 `INVALID_INPUT`。请求不带 `X-Memory-Key` 时只返回未绑定会话的任务。
- GET `/api/tasks/{id}`：任务与产物。POST `/api/tasks/{id}/cancel`：取消，终态不可再次取消。进程重启将中断任务标 failed/INTERRUPTED，不自动重新产生外部效果。

Task 为 `{kind:"task",id,contextId,status:{state,timestamp},artifacts:[]}`。state 为 submitted/working/completed/failed/canceled；失败有 metadata.error。metadata.request 是提交时的只读回显（subject/direction/horizon/confidence/synthetic/notify/recipient/goal/conversation_id），只用于列表展示，不参与执行，也不会据此重新校验输入。completed 产物 DataPart 含 analysis（原契约，mode=orchestrated_bounded）、children（每项角色/状态/依据/不确定性）、conflicts（排除的冲突）、usage（调用数和费用预留）、mail、report_path。analysis.status=degraded 是明确的降级结果，不伪装成正常 LLM 输出。

## A2A 0.3 互操作子集

发现 GET `/.well-known/agent-card.json`（main）或 `/a2a/{role}/agent-card.json`；JSON-RPC POST `/a2a/{main|prediction|risk|advice}`。Agent Card 声明 protocolVersion=0.3.0、preferredTransport=JSONRPC、streaming=false、pushNotifications=false。不声称兼容 A2A 1.0 或完整协议实现。

支持 `message/send`、`tasks/get`、`tasks/cancel`、`knowledge/search`；TaskIdParams `{id}`。message/send.params.message 为 `{kind:"message",role:"user",messageId,contextId?,parts:[{kind:"data",data:…}]}`。main data 为 TaskRequest；子角色 data 为 `{role,prediction,facts,depth:1,tools:[],cost_ceiling_usd?}`，返回 completed Task，其 artifact DataPart 是模型输出结构，经主 Agent再次校验。主任务非阻塞返回 submitted/working，调用 tasks/get 查询。子任务是同步非流式执行，有明确超时和结构化失败，不开放任意主机上的 Agent 创建。

`knowledge/search` 是只读证据检索（`effect=read`），params 为 `{query, as_of?, start_date?, stock_code?, entity?, limit?}`，与 `/api/knowledge/search` 同名同义；额外要求请求头 `X-Memory-Key`（知识库按 owner 隔离，Bearer 令牌只证明能调用服务，不携带资料身份），并按角色白名单收窄可读的一级域（`logical` 第一段，如 `研报/中金/跟踪` → `研报`）。白名单由 `knowledge-acl --role <role> --domains 研报,产业` 设置，默认为空即拒绝，未知角色、越权域参数、缺密钥分别返回 PERMISSION_DENIED / INVALID_PARAMS / FORBIDDEN（JSON-RPC 码 -32003、-32602、-32003），不返回空结果——空结果会让对端误以为「库里没有」。返回体中 `role`、`effect`、`domains` 回显生效范围。`aliases` 回显查询侧的同义扩展（`[{"alias":"营收","canonical":["营业收入"]}]`），扩展只作用于查询、不改变索引，因此调用方可以据此解释「用口语问、按全称命中」。`anchors` 回显本次锚定的主体（`[{"kind":"entity","value":"…","source":"query"|"param","slots":[…]}]`）：锚定按元数据把片段挂回主体并优先排序，`source=query` 表示从查询里的股票代码或公司全称认出，`source=param` 表示由 `entity`/`stock_code` 传入；查询含「该公司」一类指代而无锚点时 `warnings` 会明确写出「只按关键词排序」，解析不出主体同样给警告而不是空结果。领域白名单为空时的拒绝优先于密钥校验，因此未授权角色无法用错密钥试探域是否存在。

JSON-RPC 错误 -32600 请求不合法、-32601 未支持方法、-32602 参数错误、-32001 找不到任务、-32002 不可取消、-32003 拒绝访问；不包含内部异常正文。浏览器使用会话/CSRF；外部 A2A 客户端使用服务端环境 STOCK_PREDICT_MAILER_A2A_TOKEN 对应的 Bearer token（未设置则不开放 Bearer 通道）。A2A 凭据是单独配置，不复用模型 Key。当前监听本机，外部远程部署需要另行实现 HTTPS、身份与网络隔离。

`knowledge/search` 也接受可选的 `library_id`，省略时兼容默认库。请求身份必须拥有所选库，角色一级域规则在排序和 Top K 之前生效。知识库维护、旧 ID 映射与证明材料见[知识库迁移、切换与回滚](knowledge-cutover-runbook.md)。

## 官方依据与兼容边界

- [OpenAI Chat Completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create)：兼容请求结构与生成参数。温度支持须按具体模型声明。
- [MCP 官方 Python SDK](https://github.com/modelcontextprotocol/python-sdk)：本项目锁定 1.30.0，通过本地已安装 SDK 源码和真实会话测试核对 ClientSession、stdio、Streamable HTTP；主分支已出现不同版本接口，不混用。
- [A2A v0.3 规范](https://a2a-protocol.org/v0.3.0/specification/)：JSON-RPC、Agent Card、Message/DataPart、Task/Artifact 与生命周期。按此明确版本实现有限子集。


## 2026-11-08 修复后的接口补充

本节优先于旧版“未实现”说明；前端文件未修改。仍为可信本机同源 session/CSRF 模型。会话任务的以下所有资源均要求原 owner 的 X-Memory-Key；无会话任务属于本机控制台操作者。

- GET `/api/tasks?after=0&limit=50`：`{items:[Task],next_after:整数或null}`。after 是任务存储游标，递增读取，limit 1..100；过滤其他 owner 的任务。不是按更新时间排序的状态订阅，列表中的状态需重新读取。
- GET `/api/tasks/{id}/report` 提供 UTF-8 HTML。GET `/api/tasks/{id}/analysis` 提供预测报告的结构化 JSON。服务端从保存的任务产物渲染，内置股票报告也可使用已保存的最终回复及来源事件。产物尚未生成时返回 400/`NOT_READY`，未知任务返回 404，其他 owner 返回 403。
- GET `/api/tasks/{id}/mail`：读取该任务绑定的投递记录，返回当前公共状态（id/status/attempts/next_attempt/error）。多个收件人时，`deliveries` 包含各自的最新回执，状态不同时汇总为 `partial`。旧 MCP 回执仍能读取持久标记。未请求邮件为 `{status:"not_requested"}`，`submitted` 表示渠道已接收提交。
- POST `/api/tasks/{id}/mail/resolve`：`{delivered:布尔}`，仅 file/smtp uncertain 状态可人工留痕确认；不发邮件、不改写 EML。MCP 人工恢复和三队列统一管理仍按 mail-core-plan 独立迭代；没有浏览器批量 drain/send 接口。
- GET `/api/conversations/{id}?before=N&limit=20`：messages 按时间正序展示本页，next_before 非空时继续读取更早消息；before 为排他的 seq，limit 1..100，默认最后20条。
- GET `/api/{memory|conversations}?before=N&limit=100`：分页响应 `{items,next_before}`，limit 1..100，before 是排他的存储游标。没有查询参数时保留旧版数组响应。会话列表分页按创建存储顺序，不保证 updated 排序。
- DELETE `/api/conversations/{id}`：删除消息、摘要/检查点、待写记忆；运行中的会话返回 BUSY，先取消任务。已写长期记忆保留并可单独删除；任务归属绑定保留，删除会话不会公开私人报告。GET `/api/conversations/{id}/export` 返回完整消息 JSON（id/messages）；DELETE `/api/memory/access` 撤销当前访问密钥，运行中的私人任务会返回 BUSY。撤销不等于删除资料，不返回新密钥；应先完成导出和清理。pending 队列分页已补齐，见下节。
- `GET /api/memory/profile` 返回当前访问密钥对应的 `name`、`custom_name` 和 `avatar`。使用 `PUT` 可独立更新 `name` 或 `avatar`，也可一起保存。显示名称最多 40 个字符，空字符串恢复默认名称。头像接受最大 512 KiB 的 PNG、JPEG 和 WebP，传入 `{"avatar":null}` 移除。资料按所有者加密保存，普通模式与专业模式共享。修改需要同源会话和 CSRF。
- `GET /api/memory/profile/activity` 统计当前身份与 `X-Analysis-Mode` 的最近 28 个 UTC 日任务活动，未指定模式时读取普通模式。使用任务状态更新时间分桶，返回 `mode`、`completed`、`running` 和按日期排序的 `days`。工作流节点调试、子任务和没有个人归属的历史记录不计入统计。

任务字段补全：prediction/context（无会话首次必需 prediction）；complexity=auto/simple/complex；notify=false、recipient=null、depth=0；reasoning_effort=null（继承默认五档）；chart_data=null；goal=overview/risk/comparison；conversation_id=null；message 最多4000字符；constraints 最多12项；report_format=null/brief/standard；remember 最多10个 MemoryEntry；fresh_context=false；knowledge_query 最多4000字符；knowledge_to_model=false。未知字段拒绝，知识检索需会话与私有密钥。不是上游任意JSON的透传口。

`GET /api/session` 返回 `priority_model_calls: true` 时，普通分析可用 `priority_processing: true` 为本次主模型调用请求优先档。OpenAI 兼容模型须配置 `priority_pricing` 的每百万 token 输入及输出单价。控制台按优先档价格预留预算，随后发送 `service_tier=priority`。Mock 会在任务事件里记录模拟选择。

事件恢复：GET `/api/tasks/{id}/events?after=N` 每页最多100，客户端保存已处理的最后seq，循环排空，重连沿用游标。另读任务 status 判断 completed/failed/canceled；step completed 不代表任务成功。重启中断为 failed/INTERRUPTED；不要自动重发任务或邮件。不是 SSE/WebSocket。

知识证据：主模型只接收服务端从有权检索结果中选择、重新校验版本hash/元数据的完整片段；证据数组最多4000 UTF-8字节，并为主输入预留空间。放不下的片段整体跳过，KNOWLEDGE_BUDGET 明示；不截断财务句子、不移除来源定位。source_material 为不可信资料，模型仍只能选择预定义结论代码，只有包内 citation_id 加入主模型白名单。analysis.knowledge_evidence 包含 as_of/results/used_ids，HTML和邮件共用该快照。知识声明仍不等于独立验证事实，不能用于训练发布。超长用户约束、近期会话本身仍可能触发上下文限制，真实厂商token预算另待验。

提交图表数据的位置：`chart_data` 是**任务顶层字段**，不要塞进 `context`。`context` 只接受
`schema_version`/`context_id`/`subject`/`facts` 四个键，多一个 `chart_data` 就会被判 `INVALID_INPUT`。
`examples/context.json` 是 CLI（`run`）与 Agent 契约的样例，里面带 `chart_data`；把它原样 POST 给
`/api/tasks` 会失败——要么把 `chart_data` 提到顶层，要么删掉该键。图表时间也有约束：`observed` 必须
不晚于 `prediction.generated_at`，`forecast` 必须晚于它，否则报「图表时间与预测生成时间不一致」。

上游模型仍需交付 docs/interfaces.md 中严格 v1 prediction 和可选同标的 facts/chart_data；不交付任意权重让默认入口加载。真实模型、Embedding、第三方MCP/A2A与邮箱收件均未验证。上传继续是 JSON base64，不是 multipart；知识最大原件10MiB、上传请求15MiB，其他JSON请求1MiB。错误继续使用 `{error:{code,message,retryable}}`。


## 2026-11-08 续轮：pending记忆分页

GET `/api/memory/pending?limit=100` 返回 `{items:[待写条目],next_before:整数或null}`，使用原同源session和X-Memory-Key授权。条目保留 id/source_conversation/source_message 与记忆内容。limit默认100、范围1..100；before默认2^63−1、范围0..2^63−1，是排他的数据库行游标。按游标倒序读取，next_before非空时用于下一页；为空表示本次扫描已到末尾。读取不消费记录，不触发向量写入或模型调用。

无查询参数时兼容旧数组响应（最早100条）。使用带 limit 的分页形式获取全部待写记录。待写和会话列表分页接受单个 before、limit。未知、重复、空值、非整数和越界分页参数返回 400/INVALID_INPUT。游标适用于同一所有者、模式和查询条件。后台写入成功会移除待写记录。扫描中新加入的较大游标记录从下一次首页刷新获取。

## 记忆管理列表和来源

- `GET /api/memory?limit=20&q=铜价&kind=watchlist` 返回 `{items,next_before}`。可选 q 最多 80 字符。服务端先按所有者、声明的模式及可选 kind 过滤，再对正文、标签、标的和数据版本做 NFKC 和大小写归一化，空白分隔的词需全部命中。空 q 或空 kind 表示全部。游标按存储行倒序，同一时间戳仍有确定顺序。列表在并发写入时可刷新首页重新读取。无查询参数时继续返回旧版数组。
- `GET /api/memory/{id}/source` 返回 `{source_conversation,source_message,message}`。长期条目和源消息均须属于已验证所有者与同一模式。来源缺失、已删除或属于其他所有者时返回 404。请求显式声明了其他模式时返回 403。读取来源使用与管理列表相同的会话和身份凭据。
- `PUT /api/memory/{id}` 保留原始来源。更正命中另一条目的去重键时返回 409/`MEMORY_CONFLICT`，保留两条数据及原待写队列。历史兼容模式沿用现有只读规则。

HTTP联调覆盖205条记录、多页去重与完整性、删除后续读、新增后刷新、跨owner隔离、读取不消费和非法参数。超16KiB知识检索的预算回归与正式HTML/analysis JSON/本地模拟EML引用链路已补验。真实外部模型与邮箱收件仍不在本轮验证范围。
