from __future__ import annotations

import pytest

from app.services.adaptive_state import (
    ERROR_CAUSE_CATEGORIES,
    append_transition,
    current_state,
    evidence_matches_target,
    mastery_after_retest,
    normalize_error_cause,
)


def test_adaptive_state_requires_ordered_transitions_and_pass_for_mastery():
    history = append_transition([], "diagnosed_wrong", at="2026-12-29T00:00:00+00:00")
    history = append_transition(history, "task_ready", at="2026-12-29T00:01:00+00:00")
    history = append_transition(history, "retest_ready", at="2026-12-29T00:02:00+00:00")

    assert current_state(history) == "retest_ready"
    assert mastery_after_retest(True) == "mastered"
    assert mastery_after_retest(False) == "needs_review"
    assert append_transition(
        history,
        "mastered",
        details={"new_question": True, "is_correct": True},
    )[-1]["state"] == "mastered"
    assert append_transition(
        history,
        "needs_review",
        details={"new_question": True, "is_correct": False},
    )[-1]["state"] == "needs_review"

    with pytest.raises(ValueError):
        append_transition([], "mastered")
    with pytest.raises(ValueError):
        append_transition(
            history,
            "mastered",
            details={"new_question": False, "is_correct": True},
        )


@pytest.mark.parametrize("category", ERROR_CAUSE_CATEGORIES)
def test_error_cause_is_limited_to_the_four_explainable_categories(category):
    assert normalize_error_cause(category) == category


def test_error_cause_rejects_unrecognized_values():
    assert normalize_error_cause("知识缺失") is None
    assert normalize_error_cause(None) is None


def test_task_alignment_requires_knowledge_point_and_page_evidence_match():
    expected = {
        "expected_knowledge_point": "OS-KP-02",
        "actual_knowledge_point": "OS-KP-02",
        "expected_source": "4-进程通信与进程同步.pptx",
        "actual_source": "4-进程通信与进程同步.pptx",
        "expected_slides": "1-5",
        "actual_slides": "1-5",
    }
    assert evidence_matches_target(**expected)
    assert not evidence_matches_target(**{**expected, "actual_slides": "6-8"})
