"use client";

import type { ReviewSummary } from "@/types";
import { CalendarDays, RefreshCw } from "lucide-react";
import { RollingNumber } from "@/components/RollingNumber";

interface ReviewSummaryBarProps {
  summary: ReviewSummary;
  weakConceptCount: number;
  averageAccuracy: number;
  loading: boolean;
  startingDailyReview?: boolean;
  onRefresh: () => void;
  onStartDailyReview?: () => void;
  onOpenStudyPlan?: () => void;
}

export function ReviewSummaryBar({
  summary,
  weakConceptCount,
  averageAccuracy,
  loading,
  startingDailyReview = false,
  onRefresh,
  onStartDailyReview,
  onOpenStudyPlan,
}: ReviewSummaryBarProps) {
  return (
    <section className="review-summary-panel" aria-label="错题复习总览">
      <div className="flex flex-wrap items-center gap-5 text-sm">
        <Metric label="待复习错题" value={summary.pending_count} />
        <Metric label="薄弱知识点" value={weakConceptCount} />
        {weakConceptCount > 0 && (
          <Metric
            label="平均正确率"
            value={Math.round(averageAccuracy * 100)}
            suffix="%"
            tone={averageAccuracy < 0.6 ? "danger" : "normal"}
          />
        )}
        {summary.mastered_count > 0 && (
          <Metric label="已掌握" value={summary.mastered_count} />
        )}
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onStartDailyReview}
          disabled={loading || startingDailyReview}
          aria-busy={startingDailyReview}
          className="review-primary-button flex items-center gap-1.5 px-3 py-2 text-sm font-medium"
        >
          {startingDailyReview ? (
            <RefreshCw size={15} className="animate-spin" />
          ) : (
            <CalendarDays size={15} />
          )}
          {startingDailyReview ? "正在准备复习…" : "开始今日复习"}
        </button>
        <button
          type="button"
          onClick={onOpenStudyPlan}
          className="review-secondary-button flex items-center gap-1.5 px-3 py-2 text-sm font-medium"
        >
          生成复习计划
        </button>
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          aria-busy={loading}
          className="review-secondary-button flex items-center gap-1.5 px-3 py-2 text-sm font-medium"
        >
          <RefreshCw
            size={15}
            className={loading ? "animate-spin" : undefined}
          />
          {loading ? "正在刷新…" : "刷新错题"}
        </button>
      </div>
    </section>
  );
}

function Metric({
  label,
  value,
  suffix,
  tone = "normal",
}: {
  label: string;
  value: number;
  suffix?: string;
  tone?: "normal" | "danger";
}) {
  return (
    <div className="review-summary-metric" data-tone={tone}>
      <span className="review-summary-label">{label}</span>
      <strong
        className="review-summary-value tabular-nums"
        style={{
          color: tone === "danger" ? "var(--color-error)" : "var(--color-ink)",
        }}
      >
        <RollingNumber value={value} />
        {suffix}
      </strong>
    </div>
  );
}
