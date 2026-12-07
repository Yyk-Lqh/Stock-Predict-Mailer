"""Private immutable files, resumable import jobs and atomic index generations."""
from __future__ import annotations

import hashlib
import json
import re
import sqlite3
import unicodedata
import uuid
from contextlib import contextmanager, suppress
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path

from cryptography.fernet import InvalidToken

from ..agent_service.contracts import ServiceError, utcnow
from ..core import atomic_write
from .aliases import expand
from .companies import company_key, company_labels, company_pattern, label_text
from .embedding import LOCAL_EMBEDDING, EmbeddingAdapter, configuration, endpoint_base, index_identity, local_endpoint
from .parsing import FORMATS, clean, parse, segment_options

DEFAULT_RETRIEVAL = object()


def normalized_name(value):
    return unicodedata.normalize("NFKC", value).casefold()


def historical_document_id(owner, legacy_id):
    return hashlib.sha256(f"historical-knowledge:{owner}:{legacy_id}".encode()).hexdigest()[:32]


def packed(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, allow_nan=False)


def terms(text):
    text = text.casefold()
    result = re.findall(r"[a-z0-9_]+|[\u3400-\u9fff]", text)
    for word in re.findall(r"[\u3400-\u9fff]+", text):
        result += [word[i:i + 2] for i in range(len(word) - 1)]
    return sorted(set(result))


ENGLISH_QUERY_FILLERS = frozenset("a an and are as at be by for from how in is it of on or that the this to was what when where which who will with".split())
CJK_SPACE = re.compile(r"(?<=[\u3400-\u9fff])\s+(?=[\u3400-\u9fff])")
COMPARISON_QUERY = re.compile(r"对比|比较|相比|相较|分别|差异|\b(?:compare|versus|vs)\b", re.IGNORECASE)
EMBEDDINGGEMMA_GENERAL_FLOOR = 0.40


def general_terms(text):
    """Keep intentional single Han characters and use bigrams for longer runs."""
    words = re.findall(r"[a-z0-9_]+|[\u3400-\u9fff]+", text.casefold())
    tokens = set()
    for word in words:
        if word.isascii():
            if len(words) == 1 or word not in ENGLISH_QUERY_FILLERS:
                tokens.add(word)
        elif len(word) == 1:
            tokens.add(word)
        else:
            tokens.update(word[i:i + 2] for i in range(len(word) - 1))
    return sorted(tokens)


def general_company_topic(query, rows):
    """Separate an explicit, unambiguous company prefix from a general question."""
    if COMPARISON_QUERY.search(query):
        return None, query
    text = label_text(query)
    folded = text.casefold()
    names = {company_key(name): name for row in rows for name in row["metadata"]["companies"] if len(name.strip()) >= 3}
    mentions = [(name, hit) for key, name in names.items()
                if key and key in folded and (hit := company_pattern(name).search(text))]
    if len(mentions) == 1:
        name, hit = mentions[0]
        if hit.start() == 0:
            topic = text[hit.end():].lstrip(" 的,，:：")
            if general_terms(topic):
                return name, topic
    return None, query


def company_context_matches(row, key, pattern):
    names = {company_key(name) for name in row["metadata"]["companies"]}
    if names == {key}:
        return True
    # Multi-company documents need evidence at the segment or its heading.
    return any(pattern.search(label_text(value)) for value in (row.get("heading") or "", row["text"]))


def day(value):
    if not isinstance(value, str):
        raise ServiceError("INVALID_INPUT", "日期须为 YYYY-MM-DD")
    try:
        return date.fromisoformat(value).isoformat()
    except ValueError:
        raise ServiceError("INVALID_INPUT", "日期须为 YYYY-MM-DD") from None


def domain(logical):
    """一级域取 logical 的第一段（`研报/中金/跟踪` → `研报`），与受控词表一致。"""
    return logical.split("/", 1)[0].strip()


def domain_scope(domains):
    if domains is None:
        return None
    if not isinstance(domains, (list, tuple, set)) or any(not isinstance(item, str) for item in domains):
        raise ServiceError("INVALID_INPUT", "资料域白名单须为字符串列表")
    return {item.strip() for item in domains if item.strip()}


def stock_codes(text, *, explicit=False):
    codes = set()
    pattern = r"(?<![A-Z0-9])(\d{6})(?:[. ]?(SH|SZ|BJ))?(?![A-Z0-9])" if explicit else r"(?<![A-Z0-9])(\d{6})[. ]?(SH|SZ|BJ)(?![A-Z0-9])"
    for code, exchange in re.findall(pattern, text.upper()):
        exchange = exchange or ("SH" if code.startswith("6") else "BJ" if code.startswith(("4", "8", "9")) else "SZ")
        codes.add(f"{code}.{exchange}")
    return sorted(codes)


def flat(text):
    """去空白并折叠大小写：PDF 抽取会在中文之间插空格，逐字比较就会漏。"""
    return re.sub(r"\s+", "", text).casefold()


def entity_anchors(query, entity, stock_code, registry, stocks):
    """Resolve which subject a question is about; parameters outrank query wording.

    Ranking counts keyword coverage, so a question that names a company still lets
    another company's filing win on wording alone: with 70 documents, 「三季报营收
    同比」 returned eight other issuers' quarterly reports, because their heading
    repeats the query's words while the wanted spreadsheet only repeats its metric
    names. Anchoring answers a different question — 「这条片段属于谁」 — and turns
    that into a ranking tier.

    It is a tier, not a filter, except for the explicit ``entity`` parameter, which
    already means "only this subject". Slots come from metadata, so a spreadsheet
    whose own text never mentions the company stays attached to it.
    """
    text, found = flat(query), []

    def add(kind, value, source, slots=()):
        if value and not any(item["value"] == value and item["kind"] == kind for item in found):
            found.append({"kind": kind, "value": value, "source": source, "slots": sorted(slots)})

    if entity:
        name = entity.strip()
        slots = registry.get(name)
        if slots is None:
            # 传简称也要能用：只有当语料里恰好一家公司名包含它时才认。多义时宁可
            # 不锚定并告警，也不要把一整片公司算成同一个主体。
            matches = [item for item in registry if flat(name) in flat(item) or (len(flat(name)) >= 3 and flat(item) in flat(name))]
            if len(matches) == 1:
                name, slots = matches[0], registry[matches[0]]
        add("entity", name, "param", slots or ())
    for code in stock_codes(stock_code or "", explicit=True):
        add("stock_code", code, "param", stocks.get(code, ()))
    for code in stock_codes(query):
        add("stock_code", code, "query", stocks.get(code, ()))
    for name, slots in registry.items():
        # 全称可锚定，去掉「股份有限公司」一类后缀也能锚定。两个字的名称不做包含
        # 匹配，否则「银行」「控股」会把一整片公司算成同一个主体。
        head = COMPANY_SUFFIX.sub("", name)
        if flat(name) in text or (len(head) >= 3 and flat(head) in text):
            add("entity", name, "query", slots)
    return found


STATES = ("pending", "processing", "ready", "review", "failed", "rejected", "deleting")
PROFILE = {"name": "通用资料库", "description": "", "icon": "library", "top_k": 8, "retrieval": "auto"}
RETRIEVAL_MODES = ("auto", "lexical")
RECALL_HISTORY_LIMIT = 100
SEARCHABLE_CHUNKS = """FROM chunks c JOIN documents d ON c.doc=d.id AND c.owner=d.owner
    WHERE d.owner=? AND d.status='ready' AND d.logical IN
    (SELECT logical FROM documents WHERE owner=? AND active=1)"""
# A worker beats at least every ten seconds while idle; ninety seconds of silence
# means it is gone and the queue is stalled, not merely busy with a large file.
WORKER_STALE = 90
# 指代词：出现这些词却没有任何实体锚点时，排序只能靠关键词覆盖率，这类提问最容易
# 「取回一堆看起来相关的别家资料」。逐词写死而不是用 * 通配，避免把「该行业」当指代。
ANAPHORA = re.compile(r"该公司|该企业|该集团|该股(?![东票])|该行(?!业)|本公司|本行(?!业)|本企业|"
                      r"这家公司|上述公司|某公司|某企业|某产品|某标的")
# 公司名后缀不参与匹配：语料写「上海浦东发展银行股份有限公司」，提问常写到「银行」为止。
COMPANY_SUFFIX = re.compile(r"(股份有限公司|有限责任公司|有限公司|股份公司|集团公司|集团|控股)$")
ERRORS = {"PARSE_OR_IMPORT_FAILED": "文件解析或导入失败，请检查格式和当前步骤",
          "PARSE_INVALID": "文件内容或结构无效，请检查格式后重新导入",
          "OCR_REQUIRED": "PDF 没有可提取文本，请先做 OCR，再导入带文本层的版本",
          "REVIEW_REQUIRED": "扫描件、缺失字段或复杂结构需要人工复核",
          "PARSER_MISSING": "缺少解析依赖，请安装 knowledge extra",
          "UNSUPPORTED_ENCODING": "文本不是 UTF-8，请转换编码后更新资料",
          "EMBEDDING_REBUILD_REQUIRED": "请在目标库设置中按已授权的模型重建向量索引，再重试处理",
          "EMBEDDING_UNAVAILABLE": "Embedding 服务不可用，请确认模型服务运行后重试",
          "EMBEDDING_NOT_FOUND": "找不到 Embedding 模型，请检查目标库中的模型名称与服务地址",
          "EMBEDDING_AUTH": "Embedding 服务拒绝认证，请核对模型权限与 API Key",
          "EMBEDDING_RATE_LIMIT": "Embedding 服务限流或额度不足，请稍后重试",
          "EMBEDDING_INVALID": "Embedding 返回的向量不完整或无效，请检查模型服务并重试",
          "EMBEDDING_DIMENSION": "向量维度与活动索引不一致，请重建向量索引后重试",
          "EXTERNAL_CONSENT": "外部 Embedding 服务需要该知识库的资料外发授权",
          "INDEX_CHANGED": "资料或向量配置在处理期间变化，请重试",
          "LABEL_SOURCE_CHANGED": "源资料已更新或下架，请重新核对当前版本",
          "INTERRUPTED": "工作进程中断，可重试已完成步骤之后的处理"}


