"use client";

import { useState } from "react";
import {
  ArrowRight,
  BookOpenCheck,
  Check,
  CheckCircle2,
  ChevronRight,
  LoaderCircle,
  RotateCcw,
  XCircle,
} from "lucide-react";
import { EvidencePanel } from "./EvidencePanel";
import { RollingNumber } from "./RollingNumber";
import { useAdaptiveStore } from "@/stores/adaptiveStore";
import {
  pendingRetest,
  readPendingTask,
  savePendingTask,
} from "@/lib/studySession";
import { api } from "@/lib/api";
import { useChatStore } from "@/stores/chatStore";
import { useQuizStore } from "@/stores/quizStore";
import type {
  AdaptiveTaskData,
  ErrorCauseCategory,
  QuizCitation,
  QuizQuestion,
  ReviewMistake,
  Material,
} from "@/types";
import { getQuizOptionState } from "@/lib/quizOptionState";
import type { CSSProperties } from "react";

const errorCauseOptions: ErrorCauseCategory[] = [
  "概念混淆",
  "步骤错误",
  "记忆遗漏",
  "题意误读",
];

function StudySteps({ current }: { current: number }) {
  return (
    <nav className="adaptive-flow-steps" aria-label="复习流程">
      {["诊断", "定向复习", "复测"].map((label, index) => (
        <div
          className="adaptive-flow-step"
          key={label}
          aria-current={current === index ? "step" : undefined}
          data-complete={current > index}
        >
          <span>
            {current > index ? (
              <Check size={13} aria-hidden="true" />
            ) : (
              index + 1
            )}
          </span>
          <strong>{label}</strong>
          {index < 2 && <ArrowRight size={16} aria-hidden="true" />}
        </div>
      ))}
    </nav>
  );
}

function answerLabel(question: QuizQuestion, value: string) {
  return (
    question.options?.find((option) => option.charAt(0) === value) ?? value
  );
}

function DiagnosticProgress({
  answered,
  total,
}: {
  answered: number;
  total: number;
}) {
  const percent = (answered / total) * 100;
  return (
    <div
      className="diagnostic-progress"
      role="progressbar"
      aria-label="诊断进度"
      aria-valuemin={0}
      aria-valuenow={answered}
      aria-valuemax={total}
      aria-valuetext={`已答 ${answered} / ${total} 题`}
    >
      <svg viewBox="0 0 56 56" aria-hidden="true">
        <circle cx="28" cy="28" r="25" />
        <circle
          cx="28"
          cy="28"
          r="25"
          pathLength="100"
          strokeDasharray="100"
          strokeDashoffset={100 - percent}
        />
      </svg>
      <span aria-hidden="true">
        <RollingNumber value={Math.round(percent)} />%
      </span>
    </div>
  );
}

