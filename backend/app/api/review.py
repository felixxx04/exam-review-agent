from __future__ import annotations

import csv
import inspect
from collections.abc import Mapping
from datetime import datetime, timedelta, timezone
from io import StringIO
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.quiz import _build_quiz_agent, _persisted_question_type, _source_refs
from app.agents.tracker_agent import TrackerAgent
from app.api.dependencies import get_mistake_repository
from app.core.auth import AuthenticatedUser, get_current_user
from app.core.exceptions import LLMProviderError
from app.db.models import AnswerRecord, Concept, ConceptMastery, Question, QuizSession
from app.repositories.mistakes import MistakeData, MistakeRepository
from app.services.course_service import CourseService
from app.db.database import get_db
from app.schemas.common import ApiResponse
from app.schemas.review import (
    AdaptiveRetestRequest,
    DailySessionRequest,
    DailySessionResponse,
    MistakeExportResponse,
    MistakeExplanationResponse,
    MistakeListResponse,
    MistakeRecord,
    MistakeUpdateRequest,
    ReviewSummary,
    StudyDay,
    StudyPlanRequest,
    StudyPlanResponse,
    WeakConcept,
    WeakPointsResponse,
)
from app.services.llm_service import get_default_llm_service
from app.services.adaptive_state import (
    ERROR_CAUSE_CATEGORIES,
    POSSIBLE_CAUSE_LABEL,
    append_transition,
    current_state,
    normalize_error_cause,
)
from app.services.retrieval_service import RetrievalService

router = APIRouter(prefix="/api/review", tags=["review"])


class _UnavailableLLMService:
    def __init__(self, error: LLMProviderError):
        self._error = error

    async def invoke(self, *_args, **_kwargs):
        raise self._error


def _build_tracker(repository: MistakeRepository) -> TrackerAgent:
    try:
        llm = get_default_llm_service()
    except LLMProviderError as exc:
        llm = _UnavailableLLMService(exc)
    return TrackerAgent(mistake_repository=repository, llm_service=llm)


def _record_id(record: Mapping[str, Any]) -> str:
    return str(record.get("id") or record.get("question_id") or "")


def _normalize_mistake(record: Mapping[str, Any]) -> MistakeRecord:
    status = record.get("status") or "unreviewed"
    mastered_at = record.get("mastered_at")
    if mastered_at:
        status = "mastered"

    history = list(record.get("review_history") or [])
    cause_event = next(
        (
            event
            for event in reversed(history)
            if event.get("error_cause_category") in ERROR_CAUSE_CATEGORIES
        ),
        None,
    )
    return MistakeRecord(
        id=_record_id(record),
        question_id=str(record.get("question_id", "")),
        question_text=record.get("question_text") or "暂无题干",
        question_type=record.get("question_type") or "multiple_choice",
        concept=record.get("concept") or "未归类知识点",
        topic=record.get("topic") or "综合",
        wrong_answer=record.get("wrong_answer") or "",
        correct_answer=record.get("correct_answer") or "",
        explanation=record.get("explanation") or None,
        source_material=record.get("source_material") or None,
        source_chunk_ids=list(record.get("source_chunk_ids") or []),
        status=status,
        attempt_count=int(record.get("attempt_count") or 1),
        last_wrong_at=record.get("last_wrong_at") or "",
        correction_note=record.get("correction_note") or "",
        mastered_at=mastered_at,
        next_review_at=record.get("next_review_at"),
        review_history=history,
        error_cause_category=(
            cause_event.get("error_cause_category") if cause_event else None
        ),
        error_cause_label=(
            "学生已修正" if cause_event.get("event") == "error_cause_corrected"
            else POSSIBLE_CAUSE_LABEL
        ) if cause_event else None,
    )


def _task_action(category: str, concept: str, citation: dict[str, Any]) -> str:
    location = citation["location"]
    source = citation["source"]
    actions = {
        "概念混淆": f"阅读《{source}》{location}，把“{concept}”与一个易混概念列成对照表，并各写一个判断例子。",
        "步骤错误": f"依据《{source}》{location}，遮住答案后按顺序复述“{concept}”的操作步骤，再核对每一步。",
        "记忆遗漏": f"复习《{source}》{location}中“{concept}”的关键术语或条件，合上课件默写后逐项核对。",
        "题意误读": f"重读《{source}》{location}，把“{concept}”相关题目的已知条件和所求目标分开标注，再解释它们对应的概念。",
    }
    return actions.get(category, actions["记忆遗漏"])


