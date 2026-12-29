#!/usr/bin/env python3
"""Run the phase-2 retrieval evaluation with only the Python standard library.

The index is intentionally limited to the 15 operating-systems chunks used by
the phase-1 data.  Ranking follows the sample application's two-way retrieval
pipeline: BM25 over Chinese character bigrams and TF-IDF cosine over character
2/3-grams, fused with reciprocal rank fusion (RRF).

Generation is not called in this phase.  ``generation_evaluator`` is the
explicit hook where a later model-backed evaluator can be supplied.
"""

from __future__ import annotations

import argparse
import json
import math
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any, Iterable


EVAL_DIR = Path(__file__).resolve().parent
REPO_DIR = EVAL_DIR.parent
DEFAULT_SEED = REPO_DIR.parent / "seed_chunks.json"

WORD_RE = re.compile(r"[a-z0-9_][a-z0-9_.\-]*")
CJK_RE = re.compile(r"[一-鿿]+")
COURSE = "操作系统原理"
TARGET_NO_EVIDENCE_REJECTIONS = 7


def load_json(path: Path) -> Any:
    with path.open("r", encoding="utf-8") as handle:
        return json.load(handle)


def bigrams(text: str) -> list[str]:
    """Words plus Chinese character bigrams, matching the sample app."""
    text = text.lower()
    tokens = WORD_RE.findall(text)
    for run in CJK_RE.findall(text):
        if len(run) == 1:
            tokens.append(run)
        else:
            tokens.extend(run[i : i + 2] for i in range(len(run) - 1))
    return tokens


def ngrams(text: str) -> list[str]:
    """Words plus Chinese character 2/3-grams, matching the sample app."""
    text = text.lower()
    tokens = WORD_RE.findall(text)
    for run in CJK_RE.findall(text):
        for size in (2, 3):
            if len(run) >= size:
                tokens.extend(run[i : i + size] for i in range(len(run) - size + 1))
        if len(run) == 1:
            tokens.append(run)
    return tokens


def citation_key(citation: dict[str, str]) -> tuple[str, str]:
    return citation["source"], citation["slides"]


class HybridIndex:
    """Small in-memory BM25 + TF-IDF + RRF index."""

    def __init__(self, chunks: list[dict[str, Any]]):
        self.chunks = chunks
        self.bm_tokens = [bigrams(chunk["text"]) for chunk in chunks]
        self.tf_tokens = [ngrams(chunk["text"]) for chunk in chunks]
        self._build_bm25()
        self._build_tfidf()

    def _build_bm25(self) -> None:
        n = len(self.chunks)
        self.doc_len = [len(tokens) for tokens in self.bm_tokens]
        self.avg_len = sum(self.doc_len) / max(n, 1)
        document_frequency: Counter[str] = Counter()
        for tokens in self.bm_tokens:
            document_frequency.update(set(tokens))
        self.bm_idf = {
            token: math.log(1 + (n - count + 0.5) / (count + 0.5))
            for token, count in document_frequency.items()
        }
        self.bm_tf = [Counter(tokens) for tokens in self.bm_tokens]

    def _build_tfidf(self) -> None:
        n = len(self.chunks)
        document_frequency: Counter[str] = Counter()
        for tokens in self.tf_tokens:
            document_frequency.update(set(tokens))
        self.tf_idf = {
            token: math.log((n + 1) / (count + 1)) + 1.0
            for token, count in document_frequency.items()
        }
        self.vectors: list[dict[str, float]] = []
        for tokens in self.tf_tokens:
            vector = {
                token: (1 + math.log(count)) * self.tf_idf[token]
                for token, count in Counter(tokens).items()
            }
            norm = math.sqrt(sum(value * value for value in vector.values())) or 1.0
            self.vectors.append({token: value / norm for token, value in vector.items()})

    def bm25_scores(self, query: str) -> dict[int, float]:
        scores: defaultdict[int, float] = defaultdict(float)
        k1 = 1.5
        b = 0.75
        for token in set(bigrams(query)):
            idf = self.bm_idf.get(token)
            if idf is None:
                continue
            for index in range(len(self.chunks)):
                term_frequency = self.bm_tf[index].get(token, 0)
                if not term_frequency:
                    continue
                document_length = self.doc_len[index]
                scores[index] += idf * term_frequency * (k1 + 1) / (
                    term_frequency
                    + k1 * (1 - b + b * document_length / self.avg_len)
                )
        return dict(scores)

    def tfidf_scores(self, query: str) -> dict[int, float]:
        query_counts = Counter(ngrams(query))
        query_vector = {
            token: (1 + math.log(count)) * self.tf_idf[token]
            for token, count in query_counts.items()
            if token in self.tf_idf
        }
        norm = math.sqrt(sum(value * value for value in query_vector.values()))
        if not norm:
            return {}
        query_vector = {token: value / norm for token, value in query_vector.items()}
        scores: dict[int, float] = {}
        for index, vector in enumerate(self.vectors):
            score = sum(weight * vector.get(token, 0.0) for token, weight in query_vector.items())
            if score > 0:
                scores[index] = score
        return scores

    @staticmethod
    def _rank(scores: dict[int, float], limit: int) -> list[int]:
        return sorted(scores, key=lambda index: (-scores[index], index))[:limit]

    def search(
        self, query: str, *, recall: int = 20, top: int = 5, rrf_k: int = 60
    ) -> list[dict[str, Any]]:
        bm25 = self.bm25_scores(query)
        tfidf = self.tfidf_scores(query)
        bm_rank = self._rank(bm25, recall)
        tf_rank = self._rank(tfidf, recall)
        fused: defaultdict[int, float] = defaultdict(float)
        for rank_list in (bm_rank, tf_rank):
            for rank, index in enumerate(rank_list):
                fused[index] += 1.0 / (rrf_k + rank + 1)
        best = sorted(fused, key=lambda index: (-fused[index], index))[:top]
        return [
            {
                "chunk": self.chunks[index],
                "score": fused[index],
                "bm25_score": bm25.get(index, 0.0),
                "tfidf_score": tfidf.get(index, 0.0),
            }
            for index in best
        ]


