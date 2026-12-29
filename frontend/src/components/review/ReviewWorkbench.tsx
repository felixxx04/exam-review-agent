"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/api";
import { useChatStore } from "@/stores/chatStore";
import { useQuizStore } from "@/stores/quizStore";
import type {
  MistakeListData,
  MistakeExportData,
  ReviewMistake,
  ReviewMistakeStatus,
  StudyPlanData,
  WeakConcept,
} from "@/types";
import { ReviewSummaryBar } from "@/components/review/ReviewSummaryBar";
import { ReviewFilters } from "@/components/review/ReviewFilters";
import { WeakConceptList } from "@/components/review/WeakConceptList";
import { MistakeList } from "@/components/review/MistakeList";
import { MistakeDetailPanel } from "@/components/review/MistakeDetailPanel";
import { DailyReviewFlow } from "@/components/review/DailyReviewFlow";
import { StudyPlanDialog } from "@/components/review/StudyPlanDialog";
import { ReviewExportPanel } from "@/components/review/ReviewExportPanel";
import { emptySummary } from "@/components/review/reviewUtils";
import styles from "./review-workbench.module.css";

export function ReviewWorkbench() {
  const { setMode } = useChatStore();
  const { setGenerating, setQuestions } = useQuizStore();
  const [mistakeData, setMistakeData] = useState<MistakeListData>({
    mistakes: [],
    total: 0,
    summary: emptySummary(),
  });
  const [weakConcepts, setWeakConcepts] = useState<WeakConcept[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [status, setStatus] = useState<ReviewMistakeStatus | "all">("all");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [concept, setConcept] = useState("");
  const [sort, setSort] = useState("priority");
  const [loading, setLoading] = useState(true);
  const [savingAction, setSavingAction] = useState<
    "correction" | "mastered" | "cancelMastered" | null
  >(null);
  const [savingMistakeId, setSavingMistakeId] = useState<string | null>(null);
  const [startingDailyReview, setStartingDailyReview] = useState(false);
  const [explainingMistakeId, setExplainingMistakeId] = useState<string | null>(
    null,
  );
  const [actionFeedback, setActionFeedback] = useState<{
    tone: "success" | "error";
    text: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dailyMistakes, setDailyMistakes] = useState<ReviewMistake[]>([]);
  const [studyPlanOpen, setStudyPlanOpen] = useState(false);
  const [studyPlanLoading, setStudyPlanLoading] = useState(false);
  const [studyPlanError, setStudyPlanError] = useState<string | null>(null);
  const [studyPlan, setStudyPlan] = useState<StudyPlanData | null>(null);
  const [exportData, setExportData] = useState<MistakeExportData | null>(null);
  const [exportingFormat, setExportingFormat] = useState<
    "markdown" | "csv" | null
  >(null);
  const [exportFeedback, setExportFeedback] = useState<{
    tone: "success" | "error";
    text: string;
  } | null>(null);
  const loadRequestId = useRef(0);
  const savingRequestId = useRef(0);

  const selectedMistake =
    mistakeData.mistakes.find((mistake) => mistake.id === selectedId) ??
    mistakeData.mistakes[0] ??
    null;

  const averageAccuracy = useMemo(() => {
    if (weakConcepts.length === 0) return 0;
    return (
      weakConcepts.reduce((sum, item) => sum + item.accuracy, 0) /
      weakConcepts.length
    );
  }, [weakConcepts]);

  const conceptOptions = useMemo(() => {
    return Array.from(
      new Set(
        [
          ...weakConcepts.map((item) => item.concept),
          ...mistakeData.mistakes.map((item) => item.concept),
        ].filter(Boolean),
      ),
    );
  }, [mistakeData.mistakes, weakConcepts]);
  const hasReviewFilters =
    status !== "all" || Boolean(search) || Boolean(concept);

  async function loadReviewData() {
    const requestId = ++loadRequestId.current;
    setLoading(true);
    setError(null);
    try {
      const [weakPoints, mistakes] = await Promise.all([
        api.review.weakPoints(),
        api.review.mistakes({
          status: status === "all" ? undefined : status,
          concept,
          search: debouncedSearch,
          sort,
        }),
      ]);
      if (requestId !== loadRequestId.current) return;
      setWeakConcepts(weakPoints.weak_concepts || []);
      setMistakeData(mistakes);
      setSelectedId((current) => {
        if (current && mistakes.mistakes.some((item) => item.id === current)) {
          return current;
        }
        return mistakes.mistakes[0]?.id ?? null;
      });
    } catch (err) {
      if (requestId !== loadRequestId.current) return;
      setError(err instanceof Error ? err.message : "复习数据加载失败");
    } finally {
      if (requestId === loadRequestId.current) setLoading(false);
    }
  }

  useEffect(() => {
    loadReviewData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, concept, debouncedSearch, sort]);

  useEffect(() => {
    const timeoutId = window.setTimeout(() => setDebouncedSearch(search), 250);
    return () => window.clearTimeout(timeoutId);
  }, [search]);

  async function updateMistake(id: string, next: ReviewMistake) {
    setMistakeData((current) => ({
      ...current,
      mistakes: current.mistakes.map((item) => (item.id === id ? next : item)),
      summary: (() => {
        const previous = current.mistakes.find((item) => item.id === id);
        if (!previous || previous.status === next.status) {
          return current.summary;
        }

        const summary = { ...current.summary };
        const adjust = (status: ReviewMistakeStatus, amount: number) => {
          if (status === "mastered") summary.mastered_count += amount;
          if (status === "corrected") summary.corrected_count += amount;
          if (status === "needs_requiz") summary.needs_requiz_count += amount;
          if (status !== "mastered") summary.pending_count += amount;
        };

        adjust(previous.status, -1);
        adjust(next.status, 1);
        return summary;
      })(),
    }));
  }

  async function saveCorrection(mistake: ReviewMistake, note: string) {
    const requestId = ++savingRequestId.current;
    setSavingAction("correction");
    setSavingMistakeId(mistake.id);
    setActionFeedback(null);
    try {
      const updated = await api.review.updateMistake(mistake.id, {
        correction_note: note,
        status: "corrected",
      });
      await updateMistake(mistake.id, updated);
      if (savingRequestId.current === requestId) {
        setActionFeedback({ tone: "success", text: "订正已保存。" });
      }
      return true;
    } catch (err) {
      if (savingRequestId.current === requestId) {
        setActionFeedback({
          tone: "error",
          text: err instanceof Error ? err.message : "保存订正失败，请重试。",
        });
      }
      return false;
    } finally {
      if (savingRequestId.current === requestId) {
        setSavingAction(null);
        setSavingMistakeId(null);
      }
    }
  }

  async function markMastered(mistake: ReviewMistake) {
    const requestId = ++savingRequestId.current;
    setSavingAction("mastered");
    setSavingMistakeId(mistake.id);
    setActionFeedback(null);
    try {
      const updated = await api.review.updateMistake(mistake.id, {
        mastered: true,
      });
      await updateMistake(mistake.id, updated);
      if (savingRequestId.current === requestId) {
        setActionFeedback({ tone: "success", text: "已标记为掌握。" });
      }
      return true;
    } catch (err) {
      if (savingRequestId.current === requestId) {
        setActionFeedback({
          tone: "error",
          text:
            err instanceof Error ? err.message : "更新掌握状态失败，请重试。",
        });
      }
      return false;
    } finally {
      if (savingRequestId.current === requestId) {
        setSavingAction(null);
        setSavingMistakeId(null);
      }
    }
  }

  async function cancelMastered(mistake: ReviewMistake) {
    const requestId = ++savingRequestId.current;
    setSavingAction("cancelMastered");
    setSavingMistakeId(mistake.id);
    setActionFeedback(null);
    try {
      const updated = await api.review.updateMistake(mistake.id, {
        mastered: false,
      });
      await updateMistake(mistake.id, updated);
      if (savingRequestId.current === requestId) {
        setActionFeedback({ tone: "success", text: "已恢复为待复习。" });
      }
    } catch (err) {
      if (savingRequestId.current === requestId) {
        setActionFeedback({
          tone: "error",
          text:
            err instanceof Error ? err.message : "更新掌握状态失败，请重试。",
        });
      }
    } finally {
      if (savingRequestId.current === requestId) {
        setSavingAction(null);
        setSavingMistakeId(null);
      }
    }
  }

  async function retestConcept(nextConcept: string) {
    setGenerating(true);
    setMode("quiz");
    try {
      const quiz = await api.quiz.generate(nextConcept, 0.3, 3);
      setQuestions(quiz.questions, quiz.topic);
    } finally {
      setGenerating(false);
    }
  }

  async function startDailyReview() {
    setStartingDailyReview(true);
    setActionFeedback(null);
    try {
      const session = await api.review.dailySession({ limit: 5 });
      setDailyMistakes(session.mistakes);
      if (session.mistakes.length === 0) {
        setActionFeedback({ tone: "success", text: "今天没有待复习的错题。" });
      }
    } catch (err) {
      setActionFeedback({
        tone: "error",
        text: err instanceof Error ? err.message : "今日复习准备失败，请重试。",
      });
    } finally {
      setStartingDailyReview(false);
    }
  }

  async function createSimilarQuiz(mistake: ReviewMistake) {
    setGenerating(true);
    setMode("quiz");
    try {
      const quiz = await api.review.similarQuiz(mistake.id);
      setQuestions(quiz.questions, quiz.topic);
    } finally {
      setGenerating(false);
    }
  }

  async function explainMistake(mistake: ReviewMistake) {
    setExplainingMistakeId(mistake.id);
    setActionFeedback(null);
    try {
      const result = await api.review.explainMistake(mistake.id);
      setMistakeData((current) => ({
        ...current,
        mistakes: current.mistakes.map((item) =>
          item.id === mistake.id
            ? { ...item, explanation: result.explanation }
            : item,
        ),
      }));
      setActionFeedback({ tone: "success", text: "错因分析已更新。" });
    } catch (err) {
      setActionFeedback({
        tone: "error",
        text: err instanceof Error ? err.message : "错因分析失败，请重试。",
      });
    } finally {
      setExplainingMistakeId(null);
    }
  }

  async function generateStudyPlan(payload: {
    exam_date: string;
    days_before_exam: number;
  }) {
    setStudyPlanLoading(true);
    setStudyPlanError(null);
    try {
      const result = await api.review.studyPlan(payload);
      setStudyPlan(result);
    } catch (err) {
      setStudyPlanError(
        err instanceof Error ? err.message : "复习计划生成失败，请重试。",
      );
    } finally {
      setStudyPlanLoading(false);
    }
  }

  async function exportMistakes(format: "markdown" | "csv") {
    setExportingFormat(format);
    setExportData(null);
    setExportFeedback(null);
    try {
      const result = await api.review.exportMistakes({ format });
      setExportData(result);
      setExportFeedback({
        tone: "success",
        text: `${format === "markdown" ? "Markdown" : "CSV"} 导出内容已准备好。`,
      });
    } catch (err) {
      setExportFeedback({
        tone: "error",
        text: err instanceof Error ? err.message : "错题导出失败，请重试。",
      });
    } finally {
      setExportingFormat(null);
    }
  }

  return (
    <div
      className={`review-workbench flex-1 overflow-y-auto ${styles.workbench}`}
    >
      <div className={styles.content}>
        <header className={styles.intro}>
          <div>
            <span className={styles.sectionLabel}>复习档案</span>
            <h2>错题复习</h2>
            <p>回看容易混淆的知识点，写下订正，再检验是否真正掌握。</p>
          </div>
          <span className={styles.introCount}>
            当前匹配 {mistakeData.total} 道错题
          </span>
        </header>
        <ReviewSummaryBar
          summary={mistakeData.summary}
          weakConceptCount={weakConcepts.length}
          averageAccuracy={averageAccuracy}
          loading={loading}
          startingDailyReview={startingDailyReview}
          onRefresh={loadReviewData}
          onStartDailyReview={startDailyReview}
          onOpenStudyPlan={() => {
            setStudyPlanError(null);
            setStudyPlanOpen(true);
          }}
        />

        {actionFeedback && (
          <p
            className="review-operation-feedback"
            data-tone={actionFeedback.tone}
            role={actionFeedback.tone === "error" ? "alert" : "status"}
          >
            {actionFeedback.text}
          </p>
        )}

        {dailyMistakes.length > 0 && (
          <DailyReviewFlow
            mistakes={dailyMistakes}
            savingAction={savingAction}
            savingMistakeId={savingMistakeId}
            onClose={() => setDailyMistakes([])}
            onSaveCorrection={saveCorrection}
            onMarkMastered={markMastered}
          />
        )}

        {error && (
          <div className="review-load-error" role="alert">
            <span>{error}</span>
            <button
              type="button"
              onClick={loadReviewData}
              className="review-secondary-button"
            >
              重试
            </button>
          </div>
        )}

        <div className={`review-layout ${styles.layout}`}>
          <div className={styles.navigationColumn}>
            <aside className={`review-filters-column ${styles.filtersColumn}`}>
              <ReviewFilters
                status={status}
                search={search}
                sort={sort}
                concepts={conceptOptions}
                concept={concept}
                onStatusChange={setStatus}
                onSearchChange={setSearch}
                onSortChange={setSort}
                onConceptChange={setConcept}
                onClear={() => {
                  setStatus("all");
                  setSearch("");
                  setConcept("");
                  setSort("priority");
                }}
              />
            </aside>
            <MistakeList
              mistakes={mistakeData.mistakes}
              selectedId={selectedMistake?.id ?? null}
              loading={loading}
              hasFilters={hasReviewFilters}
              onSelect={(mistake) => setSelectedId(mistake.id)}
              onRetestConcept={retestConcept}
            />
            <div className={styles.support}>
              <WeakConceptList
                concepts={weakConcepts}
                onRetest={retestConcept}
              />
              <ReviewExportPanel
                exportData={exportData}
                exportingFormat={exportingFormat}
                feedback={exportFeedback}
                onExport={exportMistakes}
              />
            </div>
          </div>

          <div className={styles.detailColumn}>
            <MistakeDetailPanel
              mistake={selectedMistake}
              savingAction={savingAction}
              savingMistakeId={savingMistakeId}
              explainingMistakeId={explainingMistakeId}
              onSaveCorrection={saveCorrection}
              onMarkMastered={markMastered}
              onCancelMastered={cancelMastered}
              onRetestConcept={retestConcept}
              onSimilarQuiz={createSimilarQuiz}
              onExplain={explainMistake}
            />
          </div>
        </div>
      </div>
      <StudyPlanDialog
        open={studyPlanOpen}
        loading={studyPlanLoading}
        plan={studyPlan}
        error={studyPlanError}
        onClose={() => setStudyPlanOpen(false)}
        onGenerate={generateStudyPlan}
      />
    </div>
  );
}
