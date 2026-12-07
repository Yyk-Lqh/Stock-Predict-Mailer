"""Regression checks for knowledge cutover against disposable workspaces."""
import asyncio
import shutil
import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

from stock_predict_mailer.agent_service.adapters import MockPredictionAdapter
from stock_predict_mailer.agent_service.contracts import ServiceError
from stock_predict_mailer.control.orchestrator import Orchestrator
from stock_predict_mailer.core import Config, digest
from stock_predict_mailer.knowledge_api import ingest_document, open_store, retrieve, revoke, validate_citations
from stock_predict_mailer.private_knowledge.embedding import EmbeddingAdapter
from stock_predict_mailer.private_knowledge.migration import run
from test_private_knowledge import META, Fixture


class CutoverTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.object(EmbeddingAdapter, "embed", side_effect=lambda cfg, texts: [[1.0, 0.0] for _ in texts]))

    def test_history_preflight_partial_failure_resume_and_restore(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            source, target = root / "state.sqlite3", root / "target"
            with closing(sqlite3.connect(source)) as con, con:
                con.executescript("""
                    CREATE TABLE documents(id,logical_key,title,published_at,available_at,active);
                    CREATE TABLE document_acl(document_id,principal);
                    CREATE TABLE chunks(id,document_id,ordinal,content,sha256);
                """)
                for index, active, principal, value in [
                    (1, 1, "owner", "营业收入星梭"),
                    (2, 0, "owner", "已撤回的证据"),
                    (3, 1, "reader", "其他身份的证据"),
                    (4, 1, "owner", "哈希损坏"),
                ]:
                    did = str(index) * 64
                    con.execute("INSERT INTO documents VALUES (?,?,?,'2026-01-01T00:00:00Z','2026-01-01T10:00:00Z',?)",
                                (did, "0" * 64, f"材料{index}.txt", active))
                    con.execute("INSERT INTO document_acl VALUES (?,?)", (did, principal))
                    con.execute("INSERT INTO chunks VALUES (?,?,0,?,?)",
                                (index, did, value, digest(value.encode()) if index != 4 else "0" * 64))
            before = digest(source.read_bytes())
            plan = run(target, source, principal="owner")
            self.assertFalse(target.exists())
            self.assertEqual((plan["authorized"], plan["failed"]), (3, 1))
            with self.assertRaises(ServiceError):
                run(target, source, principal="owner", expected_source="stale")
            self.assertFalse(target.exists())

            kb, owner = open_store(target)
            existing = kb.upload(owner, "历史升级前.txt", b"baseline", META)
            kb.process_one()
            backup = root / "backup"
            shutil.copytree(target, backup)
            with patch("stock_predict_mailer.private_knowledge.migration._drain",
                       side_effect=ValueError("interrupted before indexing")):
                interrupted = run(target, source, principal="owner", expected_source=plan["source_id"])
            self.assertEqual(interrupted["failed"], 3)
            self.assertEqual(len(kb.listing(owner)), 3)

            applied = run(target, source, principal="owner", expected_source=plan["source_id"])
            self.assertEqual([item["status"] for item in applied["items"]], ["resumed", "resumed", "failed"])
            repeated = run(target, source, principal="owner", expected_source=plan["source_id"])
            self.assertEqual([item["status"] for item in repeated["items"]], ["unchanged", "unchanged", "failed"])
            self.assertEqual(len(kb.listing(owner)), 3)
            self.assertEqual(digest(source.read_bytes()), before)
            active_ref = "1" * 64 + ":0"
            archived_ref = "2" * 64 + ":0"
            hit = kb.citation(owner, active_ref)
            self.assertEqual(hit["chunk"]["text"], "营业收入星梭")
            self.assertFalse(kb.citation(owner, archived_ref)["document"]["active"])
            with self.assertRaises(ServiceError):
                kb.original(owner, hit["document"]["id"])
            self.assertFalse(kb.search(owner, "营业收入星梭", as_of="2026-01-01")["results"])
            self.assertEqual(kb.search(owner, "营业收入星梭", as_of="2026-01-02")["results"][0]["text"], "营业收入星梭")
            with self.assertRaises(ServiceError):
                kb.citation(owner, "3" * 64 + ":0")
            unrelated, unrelated_owner = open_store(root / "unrelated")
            with self.assertRaises(ServiceError):
                unrelated.citation(unrelated_owner, active_ref)
            evidence = [{"citation_id": active_ref, "chunk_id": 1, "content": hit["chunk"]["text"],
                         "sha256": digest(hit["chunk"]["text"].encode())}]
            with self.assertRaises(ValueError):
                validate_citations(Config(target), evidence, "2026-01-01T09:00:00Z")
            validate_citations(Config(target), evidence, "2026-01-01T10:00:00Z")

            labelled = kb.stage_company_labels(owner, hit["document"]["id"], ["星梭公司"])
            self.assertTrue(kb.process_one(target=(owner, labelled["id"]))["active"])
            self.assertFalse(kb.citation(owner, active_ref)["document"]["active"])
            self.assertEqual(kb.citation(owner, labelled["id"] + ":0")["chunk"], hit["chunk"])
            with self.assertRaises(ServiceError):
                kb.original(owner, labelled["id"])
            validate_citations(Config(target), evidence, "2026-01-01T10:00:00Z")
            revoke(Config(target), "1" * 64)
            self.assertFalse(kb.document(owner, labelled["id"])["active"])
            with self.assertRaises(ValueError):
                validate_citations(Config(target), evidence, "2026-01-01T10:00:00Z")

            rollback = root / "restored"
            shutil.copytree(backup, rollback)
            restored, original_owner = open_store(rollback)
            self.assertEqual([item["id"] for item in restored.listing(original_owner)], [existing["id"]])
            with self.assertRaises(ServiceError):
                restored.citation(original_owner, active_ref)

    def test_catalog_filters_entire_library_before_paginating(self):
        fixture = Fixture()
        self.addCleanup(fixture.close)
        kb, owner = fixture.kb, fixture.owner
        oldest = kb.upload(owner, "组合Ａ１２.txt", b"old", META)
        latest = kb.upload(owner, "组合Ａ１３.txt", b"latest", META)
        kb.upload(owner, "其他资料.txt", b"other", META)
        self.assertNotEqual(kb.catalog(owner, limit=1)["items"][0]["id"], oldest["id"])
        for direction, expected in (("asc", oldest), ("desc", latest)):
            result = kb.catalog(owner, q="组合a1", limit=1, order=direction, status="pending")
            self.assertEqual(result["total"], 2)
            self.assertEqual(result["items"][0]["id"], expected["id"])

    def test_stale_claim_cannot_change_new_attempt_or_publish_after_recovery(self):
        fixture = Fixture()
        self.addCleanup(fixture.close)
        kb, owner = fixture.kb, fixture.owner
        doc = kb.upload(owner, "中断重试.txt", b"recovery", META)
        did = doc["id"]

        def recover_and_finish(_):
            kb.recover()
            kb.retry(owner, did)
            self.assertEqual(kb.process_one()["status"], "ready")

        kb.process_one(on_start=recover_and_finish)
        item = kb.document(owner, did, True)
        self.assertTrue(item["active"])
        self.assertEqual(item["status"], "ready")
        self.assertEqual(len(item["chunks"]), 1)

    def test_cli_revoke_is_scoped_to_the_owners_grant(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            file = root / "same-path.txt"
            owner = Config(root, principal="owner")
            reader = Config(root, principal="reader")
            date = "2026-01-01T00:00:00Z"
            file.write_text("common allocation", encoding="utf-8")
            original = ingest_document(owner, file, date, date, ["owner", "reader"])
            duplicate = ingest_document(owner, file, date, date, ["owner", "reader"])
            self.assertEqual(original["document_id"], duplicate["document_id"])
            with self.assertRaises(ValueError):
                revoke(reader, original["document_id"])

            file.write_text("independently authorized allocation", encoding="utf-8")
            independent = ingest_document(reader, file, date, date, ["reader"])
            revoke(owner, original["document_id"])
            self.assertEqual(retrieve(owner, "allocation", date), [])
            self.assertEqual(retrieve(reader, "allocation", date)[0]["document_id"], independent["document_id"])

    def test_standard_query_never_falls_back_to_a_different_library(self):
        fixture = Fixture()
        self.addCleanup(fixture.close)
        kb, owner = fixture.kb, fixture.owner
        fixture.ready("default.txt", b"DefaultLibraryAlpha")
        library = kb.create_library(owner, {"name": "合成自建库"})["id"]
        foreign = kb.create_library(fixture.other, {"name": "其他身份资料"})["id"]
        engine = Orchestrator(fixture.store)
        raw = {"prediction": MockPredictionAdapter().fetch(), "conversation_id": engine.memory.new(owner)["id"],
               "knowledge_query": "DefaultLibraryAlpha", "knowledge_library": library}
        request = engine.prepare(raw, owner)
        outcome = asyncio.run(engine.analysis_knowledge(request, "2026-12-07"))
        self.assertEqual(outcome["library_id"], library)
        self.assertEqual(outcome["status"], "no_hits")
        self.assertEqual(outcome["results"], [])
        with self.assertRaises(ServiceError) as error:
            engine.prepare({**raw, "knowledge_library": foreign}, owner)
        self.assertEqual(error.exception.code, "NOT_FOUND")
        with patch.object(engine.knowledge, "library_owner", side_effect=ServiceError("NOT_FOUND", "无权访问")):
            unavailable = asyncio.run(engine.analysis_knowledge(request, "2026-12-07"))
            notes = []
            self.assertEqual(engine.workflow_evidence(request, unavailable, {}, notes), [])
        self.assertEqual(unavailable["status"], "unavailable")
        self.assertEqual(unavailable["library_id"], library)
        self.assertIn("KNOWLEDGE_UNAVAILABLE", notes[0])