def _latest_error_cause(history: list[dict[str, Any]]) -> str:
    for event in reversed(history):
        category = event.get("error_cause_category")
        if category in ERROR_CAUSE_CATEGORIES:
            return str(category)
    return "记忆遗漏"


def _normalize_question_text(value: str) -> str:
    return "".join(value.casefold().split())


async def _record_concept_mastery(
    db: AsyncSession,
    *,
    user_id: int,
    course_id: int,
    concept_name: str,
    topic: str,
) -> dict[str, Any] | None:
    normalized_name = concept_name.strip()
    if not normalized_name or normalized_name in {"未归类知识点", "综合", "测试"}:
        return None
    concept = await db.scalar(
        select(Concept).where(
            Concept.user_id == user_id,
            Concept.course_id == course_id,
            Concept.name == normalized_name,
        )
    )
    if concept is None:
        concept = Concept(
            user_id=user_id,
            course_id=course_id,
            name=normalized_name,
            topic=(topic.strip() or "综合")[:100],
        )
        db.add(concept)
        await db.flush()
    mastery = await db.scalar(
        select(ConceptMastery).where(
            ConceptMastery.user_id == user_id,
            ConceptMastery.course_id == course_id,
            ConceptMastery.concept_id == concept.id,
        )
    )
    if mastery is None:
        mastery = ConceptMastery(
            user_id=user_id,
            course_id=course_id,
            concept_id=concept.id,
            mastery_score=1.0,
            evidence_count=1,
        )
        db.add(mastery)
    else:
        mastery.mastery_score = 1.0
        mastery.evidence_count += 1
    await db.flush()
    return {
        "concept_id": concept.id,
        "mastery_score": mastery.mastery_score,
        "evidence_count": mastery.evidence_count,
    }


async def _persist_retest_question(
    db: AsyncSession,
    *,
    user_id: int,
    course_id: int,
    concept: str,
    question_data: Any,
    source_refs: dict[str, dict],
) -> tuple[QuizSession, Question, list[dict]]:
    quiz_session = QuizSession(
        user_id=user_id,
        course_id=course_id,
        question_count=1,
        correct_count=0,
        difficulty="medium",
    )
    db.add(quiz_session)
    await db.flush()
    question = Question(
        quiz_session_id=quiz_session.id,
        user_id=user_id,
        course_id=course_id,
        question_text=question_data.question,
        question_type=_persisted_question_type(question_data),
        options=question_data.options or None,
        correct_answer=question_data.correct,
        explanation=question_data.explanation,
        difficulty="medium",
        topic=concept,
        concept=concept,
        source_chunk_ids=list(question_data.source_chunk_ids),
    )
    db.add(question)
    await db.flush()
    citations = [
        source_refs[chunk_id]
        for chunk_id in question_data.source_chunk_ids
        if chunk_id in source_refs
    ]
    return quiz_session, question, citations


async def _mistake_records(
    repository: MistakeRepository,
    user_id: str,
    *,
    course_id: int | None = None,
    status: str | None = None,
    concept: str | None = None,
    topic: str | None = None,
    question_type: str | None = None,
) -> list[MistakeData]:
    return await repository.list_for_user(
        user_id,
        course_id=course_id,
        status=status,
        concept=concept,
        topic=topic,
        question_type=question_type,
    )


async def _find_mistake_record(
    repository: MistakeRepository,
    user_id: str,
    mistake_id: str,
) -> MistakeData | None:
    return await repository.get(user_id, mistake_id)


def _summary(mistakes: list[MistakeRecord]) -> ReviewSummary:
    return ReviewSummary(
        total_count=len(mistakes),
        pending_count=len(
            [
                m
                for m in mistakes
                if m.status in {"unreviewed", "needs_requiz", "corrected"}
            ]
        ),
        mastered_count=len([m for m in mistakes if m.status == "mastered"]),
        corrected_count=len([m for m in mistakes if m.status == "corrected"]),
        needs_requiz_count=len([m for m in mistakes if m.status == "needs_requiz"]),
    )


