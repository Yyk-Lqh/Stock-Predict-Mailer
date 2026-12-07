"""Build bilingual, self-contained animated README diagrams; --check detects drift."""
from html import escape
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "docs" / "assets"

WIDTH, HEIGHT = 1600, 1360
CARD_W, CARD_H = 350, 140
COLS = [40, 430, 820, 1210]
ROWS = [193, 480, 767, 1054]
ROW_MID = [row + CARD_H // 2 for row in ROWS]
ROW_COLORS = ["#60a5fa", "#34d399", "#fbbf24", "#a78bfa"]

CONTENT = {
    "en": {
        "title": "How the workbench runs",
        "subtitle": "Stock-Research-Workbench / forecast analysis, shared knowledge, and visual workflows",
        "lanes": [
            "01 / FORECAST ANALYSIS",
            "02 / SHARED KNOWLEDGE PUBLICATION",
            "03 / PROFESSIONAL WORKFLOWS",
            "04 / LATER FORECAST EVALUATION",
        ],
        "nodes": [
            ["Prediction intake", "Mock / file / HTTP or console task", "Upstream model owns its prediction", "Direction, value, horizon, timestamps"],
            ["Validate and optionally archive", "Check the forecast and context", "Freeze a declared evaluation target", "Reject invalid or stale inputs"],
            ["Analyze with scoped evidence", "Deterministic logic or configured agents", "Optional knowledge at forecast cutoff", "Excerpts reach models with consent"],
            ["Report and optional delivery", "JSON, HTML, charts and citations", "Open the exact source version", "Authorized mail uses a durable outbox"],
            ["Choose source and library", "Upload files or add configured sources", "Preview chunks and check labels", "Submit to the worker queue"],
            ["Parse, chunk and embed", "General or parent-child segmentation", "Retry failed jobs from document view", "Worker shares the workspace and key"],
            ["Publish a version", "Commit after vector coverage is complete", "Prior version survives a failed update", "Preserve versioned citations"],
            ["Retrieve eligible sources", "Filter by library, access and time", "Keyword or hybrid retrieval", "General or stock research preset"],
            ["Question or configured trigger", "Manual input, schedule, webhook", "Or a configured GitHub event", "Run a selected workflow revision"],
            ["Execute the workflow graph", "Typed nodes, branches and human input", "Debug a node or run the entire graph", "Use the run's selected knowledge scope"],
            ["Knowledge and model nodes", "Optional retrieval across libraries", "LLM or Agent receives checked excerpts", "Record actual model-context citations"],
            ["Outputs and run history", "Replies, results and source versions", "Inspect events and reopen sources", "Replay the recorded revision"],
            ["Explicit observation import", "UTF-8 JSON or single-row CSV", "No inferred units or adjustment rules", "256 KiB; raw + normalized hashes"],
            ["Match + time gates", "Subject / metric / unit / synthetic", "Observed time = predeclared target", "Target + availability ≤ cutoff ≤ now"],
            ["Web preview · no writes", "Not due / unavailable → no score", "Ready → direction + numeric errors", "persisted=false; archive unchanged"],
            ["Separate CLI evaluation", "Explicit forecast evaluate command", "Append immutable, versioned receipt", "Never change the original report"],
        ],
        "ops": "OPERATIONS  /  doctor  ·  runtime lifecycle  ·  encrypted backup  ·  isolated restore  ·  preflight + transactional migration",
        "footer": "Moving markers illustrate execution routes. Dashed paths indicate optional actions or separate commands.",
        "legend": ["main path", "optional / separate action", "animated route"],
        "alt": "Four routes cover forecast analysis, knowledge publication and retrieval, professional workflows, and point-in-time evaluation.",
    },
    "zh-CN": {
        "title": "工作台运行流程",
        "subtitle": "Stock-Research-Workbench / 预测分析、统一知识库和可视化流程",
        "lanes": [
            "01 / 预测分析与报告",
            "02 / 统一知识库入库与检索",
            "03 / 专业工作流",
            "04 / 之后核对观测",
        ],
        "nodes": [
            ["接收上游预测", "Mock / 文件 / HTTP 或控制台任务", "预测结果由上游模型负责", "方向、数值、周期与时间声明"],
            ["校验与按需归档", "核对预测和可用上下文", "明确声明评价定义时固定目标", "非法或过期输入阻断任务"],
            ["用获准证据分析", "确定性分析或已配置 Agent", "按预测日期检索选中的知识库", "本轮授权后才向模型发送摘录"],
            ["报告与按需交付", "生成 JSON、HTML、图表与引用", "打开引用对应的文档版本", "授权邮件走持久化发件箱"],
            ["选择来源和知识库", "上传文件或添加已配置来源", "预览分段，核对标签后提交", "资料进入处理队列"],
            ["解析、分段与向量化", "支持通用分段和父子分段", "失败可从文档详情重试", "处理进程共用工作区与密钥"],
            ["发布文档版本", "分段向量齐全后提交索引", "更新失败时可使用先前版本", "保留可定位的版本引用"],
            ["检索符合条件的资料", "按库、权限和时点过滤", "支持关键词和混合检索", "可选通用资料或股票研究"],
            ["接收问题或触发事件", "手动输入、定时、Webhook", "或已配置的 GitHub 事件", "运行选定的流程版本"],
            ["执行流程节点", "类型化节点、分支和人工介入", "支持单节点调试与整图运行", "使用本轮选择的资料范围"],
            ["知识检索与模型节点", "可从授权知识库召回资料", "LLM 或 Agent 取用经校验的摘录", "记录模型上下文的实际引用"],
            ["输出并保存运行记录", "查看回复、结果和来源版本", "检查执行事件并打开来源", "按当时的流程版本回看"],
            ["显式导入观测", "UTF-8 JSON 或固定字段单行 CSV", "不猜测单位、复权口径或交易日", "256 KiB；原文与标准观测摘要"],
            ["匹配与时点门禁", "标的 / 指标 / 单位 / 合成标记", "观测时点必须等于事前目标", "到期且可用时间 ≤ 截止 ≤ 现在"],
            ["网页预览 · 不写入", "到期且资料可用时预览评分", "显示方向和可用的数值误差", "persisted=false，档案不变"],
            ["单独执行 CLI 评估", "显式 forecast evaluate 命令", "追加不可覆盖的版本化回执", "不改变原始分析报告"],
        ],
        "ops": "运行保障  /  doctor 诊断  ·  组件启停  ·  加密备份  ·  隔离恢复  ·  迁移预检与单库事务",
        "footer": "移动标记用于说明运行路径。虚线表示可选操作或单独执行的命令。",
        "legend": ["默认路径", "显式启用或单独命令", "移动标记仅示意路径"],
        "alt": "四条运行路径展示预测分析、知识入库与检索、专业工作流和按时点评估。",
    },
}

# Each lane connects its stages left to right.
EDGES = [
    (f"M{left + CARD_W} {mid}H{right}", colour, row == 3 and col == 2)
    for row, (mid, colour) in enumerate(zip(ROW_MID, ROW_COLORS, strict=True))
    for col, (left, right) in enumerate(zip(COLS[:-1], COLS[1:], strict=True))
] + [
    (f"M1390 {ROWS[1]}V{ROWS[0] + 178}H995V{ROWS[0] + CARD_H}", ROW_COLORS[1], True),
    (f"M1390 {ROWS[1] + CARD_H}V{ROWS[1] + 175}H995V{ROWS[2]}", ROW_COLORS[1], True),
]
MARKERS = {"#60a5fa": "blue", "#34d399": "green", "#fbbf24": "amber", "#a78bfa": "violet"}


def build(language):
    c = CONTENT[language]
    parts = [f'''<svg xmlns="http://www.w3.org/2000/svg" width="{WIDTH}" height="{HEIGHT}" viewBox="0 0 {WIDTH} {HEIGHT}" role="img" aria-labelledby="title description" xml:lang="{language}">
<title id="title">{escape(c['title'])}</title><desc id="description">{escape(c['alt'])}</desc>
<defs>''']
    for colour, name in MARKERS.items():
        parts.append(
            f'<marker id="arrow-{name}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">'
            f'<path d="M 0 0 L 10 5 L 0 10 z" fill="{colour}"/></marker>'
        )
    parts.append('''</defs>
<style>
text {font-family:Inter,"Segoe UI",system-ui,"Microsoft YaHei",Arial,sans-serif}
.title {fill:#f1f5f9;font-size:38px;font-weight:650} .sub {fill:#94a3b8;font-size:17.5px}
.lane {fill:#c7d2fe;font-size:15px;font-weight:650;letter-spacing:0.8px}
.name {fill:#f1f5f9;font-size:20px;font-weight:600} .body {fill:#cbd5e1;font-size:15.5px}
.hint {fill:#94a3b8;font-size:13.5px}
.edge {fill:none;stroke-width:1.9;stroke-linecap:round} .optional {stroke-dasharray:7 6}
.flow {stroke-dasharray:8 6;animation:dash 4s linear infinite} .token {fill:#e2e8f0}
@keyframes dash {to {stroke-dashoffset:-56}}
@media(prefers-reduced-motion:reduce) {.flow {animation:none} .token {display:none}}
</style>
<rect width="1600" height="1360" rx="24" fill="#0b1220"/>
<rect x="0.5" y="0.5" width="1599" height="1359" rx="24" fill="none" stroke="#1e293b"/>''')

    parts.append(f'<text x="40" y="66" class="title">{escape(c["title"])}</text>')
    parts.append(f'<text x="40" y="104" class="sub">{escape(c["subtitle"])}</text>')

    # Legend, top right: solid sample, dashed sample, moving marker sample.
    parts.append('<path d="M1156 54H1198" stroke="#94a3b8" class="edge"/>')
    parts.append(f'<text x="1208" y="59" class="hint">{escape(c["legend"][0])}</text>')
    parts.append('<path d="M1332 54H1374" stroke="#94a3b8" class="edge optional"/>')
    parts.append(f'<text x="1384" y="59" class="hint">{escape(c["legend"][1])}</text>')
    parts.append('<circle cx="1162" cy="88" r="4" fill="#e2e8f0"/>')
    parts.append(f'<text x="1176" y="93" class="hint">{escape(c["legend"][2])}</text>')

    # Lane separators + labels.
    for index, row in enumerate(ROWS):
        if index:
            parts.append(f'<path d="M40 {row - 58}H1560" stroke="#1b2740" stroke-width="1"/>')
        parts.append(f'<rect x="40" y="{row - 40}" width="9" height="9" rx="2" fill="{ROW_COLORS[index]}"/>')
        parts.append(f'<text x="60" y="{row - 31}" class="lane">{escape(c["lanes"][index])}</text>')

    # Cards first so connector arrowheads stay visible at the card edges.
    for i, node in enumerate(c["nodes"]):
        row, col = divmod(i, 4)
        x, y = COLS[col], ROWS[row]
        colour = ROW_COLORS[row]
        parts.append(f'<rect x="{x}" y="{y}" width="{CARD_W}" height="{CARD_H}" rx="12" fill="#111c2e" stroke="#2a3a52"/>')
        parts.append(f'<path d="M{x + 1} {y + 13}V{y + 43}" stroke="{colour}" stroke-width="3" stroke-linecap="round"/>')
        parts.append(f'<text x="{x + 18}" y="{y + 34}" class="name">{escape(node[0])}</text>')
        for j, line in enumerate(node[1:]):
            parts.append(f'<text x="{x + 18}" y="{y + 66 + j * 24}" class="body">{escape(line)}</text>')

    tokens = []
    for i, (path, colour, optional) in enumerate(EDGES):
        marker = MARKERS[colour]
        cls = "edge optional" if optional else "edge flow"
        parts.append(f'<path d="{path}" stroke="{colour}" class="{cls}" marker-end="url(#arrow-{marker})"/>')
        tokens.append(
            f'<circle r="4" class="token"><animateMotion dur="{4 + i % 4}s" begin="{i % 3}s" '
            f'repeatCount="indefinite" path="{path}"/></circle>'
        )

    parts.extend(tokens)
    parts.append('<rect x="40" y="1230" width="1520" height="52" rx="10" fill="#141f33" stroke="#22304a"/>')
    parts.append('<rect x="40" y="1230" width="3" height="52" rx="1.5" fill="#64748b"/>')
    parts.append(f'<text x="60" y="1264" class="body">{escape(c["ops"])}</text>')
    parts.append(f'<text x="40" y="1322" class="sub">{escape(c["footer"])}</text></svg>')
    return "\n".join(parts) + "\n"


if __name__ == "__main__":
    import sys
    ASSETS.mkdir(parents=True, exist_ok=True)
    for lang in CONTENT:
        path = ASSETS / f"runtime-flow.{lang}.svg"
        content = build(lang)
        if "--check" in sys.argv:
            if not path.exists() or path.read_text(encoding="utf-8") != content:
                raise SystemExit(f"Diagram is stale: {path.name}")
        else:
            path.write_text(content, encoding="utf-8", newline="\n")
    print("Runtime diagrams are current")
