import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QuizCard } from "@/components/QuizCard";
import { api } from "@/lib/api";
import { useChatStore } from "@/stores/chatStore";
import { useQuizStore } from "@/stores/quizStore";
import type { QuizQuestion, ScoreResult } from "@/types";

vi.mock("@/lib/api", () => ({
  api: {
    quiz: {
      submit: vi.fn(),
    },
  },
}));

const sampleQuestions: QuizQuestion[] = [
  {
    id: "q1",
    question: "What is 2+2?",
    question_type: "multiple_choice",
    options: ["A. 3", "B. 4", "C. 5", "D. 6"],
    correct: "B",
    explanation: "2+2=4",
    difficulty: 1,
    topic: "math",
    source_chunk_ids: [],
  },
];

describe("QuizCard", () => {
  beforeEach(() => {
    useQuizStore.setState({
      questions: [],
      currentIndex: 0,
      answers: {},
      scores: {},
    });
    useChatStore.setState({ mode: "quiz" });
    vi.mocked(api.quiz.submit).mockReset();
    vi.mocked(api.quiz.submit).mockResolvedValue({
      is_correct: false,
      mistake_recorded: true,
      score: 0,
      feedback: "",
    });
  });

  it("shows empty state when no questions", () => {
    render(<QuizCard />);
    expect(
      screen.getByRole("heading", { name: "还没有生成练习题" }),
    ).toBeInTheDocument();
  });

  it("offers a path back to ask mode from the empty state", async () => {
    const user = userEvent.setup();
    render(<QuizCard />);

    await user.click(screen.getByRole("button", { name: /去生成题目/ }));

    expect(useChatStore.getState().mode).toBe("ask");
  });

  it("does not render when mode is not quiz", () => {
    useChatStore.setState({ mode: "ask" });
    const { container } = render(<QuizCard />);
    expect(container.innerHTML).toBe("");
  });

  it("renders question and options", () => {
    useQuizStore.setState({ questions: sampleQuestions });
    render(<QuizCard />);
    expect(screen.getByText("What is 2+2?")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "A. 3" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "B. 4" })).toBeInTheDocument();
    expect(screen.getByText(/第 1 题/)).toBeInTheDocument();
  });

  it("shows submission guidance after selecting an answer", async () => {
    const user = userEvent.setup();
    useQuizStore.setState({ questions: sampleQuestions });

    render(<QuizCard />);

    expect(
      screen.queryByText("提交后会立即显示答案解析"),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "A. 3" }));

    expect(screen.getByText("提交后会立即显示答案解析")).toBeInTheDocument();
  });

  it("shows progress indicator", () => {
    useQuizStore.setState({ questions: sampleQuestions });
    render(<QuizCard />);
    expect(screen.getByRole("progressbar")).toHaveAttribute(
      "aria-valuenow",
      "100",
    );
  });

  it("submits the selected answer with question context", async () => {
    const user = userEvent.setup();
    useQuizStore.setState({ questions: sampleQuestions });

    render(<QuizCard />);

    await user.click(screen.getByRole("button", { name: /A\. 3/ }));
    await user.click(screen.getByRole("button", { name: /提交答案/ }));

    expect(api.quiz.submit).toHaveBeenCalledWith({
      questionId: "q1",
      correctAnswer: "B",
      studentAnswer: "A",
      questionType: "multiple_choice",
      concept: "math",
      topic: "math",
      questionText: "What is 2+2?",
      explanation: "2+2=4",
      sourceChunkIds: [],
      sourceMaterial: null,
    });

    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("再看一遍"),
    );
  });

  it("disables the submit action while a score is pending", async () => {
    const user = userEvent.setup();
    let resolveSubmit!: (value: ScoreResult) => void;
    vi.mocked(api.quiz.submit).mockReturnValueOnce(
      new Promise<ScoreResult>((resolve) => {
        resolveSubmit = resolve;
      }),
    );
    useQuizStore.setState({ questions: sampleQuestions });

    render(<QuizCard />);
    await user.click(screen.getByRole("button", { name: "A. 3" }));
    await user.click(screen.getByRole("button", { name: /提交答案/ }));

    expect(api.quiz.submit).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "正在提交…" })).toBeDisabled();

    resolveSubmit({
      is_correct: false,
      mistake_recorded: true,
      score: 0,
      feedback: "请再看一遍。",
    });
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("再看一遍"),
    );
  });

  it("shows completion actions after the final answer is scored", async () => {
    const user = userEvent.setup();
    vi.mocked(api.quiz.submit).mockResolvedValueOnce({
      is_correct: true,
      mistake_recorded: false,
      score: 1,
      feedback: "回答正确。",
    });
    useQuizStore.setState({ questions: sampleQuestions });

    render(<QuizCard />);

    await user.click(screen.getByRole("button", { name: "B. 4" }));
    await user.click(screen.getByRole("button", { name: /提交答案/ }));

    const completion = await screen.findByRole("region", { name: "测验完成" });
    expect(completion).toHaveTextContent("本组练习已完成");
    expect(completion).toHaveTextContent("1 / 1");
    expect(
      screen.getByRole("button", { name: "再做一遍" }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "再做一遍" }));
    expect(
      screen.queryByRole("region", { name: "测验完成" }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("What is 2+2?")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "B. 4" })).toBeEnabled();
    expect(
      screen.queryByRole("button", { name: /提交答案/ }),
    ).not.toBeInTheDocument();
  });

  it("can move from completion to mistake review", async () => {
    const user = userEvent.setup();
    useQuizStore.setState({ questions: sampleQuestions });
    vi.mocked(api.quiz.submit).mockResolvedValueOnce({
      is_correct: false,
      mistake_recorded: true,
      score: 0,
      feedback: "请再看一遍。",
    });

    render(<QuizCard />);
    await user.click(screen.getByRole("button", { name: "A. 3" }));
    await user.click(screen.getByRole("button", { name: /提交答案/ }));
    await screen.findByRole("region", { name: "测验完成" });

    await user.click(screen.getByRole("button", { name: "查看错题复习" }));
    expect(useChatStore.getState().mode).toBe("review");
  });

  it("shows a retryable error when submission fails", async () => {
    const user = userEvent.setup();
    vi.mocked(api.quiz.submit).mockRejectedValueOnce(new Error("网络错误"));
    useQuizStore.setState({ questions: sampleQuestions });

    render(<QuizCard />);
    await user.click(screen.getByRole("button", { name: "A. 3" }));
    await user.click(screen.getByRole("button", { name: /提交答案/ }));

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("网络错误"),
    );
    expect(screen.getByRole("button", { name: /提交答案/ })).toBeEnabled();
  });
});
