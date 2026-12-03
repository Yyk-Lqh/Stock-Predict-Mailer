# 普通模式优化与验收记录 · 2026-12-03

## 审计发现

从 `codex/account-pages-full-width` 的 `3f62fdb` 和当时已有的 48 项工作区改动建立基线。使用 `tests/browser_console_fixture.py` 的一次性目录和 gstack `/browse` 浏览 `127.0.0.1`。首次打开落在专业模式的流程目录。通过左栏切到普通模式，记录工作台、分析会话、任务记录、知识库、工具中心、记忆、账号菜单、个人资料和设置。第一次普通模式流程运行到注入浏览器测试脚本，基线采集命令在读取异步结果时以 1 秒超时退出。该记录不能用作完整任务链通过的证据。

| 优先级 | 模块 / 入口 | 现有表现及复现步骤 | 用户影响 | 优化方案 | 涉及页面或数据契约 | 验收标准 |
| --- | --- | --- | --- | --- | --- | --- |
| P1 · 已确认 | 工作台、会话草稿 | 执行原 `draftRestore` 并传入已勾选邮件的草稿，授权恢复。Mock 暂缓 `POST /api/tasks` 回执，切到乙会话再释放，甲的已提交问题仍在草稿。见 `web/app.js` 的草稿、提交处理 | 下一轮可能沿用上一轮授权，已提交问题可能重复执行 | 仅保留地址文本。按发起范围处理成功回执，先核对草稿内容 | 会话、运行参数、邮件请求 | 恢复草稿时邮件关闭，输入失败时保留，迟到回执不更改当前会话 |
| P1 · 已确认 | 任务创建、邮件回执 | 原普通请求缺少专业流程已有的提交标识。快任务结束后重放请求可追加轮次。多地址回执顶层缺 `id`，原刷新逻辑跳过读取。见 `orchestrator.py`、`server.py` | 网络断线重试可能重复运行，回执状态滞后 | 普通会话增加可选提交标识；按每个已保存邮件 ID 读取并汇总 | `POST /api/tasks`、`GET /api/tasks/{id}/mail` | 并发重放只启动一次、只追加一轮，不同输入冲突；回执变更保持原地址与历史快照 |
| P1 · 已确认 | 新建分析、使用示例 | 普通工作台的示例入口调用使用指引按钮，该处理器在工作台上因页面检查提前退出。桌面提示能准备示例但入口藏在抽屉。见 `console-guide.js`、`before-standard-workbench.png` | 没有配置的用户无法直接用示例走通第一轮分析 | 共用示例准备逻辑，工作台在当前会话填入合成资料，指引继续单独开会话 | 工作台、使用指引、模式模型选择 | 普通会话可点击准备，保留问题并手动发送。离页或切会话时丢弃迟到结果 |
| P1 · 已确认 | 任务进度、切换会话 | Node 回放窄屏旧轮询。标签已隐藏、页面在任务记录时仍发送两个 GET，并安排约 700 ms 后再次读取。旧轮次产物也会向当前追问覆盖前端继承的预测。见 `app.js`、`workspace.js` | 手机上产生后台开销，追问可能使用旧预测的有效期 | 共用带中止、超时和恢复的轮询。显示历史报告时保持最新轮次预测 | 任务状态、事件游标、会话历史 | 离页停读、返回恢复；旧报告可回看，追问校验沿用最新预测 |
| P2 · 有证据 | 会话清单、进度与报告 | 窄屏截图中缺少固定文字状态入口。终态旧记录没有产物时报告区为空，从会话内查看记录缺少窄屏返回入口。见 `desktop-workbench.js`、`desktop-report.js`、`before-standard-narrow.png` | 大厅外难以查询状态或返回原列表 | 在对话栏提供文字状态与操作，终态空结果补解释，报告继承任务记录的返回位置 | 对话栏、报告、会话筛选、历史定位 | 桌面和手机可读取进度、错误、取消和结果。报告关闭后焦点回到可见入口 |
| P2 · 已确认 | 左侧导航 | 390 px 抽屉只有图标，触屏不显示悬停提示。报告抽屉位于主区域之外，未随主区域失去键盘焦点。见 `navigation.js`、`index.html`、`before-standard-rail.png` | 新用户难以识别入口，键盘焦点可能到达背景 | 窄屏显示现有名称，打开导航时让报告背景不可交互 | 共享导航、分析抽屉 | 所有模式可读导航名称，Escape 返回按钮，抽屉关闭后可继续操作报告 |
| P2 · 已确认 | 工具中心 | MCP 的启用值直接映射成已连接。先发请求后返回可覆盖新刷新。从工具卡打开画布绕开页面路由。见 `tools-center.js` | 连接状态误导，刷新结果和前进后退的定位不稳定 | 提示已启用，连接结论来自主动测试。加加载状态和刷新顺序校验，复用画布页面路由 | 工具列表、专业画布 | 启用不显示已连接，重叠读取以最新为准，打开画布可用 `#workflow-canvas` 回看 |
| P2 · 已确认 | 大厅行情 | 任务记录页加载行情模块时仍向 `/api/market/snapshot` 请求。首次过期缓存只发状态，未将快照交给屏幕。见 `market-feed.js`、`hall-wall.js` | 离开大厅仍请求，首次刷新看不到缓存来源和时间 | 只在普通工作台可见时请求，过期快照与状态一起交给订阅者 | 大厅行情、工位屏幕 | 非普通工作台和隐藏标签页不请求，过期标签保留原来源和时间 |

