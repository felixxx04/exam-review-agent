"use client";

import type { ReviewMistake } from "@/types";
import {
  formatDateTime,
  getMistakeTitle,
  REVIEW_STATUS_LABELS,
} from "@/components/review/reviewUtils";
import { ListChecks } from "lucide-react";

interface MistakeListProps {
  mistakes: ReviewMistake[];
  selectedId: string | null;
  loading: boolean;
  hasFilters?: boolean;
  onSelect: (mistake: ReviewMistake) => void;
  onStartStudy: (mistake: ReviewMistake) => void;
  saving: boolean;
}

export function MistakeList({
  mistakes,
  selectedId,
  loading,
  hasFilters = false,
  onSelect,
  onStartStudy,
  saving,
}: MistakeListProps) {
  if (loading && mistakes.length === 0) {
    return (
      <section
        className="mistake-list-column"
        aria-label="错题列表"
        aria-busy="true"
      >
        <ListHeading loading count={0} />
        <div className="space-y-2">
          {[1, 2, 3].map((item) => (
            <div key={item} className="skeleton" style={{ height: "88px" }} />
          ))}
        </div>
      </section>
    );
  }

  if (mistakes.length === 0) {
    return (
      <section className="mistake-list-column" aria-label="错题列表">
        <ListHeading count={0} />
        <div className="review-panel mistake-list-empty flex min-h-64 flex-col items-center justify-center p-6 text-center">
          <span className="mistake-list-empty-icon" aria-hidden="true">
            <ListChecks size={22} />
          </span>
          <strong>
            {hasFilters ? "没有找到匹配的错题" : "还没有错题记录"}
          </strong>
          <p>
            {hasFilters
              ? "可以调整筛选条件，查看其他错题。"
              : "完成一轮测验后，需要复习的题目会整理在这里。"}
          </p>
        </div>
      </section>
    );
  }

  return (
    <section
      className="mistake-list-column"
      aria-label="错题列表"
      aria-busy={loading}
    >
      <ListHeading count={mistakes.length} loading={loading} />
      {loading && (
        <p className="mistake-list-refresh-status" role="status">
          正在更新筛选结果，当前先显示上一次结果。
        </p>
      )}
      <div className="space-y-2">
        {mistakes.map((mistake) => {
          const selected = mistake.id === selectedId;
          return (
            <article
              key={mistake.id}
              className="review-item mistake-list-item cursor-pointer p-4 transition-colors"
              data-selected={selected}
            >
              <button
                type="button"
                className="mistake-list-select"
                onClick={() => onSelect(mistake)}
                aria-pressed={selected}
              >
                <span className="mistake-list-header">
                  <span className="mistake-list-main">
                    <span className="mistake-list-title">
                      {getMistakeTitle(mistake)}
                    </span>
                    <span className="mistake-list-meta">
                      {mistake.topic || "综合"} · {mistake.concept} · 错误{" "}
                      {mistake.attempt_count} 次
                    </span>
                  </span>
                  <span
                    className="review-status-badge shrink-0 px-2 py-1 text-xs font-medium"
                    data-selected={selected}
                  >
                    {REVIEW_STATUS_LABELS[mistake.status] ?? mistake.status}
                  </span>
                </span>
                <span
                  className="mistake-list-last-wrong text-xs"
                  style={{ color: "var(--color-muted)" }}
                >
                  上次错误 {formatDateTime(mistake.last_wrong_at)}
                </span>
              </button>
              {mistake.status !== "mastered" && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => onStartStudy(mistake)}
                  className="review-secondary-button mistake-list-retest px-2.5 py-1 text-xs font-medium"
                >
                  复习此题
                </button>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}

function ListHeading({
  count,
  loading = false,
}: {
  count: number;
  loading?: boolean;
}) {
  return (
    <div className="mistake-list-heading">
      <h2>错题目录</h2>
      <span>{loading ? "整理中" : `${count} 道`}</span>
    </div>
  );
}
