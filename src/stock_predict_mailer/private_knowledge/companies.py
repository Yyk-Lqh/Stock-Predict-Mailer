"""Company labels and a read-only check of published source text."""
from __future__ import annotations

import re
import unicodedata

from ..agent_service.contracts import ServiceError

ACTIVE_DOCUMENTS = "owner=? AND status='ready' AND active=1 AND step!='attachment'"
UNTAGGED = ACTIVE_DOCUMENTS + " AND coalesce(json_array_length(metadata, '$.companies'), 0)=0"
MAX_CANDIDATES = 80
CHUNKS_PER_DOCUMENT = 64
CJK_GAPS = re.compile(r"(?<=[\u3400-\u9fff])\s+(?=[\u3400-\u9fff])")


def label_text(value):
    text = unicodedata.normalize("NFKC", value)
    return " ".join(CJK_GAPS.sub("", text).split())


def company_key(name):
    return label_text(name).casefold()


def company_labels(names):
    if not isinstance(names, list) or len(names) > 40:
        raise ServiceError("INVALID_INPUT", "每份资料最多接受 40 个公司标签")
    distinct = {}
    for name in names:
        if (not isinstance(name, str) or len(name) > 100 or not name.strip()
                or any(ord(char) < 32 or ord(char) == 127 for char in name)):
            raise ServiceError("INVALID_INPUT", "每个公司标签须为 1–100 个字符")
        distinct.setdefault(company_key(name), name.strip())
    return list(distinct.values())


def company_pattern(name):
    text = label_text(name)
    # ASCII company names must not match inside another name or an identifier.
    first = r"(?<![a-z0-9_])" if text[0].isascii() and text[0].isalnum() else ""
    last = r"(?![a-z0-9_])" if text[-1].isascii() and text[-1].isalnum() else ""
    return re.compile(first + re.escape(text) + last, re.IGNORECASE)


def preview_company_labels(knowledge, owner, raw):
    if not isinstance(raw, dict) or raw.keys() - {"companies", "offset", "limit"}:
        raise ServiceError("INVALID_INPUT", "公司标签预检参数无效")
    limit, offset = raw.get("limit", 10), raw.get("offset", 0)
    if type(limit) is not int or not 1 <= limit <= 20 or type(offset) is not int or offset < 0:
        raise ServiceError("INVALID_INPUT", "预检每页 1–20 条，偏移量须为非负整数")
    names = company_labels(raw.get("companies", []))
    knowledge.check_owner(owner)
    with knowledge.db() as con:
        con.execute("BEGIN")
        total = con.execute(f"SELECT count(*) FROM documents WHERE {UNTAGGED}", (owner,)).fetchone()[0]
        if not names and total:
            found = con.execute(f"""SELECT DISTINCT label.value FROM documents, json_each(metadata, '$.companies') AS label
                WHERE {ACTIVE_DOCUMENTS} AND label.type='text' ORDER BY label.value LIMIT ?""",
                                (owner, MAX_CANDIDATES + 1)).fetchall()
            if len(found) > MAX_CANDIDATES:
                raise ServiceError("INVALID_INPUT", "库内公司标签较多，请填写本轮要核对的公司名称")
            names = list({company_key(row[0]): row[0] for row in found if company_key(row[0])}.values())
        patterns = {name: company_pattern(name) for name in names}
        page = con.execute(f"SELECT id,logical,filename FROM documents WHERE {UNTAGGED} ORDER BY uploaded DESC,id LIMIT ? OFFSET ?",
                           (owner, limit, offset)).fetchall() if offset < total else []
        items = [_preview_document(con, owner, row, patterns) for row in page]
    return {"items": items, "total": total, "offset": offset, "limit": limit, "candidate_count": len(names)}


def _preview_document(con, owner, row, patterns):
    version = con.execute("""SELECT id,status,error FROM documents WHERE owner=? AND logical=?
        AND json_extract(metadata,'$.company_labels_from')=? AND status IN ('pending','processing','failed')
        ORDER BY (status='failed'),uploaded DESC,id DESC LIMIT 1""", (owner, row["logical"], row["id"])).fetchone()
    result = {"document_id": row["id"], "logical": row["logical"], "filename": row["filename"],
              "partial": False, "matches": [], "status": "no_candidates", "label_version": dict(version) if version else None}
    if not patterns:
        return result
    rows = con.execute("""SELECT ordinal,json_extract(body,'$.heading'),json_extract(body,'$.text')
        FROM chunks WHERE owner=? AND doc=? ORDER BY ordinal LIMIT ?""",
                       (owner, row["id"], CHUNKS_PER_DOCUMENT + 1)).fetchall()
    evidence = {}
    for ordinal, heading, body in rows[:CHUNKS_PER_DOCUMENT]:
        for value in (heading, body):
            if not value:
                continue
            text = label_text(value)
            for name, pattern in patterns.items():
                if name in evidence or not (hit := pattern.search(text)):
                    continue
                evidence[name] = {"company": name, "citation_id": f"{row['id']}:{ordinal}",
                                  "excerpt": text[max(0, hit.start() - 28):hit.end() + 45]}
    partial = len(rows) > CHUNKS_PER_DOCUMENT
    status = "candidate" if evidence else "unmatched"
    if not rows:
        status = "no_segments"
    elif len(evidence) > 1:
        status = "ambiguous"
    elif partial:
        status = "partial"
    return {**result, "status": status, "partial": partial, "matches": list(evidence.values())}
