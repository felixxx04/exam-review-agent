"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import type { StudyPlanData } from "@/types";
import styles from "./review-workbench.module.css";

interface StudyPlanDialogProps {
  open: boolean;
  loading: boolean;
  plan: StudyPlanData | null;
  error: string | null;
  onClose: () => void;
  initialExamDate?: string | null;
  onGenerate: (payload: {
    exam_date: string;
    days_before_exam: number;
  }) => void;
}

function formatLocalDate(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function defaultExamDate() {
  const date = new Date();
  date.setDate(date.getDate() + 7);
  return formatLocalDate(date);
}

export function StudyPlanDialog({
  open,
  loading,
  plan,
  error,
  onClose,
  initialExamDate,
  onGenerate,
}: StudyPlanDialogProps) {
  const [examDate, setExamDate] = useState(
    () => initialExamDate || defaultExamDate(),
  );
  const [days, setDays] = useState(7);
  const openerRef = useRef<HTMLElement | null>(null);
  const dateInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (initialExamDate) setExamDate(initialExamDate);
  }, [initialExamDate]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;
    onGenerate({ exam_date: examDate, days_before_exam: days });
  }

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <Dialog.Portal>
        <div className={styles.portalScope}>
          <Dialog.Overlay className="study-plan-dialog-scrim fixed inset-0" />
          <Dialog.Content
            asChild
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              openerRef.current =
                document.activeElement instanceof HTMLElement
                  ? document.activeElement
                  : null;
              dateInputRef.current?.focus();
            }}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              openerRef.current?.focus();
            }}
          >
            <section
              className="study-plan-dialog-panel fixed left-1/2 top-1/2 w-full max-w-xl -translate-x-1/2 -translate-y-1/2 space-y-4 p-5"
              style={{
                width: "min(36rem, calc(100vw - 2rem))",
                maxHeight: "calc(100vh - 2rem)",
                overflowY: "auto",
              }}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <Dialog.Title asChild>
                    <h2
                      className="text-base font-semibold"
                      style={{ color: "var(--color-ink)" }}
                    >
                      生成复习计划
                    </h2>
                  </Dialog.Title>
                  <Dialog.Description asChild>
                    <p
                      className="text-sm"
                      style={{ color: "var(--color-muted)" }}
                    >
                      根据当前薄弱知识点安排每日复习任务。
                    </p>
                  </Dialog.Description>
                </div>
                <Dialog.Close asChild>
                  <button type="button" className="review-icon-button text-sm">
                    关闭
                  </button>
                </Dialog.Close>
              </div>

              <form className="space-y-4" onSubmit={handleSubmit}>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label
                    className="block text-sm"
                    style={{ color: "var(--color-ink)" }}
                  >
                    考试日期
                    <input
                      ref={dateInputRef}
                      type="date"
                      required
                      min={formatLocalDate(new Date())}
                      value={examDate}
                      onChange={(event) => setExamDate(event.target.value)}
                      className="study-plan-dialog-input mt-2 w-full px-3 py-2"
                    />
                  </label>
                  <label
                    className="block text-sm"
                    style={{ color: "var(--color-ink)" }}
                  >
                    复习天数
                    <input
                      type="number"
                      required
                      min={1}
                      max={30}
                      value={days}
                      onChange={(event) => setDays(Number(event.target.value))}
                      className="study-plan-dialog-input mt-2 w-full px-3 py-2"
                    />
                  </label>
                </div>

                {error ? (
                  <div
                    role="alert"
                    className="study-plan-dialog-error text-sm"
                    style={{ color: "var(--study-red)" }}
                  >
                    {error}
                  </div>
                ) : null}

                <button
                  type="submit"
                  disabled={loading}
                  aria-busy={loading}
                  className="review-primary-button px-3 py-2 text-sm font-medium"
                >
                  {loading ? "处理中…" : "确认生成"}
                </button>
              </form>

              {plan && (
                <div className="space-y-3">
                  {plan.message && (
                    <p
                      className="text-sm"
                      style={{ color: "var(--color-muted)" }}
                    >
                      {plan.message}
                    </p>
                  )}
                  {plan.plan.map((day) => (
                    <article key={day.day} className="study-plan-day-card p-3">
                      <h3
                        className="text-sm font-semibold"
                        style={{ color: "var(--color-ink)" }}
                      >
                        第 {day.day} 天
                      </h3>
                      <p
                        className="mt-1 text-xs"
                        style={{ color: "var(--color-muted)" }}
                      >
                        {day.topics.join("、") || "综合复习"}
                      </p>
                      <ul
                        className="mt-2 space-y-1 text-sm"
                        style={{ color: "var(--color-ink)" }}
                      >
                        {day.tasks.map((task) => (
                          <li key={task}>{task}</li>
                        ))}
                      </ul>
                    </article>
                  ))}
                </div>
              )}
            </section>
          </Dialog.Content>
        </div>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
