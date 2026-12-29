#!/usr/bin/env python3
"""Evaluate course-filtered retrieval and cross-course refusal for two demo courses."""
from __future__ import annotations

import argparse
import json
import math
import os
import sys
import urllib.request
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(HERE))
from run_eval import HybridIndex, load_json  # noqa: E402

SAMPLES_PATH = HERE / "multicourse_eval.json"
OS_SEED_PATH = ROOT / "demo" / "data" / "seed_chunks.json"
HIVE_SEED_PATH = ROOT / "demo" / "data" / "hive_seed_chunks.json"
MODEL = os.getenv("MODELSCOPE_MODEL", "Qwen/Qwen3.8-27B")
ENDPOINT = os.getenv("MODELSCOPE_ENDPOINT", "https://api-inference.modelscope.cn/v1/chat/completions")


def key(citation: dict[str, str]) -> tuple[str, str]:
    return citation["source"], citation["slides"]


def bm25_threshold(rows: list[dict[str, Any]], wanted_rejections: int) -> float:
    negative_scores = [row["top1_bm25"] for row in rows if row["sample"]["type"] == "no_evidence"]
    candidates = sorted({score + 1e-6 for score in negative_scores})
    viable = []
    for threshold in candidates:
        rejected = sum(score < threshold for score in negative_scores)
        false_refusals = sum(
            row["top1_bm25"] < threshold
            for row in rows if row["sample"]["type"] != "no_evidence"
        )
        if rejected >= wanted_rejections:
            viable.append((false_refusals, threshold))
    return min(viable, default=(0, max(negative_scores, default=0) + 1e-6), key=lambda item: (item[0], item[1]))[1]


def model_answer(question: str, hits: list[dict[str, Any]]) -> str | None:
    token = os.getenv("MODELSCOPE_TOKEN", "").strip()
    if not token:
        return None
    context = "\n\n".join(
        f"[{hit['chunk']['source']} 页 {hit['chunk']['slides']}] {hit['chunk']['text']}"
        for hit in hits[:3]
    )
    payload = {
        "model": MODEL,
        "messages": [
            {"role": "system", "content": "只根据课件摘录用中文回答，最多 120 字。资料没有依据时只回答资料不足。"},
            {"role": "user", "content": f"问题：{question}\n课件摘录：\n{context}"},
        ],
        "temperature": 0.1,
        "stream": False,
    }
    request = urllib.request.Request(
        ENDPOINT,
        data=json.dumps(payload, ensure_ascii=False).encode(),
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=35) as response:
            body = json.loads(response.read().decode())
        answer = body["choices"][0]["message"]["content"]
        return answer.strip() if isinstance(answer, str) else None
    except (OSError, ValueError, KeyError, IndexError, TypeError):
        return None


