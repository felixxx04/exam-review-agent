from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from sqlalchemy import select

from app.db.models import ConceptMastery
from app.schemas.quiz import Question as GeneratedQuestion, QuizResponse
from app.services.retrieval_service import Evidence


def _question(text: str = "新题：哪个接口执行 PV 操作？") -> GeneratedQuestion:
    return GeneratedQuestion(
        question=text,
        options=["A. semget", "B. semop", "C. shmctl", "D. pthread_join"],
        correct="B",
        explanation="课件列出 semop 执行 PV 操作。",
        source_chunk_ids=["chunk-1"],
    )


def _refs(_db, *, user_id: int, course_id: int, chunk_ids: list[str]) -> dict:
    del user_id, course_id
    return {
        chunk_id: {
            "chunk_id": chunk_id,
            "source": "os-course.pptx",
            "page_number": None,
            "slide_number": 17,
            "location": "第17张",
            "excerpt": "semget 获取信号量，semctl 初始化，semop 执行 PV 操作。",
        }
        for chunk_id in chunk_ids
        if chunk_id == "chunk-1"
    }


@pytest.mark.asyncio
async def test_diagnostic_marks_unsupported_points_as_uncovered(
    client_with_db, monkeypatch
):
    agent = SimpleNamespace(
        generate_quiz=AsyncMock(return_value=QuizResponse(questions=[], topic="未覆盖"))
    )
    monkeypatch.setattr("app.api.quiz._build_quiz_agent", lambda db_session=None: agent)

    response = await client_with_db.post(
        "/api/quiz/diagnostic/generate",
        json={"knowledge_points": ["未覆盖知识点"]},
    )

    assert response.status_code == 200
    data = response.json()["data"]
    assert data["state"] == "insufficient_evidence"
    assert data["uncovered_knowledge_points"] == ["未覆盖知识点"]
    assert data["uncovered_reasons"]["未覆盖知识点"] == "no_supported_question_generated"
    assert "暂不出题" in data["refusal"]
    agent.generate_quiz.assert_awaited_once()
    assert agent.generate_quiz.await_args.kwargs["require_confident_evidence"] is True


@pytest.mark.asyncio
async def test_diagnostic_generation_persists_grounded_questions_and_wrong_answer_cause(
    client_with_db, db_session, mistake_repository, monkeypatch
):
    generated = _question("信号量初始化后，执行 PV 操作的接口是什么？")
    agent = SimpleNamespace(
        generate_quiz=AsyncMock(
            return_value=QuizResponse(questions=[generated], topic="System V 信号量操作流程")
        )
    )
    monkeypatch.setattr("app.api.quiz._build_quiz_agent", lambda db_session=None: agent)
    monkeypatch.setattr("app.api.quiz._source_refs", _refs)
    monkeypatch.setattr(
        "app.api.quiz._attribute_error_cause",
        AsyncMock(return_value=("步骤错误", "mock")),
    )

    response = await client_with_db.post(
        "/api/quiz/diagnostic/generate",
        json={"knowledge_points": ["System V 信号量操作流程"]},
    )
    assert response.status_code == 200
    data = response.json()["data"]
    assert data["state"] == "diagnostic_ready"
    assert data["coverage"] == "1/1"
    assert data["course_id"] > 0
    question = data["questions"][0]
    assert question["citations"][0]["location"] == "第17张"
    assert question["source_chunk_ids"] == ["chunk-1"]

    answer = await client_with_db.post(
        "/api/quiz/submit",
        json={
            "question_id": question["id"],
            "correct_answer": "A",  # ignored for a persisted question
            "student_answer": "A",
            "question_type": "multiple_choice",
        },
    )
    assert answer.status_code == 200
    answer_data = answer.json()["data"]
    assert answer_data["is_correct"] is False
    assert answer_data["possible_error_cause"] == {
        "label": "可能原因",
        "category": "步骤错误",
        "attribution_method": "mock",
        "editable": True,
    }
    mistake = await mistake_repository.get("1", answer_data["mistake_id"])
    assert mistake is not None
    assert mistake["review_history"][0]["state"] == "diagnosed_wrong"
    assert mistake["review_history"][0]["error_cause_category"] == "步骤错误"

    corrected = await client_with_db.patch(
        f"/api/review/mistakes/{answer_data['mistake_id']}",
        json={"error_cause_category": "记忆遗漏"},
    )
    assert corrected.status_code == 200
    assert corrected.json()["data"]["error_cause_category"] == "记忆遗漏"
    assert corrected.json()["data"]["error_cause_label"] == "学生已修正"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("student_answer", "expected_state", "mastery_updated"),
    [("B", "mastered", True), ("A", "needs_review", False)],
)
async def test_cited_review_task_uses_distinct_retest_and_updates_only_on_pass(
    client_with_db,
    db_session,
    mistake_repository,
    monkeypatch,
    student_answer,
    expected_state,
    mastery_updated,
):
    mistake = await mistake_repository.create(
        {
            "type": "mistake_records",
            "user_id": "1",
            "question_id": "initial-question",
            "question_text": "原题：信号量创建接口是什么？",
            "question_type": "multiple_choice",
            "concept": "System V 信号量操作流程",
            "topic": "进程同步",
            "wrong_answer": "A",
            "correct_answer": "B",
            "explanation": "semget 创建或获取信号量。",
            "source_chunk_ids": ["chunk-1"],
            "status": "unreviewed",
        }
    )
    retrieval = SimpleNamespace(
        search=AsyncMock(
            return_value=[
                Evidence(
                    text="semget 获取信号量，semctl 初始化，semop 执行 PV 操作。",
                    score=0.9,
                    chunk_id="chunk-1",
                    source="os-course.pptx",
                    slide_number=17,
                )
            ]
        )
    )
    agent = SimpleNamespace(
        generate_quiz=AsyncMock(
            return_value=QuizResponse(
                questions=[_question()], topic="System V 信号量操作流程"
            )
        )
    )
    monkeypatch.setattr("app.api.review.RetrievalService", lambda db_session=None: retrieval)
    monkeypatch.setattr("app.api.review._build_quiz_agent", lambda db_session=None: agent)
    monkeypatch.setattr("app.api.review._source_refs", _refs)

    task_response = await client_with_db.post(
        f"/api/review/mistakes/{mistake['id']}/adaptive-task"
    )
    assert task_response.status_code == 200
    task_data = task_response.json()["data"]
    assert task_data["state"] == "retest_ready"
    assert "System V 信号量操作流程" in task_data["task"]["action"]
    assert task_data["task"]["evidence"][0]["location"] == "第17张"
    assert task_data["retest_question"]["question"] != mistake["question_text"]

    retest_response = await client_with_db.post(
        f"/api/review/mistakes/{mistake['id']}/retest",
        json={
            "question_id": task_data["retest_question"]["id"],
            "student_answer": student_answer,
        },
    )
    assert retest_response.status_code == 200
    result = retest_response.json()["data"]
    assert result["state"] == expected_state
    assert result["mastery_updated"] is mastery_updated
    assert result["mistake"]["status"] == ("mastered" if mastery_updated else "needs_requiz")
    if mastery_updated:
        assert result["concept_mastery"]["mastery_score"] == 1.0
        mastery = await db_session.scalar(
            select(ConceptMastery).where(
                ConceptMastery.user_id == 1,
                ConceptMastery.course_id == mistake["course_id"],
            )
        )
        assert mastery is not None
        assert mastery.evidence_count == 1
    else:
        assert result["concept_mastery"] is None
        mastery = await db_session.scalar(select(ConceptMastery))
        assert mastery is None

    duplicate = await client_with_db.post(
        f"/api/review/mistakes/{mistake['id']}/retest",
        json={
            "question_id": task_data["retest_question"]["id"],
            "student_answer": "B",
        },
    )
    assert duplicate.status_code == 409


