import { describe, it, expect, beforeEach, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ReviewWorkbench } from "@/components/review/ReviewWorkbench";
import { api } from "@/lib/api";
import { useAdaptiveStore } from "@/stores/adaptiveStore";
import { savePendingTask } from "@/lib/studySession";
import { useChatStore } from "@/stores/chatStore";
import { useQuizStore } from "@/stores/quizStore";
import type { MistakeListData, ReviewMistake, WeakConcept } from "@/types";

vi.mock("@/lib/api", () => ({
  api: {
    review: {
      weakPoints: vi.fn(),
      mistakes: vi.fn(),
      updateMistake: vi.fn(),
      dailySession: vi.fn(),
      adaptiveTask: vi.fn(),
      retest: vi.fn(),
      similarQuiz: vi.fn(),
      explainMistake: vi.fn(),
      studyPlan: vi.fn(),
      exportMistakes: vi.fn(),
    },
    quiz: {
      generate: vi.fn(),
    },
  },
}));

const weakConcepts: WeakConcept[] = [
  {
    concept: "特征值",
    topic: "线性代数",
    accuracy: 0,
    attempt_count: 2,
  },
];

const mistakes: ReviewMistake[] = [
  {
    id: "m1",
    error_cause_category: "概念混淆",
    error_cause_label: "可能原因",
    question_id: "q1",
    question_text: "矩阵 A 的特征值定义是什么？",
    question_type: "multiple_choice",
    concept: "特征值",
    topic: "线性代数",
    wrong_answer: "A",
    correct_answer: "B",
    explanation: "特征值满足 Ax = λx。",
    source_material: "linear.pdf",
    source_chunk_ids: ["chunk-1"],
    status: "unreviewed",
    attempt_count: 2,
    last_wrong_at: "2026-07-06T10:00:00+00:00",
    correction_note: "",
    mastered_at: null,
    next_review_at: null,
    review_history: [{ event: "corrected", at: "2026-07-06T10:20:00+00:00" }],
  },
];

const secondMistake: ReviewMistake = {
  ...mistakes[0],
  id: "m2",
  question_id: "q2",
  question_text: "矩阵 B 的迹是什么？",
  concept: "矩阵的迹",
  wrong_answer: "所有元素之和",
  correct_answer: "主对角线元素之和",
  explanation: "迹等于主对角线元素之和。",
  review_history: [],
};

const mistakeList: MistakeListData = {
  mistakes,
  total: 1,
  summary: {
    total_count: 1,
    pending_count: 1,
    mastered_count: 0,
    corrected_count: 0,
    needs_requiz_count: 0,
  },
};

const twoMistakeList: MistakeListData = {
  ...mistakeList,
  mistakes: [mistakes[0], secondMistake],
  total: 2,
  summary: { ...mistakeList.summary, total_count: 2, pending_count: 2 },
};

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });

  return { promise, resolve };
}

async function findDailyReviewProgress(current: number, total: number) {
  const flow = await screen.findByRole("region", { name: "今日复习" });
  expect(
    within(flow).getByRole("heading", { name: "今日复习" }),
  ).toBeInTheDocument();
  expect(
    within(flow).getByRole("progressbar", { name: "今日复习进度" }),
  ).toHaveAttribute("aria-valuenow", String(current));
  expect(
    within(flow).getByRole("progressbar", { name: "今日复习进度" }),
  ).toHaveAttribute("aria-valuemax", String(total));
  return flow;
}

