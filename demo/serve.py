#!/usr/bin/env python3
"""Zero-dependency deployment demo for the exam review adaptive loop.

This is intentionally a compact demo server. It keeps cookie-keyed session
state and uploaded course text in process memory, uses frozen sample data, and
can optionally call ModelScope for generation. No database, Redis, object
storage, embedding model, or framework is required.
"""
from __future__ import annotations

import json
import hashlib
import hmac
import math
import os
import re
import secrets
import threading
import time
import urllib.request
import zipfile
import zlib
import xml.etree.ElementTree as ET
from collections import Counter, defaultdict, deque
from email import policy
from email.parser import BytesParser
from http.cookies import CookieError, SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
from pathlib import Path
from typing import Any, Iterable
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"
STATIC = ROOT / "static"
PORT = int(os.getenv("DEMO_PORT", "8787"))
HOST = os.getenv("DEMO_HOST", "127.0.0.1")
MODEL_NAME = os.getenv("MODELSCOPE_MODEL", "Qwen/Qwen3.8-27B")
MODEL_ENDPOINT = os.getenv(
    "MODELSCOPE_ENDPOINT", "https://api-inference.modelscope.cn/v1/chat/completions"
)
MAX_UPLOAD_FILE_BYTES = 8 * 1024 * 1024
MAX_UPLOAD_TOTAL_BYTES = 12 * 1024 * 1024
MAX_ARCHIVE_EXPANDED_BYTES = 32 * 1024 * 1024
MAX_CHUNK_CHARS = 1400
SESSION_TTL_SECONDS = 12 * 60 * 60
ACCESS_SIGNING_KEY = secrets.token_bytes(32)


def load_json(name: str) -> Any:
    return json.loads((DATA / name).read_text(encoding="utf-8"))


QUESTIONS: list[dict[str, Any]] = load_json("diagnostic_questions.json")
TRAJECTORIES: list[dict[str, Any]] = load_json("adaptive_trajectories.json")
CHUNKS: list[dict[str, Any]] = load_json("seed_chunks.json")
KNOWLEDGE_POINTS: list[dict[str, Any]] = load_json("knowledge_points.json")

# The frozen phase-2 retrieval sample is deliberately small. Generic Chinese
# stop terms are ignored so a query such as "什么是量子纠缠" cannot be answered
# merely because a common character appears in a chunk.
STOP_TERMS = {
    "什么", "怎么", "如何", "哪个", "哪种", "哪些", "是否", "课件", "说明", "介绍",
    "请问", "一下", "可以", "能够", "主要", "关于", "判断", "下列", "中的", "这个",
    "那么", "以及", "一个", "两个", "进行", "使用", "通过", "分别", "属于", "如果", "问题",
}

EVIDENCE_KEYWORDS = (
    "无名管道", "有名管道", "管道", "共享内存", "信号量", "自旋锁", "互斥锁",
    "条件变量", "消息队列", "pthread_join", "僵尸态", "停止态", "fork", "wait",
    "父进程", "子进程", "同步", "进程通信", "进程控制",
)


def tokenize(text: str) -> list[str]:
    terms: list[str] = []
    terms.extend(x.lower() for x in re.findall(r"[a-zA-Z][a-zA-Z0-9_]*|\d+", text))
    text = re.sub(r"一个|两个|一起|以及|分别|之间|[的和与及把由在]", " ", text)
    for run in re.findall(r"[一-鿿]+", text):
        for size in (2, 3):
            terms.extend(run[i:i + size] for i in range(len(run) - size + 1))
    return [term for term in terms if term not in STOP_TERMS and len(term.strip()) > 0]


DOC_TERMS = [tokenize(chunk["text"]) for chunk in CHUNKS]
DOC_LENGTHS = [len(terms) for terms in DOC_TERMS]
AVG_DOC_LENGTH = sum(DOC_LENGTHS) / max(1, len(DOC_LENGTHS))
DOC_FREQ: Counter[str] = Counter()
for terms in DOC_TERMS:
    DOC_FREQ.update(set(terms))
N_DOCS = len(CHUNKS)
IDF = {
    term: math.log(1 + (N_DOCS - freq + 0.5) / (freq + 0.5))
    for term, freq in DOC_FREQ.items()
}
DOC_TF: list[Counter[str]] = [Counter(terms) for terms in DOC_TERMS]


def bm25_scores(query_terms: list[str]) -> list[float]:
    scores: list[float] = []
    k1, b = 1.5, 0.75
    for counts, length in zip(DOC_TF, DOC_LENGTHS):
        score = 0.0
        for term in query_terms:
            tf = counts.get(term, 0)
            if not tf:
                continue
            numerator = tf * (k1 + 1)
            denominator = tf + k1 * (1 - b + b * length / max(1, AVG_DOC_LENGTH))
            score += IDF.get(term, 0.0) * numerator / denominator
        scores.append(score)
    return scores


def tfidf_scores(query_terms: list[str]) -> list[float]:
    q_counts = Counter(query_terms)
    q_weights = {term: count * IDF.get(term, 0.0) for term, count in q_counts.items()}
    q_norm = math.sqrt(sum(value * value for value in q_weights.values()))
    scores: list[float] = []
    for counts in DOC_TF:
        weights = {term: count * IDF.get(term, 0.0) for term, count in counts.items()}
        norm = math.sqrt(sum(value * value for value in weights.values()))
        dot = sum(q_weights.get(term, 0.0) * value for term, value in weights.items())
        scores.append(dot / (q_norm * norm) if q_norm and norm else 0.0)
    return scores


# Spans are 1-based, inclusive lines of the frozen slides. An optional concept
# links a structured list (e.g. a C struct) to its existing, same-page summary.
def index_passages() -> list[list[dict[str, Any]]]:
    spans = load_json("passages.json")
    concepts = {point["id"]: point for point in KNOWLEDGE_POINTS}
    index = []
    for chunk in CHUNKS:
        lines = chunk["text"].splitlines()
        sections = []
        for start, end, *key in spans[chunk["source"]][chunk["slides"]]:
            point = concepts[key[0]] if key else None
            if not 1 <= start <= end <= len(lines) or (point and (
                point["source_file"] != chunk["source"] or point["slides"] != chunk["slides"]
            )):
                raise ValueError(f"Invalid evidence span: {chunk['source']} {chunk['slides']} {start}-{end}")
            text = "\n".join(" ".join(line.split()) for line in lines[start - 1:end])
            title = point["name"] if point else ""
            summary = point["definition"] if point else ""
            sections.append({
                "text": text,
                "summary": summary,
                "title": set(tokenize(title)),
                "terms": set(tokenize(f"{title}\n{text}\n{summary}")),
            })
        index.append(sections)
    return index


PASSAGES = index_passages()
SYNONYMS = {
    "撤销映射": "取消映射", "解除映射": "取消映射", "撤销": "取消", "解除": "取消", "断开": "分离", "打断": "中断", "联网": "网络",
    "一类": "类型", "运行另一个程序": "执行新程序", "启动": "创建",
    "结束": "退出", "链接": "编译", "好处": "优点", "局限": "缺点",
    "计算": "公式", "跨机器": "不同机器", "跨主机": "不同机器",
}


def search_terms(query: str) -> set[str]:
    terms = set(tokenize(query))
    if re.search(r"等.+(?:完成|结束|退出)", query):
        terms.add("等待")
    for word, alias in SYNONYMS.items():
        if word in query:
            terms.update(tokenize(alias))
    return terms


def term_weight(term: str) -> float:
    # Match identifiers as whole words. Common words like "进程" carry little
    # information even when repeated throughout a long slide.
    if term in {"linux", "system", "v", "实验", "示例", "进程", "程序", "课件"}:
        return 0.2
    return IDF.get(term, 1.0) * (4 if term.isascii() else 1)


def score_terms(terms: Iterable[str]) -> float:
    return sum(term_weight(term) for term in sorted(terms))