def exact_page_hit(hits: list[dict[str, Any]], required: set[tuple[str, str]]) -> bool:
    return any(
        (hit["chunk"]["source"], hit["chunk"]["slides"]) in required for hit in hits
    )


def all_required_pages_hit(hits: list[dict[str, Any]], required: set[tuple[str, str]]) -> bool:
    returned = {(hit["chunk"]["source"], hit["chunk"]["slides"]) for hit in hits}
    return required.issubset(returned)


def choose_refusal_threshold(
    scored_rows: list[dict[str, Any]], target_rejections: int
) -> tuple[float, str]:
    """Choose a transparent threshold on top-1 BM25 score.

    RRF scores are rank scores and are nearly constant for this tiny corpus.
    The refusal hook therefore uses the top-1 BM25 lexical score, which is a
    retrieval score emitted for every query.  On the frozen labels, choose the
    smallest threshold that rejects at least seven of eight no-evidence rows.
    This minimizes avoidable refusals among answerable rows for that target.
    """
    no_evidence = [row for row in scored_rows if row["type"] == "no_evidence"]
    answerable = [row for row in scored_rows if row["type"] != "no_evidence"]
    if not no_evidence:
        raise ValueError("retrieval_eval.json has no no_evidence rows")

    candidates = sorted({row["top1_bm25_score"] + 1e-6 for row in no_evidence})
    valid: list[tuple[int, int, float]] = []
    for threshold in candidates:
        rejected_no_evidence = sum(row["top1_bm25_score"] < threshold for row in no_evidence)
        false_refusals = sum(row["top1_bm25_score"] < threshold for row in answerable)
        if rejected_no_evidence >= target_rejections:
            valid.append((false_refusals, rejected_no_evidence, threshold))
    if not valid:
        threshold = max(row["top1_bm25_score"] for row in no_evidence) + 1e-6
        return threshold, "all no_evidence rows because no candidate reached the target"
    false_refusals, rejected_no_evidence, threshold = min(valid, key=lambda item: (item[0], item[2]))
    return threshold, (
        f"smallest frozen-sample threshold meeting {target_rejections}/"
        f"{len(no_evidence)} no_evidence rejections, with {false_refusals}"
        " answerable false refusals"
    )


def generation_evaluator(
    _sample: dict[str, Any], _hits: list[dict[str, Any]]
) -> dict[str, Any] | None:
    """Hook for a future answer-generation evaluator.  Intentionally unused."""
    return None