describe("ReviewWorkbench", () => {
  beforeEach(() => {
    useAdaptiveStore.setState({ progress: {} });
    window.sessionStorage.clear();
    useChatStore.setState({ mode: "review" });
    useQuizStore.setState({
      questions: [],
      currentIndex: 0,
      answers: {},
      scores: {},
      isGenerating: false,
      topic: "",
    });
    vi.mocked(api.review.adaptiveTask).mockReset();
    vi.mocked(api.review.retest).mockReset();
    vi.mocked(api.review.weakPoints).mockReset();
    vi.mocked(api.review.mistakes).mockReset();
    vi.mocked(api.review.updateMistake).mockReset();
    vi.mocked(api.review.dailySession).mockReset();
    vi.mocked(api.review.similarQuiz).mockReset();
    vi.mocked(api.review.explainMistake).mockReset();
    vi.mocked(api.review.studyPlan).mockReset();
    vi.mocked(api.review.exportMistakes).mockReset();
    vi.mocked(api.quiz.generate).mockReset();
    vi.mocked(api.review.weakPoints).mockResolvedValue({
      weak_concepts: weakConcepts,
      total_questions: 1,
      accuracy: 0,
    });
    vi.mocked(api.review.mistakes).mockResolvedValue(mistakeList);
    vi.mocked(api.review.updateMistake).mockResolvedValue({
      ...mistakes[0],
      status: "corrected",
      correction_note: "我把定义和计算公式混淆了。",
    });
    vi.mocked(api.review.dailySession).mockResolvedValue({
      mistakes,
      total: 1,
      message: "今日复习已准备好",
    });
    vi.mocked(api.review.similarQuiz).mockResolvedValue({
      questions: [],
      topic: "特征值",
      total: 0,
    });
    vi.mocked(api.review.explainMistake).mockResolvedValue({
      explanation: "正确答案是 B。你的答案是 A。",
    });
    vi.mocked(api.review.studyPlan).mockResolvedValue({
      plan: [{ day: 1, topics: ["特征值"], tasks: ["重做错题"] }],
      message: "已生成复习计划",
    });
    vi.mocked(api.review.exportMistakes).mockResolvedValue({
      format: "markdown",
      filename: "mistakes.md",
      content: "# 错题导出\n\n## 特征值定义",
    });
    vi.mocked(api.quiz.generate).mockResolvedValue({
      questions: [],
      topic: "特征值",
      total: 0,
    });
  });

  it("renders mistakes, summary, and detail actions", async () => {
    render(<ReviewWorkbench />);

    expect(await screen.findByText("待复习错题")).toBeInTheDocument();
    expect(
      screen.getAllByText("矩阵 A 的特征值定义是什么？").length,
    ).toBeGreaterThan(0);
    expect(screen.getByText("错误答案")).toBeInTheDocument();
    expect(screen.getByText(/复习历史/)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /保存订正/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /定向复习与复测/ }),
    ).toBeInTheDocument();
  });

  it("presents a clear empty state when no mistakes are available", async () => {
    vi.mocked(api.review.weakPoints).mockResolvedValue({
      weak_concepts: [],
      total_questions: 0,
      accuracy: 0,
    });
    vi.mocked(api.review.mistakes).mockResolvedValue({
      mistakes: [],
      total: 0,
      summary: {
        total_count: 0,
        pending_count: 0,
        mastered_count: 0,
        corrected_count: 0,
        needs_requiz_count: 0,
      },
    });

    render(<ReviewWorkbench />);

    expect(await screen.findByText("还没有错题记录")).toBeInTheDocument();
    expect(screen.getByText("错题详情会显示在这里")).toBeInTheDocument();
    expect(
      screen.getByText("完成一轮测验后，需要复习的题目会整理在这里。"),
    ).toBeInTheDocument();
  });

  it("shows a repeated topic and concept only once", async () => {
    vi.mocked(api.review.mistakes).mockResolvedValue({
      ...mistakeList,
      mistakes: [{ ...mistakes[0], topic: "线性代数", concept: "线性代数" }],
      total: 1,
    });

    render(<ReviewWorkbench />);

    const detail = await screen.findByRole("complementary", {
      name: "错题详情",
    });
    expect(
      within(detail).getByText("线性代数", { selector: "p" }),
    ).toBeInTheDocument();
  });

  it("saves a correction note", async () => {
    const user = userEvent.setup();
    render(<ReviewWorkbench />);

    const note = await screen.findByLabelText("订正笔记");
    await user.type(note, "我把定义和计算公式混淆了。");
    await user.click(screen.getByRole("button", { name: /保存订正/ }));

    await waitFor(() => {
      expect(api.review.updateMistake).toHaveBeenCalledWith("m1", {
        correction_note: "我把定义和计算公式混淆了。",
        status: "corrected",
      });
    });
  });

  it("opens the adaptive flow from the selected mistake without manually claiming mastery", async () => {
    const user = userEvent.setup();
    vi.mocked(api.review.adaptiveTask).mockRejectedValue(
      new Error("课件依据不足"),
    );
    render(<ReviewWorkbench />);
    expect(await screen.findByText(/可能错因 · 概念混淆/)).toBeVisible();
    expect(
      screen.queryByRole("button", { name: /标记已掌握|取消掌握/ }),
    ).toBeNull();
    await user.click(screen.getByRole("button", { name: "定向复习与复测" }));
    expect(screen.getByRole("combobox", { name: "可能原因" })).toHaveValue(
      "概念混淆",
    );
    await user.click(screen.getByRole("button", { name: "开始定向复习" }));
    expect(api.review.adaptiveTask).toHaveBeenCalledWith("m1");
    expect(await screen.findByRole("alert")).toHaveTextContent("课件依据不足");
    expect(api.review.updateMistake).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "返回错题复习" }));
    expect(await screen.findByText("待复习错题")).toBeInTheDocument();
  });

  it("resumes a pending retest by server question id and updates the summary on return", async () => {
    const user = userEvent.setup();
    const pending = {
      ...mistakes[0],
      status: "needs_requiz" as const,
      review_history: [
        { state: "retest_ready", retest_question_id: 18 },
        { event: "corrected" },
      ],
    };
    savePendingTask("m1", {
      mistake_id: "m1",
      state: "retest_ready",
      task: {
        knowledge_point: "特征值",
        error_cause_category: "概念混淆",
        action: "核对定义",
        evidence: [],
      },
      retest_question: {
        id: 18,
        question: "补全等式",
        question_type: "fill_blank",
        correct: "λx",
        source_chunk_ids: [],
      },
    });
    const mastered = {
      ...pending,
      status: "mastered" as const,
      mastered_at: "2026-07-06T10:30:00+00:00",
    };
    vi.mocked(api.review.mistakes)
      .mockResolvedValueOnce({ ...mistakeList, mistakes: [pending] })
      .mockResolvedValue({
        ...mistakeList,
        mistakes: [mastered],
        summary: {
          ...mistakeList.summary,
          mastered_count: 1,
          pending_count: 0,
        },
      });
    vi.mocked(api.review.retest).mockResolvedValue({
      mistake_id: "m1",
      question_id: 18,
      is_correct: true,
      mastery_updated: true,
      state: "mastered",
      mistake: mastered,
    });
    render(<ReviewWorkbench />);
    await user.click(await screen.findByRole("button", { name: "复习此题" }));
    expect(screen.getByText("核对定义")).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "完成后开始新题复测" }),
    );
    await user.type(screen.getByLabelText("你的答案"), "λx");
    await user.click(screen.getByRole("button", { name: "提交复测答案" }));
    expect(await screen.findByText("复测通过 · 已掌握")).toBeVisible();
    expect(api.review.adaptiveTask).not.toHaveBeenCalled();
    expect(api.review.retest).toHaveBeenCalledWith("m1", {
      question_id: 18,
      student_answer: "λx",
    });
    await user.click(screen.getByRole("button", { name: "返回错题复习" }));
    const summary = await screen.findByRole("region", { name: "错题复习总览" });
    expect(within(summary).getByText("已掌握").parentElement).toHaveTextContent(
      /^已掌握1$/,
    );
    expect(
      within(summary).getByText("待复习错题").parentElement,
    ).toHaveTextContent(/^待复习错题0$/);
    expect(
      screen.queryByRole("button", {
        name: /标记已掌握|取消掌握|定向复习与复测/,
      }),
    ).toBeNull();
    expect(window.sessionStorage.getItem("exam-review:task:m1")).toBeNull();
  });

  it("does not replace a pending retest from another tab", async () => {
    const user = userEvent.setup();
    vi.mocked(api.review.mistakes).mockResolvedValue({
      ...mistakeList,
      mistakes: [
        {
          ...mistakes[0],
          review_history: [{ state: "retest_ready", retest_question_id: 50 }],
        },
      ],
    });
    render(<ReviewWorkbench />);
    await user.click(await screen.findByRole("button", { name: "复习此题" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "已有待复测的新题",
    );
    expect(screen.queryByRole("button", { name: "开始定向复习" })).toBeNull();
    expect(api.review.adaptiveTask).not.toHaveBeenCalled();
  });

  it("uses the date from the diagnostic in the study plan", async () => {
    window.sessionStorage.setItem("exam-review:exam-date", "2027-08-22");
    const user = userEvent.setup();
    render(<ReviewWorkbench />);
    await user.click(
      await screen.findByRole("button", { name: "生成复习计划" }),
    );
    expect(screen.getByDisplayValue("2027-08-22")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "确认生成" }));
    expect(api.review.studyPlan).toHaveBeenCalledWith({
      exam_date: "2027-08-22",
      days_before_exam: 7,
    });
  });

  it("starts a practice quiz from a weak concept", async () => {
    const user = userEvent.setup();
    render(<ReviewWorkbench />);

    await user.click(
      await screen.findByRole("button", { name: /练习 特征值/ }),
    );

    expect(api.quiz.generate).toHaveBeenCalledWith("特征值", 0.3, 3);
    expect(useChatStore.getState().mode).toBe("quiz");
  });

  it("starts a daily review flow", async () => {
    const user = userEvent.setup();
    render(<ReviewWorkbench />);

    await user.click(
      await screen.findByRole("button", { name: /开始今日复习/ }),
    );

    expect(api.review.dailySession).toHaveBeenCalledWith({ limit: 5 });
    await findDailyReviewProgress(1, 1);
    expect(
      screen.getByRole("button", { name: /显示答案/ }),
    ).toBeInTheDocument();
  });

  it("opens the daily mistake in the same study flow without submitting a manual status", async () => {
    const user = userEvent.setup();
    vi.mocked(api.review.dailySession).mockResolvedValue({
      mistakes: [secondMistake],
      total: 1,
      message: "已准备",
    });
    render(<ReviewWorkbench />);
    await user.click(
      await screen.findByRole("button", { name: "开始今日复习" }),
    );
    const daily = await findDailyReviewProgress(1, 1);
    expect(within(daily).queryByRole("button", { name: /掌握/ })).toBeNull();
    await user.click(
      within(daily).getByRole("button", { name: "打开定向复习" }),
    );
    expect(
      screen.getByRole("heading", { name: secondMistake.question_text }),
    ).toBeVisible();
    expect(screen.getByLabelText("可能原因")).toHaveValue("概念混淆");
    expect(api.review.updateMistake).not.toHaveBeenCalled();
  });

  it("shows a preparing state while the daily review session loads", async () => {
    const user = userEvent.setup();
    let resolveSession: (value: {
      mistakes: ReviewMistake[];
      total: number;
      message: string;
    }) => void = () => {};
    vi.mocked(api.review.dailySession).mockReturnValue(
      new Promise((resolve) => {
        resolveSession = resolve;
      }),
    );

    render(<ReviewWorkbench />);
    const startButton = await screen.findByRole("button", {
      name: "开始今日复习",
    });
    await user.click(startButton);

    const pendingButton = screen.getByRole("button", {
      name: "正在准备复习…",
    });
    expect(pendingButton).toBeDisabled();
    expect(pendingButton).toHaveAttribute("aria-busy", "true");

    resolveSession({ mistakes, total: mistakes.length, message: "已准备" });
    await findDailyReviewProgress(1, 1);
  });

  it("keeps the current daily question when saving fails", async () => {
    const user = userEvent.setup();
    vi.mocked(api.review.updateMistake).mockRejectedValue(
      new Error("请检查网络后重试"),
    );
    render(<ReviewWorkbench />);

    await user.click(
      await screen.findByRole("button", { name: "开始今日复习" }),
    );
    const dailyReview = await findDailyReviewProgress(1, 1);
    await user.click(screen.getByRole("button", { name: "保存并继续" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "请检查网络后重试",
    );
    expect(
      within(dailyReview).getByRole("progressbar", { name: "今日复习进度" }),
    ).toHaveAttribute("aria-valuenow", "1");
    expect(screen.getByRole("button", { name: "保存并继续" })).toBeEnabled();
  });

  it("does not close a replacement daily session when an old save resolves", async () => {
    const user = userEvent.setup();
    const pendingUpdate = createDeferred<ReviewMistake>();
    vi.mocked(api.review.updateMistake).mockReturnValue(pendingUpdate.promise);
    vi.mocked(api.review.dailySession)
      .mockResolvedValueOnce({
        mistakes,
        total: 1,
        message: "今日复习已准备好",
      })
      .mockResolvedValueOnce({
        mistakes: [secondMistake],
        total: 1,
        message: "新的复习已准备好",
      });
    render(<ReviewWorkbench />);

    await user.click(
      await screen.findByRole("button", { name: "开始今日复习" }),
    );
    const firstFlow = await findDailyReviewProgress(1, 1);
    await user.click(
      within(firstFlow).getByRole("button", { name: "保存并继续" }),
    );
    expect(
      within(firstFlow).getByRole("button", { name: "正在保存…" }),
    ).toBeDisabled();

    await user.click(
      within(firstFlow).getByRole("button", { name: "关闭今日复习" }),
    );
    expect(
      screen.queryByRole("region", { name: "今日复习" }),
    ).not.toBeInTheDocument();

    await user.click(
      await screen.findByRole("button", { name: "开始今日复习" }),
    );
    const replacementFlow = await findDailyReviewProgress(1, 1);
    expect(
      within(replacementFlow).getByText(secondMistake.question_text),
    ).toBeInTheDocument();

    pendingUpdate.resolve({
      ...mistakes[0],
      status: "corrected",
      correction_note: "旧会话已保存",
    });
    await waitFor(() => {
      expect(
        within(replacementFlow).getByText(secondMistake.question_text),
      ).toBeInTheDocument();
    });
    expect(
      screen.getByRole("region", { name: "今日复习" }),
    ).toBeInTheDocument();
  });

  it("blocks overlapping corrections across the detail panel and daily review", async () => {
    const user = userEvent.setup();
    let resolveUpdate: (value: ReviewMistake) => void = () => {};
    vi.mocked(api.review.updateMistake).mockReturnValue(
      new Promise((resolve) => {
        resolveUpdate = resolve;
      }),
    );
    render(<ReviewWorkbench />);

    await user.click(
      await screen.findByRole("button", { name: "开始今日复习" }),
    );
    await findDailyReviewProgress(1, 1);
    await user.click(screen.getByRole("button", { name: "保存并继续" }));

    const pendingSaveButtons = await screen.findAllByRole("button", {
      name: "正在保存…",
    });
    expect(pendingSaveButtons).toHaveLength(2);
    expect(
      pendingSaveButtons.every((button) => button.hasAttribute("disabled")),
    ).toBe(true);
    expect(
      screen.getByRole("button", { name: "定向复习与复测" }),
    ).toBeDisabled();

    resolveUpdate({
      ...mistakes[0],
      status: "corrected",
      correction_note: "已保存",
    });
    await waitFor(() => {
      expect(screen.getByText("订正已保存。")).toBeInTheDocument();
    });
  });

  it("keeps a pending correction attached to A after selecting B", async () => {
    const user = userEvent.setup();
    let resolveUpdate: (value: ReviewMistake) => void = () => {};
    vi.mocked(api.review.mistakes).mockResolvedValue(twoMistakeList);
    vi.mocked(api.review.updateMistake).mockReturnValue(
      new Promise((resolve) => {
        resolveUpdate = resolve;
      }),
    );
    render(<ReviewWorkbench />);

    const detail = await screen.findByRole("complementary", {
      name: "错题详情",
    });
    await user.type(within(detail).getByLabelText("订正笔记"), "A 的订正");
    await user.click(within(detail).getByRole("button", { name: "保存订正" }));
    expect(
      within(detail).getByRole("button", { name: "正在保存…" }),
    ).toHaveAttribute("aria-busy", "true");

    await user.click(
      screen.getByRole("button", { name: /矩阵 B 的迹是什么？/ }),
    );
    expect(detail).toHaveAttribute("aria-busy", "false");
    expect(
      within(detail).getByRole("heading", {
        name: secondMistake.question_text,
      }),
    ).toBeInTheDocument();
    expect(
      within(detail).getByRole("button", { name: "保存订正" }),
    ).toBeDisabled();
    expect(
      within(detail).getByRole("button", { name: "保存订正" }),
    ).toHaveAttribute("aria-busy", "false");
    expect(
      within(detail).getByRole("button", { name: "定向复习与复测" }),
    ).toBeDisabled();
    expect(
      within(detail).queryByText("正在保存订正笔记…"),
    ).not.toBeInTheDocument();

    resolveUpdate({
      ...mistakes[0],
      status: "corrected",
      correction_note: "A 的订正",
    });
    await waitFor(() => {
      expect(
        within(detail).getByRole("button", { name: "保存订正" }),
      ).toBeEnabled();
    });
    expect(
      within(detail).getByRole("heading", {
        name: secondMistake.question_text,
      }),
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: /矩阵 A 的特征值定义是什么？/ }),
    );
    expect(within(detail).getByLabelText("订正笔记")).toHaveValue("A 的订正");
    expect(within(detail).getByText("已订正")).toBeInTheDocument();
    expect(api.review.updateMistake).toHaveBeenCalledWith("m1", {
      correction_note: "A 的订正",
      status: "corrected",
    });
  });

  it("does not show A's save progress on B in daily review", async () => {
    const user = userEvent.setup();
    let resolveUpdate: (value: ReviewMistake) => void = () => {};
    vi.mocked(api.review.mistakes).mockResolvedValue(twoMistakeList);
    vi.mocked(api.review.dailySession).mockResolvedValue({
      mistakes: [secondMistake],
      total: 1,
      message: "今日复习已准备好",
    });
    vi.mocked(api.review.updateMistake).mockReturnValue(
      new Promise((resolve) => {
        resolveUpdate = resolve;
      }),
    );
    render(<ReviewWorkbench />);

    await user.click(
      await screen.findByRole("button", { name: "开始今日复习" }),
    );
    const dailyReview = await screen.findByRole("region", { name: "今日复习" });
    expect(
      within(dailyReview).getByText(secondMistake.question_text),
    ).toBeInTheDocument();

    const detail = screen.getByRole("complementary", { name: "错题详情" });
    await user.click(within(detail).getByRole("button", { name: "保存订正" }));
    expect(
      within(dailyReview).getByRole("button", { name: "保存并继续" }),
    ).toBeDisabled();
    expect(
      within(dailyReview).getByRole("button", { name: "保存并继续" }),
    ).toHaveAttribute("aria-busy", "false");
    expect(
      within(dailyReview).getByRole("button", { name: "打开定向复习" }),
    ).toBeDisabled();
    expect(
      within(dailyReview).queryByText("正在保存订正并记录进度…"),
    ).not.toBeInTheDocument();

    resolveUpdate({
      ...mistakes[0],
      status: "corrected",
      correction_note: "A 已保存",
    });
    await waitFor(() => {
      expect(
        within(dailyReview).getByRole("button", { name: "保存并继续" }),
      ).toBeEnabled();
    });
    expect(
      within(dailyReview).getByText(secondMistake.question_text),
    ).toBeInTheDocument();
    expect(within(detail).getByText("已订正")).toBeInTheDocument();
  });

  it("keeps A's pending analysis and result separate from B", async () => {
    const user = userEvent.setup();
    let resolveExplanation: (value: { explanation: string }) => void = () => {};
    vi.mocked(api.review.mistakes).mockResolvedValue(twoMistakeList);
    vi.mocked(api.review.explainMistake).mockReturnValue(
      new Promise((resolve) => {
        resolveExplanation = resolve;
      }),
    );
    render(<ReviewWorkbench />);

    const detail = await screen.findByRole("complementary", {
      name: "错题详情",
    });
    await user.click(
      within(detail).getByRole("button", { name: "生成错因分析" }),
    );
    expect(
      within(detail).getByRole("button", { name: "正在分析…" }),
    ).toHaveAttribute("aria-busy", "true");

    await user.click(
      screen.getByRole("button", { name: /矩阵 B 的迹是什么？/ }),
    );
    expect(detail).toHaveAttribute("aria-busy", "false");
    expect(
      within(detail).getByText("迹等于主对角线元素之和。"),
    ).toBeInTheDocument();
    expect(
      within(detail).getByRole("button", { name: "生成错因分析" }),
    ).toBeDisabled();
    expect(
      within(detail).getByRole("button", { name: "生成错因分析" }),
    ).toHaveAttribute("aria-busy", "false");
    expect(
      within(detail).getByRole("button", { name: "保存订正" }),
    ).toBeEnabled();
    expect(
      within(detail).queryByText("正在整理错因分析…"),
    ).not.toBeInTheDocument();

    resolveExplanation({ explanation: "A 的专属错因分析。" });
    await waitFor(() => {
      expect(
        within(detail).getByRole("button", { name: "生成错因分析" }),
      ).toBeEnabled();
    });
    expect(
      within(detail).getByText("迹等于主对角线元素之和。"),
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: /矩阵 A 的特征值定义是什么？/ }),
    );
    expect(within(detail).getByText("A 的专属错因分析。")).toBeInTheDocument();
    expect(api.review.explainMistake).toHaveBeenCalledWith("m1");
  });

  it("generates a similar quiz from the selected mistake", async () => {
    const user = userEvent.setup();
    render(<ReviewWorkbench />);

    await user.click(await screen.findByRole("button", { name: /生成相似题/ }));

    expect(api.review.similarQuiz).toHaveBeenCalledWith("m1");
    expect(useChatStore.getState().mode).toBe("quiz");
  });

  it("generates an explanation for the selected mistake", async () => {
    const user = userEvent.setup();
    render(<ReviewWorkbench />);

    await user.click(
      await screen.findByRole("button", { name: /生成错因分析/ }),
    );

    expect(api.review.explainMistake).toHaveBeenCalledWith("m1");
    expect(await screen.findByText(/正确答案是 B/)).toBeInTheDocument();
  });

  it("generates a study plan", async () => {
    const user = userEvent.setup();
    render(<ReviewWorkbench />);

    await user.click(
      await screen.findByRole("button", { name: /生成复习计划/ }),
    );
    await user.click(screen.getByRole("button", { name: /确认生成/ }));

    expect(api.review.studyPlan).toHaveBeenCalled();
    expect(await screen.findByText("第 1 天")).toBeInTheDocument();
    expect(screen.getByText("重做错题")).toBeInTheDocument();
  });

  it("exports mistakes as markdown", async () => {
    const user = userEvent.setup();
    render(<ReviewWorkbench />);

    await user.click(
      await screen.findByRole("button", { name: /导出 Markdown/ }),
    );

    expect(api.review.exportMistakes).toHaveBeenCalledWith({
      format: "markdown",
    });
    expect(await screen.findByText(/# 错题导出/)).toBeInTheDocument();
  });

  it("shows an export error and allows retrying", async () => {
    const user = userEvent.setup();
    vi.mocked(api.review.exportMistakes)
      .mockRejectedValueOnce(new Error("导出服务暂时不可用"))
      .mockResolvedValue({
        format: "markdown",
        filename: "mistakes.md",
        content: "# 重试导出",
      });
    render(<ReviewWorkbench />);

    const exportPanel = await screen.findByRole("region", { name: "错题导出" });
    await user.click(
      within(exportPanel).getByRole("button", { name: "导出 Markdown" }),
    );

    expect(await within(exportPanel).findByRole("alert")).toHaveTextContent(
      "导出服务暂时不可用",
    );
    expect(
      within(exportPanel).getByRole("button", { name: "导出 Markdown" }),
    ).toBeEnabled();
    expect(
      within(exportPanel).queryByText(/# 错题导出/),
    ).not.toBeInTheDocument();

    await user.click(
      within(exportPanel).getByRole("button", { name: "导出 Markdown" }),
    );
    expect(
      await within(exportPanel).findByText("# 重试导出"),
    ).toBeInTheDocument();
  });

  it("clears an older export preview before a later export fails", async () => {
    const user = userEvent.setup();
    vi.mocked(api.review.exportMistakes)
      .mockResolvedValueOnce({
        format: "markdown",
        filename: "mistakes.md",
        content: "# 旧导出内容",
      })
      .mockRejectedValueOnce(new Error("CSV 导出失败"));
    render(<ReviewWorkbench />);

    const exportPanel = await screen.findByRole("region", { name: "错题导出" });
    await user.click(
      within(exportPanel).getByRole("button", { name: "导出 Markdown" }),
    );
    expect(
      await within(exportPanel).findByText("# 旧导出内容"),
    ).toBeInTheDocument();

    await user.click(
      within(exportPanel).getByRole("button", { name: "导出 CSV" }),
    );
    expect(await within(exportPanel).findByRole("alert")).toHaveTextContent(
      "CSV 导出失败",
    );
    expect(
      within(exportPanel).queryByText("# 旧导出内容"),
    ).not.toBeInTheDocument();
  });

  it("debounces search and keeps the newest results when responses arrive out of order", async () => {
    const user = userEvent.setup();
    const olderSearch = createDeferred<MistakeListData>();
    const newerSearch = createDeferred<MistakeListData>();
    vi.mocked(api.review.mistakes).mockImplementation((params) => {
      const search = params?.search;
      if (search === "旧查询") return olderSearch.promise;
      if (search === "最新查询") return newerSearch.promise;
      return Promise.resolve(mistakeList);
    });

    render(<ReviewWorkbench />);
    await screen.findByRole("button", { name: /矩阵 A 的特征值定义是什么？/ });
    const search = screen.getByRole("textbox", { name: "搜索" });

    await user.type(search, "旧查询");
    expect(api.review.mistakes).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(api.review.mistakes).toHaveBeenCalledTimes(2);
    });
    expect(api.review.mistakes).toHaveBeenLastCalledWith(
      expect.objectContaining({ search: "旧查询" }),
    );

    await user.clear(search);
    await user.type(search, "最新查询");
    await waitFor(() => {
      expect(api.review.mistakes).toHaveBeenCalledTimes(3);
    });
    expect(api.review.mistakes).toHaveBeenLastCalledWith(
      expect.objectContaining({ search: "最新查询" }),
    );

    await act(async () => {
      newerSearch.resolve({
        ...mistakeList,
        mistakes: [secondMistake],
        summary: { ...mistakeList.summary, total_count: 1 },
      });
      await newerSearch.promise;
    });
    const mistakeListRegion = screen.getByRole("region", { name: "错题列表" });
    expect(
      await within(mistakeListRegion).findByRole("button", {
        name: /矩阵 B 的迹是什么？/,
      }),
    ).toBeInTheDocument();

    await act(async () => {
      olderSearch.resolve(mistakeList);
      await olderSearch.promise;
    });
    expect(
      within(mistakeListRegion).getByRole("button", {
        name: /矩阵 B 的迹是什么？/,
      }),
    ).toBeInTheDocument();
    expect(
      within(mistakeListRegion).queryByRole("button", {
        name: /矩阵 A 的特征值定义是什么？/,
      }),
    ).not.toBeInTheDocument();
  });
});
