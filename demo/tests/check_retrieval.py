"""Replay the frozen questions through a local copy of the Demo, without a model."""
from __future__ import annotations

import argparse
import json
import os
import sys
import tempfile
from pathlib import Path

DEMO = Path(__file__).resolve().parents[1]
SAMPLES = DEMO.parent / "eval" / "retrieval_eval.json"


def pages(items):
    return [(item["source"], item["slides"]) for item in items]


def evaluate(server):
    samples = json.loads(SAMPLES.read_text(encoding="utf-8"))
    answerable = no_evidence = recall = top1 = 0
    reciprocal_rank = 0
    false_refusals, missed_refusals, incomplete, wrong_first = [], [], [], []
    for row in samples:
        question = row["question"]
        status, result = server.handle_api("POST", "/api/ask", {"question": question})
        assert status == 200, (row["id"], result)
        if row["type"] == "no_evidence":
            no_evidence += 1
            if not result["refused"]:
                missed_refusals.append(row["id"])
            continue
        answerable += 1
        if result["refused"]:
            false_refusals.append(row["id"])
        gold = set(pages(row["citations"]))
        candidates = pages(server.retrieve(question, limit=5))
        recall += gold.issubset(candidates)
        reciprocal_rank += next((1 / i for i, key in enumerate(candidates, 1) if key in gold), 0)
        visible = pages(result["citations"])
        if visible and visible[0] in gold:
            top1 += 1
        else:
            wrong_first.append(row["id"])
        if not gold.issubset(visible):
            incomplete.append(row["id"])
        if row["id"] in {"RETR-06", "RETR-11", "RETR-13", "RETR-19", "RETR-21", "RETR-26"}:
            print(row["id"], result["answer"], "首引", visible[:1])
    print(f"候选 Recall@5 {recall}/{answerable}  MRR@5 {reciprocal_rank / answerable:.4f}")
    print(f"无依据正确拒答 {no_evidence-len(missed_refusals)}/{no_evidence}  漏拒 {missed_refusals}")
    print(f"可答误拒 {len(false_refusals)}/{answerable} {false_refusals}")
    print(f"首引命中 {top1}/{answerable}  未命中 {wrong_first}")
    print(f"接口引用覆盖全部标注页 {answerable-len(incomplete)}/{answerable}  缺页 {incomplete}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--demo", type=Path, default=DEMO, help="Demo 目录，可指向保留的旧版副本")
    args = parser.parse_args()
    sys.path.insert(0, str(args.demo.resolve()))
    os.environ.pop("MODELSCOPE_TOKEN", None)
    with tempfile.TemporaryDirectory() as tmp:
        os.environ["DEMO_STATE_FILE"] = str(Path(tmp) / "state.json")
        import serve

        evaluate(serve)