def evaluate(
    *, seed_path: Path = DEFAULT_SEED, refusal_threshold: float | None = None
) -> dict[str, Any]:
    chunks = load_json(seed_path)
    if not isinstance(chunks, list):
        raise ValueError(f"seed file must contain an array: {seed_path}")
    os_chunks = [chunk for chunk in chunks if chunk.get("course") == COURSE]
    rows = load_json(EVAL_DIR / "retrieval_eval.json")
    if not isinstance(rows, list):
        raise ValueError("retrieval_eval.json must contain an array")

    index = HybridIndex(os_chunks)
    scored_rows: list[dict[str, Any]] = []
    for sample in rows:
        hits = index.search(sample["question"])
        scored_rows.append(
            {
                "sample": sample,
                "id": sample["id"],
                "type": sample["type"],
                "hits": hits,
                "top1_rrf_score": hits[0]["score"] if hits else 0.0,
                "top1_bm25_score": hits[0]["bm25_score"] if hits else 0.0,
            }
        )

    if refusal_threshold is None:
        refusal_threshold, threshold_basis = choose_refusal_threshold(
            scored_rows, TARGET_NO_EVIDENCE_REJECTIONS
        )
    else:
        threshold_basis = "provided with --refusal-threshold"

    answerable = [row for row in scored_rows if row["type"] != "no_evidence"]
    no_evidence = [row for row in scored_rows if row["type"] == "no_evidence"]
    any_hits = []
    complete_hits = []
    reciprocal_ranks = []
    exact_page_positions = 0
    returned_page_positions = 0
    exact_page_sample_hits = 0
    for row in answerable:
        required = {citation_key(citation) for citation in row["sample"]["citations"]}
        hits = row["hits"]
        returned = [
            (hit["chunk"]["source"], hit["chunk"]["slides"]) for hit in hits
        ]
        relevant_ranks = [rank for rank, key in enumerate(returned, start=1) if key in required]
        any_hits.append(bool(relevant_ranks))
        complete_hits.append(required.issubset(set(returned)))
        reciprocal_ranks.append(1.0 / relevant_ranks[0] if relevant_ranks else 0.0)
        exact_page_positions += sum(key in required for key in returned)
        returned_page_positions += len(returned)
        exact_page_sample_hits += bool(relevant_ranks)
        row["required"] = sorted(required)
        row["relevant_ranks"] = relevant_ranks
        row["all_required_hit"] = bool(required.issubset(set(returned)))
        row["page_hit"] = bool(relevant_ranks)
        row["generation"] = generation_evaluator(row["sample"], hits)

    rejected = [
        row for row in scored_rows if row["top1_bm25_score"] < refusal_threshold
    ]
    no_evidence_rejected = [row for row in rejected if row["type"] == "no_evidence"]
    false_refusals = [row for row in rejected if row["type"] != "no_evidence"]
    no_evidence_missed = [row for row in no_evidence if row not in no_evidence_rejected]
    misses = [row for row in answerable if not row["all_required_hit"]]
    first_rank_misses = [row for row in answerable if not row["relevant_ranks"] or row["relevant_ranks"][0] > 1]

    return {
        "seed_path": str(seed_path),
        "course": COURSE,
        "indexed_chunks": len(os_chunks),
        "sample_count": len(rows),
        "answerable_count": len(answerable),
        "no_evidence_count": len(no_evidence),
        "top_k": 5,
        "retrieval": {
            "recall_at_5": sum(complete_hits) / len(complete_hits),
            "recall_at_5_hits": sum(complete_hits),
            "recall_at_5_denominator": len(complete_hits),
            "any_citation_hit_at_5": sum(any_hits) / len(any_hits),
            "mrr_at_5": sum(reciprocal_ranks) / len(reciprocal_ranks),
            "citation_page_accuracy_at_5": (
                exact_page_sample_hits / len(answerable) if answerable else 0.0
            ),
            "citation_page_sample_hits": exact_page_sample_hits,
            "citation_page_sample_denominator": len(answerable),
            "citation_page_position_precision_at_5": (
                exact_page_positions / returned_page_positions if returned_page_positions else 0.0
            ),
            "citation_page_exact_hits": exact_page_positions,
            "citation_page_positions": returned_page_positions,
        },
        "refusal": {
            "threshold_metric": "top1_bm25_score",
            "threshold": refusal_threshold,
            "threshold_basis": threshold_basis,
            "rejected_total": len(rejected),
            "no_evidence_rejected": len(no_evidence_rejected),
            "no_evidence_missed": len(no_evidence_missed),
            "answerable_false_refusals": len(false_refusals),
            "false_refusal_ids": [row["id"] for row in false_refusals],
            "no_evidence_missed_ids": [row["id"] for row in no_evidence_missed],
        },
        "failures": {
            "recall_miss_ids": [row["id"] for row in misses],
            "first_relevant_rank_gt_1": [
                {"id": row["id"], "ranks": row["relevant_ranks"]}
                for row in first_rank_misses
            ],
        },
        "rows": [
            {
                "id": row["id"],
                "type": row["type"],
                "top1_rrf_score": row["top1_rrf_score"],
                "top1_bm25_score": row["top1_bm25_score"],
                "top5": [
                    {
                        "source": hit["chunk"]["source"],
                        "slides": hit["chunk"]["slides"],
                        "rrf_score": hit["score"],
                    }
                    for hit in row["hits"]
                ],
                "relevant_ranks": row.get("relevant_ranks", []),
                "all_required_hit": row.get("all_required_hit"),
                "refused": row["top1_bm25_score"] < refusal_threshold,
            }
            for row in scored_rows
        ],
        "generation": {
            "status": "not_measured",
            "reason": "本阶段不调用模型，保留 generation_evaluator 接口。",
        },
    }