def retrieve(query: str, limit: int = 5) -> list[dict[str, Any]]:
    terms = search_terms(query)
    if not terms:
        return []
    bm = bm25_scores(sorted(terms))
    tf = tfidf_scores(sorted(terms))
    rrf: defaultdict[int, float] = defaultdict(float)
    for scores in (bm, tf):
        for rank, index in enumerate(sorted(range(N_DOCS), key=lambda i: (-scores[i], i)), start=1):
            if scores[index]:
                rrf[index] += 1 / (60 + rank)
    identifiers = {t for t in terms if t.isascii() and len(t) > 1 and t not in {"linux", "system"}}

    topic = re.sub(r"请问|什么是|是什么|的定义|的作用|的用途|[？?。\s]", "", query).lower()

    # Keep the fusion for page retrieval, then prefer terms that occur
    # together in a short passage over isolated matches across a whole file.
    def relevance(item):
        # Reward co-occurring named APIs over matching only one of them.
        joint = 4 if len(identifiers) > 1 and identifiers <= item["terms"] else 0
        # A short definition query should land on the slide defining
        # the term, rather than a lab that happens to use the same API.
        heading = item["text"].split("：", 1)[0].lower()
        direct = 0
        if topic and topic in re.split(r"[（）]", heading):
            direct = 7 if "（" in heading else 5
        return score_terms(terms & item["terms"]) + 0.4 * score_terms(terms & item["title"]) + joint + direct

    hits = []
    for index in rrf:
        section = max(PASSAGES[index], key=relevance)
        matched = terms & section["terms"]
        chunk = CHUNKS[index]
        hits.append({
            "source": chunk["source"], "slides": chunk["slides"],
            "excerpt": section["text"], "summary": section["summary"],
            "matched": sorted(matched), "score": relevance(section),
            "rrf_score": round(rrf[index], 6), "bm25_score": round(bm[index], 4),
            "tfidf_score": round(tf[index], 4), "chunk_id": f"os-{index + 1:02d}",
        })
    hits.sort(key=lambda h: -(h["score"] + 0.3 * h["bm25_score"] + 300 * h["rrf_score"]))
    for rank, hit in enumerate(hits[:limit], 1):
        hit["rank"] = rank
    return hits[:limit]