export function AdaptiveStudyFlow({ materials }: { materials: Material[] }) {
  const {
    questions,
    diagnostic,
    completed,
    finishDiagnostic,
    currentIndex,
    answers,
    scores,
    answerQuestion,
    recordScore,
    nextQuestion,
  } = useQuizStore();
  const setMode = useChatStore((state) => state.setMode);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const question = questions[currentIndex];
  const selected = answers[question.id];
  const score = scores[question.id];
  const topic = question.knowledge_point ?? question.topic;
  const last = currentIndex === questions.length - 1;
  const advance = last ? finishDiagnostic : nextQuestion;
  const nextLabel = last ? "完成诊断" : "继续诊断";
  const courseMaterials = diagnostic
    ? materials.filter((m) => m.course_id === diagnostic.courseId)
    : materials;

  async function submitDiagnosticAnswer() {
    if (!selected?.trim() || submitting || score) return;
    setSubmitting(true);
    setMessage(null);
    try {
      const result = await api.quiz.submit({
        questionId: question.id,
        courseId: diagnostic?.courseId,
        correctAnswer: question.correct,
        studentAnswer: selected.trim(),
        questionType: question.question_type,
        concept: topic,
        topic: question.topic,
        questionText: question.question,
        explanation: question.explanation ?? "",
        sourceChunkIds: question.source_chunk_ids,
        sourceMaterial: question.citations?.[0]?.source ?? null,
      });
      if (useQuizStore.getState().questions === questions)
        recordScore(question.id, result);
    } catch (reason) {
      setMessage(
        reason instanceof Error ? reason.message : "提交失败，请重试。",
      );
    } finally {
      setSubmitting(false);
    }
  }

  if (completed) {
    const wrong = questions.filter(
      (q) => scores[q.id]?.mistake_recorded,
    ).length;
    return (
      <div className="adaptive-flow-complete" role="status">
        <BookOpenCheck size={25} aria-hidden="true" />
        <span className="adaptive-flow-eyebrow">本轮诊断已完成</span>
        <h2>诊断记录已保存</h2>
        <p>
          共完成 {questions.length} 道诊断题，记录了 {wrong} 道错题。
        </p>
        <button
          type="button"
          className="adaptive-flow-primary"
          onClick={() => setMode("review")}
        >
          查看错题与复习记录 <ArrowRight size={16} aria-hidden="true" />
        </button>
      </div>
    );
  }

  if (score && !score.is_correct && score.mistake_id) {
    return (
      <MistakeStudy
        key={score.mistake_id}
        item={{
          id: score.mistake_id,
          concept: topic,
          question_text: question.question,
          wrong_answer: answerLabel(question, selected),
          correct_answer: answerLabel(question, question.correct),
          explanation: question.explanation ?? score.feedback,
          error_cause_category: score.possible_error_cause?.category ?? null,
          error_cause_label: score.possible_error_cause?.label ?? null,
        }}
        citations={question.citations}
        materials={courseMaterials}
        onExit={advance}
        exitLabel={nextLabel}
      />
    );
  }

  return (
    <div className="adaptive-flow-page">
      <StudySteps current={0} />
      <div className="adaptive-flow-columns">
        <section className="adaptive-flow-main">
          <div className="adaptive-flow-heading">
            <DiagnosticProgress
              answered={currentIndex + (score ? 1 : 0)}
              total={questions.length}
            />
            <span className="adaptive-flow-eyebrow">诊断卷 · {topic}</span>
            <h2>
              第 {currentIndex + 1} 题 <small>/ {questions.length}</small>
            </h2>
            {!!diagnostic?.uncovered.length && (
              <p className="adaptive-flow-notice" role="status">
                以下知识点缺少可核验的题目，未纳入诊断。
                {diagnostic.uncovered.join("、")}
              </p>
            )}
          </div>
          <QuestionBlock
            question={question}
            selected={selected}
            submitted={!!score}
            busy={submitting}
            onSelect={(answer) => answerQuestion(question.id, answer)}
          />
          {score ? (
            <>
              <div
                className="adaptive-flow-result"
                data-correct={score.is_correct}
                role="status"
              >
                {score.is_correct ? (
                  <CheckCircle2 size={18} aria-hidden="true" />
                ) : (
                  <XCircle size={18} aria-hidden="true" />
                )}
                <div>
                  <strong>
                    {score.is_correct
                      ? "诊断回答正确"
                      : "回答有误，暂未取得错题记录"}
                  </strong>
                  <p>{question.explanation || score.feedback}</p>
                </div>
              </div>
              <button
                type="button"
                className="adaptive-flow-primary"
                onClick={advance}
              >
                {nextLabel} <ChevronRight size={15} aria-hidden="true" />
              </button>
            </>
          ) : (
            <button
              type="button"
              className="adaptive-flow-primary"
              onClick={submitDiagnosticAnswer}
              aria-busy={submitting}
              disabled={submitting || !selected?.trim()}
            >
              {submitting ? (
                <LoaderCircle
                  size={16}
                  className="animate-spin"
                  aria-hidden="true"
                />
              ) : (
                <Check size={16} aria-hidden="true" />
              )}
              {submitting ? "正在提交…" : "提交诊断答案"}
            </button>
          )}
          {message && (
            <p className="adaptive-flow-message" role="alert">
              {message}
            </p>
          )}
        </section>
        <EvidencePanel
          topic={topic}
          citations={question.citations ?? []}
          materials={courseMaterials}
        />
      </div>
    </div>
  );
}

