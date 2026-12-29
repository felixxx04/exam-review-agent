"use client";

import { useEffect, useRef, useState } from "react";
import type { ReviewMistake } from "@/types";
import { LoaderCircle, X } from "lucide-react";

interface DailyReviewFlowProps {
  mistakes: ReviewMistake[];
  savingAction: "correction" | "mastered" | "cancelMastered" | null;
  savingMistakeId: string | null;
  onClose: () => void;
  onSaveCorrection: (mistake: ReviewMistake, note: string) => Promise<boolean>;
  onMarkMastered: (mistake: ReviewMistake) => Promise<boolean>;
}

export function DailyReviewFlow({
  mistakes,
  savingAction,
  savingMistakeId,
  onClose,
  onSaveCorrection,
  onMarkMastered,
}: DailyReviewFlowProps) {
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [note, setNote] = useState("");
  const mountedRef = useRef(true);
  const current = mistakes[index];

  useEffect(() => {
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setIndex(0);
    setRevealed(false);
    setNote("");
  }, [mistakes]);

  if (!current) return null;

  const savingCurrentMistake = savingMistakeId === current.id;
  const savingCurrentCorrection =
    savingCurrentMistake && savingAction === "correction";
  const savingCurrentMastered =
    savingCurrentMistake && savingAction === "mastered";
  const done = index >= mistakes.length - 1;

  function goNext() {
    if (done) {
      onClose();
      return;
    }
    setIndex((value) => value + 1);
    setRevealed(false);
    setNote("");
  }

  async function saveAndContinue() {
    if ((await onSaveCorrection(current, note)) && mountedRef.current) {
      goNext();
    }
  }

  async function markMasteredAndContinue() {
    if ((await onMarkMastered(current)) && mountedRef.current) {
      goNext();
    }
  }

  return (
    <section
      className="review-panel daily-review-panel space-y-4 p-4"
      aria-label="今日复习"
      aria-busy={savingCurrentCorrection || savingCurrentMastered}
    >
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="daily-review-heading">
            <h2
              className="text-sm font-semibold"
              style={{ color: "var(--color-ink)" }}
            >
              今日复习
            </h2>
            <span className="daily-review-progress-label">
              {index + 1} / {mistakes.length}
            </span>
          </div>
          <p className="text-xs" style={{ color: "var(--color-muted)" }}>
            {current.topic || "综合"} · {current.concept}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭今日复习"
          className="review-icon-button daily-review-close p-2"
        >
          <X size={16} />
        </button>
      </div>

      <div
        className="daily-review-progress"
        role="progressbar"
        aria-label="今日复习进度"
        aria-valuemin={0}
        aria-valuemax={mistakes.length}
        aria-valuenow={index + 1}
      >
        <span
          style={{
            transform: `scaleX(${(index + 1) / mistakes.length})`,
          }}
        />
      </div>

      <p
        className="daily-review-question text-sm font-medium"
        style={{ color: "var(--color-ink)" }}
      >
        {current.question_text}
      </p>

      {revealed ? (
        <div
          className="daily-review-answer-grid grid gap-3 text-sm md:grid-cols-2"
          style={{ color: "var(--color-ink)" }}
          aria-live="polite"
        >
          <div className="daily-review-answer" data-tone="wrong">
            <p
              className="text-xs font-medium"
              style={{ color: "var(--color-error)" }}
            >
              错误答案
            </p>
            <p>{current.wrong_answer || "未记录"}</p>
          </div>
          <div className="daily-review-answer" data-tone="correct">
            <p
              className="text-xs font-medium"
              style={{ color: "var(--color-success)" }}
            >
              正确答案
            </p>
            <p>{current.correct_answer || "未记录"}</p>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setRevealed(true)}
          className="review-secondary-button daily-review-reveal px-3 py-2 text-sm font-medium"
        >
          显示答案
        </button>
      )}

      <textarea
        aria-label="今日复习订正"
        value={note}
        onChange={(event) => setNote(event.target.value)}
        placeholder="写一句今天的订正重点"
        className="daily-review-note min-h-20 w-full px-3 py-2 text-sm outline-none"
      />

      <div className="daily-review-actions flex flex-wrap gap-2">
        <button
          type="button"
          onClick={saveAndContinue}
          disabled={savingAction !== null}
          aria-busy={savingCurrentCorrection}
          className="review-primary-button daily-review-action px-3 py-2 text-sm font-medium"
        >
          {savingCurrentCorrection && (
            <LoaderCircle size={15} className="animate-spin" />
          )}
          {savingCurrentCorrection ? "正在保存…" : "保存并继续"}
        </button>
        <button
          type="button"
          onClick={markMasteredAndContinue}
          disabled={savingAction !== null}
          aria-busy={savingCurrentMastered}
          className="review-secondary-button daily-review-action px-3 py-2 text-sm font-medium"
        >
          {savingCurrentMastered && (
            <LoaderCircle size={15} className="animate-spin" />
          )}
          {savingCurrentMastered ? "正在更新…" : "已掌握"}
        </button>
      </div>
      {(savingCurrentCorrection || savingCurrentMastered) && (
        <p className="review-operation-feedback" role="status">
          {savingCurrentCorrection
            ? "正在保存订正并记录进度…"
            : "正在更新掌握状态…"}
        </p>
      )}
    </section>
  );
}
