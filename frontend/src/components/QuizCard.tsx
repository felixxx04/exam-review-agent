"use client";

import { useQuizStore } from "@/stores/quizStore";
import { useChatStore } from "@/stores/chatStore";
import { api } from "@/lib/api";
import { getQuizOptionState } from "@/lib/quizOptionState";
import { AdaptiveStudyFlow } from "@/components/AdaptiveStudyFlow";
import {
  CheckCircle2,
  XCircle,
  ChevronRight,
  ChevronLeft,
  BookOpen,
  Check,
  ArrowRight,
  BarChart3,
  RotateCcw,
} from "lucide-react";
import { useState } from "react";
import type { CSSProperties } from "react";
import type { Material, ScoreResult } from "@/types";

export function QuizCard({ materials = [] }: { materials?: Material[] }) {
  const {
    questions,
    kind,
    currentIndex,
    answers,
    scores,
    nextQuestion,
    prevQuestion,
    restartQuiz,
    answerQuestion,
    recordScore,
  } = useQuizStore();
  const { mode, setMode } = useChatStore();
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  if (kind === "diagnostic" && questions.length > 0) {
    return (
      <AdaptiveStudyFlow
        key={questions[currentIndex].id}
        materials={materials}
      />
    );
  }

  if (mode !== "quiz") return null;

  if (questions.length === 0) {
    return (
      <div className="quiz-empty-state flex-1">
        <div className="quiz-empty-mark" aria-hidden="true">
          <BookOpen size={22} strokeWidth={1.7} />
        </div>
        <span className="quiz-eyebrow">章节练习</span>
        <h2>还没有生成练习题</h2>
        <p>选择课程资料和考试日期，开始一轮有课件依据的诊断。</p>
        <div className="quiz-empty-note">
          <span>单选题</span>
          <span>即时反馈</span>
          <span>错题留存</span>
        </div>
        <button
          type="button"
          className="quiz-empty-action"
          onClick={() => setMode("home")}
        >
          去生成诊断卷
          <ArrowRight size={16} aria-hidden="true" />
        </button>
      </div>
    );
  }

  const q = questions[currentIndex];
  const selected = answers[q.id];
  const score = scores[q.id];
  const isSubmitted = score !== undefined;
  const completedCount = questions.reduce(
    (count, question) => count + (scores[question.id] ? 1 : 0),
    0,
  );
  const correctCount = questions.reduce(
    (count, question) => count + (scores[question.id]?.is_correct ? 1 : 0),
    0,
  );
  const isQuizComplete = completedCount === questions.length;
  const progress = ((currentIndex + 1) / questions.length) * 100;

  const handleSubmit = async () => {
    if (!selected || submitting) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const result: ScoreResult = await api.quiz.submit({
        questionId: q.id,
        correctAnswer: q.correct,
        studentAnswer: selected,
        questionType: q.question_type,
        concept: q.topic,
        topic: q.topic,
        questionText: q.question,
        explanation: q.explanation ?? "",
        sourceChunkIds: q.source_chunk_ids,
        sourceMaterial: null,
      });
      answerQuestion(q.id, selected);
      recordScore(q.id, result);
    } catch (reason) {
      setSubmitError(
        reason instanceof Error ? reason.message : "提交失败，请重试",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleRestart = () => {
    setSubmitError(null);
    restartQuiz();
  };

  return (
    <div className="quiz-workspace flex-1 overflow-y-auto px-5 py-4">
      <div className="quiz-shell mx-auto">
        <div className="quiz-progress-head">
          <div>
            <span className="quiz-eyebrow">章节练习</span>
            <div className="quiz-progress-copy">
              <strong>练习进度</strong>
              <span>
                第 {currentIndex + 1} 题 <em>/ {questions.length}</em>
              </span>
            </div>
          </div>
          <span className="quiz-topic">{q.topic || "综合练习"}</span>
        </div>

        <div
          className="quiz-progress-track"
          role="progressbar"
          aria-label="测验进度"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress)}
        >
          <div
            className="quiz-progress-fill"
            style={{
              transform: `scaleX(${progress / 100})`,
            }}
          />
        </div>

        <article
          key={q.id}
          className="quiz-question-card"
          data-submitted={isSubmitted}
        >
          <div className="quiz-question-meta">
            <span className="quiz-question-number">Q{currentIndex + 1}</span>
            <span className="quiz-question-type">
              {q.question_type === "multiple_choice" ? "单选题" : "填空题"}
            </span>
          </div>
          <h2 id={`quiz-question-${q.id}`} className="quiz-question-title">
            {q.question}
          </h2>
          {q.question_type === "multiple_choice" ? (
            <p className="quiz-question-hint">选择一个最符合题意的答案</p>
          ) : null}

          {q.question_type === "multiple_choice" && q.options && (
            <div className="quiz-options" role="group" aria-label="答案选项">
              {q.options.map((opt, i) => {
                const optionState = getQuizOptionState({
                  option: opt,
                  selected,
                  correct: q.correct,
                  isSubmitted,
                });
                const optionLabel = opt.replace(/^[A-Za-z][.)]\s*/, "");

                return (
                  <button
                    key={i}
                    onClick={() =>
                      !isSubmitted && answerQuestion(q.id, optionState.letter)
                    }
                    disabled={isSubmitted || submitting}
                    className="quiz-option"
                    data-selected={optionState.isSelected}
                    data-correct={optionState.isCorrect}
                    data-wrong={optionState.isWrong}
                    aria-label={`${optionState.letter}. ${optionLabel}`}
                    aria-pressed={optionState.isSelected}
                    style={
                      {
                        "--quiz-option-bg": optionState.background,
                        "--quiz-option-border": optionState.border,
                        "--quiz-option-color": optionState.textColor,
                      } as CSSProperties
                    }
                  >
                    <span className="quiz-option-content">
                      <span className="quiz-option-mark" aria-hidden="true">
                        {optionState.letter}
                      </span>
                      <span className="quiz-option-label">{optionLabel}</span>
                    </span>
                    <span className="quiz-option-result" aria-hidden="true">
                      {optionState.isCorrect && (
                        <CheckCircle2
                          size={16}
                          style={{ color: "var(--color-success)" }}
                        />
                      )}
                      {optionState.isWrong && (
                        <XCircle
                          size={16}
                          style={{ color: "var(--color-error)" }}
                        />
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {q.question_type === "fill_blank" && (
            <label className="adaptive-fill-answer">
              <span>你的答案</span>
              <input
                value={selected ?? ""}
                disabled={isSubmitted || submitting}
                onChange={(event) => answerQuestion(q.id, event.target.value)}
              />
            </label>
          )}
          {isSubmitted && (
            <div
              className="quiz-feedback"
              data-correct={score?.is_correct ? "true" : "false"}
              role="status"
              aria-live="polite"
            >
              <div className="quiz-feedback-heading">
                {score?.is_correct ? (
                  <CheckCircle2 size={18} aria-hidden="true" />
                ) : (
                  <XCircle size={18} aria-hidden="true" />
                )}
                <strong>{score?.is_correct ? "回答正确" : "再看一遍"}</strong>
              </div>
              {score?.feedback || q.explanation ? (
                <p>{score?.feedback || q.explanation}</p>
              ) : null}
            </div>
          )}

          {!isSubmitted && selected?.trim() && (
            <div className="quiz-submit-row">
              <span className="quiz-submit-hint">提交后会立即显示答案解析</span>
              <button
                onClick={handleSubmit}
                disabled={submitting}
                className="quiz-submit-button"
              >
                {submitting ? (
                  "正在提交…"
                ) : (
                  <>
                    <Check size={16} aria-hidden="true" />
                    提交答案
                  </>
                )}
              </button>
            </div>
          )}
          {submitError ? (
            <p className="quiz-submit-error mt-3" role="alert">
              {submitError}
            </p>
          ) : null}

          {isQuizComplete && (
            <section className="quiz-completion" aria-label="测验完成">
              <div className="quiz-completion-heading">
                <span className="quiz-completion-icon" aria-hidden="true">
                  <CheckCircle2 size={18} />
                </span>
                <div>
                  <strong>本组练习已完成</strong>
                  <p>复习结果已经记录，可以继续巩固薄弱知识点。</p>
                </div>
              </div>
              <div className="quiz-completion-score">
                <span>本次得分</span>
                <strong>
                  {correctCount} <em>/ {questions.length}</em>
                </strong>
              </div>
              <div className="quiz-completion-actions">
                <button
                  type="button"
                  className="quiz-nav-button"
                  onClick={() => setMode("review")}
                >
                  <BarChart3 size={16} aria-hidden="true" />
                  查看错题复习
                </button>
                <button
                  type="button"
                  className="quiz-submit-button"
                  onClick={handleRestart}
                >
                  <RotateCcw size={16} aria-hidden="true" />
                  再做一遍
                </button>
              </div>
            </section>
          )}
        </article>

        <div className="quiz-navigation">
          <button
            onClick={prevQuestion}
            disabled={currentIndex === 0}
            className="quiz-nav-button"
            aria-label="上一题"
          >
            <ChevronLeft size={16} /> 上一题
          </button>
          <button
            onClick={nextQuestion}
            disabled={currentIndex === questions.length - 1}
            className="quiz-nav-button"
            aria-label="下一题"
          >
            下一题
            <ChevronRight size={16} />
          </button>
        </div>
      </div>
    </div>
  );
}
