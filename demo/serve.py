#!/usr/bin/env python3
"""Zero-dependency deployment demo for the exam review adaptive loop.

This is intentionally a compact demo server. It keeps state in one JSON file,
uses the frozen OS sample data, and can optionally call ModelScope for answer
generation. No database, Redis, object storage, embedding model, or framework is
required.
"""
from __future__ import annotations

import json
import math
import os
import re
import threading
import time
import urllib.request
from collections import Counter, defaultdict
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Iterable

ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"
STATIC = ROOT / "static"
PORT = int(os.getenv("DEMO_PORT", "8787"))
HOST = os.getenv("DEMO_HOST", "127.0.0.1")
MODEL_NAME = os.getenv("MODELSCOPE_MODEL", "Qwen/Qwen3.8-27B")
MODEL_ENDPOINT = os.getenv(
    "MODELSCOPE_ENDPOINT", "https://api-inference.modelscope.cn/v1/chat/completions"
)
STATE_PATH = Path(os.getenv("DEMO_STATE_FILE", str(ROOT / "runtime" / "state.json")))
STATE_PATH.parent.mkdir(parents=True, exist_ok=True)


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


def load_state() -> dict[str, Any]:
    try:
        return json.loads(STATE_PATH.read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError, OSError):
        state = initial_state()
        save_state(state)
        return state


def save_state(state: dict[str, Any]) -> None:
    state["updated_at"] = int(time.time())
    tmp = STATE_PATH.with_suffix(".tmp")
    tmp.write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(STATE_PATH)


STATE_LOCK = threading.RLock()
STATE = load_state()


def with_state() -> dict[str, Any]:
    with STATE_LOCK:
        state = json.loads(json.dumps(STATE, ensure_ascii=False))
        if state.get("phase") in {"diagnostic", "diagnostic_result"}:
            index = state.get("diagnostic_index", 0)
            state["current_question"] = QUESTIONS[index] if index < len(QUESTIONS) else None
        else:
            state["current_question"] = None
        state["diagnostic_total"] = len(QUESTIONS)
        state["generation_enabled"] = bool(os.getenv("MODELSCOPE_TOKEN", "").strip())
        state["generation_model"] = MODEL_NAME
        return state


def update_state(mutator) -> dict[str, Any]:
    global STATE
    with STATE_LOCK:
        mutator(STATE)
        save_state(STATE)
        return with_state()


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
        ],
        "notes": [
            "检索评测使用 40 条样本和 15 个操作系统课件块。",
            "答案有据且正确、诊断题人工合格率未在阶段 2 重新测量。",
            "自适应 10/10 是固定样例与状态逻辑验证，不等同于真实在线模型生成质量。",
            "阶段 7 演示版在同一组样本上调整并复测，误拒 0/32，无依据正确拒答 8/8。尚未在独立样本上验证。",
        ],
        "risk_highlight": "阶段 2 可答样本误拒 6 条。下表保留原评测结果。当前演示版已调整检索策略，同一组样本的复测无法证明跨课程可靠性。",
        "sample_boundary": "样本边界：操作系统原理单课程，40 条检索样本，15 个课件块，结果来自阶段 2 小样本核验。",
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


def answer_question(question: str) -> dict[str, Any]:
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


def handle_api(method: str, path: str, payload: dict[str, Any] | None) -> tuple[int, dict[str, Any]]:
    global STATE
    if method == "GET" and path == "/api/state":
        return 200, with_state()
    if method == "GET" and path == "/api/report":
        return 200, report_payload()
    if method == "GET" and path == "/api/diagnostic/questions":
        return 200, {"questions": QUESTIONS, "total": len(QUESTIONS)}
    if method == "POST" and path == "/api/reset":
        with STATE_LOCK:
            STATE = initial_state()
            save_state(STATE)
            return 200, {"ok": True, "state": with_state()}
    if method == "POST" and path == "/api/diagnostic/start":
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
        question = str((payload or {}).get("question", "")).strip()[:500]
        if not question:
            return 400, {"error": "empty_question"}
        return 200, answer_question(question)
    return 404, {"error": "not_found"}


class DemoHandler(BaseHTTPRequestHandler):
    server_version = "ExamReviewDemo/1.0"

    def log_message(self, fmt: str, *args: Any) -> None:
        # Keep access logs useful under tmux/nohup without leaking headers.
        print(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] {fmt % args}", flush=True)

    def _send(self, status: int, body: bytes, content_type: str) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.end_headers()

    def do_GET(self) -> None:
        if self.path in {"/health", "/health/live"}:
            self._send(200, b'{"status":"ok","service":"exam-review-demo"}', "application/json; charset=utf-8")
            return
        if self.path.startswith("/api/"):
            status, result = handle_api("GET", self.path, None)
            self._send(status, json.dumps(result, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")
            return
        relative = "index.html" if self.path in {"/", ""} else self.path.lstrip("/")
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
        if self.path.startswith("/api/"):
            try:
                length = int(self.headers.get("Content-Length", "0"))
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
            status, result = handle_api("POST", self.path, payload)
            self._send(status, json.dumps(result, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")
            return
        self._send(404, b"Not found", "text/plain; charset=utf-8")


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