def _sort_mistakes(mistakes: list[MistakeRecord], sort: str) -> list[MistakeRecord]:
    if sort == "latest":
        return sorted(mistakes, key=lambda m: m.last_wrong_at, reverse=True)
    if sort == "mistake_count":
        return sorted(mistakes, key=lambda m: m.attempt_count, reverse=True)

    rank = {"unreviewed": 0, "needs_requiz": 1, "corrected": 2, "mastered": 3}
    return sorted(
        mistakes,
        key=lambda m: (
            rank.get(m.status, 4),
            -m.attempt_count,
            m.last_wrong_at,
        ),
    )


def _matches_search(mistake: MistakeRecord, search: str) -> bool:
    text = search.lower().strip()
    if not text:
        return True
    haystack = " ".join(
        [
            mistake.question_text,
            mistake.concept,
            mistake.topic,
            mistake.wrong_answer,
            mistake.correct_answer,
        ]
    ).lower()
    return text in haystack


def _next_review_at(status: str, now: datetime) -> str | None:
    if status == "needs_requiz":
        return (now + timedelta(days=1)).isoformat()
    if status == "corrected":
        return (now + timedelta(days=3)).isoformat()
    return None


def _markdown_export(mistakes: list[MistakeRecord]) -> str:
    lines = ["# 错题导出", ""]
    for mistake in mistakes:
        lines.extend(
            [
                f"## {mistake.question_text}",
                "",
                f"- 知识点: {mistake.concept}",
                f"- 主题: {mistake.topic}",
                f"- 错误答案: {mistake.wrong_answer}",
                f"- 正确答案: {mistake.correct_answer}",
                f"- 状态: {mistake.status}",
                f"- 订正: {mistake.correction_note or '未填写'}",
                "",
            ]
        )
    return "\n".join(lines)


def _csv_export(mistakes: list[MistakeRecord]) -> str:
    output = StringIO()
    writer = csv.writer(output)
    writer.writerow(
        [
            "question",
            "concept",
            "topic",
            "wrong_answer",
            "correct_answer",
            "status",
            "correction_note",
        ]
    )
    for mistake in mistakes:
        writer.writerow(
            [
                mistake.question_text,
                mistake.concept,
                mistake.topic,
                mistake.wrong_answer,
                mistake.correct_answer,
                mistake.status,
                mistake.correction_note,
            ]
        )
    return output.getvalue()


@router.get("/weak-points")
async def get_weak_points(
    course_id: int | None = None,
    current_user: AuthenticatedUser = Depends(get_current_user),
    repository: MistakeRepository = Depends(get_mistake_repository),
    db: AsyncSession = Depends(get_db),
):
    course = await CourseService(db).resolve_course(current_user.id, course_id)
    tracker = _build_tracker(repository)
    concepts = await tracker.get_weak_concepts(current_user.subject, course.id)
    return ApiResponse.ok(
        data=WeakPointsResponse(
            weak_concepts=[
                WeakConcept(
                    concept=c["concept"],
                    topic=c.get("topic", ""),
                    accuracy=c["accuracy"],
                    attempt_count=c["attempt_count"],
                )
                for c in concepts
            ]
        )
    )


@router.get("/mistakes")
async def list_mistakes(
    status: str | None = None,
    concept: str | None = None,
    topic: str | None = None,
    question_type: str | None = None,
    course_id: int | None = None,
    search: str = "",
    sort: str = "priority",
    limit: int = 50,
    offset: int = 0,
    current_user: AuthenticatedUser = Depends(get_current_user),
    repository: MistakeRepository = Depends(get_mistake_repository),
    db: AsyncSession = Depends(get_db),
):
    course = await CourseService(db).resolve_course(current_user.id, course_id)
    records = await _mistake_records(
        repository,
        current_user.subject,
        course_id=course.id,
        status=status,
        concept=concept,
        topic=topic,
        question_type=question_type,
    )
    mistakes = [_normalize_mistake(record) for record in records]

    if search:
        mistakes = [m for m in mistakes if _matches_search(m, search)]

    mistakes = _sort_mistakes(mistakes, sort)
    paged = mistakes[offset : offset + limit]
    return ApiResponse.ok(
        data=MistakeListResponse(
            mistakes=paged,
            summary=_summary(mistakes),
        )
    )