type StudyItem = Pick<
  ReviewMistake,
  | "id"
  | "concept"
  | "question_text"
  | "wrong_answer"
  | "correct_answer"
  | "explanation"
  | "error_cause_category"
  | "error_cause_label"
>;

interface MistakeStudyProps {
  item: StudyItem;
  review?: ReviewMistake;
  citations?: QuizCitation[];
  materials: Material[];
  exitLabel: string;
  onExit: () => void;
}

export function MistakeStudy({
  item,
  review,
  citations = [],
  materials,
  exitLabel,
  onExit,
}: MistakeStudyProps) {
  const progress = useAdaptiveStore((s) => s.progress[item.id]);
  const update = useAdaptiveStore((s) => s.update);
  const [restored] = useState(() => review && readPendingTask(review));
  const [draft, setDraft] = useState<ErrorCauseCategory | "">("");
  const task = progress?.task ?? restored;
  const question = task?.retest_question;
  const result = progress?.result;
  const testing = progress?.testing;
  const busy = progress?.pending;
  const cause = progress?.cause ?? item.error_cause_category;
  const changed = !!draft && draft !== cause;
  const passed =
    result?.is_correct &&
    result.state === "mastered" &&
    result.mastery_updated &&
    result.mistake.status === "mastered";
  const pendingElsewhere = !task && review && pendingRetest(review);

  async function run(action: "save" | "task" | "retest") {
    if (busy) return;
    update(item.id, { pending: action, error: undefined });
    // Signing out clears the shared progress, even if a request is still in flight.
    const active = () =>
      useAdaptiveStore.getState().progress[item.id]?.pending === action;
    try {
      if (action === "retest") {
        const answer = progress?.answer?.trim();
        if (!question || !answer) return;
        const outcome = await api.review.retest(item.id, {
          question_id: question.id,
          student_answer: answer,
        });
        if (!active()) return;
        if (
          outcome.mistake_id !== item.id ||
          outcome.question_id !== question.id ||
          outcome.mistake.id !== item.id
        ) {
          throw new Error("复测记录与当前题目不一致，请刷新错题记录。");
        }
        savePendingTask(item.id, null);
        update(item.id, { result: outcome });
        return;
      }
      if (changed) {
        const saved = await api.review.updateMistake(item.id, {
          error_cause_category: draft,
        });
        if (!active()) return;
        update(item.id, { cause: saved.error_cause_category ?? draft });
        setDraft("");
      }
      if (action === "task") {
        const next = await api.review.adaptiveTask(item.id);
        if (!active()) return;
        if (next.mistake_id !== item.id || next.state !== "retest_ready") {
          throw new Error("未取得当前错题的复习任务，请重试。");
        }
        savePendingTask(item.id, next);
        update(item.id, {
          task: next,
          result: undefined,
          testing: false,
          answer: "",
        });
      }
    } catch (reason) {
      if (!active()) return;
      update(item.id, {
        error: reason instanceof Error ? reason.message : "操作失败，请重试。",
      });
    } finally {
      if (active()) update(item.id, { pending: undefined });
    }
  }

  const topic = task?.task.knowledge_point ?? item.concept;
  return (
    <div className="adaptive-flow-page">
      <StudySteps current={testing ? 2 : task ? 1 : 0} />
      <div className="adaptive-flow-columns">
        <section className="adaptive-flow-main">
          {!task && (
            <section className="adaptive-cause-panel">
              <span className="adaptive-flow-eyebrow">
                {review ? "错题回顾" : "诊断答错"} · {topic}
              </span>
              <h2>可能错因</h2>
              <p className="adaptive-cause-note">
                这是对本次作答的推测，可以按实际情况修正。
              </p>
              <div className="adaptive-cause-answer">
                <h3>{item.question_text}</h3>
                <p>
                  <strong>你的作答</strong>
                  {item.wrong_answer || "未记录"}
                </p>
                <p>
                  <strong>参考答案</strong>
                  {item.correct_answer || "未记录"}
                </p>
                {item.explanation && <p>{item.explanation}</p>}
              </div>
              {pendingElsewhere ? (
                <p role="alert">
                  这道错题已有待复测的新题，请回到生成任务的标签页继续。当前记录缺少完整题目。
                </p>
              ) : (
                <>
                  <label className="adaptive-cause-select">
                    <span>可能原因</span>
                    <select
                      disabled={!!busy}
                      value={draft || cause || ""}
                      onChange={(event) =>
                        setDraft(event.target.value as ErrorCauseCategory)
                      }
                    >
                      {!cause && (
                        <option value="" disabled>
                          尚未归类
                        </option>
                      )}
                      {errorCauseOptions.map((option) => (
                        <option key={option} value={option}>
                          {option}
                        </option>
                      ))}
                    </select>
                  </label>
                  {!changed &&
                    (progress?.cause ||
                      item.error_cause_label === "学生已修正") && (
                      <p role="status">可能错因已修正并保存。</p>
                    )}
                  <div className="adaptive-flow-button-row">
                    <button
                      type="button"
                      className="adaptive-flow-secondary"
                      onClick={() => run("save")}
                      disabled={!!busy || !changed}
                    >
                      {busy === "save" ? "保存中…" : "修正可能错因"}
                    </button>
                    <button
                      type="button"
                      className="adaptive-flow-primary"
                      onClick={() => run("task")}
                      disabled={!!busy}
                    >
                      {busy === "task"
                        ? "正在准备…"
                        : changed
                          ? "保存并开始定向复习"
                          : "开始定向复习"}{" "}
                      <ArrowRight size={16} aria-hidden="true" />
                    </button>
                  </div>
                </>
              )}
            </section>
          )}
          {task && !testing && (
            <section className="adaptive-task-panel">
              <span className="adaptive-flow-eyebrow">定向复习 · {topic}</span>
              <h2>当前复习任务</h2>
              <p className="adaptive-task-action">{task.task.action}</p>
              <p className="adaptive-task-meta">
                可能错因 · {task.task.error_cause_category}
              </p>
              <button
                type="button"
                className="adaptive-flow-primary"
                onClick={() => update(item.id, { testing: true, task })}
              >
                完成后开始新题复测 <ArrowRight size={16} aria-hidden="true" />
              </button>
            </section>
          )}
          {testing && question && (
            <section className="adaptive-retest-panel">
              <span className="adaptive-flow-eyebrow">新题复测 · {topic}</span>
              <h2>回答一道不同的新题</h2>
              <QuestionBlock
                question={question}
                selected={progress.answer}
                submitted={!!result}
                busy={!!busy}
                onSelect={(answer) => update(item.id, { answer })}
              />
              {result ? (
                <>
                  <div
                    className="adaptive-flow-result"
                    data-correct={!!passed}
                    role="status"
                  >
                    {passed ? (
                      <CheckCircle2 size={18} aria-hidden="true" />
                    ) : (
                      <XCircle size={18} aria-hidden="true" />
                    )}
                    <div>
                      <strong>
                        {passed
                          ? "复测通过 · 已掌握"
                          : result.is_correct
                            ? "回答正确，状态尚未确认"
                            : "复测未通过 · 仍待复习"}
                      </strong>
                      {!result.is_correct && (
                        <p>参考答案 · {question.correct}</p>
                      )}
                      <p>{question.explanation}</p>
                    </div>
                  </div>
                  {!result.is_correct && (
                    <button
                      type="button"
                      className="adaptive-flow-primary"
                      onClick={() => run("task")}
                      disabled={!!busy}
                    >
                      <RotateCcw size={15} aria-hidden="true" />
                      {busy === "task" ? "正在准备…" : "继续定向复习"}
                    </button>
                  )}
                </>
              ) : (
                <div className="adaptive-flow-button-row">
                  <button
                    type="button"
                    className="adaptive-flow-secondary"
                    disabled={!!busy}
                    onClick={() => update(item.id, { testing: false })}
                  >
                    回看任务
                  </button>
                  <button
                    type="button"
                    className="adaptive-flow-primary"
                    onClick={() => run("retest")}
                    disabled={!!busy || !progress.answer?.trim()}
                  >
                    <Check size={16} aria-hidden="true" />
                    {busy ? "正在判定…" : "提交复测答案"}
                  </button>
                </div>
              )}
            </section>
          )}
          {progress?.error && (
            <p className="adaptive-flow-message" role="alert">
              {progress.error}
            </p>
          )}
          {(review || !task || result) && (
            <button
              type="button"
              className={
                passed ? "adaptive-flow-primary" : "adaptive-flow-exit"
              }
              onClick={onExit}
              disabled={!!busy}
            >
              {!review && !passed ? "稍后复习，" : ""}
              {exitLabel} <ChevronRight size={15} aria-hidden="true" />
            </button>
          )}
        </section>
        <EvidencePanel
          key={testing ? "retest" : task ? "task" : "cause"}
          topic={topic}
          materials={materials}
          source={review?.source_material}
          evidence={testing ? undefined : task?.task.evidence}
          citations={
            testing
              ? (question?.citations ?? [])
              : task
                ? [...citations, ...(question?.citations ?? [])]
                : citations
          }
        />
      </div>
    </div>
  );
}

