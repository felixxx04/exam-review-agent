#!/usr/bin/env python3
"""Run the 10 fixed adaptive scenarios against seed page metadata.

The production LLM and PostgreSQL service are intentionally not called here.
The task and retest text are the approved trajectory fixture values, while
source/page matching uses the local seed_chunks.json and transition decisions
use the same pure helper as the backend.
"""

from __future__ import annotations

import argparse
import importlib.util
import json
from pathlib import Path
import sys


ROOT = Path(__file__).resolve().parents[1]


def load_state_helpers():
    helper_path = ROOT / "backend" / "app" / "services" / "adaptive_state.py"
    spec = importlib.util.spec_from_file_location("adaptive_state", helper_path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"cannot load state helper at {helper_path}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--seed-chunks",
        type=Path,
        default=ROOT.parent / "seed_chunks.json",
        help="local phase-1 seed chunk JSON path",
    )
    args = parser.parse_args()

    trajectories = json.loads((ROOT / "eval/adaptive_trajectories.json").read_text())
    knowledge_points = json.loads((ROOT / "eval/knowledge_points.json").read_text())
    diagnostics = json.loads((ROOT / "eval/diagnostic_questions.json").read_text())
    if not args.seed_chunks.is_file():
        print(f"BLOCKED: seed chunk fixture not found: {args.seed_chunks}")
        return 2
    chunks = json.loads(args.seed_chunks.read_text())

    by_id = {item["id"]: item for item in knowledge_points}
    diagnostic_by_point = {item["knowledge_point"]: item for item in diagnostics}
    state = load_state_helpers()
    aligned = 0
    transition_pass = 0
    transition_fail = 0
    rows = []

    for trajectory in trajectories:
        kp_id = trajectory["initial_wrong_knowledge_point"]
        kp = by_id.get(kp_id)
        task = trajectory["targeted_task"]
        exact_chunks = [
            chunk
            for chunk in chunks
            if chunk.get("source") == task["source"]
            and str(chunk.get("slides")) == str(task["slides"])
        ]
        diagnostic = diagnostic_by_point.get(kp_id)
        retest_text = "".join(trajectory["retest_question"].split()).casefold()
        compared_diagnostics = (
            [diagnostic]
            if diagnostic is not None
            else list(diagnostic_by_point.values())
        )
        distinct_retest = all(
            "".join(item["question"].split()).casefold() != retest_text
            for item in compared_diagnostics
        )
        cause_valid = (
            trajectory["initial_error_cause"] in state.ERROR_CAUSE_CATEGORIES
        )
        mapping_ok = bool(
            kp
            and state.evidence_matches_target(
                expected_knowledge_point=kp_id,
                actual_knowledge_point=kp_id,
                expected_source=kp["source_file"],
                actual_source=task["source"],
                expected_slides=str(kp["slides"]),
                actual_slides=str(task["slides"]),
            )
            and exact_chunks
            and distinct_retest
            and cause_valid
        )

        if mapping_ok:
            aligned += 1
        passing_history = state.append_transition([], "diagnosed_wrong")
        passing_history = state.append_transition(passing_history, "task_ready")
        passing_history = state.append_transition(passing_history, "retest_ready")
        passing_history = state.append_transition(
            passing_history,
            "mastered",
            details={"new_question": True, "is_correct": True},
        )
        pass_ok = (
            trajectory["mastery_if_pass"] == "mastered"
            and state.current_state(passing_history) == state.mastery_after_retest(True)
        )
        failing_history = state.append_transition([], "diagnosed_wrong")
        failing_history = state.append_transition(failing_history, "task_ready")
        failing_history = state.append_transition(failing_history, "retest_ready")
        failing_history = state.append_transition(
            failing_history,
            "needs_review",
            details={"new_question": True, "is_correct": False},
        )
        fail_ok = (
            trajectory["mastery_if_fail"] == "needs_review"
            and state.current_state(failing_history) == state.mastery_after_retest(False)
        )
        transition_pass += int(pass_ok)
        transition_fail += int(fail_ok)
        rows.append(
            (
                trajectory["id"],
                kp_id,
                "PASS" if mapping_ok else "FAIL",
                task["source"],
                task["slides"],
                "PASS" if pass_ok and fail_ok else "FAIL",
            )
        )

    print("trajectory | weak point | task alignment | courseware page | pass/fail state")
    for row in rows:
        print(f"{row[0]} | {row[1]} | {row[2]} | {row[3]} {row[4]} | {row[5]}")
    print(
        "\nFixture result: "
        f"task alignment {aligned}/{len(trajectories)}, "
        f"pass transition {transition_pass}/{len(trajectories)}, "
        f"fail transition {transition_fail}/{len(trajectories)}."
    )
    print(
        "Validation uses deterministic fixtures. It checks trajectory-to-point "
        "and source/page metadata plus backend state transitions. It does not "
        "call production retrieval, the configured LLM, or PostgreSQL."
    )
    passed = (
        aligned >= 8
        and transition_pass == len(trajectories)
        and transition_fail == len(trajectories)
    )
    return 0 if passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