@router.get("/mistakes/{mistake_id}")
async def get_mistake(
    mistake_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    repository: MistakeRepository = Depends(get_mistake_repository),
):
    record = await _find_mistake_record(repository, current_user.subject, mistake_id)
    if record is not None:
        return ApiResponse.ok(data=_normalize_mistake(record))
    raise HTTPException(status_code=404, detail="Mistake not found")


@router.delete("/mistakes/{mistake_id}")
async def delete_mistake(
    mistake_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    repository: MistakeRepository = Depends(get_mistake_repository),
):
    deleted = await repository.delete(current_user.subject, mistake_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Mistake not found")
    return ApiResponse.ok(data={"detail": "已删除"})


@router.patch("/mistakes/{mistake_id}")
async def update_mistake(
    mistake_id: str,
    request: MistakeUpdateRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    repository: MistakeRepository = Depends(get_mistake_repository),
):
    existing = await _find_mistake_record(repository, current_user.subject, mistake_id)
    if existing is None:
        raise HTTPException(status_code=404, detail="Mistake not found")

    if request.mastered is True or request.status == "mastered":
        if existing.get("status") == "mastered" and existing.get("mastered_at"):
            return ApiResponse.ok(data=_normalize_mistake(existing))
        raise HTTPException(
            status_code=409,
            detail="只有完成一题不同的新题复测后才能标记为已掌握",
        )

    updates: dict = {}
    now = datetime.now(timezone.utc).isoformat()

    if request.correction_note is not None:
        updates["correction_note"] = request.correction_note
    if request.status is not None and request.status != "mastered":
        updates["status"] = request.status
    if request.mastered is False:
        updates["status"] = request.status or "corrected"
        updates["mastered_at"] = None

    if request.error_cause_category is not None:
        category = normalize_error_cause(request.error_cause_category)
        if category is None:
            raise HTTPException(
                status_code=422,
                detail={
                    "message": "错因类别无效",
                    "allowed": list(ERROR_CAUSE_CATEGORIES),
                },
            )
        history = list(existing.get("review_history") or [])
        history.append(
            {
                "event": "error_cause_corrected",
                "at": now,
                "error_cause_category": category,
                "error_cause_label": "学生已修正",
            }
        )
        updates["review_history"] = history

    target_status = updates.get("status")
    if target_status in {"corrected", "needs_requiz"}:
        updates["next_review_at"] = _next_review_at(
            target_status, datetime.fromisoformat(now)
        )

    history = list(existing.get("review_history") or [])
    if updates and "review_history" not in updates:
        history.append(
            {
                "event": updates.get("status", existing.get("status", "updated")),
                "at": now,
            }
        )
        updates["review_history"] = history

    updated = await repository.update(current_user.subject, mistake_id, updates)
    return ApiResponse.ok(data=_normalize_mistake(updated or existing))


@router.post("/mistakes/{mistake_id}/adaptive-task")
async def create_adaptive_review_task(
    mistake_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    repository: MistakeRepository = Depends(get_mistake_repository),
    db: AsyncSession = Depends(get_db),
):
    """Build a cited review action and a different, persisted retest question."""
    record = await _find_mistake_record(repository, current_user.subject, mistake_id)
    if record is None:
        raise HTTPException(status_code=404, detail="Mistake not found")
    if record.get("status") == "mastered":
        raise HTTPException(status_code=409, detail="该错题已通过复测标记为掌握")
    if current_state(list(record.get("review_history") or [])) == "retest_ready":
        raise HTTPException(status_code=409, detail="请先完成当前待复测新题")

    course = await CourseService(db).resolve_course(current_user.id, record["course_id"])
    concept = str(record.get("concept") or "").strip()
    if not concept:
        raise HTTPException(status_code=422, detail="错题没有可定向复习的知识点")

    retrieval = RetrievalService(db_session=db)
    evidence = await retrieval.search(
        user_id=current_user.id,
        course_id=course.id,
        query=concept,
        top_k=4,
    )
    refs = await _source_refs(
        db,
        user_id=current_user.id,
        course_id=course.id,
        chunk_ids=[str(item.chunk_id) for item in evidence if item.chunk_id],
    )
    supported = [item for item in evidence if str(item.chunk_id) in refs]
    if not supported:
        history = list(record.get("review_history") or [])
        history.append(
            {
                "event": "task_refused",
                "at": datetime.now(timezone.utc).isoformat(),
                "reason": "retrieval_low_confidence_or_missing_page",
                "knowledge_point": concept,
            }
        )
        await repository.update(
            current_user.subject, mistake_id, {"review_history": history}
        )
        raise HTTPException(
            status_code=424,
            detail="课件检索没有返回可核验页码，暂不生成复习任务或复测题。",
        )

    first_evidence = supported[0]
    first_ref = refs[str(first_evidence.chunk_id)]
    history = list(record.get("review_history") or [])
    if current_state(history) is None:
        history = append_transition(
            history,
            "diagnosed_wrong",
            details={
                "question_id": str(record.get("question_id") or ""),
                "legacy_mistake": True,
                "error_cause_category": "记忆遗漏",
                "error_cause_label": POSSIBLE_CAUSE_LABEL,
            },
        )
    cause = _latest_error_cause(history)
    action = _task_action(cause, concept, first_ref)
    task = {
        "knowledge_point": concept,
        "error_cause_category": cause,
        "action": action,
        "evidence": [
            {
                "chunk_id": str(item.chunk_id),
                "source": refs[str(item.chunk_id)]["source"],
                "location": refs[str(item.chunk_id)]["location"],
            }
            for item in supported
        ],
    }

    builder_params = inspect.signature(_build_quiz_agent).parameters
    agent = (
        _build_quiz_agent(db_session=db)
        if "db_session" in builder_params
        else _build_quiz_agent()
    )
    retest_data = None
    retest_refs: dict[str, dict] = {}
    for _attempt in range(3):
        generated = await agent.generate_quiz(
            user_id=current_user.id,
            topic=concept,
            course_id=course.id,
            difficulty=0.5,
            count=2,
            require_confident_evidence=True,
            db_session=db,
        )
        for candidate in generated.questions:
            if not candidate.source_chunk_ids:
                continue
            candidate_refs = await _source_refs(
                db,
                user_id=current_user.id,
                course_id=course.id,
                chunk_ids=list(candidate.source_chunk_ids),
            )
            if not (set(candidate.source_chunk_ids) & set(candidate_refs)):
                continue
            if _normalize_question_text(candidate.question) == _normalize_question_text(
                str(record.get("question_text") or "")
            ):
                continue
            candidate.source_chunk_ids = [
                chunk_id for chunk_id in candidate.source_chunk_ids if chunk_id in candidate_refs
            ]
            retest_data = candidate
            retest_refs = candidate_refs
            break
        if retest_data is not None:
            break

    if retest_data is None:
        history.append(
            {
                "event": "retest_refused",
                "at": datetime.now(timezone.utc).isoformat(),
                "reason": "no_distinct_grounded_question",
            }
        )
        await repository.update(
            current_user.subject, mistake_id, {"review_history": history}
        )
        raise HTTPException(
            status_code=424,
            detail="当前未能生成有课件依据且不同于原题的新题，掌握状态保持不变。",
        )

    history = append_transition(history, "task_ready", details={"task": task})
    _session, persisted_question, citations = await _persist_retest_question(
        db,
        user_id=current_user.id,
        course_id=course.id,
        concept=concept,
        question_data=retest_data,
        source_refs=retest_refs,
    )
    history = append_transition(
        history,
        "retest_ready",
        details={
            "task": task,
            "retest_question_id": persisted_question.id,
            "retest_question_text": persisted_question.question_text,
            "retest_source_chunk_ids": persisted_question.source_chunk_ids,
        },
    )
    await repository.update(
        current_user.subject,
        mistake_id,
        {
            "status": "needs_requiz",
            "mastered_at": None,
            "review_history": history,
        },
    )
    await db.commit()
    return ApiResponse.ok(
        data={
            "mistake_id": mistake_id,
            "state": "retest_ready",
            "task": task,
            "retest_question": {
                "id": persisted_question.id,
                "question": persisted_question.question_text,
                "question_type": persisted_question.question_type,
                "options": persisted_question.options or [],
                "correct": persisted_question.correct_answer,
                "explanation": persisted_question.explanation or "",
                "knowledge_point": concept,
                "source_chunk_ids": persisted_question.source_chunk_ids,
                "citations": citations,
            },
        }
    )


@router.post("/mistakes/{mistake_id}/retest")
async def submit_adaptive_retest(
    mistake_id: str,
    request: AdaptiveRetestRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    repository: MistakeRepository = Depends(get_mistake_repository),
    db: AsyncSession = Depends(get_db),
):
    record = await _find_mistake_record(repository, current_user.subject, mistake_id)
    if record is None:
        raise HTTPException(status_code=404, detail="Mistake not found")
    history = list(record.get("review_history") or [])
    ready_event = next(
        (
            event
            for event in reversed(history)
            if event.get("state") == "retest_ready"
        ),
        None,
    )
    if (
        current_state(history) != "retest_ready"
        or ready_event is None
        or int(ready_event.get("retest_question_id", -1)) != request.question_id
    ):
        raise HTTPException(status_code=409, detail="该题不是当前待完成的复测题")

    question = await db.scalar(
        select(Question).where(
            Question.id == request.question_id,
            Question.user_id == current_user.id,
            Question.course_id == record["course_id"],
        )
    )
    if question is None:
        raise HTTPException(status_code=404, detail="复测题不存在")
    if question.question_type == "multiple_choice":
        passed = (
            request.student_answer.strip().upper()
            == question.correct_answer.strip().upper()
        )
    else:
        passed = (
            request.student_answer.strip().casefold()
            == question.correct_answer.strip().casefold()
        )

    db.add(
        AnswerRecord(
            question_id=question.id,
            quiz_session_id=question.quiz_session_id,
            user_id=current_user.id,
            course_id=question.course_id,
            student_answer=request.student_answer,
            is_correct=passed,
            score=1.0 if passed else 0.0,
            feedback="复测通过" if passed else "复测未通过",
        )
    )
    quiz_session = await db.get(QuizSession, question.quiz_session_id)
    if quiz_session is not None and passed:
        quiz_session.correct_count += 1

    state = "mastered" if passed else "needs_review"
    history = append_transition(
        history,
        state,
        details={
            "question_id": question.id,
            "is_correct": passed,
            "student_answer": request.student_answer,
            "new_question": True,
        },
    )
    updates: dict[str, Any] = {
        "status": "mastered" if passed else "needs_requiz",
        "mastered_at": datetime.now(timezone.utc).isoformat() if passed else None,
        "review_history": history,
    }
    concept_mastery = (
        await _record_concept_mastery(
            db,
            user_id=current_user.id,
            course_id=question.course_id,
            concept_name=str(record.get("concept") or ""),
            topic=str(record.get("topic") or "综合"),
        )
        if passed
        else None
    )
    if passed:
        updates["next_review_at"] = None
    else:
        updates["next_review_at"] = _next_review_at(
            "needs_requiz", datetime.now(timezone.utc)
        )
    updated = await repository.update(current_user.subject, mistake_id, updates)
    await db.commit()
    return ApiResponse.ok(
        data={
            "mistake_id": mistake_id,
            "question_id": question.id,
            "is_correct": passed,
            "state": state,
            "mastery_updated": passed,
            "concept_mastery": concept_mastery,
            "mistake": _normalize_mistake(updated or record),
        }
    )


@router.get("/export")
async def export_mistakes(
    format: str = "markdown",
    course_id: int | None = None,
    current_user: AuthenticatedUser = Depends(get_current_user),
    repository: MistakeRepository = Depends(get_mistake_repository),
    db: AsyncSession = Depends(get_db),
):
    course = await CourseService(db).resolve_course(current_user.id, course_id)
    mistakes = [
        _normalize_mistake(record)
        for record in await _mistake_records(
            repository, current_user.subject, course_id=course.id
        )
    ]
    if format == "csv":
        content = _csv_export(mistakes)
        filename = "mistakes.csv"
    else:
        format = "markdown"
        content = _markdown_export(mistakes)
        filename = "mistakes.md"
    return ApiResponse.ok(
        data=MistakeExportResponse(
            format=format,
            filename=filename,
            content=content,
        )
    )


@router.post("/daily-session")
async def create_daily_session(
    request: DailySessionRequest,
    course_id: int | None = None,
    current_user: AuthenticatedUser = Depends(get_current_user),
    repository: MistakeRepository = Depends(get_mistake_repository),
    db: AsyncSession = Depends(get_db),
):
    course = await CourseService(db).resolve_course(current_user.id, course_id)
    records = await _mistake_records(
        repository, current_user.subject, course_id=course.id
    )
    mistakes = [_normalize_mistake(record) for record in records]
    reviewable = [mistake for mistake in mistakes if mistake.status != "mastered"]
    selected = _sort_mistakes(reviewable, "priority")[: max(request.limit, 1)]
    return ApiResponse.ok(
        data=DailySessionResponse(
            mistakes=selected,
            message="今日复习已准备好" if selected else "暂无需要复习的错题",
        )
    )


@router.post("/mistakes/{mistake_id}/similar-quiz")
async def create_similar_quiz(
    mistake_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    repository: MistakeRepository = Depends(get_mistake_repository),
):
    record = await _find_mistake_record(repository, current_user.subject, mistake_id)
    if record is None:
        raise HTTPException(status_code=404, detail="Mistake not found")

    mistake = _normalize_mistake(record)
    question = {
        "id": f"similar-{mistake.id}-1",
        "question": f"围绕“{mistake.concept}”的相似练习：{mistake.question_text}",
        "question_type": "multiple_choice",
        "options": [
            f"A. {mistake.wrong_answer or '容易混淆的说法'}",
            f"B. {mistake.correct_answer or '正确说法'}",
            "C. 与题干无关的干扰项",
            "D. 只适用于特殊情况的说法",
        ],
        "correct": "B",
        "explanation": mistake.explanation
        or f"复习“{mistake.concept}”时，先回到定义再判断选项。",
        "difficulty": 0.4,
        "topic": mistake.concept,
        "source_chunk_ids": mistake.source_chunk_ids,
    }
    return ApiResponse.ok(
        data={
            "questions": [question],
            "topic": mistake.concept,
            "total": 1,
        }
    )


@router.post("/mistakes/{mistake_id}/explanation")
async def explain_mistake(
    mistake_id: str,
    current_user: AuthenticatedUser = Depends(get_current_user),
    repository: MistakeRepository = Depends(get_mistake_repository),
):
    record = await _find_mistake_record(repository, current_user.subject, mistake_id)
    if record is None:
        raise HTTPException(status_code=404, detail="Mistake not found")

    mistake = _normalize_mistake(record)
    explanation = mistake.explanation or (
        f"正确答案是“{mistake.correct_answer}”。"
        f"你的答案是“{mistake.wrong_answer}”，说明“{mistake.concept}”这个知识点还需要回到定义和适用条件重新确认。"
        "下次先判断题目考查的概念，再排除与定义不一致的选项。"
    )

    await repository.update(
        current_user.subject, mistake_id, {"explanation": explanation}
    )
    return ApiResponse.ok(data=MistakeExplanationResponse(explanation=explanation))


@router.post("/study-plan")
async def generate_study_plan(
    request: StudyPlanRequest,
    course_id: int | None = None,
    current_user: AuthenticatedUser = Depends(get_current_user),
    repository: MistakeRepository = Depends(get_mistake_repository),
    db: AsyncSession = Depends(get_db),
):
    course = await CourseService(db).resolve_course(current_user.id, course_id)
    tracker = _build_tracker(repository)
    result = await tracker.generate_study_plan(
        user_id=current_user.subject,
        exam_date=request.exam_date,
        days_before_exam=request.days_before_exam,
        course_id=course.id,
    )
    return ApiResponse.ok(
        data=StudyPlanResponse(
            plan=[
                StudyDay(
                    day=item["day"],
                    topics=item.get("topics", []),
                    tasks=item.get("tasks", []),
                )
                for item in result.get("plan", [])
            ],
            message=result.get("message", ""),
        )
    )