function QuestionBlock({
  question,
  selected,
  submitted,
  busy,
  onSelect,
}: {
  question: QuizQuestion | AdaptiveTaskData["retest_question"];
  selected?: string;
  submitted: boolean;
  busy: boolean;
  onSelect: (answer: string) => void;
}) {
  return (
    <article className="adaptive-question-card" data-submitted={submitted}>
      <h3>{question.question}</h3>
      {question.question_type === "multiple_choice" &&
      question.options?.length ? (
        <div
          className="adaptive-question-options"
          role="group"
          aria-label="答案选项"
        >
          {question.options.map((option, index) => {
            const state = getQuizOptionState({
              option,
              selected,
              correct: question.correct.trim().toUpperCase(),
              isSubmitted: submitted,
            });
            const label = option.replace(/^[A-Za-z][.)]\s*/, "");
            return (
              <button
                key={`${question.id}-${index}`}
                type="button"
                onClick={() => !submitted && onSelect(state.letter)}
                disabled={submitted || busy}
                aria-label={`${state.letter}. ${label}`}
                aria-pressed={state.isSelected}
                data-selected={state.isSelected}
                data-correct={state.isCorrect}
                data-wrong={state.isWrong}
                style={
                  {
                    "--quiz-option-bg": state.background,
                    "--quiz-option-border": state.border,
                    "--quiz-option-color": state.textColor,
                  } as CSSProperties
                }
              >
                <span className="adaptive-option-letter">{state.letter}</span>
                <span>{label}</span>
                {state.isCorrect && (
                  <CheckCircle2 size={16} aria-hidden="true" />
                )}
                {state.isWrong && <XCircle size={16} aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      ) : (
        <label className="adaptive-fill-answer">
          <span>你的答案</span>
          <input
            value={selected ?? ""}
            disabled={submitted || busy}
            onChange={(event) => onSelect(event.target.value)}
          />
        </label>
      )}
    </article>
  );
}