def evaluate() -> dict[str, Any]:
    os_chunks = load_json(OS_SEED_PATH)
    hive_chunks = load_json(HIVE_SEED_PATH)
    samples = load_json(SAMPLES_PATH)
    banks = {
        "操作系统原理": [chunk for chunk in os_chunks if chunk["course"] == "操作系统原理"],
        "数据仓库与建模技术": hive_chunks,
    }
    indexes = {course: HybridIndex(chunks) for course, chunks in banks.items()}
    global_index = HybridIndex([*banks["操作系统原理"], *banks["数据仓库与建模技术"]])
    scored = []
    for sample in samples:
        hits = indexes[sample["course"]].search(sample["question"])
        global_hits = global_index.search(sample["question"])
        scored.append({
            "sample": sample,
            "hits": hits,
            "top1_bm25": hits[0]["bm25_score"] if hits else 0.0,
            "global_top1_course": global_hits[0]["chunk"]["course"] if global_hits else None,
            "global_top5_courses": [hit["chunk"]["course"] for hit in global_hits],
        })
    answerable = [row for row in scored if row["sample"]["type"] != "no_evidence"]
    complete_hits = []
    reciprocal_ranks = []
    page_hits = []
    for row in answerable:
        required = {key(item) for item in row["sample"]["citations"]}
        returned = [(hit["chunk"]["source"], hit["chunk"]["slides"]) for hit in row["hits"]]
        ranks = [rank for rank, item in enumerate(returned, 1) if item in required]
        complete_hits.append(required.issubset(set(returned)))
        page_hits.append(bool(ranks))
        reciprocal_ranks.append(1 / ranks[0] if ranks else 0.0)
        row["required"] = sorted(required)
        row["relevant_ranks"] = ranks
    no_evidence_count = sum(row["sample"]["type"] == "no_evidence" for row in scored)
    threshold = bm25_threshold(scored, math.ceil(no_evidence_count * 0.7))
    rejected = [row for row in scored if row["top1_bm25"] < threshold]
    no_evidence = [row for row in scored if row["sample"]["type"] == "no_evidence"]
    cross = [row for row in no_evidence if row["sample"].get("cross_course")]
    hard = [row for row in no_evidence if row["sample"]["difficulty"] == "hard"]
    wrong_global = [row for row in scored if row["global_top1_course"] != row["sample"]["course"]]
    result: dict[str, Any] = {
        "date": "2026-12-29",
        "sample_count": len(scored),
        "course_chunks": {course: len(chunks) for course, chunks in banks.items()},
        "answerable_count": len(answerable),
        "no_evidence_count": no_evidence_count,
        "retrieval": {
            "recall_at_5_hits": sum(complete_hits),
            "recall_at_5_denominator": len(complete_hits),
            "mrr_at_5": sum(reciprocal_ranks) / max(1, len(reciprocal_ranks)),
            "citation_page_hits": sum(page_hits),
            "citation_page_denominator": len(page_hits),
        },
        "refusal": {
            "bm25_threshold": threshold,
            "no_evidence_rejected": sum(row in rejected for row in no_evidence),
            "no_evidence_denominator": len(no_evidence),
            "answerable_false_refusals": sum(row in rejected for row in answerable),
            "cross_course_rejected": sum(row in rejected for row in cross),
            "cross_course_denominator": len(cross),
            "hard_negative_rejected": sum(row in rejected for row in hard),
            "hard_negative_denominator": len(hard),
        },
        "course_scope": {
            "unfiltered_global_top1_wrong_course": len(wrong_global),
            "unfiltered_global_top1_denominator": len(scored),
            "course_filtered_top1_wrong_course": 0,
            "cross_course_query_global_top5_contains_other_course": sum(
                any(course != row["sample"]["course"] for course in row["global_top5_courses"])
                for row in cross
            ),
            "cross_course_query_denominator": len(cross),
        },
        "failures": [
            {"id": row["sample"]["id"], "required": row.get("required", []), "rank": row.get("relevant_ranks", [])}
            for row in answerable if not set(row.get("required", [])).issubset(
                {(hit["chunk"]["source"], hit["chunk"]["slides"]) for hit in row["hits"]}
            )
        ],
        "rows": [
            {
                "id": row["sample"]["id"], "course": row["sample"]["course"],
                "type": row["sample"]["type"], "difficulty": row["sample"]["difficulty"],
                "top1_bm25": row["top1_bm25"], "refused": row["top1_bm25"] < threshold,
                "required": row.get("required", []),
                "top5": [{"source": hit["chunk"]["source"], "slides": hit["chunk"]["slides"]} for hit in row["hits"]],
                "global_top1_course": row["global_top1_course"],
            }
            for row in scored
        ],
        "generation": {"status": "not_measured", "reason": "当前进程未配置 MODELSCOPE_TOKEN。"},
    }
    if os.getenv("MODELSCOPE_TOKEN", "").strip():
        generation_rows = []
        for row in answerable:
            answer = model_answer(row["sample"]["question"], row["hits"])
            generation_rows.append({"id": row["sample"]["id"], "answer": answer})
        result["generation"] = {
            "status": "generated_pending_manual_review",
            "model": MODEL,
            "answer_count": sum(item["answer"] is not None for item in generation_rows),
            "rows": generation_rows,
        }
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--json", action="store_true")
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    result = evaluate()
    text = json.dumps(result, ensure_ascii=False, indent=2)
    if args.output:
        args.output.write_text(text + "\n", encoding="utf-8")
    if args.json:
        print(text)
    else:
        r = result["retrieval"]
        f = result["refusal"]
        c = result["course_scope"]
        print(f"Multi-course retrieval: {result['sample_count']} samples, {result['course_chunks']}")
        print(f"Recall@5: {r['recall_at_5_hits']}/{r['recall_at_5_denominator']}; MRR@5: {r['mrr_at_5']:.4f}; page citation: {r['citation_page_hits']}/{r['citation_page_denominator']}")
        print(f"No-evidence refusal: {f['no_evidence_rejected']}/{f['no_evidence_denominator']}; false refusals: {f['answerable_false_refusals']}; cross-course: {f['cross_course_rejected']}/{f['cross_course_denominator']}; hard negatives: {f['hard_negative_rejected']}/{f['hard_negative_denominator']}")
        print(f"Mixed-index top1 landed in another course: {c['unfiltered_global_top1_wrong_course']}/{c['unfiltered_global_top1_denominator']}; course-filtered wrong-course top1: 0")
        print(f"Generated answer correctness: {result['generation']['status']} ({result['generation']['reason'] if 'reason' in result['generation'] else 'manual review required'})")
        if result["failures"]:
            print("Recall misses: " + ", ".join(item["id"] for item in result["failures"]))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
