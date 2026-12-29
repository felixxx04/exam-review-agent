from __future__ import annotations

import inspect
import json
import logging

from fastapi import APIRouter, Body, Depends, HTTPException
from sqlalchemy import and_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.agents.quiz_agent import QuizAgent
from app.agents.tracker_agent import TrackerAgent
from app.api.dependencies import get_mistake_repository
from app.core.auth import AuthenticatedUser, get_current_user
from app.core.exceptions import LLMProviderError
from app.db.database import get_db
from app.db.models import (
    AnswerRecord,
    Material,
    MaterialChunk,
    Question as PersistedQuestion,
    QuizSession,
)
from app.repositories.mistakes import MistakeRepository
from app.schemas.common import ApiResponse
from app.schemas.quiz import (
    DiagnosticQuizRequest,
    QuizRequest,
    QuizSubmitRequest,
    to_quiz_payload,
)
from app.services.adaptive_state import (
    ERROR_CAUSE_CATEGORIES,
    POSSIBLE_CAUSE_LABEL,
    append_transition,
)
from app.services.llm_service import get_default_llm_service
from app.services.retrieval_service import RetrievalService
from app.services.course_service import CourseService
from app.specialists.quiz_generator import QuizGenerator

router = APIRouter(prefix="/api/quiz", tags=["quiz"])
logger = logging.getLogger(__name__)


def _build_quiz_agent(db_session: AsyncSession | None = None) -> QuizAgent:
    llm = get_default_llm_service()
    retrieval = RetrievalService(db_session=db_session)
    generator = QuizGenerator(llm)
    return QuizAgent(retrieval, generator)


async def _source_refs(
    db: AsyncSession,
    *,
    user_id: int,
    course_id: int,
    chunk_ids: list[str],
) -> dict[str, dict]:
    if not chunk_ids:
        return {}
    result = await db.execute(
        select(MaterialChunk, Material.original_filename)
        .join(
            Material,
            and_(
                Material.id == MaterialChunk.material_id,
                Material.user_id == MaterialChunk.user_id,
                Material.course_id == MaterialChunk.course_id,
            ),
        )
        .where(
            MaterialChunk.chunk_id.in_(chunk_ids),
            MaterialChunk.user_id == user_id,
            MaterialChunk.course_id == course_id,
        )
    )
    refs: dict[str, dict] = {}
    for chunk, filename in result.all():
        page = chunk.page_number or (chunk.chunk_metadata or {}).get("page_number")
        slide = chunk.slide_number or (chunk.chunk_metadata or {}).get("slide_number")
        location = slide if slide is not None else page
        if location is None:
            continue
        refs[str(chunk.chunk_id)] = {
            "chunk_id": str(chunk.chunk_id),
            "source": filename,
            "page_number": page,
            "slide_number": slide,
            "location": f"第{location}{'张' if slide is not None else '页'}",
            "excerpt": str(chunk.content or "")[:1200],
        }
    return refs


async def _attribute_error_cause(
    *,
    question_text: str,
    correct_answer: str,
    student_answer: str,
    explanation: str,
    source_material: str | None,
    source_context: str,
) -> tuple[str, str]:
    """Return one constrained possible cause and its attribution method."""
    prompt = (
        "只根据题目、作答和课件依据，判断学生这次错误最可能属于哪类。"
        "只能返回JSON，格式为{\"category\":\"类别\"}。"
        "类别只能是：概念混淆、步骤错误、记忆遗漏、题意误读。"
        "这只是可能原因，不能断言学生稳定地存在该问题。\n"
        f"题目：{question_text}\n学生答案：{student_answer}\n"
        f"正确答案：{correct_answer}\n说明：{explanation}\n"
        f"课件来源：{source_material or '未命名资料'}\n"
        f"课件片段：{source_context[:3000]}"
    )
    try:
        response = await get_default_llm_service().invoke(
            [{"role": "user", "content": prompt}]
        )
        text = response.strip()
        if text.startswith("```"):
            text = text.split("\n", 1)[1].removesuffix("```").strip()
        category = json.loads(text).get("category")
        if category in ERROR_CAUSE_CATEGORIES:
            return category, "configured_llm"
    except (LLMProviderError, ValueError, TypeError, AttributeError):
        logger.info("Adaptive error-cause attribution unavailable, using fallback")
    # Keep the fallback explicitly tentative. Students can correct it in Review.
    return ("记忆遗漏" if not student_answer.strip() else "概念混淆"), "fallback"