@pytest.mark.asyncio
async def test_adaptive_task_refuses_when_retrieval_has_no_page_evidence(
    client_with_db, mistake_repository, monkeypatch
):
    mistake = await mistake_repository.create(
        {
            "type": "mistake_records",
            "user_id": "1",
            "question_id": "q-no-evidence",
            "question_text": "无页码依据的错题",
            "concept": "未覆盖概念",
            "topic": "操作系统",
            "wrong_answer": "A",
            "correct_answer": "B",
            "status": "unreviewed",
        }
    )
    retrieval = SimpleNamespace(search=AsyncMock(return_value=[]))
    monkeypatch.setattr("app.api.review.RetrievalService", lambda db_session=None: retrieval)
    monkeypatch.setattr("app.api.review._source_refs", _refs)

    response = await client_with_db.post(
        f"/api/review/mistakes/{mistake['id']}/adaptive-task"
    )
    assert response.status_code == 424
    stored = await mistake_repository.get("1", mistake["id"])
    assert stored is not None
    assert stored["status"] == "unreviewed"
    assert stored["review_history"][-1]["event"] == "task_refused"


@pytest.mark.asyncio
async def test_adaptive_task_refuses_repeated_original_question(
    client_with_db, mistake_repository, monkeypatch
):
    original = "原题：信号量创建接口是什么？"
    mistake = await mistake_repository.create(
        {
            "type": "mistake_records",
            "user_id": "1",
            "question_id": "q-repeated",
            "question_text": original,
            "concept": "System V 信号量操作流程",
            "topic": "进程同步",
            "wrong_answer": "A",
            "correct_answer": "B",
            "status": "unreviewed",
        }
    )
    retrieval = SimpleNamespace(
        search=AsyncMock(
            return_value=[
                Evidence(
                    text="semget 获取信号量。",
                    score=0.9,
                    chunk_id="chunk-1",
                    source="os-course.pptx",
                    slide_number=17,
                )
            ]
        )
    )
    agent = SimpleNamespace(
        generate_quiz=AsyncMock(
            return_value=QuizResponse(questions=[_question(original)], topic="信号量")
        )
    )
    monkeypatch.setattr("app.api.review.RetrievalService", lambda db_session=None: retrieval)
    monkeypatch.setattr("app.api.review._build_quiz_agent", lambda db_session=None: agent)
    monkeypatch.setattr("app.api.review._source_refs", _refs)

    response = await client_with_db.post(
        f"/api/review/mistakes/{mistake['id']}/adaptive-task"
    )
    assert response.status_code == 424
    assert agent.generate_quiz.await_count == 3
    stored = await mistake_repository.get("1", mistake["id"])
    assert stored is not None
    assert stored["status"] == "unreviewed"
    assert stored["review_history"][-1]["event"] == "retest_refused"