class Knowledge:
    def __init__(self, store, adapter=None, *, require_embeddings=False):
        self.store, self.root = store, store.root / "private-knowledge"
        self.root.mkdir(parents=True, exist_ok=True)
        self.adapter = adapter or EmbeddingAdapter()
        self.require_embeddings = require_embeddings
        with self.db() as con:
            con.executescript("""
                CREATE TABLE IF NOT EXISTS owners (owner TEXT PRIMARY KEY, revision INTEGER NOT NULL DEFAULT 0, config BLOB);
                CREATE TABLE IF NOT EXISTS libraries (
                    id TEXT NOT NULL, parent TEXT NOT NULL, namespace TEXT NOT NULL UNIQUE,
                    PRIMARY KEY(parent,id));
                CREATE TABLE IF NOT EXISTS documents (
                    id TEXT PRIMARY KEY, owner TEXT NOT NULL, logical TEXT NOT NULL, filename TEXT NOT NULL,
                    hash TEXT NOT NULL, metadata TEXT NOT NULL, uploaded TEXT NOT NULL,
                    status TEXT NOT NULL, step TEXT NOT NULL, error TEXT, parsed TEXT, draft TEXT,
                    active INTEGER NOT NULL DEFAULT 0, UNIQUE(owner,logical,hash,metadata));
                CREATE INDEX IF NOT EXISTS doc_owner ON documents(owner,logical,active);
                CREATE TABLE IF NOT EXISTS chunks (id INTEGER PRIMARY KEY, doc TEXT NOT NULL, owner TEXT NOT NULL,
                    ordinal INTEGER NOT NULL, body TEXT NOT NULL, UNIQUE(doc,ordinal));
                CREATE VIRTUAL TABLE IF NOT EXISTS chunk_fts USING fts5(terms);
                CREATE TABLE IF NOT EXISTS relations (id TEXT PRIMARY KEY, owner TEXT NOT NULL, doc TEXT NOT NULL,
                    chunk INTEGER NOT NULL, subject TEXT NOT NULL, predicate TEXT NOT NULL, object TEXT NOT NULL,
                    valid_from TEXT, valid_to TEXT, evidence TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS generations (id TEXT PRIMARY KEY, owner TEXT NOT NULL, config BLOB NOT NULL,
                    dimension INTEGER, status TEXT NOT NULL, error TEXT);
                CREATE TABLE IF NOT EXISTS vectors (generation TEXT NOT NULL, chunk INTEGER NOT NULL, vector TEXT NOT NULL,
                    PRIMARY KEY(generation,chunk));
                CREATE TABLE IF NOT EXISTS review_audit (id TEXT PRIMARY KEY, owner TEXT NOT NULL, doc TEXT NOT NULL,
                    at TEXT NOT NULL, decision TEXT NOT NULL, body TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS workers (id TEXT PRIMARY KEY, host TEXT NOT NULL, pid INTEGER NOT NULL,
                    started TEXT NOT NULL, beat TEXT NOT NULL, state TEXT NOT NULL, current TEXT,
                    processed INTEGER NOT NULL DEFAULT 0);
                CREATE TABLE IF NOT EXISTS recall_history (id INTEGER PRIMARY KEY, owner TEXT NOT NULL,
                    at TEXT NOT NULL, body BLOB NOT NULL);
                CREATE INDEX IF NOT EXISTS recall_owner ON recall_history(owner,id DESC);
            """)
            con.execute("BEGIN IMMEDIATE")
            for table, additions in {"owners": {"cleaner_config": "BLOB", "profile": "BLOB"},
                                     "documents": {"extraction": "TEXT", "review": "TEXT", "claim": "TEXT"},
                                     "relations": {"origin": "TEXT NOT NULL DEFAULT 'structured'", "claim_id": "TEXT"}}.items():
                columns = {r[1] for r in con.execute(f"PRAGMA table_info({table})")}
                for column, sql_type in additions.items():
                    if column not in columns:
                        con.execute(f"ALTER TABLE {table} ADD COLUMN {column} {sql_type}")

    @contextmanager
    def db(self):
        con = sqlite3.connect(self.root / "knowledge.sqlite3", timeout=20)
        con.row_factory = sqlite3.Row
        try:
            yield con
            con.commit()
        except BaseException:
            con.rollback()
            raise
        finally:
            con.close()

    def check_owner(self, owner):
        with self.store.db() as con:
            valid = con.execute("SELECT 1 FROM memory_owners WHERE id=?", (owner,)).fetchone()
        if not valid:
            with self.db() as con:
                row = con.execute("SELECT parent FROM libraries WHERE namespace=?", (owner,)).fetchone()
            with self.store.db() as con:
                valid = row and con.execute("SELECT 1 FROM memory_owners WHERE id=?", (row[0],)).fetchone()
            if not valid:
                raise ServiceError("FORBIDDEN", "私有用户不存在")

    def ensure(self, owner):
        self.check_owner(owner)
        with self.db() as con:
            con.execute("INSERT OR IGNORE INTO owners(owner) VALUES (?)", (owner,))

    def seal(self, value):
        return self.store.cipher.encrypt(packed(value).encode())

    def opened(self, blob):
        return json.loads(self.store.cipher.decrypt(blob))

    def library_owner(self, owner, library):
        if not isinstance(library, str):
            raise ServiceError("INVALID_INPUT", "知识库 ID 无效")
        if library in ("", "default"):
            return owner
        with self.db() as con:
            row = con.execute("SELECT namespace FROM libraries WHERE parent=? AND id=?", (owner, library)).fetchone()
        if row is None:
            raise ServiceError("NOT_FOUND", "知识库不存在或无权访问")
        return row[0]

    def libraries(self, owner):
        self.ensure(owner)
        with self.db() as con:
            scopes = con.execute("SELECT id,namespace FROM libraries WHERE parent=? ORDER BY rowid DESC", (owner,)).fetchall()
            items = []
            for library, namespace in [("default", owner), *scopes]:
                saved = con.execute("SELECT profile FROM owners WHERE owner=?", (namespace,)).fetchone()[0]
                total, review = con.execute(
                    "SELECT count(*),coalesce(sum(status='review'),0) FROM documents WHERE owner=?", (namespace,)
                ).fetchone()
                items.append({**PROFILE, **(self.opened(saved) if saved else {}), "id": library,
                              "total": total, "review": review})
        return items

    def create_library(self, owner, raw):
        if set(raw) - {"id", "name", "description"} or "name" not in raw:
            raise ServiceError("INVALID_INPUT", "创建知识库需要名称")
        library = raw.get("id", uuid.uuid4().hex)
        if not isinstance(library, str) or not re.fullmatch(r"[0-9a-f]{32}", library):
            raise ServiceError("INVALID_INPUT", "知识库标识无效")
        profile = self.profile_value({**PROFILE, "name": raw["name"], "description": raw.get("description", "")})
        self.ensure(owner)
        namespace = hashlib.sha256(f"knowledge-library:{owner}:{library}".encode()).hexdigest()
        with self.db() as con:
            con.execute("BEGIN IMMEDIATE")
            con.execute("INSERT OR IGNORE INTO libraries VALUES (?,?,?)", (library, owner, namespace))
            con.execute("INSERT OR IGNORE INTO owners(owner,profile) VALUES (?,?)", (namespace, self.seal(profile)))
        return {**self.profile(namespace), "id": library}

    @staticmethod
    def profile_value(raw):
        if not isinstance(raw, dict) or set(raw) != set(PROFILE):
            raise ServiceError("INVALID_INPUT", "请提交完整的知识库设置")
        name, description, icon, top_k, retrieval = (raw[key] for key in PROFILE)
        if (not isinstance(name, str) or not 1 <= len(name.strip()) <= 80
                or not isinstance(description, str) or len(description) > 500
                or icon not in ("library", "reports", "notes", "research")
                or type(top_k) is not int or not 1 <= top_k <= 20
                or retrieval not in RETRIEVAL_MODES):
            raise ServiceError("INVALID_INPUT", "知识库设置无效，请检查名称、描述、图标和检索范围")
        return {**raw, "name": name.strip(), "description": description.strip()}

    def profile(self, owner, raw=None):
        self.ensure(owner)
        with self.db() as con:
            if raw is None:
                saved = con.execute("SELECT profile FROM owners WHERE owner=?", (owner,)).fetchone()[0]
                return {**PROFILE, **(self.opened(saved) if saved else {})}
            profile = self.profile_value(raw)
            con.execute("UPDATE owners SET profile=? WHERE owner=?", (self.seal(profile), owner))
            return profile

    def recall_history(self, owner, page):
        if type(page) is not int or not 1 <= page <= (RECALL_HISTORY_LIMIT + 9) // 10:
            raise ServiceError("INVALID_INPUT", "召回记录页码无效")
        self.ensure(owner)
        with self.db() as con:
            con.execute("BEGIN")
            total = con.execute("SELECT COUNT(*) FROM recall_history WHERE owner=?", (owner,)).fetchone()[0]
            rows = con.execute("SELECT at,body FROM recall_history WHERE owner=? ORDER BY id DESC LIMIT 10 OFFSET ?",
                               (owner, (page - 1) * 10)).fetchall()
        return {"items": [{"at": row["at"], **self.opened(row["body"])} for row in rows],
                "total": total, "page": page, "page_size": 10}

    def recall(self, owner, **filters):
        profile = self.profile(owner)
        options = {"limit": profile["top_k"], "retrieval": profile["retrieval"], **filters}
        result = self.search(owner, **options)
        entry = {"filters": {**options, "as_of": result["as_of"]}, "hits": len(result["results"])}
        with self.db() as con:
            con.execute("INSERT INTO recall_history(owner,at,body) VALUES (?,?,?)",
                        (owner, utcnow().isoformat(), self.seal(entry)))
            con.execute("""DELETE FROM recall_history WHERE owner=? AND id IN
                        (SELECT id FROM recall_history WHERE owner=? ORDER BY id DESC LIMIT -1 OFFSET ?)""",
                        (owner, owner, RECALL_HISTORY_LIMIT))
        return result

    def _embedding_config(self, blob):
        saved = self.opened(blob) if blob else configuration({})
        return configuration(LOCAL_EMBEDDING) if self.require_embeddings and saved["provider"] == "none" else saved

    def config(self, owner, raw=None):
        self.ensure(owner)
        with self.db() as con:
            row = con.execute("SELECT config FROM owners WHERE owner=?", (owner,)).fetchone()
            cfg = self._embedding_config(row[0])
            if raw is not None:
                if not isinstance(raw, dict):
                    raise ServiceError("INVALID_CONFIG", "配置须为对象")
                provider = raw.get("provider", "none")
                if self.require_embeddings and provider == "none":
                    raise ServiceError("INVALID_CONFIG", "文本资料需要 Embedding 模型，请选择一个服务")
                base_url = endpoint_base(provider, raw.get("base_url", ""))
                same_destination = provider == cfg["provider"] and base_url == endpoint_base(cfg["provider"], cfg["base_url"])
                cfg = configuration({**raw, "base_url": base_url,
                                     "api_key": raw.get("api_key") or (cfg.get("api_key", "") if same_destination else "")},
                                    require_consent=False)
                con.execute("UPDATE owners SET config=?,revision=revision+1 WHERE owner=?", (self.seal(cfg), owner))
            active = con.execute("SELECT id,dimension,config FROM generations WHERE owner=? AND status='active'", (owner,)).fetchone()
        public = {k: v for k, v in cfg.items() if k != "api_key"}
        active_cfg = self.opened(active["config"]) if active else None
        ready = bool(active and active["dimension"])
        if ready and (index_identity(active_cfg) != index_identity(cfg) or active_cfg["allow_external"] != cfg["allow_external"]):
            index_state = "config_changed"
        elif ready:
            index_state = "ready"
        else:
            index_state = "disabled" if cfg["provider"] == "none" else "unbuilt"
        return {**public, "has_secret": bool(cfg.get("api_key")), "active_index": active["id"] if active else None,
                "dimension": active["dimension"] if active else None,
                "active_model": active_cfg["model"] if active_cfg else None, "index_state": index_state,
                "embeddings_required": self.require_embeddings}

    def private_config(self, owner):
        self.ensure(owner)
        with self.db() as con:
            raw = con.execute("SELECT config FROM owners WHERE owner=?", (owner,)).fetchone()[0]
        return self._embedding_config(raw)

    def test(self, owner):
        cfg = self.private_config(owner)
        if cfg["provider"] == "none":
            return {"status": "lexical_only", "dimension": None}
        vectors = self.adapter.embed(cfg, ["股票风险与营业收入", "供应链事件"])
        return {"status": "ok", "dimension": len(vectors[0]), "model": cfg["model"], "version": cfg["version"]}

    def review_digest(self, row):
        return hashlib.sha256(packed([row["hash"], row["metadata"], row["draft"], row["extraction"]]).encode()).hexdigest()

    def review(self, owner, did, decision=None, digest=None, approved_ids=None):
        self.ensure(owner)
        with self.db() as con:
            con.execute("BEGIN IMMEDIATE")
            row = self._row(con, owner, did)
            state = json.loads(row["extraction"]) if row["extraction"] else None
            current_digest = self.review_digest(row)
            if decision is not None:
                if row["status"] != "review" or not state or not state.get("complete"):
                    raise ServiceError("INVALID_STATE", "仅完整提取且待复核的资料可审阅")
                if digest != current_digest:
                    raise ServiceError("REVIEW_CHANGED", "复核批次已改变，请重新读取候选")
                if decision not in ("approve", "reject") or not isinstance(approved_ids, list) or any(not isinstance(v, str) for v in approved_ids):
                    raise ServiceError("INVALID_INPUT", "需要 approve/reject 与 approved_ids 列表")
                valid = {c["id"] for c in state["candidates"] if c["validated"]}
                if len(set(approved_ids)) != len(approved_ids) or not set(approved_ids) <= valid or (decision == "reject" and approved_ids):
                    raise ServiceError("INVALID_INPUT", "无依据或重复候选不可批准，reject 不接受候选")
                audit = {"digest": digest, "approved_ids": approved_ids, "at": utcnow().isoformat(), "decision": decision}
                con.execute("INSERT INTO review_audit VALUES (?,?,?,?,?,?)", (uuid.uuid4().hex, owner, did, audit["at"], decision, packed(audit)))
                con.execute("UPDATE documents SET review=?,status=?,step='reviewed' WHERE id=? AND owner=?",
                            (packed(audit), "pending" if decision == "approve" else "rejected", did, owner))
            return {"id": did, "digest": current_digest, "extraction": state, "review": audit if decision is not None else json.loads(row["review"]) if row["review"] else None,
                    "status": row["status"] if decision is None else "pending" if decision == "approve" else "rejected"}

    def requeue_for_rag(self, owner, did):
        with self.db() as con:
            con.execute("BEGIN IMMEDIATE")
            row = self._row(con, owner, did)
            if row["active"] or row["status"] not in ("failed", "review", "rejected"):
                raise ServiceError("INVALID_STATE", "仅未发布的失败、待审阅或已拒绝版本可重新入队")
            step = "chunked" if row["draft"] else "parsed" if row["parsed"] else "received"
            con.execute("UPDATE documents SET status='pending',step=?,error=NULL WHERE id=? AND owner=?", (step, did, owner))
        return self.document(owner, did)

    def metadata(self, value):
        allowed = {"source", "document_date", "available_date", "valid_to", "companies", "industries", "topics", "stock_codes"}
        if not isinstance(value, dict) or set(value) - allowed:
            raise ServiceError("INVALID_INPUT", "资料元数据无效")
        value = {"source": "用户上传", "document_date": None, "available_date": utcnow().date().isoformat(),
                 "valid_to": None, "companies": [], "industries": [], "topics": [], "stock_codes": [], **value}
        for key in ("document_date", "available_date", "valid_to"):
            if value[key] is not None:
                value[key] = day(value[key])
        if value["available_date"] is None:
            raise ServiceError("INVALID_INPUT", "可用日期不可为空")
        if value["valid_to"] and value["document_date"] and value["valid_to"] < value["document_date"]:
            raise ServiceError("INVALID_INPUT", "有效期结束早于文档日期")
        if not isinstance(value["source"], str) or not 1 <= len(value["source"]) <= 1000:
            raise ServiceError("INVALID_INPUT", "来源须非空")
        value["companies"] = company_labels(value["companies"])
        for key in ("industries", "topics", "stock_codes"):
            if not isinstance(value[key], list) or len(value[key]) > 40 or any(not isinstance(v, str) or not 1 <= len(v) <= 100 for v in value[key]):
                raise ServiceError("INVALID_INPUT", "元数据标签无效")
        if any(not stock_codes(code, explicit=True) for code in value["stock_codes"]):
            raise ServiceError("INVALID_INPUT", "股票代码标签无法规范")
        value["stock_codes"] = stock_codes(" ".join(value["stock_codes"]), explicit=True)
        return value

    @staticmethod
    def attachment_mime(suffix, raw):
        formats = {
            ".png": ("image/png", raw.startswith(b"\x89PNG\r\n\x1a\n")),
            ".jpg": ("image/jpeg", raw.startswith(b"\xff\xd8\xff")),
            ".jpeg": ("image/jpeg", raw.startswith(b"\xff\xd8\xff")),
            ".webp": ("image/webp", raw.startswith(b"RIFF") and raw[8:12] == b"WEBP"),
            ".pdf": ("application/pdf", raw.startswith(b"%PDF-")),
        }
        mime, signature = formats.get(suffix, (None, False))
        if not signature:
            raise ServiceError("FORMAT_UNSUPPORTED", "附件格式与内容不匹配，或需要先提取文本")
        return mime

    def upload(self, owner, filename, raw, metadata=None, logical=None, *, chunk_size=1600, origin=None, segmentation=None):
        self.ensure(owner)
        suffix = Path(filename).suffix.lower() if isinstance(filename, str) else ""
        image = suffix in (".png", ".jpg", ".jpeg", ".webp")
        if (not isinstance(filename, str) or Path(filename).name != filename or "/" in filename or "\\" in filename
                or len(filename) > 200 or not (suffix in FORMATS or image)):
            raise ServiceError("FORMAT_UNSUPPORTED", "请选择受支持的知识库文档或图像附件，仅传文件名")
        if not isinstance(raw, bytes) or not 1 <= len(raw) <= 10 * 1024 * 1024:
            raise ServiceError("FILE_LIMIT", "原文件须为 1 字节至 10 MiB")
        if image:
            self.attachment_mime(suffix, raw)
            if len(raw) > 1_500_000:
                raise ServiceError("FILE_LIMIT", "图像附件须小于 1.5 MB")
        meta = self.metadata(metadata or {})
        options = segment_options(chunk_size, segmentation)
        if chunk_size != 1600:
            meta["chunk_size"] = chunk_size
        if options is not None:
            meta["segmentation"] = options
        if origin:
            meta["origin"] = origin
        logical = logical or filename
        if not isinstance(logical, str) or not 1 <= len(logical) <= 200:
            raise ServiceError("INVALID_INPUT", "逻辑资料名称无效")
        fingerprint = hashlib.sha256(raw).hexdigest()
        with self.db() as con:
            con.execute("BEGIN IMMEDIATE")
            row = None
            companies = {company_key(name) for name in meta["companies"]}
            if origin and "fetched_at" in origin:
                latest = con.execute(
                    "SELECT id,hash,metadata FROM documents WHERE owner=? AND logical=? ORDER BY uploaded DESC,id DESC LIMIT 1",
                    (owner, logical)).fetchone()
                if latest and latest["hash"] == fingerprint:
                    previous = json.loads(latest["metadata"])
                    if (previous.get("chunk_size", 1600) == chunk_size and previous.get("segmentation") == options
                            and set(previous.get("topics", [])) == set(meta["topics"])
                            and {company_key(name) for name in previous.get("companies", [])} == companies):
                        row = latest
            if row is None:
                row = con.execute("SELECT id FROM documents WHERE owner=? AND logical=? AND hash=? AND metadata=?",
                                  (owner, logical, fingerprint, packed(meta))).fetchone()
            if row is None and companies:
                for candidate in con.execute("SELECT id,metadata FROM documents WHERE owner=? AND logical=? AND hash=?",
                                             (owner, logical, fingerprint)):
                    previous = json.loads(candidate["metadata"])
                    previous.pop("company_labels_from", None)
                    if ({company_key(name) for name in previous.get("companies", [])} == companies
                            and {**previous, "companies": meta["companies"]} == meta):
                        row = candidate
                        break
            if row:
                did = row[0]
            else:
                did = uuid.uuid4().hex
                folder = self.root / owner
                atomic_write(folder / (did + ".bin"), self.store.cipher.encrypt(raw))
                status, step = ("ready", "attachment") if image else ("pending", "received")
                con.execute("INSERT INTO documents(id,owner,logical,filename,hash,metadata,uploaded,status,step) VALUES (?,?,?,?,?,?,?,?,?)",
                            (did, owner, logical, filename, fingerprint, packed(meta), utcnow().isoformat(), status, step))
                con.execute("UPDATE owners SET revision=revision+1 WHERE owner=?", (owner,))
        return self.document(owner, did)

    def stage_company_labels(self, owner, did, labels):
        names = company_labels(labels)
        if not names:
            raise ServiceError("INVALID_INPUT", "请先确认至少一个公司标签")
        requested = {company_key(name) for name in names}
        self.check_owner(owner)
        target = None
        try:
            with self.db() as con:
                con.execute("BEGIN IMMEDIATE")
                source = self._row(con, owner, did)
                logical = source["logical"]
                existing = con.execute("""SELECT * FROM documents WHERE owner=? AND logical=? AND status!='deleting'
                    AND json_extract(metadata,'$.company_labels_from')=? ORDER BY uploaded DESC,id DESC""",
                                       (owner, logical, did))
                for row in existing:
                    if {company_key(name) for name in json.loads(row["metadata"])["companies"]} == requested:
                        return self._summary(row)
                self._require_company_label_source(con, owner, logical, did)
                meta = json.loads(source["metadata"])
                if meta.get("companies"):
                    raise ServiceError("LABEL_SOURCE_CHANGED", "该版本已有公司标签，请重新核对当前资料")
                self._require_company_label_slot(con, owner, logical)
                fragments = con.execute("SELECT ordinal,body FROM chunks WHERE owner=? AND doc=? ORDER BY ordinal",
                                        (owner, did)).fetchall()
                if not fragments or any(ordinal != row["ordinal"] for ordinal, row in enumerate(fragments)):
                    raise ServiceError("INVALID_STATE", "源版本的已发布分段不完整，需要重新检查资料")
                draft = json.loads(source["draft"] or "{}")
                draft["chunks"] = [json.loads(row["body"]) for row in fragments]
                version = uuid.uuid4().hex
                if "legacy" not in meta:
                    try:
                        encrypted = (self.root / owner / (did + ".bin")).read_bytes()
                        content = self.store.cipher.decrypt(encrypted)
                    except (OSError, InvalidToken):
                        raise ServiceError("LABEL_ORIGINAL_UNAVAILABLE", "源版本的原件无法读取，请先恢复原件") from None
                    if hashlib.sha256(content).hexdigest() != source["hash"]:
                        raise ServiceError("LABEL_ORIGINAL_UNAVAILABLE", "源版本的原件与已发布内容不一致")
                    target = self.root / owner / (version + ".bin")
                    atomic_write(target, encrypted)
                meta.update(companies=names, company_labels_from=did)
                con.execute("""INSERT INTO documents(id,owner,logical,filename,hash,metadata,uploaded,status,step,parsed,draft)
                    VALUES (?,?,?,?,?,?,?,'pending','chunked',?,?)""",
                            (version, owner, logical, source["filename"], source["hash"], packed(meta),
                             utcnow().isoformat(), source["parsed"], packed(draft)))
                con.execute("UPDATE owners SET revision=revision+1 WHERE owner=?", (owner,))
                result = self._summary(self._row(con, owner, version))
            return result
        except BaseException:
            if target is not None:
                with suppress(OSError):
                    target.unlink(missing_ok=True)
            raise

    @staticmethod
    def _require_company_label_source(con, owner, logical, source):
        if not con.execute("""SELECT 1 FROM documents WHERE owner=? AND logical=? AND id=?
                    AND active=1 AND status='ready' AND step!='attachment'""", (owner, logical, source)).fetchone():
            raise ServiceError("LABEL_SOURCE_CHANGED", ERRORS["LABEL_SOURCE_CHANGED"])

    @staticmethod
    def _require_company_label_slot(con, owner, logical):
        if con.execute("SELECT 1 FROM documents WHERE owner=? AND logical=? AND status IN ('pending','processing') LIMIT 1",
                       (owner, logical)).fetchone():
            raise ServiceError("LABEL_VERSION_PENDING", "该资料已有待处理版本，请完成后重新预检")

    def _row(self, con, owner, did):
        row = con.execute("SELECT * FROM documents WHERE id=? AND owner=?", (did, owner)).fetchone()
        if row is None:
            raise ServiceError("NOT_FOUND", "资料不存在或无权访问")
        return row

    def _summary(self, row, detail=False):
        # Shared by document() and catalog(): one row in, the same list shape out.
        result = {k: row[k] for k in ("id", "logical", "filename", "hash", "uploaded", "status", "step", "error", "active")}
        result["metadata"] = json.loads(row["metadata"])
        draft = json.loads(row["draft"]) if row["draft"] else {}
        result["warnings"] = draft.get("warnings", [])
        result["needs_review"] = bool(result["warnings"]) or row["status"] == "review"
        result["extraction"] = json.loads(row["extraction"]) if detail and row["extraction"] else None
        result["review"] = json.loads(row["review"]) if row["review"] else None
        result["error_message"] = ERRORS.get(row["error"], row["error"])
        return result

    def document(self, owner, did, detail=False):
        self.ensure(owner)
        with self.db() as con:
            if detail:
                con.execute("BEGIN")
            row = dict(self._row(con, owner, did))
            result = self._summary(row, detail)
            if detail:
                chunks = [json.loads(r[0]) for r in con.execute("SELECT body FROM chunks WHERE doc=? AND owner=? ORDER BY ordinal", (did, owner))]
                generation = con.execute("SELECT id,dimension FROM generations WHERE owner=? AND status='active'",
                                         (owner,)).fetchone()
                indexed = con.execute("""SELECT COUNT(*) FROM chunks c JOIN vectors v
                    ON v.generation=? AND v.chunk=c.id WHERE c.doc=? AND c.owner=?""",
                                      (generation["id"], did, owner)).fetchone()[0] if generation else 0
                result["vector_index"] = {"indexed": indexed, "total": len(chunks),
                                          "dimension": generation["dimension"] if indexed else None}
                if not chunks and row["draft"]:
                    chunks = json.loads(row["draft"]).get("chunks", [])
                result["chunks"] = chunks
                result["relations"] = [dict(r) for r in con.execute("SELECT * FROM relations WHERE doc=? AND owner=?", (did, owner))]
        return result

    def model_attachment(self, owner, did, limit):
        with self.db() as con:
            row = self._row(con, owner, did)
            if row["status"] != "ready":
                raise ServiceError("WORKFLOW_VALUE", "附件尚未就绪")
            try:
                raw = self.store.cipher.decrypt((self.root / owner / (did + ".bin")).read_bytes())
            except OSError:
                raise ServiceError("NOT_FOUND", "附件原件已不可用") from None
            if len(raw) > limit:
                raise ServiceError("INPUT_TOO_LARGE", "视觉附件合计最多 1.5 MB")
            name = row["filename"]
            return self.attachment_mime(Path(name).suffix.lower(), raw), name, raw

    def catalog(self, owner, *, limit=50, offset=0, status=None, q="", order="desc"):
        # Paged summaries: one query per page instead of one query per document.
        self.ensure(owner)
        if limit is not None and (type(limit) is not int or not 1 <= limit <= 500):
            raise ServiceError("INVALID_INPUT", "每页条数须为 1–500，或省略表示全部")
        if type(offset) is not int or offset < 0:
            raise ServiceError("INVALID_INPUT", "分页偏移须为非负整数")
        if status is not None and status not in STATES:
            raise ServiceError("INVALID_INPUT", "资料状态无效")
        if not isinstance(q, str) or len(q) > 200 or order not in ("asc", "desc"):
            raise ServiceError("INVALID_INPUT", "文档关键词或排序无效")
        clause, params = "owner=?", [owner]
        if status:
            clause += " AND status=?"
            params.append(status)
        if q.strip():
            clause += " AND instr(normalized_name(filename || ' ' || logical || ' ' || coalesce(json_extract(metadata,'$.origin.title'),'')),?) > 0"
            params.append(normalized_name(q.strip()))
        with self.db() as con:
            con.create_function("normalized_name", 1, normalized_name, deterministic=True)
            con.execute("BEGIN")
            total = con.execute(f"SELECT COUNT(*) FROM documents WHERE {clause}", params).fetchone()[0]
            statement = f"SELECT * FROM documents WHERE {clause} ORDER BY uploaded {order},id"
            if limit is not None:
                statement += " LIMIT ? OFFSET ?"
                params += [limit, offset]
            rows = [dict(row) for row in con.execute(statement, params)]
            review = con.execute("SELECT COUNT(*) FROM documents WHERE owner=? AND status='review'", (owner,)).fetchone()[0]
        return {"items": [self._summary(row) for row in rows], "total": total, "review": review,
                "limit": limit, "offset": offset}

    def listing(self, owner):
        return self.catalog(owner, limit=None)["items"]

    def versions(self, owner, logical):
        self.ensure(owner)
        with self.db() as con:
            return [dict(row) for row in con.execute("SELECT id,logical,active,status,uploaded FROM documents WHERE owner=? AND logical=? ORDER BY uploaded,id",
                                                     (owner, logical))]

    def citation(self, owner, citation_id):
        if not isinstance(citation_id, str) or not re.fullmatch(r"(?:[a-f0-9]{32}|[a-f0-9]{64}):[0-9]{1,8}", citation_id):
            raise ServiceError("INVALID_INPUT", "引用 ID 无效")
        did, ordinal = citation_id.split(":")
        item = self.document(owner, self.resolve_document(owner, did))
        with self.db() as con:
            row = con.execute("SELECT body FROM chunks WHERE doc=? AND owner=? AND ordinal=?",
                              (item["id"], owner, int(ordinal))).fetchone()
        if row is None:
            raise ServiceError("NOT_FOUND", "引用不存在或已删除")
        return {"citation_id": citation_id, "document": item, "chunk": json.loads(row[0])}

    def resolve_document(self, owner, did):
        if isinstance(did, str) and re.fullmatch(r"[a-f0-9]{64}", did):
            resolved = historical_document_id(owner, did)
            doc = self.document(owner, resolved)
            if doc["metadata"].get("legacy", {}).get("id") != did:
                raise ServiceError("NOT_FOUND", "历史资料不存在或无权访问")
            return resolved
        return did

    def original(self, owner, did):
        item = self.document(owner, did)
        if "legacy" in item["metadata"]:
            raise ServiceError("NOT_FOUND", "旧库仅保存文本分段，原始文件不可用")
        try:
            raw = (self.root / owner / (did + ".bin")).read_bytes()
        except FileNotFoundError:
            raise ServiceError("NOT_FOUND", "原始文件已不存在") from None
        return item["filename"], self.store.cipher.decrypt(raw)

    def retry(self, owner, did):
        with self.db() as con:
            con.execute("BEGIN IMMEDIATE")
            row = self._row(con, owner, did)
            if row["status"] != "failed":
                raise ServiceError("INVALID_STATE", "只能重试失败任务")
            if parent := json.loads(row["metadata"]).get("company_labels_from"):
                self._require_company_label_source(con, owner, row["logical"], parent)
                self._require_company_label_slot(con, owner, row["logical"])
            con.execute("UPDATE documents SET status='pending',error=NULL WHERE id=? AND owner=?", (did, owner))
        return self.document(owner, did)

    def recover(self):
        # Explicit worker startup recovery; web requests never reset a running worker.
        with self.db() as con:
            con.execute("UPDATE documents SET status='failed',error='INTERRUPTED',claim=NULL WHERE status='processing'")

    def process_one(self, on_start=None, *, target=None):
        claim = uuid.uuid4().hex
        with self.db() as con:
            con.execute("BEGIN IMMEDIATE")
            sql = "SELECT * FROM documents WHERE status='pending'"
            row = (con.execute(sql + " AND owner=? AND id=?", target) if target else
                   con.execute(sql + " ORDER BY uploaded,id LIMIT 1")).fetchone()
            if row is None:
                return None
            item = dict(row)
            con.execute("UPDATE documents SET status='processing',error=NULL,claim=? WHERE id=?", (claim, item["id"]))
        owner, did = item["owner"], item["id"]
        try:
            if on_start is not None:
                on_start(did)
            meta = json.loads(item["metadata"])
            parent = meta.get("company_labels_from")
            if parent:
                with self.db() as con:
                    self._require_company_label_source(con, owner, item["logical"], parent)
            if item["draft"]:
                draft = json.loads(item["draft"])
            else:
                if item["parsed"]:
                    parsed = json.loads(item["parsed"])
                else:
                    raw = self.store.cipher.decrypt((self.root / owner / (did + ".bin")).read_bytes())
                    parsed = parse(item["filename"], raw)
                    self._checkpoint(owner, did, claim, "parsed", "parsed", parsed)
                draft = clean(parsed, meta.get("chunk_size", 1600), meta.get("segmentation"))
            if not draft["chunks"]:
                raise ServiceError("REVIEW_REQUIRED", "清洗后没有有效内容")
            self._checkpoint(owner, did, claim, "chunked", "draft", draft)
            reviewed = json.loads(item["review"]) if item["review"] else None
            # Finish approvals written by older consoles without asking a model to extract anything.
            if reviewed and reviewed["decision"] == "approve":
                with self.db() as con:
                    row = self._row(con, owner, did)
                    if not row["extraction"] or self.review_digest(row) != reviewed["digest"]:
                        raise ServiceError("REVIEW_CHANGED", "审批证据不一致，不能发布")
                    state = json.loads(row["extraction"])
                approved = {c["id"] for c in state["candidates"] if c["validated"]} & set(reviewed["approved_ids"])
                for ordinal, chunk in enumerate(draft["chunks"]):
                    chunk["semantic_reviewed"] = True
                    chunk["extractions"] = [c for c in state["candidates"] if c["id"] in approved and c["chunk"] == ordinal]
            with self.db() as con:
                con.execute("BEGIN IMMEDIATE")
                self._claimed(con, owner, did, claim)
                active = con.execute("SELECT * FROM generations WHERE owner=? AND status='active'", (owner,)).fetchone()
                con.execute("UPDATE documents SET step='indexing' WHERE id=? AND owner=?", (did, owner))
            if self.require_embeddings:
                configured = self.private_config(owner)
                if not active or not active["dimension"] or index_identity(self.opened(active["config"])) != index_identity(configured):
                    if not local_endpoint(configured):
                        raise ServiceError("EMBEDDING_REBUILD_REQUIRED", ERRORS["EMBEDDING_REBUILD_REQUIRED"], True)
                    # Files from the same batch may enter the queue during the first model probe.
                    for attempt in range(3):
                        try:
                            self.rebuild(owner, local_only=True)
                            break
                        except ServiceError as error:
                            if error.code != "INDEX_CHANGED" or attempt == 2:
                                raise
                            with self.db() as con:
                                self._claimed(con, owner, did, claim)
                    with self.db() as con:
                        active = con.execute("SELECT * FROM generations WHERE owner=? AND status='active'", (owner,)).fetchone()

            def authorize_import():
                with self.db() as con:
                    self._claimed(con, owner, did, claim)
                return self.authorized_config(owner, active["config"], require_current=self.require_embeddings)

            vectors = self._embed(authorize_import(), draft["chunks"], authorize=authorize_import) if active else []
            if self.require_embeddings and len(vectors) != len(draft["chunks"]):
                raise ServiceError("EMBEDDING_INVALID", ERRORS["EMBEDDING_INVALID"])
            if vectors and len(vectors[0]) != active["dimension"]:
                raise ServiceError("EMBEDDING_DIMENSION", "模型维度已改变，请重建索引")
            with self.db() as con:
                con.execute("BEGIN IMMEDIATE")
                row = self._claimed(con, owner, did, claim)
                current = con.execute("SELECT id FROM generations WHERE owner=? AND status='active'", (owner,)).fetchone()
                if (current[0] if current else None) != (active["id"] if active else None):
                    raise ServiceError("INDEX_CHANGED", "索引已切换，请重试当前步骤", True)
                if self.require_embeddings:
                    config_blob = con.execute("SELECT config FROM owners WHERE owner=?", (owner,)).fetchone()[0]
                    self._authorize_generation(self.opened(active["config"]), self._embedding_config(config_blob), require_current=True)
                newer = con.execute("""SELECT 1 FROM documents WHERE owner=? AND logical=? AND status='ready'
                    AND step='indexed' AND (uploaded,id) > (?,?) LIMIT 1""",
                    (owner, row["logical"], row["uploaded"], did)).fetchone()
                if parent:
                    self._require_company_label_source(con, owner, row["logical"], parent)
                    if newer:
                        raise ServiceError("LABEL_SOURCE_CHANGED", ERRORS["LABEL_SOURCE_CHANGED"])
                publish = meta.get("legacy", {}).get("active", True) and not newer
                if publish:
                    con.execute("UPDATE documents SET active=0 WHERE owner=? AND logical=?", (owner, row["logical"]))
                for ordinal, chunk in enumerate(draft["chunks"]):
                    chunk["stock_codes"] = sorted(set(stock_codes(chunk["text"]) + [
                        code for key, value in chunk["fields"].items()
                        if key.strip().casefold() in ("股票代码", "证券代码", "stock_code", "ticker")
                        for code in stock_codes(str(value), explicit=True)]))
                    chunk["entities"] = {k: chunk["fields"][k] for k in ("company", "industry", "subject", "object", "event", "person") if k in chunk["fields"]}
                    cid = con.execute("INSERT INTO chunks(doc,owner,ordinal,body) VALUES (?,?,?,?)",
                                      (did, owner, ordinal, packed(chunk))).lastrowid
                    index_text = " ".join((chunk.get("heading", ""), chunk["text"], row["metadata"]))
                    con.execute("INSERT INTO chunk_fts(rowid,terms) VALUES (?,?)", (cid, " ".join(terms(index_text))))
                    if vectors:
                        con.execute("INSERT INTO vectors VALUES (?,?,?)", (active["id"], cid, packed(vectors[ordinal])))
                    self._relations(con, owner, did, cid, chunk, json.loads(row["metadata"]))
                    for candidate in chunk.get("extractions", []):
                        if candidate["kind"] == "relation" and candidate["assertion"] == "asserted":
                            con.execute("INSERT INTO relations(id,owner,doc,chunk,subject,predicate,object,valid_from,valid_to,evidence,origin,claim_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                                        (uuid.uuid4().hex, owner, did, cid, candidate["subject"], candidate["predicate"], candidate["object"],
                                         candidate["valid_from"], candidate["valid_to"], candidate["quote"], "model_reviewed", candidate["id"]))
                con.execute("UPDATE documents SET active=?,status='ready',step='indexed',error=NULL,claim=NULL WHERE id=? AND owner=?",
                            (int(publish), did, owner))
                con.execute("UPDATE owners SET revision=revision+1 WHERE owner=?", (owner,))
        except BaseException as exc:
            code = (exc.code if isinstance(exc, ServiceError) else "INTERRUPTED" if not isinstance(exc, Exception)
                    else "UNSUPPORTED_ENCODING" if isinstance(exc, UnicodeDecodeError) else "PARSE_OR_IMPORT_FAILED")
            with self.db() as con:
                con.execute("""UPDATE documents SET status='failed',error=?,claim=NULL
                    WHERE id=? AND owner=? AND status='processing' AND claim=?""", (code, did, owner, claim))
            if not isinstance(exc, Exception):
                raise
        try:
            return self.document(owner, did)
        except ServiceError:
            return {"id": did, "status": "deleted"}

    def _claimed(self, con, owner, did, claim):
        row = self._row(con, owner, did)
        if row["status"] != "processing" or row["claim"] != claim:
            raise ServiceError("INTERRUPTED", "处理任务已被替换或撤销")
        return row

    def _checkpoint(self, owner, did, claim, step, column, value):
        with self.db() as con:
            con.execute("BEGIN IMMEDIATE")
            self._claimed(con, owner, did, claim)
            con.execute(f"UPDATE documents SET {column}=?,step=? WHERE id=? AND owner=?", (packed(value), step, did, owner))

    def authorized_config(self, owner, blob, *, require_current=False):
        return self._authorize_generation(self.opened(blob), self.private_config(owner), require_current=require_current)

    @staticmethod
    def _authorize_generation(cfg, current, *, require_current):
        same_destination = (current["provider"] == cfg["provider"]
                            and endpoint_base(current["provider"], current["base_url"]) == endpoint_base(cfg["provider"], cfg["base_url"]))
        if (cfg["provider"] != "none" and not local_endpoint(cfg)
                and (not current["allow_external"] or not same_destination)):
            raise ServiceError("EXTERNAL_CONSENT", "旧索引的外发授权已撤销，请按当前配置重建索引")
        if require_current and index_identity(cfg) != index_identity(current):
            raise ServiceError("INDEX_CHANGED", "Embedding 配置已变更，请按当前配置重建索引后重试", True)
        return {**cfg, "api_key": current.get("api_key", "")} if same_destination else cfg

    def _embed(self, cfg, chunks, *, authorize=None):
        vectors = []
        for start in range(0, len(chunks), 16):
            if authorize:
                cfg = authorize() or cfg
            batch = chunks[start:start + 16]
            result = self.adapter.embed(cfg, [c["text"] for c in batch])
            if cfg["provider"] != "none" and (len(result) != len(batch) or any(not vector for vector in result)):
                raise ServiceError("EMBEDDING_INVALID", ERRORS["EMBEDDING_INVALID"])
            vectors.extend(result)
        if vectors and len({len(v) for v in vectors}) != 1:
            raise ServiceError("EMBEDDING_DIMENSION", "批次间向量维度不一致")
        return vectors

    def _relations(self, con, owner, did, cid, chunk, meta):
        fields = chunk.get("normalized_fields", chunk["fields"])
        if chunk["location"].get("extracted_text_offset", 0) != 0:
            return
        if not all(isinstance(fields.get(k), str) and fields[k].strip() for k in ("subject", "predicate", "object")):
            return
        if fields.get("assertion", "asserted") != "asserted":
            return
        if any(len(fields[key]) > maximum for key, maximum in (("subject", 200), ("predicate", 100), ("object", 200))):
            raise ServiceError("REVIEW_REQUIRED", "关系实体或谓词过长，不能截断原始含义")
        start = fields.get("valid_from")
        end = fields.get("valid_to")
        if start:
            start = day(start)
        if end:
            end = day(end)
        if start and end and start > end:
            raise ServiceError("REVIEW_REQUIRED", "关系有效期无效")
        con.execute("INSERT INTO relations(id,owner,doc,chunk,subject,predicate,object,valid_from,valid_to,evidence) VALUES (?,?,?,?,?,?,?,?,?,?)", (uuid.uuid4().hex, owner, did, cid,
                    fields["subject"], fields["predicate"], fields["object"], start, end, packed(chunk["fields"])))

    def rebuild(self, owner, *, local_only=False):
        self.ensure(owner)
        gid = uuid.uuid4().hex
        with self.db() as con:
            con.execute("BEGIN IMMEDIATE")
            revision, blob = con.execute("SELECT revision,config FROM owners WHERE owner=?", (owner,)).fetchone()
            cfg = self._embedding_config(blob)
            if local_only and not local_endpoint(cfg):
                raise ServiceError("EMBEDDING_REBUILD_REQUIRED", ERRORS["EMBEDDING_REBUILD_REQUIRED"], True)
            rows = con.execute("SELECT c.id,c.body " + SEARCHABLE_CHUNKS + " ORDER BY c.id", (owner, owner)).fetchall()
            con.execute("INSERT INTO generations VALUES (?,?,?,NULL,'building',NULL)", (gid, owner, self.seal(cfg)))
        try:
            def authorize_build():
                with self.db() as con:
                    current = con.execute("SELECT revision FROM owners WHERE owner=?", (owner,)).fetchone()[0]
                if current != revision:
                    raise ServiceError("INDEX_CHANGED", "资料或外发授权在重建期间改变，停止后续批次", True)
                configuration(cfg)
            vectors = self._embed(cfg, [json.loads(r["body"]) for r in rows], authorize=authorize_build)
            authorize_build()
            # Probe an empty index so dimension metadata is still known.
            if vectors:
                dimension = len(vectors[0])
            elif cfg["provider"] != "none":
                probe = self.adapter.embed(cfg, ["维度测试"])
                if len(probe) != 1 or not probe[0]:
                    raise ServiceError("EMBEDDING_INVALID", ERRORS["EMBEDDING_INVALID"])
                dimension = len(probe[0])
            else:
                dimension = None
            with self.db() as con:
                con.execute("BEGIN IMMEDIATE")
                current = con.execute("SELECT revision FROM owners WHERE owner=?", (owner,)).fetchone()[0]
                if current != revision:
                    raise ServiceError("INDEX_CHANGED", "资料在重建期间改变，原索引保留，请重试", True)
                con.executemany("INSERT INTO vectors VALUES (?,?,?)", [(gid, r["id"], packed(v)) for r, v in zip(rows, vectors, strict=False)])
                con.execute("UPDATE generations SET status='retired' WHERE owner=? AND status='active'", (owner,))
                con.execute("UPDATE generations SET status='active',dimension=? WHERE id=?", (dimension, gid))
                con.execute("UPDATE owners SET revision=revision+1 WHERE owner=?", (owner,))
        except BaseException as exc:
            with self.db() as con:
                con.execute("UPDATE generations SET status='failed',error=? WHERE id=?", (exc.code if isinstance(exc, ServiceError) else 'EMBEDDING_FAILED', gid))
            raise
        return {"id": gid, "status": "active", "dimension": dimension, "chunks": len(rows), "model": cfg["model"], "version": cfg["version"]}

    def backfill_embeddings(self, *, apply=False):
        """Inspect coverage across searchable versions; rebuild local indexes only."""
        with self.db() as con:
            scopes = con.execute("""SELECT DISTINCT owner FROM documents
                WHERE status='ready' AND active=1 AND step!='attachment' ORDER BY owner""").fetchall()
        results = []
        for (owner,) in scopes:
            row = {"namespace": owner}
            try:
                self.profile(owner)  # Validate the namespace belongs to the selected vault before rebuilding.
                cfg = self.private_config(owner)
                with self.db() as con:
                    active = con.execute("SELECT id,config,dimension FROM generations WHERE owner=? AND status='active'",
                                         (owner,)).fetchone()
                    total, indexed = con.execute(
                        "SELECT COUNT(*),COUNT((SELECT 1 FROM vectors WHERE generation=? AND chunk=c.id)) " + SEARCHABLE_CHUNKS,
                        (active["id"] if active else None, owner, owner)).fetchone()
                row.update(total=total, indexed=indexed, model=cfg["model"])
                if not total or active and active["dimension"] and indexed == total and index_identity(self.opened(active["config"])) == index_identity(cfg):
                    row["status"] = "current"
                elif not local_endpoint(cfg):
                    row["status"] = "manual_remote_rebuild"
                elif apply:
                    rebuilt = self.rebuild(owner, local_only=True)
                    row.update(status="rebuilt", total=rebuilt["chunks"], indexed=rebuilt["chunks"], dimension=rebuilt["dimension"])
                else:
                    row["status"] = "planned"
            except ServiceError as error:
                row.update(status="failed", code=error.code, error=error.message)
            except InvalidToken:
                row.update(status="failed", code="SECRET_CONFIG", error="当前密钥库无法读取此知识库的配置")
            results.append(row)
        return {"applied": apply, "libraries": results}

    def indexes(self, owner):
        self.ensure(owner)
        with self.db() as con:
            rows = con.execute("SELECT id,status,dimension,error,config FROM generations WHERE owner=? ORDER BY rowid DESC", (owner,)).fetchall()
        return [{**{k: row[k] for k in ("id", "status", "dimension", "error")},
                 "model": self.opened(row["config"])["model"], "version": self.opened(row["config"])["version"],
                 "fingerprint": hashlib.sha256(packed({k: v for k, v in self.opened(row["config"]).items() if k != "api_key"}).encode()).hexdigest()} for row in rows]

    def heartbeat(self, host, pid, *, state, current=None, processed=0, started=None):
        # The worker is a separate process, so liveness cannot live in memory: SQLite is
        # the only thing it shares with the console. Only one worker runs at a time
        # (process_lock), so the table keeps the latest beat rather than a history.
        if state not in ("idle", "busy", "stopped"):
            raise ServiceError("INVALID_INPUT", "心跳状态无效")
        now = utcnow().isoformat()
        started = started or now
        wid = f"{host}:{pid}:{started}"
        with self.db() as con:
            con.execute("DELETE FROM workers")
            con.execute("INSERT INTO workers(id,host,pid,started,beat,state,current,processed) VALUES (?,?,?,?,?,?,?,?)",
                        (wid, str(host), int(pid), started, now, state, current, int(processed)))
        return {"id": wid, "state": state, "beat": now}

    def worker_status(self):
        # "Never started" and "went silent" are different problems for the operator: the
        # first needs the command, the second needs a look at the process. Keep them apart.
        with self.db() as con:
            row = con.execute("SELECT * FROM workers ORDER BY beat DESC, rowid DESC LIMIT 1").fetchone()
        if row is None:
            return {"seen": False, "online": False, "state": None, "beat": None, "age": None,
                    "host": None, "pid": None, "processed": 0, "current": None,
                    "current_logical": None, "stale_after": WORKER_STALE}
        age = round(max((utcnow() - datetime.fromisoformat(row["beat"])).total_seconds(), 0.0), 1)
        return {"seen": True, "online": row["state"] != "stopped" and age <= WORKER_STALE,
                "state": row["state"], "beat": row["beat"], "age": age, "host": row["host"],
                "pid": row["pid"], "processed": row["processed"], "current": row["current"],
                "current_logical": None, "stale_after": WORKER_STALE}

    def queue(self, owner, *, limit=5):
        # One GROUP BY feeds the console status bar; the document list has its own paging.
        # Kept cheap on purpose: the console polls this every few seconds.
        self.ensure(owner)
        if type(limit) is not int or not 1 <= limit <= 20:
            raise ServiceError("INVALID_INPUT", "待办条数须为 1–20")
        with self.db() as con:
            counts = dict(con.execute("SELECT status, COUNT(*) FROM documents WHERE owner=? GROUP BY status", (owner,)))
            attention = []
            for row in con.execute("SELECT id,logical,filename,status,error,uploaded FROM documents "
                                   "WHERE owner=? AND status IN ('failed','review') "
                                   "ORDER BY CASE status WHEN 'failed' THEN 0 ELSE 1 END, uploaded DESC, id LIMIT ?",
                                   (owner, limit)):
                item = dict(row)
                item["error_message"] = ERRORS.get(item["error"], item["error"])
                attention.append(item)
        worker = self.worker_status()
        if worker["current"]:
            # A worker imports for every owner. Name the document only when it is this
            # caller's; another owner's import is not this caller's business.
            with self.db() as con:
                own = con.execute("SELECT logical FROM documents WHERE id=? AND owner=?",
                                  (worker["current"], owner)).fetchone()
            worker["current_logical"] = own["logical"] if own else None
            if own is None:
                worker["current"] = None
        counts = {state: counts.get(state, 0) for state in STATES}
        return {"counts": counts, "total": sum(counts.values()),
                "waiting": counts["pending"] + counts["processing"],
                "attention": attention, "worker": worker}

    def retire(self, owner, did):
        # Withdraws a version from retrieval while keeping its encrypted original:
        # deletion cannot be undone, so "revoke" must not be mapped onto it. Older
        # versions stay inactive because retirement is not a rollback.
        self.ensure(owner)
        with self.db() as con:
            con.execute("BEGIN IMMEDIATE")
            row = self._row(con, owner, did)
            if not row["active"]:
                raise ServiceError("INVALID_STATE", "该版本未激活，无需撤销")
            con.execute("UPDATE documents SET active=0 WHERE id=? AND owner=?", (did, owner))
            con.execute("UPDATE owners SET revision=revision+1 WHERE owner=?", (owner,))
        return {"id": did, "status": "retired"}

    def delete(self, owner, did):
        self.ensure(owner)
        with self.db() as con:
            self._row(con, owner, did)
            con.execute("UPDATE documents SET active=0,status='deleting',claim=NULL WHERE owner=? AND id=?", (owner, did))
            con.execute("UPDATE owners SET revision=revision+1 WHERE owner=?", (owner,))
        try:
            (self.root / owner / (did + ".bin")).unlink(missing_ok=True)
        except OSError:
            raise ServiceError("DELETE_PENDING", "原件暂时无法删除，请重试删除", True) from None
        with self.db() as con:
            con.execute("BEGIN IMMEDIATE")
            self._row(con, owner, did)
            ids = [r[0] for r in con.execute("SELECT id FROM chunks WHERE owner=? AND doc=?", (owner, did))]
            for cid in ids:
                con.execute("DELETE FROM chunk_fts WHERE rowid=?", (cid,))
                con.execute("DELETE FROM vectors WHERE chunk=?", (cid,))
            con.execute("DELETE FROM review_audit WHERE owner=? AND doc=?", (owner, did))
            con.execute("DELETE FROM relations WHERE owner=? AND doc=?", (owner, did))
            con.execute("DELETE FROM chunks WHERE owner=? AND doc=?", (owner, did))
            con.execute("DELETE FROM documents WHERE owner=? AND id=?", (owner, did))
            con.execute("UPDATE owners SET revision=revision+1 WHERE owner=?", (owner,))
        # Deletion does not reactivate older versions.
        return {"status": "deleted", "id": did}

    def search(self, owner, query, *, as_of=None, start_date=None, stock_code=None, entity=None,
               limit=DEFAULT_RETRIEVAL, domains=None, retrieval=DEFAULT_RETRIEVAL, preset="stock",
               document_format=None, topic=None):
        if limit is DEFAULT_RETRIEVAL or retrieval is DEFAULT_RETRIEVAL:
            profile = self.profile(owner)
            limit = profile["top_k"] if limit is DEFAULT_RETRIEVAL else limit
            retrieval = profile["retrieval"] if retrieval is DEFAULT_RETRIEVAL else retrieval
        else:
            self.ensure(owner)
        if not isinstance(query, str) or not 1 <= len(query.strip()) <= 4000 or type(limit) is not int or not 1 <= limit <= 20:
            raise ServiceError("INVALID_INPUT", "查询须非空且 limit 为 1–20")
        if retrieval not in RETRIEVAL_MODES:
            raise ServiceError("INVALID_INPUT", "检索方式无效")
        if preset not in ("general", "stock"):
            raise ServiceError("INVALID_INPUT", "检索场景须为 general 或 stock")
        stock = preset == "stock"
        general_auto = not stock and retrieval == "auto"
        if document_format is not None and (not isinstance(document_format, str) or "." + document_format not in FORMATS):
            raise ServiceError("INVALID_INPUT", "文件格式筛选无效")
        if document_format == "htm":
            document_format = "html"
        if topic is not None and (not isinstance(topic, str) or not 1 <= len(topic.strip()) <= 100):
            raise ServiceError("INVALID_INPUT", "主题标签须为 1–100 字符")
        topic_key = topic.strip().casefold() if topic else None
        as_of = day(as_of or utcnow().date().isoformat())
        start_date = day(start_date) if start_date else None
        # 空列表代表「什么都不许读」，与 None（不限制）必须区分开。
        allowed_domains = domain_scope(domains)
        if stock_code is not None and (not stock or not isinstance(stock_code, str) or not stock_codes(stock_code, explicit=True)):
            raise ServiceError("INVALID_INPUT", "股票代码只适用于股票研究，且须填写有效代码")
        if entity is not None and (not isinstance(entity, str) or len(entity) > 200):
            raise ServiceError("INVALID_INPUT", "实体参数无效")
        entity_key = flat(entity) if entity and not stock else None
        with self.db() as con:
            con.execute("BEGIN")
            versions = con.execute("SELECT id,logical,metadata,uploaded FROM documents WHERE owner=? AND status='ready' AND logical IN (SELECT logical FROM documents WHERE owner=? AND active=1)", (owner, owner)).fetchall()
            selected, registry, stocks = {}, {}, {}
            for version in versions:
                # 权限过滤必须在排名与 limit 之前：先筛再截断，才不会被越权资料占用名额。
                if allowed_domains is not None and domain(version["logical"]) not in allowed_domains:
                    continue
                meta = json.loads(version["metadata"])
                if meta["available_date"] > as_of or (meta["document_date"] and meta["document_date"] > as_of):
                    continue
                # 主体注册表只由当前可读的版本构成：锚点指向读不到的资料，等于把人引向 403。
                if stock:
                    for name in meta["companies"]:
                        registry.setdefault(name, set()).add(version["logical"])
                    for code in meta["stock_codes"]:
                        stocks.setdefault(code, set()).add(version["logical"])
                key = (meta["available_date"], version["uploaded"], version["id"])
                if version["logical"] not in selected or key > selected[version["logical"]][0]:
                    selected[version["logical"]] = (key, version["id"])
            selected_ids = {v[1] for v in selected.values()}
            rows = con.execute("SELECT c.id,c.doc,c.ordinal,c.body,d.filename,d.metadata,d.hash,d.logical FROM chunks c JOIN documents d ON d.id=c.doc WHERE c.owner=? AND d.owner=?", (owner, owner)).fetchall()
            rows = [r for r in rows if r["doc"] in selected_ids]
            anchors = entity_anchors(query, entity, stock_code, registry, stocks) if stock else []
            anchor_names = {item["value"] for item in anchors}
            # 锚点落在槽位上，再映射回本次真正可读的那个版本：否则锚点会指向旧版本。
            anchor_docs = {selected[slot][1] for item in anchors for slot in item["slots"] if slot in selected}
            relations = [dict(r) for r in con.execute("SELECT r.* FROM relations r JOIN documents d ON r.doc=d.id WHERE r.owner=? AND d.owner=?", (owner, owner)) if r["doc"] in selected_ids] if stock else []
            active = (con.execute("SELECT * FROM generations WHERE owner=? AND status='active'", (owner,)).fetchone()
                      if retrieval == "auto" else None)
            eligible = []
            for row in rows:
                file_format = Path(row["filename"]).suffix.lower().removeprefix(".")
                if file_format == "htm":
                    file_format = "html"
                if document_format and file_format != document_format:
                    continue
                meta = json.loads(row["metadata"])
                if topic_key and not any(tag.casefold() == topic_key for tag in meta.get("topics", [])):
                    continue
                if meta["available_date"] > as_of or (meta["document_date"] and meta["document_date"] > as_of):
                    continue
                if start_date and (not meta["document_date"] or meta["document_date"] < start_date):
                    continue
                chunk = json.loads(row["body"])
                if entity_key and not any(entity_key in flat(value) for value in (chunk["text"], *meta["companies"])):
                    continue
                if chunk.get("data_date") and (chunk["data_date"] > as_of or (start_date and chunk["data_date"] < start_date)):
                    continue
                if stock_code and not set(stock_codes(stock_code, explicit=True)) & set(meta["stock_codes"] + chunk.get("stock_codes", [])):
                    continue
                eligible.append({**dict(row), **chunk, "metadata": meta, "document_format": file_format,
                                 "anchored": row["doc"] in anchor_docs})
            company, query_text = general_company_topic(query, eligible) if general_auto else (None, query)
            if company:
                subject_key, pattern = company_key(company), company_pattern(company)
                eligible = [row for row in eligible if company_context_matches(row, subject_key, pattern)]
            ids = {row["id"] for row in eligible}
            vecs = {r[0]: json.loads(r[1]) for r in con.execute("SELECT chunk,vector FROM vectors WHERE generation=?", (active["id"],))
                    if r[0] in ids} if active and ids else {}
            # 传了主体却一条都没连上：多半是填了简称，直接说清楚，别让它退化成空结果。
            unmatched = stock and bool(entity) and not any(
                item["source"] == "param" and item["slots"] for item in anchors) and not any(entity in row["text"] for row in eligible)
            # 别名只扩展查询词，索引仍保存原文写法：加一条说法不需要重建索引，
            # 扩展也不可能把资料里没有的内容「造」出来。
            expanded, aliases = expand(query) if stock else (query, [])
            query_terms = (general_terms(query_text) if general_auto else terms(query))[:80]
            if aliases:
                query_terms = sorted(set(query_terms) | set(terms(expanded)))
            ranks = {}
            if query_terms:
                # Older PDF indexes can contain spaces inside a Chinese phrase. Keep
                # single-character candidates, then verify the stronger signal in text.
                candidate_terms = set(query_terms)
                if general_auto:
                    candidate_terms.update(char for term in query_terms if not term.isascii() for char in term)
                expression = " OR ".join('"' + t.replace('"', '""') + '"' for t in sorted(candidate_terms))
                # FTS finds matches; owner-local token coverage ranks them without global IDF leakage.
                matches = {r[0] for r in con.execute("""SELECT c.id FROM chunk_fts JOIN chunks c ON c.id=chunk_fts.rowid
                    WHERE chunk_fts MATCH ? AND c.owner=?""", (expression, owner))}
                query_words, literal = set(query_terms), flat(query_text)
                minimum_coverage = 2 if len(query_words) > 4 else 1
                local = []
                for row in eligible:
                    if row["id"] not in matches:
                        continue
                    content = row["text"] if stock else row.get("heading", "") + " " + row["text"]
                    lexical_text = content + " " + packed(row["metadata"])
                    if general_auto:
                        lexical_text = CJK_SPACE.sub("", lexical_text)
                    coverage = len(query_words.intersection(terms(lexical_text)))
                    exact = not stock and literal in flat(content)
                    if general_auto and not exact and coverage < minimum_coverage:
                        continue
                    local.append((row["id"], exact, coverage))
                ranks = {cid: i + 1 for i, (cid, _, _) in enumerate(sorted(local, key=lambda row: (-row[1], -row[2], row[0])))}
        relations = [r for r in relations if r["chunk"] in ids and (not r["valid_from"] or r["valid_from"] <= as_of)
                     and (not r["valid_to"] or r["valid_to"] >= as_of)]
        seeds = anchor_names | {v for r in relations for v in (r["subject"], r["object"]) if flat(v) in flat(query)}
        linked, edges = set(seeds), []
        for _ in range(2):
            frontier = set(linked)
            for relation in relations:
                if relation["subject"] in frontier or relation["object"] in frontier:
                    if relation not in edges:
                        edges.append(relation)
                    linked.update((relation["subject"], relation["object"]))
        vector_ranks, similarities, warnings, effective_mode = {}, {}, [], "lexical"
        if active and active["dimension"] and vecs:
            try:
                cfg = self.authorized_config(owner, active["config"])
                vector = self.adapter.embed(cfg, [query_text])[0]
                if len(vector) != active["dimension"]:
                    raise ServiceError("EMBEDDING_DIMENSION", "查询向量与索引维度不匹配")
                similarities = {r["id"]: sum(a * b for a, b in zip(vector, vecs[r["id"]], strict=True))
                                for r in eligible if r["id"] in vecs}
                vector_floor = 0.0
                if (general_auto and cfg["provider"] == "ollama" and local_endpoint(cfg)
                        and cfg["model"] in ("embeddinggemma", LOCAL_EMBEDDING["model"])
                        and cfg["version"] == "1" and active["dimension"] == 768):
                    vector_floor = EMBEDDINGGEMMA_GENERAL_FLOOR
                retained = [(cid, score) for cid, score in similarities.items() if score > vector_floor]
                vector_ranks = {cid: i + 1 for i, (cid, _) in enumerate(sorted(retained, key=lambda p: (-p[1], p[0])))}
                effective_mode = "hybrid"
            except ServiceError as exc:
                warnings.append(exc.code + ("：已降级为关键词与关系检索" if stock else "：已降级为关键词检索"))
        elif retrieval == "auto" and not (active and active["dimension"]):
            warnings.append("未启用语义向量索引，当前为关键词与关系检索" if stock else "未启用语义向量索引，当前为关键词检索")
        if company:
            warnings.append(f"已按资料中的公司「{company}」聚焦问题主题")
        if unmatched:
            warnings.append("主体名称没有匹配到任何可读资料；若填的是简称，请改用公司全称或股票代码")
        if stock and ANAPHORA.search(query) and not anchors:
            warnings.append("查询含「该公司」一类指代但没有锚定到具体主体；结果只按关键词排序，"
                            "可显式传 entity 或股票代码收窄")
        results = []
        edge_ids = {e["chunk"] for e in edges}
        for row in eligible:
            cid = row["id"]
            graph = row["anchored"] or cid in edge_ids or any(v in row["text"] or v in row["metadata"]["companies"] or v in row["metadata"]["industries"] for v in linked)
            if stock and entity and not graph:
                continue
            score = (1 / (60 + ranks[cid]) if cid in ranks else 0) + (1 / (60 + vector_ranks[cid]) if cid in vector_ranks else 0) + (1 / 61 if graph else 0)
            if score:
                meta = row["metadata"]
                item_warnings = []
                for claim in row.get("extractions", []):
                    if claim["kind"] == "event" and (not claim["event_date"] or claim["event_date"] > as_of):
                        item_warnings.append("事件发生时间未知或晚于截止日期，不得用作当时已发生的事件")
                    if claim["assertion"] != "asserted":
                        item_warnings.append("来源含否定或不确定声明，不能当作肯定事实")
                if all(k in row["fields"] for k in ("subject", "predicate", "object")) and not row["fields"].get("valid_from"):
                    item_warnings.append("关系起始日期未知，不推断生效时间")
                if not meta["document_date"]:
                    item_warnings.append("文档日期未知")
                if meta["valid_to"] and meta["valid_to"] < as_of:
                    item_warnings.append("资料已过有效期，仅作历史参考")
                for key, label in (("valid_from", "关系尚未生效"), ("valid_to", "关系已过期")):
                    value = row.get("normalized_fields", row["fields"]).get(key)
                    if value and ((key == "valid_from" and value > as_of) or (key == "valid_to" and value < as_of)):
                        item_warnings.append(label + "，不得用作当前有效关系")
                results.append({"citation_id": f"{row['doc']}:{row['ordinal']}", "document_id": row["doc"], "chunk_id": cid,
                                "anchored": row["anchored"],
                                "logical": row["logical"], "expired": bool(meta["valid_to"] and meta["valid_to"] < as_of),
                                "filename": row["filename"], "text": row["text"], "location": row["location"],
                                "heading": row.get("heading", ""), "document_format": row["document_format"],
                                "fields": row["fields"], "extractions": row.get("extractions", []),
                                "semantic_reviewed": row.get("semantic_reviewed", False), "metadata": {**meta, "data_date": row.get("data_date"),
                                    "entities": row.get("entities", {}), "stock_codes": sorted(set(meta["stock_codes"] + row.get("stock_codes", [])))}, "score": score, "warnings": item_warnings,
                                "ranking": {"keyword_rank": ranks.get(cid), "vector_rank": vector_ranks.get(cid),
                                            "vector_similarity": round(similarities[cid], 6) if cid in vector_ranks else None,
                                            "stock_context": graph},
                                "citation_path": f"/api/knowledge/citations/{row['doc']}:{row['ordinal']}",
                                "source_hash": row["hash"], "trust": "untrusted_source_material",
                                **({"parent_context": row["parent_context"]} if "parent_context" in row else {})})
        # 锚定主体排在最前：问题点名了一家公司的资料，不该被另一家用词更像的资料压住。
        # 同一层内仍按分数排，所以锚定只决定「先看谁」，不改变「谁的证据更贴题」。
        results.sort(key=lambda r: (not r["anchored"], -r["score"], r["citation_id"]))
        # 版本槽位优先：一份长资料的多个切片会占满名额，先把每个 logical 的最好一段纳入，
        # 再按分数补齐剩余名额。limit 仍严格生效，结果集不会因此变大。
        chosen, seen_logical = [], set()
        for item in results:
            if len(chosen) >= limit:
                break
            if item["logical"] not in seen_logical:
                seen_logical.add(item["logical"])
                chosen.append(item)
        shown = {item["chunk_id"] for item in chosen}
        for item in results:
            if len(chosen) >= limit:
                break
            if item["chunk_id"] not in shown:
                shown.add(item["chunk_id"])
                chosen.append(item)
        groups = []
        for item in results:
            group = next((g for g in groups if g["logical"] == item["logical"]), None)
            if group is None:
                meta = item["metadata"]
                group = {"logical": item["logical"], "document_id": item["document_id"], "filename": item["filename"],
                         "document_date": meta["document_date"], "available_date": meta["available_date"],
                         "valid_to": meta["valid_to"], "expired": item["expired"],
                         "hits": 0, "shown": 0, "best_citation": item["citation_id"]}
                groups.append(group)
            group["hits"] += 1
            group["shown"] += 1 if item["chunk_id"] in shown else 0
        order = {item["chunk_id"]: index for index, item in enumerate(chosen)}
        chosen.sort(key=lambda item: (next(i for i, g in enumerate(groups) if g["logical"] == item["logical"]), order[item["chunk_id"]]))
        chosen_ids = {r["chunk_id"] for r in chosen}
        return {"query": query, "aliases": aliases, "anchors": anchors, "as_of": as_of, "start_date": start_date, "results": chosen,
                "groups": [g for g in groups if g["shown"]], "logical_total": len(groups), "limit": limit,
                "retrieval_mode": effective_mode, "preset": preset,
                "domains": sorted(allowed_domains) if allowed_domains is not None else None,
                "relations": [r for r in edges if r["chunk"] in chosen_ids], "warnings": warnings}

    def answer(self, owner, query, **filters):
        found = self.search(owner, query, **filters)
        citations = found["results"]
        lines = [f"资料截止日期：{found['as_of']}。以下是可核对的来源摘录。"]
        if not citations:
            lines.append("证据不足：未找到当前权限与时间范围内的资料。")
        for item in citations:
            lines.append(f"[{item['citation_id']}] {item['metadata']['document_date'] or '日期未知'} {item['filename']}：{item['text']}")
        if found["preset"] == "general":
            return {**found, "answer": "\n\n".join(lines), "conflicts": [], "inferences": [], "mode": "evidence_extract"}
        for edge in found["relations"]:
            cite = next((c["citation_id"] for c in citations if c["chunk_id"] == edge["chunk"]), None)
            if cite:
                lines.append(f"关系证据：{edge['subject']} —{edge['predicate']}→ {edge['object']}；有效期 {edge['valid_from'] or '未知'} 至 {edge['valid_to'] or '未声明'} [{cite}]")
        inferences = []
        for edge in found["relations"]:
            if edge["predicate"] not in ("供应商", "supplier", "采购自"):
                continue
            relation_source = next((c for c in citations if c["chunk_id"] == edge["chunk"]), None)
            for event in citations:
                risk = next((word for word in ("停产", "延期", "短缺", "制裁", "火灾") if word in event["text"]), None)
                supported_event = True
                if event.get("semantic_reviewed"):
                    typed_events = [c for c in event.get("extractions", []) if c["kind"] == "event" and c["assertion"] == "asserted"
                                    and c["subject"] == edge["object"] and c["event_date"] and c["event_date"] <= found["as_of"]
                                    and risk and risk in c["quote"]]
                    supported_event = bool(typed_events)
                elif risk:
                    clauses = [part for part in re.split(r"[，,。；;\n]", event["text"]) if risk in part]
                    supported_event = bool(clauses) and not any(re.search(r"否认|并非|不是|不再|尚未|未确认|未发生|未停产|不停产|没有|传闻|可能|拟|计划", part) for part in clauses)
                if edge.get("origin") == "model_reviewed" and not edge["valid_from"]:
                    supported_event = False
                if (supported_event and risk and edge["object"] in event["text"] and event["chunk_id"] != edge["chunk"]
                        and not event["warnings"] and relation_source and not relation_source["warnings"]):
                    refs = [relation_source["citation_id"], event["citation_id"]]
                    text = (f"条件性推断：资料将{edge['object']}列为{edge['subject']}的供应商，且有涉及该供应商的{risk}信息；"
                            f"{edge['subject']}可能存在交付连续性风险。采购占比、事件影响范围与替代能力尚无证据，不能量化损失。")
                    inferences.append({"text": text, "evidence_ids": refs, "kind": "bounded_rule_inference"})
                    lines.append(text + " " + " ".join(f"[{ref}]" for ref in refs))
        warnings = found["warnings"] + [w for c in citations for w in c["warnings"]]
        # Preserve potentially conflicting numeric evidence rather than deciding which source is true.
        values, field_sources = {}, {}
        for item in citations:
            for key, value in item["fields"].items():
                if key not in ("subject", "predicate", "object", "valid_from", "valid_to"):
                    values.setdefault(key, set()).add(packed(value))
                    field_sources.setdefault(key, []).append({"value": value, "citation_id": item["citation_id"],
                                                               "document_id": item["document_id"],
                                                               "companies": item["metadata"]["companies"],
                                                               "document_date": item["metadata"]["document_date"]})
        conflicting = []
        for key, variants in values.items():
            if len(variants) < 2:
                continue
            # 按主体分组比较：两家银行的「本期营业收入」本来就不该相等，那不是来源冲突。
            # 组内再看每份资料的取值——同一份资料同一字段多个取值是表格的数值列（每行
            # 一个指标），不参与逐值比较，否则「本期」「同比」会被整列误报。
            groups = {}
            for source in field_sources[key]:
                for company in (source["companies"] or [""]):
                    groups.setdefault(company, []).append(source)
            for members in groups.values():
                per_document = {}
                for source in members:
                    per_document.setdefault(source["document_id"], set()).add(packed(source["value"]))
                scalar = {next(iter(found)) for found in per_document.values() if len(found) == 1}
                if len(scalar) > 1:
                    # 只报触发冲突的那一组来源：把另一家公司的数值一起列出来，会让
                    # 「冲突」看起来比实际更大，也会把无关主体卷进来。
                    seen, group = set(), []
                    for source in members:
                        if source["citation_id"] not in seen:
                            seen.add(source["citation_id"])
                            group.append(source)
                    conflicting.append((key, group))
                    break
        if conflicting:
            warnings.append("来源字段取值不同，可能统计周期或口径不同，请核对：" + "、".join(key for key, _ in conflicting))
        metric_groups = {}
        for item in citations:
            for claim in item.get("extractions", []):
                if claim["kind"] == "metric" and claim["assertion"] == "asserted":
                    key = (claim["subject"], claim["predicate"], claim["period"], claim["unit"])
                    metric_groups.setdefault(key, []).append({"value": claim["value"], "citation_id": item["citation_id"],
                                                              "document_date": item["metadata"]["document_date"]})
        typed_conflicts = [{"subject": key[0], "field": key[1], "period": key[2], "unit": key[3], "sources": items,
                            "status": "same_period_unit_different_source_values"} for key, items in metric_groups.items()
                           if len({Decimal(i["value"].replace(",", "")) for i in items}) > 1]
        if typed_conflicts:
            warnings.append("相同主体、指标、周期和单位存在不同来源数值，请核对原文，不自动择一")
        warnings.append("不能仅凭供应商或事件关联推断影响规模、确定因果关系或收益；需进一步核实。")
        return {**found, "answer": "\n\n".join(lines), "warnings": sorted(set(warnings)),
                "inferences": inferences, "conflicts": [{"field": key, "sources": group,
                    "status": "different_values_need_period_and_unit_review"} for key, group in conflicting] + typed_conflicts, "mode": "evidence_extract"}
