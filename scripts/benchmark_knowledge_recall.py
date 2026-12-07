"""Measure two retrieval modes in a disposable workspace with synthetic documents."""
from __future__ import annotations

import argparse
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from time import perf_counter

from stock_predict_mailer.knowledge_api import open_store
from stock_predict_mailer.private_knowledge import evaluation

HOLDOUT = Path(__file__).resolve().parents[1] / "examples/knowledge-eval/general-rag/holdout.json"
AVAILABLE = "2026-01-01"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--suite", type=Path, default=HOLDOUT)
    parser.add_argument("--limit", type=int, default=3)
    args = parser.parse_args()
    suite = json.loads(args.suite.read_text(encoding="utf-8"))
    with TemporaryDirectory(prefix="kb-recall-benchmark-") as directory:
        folder = Path(directory)
        cases = folder / "cases.json"
        cases.write_text(json.dumps({"cases": suite["cases"]}, ensure_ascii=False), encoding="utf-8")
        workspace = folder / "workspace"
        kb, owner = open_store(workspace)
        for logical, data in suite["documents"].items():
            meta = {"document_date": AVAILABLE, "available_date": AVAILABLE, "companies": data.get("companies", [])}
            document = kb.upload(owner, f"{logical}.txt", data["text"].encode(), meta, logical=logical)
            indexed = kb.process_one(target=(owner, document["id"]))
            if indexed["status"] != "ready":
                raise SystemExit(f"合成资料未发布：{logical}（{indexed['error']}）")
        reports = {}
        for mode in ("auto", "lexical"):
            start = perf_counter()
            report = evaluation.run(workspace, cases, limit=args.limit, retrieval=mode, as_of=AVAILABLE, progress=False)
            reports[mode] = {"elapsed_ms": round((perf_counter() - start) * 1000, 1), **report}
        print(json.dumps(reports, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