`docs/console-ui.md` 的单槽草稿描述属于早期实现。当前浏览器存储按工作区、所有者和模式生成范围键，草稿再按会话编号保存。浏览位置与活动任务单独存，模式和身份切换会重新恢复。任务和产物由后端按权限及模式过滤。`docs/securities-hall.md` 的启动时演示行情属于旧行为，本轮基线显示行情来源未连接且无模拟序列。知识库、记忆、个人资料和设置在浏览器中检查了入口与首屏。真实文件处理、外部 MCP 连接和配置编辑后的跨模式回读仍需端到端实测。

## 实际改动

1. **提交和回执。** 浏览器仅对同输入的重试复用提交标识。服务端以工作区数据库、会话所有者、会话和标识查找原任务并比对请求摘要。未授权收件地址不随请求提交。成功后撤销本轮授权。回执只读已关联的队列项，按地址展示最新状态，保存的产物快照保留。
2. **输入、进度和结果。** 普通工作台在输入框旁提供准备离线示例、配置重读、进度、失败和报告入口。示例选择当前模式的 Mock 模型并填合成资料，用户仍需主动提交。共用轮询在离开后暂停并忽略迟到响应。共享会话筛选、失败重读、导出和删除入口。报告使用原结果、事实和下载接口，记录缺产物时给出说明。
3. **窄屏与共用界面。** 导航保留桌面的紧凑图标和键盘提示，窄屏显示名称并屏蔽背景焦点。工具卡区分启用和连接测试，画布使用可直达地址。行情显示暂停、断开或过期时保留源数据语义。

无需历史数据迁移。已有请求可省略提交标识，现有身份和模式校验继续覆盖读取、回执和取消。按实际增长调整构建预算，具体值由 `python scripts/build_console.py --stats` 输出。

## 验收结果

- **修改前浏览器。** `.tmp/standard-mode-20261203/` 保存桌面和窄屏基线。`before-standard-workbench.png`、`before-standard-narrow.png`、`before-standard-rail.png` 分别记录工作台和 390 px 布局。`before-knowledge.png`、`before-records.png`、`before-tools.png`、`before-memory.png`、`before-sessions.png`、`before-standard-account.png`、`before-profile.png`、`before-settings.png` 记录左栏和账号入口。
- **修改前后端。** `test_control.py` 运行 61 个用例，1 个跳过、1 个失败。`test_multiple_mail_keeps_individual_failure_and_continues` 的替身缺少已有 `step` 关键字参数，本轮修正了替身。`test_mode_isolation.py` 基线 9 个通过。
- **修改后本地。** 14 个 Node 用例文件、86 个浏览器脚本的语法检查、Python Ruff 和 `git diff --check` 通过。`node tests/test_standard_console_runtime.cjs` 覆盖示例应用及切会话保护、任务离页暂停与取消防重复、行情暂停和首次过期缓存。`python -m unittest discover -s tests -p test_control.py -k StandardTaskReceiptTests -v` 的 2 个用例通过，覆盖并发请求只启动一次、引擎重建后读取原收据、冲突路径和文件队列多地址对账。沙箱内在工作区的 `.tmp` 下运行 Python 临时文件测试。
- **资源构建。** `python scripts/build_console.py` 重建控制台，`python scripts/build_console.py --check --check-budget` 通过。

### 恢复本机回环后的实测

自动审批恢复后，用一次性 Mock 工作区重跑了 HTTP 和浏览器回归。此次未使用生产工作区和外部服务。