def _persisted_question_type(question) -> str:
    return "multiple_choice" if question.options else "fill_blank"


@router.delete("/{quiz_session_id}")
async def delete_quiz_session(
    quiz_session_id: int,
    current_user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(
        select(QuizSession).where(
            QuizSession.id == quiz_session_id,
            QuizSession.user_id == current_user.id,
        )
    )
    quiz_session = result.scalar_one_or_none()
    if quiz_session is None:
        raise HTTPException(status_code=404, detail="Quiz session not found")
    await db.delete(quiz_session)
    await db.commit()
    return ApiResponse.ok(data={"detail": "已删除"})


@router.post("/generate")
async def generate_quiz(
    request: QuizRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    course = await CourseService(db).resolve_course(current_user.id, request.course_id)
    # Keep dependency-injected production construction while allowing older
    # test/application overrides that expose the original no-argument builder.
    builder_params = inspect.signature(_build_quiz_agent).parameters
    if "db_session" in builder_params:
        agent = _build_quiz_agent(db_session=db)
    else:
        agent = _build_quiz_agent()
    response = await agent.generate_quiz(
        user_id=current_user.id,
        topic=request.topic,
        course_id=course.id,
        difficulty=request.difficulty,
        count=request.count,
        material_scope=request.material_scope,
        db_session=db,
    )
    return ApiResponse.ok(data=to_quiz_payload(response, difficulty=request.difficulty))


@router.post("/diagnostic/generate")
async def generate_diagnostic_quiz(
    request: DiagnosticQuizRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Generate a courseware-grounded diagnostic item per requested point."""
    course = await CourseService(db).resolve_course(current_user.id, request.course_id)
    builder_params = inspect.signature(_build_quiz_agent).parameters
    agent = (
        _build_quiz_agent(db_session=db)
        if "db_session" in builder_params
        else _build_quiz_agent()
    )
    requested_points = list(dict.fromkeys(request.knowledge_points))

    generated: list[tuple[str, object, dict[str, dict]]] = []
    uncovered: list[str] = []
    uncovered_reasons: dict[str, str] = {}
    for knowledge_point in requested_points:
        quiz = await agent.generate_quiz(
            user_id=current_user.id,
            topic=knowledge_point,
            course_id=course.id,
            difficulty=0.5,
            count=1,
            material_scope=request.material_scope,
            require_confident_evidence=True,
            db_session=db,
        )
        candidate = next(
            (
                item
                for item in quiz.questions
                if item.source_chunk_ids
            ),
            None,
        )
        refs = (
            await _source_refs(
                db,
                user_id=current_user.id,
                course_id=course.id,
                chunk_ids=list(candidate.source_chunk_ids),
            )
            if candidate is not None
            else {}
        )
        if candidate is None or not (set(candidate.source_chunk_ids) & set(refs)):
            uncovered.append(knowledge_point)
            reason = (
                "question_missing_citation"
                if quiz.questions
                else "no_supported_question_generated"
            )
            uncovered_reasons[knowledge_point] = reason
            logger.info(
                "Adaptive diagnostic point uncovered",
                extra={
                    "user_id": current_user.id,
                    "course_id": course.id,
                    "knowledge_point": knowledge_point,
                    "reason": reason,
                },
            )
            continue
        candidate.source_chunk_ids = [
            chunk_id for chunk_id in candidate.source_chunk_ids if chunk_id in refs
        ]
        generated.append((knowledge_point, candidate, refs))

    if not generated:
        return ApiResponse.ok(
            data={
                "session_id": None,
                "state": "insufficient_evidence",
                "questions": [],
                "covered_knowledge_points": [],
                "uncovered_knowledge_points": uncovered,
                "uncovered_reasons": uncovered_reasons,
                "refusal": "当前未能检索并生成带可核验课件页码的诊断题，暂不出题。",
            }
        )

    quiz_session = QuizSession(
        user_id=current_user.id,
        course_id=course.id,
        material_scope=request.material_scope,
        question_count=len(generated),
        correct_count=0,
        difficulty="medium",
    )
    db.add(quiz_session)
    await db.flush()

    questions = []
    covered = []
    for knowledge_point, item, refs in generated:
        question = PersistedQuestion(
            quiz_session_id=quiz_session.id,
            user_id=current_user.id,
            course_id=course.id,
            question_text=item.question,
            question_type=_persisted_question_type(item),
            options=item.options or None,
            correct_answer=item.correct,
            explanation=item.explanation,
            difficulty="medium",
            topic=knowledge_point,
            concept=knowledge_point,
            source_chunk_ids=item.source_chunk_ids,
        )
        db.add(question)
        await db.flush()
        citations = [refs[chunk_id] for chunk_id in item.source_chunk_ids]
        questions.append(
            {
                "id": str(question.id),
                "question": question.question_text,
                "question_type": question.question_type,
                "options": question.options or [],
                "correct": question.correct_answer,
                "explanation": question.explanation or "",
                "difficulty": 0.5,
                "topic": knowledge_point,
                "knowledge_point": knowledge_point,
                "source_chunk_ids": question.source_chunk_ids,
                "citations": citations,
            }
        )
        covered.append(
            {
                "knowledge_point": knowledge_point,
                "question_id": str(question.id),
                "citations": citations,
            }
        )
    await db.commit()
    logger.info(
        "Adaptive diagnostic generated",
        extra={
            "user_id": current_user.id,
            "course_id": course.id,
            "quiz_session_id": quiz_session.id,
            "covered_count": len(covered),
            "uncovered_count": len(uncovered),
        },
    )
    return ApiResponse.ok(
        data={
            "session_id": quiz_session.id,
            "course_id": course.id,
            "state": "diagnostic_ready",
            "questions": questions,
            "covered_knowledge_points": covered,
            "uncovered_knowledge_points": uncovered,
            "uncovered_reasons": uncovered_reasons,
            "coverage": f"{len(covered)}/{len(requested_points)}",
        }
    )


@router.post("/submit")
async def submit_answer(
    payload: QuizSubmitRequest | None = Body(default=None),
    question_id: str | None = None,
    correct_answer: str | None = None,
    student_answer: str | None = None,
    question_type: str = "multiple_choice",
    concept: str = "",
    topic: str = "",
    course_id: int | None = None,
    current_user: AuthenticatedUser = Depends(get_current_user),
    mistake_repository: MistakeRepository = Depends(get_mistake_repository),
    db: AsyncSession = Depends(get_db),
):
    if payload is None:
        if question_id is None or correct_answer is None or student_answer is None:
            raise HTTPException(
                status_code=422, detail="Missing quiz submission fields"
            )
        payload = QuizSubmitRequest(
            question_id=question_id,
            correct_answer=correct_answer,
            student_answer=student_answer,
            question_type=question_type,
            concept=concept,
            topic=topic,
            course_id=course_id,
        )

    persisted_question = None
    if payload.question_id.isdecimal():
        persisted_question = await db.scalar(
            select(PersistedQuestion).where(
                PersistedQuestion.id == int(payload.question_id),
                PersistedQuestion.user_id == current_user.id,
            )
        )
    if (
        persisted_question is not None
        and payload.course_id is not None
        and persisted_question.course_id != payload.course_id
    ):
        raise HTTPException(status_code=404, detail="Quiz question not found")
    resolved_course_id = payload.course_id
    if resolved_course_id is None and persisted_question is not None:
        resolved_course_id = persisted_question.course_id
    course = await CourseService(db).resolve_course(current_user.id, resolved_course_id)

    tracker = TrackerAgent(
        mistake_repository=mistake_repository,
        llm_service=None,
    )
    correct_answer_value = (
        persisted_question.correct_answer
        if persisted_question is not None
        else payload.correct_answer
    )
    question_type_value = (
        persisted_question.question_type
        if persisted_question is not None
        else payload.question_type
    )
    question_text_value = (
        persisted_question.question_text
        if persisted_question is not None
        else payload.question_text
    )
    concept_value = (
        persisted_question.concept
        if persisted_question is not None
        else payload.concept
    )
    topic_value = (
        persisted_question.topic
        if persisted_question is not None
        else payload.topic
    )
    explanation_value = (
        persisted_question.explanation
        if persisted_question is not None
        else payload.explanation
    )
    source_chunk_ids_value = (
        list(persisted_question.source_chunk_ids or [])
        if persisted_question is not None
        else payload.source_chunk_ids
    )
    refs = await _source_refs(
        db,
        user_id=current_user.id,
        course_id=course.id,
        chunk_ids=source_chunk_ids_value,
    )
    source_material_value = (
        ", ".join(dict.fromkeys(ref["source"] for ref in refs.values()))[:500]
        if persisted_question is not None
        else payload.source_material
    )
    if persisted_question is not None:
        db.add(
            AnswerRecord(
                question_id=persisted_question.id,
                quiz_session_id=persisted_question.quiz_session_id,
                user_id=current_user.id,
                course_id=course.id,
                student_answer=payload.student_answer,
                is_correct=(
                    payload.student_answer.strip().upper()
                    == persisted_question.correct_answer.strip().upper()
                    if question_type_value == "multiple_choice"
                    else payload.student_answer.strip().lower()
                    == persisted_question.correct_answer.strip().lower()
                ),
                score=1.0
                if payload.student_answer.strip().lower()
                == persisted_question.correct_answer.strip().lower()
                else 0.0,
            )
        )
        quiz_session = await db.get(QuizSession, persisted_question.quiz_session_id)
        if quiz_session is not None and (
            payload.student_answer.strip().upper()
            == persisted_question.correct_answer.strip().upper()
        ):
            quiz_session.correct_count += 1

    result = await tracker.score_answer(
        user_id=current_user.subject,
        question_id=payload.question_id,
        correct_answer=correct_answer_value,
        student_answer=payload.student_answer,
        question_type=question_type_value,
        course_id=course.id,
        concept=concept_value or "",
        topic=topic_value or "",
        question_text=question_text_value,
        explanation=explanation_value or "",
        source_chunk_ids=source_chunk_ids_value,
        source_material=source_material_value,
        persisted_question_id=(
            persisted_question.id if persisted_question is not None else None
        ),
    )
    possible_cause = None
    attribution_method = None
    if not result.is_correct and persisted_question is not None and result.mistake_id:
        category, attribution_method = await _attribute_error_cause(
            question_text=question_text_value,
            correct_answer=correct_answer_value,
            student_answer=payload.student_answer,
            explanation=explanation_value or "",
            source_material=source_material_value,
            source_context="\n".join(
                ref["excerpt"] for ref in refs.values()
            ),
        )
        mistake = await mistake_repository.get(current_user.subject, result.mistake_id)
        if mistake is not None:
            history = append_transition(
                list(mistake.get("review_history") or []),
                "diagnosed_wrong",
                details={
                    "question_id": payload.question_id,
                    "error_cause_category": category,
                    "error_cause_label": POSSIBLE_CAUSE_LABEL,
                    "attribution_method": attribution_method,
                },
            )
            await mistake_repository.update(
                current_user.subject, result.mistake_id, {"review_history": history}
            )
        possible_cause = {
            "label": POSSIBLE_CAUSE_LABEL,
            "category": category,
            "attribution_method": attribution_method,
            "editable": True,
        }
    await db.commit()
    return ApiResponse.ok(
        data={
            "is_correct": result.is_correct,
            "mistake_recorded": result.mistake_recorded,
            "score": result.score,
            "feedback": result.feedback,
            "possible_error_cause": possible_cause,
            "mistake_id": result.mistake_id,
        }
    )
