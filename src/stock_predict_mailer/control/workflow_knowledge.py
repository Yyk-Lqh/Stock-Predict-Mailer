"""Text retrieval across libraries in one authorized workflow scope."""
import asyncio
import json
from itertools import zip_longest

KIND = "knowledge-retrieval-v2"
MAX_LIBRARIES = 10
MAX_HITS = 8
# Leave room for the prompt and request metadata in downstream model calls.
MAX_CONTEXT_BYTES = 8_000
MAX_EXCERPT_BYTES = 1_200
FILTERS = ("start_date", "stock_code", "entity")


def merge_hits(batches, limit):
    """Interleave ranks because the scores of separate library indexes differ."""
    chosen, counted = [], set()
    size = 2  # JSON list brackets
    for row in zip_longest(*batches):
        for match in row:
            if match is None:
                continue
            library, item = match
            identity = item["source_hash"], item["citation_id"].rsplit(":", 1)[-1], item["text"]
            if identity in counted:
                continue
            hit = {field: item[field] for field in ("citation_id", "document_id", "source_hash", "filename",
                                                   "location", "expired", "warnings")}
            hit["text"] = item["text"].encode()[:MAX_EXCERPT_BYTES].decode(errors="ignore")
            hit["library_id"] = library
            hit["source_version"] = item["document_id"]
            hit["metadata"] = {field: item["metadata"].get(field) for field in ("document_date", "available_date", "valid_to")}
            encoded = len(json.dumps(hit, ensure_ascii=False, allow_nan=False).encode()) + (2 if chosen else 0)
            if size + encoded > MAX_CONTEXT_BYTES:
                continue
            chosen.append(hit)
            counted.add(identity)
            size += encoded
            if len(chosen) == limit:
                return chosen
    return chosen


async def retrieve(knowledge, libraries, source, config, as_of, budget, key):
    batches, searched = [], []
    filters = {field: config[field] for field in FILTERS if field in config}
    limit = config["limit"]
    for library, namespace in libraries.items():
        budget.check()
        profile = await asyncio.to_thread(knowledge.profile, namespace)
        retrieval = config.get("retrieval", "inherit")
        if retrieval == "inherit":
            retrieval = profile["retrieval"]
        match = await asyncio.to_thread(knowledge.search, namespace, source, limit=limit,
                                        retrieval=retrieval, as_of=as_of, **filters)
        budget.check()
        batches.append([(library, item) for item in match["results"]])
        searched.append({"id": library, "name": profile["name"], "retrieval": match["retrieval_mode"],
                         "candidates": len(match["results"])})
    hits = merge_hits(batches, limit)
    budget.progress.emit("knowledge_search", step=key, as_of=as_of, filters=filters, libraries=searched,
                         citations=[{name: hit[name] for name in ("library_id", "citation_id", "filename", "source_hash")}
                                    for hit in hits])
    return {"hits": hits}
