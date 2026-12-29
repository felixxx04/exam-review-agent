"""Small, auditable state helpers for the single-agent review loop.

This module intentionally depends only on the Python standard library so the
trajectory evaluator can exercise the same transition rules without database
or model dependencies.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any


ERROR_CAUSE_CATEGORIES = (
    "概念混淆",
    "步骤错误",
    "记忆遗漏",
    "题意误读",
)
POSSIBLE_CAUSE_LABEL = "可能原因"

_STATE_EVENTS = {
    "diagnosed_wrong",
    "task_ready",
    "retest_ready",
    "mastered",
    "needs_review",
}
_ALLOWED_TRANSITIONS = {
    None: {"diagnosed_wrong"},
    "diagnosed_wrong": {"task_ready"},
    "task_ready": {"retest_ready"},
    "retest_ready": {"mastered", "needs_review"},
    "needs_review": {"task_ready"},
    "mastered": set(),
}


def normalize_error_cause(value: str | None) -> str | None:
    if value is None:
        return None
    normalized = value.strip()
    return normalized if normalized in ERROR_CAUSE_CATEGORIES else None


def current_state(history: list[dict[str, Any]]) -> str | None:
    for item in reversed(history):
        state = item.get("state")
        if state in _STATE_EVENTS:
            return str(state)
    return None


def append_transition(
    history: list[dict[str, Any]],
    next_state: str,
    *,
    details: dict[str, Any] | None = None,
    at: str | None = None,
) -> list[dict[str, Any]]:
    """Append a valid state transition, preserving the existing event log."""
    prior_state = current_state(history)
    if next_state not in _ALLOWED_TRANSITIONS.get(prior_state, set()):
        raise ValueError(f"invalid adaptive transition {prior_state!r} -> {next_state!r}")
    if next_state == "mastered" and not (
        details and details.get("new_question") is True and details.get("is_correct") is True
    ):
        raise ValueError("mastery requires a correct answer to a new retest question")
    if next_state == "needs_review" and not (
        details and details.get("new_question") is True and details.get("is_correct") is False
    ):
        raise ValueError("needs_review requires a failed new retest question")
    event = {
        "event": next_state,
        "state": next_state,
        "at": at or datetime.now(timezone.utc).isoformat(),
    }
    if details:
        event.update(details)
    return [*history, event]


def mastery_after_retest(passed: bool) -> str:
    """Only a passing new-question retest can produce the mastered state."""
    return "mastered" if passed else "needs_review"


def evidence_matches_target(
    *,
    expected_knowledge_point: str,
    actual_knowledge_point: str,
    expected_source: str,
    actual_source: str,
    expected_slides: str,
    actual_slides: str,
) -> bool:
    return (
        expected_knowledge_point == actual_knowledge_point
        and expected_source == actual_source
        and expected_slides == actual_slides
    )
