"""Tests for TrackerAgent and MistakeSummarizer."""

import pytest
from unittest.mock import AsyncMock

from app.agents.tracker_agent import ScoreResult, TrackerAgent
from app.core.exceptions import LLMProviderError
from app.specialists.mistake_summarizer import MistakeSummarizer


# ---------------------------------------------------------------------------
# TrackerAgent tests
# ---------------------------------------------------------------------------


class TestTrackerScoring:
    """Tests for answer scoring logic."""

    @pytest.mark.asyncio
    async def test_tracker_scores_mc_and_records_mistake(self):
        """Multiple choice: wrong answer should be scored as incorrect
        and a mistake record should be persisted."""
        mock_db = AsyncMock()
        mock_llm = AsyncMock()
        tracker = TrackerAgent(mistake_repository=mock_db, llm_service=mock_llm)

        result = await tracker.score_answer(
            user_id="test-user",
            question_id="q1",
            correct_answer="B",
            student_answer="A",
            question_type="multiple_choice",
            concept="特征值",
            topic="线性代数",
        )

        assert isinstance(result, ScoreResult)
        assert result.is_correct is False
        assert result.mistake_recorded is True
        assert result.score == 0.0

        # Verify the mistake was recorded
        mock_db.create.assert_called_once()
        call_args = mock_db.create.call_args[0][0]
        assert call_args["user_id"] == "test-user"
        assert call_args["question_id"] == "q1"
        assert call_args["concept"] == "特征值"
        assert call_args["topic"] == "线性代数"
        assert call_args["wrong_answer"] == "A"
        assert call_args["correct_answer"] == "B"

    @pytest.mark.asyncio
    async def test_wrong_answer_records_review_context(self):
        """Wrong answers should store enough context for the review workbench."""
        mock_db = AsyncMock()
        mock_llm = AsyncMock()
        tracker = TrackerAgent(mistake_repository=mock_db, llm_service=mock_llm)

        await tracker.score_answer(
            user_id="test-user",
            question_id="q-context",
            correct_answer="B",
            student_answer="A",
            question_type="multiple_choice",
            concept="特征值",
            topic="线性代数",
            question_text="矩阵 A 的特征值定义是什么？",
            explanation="特征值满足 Ax = λx。",
            source_chunk_ids=["chunk-1"],
            source_material="linear.pdf",
        )

        mock_db.create.assert_called_once()
        call_args = mock_db.create.call_args[0][0]
        assert call_args["type"] == "mistake_records"
        assert call_args["id"].startswith("q-context-")
        assert call_args["question_text"] == "矩阵 A 的特征值定义是什么？"
        assert call_args["question_type"] == "multiple_choice"
        assert call_args["explanation"] == "特征值满足 Ax = λx。"
        assert call_args["source_chunk_ids"] == ["chunk-1"]
        assert call_args["source_material"] == "linear.pdf"
        assert call_args["status"] == "unreviewed"
        assert call_args["attempt_count"] == 1
        assert call_args["correction_note"] == ""
        assert call_args["mastered_at"] is None
        assert call_args["last_wrong_at"]
        assert call_args["persisted_question_id"] is None

    @pytest.mark.asyncio
    async def test_persisted_question_reference_is_only_set_when_explicitly_provided(self):
        repository = AsyncMock()
        repository.create.return_value = {"id": "mistake-public-id"}
        tracker = TrackerAgent(mistake_repository=repository, llm_service=AsyncMock())

        result = await tracker.score_answer(
            user_id="u1",
            question_id="42",
            correct_answer="B",
            student_answer="A",
            question_type="multiple_choice",
            persisted_question_id=42,
        )

        assert result.mistake_id == "mistake-public-id"
        assert repository.create.call_args.args[0]["persisted_question_id"] == 42

    @pytest.mark.asyncio
    async def test_correct_mc_does_not_record_mistake(self):
        """Correct multiple choice answer should not create a mistake record."""
        mock_db = AsyncMock()
        mock_llm = AsyncMock()
        tracker = TrackerAgent(mistake_repository=mock_db, llm_service=mock_llm)

        result = await tracker.score_answer(
            user_id="test-user",
            question_id="q1",
            correct_answer="B",
            student_answer="B",
            question_type="multiple_choice",
            concept="特征值",
            topic="线性代数",
        )

        assert result.is_correct is True
        assert result.mistake_recorded is False
        assert result.score == 1.0
        mock_db.create.assert_not_called()

    @pytest.mark.asyncio
    async def test_case_insensitive_mc_scoring(self):
        """Multiple choice scoring is case-insensitive."""
        mock_db = AsyncMock()
        mock_llm = AsyncMock()
        tracker = TrackerAgent(mistake_repository=mock_db, llm_service=mock_llm)

        result = await tracker.score_answer(
            user_id="u1",
            question_id="q1",
            correct_answer="B",
            student_answer="b",
            question_type="multiple_choice",
            concept="测试",
            topic="测试",
        )

        assert result.is_correct is True

    @pytest.mark.asyncio
    async def test_whitespace_handling_mc_scoring(self):
        """Multiple choice scoring trims whitespace from the student answer."""
        mock_db = AsyncMock()
        mock_llm = AsyncMock()
        tracker = TrackerAgent(mistake_repository=mock_db, llm_service=mock_llm)

        result = await tracker.score_answer(
            user_id="u1",
            question_id="q1",
            correct_answer="C",
            student_answer="  C  ",
            question_type="multiple_choice",
            concept="测试",
            topic="测试",
        )

        assert result.is_correct is True

    @pytest.mark.asyncio
    async def test_fill_blank_normalized_comparison(self):
        """Fill-in-the-blank uses lowercase-normalized comparison."""
        mock_db = AsyncMock()
        mock_llm = AsyncMock()
        tracker = TrackerAgent(mistake_repository=mock_db, llm_service=mock_llm)

        result = await tracker.score_answer(
            user_id="u1",
            question_id="q1",
            correct_answer="Newton",
            student_answer="newton",
            question_type="fill_blank",
            concept="物理",
            topic="力学",
        )

        assert result.is_correct is True

    @pytest.mark.asyncio
    async def test_fill_blank_wrong_answer(self):
        """Fill-in-the-blank wrong answer records a mistake."""
        mock_db = AsyncMock()
        mock_llm = AsyncMock()
        tracker = TrackerAgent(mistake_repository=mock_db, llm_service=mock_llm)

        result = await tracker.score_answer(
            user_id="u1",
            question_id="q1",
            correct_answer="光合作用",
            student_answer="呼吸作用",
            question_type="fill_blank",
            concept="光合作用",
            topic="生物学",
        )

        assert result.is_correct is False
        assert result.mistake_recorded is True

    @pytest.mark.asyncio
    async def test_essay_type_default_comparison(self):
        """Essay/short-answer uses exact comparison as fallback."""
        mock_db = AsyncMock()
        mock_llm = AsyncMock()
        tracker = TrackerAgent(mistake_repository=mock_db, llm_service=mock_llm)

        result = await tracker.score_answer(
            user_id="u1",
            question_id="q1",
            correct_answer="some_answer",
            student_answer="some_answer",
            question_type="short_answer",
            concept="测试",
            topic="测试",
        )

        assert result.is_correct is True


