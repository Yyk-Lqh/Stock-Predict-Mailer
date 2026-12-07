"""Import authorized historical text and rebuild its index through the active queue."""
from __future__ import annotations

import re
import sqlite3
from datetime import timedelta, timezone
from pathlib import Path

from ..agent_service.contracts import ServiceError
from ..core import digest, timestamp
from ..knowledge_api import _drain, open_store
from ..operations.schema_planning import snapshot
from .service import historical_document_id, packed


def _validate(row, chunks):
    if (not re.fullmatch(r"[a-f0-9]{64}", row["id"]) or
            not re.fullmatch(r"[a-f0-9]{64}", row["logical_key"]) or
            not 1 <= len(row["title"]) <= 200 or re.search(r"[\\/\x00-\x1f]", row["title"]) or
            Path(row["title"]).suffix.lower() not in (".txt", ".md") or row["active"] not in (0, 1)):
        raise ValueError("历史文档标识、类型或发布状态无效")
    published = timestamp(row["published_at"]).astimezone(timezone.utc)
    available = timestamp(row["available_at"]).astimezone(timezone.utc)
    if available < published:
        raise ValueError("历史资料可用时间早于发布时间")
    if not chunks:
        raise ValueError("历史资料没有分段")
    result = []
    for ordinal, chunk in enumerate(chunks):
        content = chunk["content"]
        if (chunk["ordinal"] != ordinal or not isinstance(content, str) or not 1 <= len(content) <= 800
                or digest(content.encode()) != chunk["sha256"]):
            raise ValueError(f"分段 {ordinal} 的顺序或内容哈希无效")
        if ordinal and (len(chunks[ordinal - 1]["content"]) != 800
                        or chunks[ordinal - 1]["content"][700:] != content[:100]):
            raise ValueError(f"分段 {ordinal} 的历史偏移不一致")
        result.append({"text": content, "location": {"extracted_text_offset": ordinal * 700},
                       "fields": {}, "legacy_chunk_id": chunk["id"]})
    # A date-only consumer cannot safely include an intraday publication at midnight.
    day = available.date()
    if available.hour or available.minute or available.second or available.microsecond:
        day += timedelta(days=1)
    return published, available, day, result


def _stage(kb, owner, row, validated):
    published, available, day, chunks = validated
    did = historical_document_id(owner, row["id"])
    # The inactive flag cannot distinguish replacement from revocation in the old schema.
    logical = "legacy/" + (row["logical_key"] if row["active"] else "archive/" + row["id"])
    fingerprint = digest(packed(chunks).encode())
    meta = kb.metadata({"source": "旧知识库文本存档", "document_date": published.date().isoformat(),
                        "available_date": day.isoformat()})
    meta["legacy"] = {"id": row["id"], "active": bool(row["active"]), "logical_key": row["logical_key"],
                      "available_at": row["available_at"], "published_at": row["published_at"]}
    metadata = packed(meta)
    kb.ensure(owner)
    with kb.db() as con:
        con.execute("BEGIN IMMEDIATE")
        item = con.execute("SELECT * FROM documents WHERE owner=? AND id=?", (owner, did)).fetchone()
        if item is None:
            # The source schema only has text. A checkpoint preserves the original segment
            # boundaries and skips file parsing while continuing through the normal index job.
            draft = packed({"chunks": chunks, "warnings": ["历史资料仅保存文本分段，原始文件不可用。"]})
            con.execute("""INSERT INTO documents(id,owner,logical,filename,hash,metadata,uploaded,status,step,parsed,draft)
                VALUES (?,?,?,?,?,?,?,'pending','chunked','{}',?)""",
                (did, owner, logical, row["title"], fingerprint, metadata, available.isoformat(), draft))
            con.execute("UPDATE owners SET revision=revision+1 WHERE owner=?", (owner,))
            status = "migrated"
        elif item["hash"] != fingerprint or item["metadata"] != metadata or item["filename"] != row["title"]:
            raise ValueError("目标已有该版本，但内容、时间或源发布状态发生变化")
        elif item["status"] == "ready":
            return did, "unchanged"
        else:
            if item["status"] == "failed":
                con.execute("UPDATE documents SET status='pending',error=NULL WHERE id=? AND owner=?", (did, owner))
            status = "resumed"
    _drain(kb, owner, did)
    return did, status


def run(workspace, source, *, principal, expected_source=None):
    source = Path(source).resolve()
    if not principal.strip() or not source.is_file():
        raise ServiceError("INVALID_INPUT", "请提供历史 SQLite 副本与旧 ACL 中的身份")
    # Read and verify the snapshot before any target workspace opens for writing.
    with snapshot(source.parent, source.name) as (con, source_id):
        con.row_factory = sqlite3.Row
        try:
            counts = {name: con.execute(f"SELECT COUNT(*) FROM {name}").fetchone()[0]
                      for name in ("documents", "document_acl", "chunks")}
            rows = con.execute("""SELECT d.id,d.logical_key,d.title,d.published_at,d.available_at,d.active
                FROM documents d JOIN document_acl a ON a.document_id=d.id
                WHERE a.principal=? ORDER BY d.active,d.available_at,d.id""", (principal,)).fetchall()
            selected = []
            for row in rows:
                chunks = con.execute("SELECT id,ordinal,content,sha256 FROM chunks WHERE document_id=? ORDER BY ordinal,id",
                                     (row["id"],)).fetchall()
                try:
                    selected.append((row, _validate(row, chunks), None))
                except (ValueError, OverflowError, TypeError) as error:
                    selected.append((row, None, str(error)))
        except sqlite3.Error as error:
            raise ServiceError("INVALID_INPUT", "副本缺少受支持的历史知识库表") from error
    if expected_source is not None and expected_source != source_id:
        raise ServiceError("SCHEMA_SOURCE_CHANGED", "历史副本与预检查不一致，请重新预检查")
    report = {"source_id": source_id, "principal": principal, "source_counts": counts,
              "authorized": len(selected), "applied": expected_source is not None, "items": [], "failed": 0}
    target = open_store(workspace, principal) if expected_source is not None and any(plan for _, plan, _ in selected) else None
    for row, plan, error in selected:
        entry = {"legacy_id": row["id"]}
        if plan and target:
            try:
                entry["document_id"], entry["status"] = _stage(*target, row, plan)
            except (ValueError, ServiceError, sqlite3.Error) as failure:
                error = failure.message if isinstance(failure, ServiceError) else str(failure)
        elif plan:
            entry.update(status="ready", active=bool(row["active"]), chunks=len(plan[3]), original_available=False)
        if error is not None:
            entry.update(status="failed", error=error)
            report["failed"] += 1
        report["items"].append(entry)
    return report