| 检查 | 实测结果 | 证据目录（相对仓库根） |
| --- | --- | --- |
| 控制台和模式隔离 HTTP 单测 | `python -m unittest discover -s tests -p test_control.py -q` 运行 65 项，64 项通过，依赖 `numpy` 的 research 用例跳过；`python -m unittest discover -s tests -p test_mode_isolation.py -q` 9 项通过 | `.tmp/standard-mode-20261203/after-test-*.log` |
| 新建分析、双轮提问和断线重试 | 首轮报告、追问继承、会话草稿隔离、已接受请求重用同一任务通过 | `.tmp/standard-mode-20261203/after-flow/`、`after-submission/` |
| 输入校验和模型选择 | 缺必填定位、中文输入法与 Shift+Enter、强度与邮件控件通过；Mock 任务记录收到当前模式选中的模型，共享默认值保持原配置 | `.tmp/standard-mode-20261203/after-analysis-input/`、`after-composer/` |
| 实际报告下载与历史回看 | 1440 px 浅色和 390 px 深色分别从左栏新建、看真实进度。各自的工作台和任务详情导出同一份 HTML。导出样本均为 6,297 字节，SHA-256 与下载按钮生成的 Blob 一致。返回任务记录恢复筛选与焦点。70 条任务的筛选、分页、错误重读通过 | `.tmp/standard-mode-20261203/after-journey/`、`after-journey-narrow/`、`after-records/` |
| 任务控制和刷新 | 迟到回执、A→B→A、主动回看旧报告、A/B 独立草稿和最新任务刷新恢复通过。390 px 实际取消、离页后回到完成报告及关闭焦点通过 | `.tmp/standard-mode-20261203/after-recovery/`、`after-narrow-task/`、`after-poll/` |
| 大厅和主题 | Mock 任务映射 3 个子任务和实际图表。冷启动无伪造行情，注入本地合成快照后断开仍保留原来源。桌面、390 px 深浅主题和键盘抽屉通过 | `.tmp/standard-mode-20261203/after-hall/`、`after-visual/`、`after-rail/`、`after-theme/` |
| 知识库、资料和设置 | 上传、待审、发布、检索、来源对照、检索失败与恢复通过。个人资料、头像保存与移除、账户隔离、设置草稿和跳转通过 | `.tmp/standard-mode-20261203/after-library/`、`after-account/`、`after-settings/` |
| 工具中心 | 修复公共工具弹窗标题初始化，以及发现后无实际授权字段的问题。经过模拟发现和真实本地 PUT，确认逐项默认拒绝、显式新增只读或邮件权限、撤销旧授权、保存失败保留，并保持旧拒绝、资源权限和凭据 | `.tmp/standard-mode-20261203/after-tools/result.json` |
| 专业模式相邻入口 | 流程目录、画布节点操作及刷新、流程对话与历史、跨模式与身份隔离通过 | `.tmp/workflow-browser/run-ap83m1is/summary.json`、`.tmp/standard-mode-20261203/after-canvas/` |

浏览器回归新增了从左栏到下载和历史的完整检查。期间修复了快速返回原会话时遗漏迟到回执和窄屏关闭报告后焦点归还。旧测试的模型选择、专注阅读宽度和无行情首屏断言按现有契约更新。模型选择随运行请求传入，专注阅读占满导航右侧内容区，无行情时显示来源未连接。

### 改后浏览器复验入口

先运行 `python tests/browser_console_fixture.py --port 8768`。用 gstack `/browse` 访问 `http://127.0.0.1:8768`，从左侧选择普通模式。每个用例使用新的测试工作区或清理该夹具的浏览器状态，避免读到前一轮的脚本结果。

| 检查 | gstack 脚本 | 完成信号 |
| --- | --- | --- |
| 新建、两轮追问、会话草稿恢复 | `tests/browser_console_flow.js` | `body[data-test-result]` |
| 资料校验、输入法、运行参数 | `tests/browser_analysis_input.js`、`tests/browser_composer_controls.js` | `body[data-analysis-check]`、`window.__composerCheck` |
| 断线重试与迟到回执归属 | `tests/browser_standard_submission.js` | `body[data-standard-submission-test]` |
| 迟到创建和双会话刷新恢复 | `tests/browser_standard_recovery.js`，使用 `--port 8946 --mock-delay 1` | `window.standardRecoveryQA`，出现 `reload` 后实际刷新并重新运行脚本 |
| 实际下载及任务历史回看 | `tests/browser_standard_report_journey.js`，使用 `--port 8768 --mock-delay 2`，打开 `/?standard-report-qa` | `body[data-standard-report-journey]`，可将 `window.standardReportJourneyHtml` 导出并对比文件摘要 |
| 桌面和 390 px 的取消、离页、报告及焦点 | `tests/browser_desktop_task_control.js`，使用 `--port 8770 --mock-delay 1.5` | `body[data-desktop-task-control]` |
| 报告引用定位、收据和任务记录 | `tests/browser_desktop_report.js`、`tests/browser_desktop_records.js` | 脚本写入的 `body` 状态 |
| 工具发现、授权和画布链接 | `tests/browser_standard_tools.js`，使用 `--port 8947` | `window.standardToolsQA.stage` |
| 专业流程目录、画布、对话和历史隔离 | `tests/browser_workflow_catalog_consistency.js`、`tests/browser_workflow_canvas_actions.js`、`tests/browser_workflow_chat.js`、`tests/browser_mode_isolation.js` | 脚本写入的 `window` 或 `body` 状态 |

## 剩余事项

- 启动时是否默认普通模式涉及现有用户的导航偏好，本轮沿用配置。
- 取消发生在报告写入后时，是否允许阅读部分产物、如何审计该产物以及能否再投递，需要先定义终态和权限。报告当前仍按既有发布契约提供。
- 多地址邮件回执可以逐项读取。逐地址人工更正、按原报告版本重新发送、真实 SMTP 或 MCP 投递需要另行确定授权，以及可测试的投递渠道。
- 知识库复验使用合成文本和模拟清洗，模型连接使用 Mock。真实 OCR、外部模型、行情和实际邮件需要可用的独立测试渠道。