class TestTrackerWeakConcepts:
    """Tests for weak concepts aggregation."""

    @pytest.mark.asyncio
    async def test_get_weak_concepts_aggregates_by_concept(self):
        """Weak concepts should be aggregated and sorted by mistake count."""
        mock_db = AsyncMock()
        mock_llm = AsyncMock()
        mock_db.list_for_user = AsyncMock(
            return_value=[
                {
                    "user_id": "u1",
                    "concept": "特征值",
                    "topic": "线性代数",
                    "wrong_answer": "A",
                    "correct_answer": "B",
                },
                {
                    "user_id": "u1",
                    "concept": "特征值",
                    "topic": "线性代数",
                    "wrong_answer": "C",
                    "correct_answer": "D",
                },
                {
                    "user_id": "u1",
                    "concept": "导数",
                    "topic": "微积分",
                    "wrong_answer": "1",
                    "correct_answer": "2",
                },
            ]
        )
        tracker = TrackerAgent(mistake_repository=mock_db, llm_service=mock_llm)

        results = await tracker.get_weak_concepts(user_id="u1")

        assert len(results) == 2
        # 特征值 should come first (2 mistakes vs 1)
        assert results[0]["concept"] == "特征值"
        assert results[0]["topic"] == "线性代数"
        assert results[0]["accuracy"] == 0.0
        assert results[0]["attempt_count"] == 2
        assert results[1]["concept"] == "导数"
        assert results[1]["attempt_count"] == 1

    @pytest.mark.asyncio
    async def test_get_weak_concepts_empty(self):
        """No mistakes should return an empty list."""
        mock_db = AsyncMock()
        mock_llm = AsyncMock()
        mock_db.list_for_user = AsyncMock(return_value=[])
        tracker = TrackerAgent(mistake_repository=mock_db, llm_service=mock_llm)

        results = await tracker.get_weak_concepts(user_id="u1")

        assert results == []

    @pytest.mark.asyncio
    async def test_mastered_mistakes_no_longer_appear_as_weak_points(self):
        repository = AsyncMock()
        repository.list_for_user = AsyncMock(
            return_value=[
                {
                    "concept": "fork 返回值",
                    "topic": "进程控制",
                    "status": "mastered",
                },
                {
                    "concept": "fork 返回值",
                    "topic": "进程控制",
                    "status": "unreviewed",
                },
            ]
        )
        tracker = TrackerAgent(mistake_repository=repository, llm_service=AsyncMock())

        results = await tracker.get_weak_concepts("u1")

        assert results == [
            {
                "concept": "fork 返回值",
                "topic": "进程控制",
                "accuracy": 0.0,
                "attempt_count": 1,
            }
        ]

    @pytest.mark.asyncio
    async def test_get_weak_concepts_uses_question_text_when_concept_is_prompt(self):
        """Prompt-like concepts should not appear as weak-point names."""
        mock_db = AsyncMock()
        mock_llm = AsyncMock()
        mock_db.list_for_user = AsyncMock(
            return_value=[
                {
                    "user_id": "u1",
                    "concept": "随便为我 题",
                    "topic": "随便为我 题",
                    "question_text": "在数据库事务中，如果多个事务同时读取同一数据，然后其中一个事务更新了该数据并提交，这种现象被称为？",
                    "wrong_answer": "A",
                    "correct_answer": "B",
                },
            ]
        )
        tracker = TrackerAgent(mistake_repository=mock_db, llm_service=mock_llm)

        results = await tracker.get_weak_concepts(user_id="u1")

        assert len(results) == 1
        assert "随便为我" not in results[0]["concept"]
        assert results[0]["concept"].startswith("错题：在数据库事务中")
        assert results[0]["topic"] == "错题回顾"

    @pytest.mark.asyncio
    async def test_get_weak_concepts_keeps_legitimate_request_concepts(self):
        """Concept names such as HTTP requests should not be treated as prompts."""
        mock_db = AsyncMock()
        mock_llm = AsyncMock()
        mock_db.list_for_user = AsyncMock(
            return_value=[
                {
                    "user_id": "u1",
                    "concept": "HTTP 请求",
                    "topic": "计算机网络",
                    "question_text": "HTTP 请求方法 GET 和 POST 的区别是什么？",
                    "wrong_answer": "A",
                    "correct_answer": "B",
                },
            ]
        )
        tracker = TrackerAgent(mistake_repository=mock_db, llm_service=mock_llm)

        results = await tracker.get_weak_concepts(user_id="u1")

        assert results[0]["concept"] == "HTTP 请求"
        assert results[0]["topic"] == "计算机网络"

    @pytest.mark.asyncio
    async def test_generate_study_plan_prompt_excludes_prompt_like_concepts(self):
        """Study-plan prompts should use mistake summaries instead of user prompts."""
        mock_db = AsyncMock()
        mock_llm = AsyncMock()
        mock_db.list_for_user = AsyncMock(
            return_value=[
                {
                    "user_id": "u1",
                    "concept": "随便为我 题",
                    "topic": "随便为我 题",
                    "question_text": "在数据库事务中，如果多个事务同时读取同一数据，然后其中一个事务更新了该数据并提交，这种现象被称为？",
                    "wrong_answer": "A",
                    "correct_answer": "B",
                },
            ]
        )
        mock_llm.invoke = AsyncMock(
            return_value='[{"day":1,"topics":["错题回顾"],"tasks":["重做相关错题"]}]'
        )
        tracker = TrackerAgent(mistake_repository=mock_db, llm_service=mock_llm)

        result = await tracker.generate_study_plan(
            user_id="u1",
            exam_date="2026-07-13",
            days_before_exam=7,
            course_id=17,
        )

        mock_db.list_for_user.assert_awaited_once_with("u1", course_id=17)
        prompt = mock_llm.invoke.call_args[0][0][0]["content"]
        assert "随便为我" not in prompt
        assert "错题：在数据库事务中" in prompt
        assert result["plan"][0]["topics"] == ["错题回顾"]

    @pytest.mark.asyncio
    async def test_generate_study_plan_falls_back_when_llm_unavailable(self):
        """A local plan should be returned if the LLM cannot generate one."""
        mock_db = AsyncMock()
        mock_llm = AsyncMock()
        mock_db.list_for_user = AsyncMock(
            return_value=[
                {
                    "user_id": "u1",
                    "concept": "特征值",
                    "topic": "线性代数",
                    "question_text": "矩阵 A 的特征值定义是什么？",
                    "wrong_answer": "A",
                    "correct_answer": "B",
                },
            ]
        )
        mock_llm.invoke = AsyncMock(
            side_effect=LLMProviderError(
                "config", "No usable LLM providers are configured."
            )
        )
        tracker = TrackerAgent(mistake_repository=mock_db, llm_service=mock_llm)

        result = await tracker.generate_study_plan(
            user_id="u1",
            exam_date="2026-07-13",
            days_before_exam=3,
        )

        assert result["message"] == "AI 生成暂不可用，已根据薄弱点生成基础复习计划"
        assert len(result["plan"]) == 3
        assert result["plan"][0]["topics"] == ["特征值"]
        assert "特征值" in result["plan"][0]["tasks"][0]

    @pytest.mark.asyncio
    async def test_adaptive_difficulty_keeps_one_course_mistake_at_medium(self):
        repository = AsyncMock()
        repository.list_for_user = AsyncMock(return_value=[{"id": "m1"}])
        tracker = TrackerAgent(mistake_repository=repository, llm_service=AsyncMock())

        difficulty = await tracker.get_adaptive_difficulty(
            "u1", "事务隔离", course_id=23
        )

        assert difficulty == 0.5
        repository.list_for_user.assert_awaited_once_with(
            "u1", course_id=23, concept="事务隔离"
        )

    @pytest.mark.asyncio
    async def test_study_plan_skips_llm_when_course_has_no_weak_points(self):
        repository = AsyncMock()
        repository.list_for_user = AsyncMock(return_value=[])
        llm = AsyncMock()
        tracker = TrackerAgent(mistake_repository=repository, llm_service=llm)

        result = await tracker.generate_study_plan("u1", "2027-01-10", course_id=23)

        assert result == {"plan": [], "message": "暂无薄弱知识点，建议全面复习"}
        repository.list_for_user.assert_awaited_once_with("u1", course_id=23)
        llm.invoke.assert_not_awaited()


