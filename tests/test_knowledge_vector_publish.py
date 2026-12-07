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
        recall = self.kb.search(self.owner, "unrelated phrase", preset="general")
        self.assertEqual(recall["retrieval_mode"], "hybrid")
        self.assertEqual(recall["results"][0]["document_id"], document["id"])
        self.assertEqual({call.args[0]["model"] for call in self.embed.call_args_list}, {"embeddinggemma:latest"})
        self.assertEqual(self.embed.call_args_list[1].args[1], ["confidential protocol alpha"])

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