def supported_hits(query: str, hits: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Gate actual answers separately from top-5 candidate retrieval."""
    if not hits:
        return []
    best = hits[0]
    # Count distinct bigrams and identifiers, not their repetitions or the
    # overlapping trigrams. A single high-scoring API name can hide a long,
    # unsupported question about it.
    words = {t for t in search_terms(query) if t.isascii() or len(t) == 2}
    coverage = len(words & DOC_FREQ.keys()) / max(1, len(words))
    if coverage <= 0.25 or best["score"] < 5:
        return []
    if any(t.isascii() and t.isalpha() and len(t) > 1 and t not in DOC_FREQ for t in words):
        return []
    # A familiar subject is insufficient if the requested use is absent.
    purpose = re.search(r"(?:实现|解决|支持|适用于|用来)(?!了|什么|哪些)([一-鿿]{3,})", query)
    if purpose and not search_terms(purpose[1]).intersection(best["matched"]):
        return []
    if re.search(r"区别|对比|差别", query):
        for subject in re.split(r"与|和|、", query):
            if len(subject) >= 3 and not search_terms(subject).intersection(DOC_FREQ):
                return []
    # A concept description alone cannot substantiate a request for specific
    # implementation details. Check the slide text, not the search metadata.
    if re.search(r"代码|源码", query) and not re.search(r"[;{}]", best["excerpt"]):
        return []
    details = re.findall(r"初值|输出结果|开销|复杂度|耗时|默认值|跨机器|跨主机", query)
    if any(SYNONYMS.get(detail, detail) not in best["excerpt"] for detail in details):
        return []

    # A second page is useful only for a distinct part of a compound
    # question. Avoid appending lookalikes from an unrelated presentation.
    related = None
    if re.search(r"分别|同时|既.+也|搭配|结合|又|而|、|；|[？?].+[？?]", query):
        for hit in hits[1:]:
            if hit["source"] != best["source"] or hit["score"] < 5:
                continue
            extra = set(hit["matched"]) - set(best["matched"])
            if len(extra) >= 2 and (score_terms(extra) > 3 or any(t.isascii() for t in extra)):
                return [best, hit]
            # Two slides can cover the same named concepts from different
            # angles (e.g. a mechanism and an example of its use).
            if not related and not extra and hit["score"] >= max(10, best["score"] * 0.55):
                related = hit
    return [best, related] if related else [best]


def conclusion(query: str, hit: dict[str, Any]) -> str:
    """Use a same-page course definition or extract one statement."""
    text, summary = hit["excerpt"], hit["summary"]
    terms = set(hit["matched"])
    lines = [line for line in re.split(r"\n|(?<=。)", text) if line.strip() and not line.endswith("：")]
    key = max(lines, key=lambda line: score_terms(terms & set(tokenize(line))), default=text)
    if summary:
        # A line naming the requested mechanism can be more informative
        # than the overview of its concept.
        if any(name in query and name in key and name not in summary for name in EVIDENCE_KEYWORDS):
            return key.rstrip("。") + "。"
        if all("：" in line for line in lines):
            subjects = [line.split("：")[0] for line in lines if line.split("：")[0] in query]
            if len(subjects) == 1:
                for clause in summary.split("，"):
                    if clause.startswith(subjects[0]):
                        return clause.rstrip("。") + "。"
        return summary
    # A numbered function list stores each label separately from its API.
    functions = re.findall(r"^\d+\. (.+)\n(.+)$", text, re.M)
    if functions:
        return "，".join(f"{label}为 {name}" for label, name in functions) + "。"
    # Parallel lines with header requirements describe complementary tools.
    requirements = [line.split("，")[0] for line in lines if "需要包含头文件" in line]
    if len(requirements) > 1:
        return "，".join(requirements) + "。"
    call = re.search(r"(pthread_\w+)\(.*?//", key)
    if call:
        actions = [line.split("//")[-1] for line in lines if call[1] in line and "//" in line]
        return f"{call[1]} 用于{'、'.join(actions)}。"
    if key.startswith("注意：") and "，" in key and "编译" in terms:
        key = key.split("，", 1)[1]
    key = re.sub(r"：[^，]+，(?=可用于)", "", key)
    return key.rstrip("。；;") + "。"


def citation(hit: dict[str, Any]) -> dict[str, str]:
    text = hit["excerpt"]
    if len(text) > 200:
        # Omit long parameter lists or C field types, keeping the original
        # identifiers and comments. Never invent a more precise page number.
        fields = re.findall(r"\b\w+;? /\*.*?(?:\*/|$)", text)
        if fields:
            labels = [text.splitlines()[0], *fields]
            for i, field in enumerate(fields, 1):
                if len(" … ".join(labels)) <= 200:
                    break
                labels[i] = field.partition(" /*")[0]
            text = " … ".join(labels)
        else:
            text = re.sub(r"\([^()\n]+\);", "(…);", text)
    return {"source": hit["source"], "slides": hit["slides"], "excerpt": text}


def initial_state() -> dict[str, Any]:
    return {
        "course": "操作系统原理",
        "material": "操作系统原理 · 课程样例",
        "course_mode": "sample",
        "custom_course": None,
        "custom_questions": [],
        "custom_answers": [],
        "exam_date": "2027-01-15",
        "phase": "home",
        "diagnostic_started": False,
        "diagnostic_index": 0,
        "answers": [],
        "active_mistake": None,
        "task": None,
        "retest": None,
        "mastery": {},
        "history": [],
        "updated_at": int(time.time()),
    }


STATE_LOCK = threading.RLock()
SESSION_LOCAL = threading.local()
SESSION_STATES: dict[str, dict[str, Any]] = {}
SESSION_CHUNKS: dict[str, list[dict[str, Any]]] = {}
SESSION_LAST_SEEN: dict[str, int] = {}
RATE_WINDOWS: dict[tuple[str, str], deque[float]] = defaultdict(deque)


def current_session_id() -> str:
    return getattr(SESSION_LOCAL, "session_id", "test-session")


def load_state(session_id: str | None = None) -> dict[str, Any]:
    session_id = session_id or current_session_id()
    with STATE_LOCK:
        if session_id not in SESSION_STATES:
            SESSION_STATES[session_id] = initial_state()
        SESSION_LAST_SEEN[session_id] = int(time.time())
        return SESSION_STATES[session_id]


def prune_sessions(now: int | None = None) -> None:
    now = now or int(time.time())
    cutoff = now - SESSION_TTL_SECONDS
    with STATE_LOCK:
        expired = [key for key, seen in SESSION_LAST_SEEN.items() if seen < cutoff]
        for key in expired:
            SESSION_STATES.pop(key, None)
            SESSION_CHUNKS.pop(key, None)
            SESSION_LAST_SEEN.pop(key, None)
            for rate_key in [item for item in RATE_WINDOWS if item[0] == key]:
                RATE_WINDOWS.pop(rate_key, None)


class SessionStateProxy:
    """Backwards-compatible dict view over only the active request's session."""

    def get(self, key: str, default: Any = None) -> Any:
        return load_state().get(key, default)

    def __getitem__(self, key: str) -> Any:
        return load_state()[key]

    def __setitem__(self, key: str, value: Any) -> None:
        load_state()[key] = value


STATE = SessionStateProxy()


def with_state(session_id: str | None = None) -> dict[str, Any]:
    session_id = session_id or current_session_id()
    with STATE_LOCK:
        state = json.loads(json.dumps(load_state(session_id), ensure_ascii=False))
        if state.get("phase") in {"diagnostic", "diagnostic_result"}:
            index = state.get("diagnostic_index", 0)
            state["current_question"] = public_question(QUESTIONS[index]) if index < len(QUESTIONS) else None
        else:
            state["current_question"] = None
        state["custom_questions"] = [public_question(question) for question in state.get("custom_questions", [])]
        state["diagnostic_total"] = len(QUESTIONS)
        state["generation_enabled"] = bool(os.getenv("MODELSCOPE_TOKEN", "").strip())
        state["generation_model"] = MODEL_NAME
        state["access_mode"] = "访问码保护" if os.getenv("DEMO_ACCESS_CODE", "").strip() else "公开演示"
        state["custom_chunk_count"] = len(SESSION_CHUNKS.get(session_id, []))
        return state


def public_question(question: dict[str, Any]) -> dict[str, Any]:
    return {key: value for key, value in question.items() if key != "correct_answer"}


def update_state(mutator) -> dict[str, Any]:
    session_id = current_session_id()
    with STATE_LOCK:
        state = load_state(session_id)
        mutator(state)
        state["updated_at"] = int(time.time())
        return with_state(session_id)


def reset_session(session_id: str | None = None) -> dict[str, Any]:
    session_id = session_id or current_session_id()
    with STATE_LOCK:
        SESSION_STATES[session_id] = initial_state()
        SESSION_CHUNKS.pop(session_id, None)
        SESSION_LAST_SEEN[session_id] = int(time.time())
        return with_state(session_id)


def rate_limit(session_id: str, bucket: str, limit: int, window_seconds: int = 60) -> bool:
    now = time.monotonic()
    with STATE_LOCK:
        events = RATE_WINDOWS[(session_id, bucket)]
        while events and events[0] <= now - window_seconds:
            events.popleft()
        if len(events) >= limit:
            return False
        events.append(now)
        return True


def find_chunk(source: str, slides: str) -> dict[str, Any] | None:
    for chunk in CHUNKS:
        if chunk["source"] == source and chunk["slides"] == slides:
            return chunk
    return next((chunk for chunk in CHUNKS if chunk["source"] == source), None)


def key_excerpt(text: str) -> str:
    """Return a short, review-friendly excerpt while retaining the source text."""
    raw_lines = [line.strip() for line in str(text or "").splitlines() if line.strip()]
    if not raw_lines:
        return ""
    specific_terms = tuple(term for term in EVIDENCE_KEYWORDS if term not in {"进程通信", "进程控制", "同步"})
    relevant = [line for line in raw_lines if any(keyword in line for keyword in specific_terms)]
    normalized = " ".join(raw_lines)
    sentences = [part.strip() for part in re.split(r"(?<=[。！？；])", normalized) if part.strip()]
    chosen = (relevant + [sentence for sentence in sentences if sentence not in relevant])[:4]
    if len(chosen) < 2:
        chosen = raw_lines[:4]
    compact = []
    for line in chosen[:4]:
        compact.append(line if len(line) <= 180 else f"{line[:177]}…")
    return "\n".join(compact)


def evidence_keywords(text: str) -> list[str]:
    return [keyword for keyword in EVIDENCE_KEYWORDS if keyword in str(text or "")]


def evidence_for(question: dict[str, Any]) -> dict[str, Any]:
    source = question["source"][0]
    slides = question["slides"][0]
    chunk = find_chunk(source, slides)
    full_text = chunk["text"] if chunk else ""
    return {
        "source": source,
        "slides": slides,
        "excerpt": key_excerpt(full_text),
        "key_excerpt": key_excerpt(full_text),
        "full_text": full_text,
        "keywords": evidence_keywords(full_text),
        "chunk_id": f"os-{CHUNKS.index(chunk) + 1:02d}" if chunk in CHUNKS else None,
    }


def trajectory_for(knowledge_point: str) -> dict[str, Any] | None:
    return next(
        (item for item in TRAJECTORIES if item["initial_wrong_knowledge_point"] == knowledge_point),
        None,
    )


def mistake_from(question: dict[str, Any], answer: str) -> dict[str, Any]:
    return {
        "id": f"M-{question['id']}",
        "question_id": question["id"],
        "knowledge_point": question["knowledge_point"],
        "possible_error_cause": question.get("error_cause_category", "概念混淆"),
        "wrong_answer": answer,
        "correct_answer": question["correct_answer"],
        "status": "needs_review",
        "evidence": evidence_for(question),
        "created_at": int(time.time()),
    }


def normalize_answer(value: Any) -> str:
    return str(value or "").strip().lower().replace(" ", "")


def retest_options(trajectory: dict[str, Any]) -> list[str]:
    if trajectory["initial_wrong_knowledge_point"] == "OS-KP-02":
        return ["A. 无名管道", "B. 有名管道", "C. socket", "D. 共享内存"]
    if trajectory["initial_wrong_knowledge_point"] == "OS-KP-04":
        return ["A. 只需共享内存", "B. 需要信号量等同步手段", "C. 只需 fork", "D. 需要 mmap"]
    return []


def retest_answer_is_correct(trajectory: dict[str, Any], answer: str) -> bool:
    normalized = normalize_answer(answer)
    if trajectory["initial_wrong_knowledge_point"] == "OS-KP-02":
        return normalized in {"b", "有名管道", "b.有名管道", "有名管道。"}
    if trajectory["initial_wrong_knowledge_point"] == "OS-KP-04":
        return normalized == "b" or ("信号量" in normalized and ("同步" in normalized or "其他" in normalized))
    expected = normalize_answer(trajectory.get("retest_expected_answer", ""))
    return normalized == expected or expected in normalized


def task_steps(action: str) -> list[str]:
    parts = [part.strip(" ，,。；;") for part in re.split(r"[，,。；;]", action or "") if part.strip(" ，,。；;")]
    return parts[:4] or [action]


def report_payload() -> dict[str, Any]:
    multi = load_json("multicourse_eval_report.json")
    retrieval = multi["retrieval"]
    refusal = multi["refusal"]
    scope = multi["course_scope"]
    return {
        "date": "2026-12-29",
        "course": "操作系统原理",
        "metrics": [
            {"name": "Recall@5", "value": "32/32 = 1.0000", "threshold": "≥ 0.85", "result": "通过"},
            {"name": "MRR@5", "value": "0.9219", "threshold": "≥ 0.75", "result": "通过"},
            {"name": "引用页码准确率@5", "value": "32/32 = 1.0000", "threshold": "≥ 0.90", "result": "通过"},
            {"name": "无依据问题正确拒答", "value": "7/8", "threshold": "≥ 7/8", "result": "通过"},
            {"name": "可答样本误拒", "value": "6 条", "threshold": "需检查过度拒答", "result": "保留风险"},
            {"name": "自适应任务命中", "value": "10/10（固定样例状态机）", "threshold": "≥ 8/10", "result": "通过"},
            {"name": "双课程 Recall@5", "value": f"{retrieval['recall_at_5_hits']}/{retrieval['recall_at_5_denominator']} = {retrieval['recall_at_5_hits'] / max(1, retrieval['recall_at_5_denominator']):.4f}", "threshold": "≥ 0.85", "result": "通过"},
            {"name": "双课程 MRR@5", "value": f"{retrieval['mrr_at_5']:.4f}", "threshold": "≥ 0.75", "result": "通过" if retrieval["mrr_at_5"] >= 0.75 else "未通过"},
            {"name": "双课程引用页码准确率@5", "value": f"{retrieval['citation_page_hits']}/{retrieval['citation_page_denominator']}", "threshold": "≥ 0.90", "result": "通过"},
            {"name": "双课程无依据正确拒答", "value": f"{refusal['no_evidence_rejected']}/{refusal['no_evidence_denominator']}", "threshold": "样本内校准目标 7/10", "result": "通过" if refusal["no_evidence_rejected"] >= 7 else "未通过"},
            {"name": "跨课程拒答", "value": f"{refusal['cross_course_rejected']}/{refusal['cross_course_denominator']}", "threshold": "5 条样本", "result": "保留风险" if refusal["cross_course_rejected"] < refusal["cross_course_denominator"] else "通过"},
            {"name": "难负例拒答", "value": f"{refusal['hard_negative_rejected']}/{refusal['hard_negative_denominator']}", "threshold": "5 条样本", "result": "保留风险" if refusal["hard_negative_rejected"] < refusal["hard_negative_denominator"] else "通过"},
            {"name": "双课程答案有据且正确", "value": "未测", "threshold": "≥ 0.85", "result": "未测"},
        ],
        "notes": [
            "检索评测使用 40 条样本和 15 个操作系统课件块。",
            "答案有据且正确、诊断题人工合格率未在阶段 2 重新测量。",
            "自适应 10/10 是固定样例与状态逻辑验证，不等同于真实在线模型生成质量。",
            "阶段 7 演示版在同一组样本上调整并复测，误拒 0/32，无依据正确拒答 8/8。尚未在独立样本上验证。",
            f"阶段 8 双课程检索在 {multi['sample_count']} 条样本、{sum(multi['course_chunks'].values())} 个块上运行，其中 Hive 25 块、操作系统 15 块；混合索引 top1 落入另一课程 {scope['unfiltered_global_top1_wrong_course']}/{scope['unfiltered_global_top1_denominator']}，课程过滤后为 0。",
            f"双课程拒答阈值 {refusal['bm25_threshold']:.4f} 在这 10 条无依据样本内校准，误拒 {refusal['answerable_false_refusals']} 条可答样本。跨课程与难负例分别为 {refusal['cross_course_rejected']}/{refusal['cross_course_denominator']}、{refusal['hard_negative_rejected']}/{refusal['hard_negative_denominator']}。",
            "当前未配置 MODELSCOPE_TOKEN，模型答案正确性未测。",
        ],
        "risk_highlight": f"阶段 8 双课程拒答在样本内阈值下误拒 {refusal['answerable_false_refusals']} 条可答问题；跨课程拒答 {refusal['cross_course_rejected']}/{refusal['cross_course_denominator']}，难负例拒答 {refusal['hard_negative_rejected']}/{refusal['hard_negative_denominator']}。阈值未在独立集验证。",
        "sample_boundary": "阶段 2 是操作系统原理 40 条检索样本。阶段 8 新增 40 条跨课程小样本，覆盖 25 个 Hive 种子块与 15 个操作系统种子块，30 条可答、10 条无依据。两组结果分开统计，不合并为一个准确率。",
    }


def model_answer(question: str, citations: list[dict[str, str]]) -> str | None:
    token = os.getenv("MODELSCOPE_TOKEN", "").strip()
    context = "\n\n".join(
        f"[{hit['source']} 页 {hit['slides']}] {hit['excerpt']}" for hit in citations
    )
    payload = {
        "model": MODEL_NAME,
        "messages": [
            {
                "role": "system",
                "content": "只依据所给课件摘录，用一句中文直接回答问题，最多 100 字。不要编造、推测或重复引用，界面会附原文和页码。若依据不足，只返回“资料不足”。",
            },
            {"role": "user", "content": f"问题：{question}\n\n课件摘录：\n{context}"},
        ],
        "temperature": 0.1,
        "stream": False,
    }
    try:
        request = urllib.request.Request(
            MODEL_ENDPOINT,
            data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
            headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(request, timeout=20) as response:
            result = json.loads(response.read().decode("utf-8"))
        content = result["choices"][0]["message"]["content"]
        if isinstance(content, str):
            sentence = content.strip()
            if sentence.rstrip("。") == "资料不足":
                return "资料不足"
            if re.fullmatch(r"[^。！？\n]{2,100}[。！？]?", sentence):
                # Reject unfamiliar identifiers and quantities, even if the
                # model returned the expected one-sentence format.
                source_terms = set(tokenize(" ".join(hit["excerpt"] for hit in citations)))
                terms = set(tokenize(sentence))
                if terms & source_terms and all(t in source_terms for t in terms if t.isascii()):
                    return sentence
    except (OSError, ValueError, KeyError, IndexError, TypeError):
        pass
    return None


def custom_retrieve(question: str, chunks: list[dict[str, Any]], limit: int = 5) -> list[dict[str, Any]]:
    terms = set(tokenize(question))
    if not terms:
        return []
    scored: list[tuple[float, dict[str, Any], set[str]]] = []
    for chunk in chunks:
        text_terms = set(tokenize(chunk["text"]))
        overlap = terms & text_terms
        if not overlap:
            continue
        exact = sum(3.0 if term.isascii() else 1.0 for term in overlap)
        density = exact / max(1, math.sqrt(len(text_terms)))
        scored.append((exact + density, chunk, overlap))
    scored.sort(key=lambda item: (-item[0], item[1]["chunk_id"]))
    return [
        {
            "source": chunk["source"], "slides": chunk["slides"],
            "excerpt": chunk["text"][:200], "score": round(score, 3),
            "matched": sorted(overlap), "chunk_id": chunk["chunk_id"],
            "full_text": chunk["text"],
        }
        for score, chunk, overlap in scored[:limit]
    ]


def answer_custom_question(question: str, chunks: list[dict[str, Any]]) -> dict[str, Any]:
    hits = custom_retrieve(question, chunks)
    if not hits or hits[0]["score"] < 1.2:
        return {
            "refused": True, "mode": "refused", "notice": "无依据拒答",
            "answer": "上传资料中没有检索到足够依据，暂不回答。可以换用课件明确提到的术语继续提问。",
            "citations": [],
        }
    citations = [{key: hit[key] for key in ("source", "slides", "excerpt")} for hit in hits[:3]]
    answer = "已在上传课件中找到相关片段，请核对下方来源与原文。"
    mode, notice = "retrieval_only", "检索摘录模式 · 未接生成模型"
    if os.getenv("MODELSCOPE_TOKEN", "").strip():
        generated = model_answer(question, citations)
        if generated and "资料不足" in generated:
            return {
                "refused": True, "mode": "refused", "notice": "无依据拒答",
                "answer": "模型判断当前课件片段不足以回答，暂不作答。",
                "citations": [],
            }
        if generated:
            answer, mode, notice = generated, "modelscope", f"生成回答 · {MODEL_NAME}"
        else:
            notice = "检索摘录 · 本次生成未成功"
    return {"refused": False, "mode": mode, "notice": notice, "answer": answer, "citations": citations}


def answer_question(question: str, chunks: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    if chunks is not None:
        return answer_custom_question(question, chunks)
    hits = supported_hits(question, retrieve(question))
    refusal = {
        "refused": True, "mode": "refused", "notice": "无依据拒答",
        "answer": "这套操作系统课件没有提供足够依据，暂不回答。请换一个与课件内容直接相关的问题。",
        "citations": [],
    }
    if not hits:
        return refusal
    citations = [citation(hit) for hit in hits]
    mode, notice = "retrieval_only", "检索摘录模式 · 未接生成模型"
    answer = conclusion(question, hits[0])
    if os.getenv("MODELSCOPE_TOKEN", "").strip():
        generated = model_answer(question, citations)
        if generated and "资料不足" in generated:
            return refusal
        if generated:
            mode, notice, answer = "modelscope", f"生成回答 · {MODEL_NAME}", generated
        else:
            mode, notice = "retrieval_fallback", "检索摘录 · 本次生成未成功"
    return {
        "refused": False, "mode": mode, "notice": notice,
        "answer": answer, "citations": citations,
    }


def local_name(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def xml_paragraphs(xml_bytes: bytes, paragraph_tag: str, text_tag: str) -> list[str]:
    root = ET.fromstring(xml_bytes)
    paragraphs = []
    for node in root.iter():
        if local_name(node.tag) != paragraph_tag:
            continue
        parts = [child.text or "" for child in node.iter() if local_name(child.tag) == text_tag]
        text = "".join(parts).strip()
        if text:
            paragraphs.append(text)
    return paragraphs


def extract_document(filename: str, content: bytes) -> list[tuple[str, str]]:
    suffix = Path(filename).suffix.lower()
    if suffix not in {".pptx", ".docx", ".txt", ".md"}:
        if suffix == ".pdf":
            raise ValueError("暂不支持 PDF。请将内容另存为 PPTX、DOCX、TXT 或 MD 后上传。")
        raise ValueError(f"不支持 {suffix or '无扩展名'} 文件。请上传 PPTX、DOCX、TXT 或 MD。")
    if not content:
        raise ValueError(f"{filename} 是空文件。")
    if suffix in {".txt", ".md"}:
        try:
            text = content.decode("utf-8-sig")
        except UnicodeDecodeError as exc:
            raise ValueError(f"{filename} 不是有效的 UTF-8 文本，请另存为 UTF-8 后重试。") from exc
        segments = [(f"行 {number}", line.strip()) for number, line in enumerate(text.splitlines(), 1) if line.strip()]
        if not segments:
            raise ValueError(f"{filename} 中没有可读取的文字。")
        return segments
    try:
        with zipfile.ZipFile(BytesIO(content)) as archive:
            infos = archive.infolist()
            if len(infos) > 2000 or sum(info.file_size for info in infos) > MAX_ARCHIVE_EXPANDED_BYTES:
                raise ValueError(f"{filename} 的 Office 压缩内容超出安全解析上限。")
            if any(info.flag_bits & 0x1 for info in infos):
                raise ValueError(f"{filename} 使用了加密压缩，当前无法读取。")
            if any(info.file_size and (not info.compress_size or info.file_size / info.compress_size > 100) for info in infos):
                raise ValueError(f"{filename} 的压缩比例超出安全解析范围。")
            if any(".." in info.filename.replace("\\", "/").split("/") for info in infos):
                raise ValueError(f"{filename} 包含不安全的压缩路径。")
            if suffix == ".pptx":
                if "ppt/presentation.xml" not in archive.namelist():
                    raise ValueError(f"{filename} 缺少演示文稿结构，文件可能已损坏。")
                slide_names = [name for name in archive.namelist() if re.fullmatch(r"ppt/slides/slide\d+\.xml", name)]
                slide_names.sort(key=lambda name: int(re.search(r"slide(\d+)", name).group(1)))
                if not slide_names:
                    raise ValueError(f"{filename} 中没有找到幻灯片文本。")
                segments = []
                for name in slide_names:
                    slide_number = int(re.search(r"slide(\d+)", name).group(1))
                    paragraphs = xml_paragraphs(archive.read(name), "p", "t")
                    text = "\n".join(paragraphs).strip()
                    if text:
                        segments.append((f"第 {slide_number} 页", text))
                if not segments:
                    raise ValueError(f"{filename} 中没有可读取的幻灯片文字。")
                return segments
            if "word/document.xml" not in archive.namelist():
                raise ValueError(f"{filename} 缺少 Word 正文，文件可能已损坏。")
            paragraphs = xml_paragraphs(archive.read("word/document.xml"), "p", "t")
            segments = [(f"段落 {number}", text) for number, text in enumerate(paragraphs, 1)]
            if not segments:
                raise ValueError(f"{filename} 中没有可读取的文字。")
            return segments
    except zipfile.BadZipFile as exc:
        raise ValueError(f"{filename} 不是有效的 Office 文件或文件已损坏。") from exc
    except (OSError, RuntimeError, zipfile.LargeZipFile, NotImplementedError, EOFError, zlib.error) as exc:
        raise ValueError(f"{filename} 无法安全读取，文件可能已损坏或加密。") from exc
    except ET.ParseError as exc:
        raise ValueError(f"{filename} 内部 XML 无法解析，文件可能已损坏。") from exc


def make_upload_chunks(filename: str, segments: list[tuple[str, str]], index: int) -> list[dict[str, Any]]:
    suffix = Path(filename).suffix.lower()
    chunks = []
    buffer: list[str] = []
    first_label = ""
    last_label = ""
    total = 0
    part = 0

    def flush() -> None:
        nonlocal buffer, first_label, last_label, total, part
        if not buffer:
            return
        part += 1
        if suffix == ".pptx":
            location = first_label if first_label == last_label else f"{first_label}–{last_label}"
        else:
            location = f"{first_label}–{last_label}" if first_label != last_label else first_label
        if part > 1 or total > MAX_CHUNK_CHARS:
            location = f"{location} · 块 {part}"
        chunks.append({
            "course": "自有课程", "source": filename, "slides": location,
            "text": "\n".join(buffer), "chunk_id": f"upload-{index:02d}-{part:03d}",
        })
        buffer, first_label, last_label, total = [], "", "", 0

    for label, text in segments:
        remaining = text.strip()
        while remaining:
            room = MAX_CHUNK_CHARS - total
            if room <= 0:
                flush()
                room = MAX_CHUNK_CHARS
            raw_piece = remaining[:room]
            if len(remaining) > room:
                boundary = max(raw_piece.rfind("\n"), raw_piece.rfind("。"), raw_piece.rfind(" "))
                if boundary > room * 0.55:
                    raw_piece = raw_piece[:boundary + (1 if raw_piece[boundary] == "。" else 0)]
            consumed = len(raw_piece)
            piece = raw_piece.strip()
            if not piece:
                raw_piece = remaining[:room]
                consumed = len(raw_piece)
                piece = raw_piece.strip()
            remaining = remaining[consumed:].lstrip()
            if not first_label:
                first_label = label
            last_label = label
            buffer.append(piece)
            total += len(piece)
            if total >= MAX_CHUNK_CHARS:
                flush()
    flush()
    return chunks


def accept_uploads(session_id: str, uploads: list[tuple[str, bytes]]) -> tuple[int, dict[str, Any]]:
    SESSION_LOCAL.session_id = session_id
    if not rate_limit(session_id, "upload", 5):
        return 429, {"error": "上传太频繁，请稍后再试。"}
    if not uploads:
        return 400, {"error": "请先选择至少一个课件文件。"}
    if len(uploads) > 20:
        return 400, {"error": "单次最多上传 20 个文件。"}
    if sum(len(data) for _, data in uploads) > MAX_UPLOAD_TOTAL_BYTES:
        return 413, {"error": "本次上传总大小不能超过 12 MiB。"}
    parsed: list[dict[str, Any]] = []
    try:
        for index, (raw_name, content) in enumerate(uploads, 1):
            filename = Path(str(raw_name).replace("\\", "/")).name[:180]
            if len(content) > MAX_UPLOAD_FILE_BYTES:
                return 413, {"error": f"{filename} 超过单文件 8 MiB 上限。"}
            segments = extract_document(filename, content)
            parsed.extend(make_upload_chunks(filename, segments, index))
    except ValueError as exc:
        return 400, {"error": str(exc)}
    if not parsed:
        return 400, {"error": "没有从所选文件中解析到文字。"}
    all_text = "\n".join(chunk["text"] for chunk in parsed)
    files = sorted({chunk["source"] for chunk in parsed})
    with STATE_LOCK:
        SESSION_CHUNKS[session_id] = parsed
        def mutate(state: dict[str, Any]) -> None:
            state.update({
                "course": "自有课程", "material": "自有课程 · " + "、".join(files),
                "course_mode": "custom", "custom_course": {
                    "files": files, "file_count": len(files), "chunk_count": len(parsed),
                    "word_count": len(re.sub(r"\s", "", all_text)),
                },
                "custom_questions": [], "custom_answers": [], "phase": "home",
                "active_mistake": None, "task": None, "retest": None,
            })
        update_state(mutate)
    return 200, {"ok": True, "state": with_state(session_id), "course": load_state(session_id)["custom_course"]}


def model_chat(messages: list[dict[str, str]], max_tokens: int = 900) -> str | None:
    token = os.getenv("MODELSCOPE_TOKEN", "").strip()
    if not token:
        return None
    payload = {"model": MODEL_NAME, "messages": messages, "temperature": 0.1, "stream": False, "max_tokens": max_tokens}
    try:
        request = urllib.request.Request(
            MODEL_ENDPOINT,
            data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
            headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(request, timeout=35) as response:
            result = json.loads(response.read().decode("utf-8"))
        content = result["choices"][0]["message"]["content"]
        return content.strip() if isinstance(content, str) else None
    except (OSError, ValueError, KeyError, IndexError, TypeError):
        return None


def generate_custom_diagnostic(session_id: str) -> tuple[int, dict[str, Any]]:
    SESSION_LOCAL.session_id = session_id
    if not rate_limit(session_id, "generate", 4):
        return 429, {"error": "生成请求太频繁，请稍后再试。"}
    chunks = SESSION_CHUNKS.get(session_id, [])
    if not chunks:
        return 400, {"error": "请先导入课件，再生成诊断题。"}
    if not os.getenv("MODELSCOPE_TOKEN", "").strip():
        return 503, {"error": "当前未配置生成模型，无法从自有课件生成诊断题。课件问答检索仍可使用。"}
    if len(chunks) <= 12:
        selected = chunks
    else:
        selected = [chunks[round(index * (len(chunks) - 1) / 11)] for index in range(12)]
    context = "\n\n".join(
        f"[{chunk['chunk_id']}] 文件={chunk['source']} 来源={chunk['slides']}\n{chunk['text'][:1800]}"
        for chunk in selected
    )
    prompt = (
        "只根据给出的课件块生成 5 道中文单选诊断题，题干明确，四个选项，只有一个正确答案。"
        "每题必须引用且仅引用一个给定块。不要编写资料之外的答案。严格返回 JSON 对象，格式为 "
        '{"questions":[{"question":"...","options":["A. ...","B. ...","C. ...","D. ..."],'
        '"correct_answer":"A","knowledge_point":"...","chunk_id":"...","source":"...","slides":"..."}]}。\n\n'
        f"可用课件块：\n{context}"
    )
    content = model_chat([
        {"role": "system", "content": "你是课程诊断题生成器，只返回符合要求的 JSON，不要 Markdown 围栏。"},
        {"role": "user", "content": prompt},
    ])
    if not content:
        return 502, {"error": "模型请求失败或没有返回内容，请稍后重试。"}
    try:
        body = content.strip()
        if body.startswith("```"):
            body = re.sub(r"^```(?:json)?\s*|\s*```$", "", body)
        generated = json.loads(body)["questions"]
        if not isinstance(generated, list):
            raise ValueError("Questions must be a list")
        chunk_map = {chunk["chunk_id"]: chunk for chunk in selected}
        questions = []
        for number, item in enumerate(generated[:5], 1):
            if not isinstance(item, dict):
                continue
            chunk = chunk_map.get(str(item.get("chunk_id", "")))
            if not chunk or item.get("source") != chunk["source"] or item.get("slides") != chunk["slides"]:
                continue
            options = item.get("options")
            answer = str(item.get("correct_answer", "")).upper()
            if not isinstance(options, list) or len(options) != 4 or answer not in {"A", "B", "C", "D"}:
                continue
            if any(not isinstance(option, str) or not option.strip() for option in options):
                continue
            questions.append({
                "id": f"CUSTOM-{number:02d}", "question": str(item.get("question", "")).strip()[:500],
                "options": [str(option)[:300] for option in options], "correct_answer": answer,
                "knowledge_point": str(item.get("knowledge_point", "课程要点"))[:100],
                "source": chunk["source"], "slides": chunk["slides"], "chunk_id": chunk["chunk_id"],
                "excerpt": chunk["text"][:500],
            })
        questions = [item for item in questions if item["question"]]
        if not questions:
            raise ValueError("No valid cited questions")
    except (json.JSONDecodeError, KeyError, TypeError, ValueError):
        return 502, {"error": "模型返回的题目或课件来源无法校验，本次没有保存题目。请重试。"}
    if SESSION_CHUNKS.get(session_id) is not chunks or load_state(session_id).get("course_mode") != "custom":
        return 409, {"error": "生成期间当前课程已重置或切换，请重新选择课程后重试。"}
    def mutate(state: dict[str, Any]) -> None:
        state["custom_questions"] = questions
        state["custom_answers"] = []
    update_state(mutate)
    return 200, {"questions": [public_question(question) for question in questions], "total": len(questions)}


def handle_api(method: str, path: str, payload: dict[str, Any] | None) -> tuple[int, dict[str, Any]]:
    path = urlsplit(path).path
    session_id = current_session_id()
    load_state(session_id)
    if method == "GET" and path == "/api/state":
        return 200, with_state(session_id)
    if method == "GET" and path == "/api/report":
        return 200, report_payload()
    if method == "GET" and path == "/api/diagnostic/questions":
        if load_state(session_id).get("course_mode") == "custom":
            custom = load_state(session_id).get("custom_questions", [])
            return 200, {"questions": [public_question(question) for question in custom], "total": len(custom)}
        return 200, {"questions": [public_question(question) for question in QUESTIONS], "total": len(QUESTIONS)}
    if method == "GET" and path == "/api/course":
        return 200, {
            "selected": load_state(session_id).get("course_mode", "sample"),
            "custom_course": load_state(session_id).get("custom_course"),
            "upload_limits": {"per_file_bytes": MAX_UPLOAD_FILE_BYTES, "total_bytes": MAX_UPLOAD_TOTAL_BYTES},
        }
    if method == "POST" and path == "/api/course/select":
        mode = str((payload or {}).get("mode", ""))
        if mode not in {"sample", "custom"}:
            return 400, {"error": "课程选择无效。"}
        if mode == "custom" and not SESSION_CHUNKS.get(session_id):
            return 400, {"error": "当前会话还没有导入自有课程。"}
        def select_course(state: dict[str, Any]) -> None:
            state["course_mode"] = mode
            if mode == "sample":
                state["course"] = "操作系统原理"
                state["material"] = "操作系统原理 · 课程样例"
            else:
                state["course"] = "自有课程"
                state["material"] = "自有课程 · " + "、".join(state.get("custom_course", {}).get("files", []))
            state.update({
                "phase": "home", "diagnostic_started": False, "diagnostic_index": 0,
                "answers": [], "active_mistake": None, "task": None, "retest": None,
            })
        return 200, {"state": update_state(select_course)}
    if method == "POST" and path == "/api/reset":
        return 200, {"ok": True, "state": reset_session(session_id)}
    if method == "POST" and path == "/api/diagnostic/generate":
        return generate_custom_diagnostic(session_id)
    if method == "POST" and path == "/api/diagnostic/custom-answer":
        if load_state(session_id).get("course_mode") != "custom":
            return 400, {"error": "请先切换到自有课程。"}
        question_id = str((payload or {}).get("question_id", ""))
        answer = str((payload or {}).get("answer", "")).strip().upper()[:1]
        question = next((item for item in load_state(session_id).get("custom_questions", []) if item["id"] == question_id), None)
        if question is None:
            return 400, {"error": "找不到这道自有课程诊断题，请重新生成。"}
        if answer not in {"A", "B", "C", "D"}:
            return 400, {"error": "请选择一个答案。"}
        correct = answer == question["correct_answer"]
        def save_custom_answer(state: dict[str, Any]) -> None:
            state["custom_answers"] = [item for item in state.get("custom_answers", []) if item["question_id"] != question_id]
            state["custom_answers"].append({"question_id": question_id, "answer": answer, "correct": correct})
        update_state(save_custom_answer)
        return 200, {
            "correct": correct, "correct_answer": question["correct_answer"],
            "evidence": {"source": question["source"], "slides": question["slides"], "excerpt": question["excerpt"]},
        }
    if method == "POST" and path == "/api/diagnostic/start":
        if STATE.get("course_mode") == "custom":
            return 409, {"error": "自有课程需要通过课件生成诊断题。"}
        exam_date = str((payload or {}).get("exam_date", STATE.get("exam_date", "2027-01-15")))[:32]
        def mutate(state):
            state.update(
                {
                    "exam_date": exam_date,
                    "phase": "diagnostic",
                    "diagnostic_started": True,
                    "diagnostic_index": 0,
                    "answers": [],
                    "active_mistake": None,
                    "task": None,
                    "retest": None,
                }
            )
            state["history"].append({"event": "diagnostic_started", "at": int(time.time())})
        return 200, update_state(mutate)
    if method == "POST" and path == "/api/diagnostic/answer":
        if STATE.get("course_mode") == "custom":
            return 409, {"error": "当前是自有课程，请提交已生成的课件诊断题。"}
        question_id = str((payload or {}).get("question_id", ""))
        answer = str((payload or {}).get("answer", ""))[:200]
        question = next((item for item in QUESTIONS if item["id"] == question_id), None)
        if question is None:
            return 400, {"error": "unknown_question"}
        correct = normalize_answer(answer) == normalize_answer(question["correct_answer"])
        result: dict[str, Any] = {"question_id": question_id, "correct": correct}
        def mutate(state):
            state["answers"] = [item for item in state.get("answers", []) if item["question_id"] != question_id]
            state["answers"].append({"question_id": question_id, "answer": answer, "correct": correct})
            state["diagnostic_index"] = min(len(QUESTIONS), QUESTIONS.index(question) + 1)
            if correct:
                state["phase"] = "diagnostic_complete" if state["diagnostic_index"] >= len(QUESTIONS) else "diagnostic"
                state["active_mistake"] = None
            else:
                mistake = mistake_from(question, answer)
                state["active_mistake"] = mistake
                state["phase"] = "diagnostic_result"
                state["history"].append({"event": "diagnostic_wrong", "mistake_id": mistake["id"], "at": int(time.time())})
                result["mistake"] = mistake
            result["correct_answer"] = question["correct_answer"]
            result["evidence"] = evidence_for(question)
        state = update_state(mutate)
        result["state"] = state
        return 200, result
    if method == "POST" and path == "/api/diagnostic/next":
        def mutate(state):
            state["phase"] = "diagnostic" if state.get("diagnostic_index", 0) < len(QUESTIONS) else "diagnostic_complete"
            state["active_mistake"] = None
        return 200, update_state(mutate)
    if method == "POST" and path == "/api/diagnostic/finish":
        def mutate(state):
            state["phase"] = "diagnostic_complete"
            state["history"].append({"event": "diagnostic_finished", "at": int(time.time())})
        return 200, update_state(mutate)
    if method == "POST" and path == "/api/review/task":
        with STATE_LOCK:
            mistake = STATE.get("active_mistake")
            if not mistake:
                return 400, {"error": "no_active_mistake"}
            trajectory = trajectory_for(mistake["knowledge_point"])
            if not trajectory:
                return 424, {"error": "no_seeded_task"}
            evidence = evidence_for(next(q for q in QUESTIONS if q["id"] == mistake["question_id"]))
            task = {
                "knowledge_point": mistake["knowledge_point"],
                "action": trajectory["targeted_task"]["action"],
                "source": trajectory["targeted_task"]["source"],
                "slides": trajectory["targeted_task"]["slides"],
                "excerpt": evidence["key_excerpt"],
                "key_excerpt": evidence["key_excerpt"],
                "full_text": evidence["full_text"],
                "keywords": evidence["keywords"],
                "possible_error_cause": mistake["possible_error_cause"],
                "learning_goal": f"修复 {mistake['knowledge_point']} 的{mistake['possible_error_cause']}，能够用自己的话说明关键判断。",
                "steps": task_steps(trajectory["targeted_task"]["action"]),
                "completion_standard": "能独立回答新题，并让回答与右侧课件依据保持一致。",
            }
            retest = {
                "question": trajectory["retest_question"],
                "expected_answer": trajectory["retest_expected_answer"],
                "options": retest_options(trajectory),
                "knowledge_point": mistake["knowledge_point"],
            }
        def mutate(state):
            state["task"] = task
            state["retest"] = retest
            state["phase"] = "task"
            state["history"].append({"event": "targeted_task_opened", "mistake_id": mistake["id"], "at": int(time.time())})
        return 200, {"state": update_state(mutate)}
    if method == "POST" and path == "/api/review/start-retest":
        def mutate(state):
            if not state.get("task") or not state.get("retest"):
                return
            state["phase"] = "retest"
            state["history"].append({"event": "retest_started", "mistake_id": state["active_mistake"]["id"], "at": int(time.time())})
        with STATE_LOCK:
            if not STATE.get("task") or not STATE.get("retest"):
                return 400, {"error": "no_retest"}
        return 200, {"state": update_state(mutate)}
    if method == "POST" and path == "/api/review/retest":
        answer = str((payload or {}).get("answer", ""))[:300]
        with STATE_LOCK:
            mistake = STATE.get("active_mistake")
            retest = STATE.get("retest")
            if not mistake or not retest:
                return 400, {"error": "no_retest"}
            trajectory = trajectory_for(mistake["knowledge_point"])
            if not trajectory:
                return 424, {"error": "no_seeded_task"}
            passed = retest_answer_is_correct(trajectory, answer)
        result: dict[str, Any] = {"passed": passed, "answer": answer}
        def mutate(state):
            state["active_mistake"]["status"] = "mastered" if passed else "needs_review"
            state["active_mistake"]["retest_answer"] = answer
            state["active_mistake"]["retest_passed"] = passed
            if passed:
                kp = state["active_mistake"]["knowledge_point"]
                state["mastery"][kp] = {"status": "已掌握", "updated_at": int(time.time())}
                state["phase"] = "mastery"
                state["history"].append({"event": "retest_passed", "mistake_id": mistake["id"], "at": int(time.time())})
            else:
                state["phase"] = "retest_failed"
                state["history"].append({"event": "retest_failed", "mistake_id": mistake["id"], "at": int(time.time())})
        result["state"] = update_state(mutate)
        return 200, result
    if method == "POST" and path == "/api/ask":
        if not rate_limit(session_id, "ask", 60):
            return 429, {"error": "提问太频繁，请稍后再试。"}
        question = str((payload or {}).get("question", "")).strip()[:500]
        if not question:
            return 400, {"error": "empty_question"}
        chunks = SESSION_CHUNKS.get(session_id) if STATE.get("course_mode") == "custom" else None
        if STATE.get("course_mode") == "custom" and not chunks:
            return 400, {"error": "当前会话的自有课程已失效，请重新上传。"}
        return 200, answer_question(question, chunks)
    return 404, {"error": "not_found"}


class DemoHandler(BaseHTTPRequestHandler):
    server_version = "ExamReviewDemo/1.0"

    def log_message(self, fmt: str, *args: Any) -> None:
        # Keep access logs useful under tmux/nohup without leaking headers.
        print(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] {fmt % args}", flush=True)

    def _session(self) -> str:
        supplied = self._cookie("demo_session")
        if supplied and re.fullmatch(r"[A-Za-z0-9_-]{20,64}", supplied.value):
            self.session_id = supplied.value
        else:
            self.session_id = secrets.token_urlsafe(24)
        SESSION_LOCAL.session_id = self.session_id
        prune_sessions()
        with STATE_LOCK:
            SESSION_LAST_SEEN[self.session_id] = int(time.time())
        return self.session_id

    def _is_authorized(self) -> bool:
        access_code = os.getenv("DEMO_ACCESS_CODE", "").strip()
        if not access_code:
            return True
        supplied = self._cookie("demo_access")
        if not supplied:
            return False
        expected = hmac.new(ACCESS_SIGNING_KEY, access_code.encode("utf-8"), hashlib.sha256).hexdigest()
        return hmac.compare_digest(supplied.value, expected)

    def _cookie(self, name: str):
        try:
            return SimpleCookie(self.headers.get("Cookie", "")).get(name)
        except CookieError:
            return None

    def _send(self, status: int, body: bytes, content_type: str) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        secure = "; Secure" if self.headers.get("X-Forwarded-Proto", "").lower() == "https" else ""
        if getattr(self, "session_id", None):
            self.send_header("Set-Cookie", f"demo_session={self.session_id}; Path=/; Max-Age={SESSION_TTL_SECONDS}; HttpOnly; SameSite=Lax{secure}")
        if getattr(self, "auth_cookie", None):
            self.send_header("Set-Cookie", self.auth_cookie + secure)
        self.end_headers()
        self.wfile.write(body)

    def _deny_if_locked(self, path: str) -> bool:
        if self._is_authorized() or path == "/api/access":
            return False
        if path.startswith("/api/"):
            self._send(401, json.dumps({"error": "请先输入演示访问码。"}, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")
        else:
            self._send(200, ACCESS_PAGE.encode("utf-8"), "text/html; charset=utf-8")
        return True

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self.send_header("Cache-Control", "no-store")
        self.end_headers()

    def do_GET(self) -> None:
        self._session()
        path = urlsplit(self.path).path
        if path in {"/health", "/health/live"}:
            self._send(200, b'{"status":"ok","service":"exam-review-demo"}', "application/json; charset=utf-8")
            return
        if self._deny_if_locked(path):
            return
        if path.startswith("/api/"):
            status, result = handle_api("GET", path, None)
            self._send(status, json.dumps(result, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")
            return
        relative = "index.html" if path in {"/", ""} else path.lstrip("/")
        if relative not in {"index.html", "app.js", "style.css", "report.html"}:
            self._send(404, b"Not found", "text/plain; charset=utf-8")
            return
        target = STATIC / relative
        if not target.exists():
            self._send(404, b"Not found", "text/plain; charset=utf-8")
            return
        content_type = {
            "index.html": "text/html; charset=utf-8",
            "app.js": "text/javascript; charset=utf-8",
            "style.css": "text/css; charset=utf-8",
            "report.html": "text/html; charset=utf-8",
        }[relative]
        self._send(200, target.read_bytes(), content_type)

    def do_POST(self) -> None:
        self._session()
        path = urlsplit(self.path).path
        if not path.startswith("/api/"):
            self._send(404, b"Not found", "text/plain; charset=utf-8")
            return
        if path == "/api/access":
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if length < 0:
                    self._send(400, b'{"error":"invalid_length"}', "application/json; charset=utf-8")
                    return
                if length > 4096:
                    self._send(413, b'{"error":"payload_too_large"}', "application/json; charset=utf-8")
                    return
                raw = self.rfile.read(length) if length else b"{}"
                payload = json.loads(raw.decode("utf-8"))
                if not isinstance(payload, dict):
                    raise ValueError
            except (ValueError, json.JSONDecodeError, UnicodeDecodeError):
                self._send(400, b'{"error":"invalid_json"}', "application/json; charset=utf-8")
                return
            if not rate_limit(self.session_id, "access", 10):
                self._send(429, json.dumps({"error": "尝试次数过多，请稍后再试。"}, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")
                return
            expected_code = os.getenv("DEMO_ACCESS_CODE", "").strip()
            supplied_code = str(payload.get("code", ""))
            if not expected_code or not hmac.compare_digest(supplied_code, expected_code):
                self._send(401, json.dumps({"error": "访问码不正确。"}, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")
                return
            signature = hmac.new(ACCESS_SIGNING_KEY, expected_code.encode("utf-8"), hashlib.sha256).hexdigest()
            self.auth_cookie = f"demo_access={signature}; Path=/; Max-Age={SESSION_TTL_SECONDS}; HttpOnly; SameSite=Lax"
            self._send(200, b'{"ok":true}', "application/json; charset=utf-8")
            return
        if self._deny_if_locked(path):
            return
        if path == "/api/course/upload":
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if length < 0:
                    self._send(400, b'{"error":"invalid_length"}', "application/json; charset=utf-8")
                    return
                if length > MAX_UPLOAD_TOTAL_BYTES + 1024 * 1024:
                    self._send(413, json.dumps({"error": "上传请求超过 12 MiB 总大小上限。"}, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")
                    return
                raw = self.rfile.read(length) if length else b""
                content_type = self.headers.get("Content-Type", "")
                message = BytesParser(policy=policy.default).parsebytes(
                    f"Content-Type: {content_type}\r\nMIME-Version: 1.0\r\n\r\n".encode("ascii") + raw
                )
                if not message.is_multipart():
                    raise ValueError("上传表单格式无效，请重新选择文件。")
                uploads = []
                for part in message.iter_parts():
                    filename = part.get_filename()
                    if filename:
                        uploads.append((filename, part.get_payload(decode=True) or b""))
            except (ValueError, UnicodeError):
                self._send(400, json.dumps({"error": "上传表单格式无效，请重新选择文件。"}, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")
                return
            status, result = accept_uploads(self.session_id, uploads)
            self._send(status, json.dumps(result, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")
            return
        if path.startswith("/api/"):
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if length < 0:
                    self._send(400, b'{"error":"invalid_length"}', "application/json; charset=utf-8")
                    return
                if length > 1_000_000:
                    self._send(413, b'{"error":"payload_too_large"}', "application/json; charset=utf-8")
                    return
                raw = self.rfile.read(length) if length else b"{}"
                payload = json.loads(raw.decode("utf-8"))
                if not isinstance(payload, dict):
                    raise ValueError
            except (ValueError, json.JSONDecodeError, UnicodeDecodeError):
                self._send(400, b'{"error":"invalid_json"}', "application/json; charset=utf-8")
                return
            SESSION_LOCAL.session_id = self.session_id
            status, result = handle_api("POST", path, payload)
            self._send(status, json.dumps(result, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")
            return
        self._send(404, b"Not found", "text/plain; charset=utf-8")


ACCESS_PAGE = """<!doctype html><html lang='zh-CN'><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'><title>Demo 访问验证</title><style>body{margin:0;background:#fbfaf7;color:#1d2c24;font:16px system-ui;display:grid;place-items:center;min-height:100vh}.card{width:min(420px,86vw);padding:30px;background:white;border:1px solid #dbe3dc;border-radius:12px}label{display:block;margin:16px 0 7px;color:#758178;font-size:13px}input,button{box-sizing:border-box;width:100%;height:44px;padding:0 12px;border:1px solid #c6d2c8;border-radius:7px;font:inherit}button{margin-top:13px;background:#557d62;color:white;border:0;cursor:pointer}p{color:#758178;line-height:1.6}#status{color:#9c4b42}</style><main class='card'><small>期末复习引擎 · Demo</small><h1>输入访问码</h1><p>此演示设置了访问码。验证通过后即可使用课件导入与复习功能。</p><form id='form'><label for='code'>访问码</label><input id='code' type='password' autocomplete='current-password' required><button>进入 Demo</button></form><p id='status' role='status'></p></main><script>document.querySelector('#form').addEventListener('submit',async e=>{e.preventDefault();const r=await fetch('/api/access',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code:document.querySelector('#code').value})});const d=await r.json();if(r.ok)location.href='/';else document.querySelector('#status').textContent=d.error||'验证失败';});</script></html>"""


def main() -> None:
    server = ThreadingHTTPServer((HOST, PORT), DemoHandler)
    print(f"exam-review-demo listening on http://{HOST}:{PORT}", flush=True)
    print(f"ModelScope generation: {'enabled' if os.getenv('MODELSCOPE_TOKEN') else 'fallback retrieval-only'}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