# ---------------------------------------------------------------------------
# MistakeSummarizer tests
# ---------------------------------------------------------------------------


class TestMistakeSummarizer:
    """Tests for the MistakeSummarizer specialist."""

    @pytest.mark.asyncio
    async def test_summarize_empty_mistakes(self):
        """Empty mistake list returns a fallback Chinese message."""
        mock_llm = AsyncMock()
        summarizer = MistakeSummarizer(llm_service=mock_llm)

        result = await summarizer.summarize([])

        assert "暂无错题记录" in result
        mock_llm.invoke.assert_not_called()

    @pytest.mark.asyncio
    async def test_summarize_few_mistakes_full_mode(self):
        """Fewer than 5 mistakes triggers full rewrite mode."""
        mock_llm = AsyncMock()
        mock_llm.invoke = AsyncMock(
            return_value="薄弱点：特征值理解不深，需要加强练习。"
        )
        summarizer = MistakeSummarizer(llm_service=mock_llm)

        mistakes = [
            {
                "concept": "特征值",
                "topic": "线性代数",
                "wrong_answer": "A",
                "correct_answer": "B",
            },
            {
                "concept": "导数",
                "topic": "微积分",
                "wrong_answer": "1",
                "correct_answer": "2",
            },
        ]

        result = await summarizer.summarize(mistakes, mode="full")

        assert "特征值" in result or "薄弱点" in result
        mock_llm.invoke.assert_called_once()

    @pytest.mark.asyncio
    async def test_summarize_many_mistakes_incremental_mode(self):
        """Five or more mistakes defaults to incremental summary."""
        mock_llm = AsyncMock()
        mock_llm.invoke = AsyncMock(return_value="新增薄弱点：概率论基础概念混淆。")
        summarizer = MistakeSummarizer(llm_service=mock_llm)

        mistakes = [
            {
                "concept": f"概念{i}",
                "topic": "测试",
                "wrong_answer": "X",
                "correct_answer": "Y",
            }
            for i in range(5)
        ]

        result = await summarizer.summarize(mistakes, mode="full")

        mock_llm.invoke.assert_called_once()
        assert len(result) > 0

    @pytest.mark.asyncio
    async def test_summarize_incremental_mode_only_latest(self):
        """Incremental mode should only use the most recent 5 mistakes."""
        mock_llm = AsyncMock()
        mock_llm.invoke = AsyncMock(return_value="新增薄弱点：高级概念。")
        summarizer = MistakeSummarizer(llm_service=mock_llm)

        mistakes = [
            {
                "concept": f"概念{i}",
                "topic": "测试",
                "wrong_answer": "X",
                "correct_answer": "Y",
            }
            for i in range(10)
        ]

        result = await summarizer.summarize(mistakes, mode="incremental")

        mock_llm.invoke.assert_called_once()
        # The prompt should only contain the last 5 concepts
        call_content = mock_llm.invoke.call_args[0][0][0]["content"]
        assert "概念0" not in call_content
        assert "概念9" in call_content
        assert len(result) > 0

    @pytest.mark.asyncio
    async def test_auto_mode_selection_few_mistakes(self):
        """Auto mode selection: fewer than 5 mistakes -> full mode."""
        mock_llm = AsyncMock()
        mock_llm.invoke = AsyncMock(return_value="总结：主要薄弱点...")
        summarizer = MistakeSummarizer(llm_service=mock_llm)

        mistakes = [
            {
                "concept": "概念1",
                "topic": "测试",
                "wrong_answer": "A",
                "correct_answer": "B",
            },
        ]

        result = await summarizer.summarize(mistakes)

        assert len(result) > 0
        # Full mode prompt should include all mistakes
        call_content = mock_llm.invoke.call_args[0][0][0]["content"]
        assert "概念1" in call_content

    @pytest.mark.asyncio
    async def test_auto_mode_selection_many_mistakes(self):
        """Auto mode selection: 5+ mistakes -> incremental mode."""
        mock_llm = AsyncMock()
        mock_llm.invoke = AsyncMock(return_value="新增薄弱点：测试。")
        summarizer = MistakeSummarizer(llm_service=mock_llm)

        mistakes = [
            {
                "concept": f"概念{i}",
                "topic": "测试",
                "wrong_answer": "X",
                "correct_answer": "Y",
            }
            for i in range(7)
        ]

        result = await summarizer.summarize(mistakes)

        assert len(result) > 0
        # Incremental mode should only include last 5
        call_content = mock_llm.invoke.call_args[0][0][0]["content"]
        assert "概念0" not in call_content