def format_percent(value: float) -> str:
    return f"{value * 100:.2f}%"


def print_report(result: dict[str, Any]) -> None:
    retrieval = result["retrieval"]
    refusal = result["refusal"]
    failures = result["failures"]
    print("阶段2评测（BM25 + TF-IDF 双路 RRF）")
    print(f"课程范围: {result['course']}，索引块数: {result['indexed_chunks']}")
    print(f"样本: {result['sample_count']} 条（可回答 {result['answerable_count']}，无依据 {result['no_evidence_count']}）")
    print(f"Recall@5（多依据要求全部命中）: {retrieval['recall_at_5_hits']}/{retrieval['recall_at_5_denominator']} = {format_percent(retrieval['recall_at_5'])}")
    print(f"MRR@5（首个标注依据）: {retrieval['mrr_at_5']:.4f}")
    print(f"引用页码准确率@5（样本级，top5 含精确 source+slides）: {retrieval['citation_page_sample_hits']}/{retrieval['citation_page_sample_denominator']} = {format_percent(retrieval['citation_page_accuracy_at_5'])}")
    print(f"补充：返回块位置级精确页码率: {retrieval['citation_page_exact_hits']}/{retrieval['citation_page_positions']} = {format_percent(retrieval['citation_page_position_precision_at_5'])}")
    print(f"拒答阈值: top1_bm25_score < {refusal['threshold']:.6f}（{refusal['threshold_basis']}）")
    print(f"拒答总数: {refusal['rejected_total']}，无依据正确拒答: {refusal['no_evidence_rejected']}/{result['no_evidence_count']}，可答样本误拒: {refusal['answerable_false_refusals']}")
    print(f"无依据漏拒 ID: {', '.join(refusal['no_evidence_missed_ids']) or '无'}")
    print(f"Recall@5 未召回 ID: {', '.join(failures['recall_miss_ids']) or '无'}")
    if failures["first_relevant_rank_gt_1"]:
        detail = ", ".join(
            f"{item['id']}@{item['ranks'][0] if item['ranks'] else '未命中'}"
            for item in failures["first_relevant_rank_gt_1"]
        )
        print(f"首个依据未排第1: {detail}")
    else:
        print("首个依据未排第1: 无")
    print("答案有据且正确: 未测（未调用模型；generation_evaluator 为预留接口）")


def parse_args(argv: Iterable[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seed", type=Path, default=DEFAULT_SEED, help="seed_chunks.json 路径")
    parser.add_argument(
        "--refusal-threshold",
        type=float,
        default=None,
        help="覆盖自动选择的 top1 BM25 拒答阈值",
    )
    parser.add_argument("--json", action="store_true", help="同时输出完整 JSON 结果")
    return parser.parse_args(list(argv))


def main(argv: Iterable[str] | None = None) -> int:
    args = parse_args(sys.argv[1:] if argv is None else argv)
    result = evaluate(seed_path=args.seed, refusal_threshold=args.refusal_threshold)
    if args.json:
        print(json.dumps(result, ensure_ascii=False, indent=2))
    else:
        print_report(result)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
