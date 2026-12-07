"""Publish only after the configured Embedding model covers each searchable segment."""
from unittest import TestCase
from unittest.mock import patch

from stock_predict_mailer.agent_service.contracts import ServiceError
from stock_predict_mailer.private_knowledge.service import Knowledge
from test_private_knowledge import META, Fixture


def synthetic_vectors(_config, texts):
    return [[1.0, 0.0] for _ in texts]


class VectorPublicationTests(TestCase):
    def setUp(self):
        fixture = Fixture()
        self.addCleanup(fixture.close)
        self.fixture, self.owner = fixture, fixture.owner
        self.kb = Knowledge(fixture.store, require_embeddings=True)
        self.embed = self.enterContext(patch.object(self.kb.adapter, "embed", side_effect=synthetic_vectors))

    def test_first_publish_and_semantic_query_share_the_configured_model(self):
        self.kb.upload(self.owner, "note.txt", b"confidential protocol alpha", META)
        document = self.kb.process_one()
        view = self.kb.document(self.owner, document["id"], True)
        self.assertEqual(view["vector_index"], {"indexed": 1, "total": 1, "dimension": 2})
        recall = self.kb.search(self.owner, "secret procedure", preset="general")
        self.assertEqual(recall["retrieval_mode"], "hybrid")
        self.assertEqual(recall["results"][0]["document_id"], document["id"])
        self.assertEqual(recall["results"][0]["ranking"], {"keyword_rank": None, "vector_rank": 1,
                                                         "vector_similarity": 1.0, "stock_context": False})
        self.assertEqual({call.args[0]["model"] for call in self.embed.call_args_list}, {"embeddinggemma:latest"})
        self.assertEqual(self.embed.call_args_list[1].args[1], ["confidential protocol alpha"])

    def test_first_index_creation_retries_when_another_file_in_the_batch_arrives(self):
        first = self.kb.upload(self.owner, "first.txt", b"first document", META)

        def upload_during_probe(config, texts):
            self.assertEqual(texts, ["维度测试"])
            self.embed.side_effect = synthetic_vectors
            self.kb.upload(self.owner, "second.txt", b"other document", META)
            return synthetic_vectors(config, texts)

        self.embed.side_effect = upload_during_probe
        completed = self.kb.process_one()
        self.assertEqual((completed["id"], completed["status"]), (first["id"], "ready"))
        self.assertEqual(self.kb.process_one()["status"], "ready")

    def test_lexical_and_degraded_retrieval_show_only_keyword_rank(self):
        self.kb.upload(self.owner, "note.txt", b"confidential protocol alpha", META)
        self.kb.process_one()
        self.embed.side_effect = ServiceError("EMBEDDING_UNAVAILABLE", "fixture offline")
        kwargs = {"preset": "general"}
        for mode in ("lexical", "auto"):
            recall = self.kb.search(self.owner, "confidential", retrieval=mode, **kwargs)
            self.assertEqual(recall["retrieval_mode"], "lexical")
            self.assertEqual(recall["results"][0]["ranking"], {"keyword_rank": 1, "vector_rank": None,
                                                             "vector_similarity": None, "stock_context": False})
        self.assertIn("EMBEDDING_UNAVAILABLE", recall["warnings"][0])

    def test_local_general_recall_filters_weak_semantic_matches(self):
        def vector(cosine):
            return [cosine, (1 - cosine ** 2) ** .5, *([0.0] * 766)]

        strong = vector(.6)
        weak = vector(.3)
        samples = {"warehouse": strong, "porcelain": weak}
        self.embed.side_effect = lambda _cfg, texts: [samples.get(text, vector(1.0)) for text in texts]
        for text in samples:
            self.kb.upload(self.owner, text + '.txt', text.encode(), META)
            self.assertEqual(self.kb.process_one()['status'], 'ready')
        query = "cold storage"
        normal = self.kb.search(self.owner, query, preset="general")
        self.assertEqual([item["filename"] for item in normal["results"]], ["warehouse.txt"])
        research = self.kb.search(self.owner, query, preset="stock")
        self.assertEqual([item["filename"] for item in research["results"]], ["warehouse.txt", "porcelain.txt"])

    def test_tagged_company_query_vectors_use_the_topic(self):
        self.kb.upload(self.owner, "factory.txt", "新增封装产线。".encode(), {**META, "companies": ["松衡电子"]})
        self.assertEqual(self.kb.process_one()["status"], "ready")
        result = self.kb.search(self.owner, "松衡电子的封装线扩建", preset="general")
        self.assertEqual(result["results"][0]["filename"], "factory.txt")
        self.assertEqual(self.embed.call_args.args[1], ["封装线扩建"])

    def test_unavailable_model_keeps_checkpoints_and_retry_publishes_same_version(self):
        document = self.kb.upload(self.owner, "retry.txt", b"parse this once", META)
        self.embed.side_effect = ServiceError("EMBEDDING_UNAVAILABLE", "fixture offline", True)
        failed = self.kb.process_one()
        self.assertEqual((failed["status"], failed["step"], failed["active"]), ("failed", "indexing", 0))
        self.assertEqual(failed["error"], "EMBEDDING_UNAVAILABLE")
        self.assertEqual(self.kb.search(self.owner, "parse this once")["results"], [])
        self.embed.side_effect = synthetic_vectors
        self.kb.retry(self.owner, document["id"])
        with patch("stock_predict_mailer.private_knowledge.service.parse", side_effect=AssertionError("already parsed")):
            self.assertEqual(self.kb.process_one()["status"], "ready")
        self.assertEqual(self.kb.document(self.owner, document["id"], True)["vector_index"]["indexed"], 1)

    def test_confirmed_company_labels_retry_and_publish_a_version_from_published_evidence(self):
        content = "甲公司扩大封装产能。".encode()
        original = self.kb.upload(self.owner, "note.txt", content, META)
        self.kb.process_one()
        source = original["id"]
        first_citation = self.kb.citation(self.owner, source + ":0")
        staged = self.kb.stage_company_labels(self.owner, source, ["甲公司", "乙公司"])
        version = staged["id"]
        self.assertEqual((staged["status"], staged["step"], staged["active"]), ("pending", "chunked", 0))
        self.assertEqual(staged["metadata"]["company_labels_from"], source)
        self.assertEqual(self.kb.stage_company_labels(self.owner, source, ["乙公司", "甲公司"])["id"], version)
        with self.assertRaises(ServiceError) as pending:
            self.kb.stage_company_labels(self.owner, source, ["第三公司"])
        self.assertEqual(pending.exception.code, "LABEL_VERSION_PENDING")

        self.embed.side_effect = ServiceError("EMBEDDING_UNAVAILABLE", "fixture offline")
        self.assertEqual(self.kb.process_one(target=(self.owner, version))["status"], "failed")
        self.assertTrue(self.kb.document(self.owner, source)["active"])
        self.embed.side_effect = synthetic_vectors
        self.kb.retry(self.owner, version)
        with patch("stock_predict_mailer.private_knowledge.service.parse", side_effect=AssertionError("use published segments")):
            self.assertTrue(self.kb.process_one(target=(self.owner, version))["active"])
        self.assertFalse(self.kb.document(self.owner, source)["active"])
        self.assertEqual(self.kb.original(self.owner, version)[1], content)
        self.assertEqual(self.kb.citation(self.owner, version + ":0")["chunk"], first_citation["chunk"])
        self.assertEqual(self.kb.citation(self.owner, source + ":0")["chunk"], first_citation["chunk"])
        current = self.kb.document(self.owner, version, True)
        self.assertEqual(current["vector_index"], {"indexed": 1, "total": 1, "dimension": 2})
        self.assertEqual(current["metadata"]["available_date"], original["metadata"]["available_date"])
        self.assertEqual(self.kb.stage_company_labels(self.owner, source, ["甲公司", "乙公司"])["id"], version)

    def test_company_label_job_cannot_publish_over_a_replacement(self):
        original = self.kb.upload(self.owner, "note.txt", b"old evidence", META)
        self.kb.process_one()
        staged = self.kb.stage_company_labels(self.owner, original["id"], ["甲公司"])

        def finish_other_version(config, texts):
            self.embed.side_effect = synthetic_vectors
            newer = self.kb.upload(self.owner, "note.txt", b"corrected evidence", META)
            self.assertTrue(self.kb.process_one(target=(self.owner, newer["id"]))["active"])
            return synthetic_vectors(config, texts)

        self.embed.side_effect = finish_other_version
        stale = self.kb.process_one(target=(self.owner, staged["id"]))
        self.assertEqual((stale["status"], stale["error"], stale["active"]), ("failed", "LABEL_SOURCE_CHANGED", 0))
        self.assertEqual(self.kb.search(self.owner, "corrected evidence")["results"][0]["text"], "corrected evidence")
        with self.assertRaises(ServiceError) as retry:
            self.kb.retry(self.owner, staged["id"])
        self.assertEqual(retry.exception.code, "LABEL_SOURCE_CHANGED")

    def test_company_label_stage_preserves_source_if_encrypted_original_is_missing(self):
        source = self.kb.upload(self.owner, "note.txt", b"content", META)["id"]
        self.kb.process_one()
        (self.kb.root / self.owner / (source + ".bin")).unlink()
        with self.assertRaises(ServiceError) as missing:
            self.kb.stage_company_labels(self.owner, source, ["甲公司"])
        self.assertEqual(missing.exception.code, "LABEL_ORIGINAL_UNAVAILABLE")
        self.assertEqual([(item["id"], item["active"]) for item in self.kb.listing(self.owner)], [(source, 1)])

    def test_partial_batch_leaves_no_searchable_segments(self):
        self.kb.rebuild(self.owner)
        document = self.kb.upload(self.owner, "partial.txt", b"first segment " + b"a" * 400, META, chunk_size=400)
        self.embed.side_effect = lambda config, texts: synthetic_vectors(config, texts[:-1])
        failed = self.kb.process_one()
        self.assertEqual((failed["status"], failed["error"]), ("failed", "EMBEDDING_INVALID"))
        self.assertGreater(len(self.embed.call_args.args[1]), 1)
        self.assertEqual(self.kb.document(self.owner, document["id"], True)["vector_index"]["total"], 0)
        self.assertEqual(self.kb.search(self.owner, "first segment", retrieval="lexical")["results"], [])

    def test_backfill_preserves_ids_and_includes_searchable_historical_versions(self):
        old = self.fixture.ready("report.txt", b"historical document text")
        self.fixture.ready("report.txt", b"latest document text")
        plan = self.kb.backfill_embeddings()
        self.assertEqual([(r["status"], r["total"], r["indexed"]) for r in plan["libraries"]], [("planned", 2, 0)])
        self.assertEqual(self.embed.call_count, 0)
        done = self.kb.backfill_embeddings(apply=True)
        self.assertEqual(done["libraries"][0]["indexed"], 2)
        self.assertEqual(self.kb.citation(self.owner, old + ":0")["chunk"]["text"], "historical document text")
        self.assertEqual(self.kb.document(self.owner, old, True)["vector_index"]["indexed"], 1)
        self.assertEqual(self.kb.backfill_embeddings(apply=True)["libraries"][0]["status"], "current")

    def test_unbuilt_remote_model_needs_explicit_rebuild(self):
        self.kb.config(self.owner, {"provider": "openai_compatible", "base_url": "https://example.invalid/v1",
                                   "model": "remote-model", "allow_external": True})
        self.kb.upload(self.owner, "remote.txt", b"keep private until ready", META)
        self.assertEqual(self.kb.process_one()["error"], "EMBEDDING_REBUILD_REQUIRED")
        self.embed.assert_not_called()