class TestScoreResultDataclass:
    """Tests for the ScoreResult value object."""

    def test_score_result_correct(self):
        """A correct ScoreResult has expected defaults."""
        sr = ScoreResult(is_correct=True, mistake_recorded=False, score=1.0)
        assert sr.is_correct is True
        assert sr.mistake_recorded is False
        assert sr.score == 1.0
        assert sr.feedback == ""

    def test_score_result_incorrect_with_feedback(self):
        """An incorrect ScoreResult can carry feedback."""
        sr = ScoreResult(
            is_correct=False,
            mistake_recorded=True,
            score=0.0,
            feedback="请复习特征值的定义。",
        )
        assert sr.is_correct is False
        assert sr.mistake_recorded is True
        assert sr.score == 0.0
        assert sr.feedback == "请复习特征值的定义。"

    def test_score_result_immutability(self):
        """ScoreResult is frozen (immutable)."""
        sr = ScoreResult(is_correct=True, mistake_recorded=False, score=1.0)
        with pytest.raises(Exception):
            sr.is_correct = False  # type: ignore[misc]


class TestAdaptiveDifficulty:
    @pytest.mark.asyncio
    async def test_adaptive_difficulty_easy_after_many_wrong(self):
        """3+ wrong answers on a concept should produce easy difficulty."""
        tracker = TrackerAgent(mistake_repository=AsyncMock(), llm_service=AsyncMock())
        tracker.mistakes.list_for_user = AsyncMock(
            return_value=[
                {"concept": "特征值", "topic": "线性代数"},
                {"concept": "特征值", "topic": "线性代数"},
                {"concept": "特征值", "topic": "线性代数"},
            ]
        )
        signal = await tracker.get_adaptive_difficulty("test-user", "特征值")
        assert signal <= 0.3

    @pytest.mark.asyncio
    async def test_adaptive_difficulty_hard_when_no_mistakes(self):
        """0 wrong answers should produce hard difficulty."""
        tracker = TrackerAgent(mistake_repository=AsyncMock(), llm_service=AsyncMock())
        tracker.mistakes.list_for_user = AsyncMock(return_value=[])
        signal = await tracker.get_adaptive_difficulty("test-user", "量子力学")
        assert signal >= 0.7
