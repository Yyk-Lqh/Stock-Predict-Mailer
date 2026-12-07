# 用户私有知识库设计与使用

## 选型与边界

知识库使用 SQLite 元数据、FTS5、Embedding 向量及带原文证据与时间的关系表。打开本机控制台即可使用本机资料库。旧资料保留在原私有空间，恢复原访问密钥后可在知识库选择「旧版私有资料」。本机资料库由当前控制台工作区共享，服务继续只监听回环地址。

通用检索先按权限、知识库、版本可用日期和用户筛选条件确定候选，再分别做关键词与向量排名，用倒数排名融合（RRF）合并。关键词擅长查术语、编号与原文，向量可补充同义表达。中文关键词索引使用现有单字和双字分词。用户选择「股票研究」时才应用股票别名、主体锚定和已知关系扩展。现有分析与工作流接口沿用各自的检索约定。

「通用资料 → 自动选择」先验证词法证据，再融合语义命中。明确以一个已标注公司起头的问题可按该公司和剩余主题聚焦。本机默认 `embeddinggemma:latest` 的已验证配置会滤掉低于召回条件的向量候选。显式「关键词」可用来扩大词法召回。[规则与评测](knowledge-retrieval-quality.md#第二批通用资料自动检索)

首期用 SQLite 关系表查询一至两跳，无独立图数据库成本，文件与 SQLite 均可私有化部署；向量用精确余弦扫描，适合本机中小规模资料。数据增加时先测延迟，再引入本地向量扩展或独立向量服务；只有复杂多跳遍历与规模确有需求才考虑图数据库。届时保留 owner、证据定位和时态条件，不以迁移替代授权。

## 数据及任务

控制台的「知识库」可以创建空库，或通过「添加资料」导入。每个库独立保存文档、Embedding 设置、索引和召回记录。选择或拖放文件后进入「分段与标签」，核对配置后点击「开始导入」才会提交。Notion 和网页资料从来源确认进入同一页面。

在「分段与标签」可选通用或父子分段，调整分隔符、长度、重叠和文本清洗，并为整批资料添加主题。父子分段用子块匹配，召回详情可展开父块上下文。清洗应用于检索文本，加密原件和已有的来源定位可继续核对。右侧按文件或外部来源预览，512 KiB 以内的受支持文档可试跑当前规则，展示总数和前 12 段。预览和入库使用同一分段逻辑，索引配置和默认 Top K 由目标知识库的「设置」管理。

「公司标签」按资料独立填写。每行一个公司，也可用顿号分隔。多公司资料可标注多个全称。改用另一组公司标签重新导入时会建立新版本，标签相同的重复导入沿用去重规则。旧资料从库内「文档 → 旧资料公司标签预检」核对。留空会使用本库已发布资料的现有公司标签，也可手动填写候选名单。预检报告显示待核对的资料、匹配状态及对应分段，供人工确认。

核对后在对应结果展开「确认公司标签」，填写最终名单，再点「确认标签并排队」。补标版本用源版本已发布的分段建立索引，成功后成为活动版本。可从详情打开补标前版本，已有原件和引用可按版本回看。源版本在处理期间被更新或下架时，任务会提示重新预检。已迁移且只保留分段的旧资料可用现有分段补标。

- Notion 使用内部集成令牌。先在 Notion 中向集成共享要导入的页面，再在向导中绑定、搜选页面和预览分段。导入范围包含当前页面正文和子块，子页面需要单独选择。[Notion 官方集成说明](https://developers.notion.com/reference/get-self)
- Web 支持 Jina Reader。配置并测试 API Key 后，可一次预览至多五个公开网页，再提交到当前库。Firecrawl 和 WaterCrawl 在工具列表中显示「暂未接入」。[Jina Reader](https://jina.ai/reader/)
- 外部来源的凭据加密保存，预览在 30 分钟内可提交。已接收资料继续在后台排队，文档保留原标题、链接、获取时间和版本。重复读取同一来源时，内容、分段设置和标签相同会返回已有版本。

RAG 入库依次接收、解析、切分、向量化和发布。通用分段为每段文本生成向量。父子分段向量化子块，命中后可展开父块上下文。所有分段获得与知识库索引维度一致的向量后，worker 才在同一事务提交向量、关键词索引、关系和发布状态。Embedding 失败时保留已完成的分段和失败原因，恢复模型后可重试。更新失败时旧活动版本继续可用。原文件按用户和版本 ID 加密保存。相同内容与元数据去重。独立图片附件供支持图片的回答模型使用，扫描件需要文本层才能进入本流程。

| 文件或来源 | 索引和引用定位 |
| --- | --- |
| 文本型 PDF、DOCX | PDF 按页及段落或表格行定位。DOCX 保留段落及表格行。 |
| PPTX | 读取演示文稿声明顺序中的幻灯片正文，定位到幻灯片和段落。 |
| UTF-8 HTML、TXT、Markdown | HTML 读取正文、标题和来源行号。TXT、Markdown 保留文件行号。 |
| CSV、TSV、XLSX、JSON | CSV、TSV 按含表头的行提取。XLSX 保留工作表与单元格，JSON 保留路径。 |
| Notion、公开网页 | 预览后以 Markdown 入库，保留来源链接、获取时间和版本。 |

扫描 PDF 需先生成可提取的文本层，纯扫描文档返回 `OCR_REQUIRED`。PPTX 里的图片、备注和嵌入媒体、HTML 远程资源以及旧版 Office 二进制格式需另行转换。HTML 导入忽略脚本、样式和模板。PDF 表格按版式判断列，复杂表格需核对原页。XLSX 保留公式原文，结构化导入不补造缺失值。已发布资料继续可用，更新解析规则生效于新处理的版本。

## Embedding 与索引

OpenAI 兼容 /embeddings 与 Ollama /api/embed 通过统一适配器调用；Ollama 使用 truncate=false，避免静默丢失输入。模型名、用户声明的版本、实际维度和配置指纹与索引代绑定；同名模型服务端若悄然更新权重无法自动识别，需主动更新版本并重建。API key 加密保存，不在响应中回显。

配置查询返回外部服务地址。远程 Embedding 需单独开启外发授权。索引构建期间继续使用获授权的活动索引，完整生成后在事务中切换。中途失败不激活部分索引。构建、更新与删除通过数据修订号检测并发，避免复活已删除文件。文档详情显示当前向量索引收录的片段数、已发布的片段总数和实际维度。

## 引用与时间

文档日期、可用时间和关系有效期分别记录。查询 as_of 排除未来资料；日期缺失显式警告。回答使用可定位的引用片段，资料永远是待分析数据，不执行其中指令。来源冲突需要保留各版本与日期，不把未知描述成事实。过期与证据不足给出警告；关系扩展只使用当前用户有权限的活动版本。

## 使用检索增强生成（RAG）

1. 未配置模型的库使用 `http://127.0.0.1:11434` 的 Ollama `embeddinggemma:latest`。首次本地部署先运行 `ollama pull embeddinggemma:latest` 并启动 Ollama。可在目标知识库的「设置 → 配置向量索引」测试连接或改用其他模型。接入外部 API 时填写服务地址、Embedding 模型名与 API Key，确认外发授权后点击「重建索引」。
2. 到「召回测试」使用默认的「通用资料」，按需要填写文件格式、主题标签、名称或术语、日期和返回片段数。默认「自动选择」用索引代相同模型对查询生成向量，再融合向量与关键词结果。查询时向量服务出错会提示降级并继续用关键词。需要股票代码、公司简称和关系扩展时选择「股票研究」。
3. 输入问题，展开「基于资料回答」，选择已启用的回答模型。点击「生成带引用的回答」并确认本轮资料发送。模型成功回答后可点击引用查看原文片段。空结果直接显示证据不足。生成失败时，召回片段仍可打开。

「运行测试」只查看召回片段，「汇总证据」使用确定性规则，「生成带引用的回答」才调用对话模型。输出只接受本次交给模型的引用编号。资料照常由 worker 解析和发布。Embedding 服务接收片段用于生成向量，对话模型接收本轮问题和证据用于回答，两者可独立配置。

## 查询侧的加工：别名与锚定

索引保存原文写法，查询侧做两件不改变索引的事，因此加一条说法或换一种锚定都不需要重建索引、也不会凭空造出证据。

- **别名**：`aliases.py` 是一张可评审的同义表（`营收`→`营业收入`、`三季报`→`第三季度报告`/`Q3`），组内第一个成员为规范写法，扩展单向、长别名优先。只收写法差异，不收上下位概念 —— `产能利用率` 与 `开工率` 是两个口径，映射会把「问 A 答 B」变成静默行为。响应 `aliases` 回显本次扩展。
- **锚定**：从查询里的股票代码、公司全称（可省「股份有限公司」等后缀）以及显式 `entity` 参数解析出主体，再用元数据把片段挂回主体。锚定是一层排序而非过滤（显式 `entity` 除外，它本来表示「只要这家」），所以顺带提到该主体的证据仍留在结果里。指代（「该公司」）解析不出主体时给警告，不猜。响应 `anchors` 回显来源与牵涉槽位。

## 官方接口依据

- [SQLite FTS5](https://www.sqlite.org/fts5.html)：全文检索及分词机制（2026-11-07 经 gstack browse 核实）。
- [Ollama embed](https://docs.ollama.com/api/embed)：批量 input、embeddings 返回数组及 truncate 参数（2026-11-07 经 gstack browse 核实）。
- [Microsoft 混合检索与 RRF](https://learn.microsoft.com/en-us/azure/search/hybrid-search-ranking)：分开排序关键词与向量结果，再融合名次。
- [PresentationML 文档结构](https://learn.microsoft.com/en-us/office/open-xml/presentation/structure-of-a-presentationml-document) 与 [pypdf 文本提取](https://pypdf.readthedocs.io/en/stable/user/extract-text.html)：幻灯片顺序关系及扫描件的 OCR 边界。

## 启动入库进程

```powershell
uv sync --all-extras
# console 与 worker 使用相同 workspace 和进程环境中的 STOCK_PREDICT_MAILER_MASTER_KEY。
# 主密钥沿用现有控制台设置；不要生成新密钥覆盖已有工作区的密钥。
uv run stock-research-workbench --config config/local.toml console
# 另开终端运行；持续轮询仅处理上传任务，与动态分析子 Agent 预算无关。
uv run stock-research-workbench --config config/local.toml knowledge-worker --poll 2
# 或一次处理当前队列，完成后退出：
uv run stock-research-workbench --config config/local.toml knowledge-worker --once
```

需要后台常驻时，使用与控制台相同的配置运行 `uv run stock-research-workbench --config config/local.toml runtime start knowledge_worker`。已提交的待处理文件会从队列继续处理。

升级已有工作区时，运行 `uv run stock-research-workbench --config config/local.toml knowledge-backfill` 查看历史分段的覆盖。加 `--apply` 使用该库配置的本机模型补建索引。控制台使用开发密钥时，命令加 `--development` 指定已有开发密钥库。命令保留文档、版本和引用标识，补建失败时原活动索引继续可用。配置外部 Embedding 的库在核对授权后通过该库的「重建索引」操作。

只需知识库依赖时可用 `uv sync --extra knowledge --extra dev`；研究功能还需对应 research/trees extra。上传不会自动启动 worker。worker 每轮写心跳（`idle` / `busy` / `stopped`），控制台按「90 秒内有心跳且未写 stopped」判定在线：正常退出与 Ctrl+C 会写 stopped，被强杀则最多滞后 90 秒。独立进程持有自己的 OS 锁，避免双 worker 恢复对方的运行任务；进程中断后再次启动将 processing 标为失败，需显式 retry。`--once` 有失败任务返回 2，否则返回 0；`--poll` 为 .1–60 秒。每次解析完成保存 parsed 检查点，清洗完成保存 chunked 检查点，重试从其后继续。向量/索引发布事务失败回滚，不暴露半成品。

整批资料用 `knowledge-import <目录>`，同样只入队，`--process` 才顺带跑完队列：`--write-manifest` 生成清单骨架，填好后 `--dry-run` 核对计划，再正式导入。清单存在时以其为准，未登记文件不入库；`available_date` 依次取清单、`--available`、`document_date`，三者皆无则逐文件失败，`--assume-available-today` 是唯一显式覆盖方式。重复导入按 `(logical, 内容哈希)` 跳过。

质量基线用 `knowledge-eval <用例.json>`。命令逐条运行 `search()`，加 `--answer` 时运行 `answer()`，并按标注判分。用例可选 `preset`（`general` 或 `stock`）及 `retrieval`（`auto` 或 `lexical`）。命令行 `--retrieval` 覆盖所有用例，便于对照。同一用例可用 `expect: {"no_hits": true}` 验证零命中，误召回率独立记录。缺少对照语料显示 `blocked`，违反 `as_of` 则整个报告判为 `unsafe`。评分规则直接核对召回结果，语义召回本身仍会调用已配置的 Embedding 模型。[复跑示例与基线](knowledge-retrieval-quality.md)

资料保存在 `<workspace>/private-knowledge/knowledge.sqlite3` 及用户子目录；与 control.sqlite3 的对话记忆不同。原文件和 API key 用现有主密钥加密，片段/FTS/元数据为本机明文索引，需依靠工作区磁盘权限保护。备份时须保留原文件、索引、control.sqlite3 的用户身份以及外部保存的原主密钥。逻辑删除会移除当前索引记录和加密文件，不宣称磁盘取证级安全擦除。

## HTTP 接口

先从同源本机控制台建立 session，读取 `GET /api/session` 的 csrf_token。无 `X-Memory-Key` 时默认使用本机资料库。带原访问密钥的客户端仍可访问原私有资料。可用 `X-Knowledge-Scope: local` 显式选择本机资料库，或同时使用 `X-Knowledge-Scope: private` 和 `X-Memory-Key` 选择私有资料。分析任务和专业工作流使用同样的资料库选择，引用私有资料时仍须使用所属会话。写操作须带 `X-CSRF-Token` 和同源 session cookie。以下路径均以 `/api/knowledge` 为前缀。

- `GET /queue`：队列总览，返回 `{counts,total,waiting,attention,worker}`。`counts` 覆盖全部状态且缺省为 0，`waiting` 为 pending+processing；`attention` 是最近的失败与待审阅条目，合计上限 `limit`（1–20，缺省 5）。`worker` 取自心跳表：`seen` 区分「从未启动」与「已退出」，`online` 为 `state != stopped` 且心跳在 90 秒内，`age` 是距上次心跳的秒数，`processed` 是本次进程处理的份数（重启归零）。`busy` 时 `current_logical` 仅在该资料属于本用户时给出，否则为 null。
- `POST /documents`：`{"filename":"report.csv","data":"<base64>","logical":"财报","metadata":{...}}`。原文件上限 10 MiB，JSON 请求上限 15 MiB；响应 202 只表示 pending。logical 省略时用文件名；更新时保持 logical，上传新字节或新元数据。原格式 `.doc/.xls` 不支持。
- `GET /documents?limit=50&offset=0&status=ready&q=季报&order=desc`：按所选库筛选名称、文件名、来源标题和状态，再分页返回摘要 `{items,total,review,limit,offset}`。limit 1–500，缺省 50。排序可选 `asc` 或 `desc`，默认按上传时间倒序。总数对应筛选结果，`review` 保留当前库待审阅总数。
- `GET /documents/{id}`：清洗前 original 摘录、清洗后 text、原始 fields、normalized_fields、结构标题与定位、实体和代码。长文本按结构分界与有限重叠切分，定位的 extracted_text_offset 是解析文本内字符位置，不是 PDF 二进制偏移。
- `GET /documents/{id}/versions`：按同名 logical 列出全部版本的 id、status、active、上传时间。检索按截止日期选用当时有效的最新版本，下架不退回到旧版本。
- `POST /documents/{id}/retire`：下架活动版本，不再参与检索与任务证据；加密原件、片段与历史引用保留，可重新对照。已是非活动版本或已删除时报 INVALID_STATE / NOT_FOUND。运维下架应使用此接口。
- `GET /documents/{id}/original`：返回 filename 和 base64 原文件，供 PDF 页、工作表、重要数值对照。原件不能执行为工具。
- `POST /documents/{id}/retry`：仅允许失败任务重排队；原文件不变，需更换文件则上传新版本。
- `POST /documents/{id}/rag-requeue` 将指定的未发布失败、待审阅或已拒绝版本重新排队，保留原件和历史审阅，成功后发布。旧路径 `/reextract` 返回 `CLEANER_RETIRED`，由调用方确认后显式选择新路径。读取资料详情时，`vector_index` 提供 `indexed`、`total` 和 `dimension`。
- `DELETE /documents/{id}`：永久删除此版本的原文件、片段、全部索引代向量、关系和 FTS，不可恢复，无回收站。仅用于错传或误导入；日常下架请用 `retire`。删除活动版本不自动复活旧版本。旧的独立分析报告属于历史输出，需操作者另行管理，不会因资料删除被重写。
- `GET/PUT /config`：查询/保存用户自己的 Embedding 配置。响应只含 has_secret；api_key 不回显。变更服务地址不自动沿用旧服务的认证 key。
- `POST /test`：只发送两条固定测试文本，验证向量数量、维度、有限数值与非零向量。
- `POST /rebuild`：同步构建新索引代，其他请求仍可查询旧代；完成后事务切换。资料或配置在重建期间变化会报 INDEX_CHANGED，需重新调用。失败重试不会覆盖旧代。
- `GET /indexes`：查询各代状态、失败码、模型、声明版本、维度与不含凭据的配置指纹。
- `POST /search`：`{"query":"营业收入","as_of":"2026-11-07","start_date":"2026-01-01","stock_code":"600000.SH","entity":"甲公司","limit":8}`，可选条件按 AND 组合，limit 1–20。文档日期、资料可用时间及记录的 data_date/date/日期/数据日期会按截止时间过滤；未知文档日期标记警告。结构化日期支持 YYYY-MM-DD 和 YYYY/MM/DD，原字段保留。代码按 A 股 SH/SZ/BJ 六位规则规范；不宣称其他市场代码自动识别。返回 `as_of`/`start_date`/`limit` 回显、`results`（含 `logical`、`expired`）、`groups`（按版本槽位聚合的 filename、日期、`valid_to`、`expired`、`hits`/`shown`）与 `logical_total`。选片时先给每个版本一个名额、再按分数补齐，因此一份多切片的长资料不会占满结果；`hits > shown` 表示该版本还有命中未返回。`expired` 指 `valid_to < as_of`，只做标记，不排除——历史回放常需要过期资料。
- `POST /answer`：相同查询参数，返回 `results`/`groups` 之外还有 `answer`（拼接文本）、`relations`、`inferences`（`text`/`evidence_ids`/`kind=bounded_rule_inference`）、`conflicts`（`sources` 逐条给 value 与 citation_id）、`mode=evidence_extract`。使用确定性有界规则，不需要配置聊天模型；没有证据时只说「证据不足」，不补造引用。条件性推断要求同时命中供应商关系与停产/延期/短缺/制裁/火灾事件，且两侧无警告；冲突不自动择一。
- `POST /search` 和 `POST /rag` 默认使用 `preset=general`。`document_format` 接收扩展名（如 `pptx`、`html`、`tsv`），`topic` 按已有标签完整匹配。需沿用股票研究排序、别名和关系时用 `preset=stock`。仅提供 `stock_code` 的旧调用自动使用股票研究。 `POST /answer` 保留原有默认行为，`preset=general` 时只汇总原文片段。
- `POST /rag` 额外要求 `model_id` 和 `send_to_model: true`。返回检索结果和 `rag.status`（`answered`、`insufficient` 或 `failed`）。回答段落在 `rag.sections` 中携带 `citation_ids`。生成使用单次调用预算和最多 8 段完整片段，生成结果不会自动写入知识库。
- `GET /citations/{document_id}:{ordinal}`：按当前用户权限定位片段和源版本；退休版本仍可对照，已删除则不存在。

metadata 支持 source、document_date、available_date、valid_to、companies、industries、topics、stock_codes。默认 available_date 为上传当天；历史回放需填写真实可用日期，不能把文件里出现的未来时间当作当时已知。document_date 缺失会提示未知，不自动从文件名猜测。单位保留在字段名与原始文本，不做金额换算；JSON 数字按词法字符串保留，避免小数精度在清洗时变化。

## Embedding 配置示例

Ollama（模型须已在服务端准备好，本工具不自动下载）：

```json
{"provider":"ollama","base_url":"http://127.0.0.1:11434","model":"embeddinggemma","version":"user-declared-v1","timeout_seconds":30,"allow_external":false}
```

OpenAI 兼容服务支持填写 API 基础地址（保留服务商指定的路径前缀），也接受以 `/embeddings` 结尾的完整地址。控制台会保存基础地址，并在请求时补全路径。

```json
{"provider":"openai_compatible","base_url":"https://embedding.example.com/v1","model":"your-embedding-model","version":"user-declared-v1","timeout_seconds":30,"allow_external":true}
```

从「知识库 → 设置 → 配置向量索引 → 语义检索 · Embedding」选择「外部 API（OpenAI 兼容）」，填写服务地址、模型名、版本和 API Key。勾选外发授权后保存，先「测试连接」查看返回维度，再点「重建索引」。接口调用可通过 `PUT /config` 的 `api_key` 字段单独传凭据。远程地址要求 HTTPS 和显式授权，本机环回可用 HTTP。密钥加密保存，同一服务更换密钥后现有索引可以继续使用。切换远程服务或撤销授权后，旧索引的查询会提示降级为关键词检索。

## 供应链验收资料

先将以下 JSON 保存为本机文件，经 POST /documents 上传；metadata 可设 document_date/available_date=2026-10-01，logical=供应链。

```json
[
  {"subject":"甲公司","predicate":"供应商","object":"乙公司","valid_from":"2026-01-01","valid_to":"2026-12-31"},
  {"subject":"乙公司","predicate":"所属行业","object":"半导体","valid_from":"2025-01-01"},
  {"subject":"甲公司","predicate":"供应商","object":"旧供应商","valid_to":"2025-12-31"}
]
```

再上传 TXT：`乙公司发生停产事件，半导体交期可能延长，影响规模未披露。`，填写来源和可用日期。运行 worker 后调用：

```json
{"query":"甲公司的供应链风险","entity":"甲公司","as_of":"2026-11-01"}
```

预期回答保留供应商关系、行业和事件的原始 JSON Pointer/行号，排除旧供应商的过期关系；若有效且日期明确的供应商关系和停产事件同时出现，产生带两条原文引用的条件性“交付连续性风险”推断，并声明采购占比、替代能力、事件范围不足以量化。缺少这些条件时只给摘录和证据不足说明，不虚构因果结论。

## 分析任务接入

`POST /api/tasks` 可提交 `knowledge_query` 和可选 `knowledge_library`。省略库 ID 时使用该访问范围的默认库。私有库仍要求当前身份与所属会话匹配。任务和召回测试共用 `Knowledge.search`，显式参数覆盖库设置。分析按预测截止日执行股票研究预设，任务回执保留库 ID 与文档版本。原文只有在任务显式设置 `knowledge_to_model=true` 时才传给配置的分析模型。

普通模式可从「分析资料 → 知识资料」选择本机或私有范围、具体库和本轮问题。运行后在报告和任务记录的「查看知识证据」中可打开引用版本。未命中和执行中资料不可访问会分别显示。专业模式可在知识检索节点选择场景与库，按本轮实际范围检索。运行记录保存库、检索方式和来源版本。[专业模式示例与验收](professional-workflow.md#知识库问答验收流程)

## 命令行门面（kb-*）

`kb-add` / `kb-search` / `kb-revoke` 与 `report` 保留原有命令行签名，内部经 `knowledge_api.py` 落到本知识库，不再有第二套存储。门面只做三次翻译：

1. `Config` → `(Knowledge, owner)`。`principal` 第一次使用时映射到一个私有 owner 并记录在 `kb_owner_map`；设了 `STOCK_PREDICT_MAILER_KB_KEY` 则改用该密钥对应的 owner，与控制台看到同一份资料。工作区若曾用主密钥建库而当前未提供主密钥，门面直接报错，不会静默切到一个空库。
2. 入队 → 同步。`upload()` 只入队（HTTP 202），命令行必须等流水线跑完才返回，失败或进入复核都抛错。
3. 证据形状回译。`search()` 的 `text`/`filename`/`citation_id` 还原成旧的 `content`/`title`/`ordinal`/`sha256`，因此 `report.py`、`generation.py` 无需改动。

已知行为变化：支持七种格式（原先仅 `.md`/`.txt`）；耗时由毫秒级变为秒级（解析 + 清洗 + 建索引）；需要 `knowledge` 可选依赖；多 `--allow` 生成多份加密副本，磁盘按 principal 数量放大；撤销改为 `retire`（保留原件），不再等于删除。

`knowledge_api.py` 只由命令行使用，HTTP 接口直接走 `Knowledge`，两者共享同一个 `knowledge.sqlite3`，不要为命令行另建 workspace。

## 测试与未验证范围

`uv run python -m unittest discover -s tests -p test_private_knowledge.py -q` 使用临时工作区、合成文档和本地 HTTP 模拟服务，覆盖 Ollama 与 OpenAI 兼容协议、失败切换、删除/更新、权限、记录日期、数值单位、分段检查点、引用及供应链条件性推断。清洗 Agent 停用与历史版本迁移的回归用例在 `tests/test_cleaning_agent.py`。gstack 浏览器验收用例 `tests/browser_knowledge_recall_status.js` 覆盖发布、召回、资料引用与历史版本重新入队。


## 历史清洗记录

清洗 Agent 已停用。已发布的版本和引用继续可读，已有的待审阅和已拒绝版本仍留在原状态。可在详情中选择「按 RAG 重新入队」，确认后由入库进程处理原文。历史候选仍可核对，已批准的候选可随兼容流程完成发布。旧 `GET /cleaner/config` 返回停用状态，保存与测试返回 `CLEANER_RETIRED`。旧清洗配置仍以加密记录保留。[历史审阅兼容说明](cleaning-agent.md)


## 2026-11-08 正确性与历史语义修正
重复JSON键（包括嵌套）与重复/空DOCX表头、DOCX列数不一致拒绝为 REVIEW_REQUIRED；原件仍保留待修正。正文裸六位金额不推断证券代码，仅带市场后缀或明确证券字段/显式metadata可识别。
`as_of` 按 logical 选择截止日已可用、已发布版本，排序依据为 `available_date`、`uploaded` 和 `id`。回放范围包含仍有活动授权版本的 logical。补建索引涵盖这些范围内可召回的历史版本。
DELETE先将版本标为 deleting 并停止检索，原件unlink成功后清理数据库。Windows占用失败返回 DELETE_PENDING/retryable=true，记录与原件定位保留，可再次DELETE；不声称物理擦除。
