import type { AdaptiveTaskData, ReviewMistake } from "@/types";

const prefix = "exam-review:";
const dateKey = prefix + "exam-date";
const taskKey = (id: string) => prefix + "task:" + id;

// A storage restriction must never turn a successful server write into a failed submission.
function save(key: string, value: string | null) {
  try {
    if (value === null) window.sessionStorage.removeItem(key);
    else window.sessionStorage.setItem(key, value);
  } catch {
    // The active flow can still use its in-memory state.
  }
}

export function saveExamDate(date: string) {
  save(dateKey, date);
}

export function readExamDate() {
  try {
    return window.sessionStorage.getItem(dateKey);
  } catch {
    return null;
  }
}

export function savePendingTask(id: string, task: AdaptiveTaskData | null) {
  save(taskKey(id), task ? JSON.stringify(task) : null);
}

export function pendingRetest(mistake: ReviewMistake) {
  const last = [...mistake.review_history]
    .reverse()
    .find((entry) => entry.state);
  return last?.state === "retest_ready" ? last : undefined;
}

// Review history has the current question ID and stem, but not its choices or excerpts.
export function readPendingTask(
  mistake: ReviewMistake,
): AdaptiveTaskData | null {
  const expectedId = pendingRetest(mistake)?.retest_question_id;
  if (!expectedId) return null;
  try {
    const value = window.sessionStorage.getItem(taskKey(mistake.id));
    if (!value) return null;
    const task: AdaptiveTaskData = JSON.parse(value);
    return task.mistake_id === mistake.id &&
      task.retest_question.id === expectedId
      ? task
      : null;
  } catch {
    return null;
  }
}

export function clearStudySession() {
  try {
    for (const key of Object.keys(window.sessionStorage)) {
      if (key === dateKey || key.startsWith(prefix + "task:")) save(key, null);
    }
  } catch {
    // No storage access.
  }
}
