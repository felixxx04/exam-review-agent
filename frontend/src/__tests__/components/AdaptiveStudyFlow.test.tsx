import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import Home from "@/app/page";
import { DiagnosticHome } from "@/components/DiagnosticHome";
import { QuizCard } from "@/components/QuizCard";
import { useChatStore } from "@/stores/chatStore";
import { useQuizStore } from "@/stores/quizStore";
import { clearWorkspace } from "@/stores/clearWorkspace";
import type { Material, QuizCitation, QuizQuestion } from "@/types";

const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));

const material: Material = {
  id: 7,
  course_id: 4,
  filename: "stored.pdf",
  original_filename: "进程通信.pdf",
  file_type: "pdf",
  file_size: 120,
  page_count: 18,
  processing_status: "ready",
  storage_status: "available",
  chunk_count: 3,
  error_message: null,
  mime_type: "application/pdf",
  processed_at: null,
  created_at: "2026-12-01",
};
const materials: Material[] = [
  material,
  { ...material, id: 8, original_filename: "调度.pptx" },
  { ...material, id: 9, original_filename: "其他课程.pdf", course_id: 5 },
  {
    ...material,
    id: 10,
    original_filename: "待处理.pdf",
    processing_status: "processing",
  },
  {
    ...material,
    id: 11,
    original_filename: "损坏.pdf",
    processing_status: "failed",
  },
];
const citation: QuizCitation = {
  chunk_id: "pipe",
  source: material.original_filename,
  location: "第4页",
  page_number: 4,
  slide_number: null,
  excerpt: "无名管道可用于有亲缘关系的进程间通信。\n管道以字节流传递数据。",
};
const question: QuizQuestion = {
  id: "19",
  question: "哪种管道允许无亲缘关系的进程通信？",
  question_type: "multiple_choice",
  options: ["A. 无名管道", "B. 有名管道"],
  correct: "B",
  explanation: "有名管道具有文件系统路径。",
  difficulty: 0.5,
  topic: "进程通信",
  knowledge_point: "进程通信",
  source_chunk_ids: ["pipe"],
  citations: [citation],
};
const wrongScore = {
  is_correct: false,
  mistake_recorded: true,
  mistake_id: "m-42",
  score: 0,
  feedback: "",
  possible_error_cause: {
    label: "可能原因",
    category: "概念混淆",
    attribution_method: "fallback",
    editable: true,
  },
};
const task = {
  mistake_id: "m-42",
  state: "retest_ready",
  task: {
    knowledge_point: "进程通信",
    error_cause_category: "题意误读",
    action: "先标出进程间的关系，再比较两种管道。",
    evidence: [
      { chunk_id: "task-only", source: "进程通信.pdf", location: "第7页" },
      { chunk_id: "pipe", source: "进程通信.pdf", location: "第4页" },
    ],
  },
  retest_question: {
    id: 27,
    question: "有名管道又称什么？",
    question_type: "fill_blank",
    correct: "FIFO",
    explanation: "按先进先出顺序读取。",
    source_chunk_ids: ["fifo"],
    knowledge_point: "进程通信",
    citations: [
      {
        ...citation,
        chunk_id: "fifo",
        source: "通信.pptx",
        page_number: null,
        slide_number: 8,
        location: "第8张",
        excerpt: "有名管道又称 FIFO。",
      },
    ],
  },
};

function Workspace() {
  const mode = useChatStore((state) => state.mode);
  return mode === "home" ? (
    <DiagnosticHome
      materials={materials}
      materialsLoading={false}
      uploading={false}
      onUpload={vi.fn()}
      onAskOpen={() => useChatStore.getState().setMode("ask")}
    />
  ) : (
    <QuizCard materials={materials} />
  );
}

function response(data: unknown) {
  return new Response(
    JSON.stringify({ success: true, data, error: null, meta: null }),
  );
}

function startQuiz(questions = [question]) {
  useQuizStore.getState().setQuestions(questions, "诊断", "diagnostic");
  useChatStore.getState().setMode("quiz");
  return render(<Workspace />);
}

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const click = (name: string | RegExp) => fireEvent.click(button(name));
const fillDate = () =>
  fireEvent.change(screen.getByLabelText("填考试日期"), {
    target: { value: "2027-01-22" },
  });

describe("diagnostic workspace with the stage 3 HTTP client", () => {
  beforeEach(() => {
    clearWorkspace();
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("意外请求"));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    clearWorkspace();
  });

  it("starts with the decision copy, three promises and only ready same-course selections", () => {
    render(<Workspace />);
    expect(
      screen.getByRole("heading", { name: "期末复习，从一次诊断开始" }),
    ).toBeVisible();
    expect(
      screen.getByText(
        "导入课件和考试日期，用一份 15 分钟诊断卷找出薄弱知识点，再通过带页码的复习任务和新题复测确认掌握。",
      ),
    ).toBeVisible();
    expect(
      within(screen.getByLabelText("复习依据说明")).getAllByRole("listitem"),
    ).toHaveLength(3);
    expect(screen.queryByText(/掌握度|准备度|%/)).toBeNull();
    const start = button("生成15分钟诊断卷");
    expect(start).toBeDisabled();
    fireEvent.click(screen.getByLabelText(/进程通信.pdf/));
    expect(start).toBeDisabled();
    expect(screen.getByLabelText(/其他课程.pdf/)).toBeDisabled();
    expect(screen.getByLabelText(/待处理.pdf/)).toBeDisabled();
    expect(screen.getByLabelText(/损坏.pdf/)).toBeDisabled();
    fillDate();
    expect(start).toBeEnabled();
    click("先问课件里的具体问题");
    expect(useChatStore.getState().mode).toBe("ask");
  });

  it("keeps the form usable if generation is refused, then reports partial coverage", async () => {
    const fetchMock = vi
      .mocked(fetch)
      .mockResolvedValueOnce(
        response({
          state: "insufficient_evidence",
          questions: [],
          refusal: "没有可核验页码",
        }),
      )
      .mockResolvedValueOnce(
        response({
          state: "diagnostic_ready",
          questions: [question],
          uncovered_knowledge_points: ["调度"],
        }),
      );
    render(<Workspace />);
    fireEvent.click(screen.getByLabelText(/进程通信.pdf/));
    fireEvent.click(screen.getByLabelText(/调度.pptx/));
    expect(screen.getByText(/已选/)).toHaveTextContent("已选 2 份课件");
    fillDate();
    click("生成15分钟诊断卷");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "没有可核验页码",
    );
    expect(useChatStore.getState().mode).toBe("home");
    click("生成15分钟诊断卷");
    expect(await screen.findByText(/未纳入诊断/)).toHaveTextContent("调度");
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({
      course_id: 4,
      knowledge_points: ["进程通信", "调度"],
      material_scope: ["进程通信.pdf", "调度.pptx"],
    });
    expect(sessionStorage.getItem("exam-review:exam-date")).toBe("2027-01-22");
  });

  it("submits the returned mistake id, edits its cause and pairs each excerpt only with its own page", async () => {
    const user = userEvent.setup();
    const fetchMock = vi
      .mocked(fetch)
      .mockResolvedValueOnce(
        response({
          state: "diagnostic_ready",
          questions: [question],
          uncovered_knowledge_points: [],
        }),
      )
      .mockResolvedValueOnce(response(wrongScore))
      .mockResolvedValueOnce(
        response({ id: "m-42", error_cause_category: "题意误读" }),
      )
      .mockResolvedValueOnce(response(task))
      .mockResolvedValueOnce(
        response({
          mistake_id: "m-42",
          question_id: 27,
          state: "mastered",
          is_correct: true,
          mastery_updated: true,
          mistake: { id: "m-42", status: "mastered" },
        }),
      );
    render(<Workspace />);
    fireEvent.click(screen.getByLabelText(/进程通信.pdf/));
    fillDate();
    click("生成15分钟诊断卷");
    await screen.findByText(question.question);
    expect(screen.getByText("诊断").parentElement).toHaveAttribute(
      "aria-current",
      "step",
    );
    expect(button("提交诊断答案")).toBeDisabled();
    click("A. 无名管道");
    click("提交诊断答案");
    expect(
      await screen.findByRole("combobox", { name: "可能原因" }),
    ).toHaveValue("概念混淆");
    const pageButton = button(/第4页/);
    click(/第4页/);
    expect(pageButton).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(/管道以字节流/)).toBeVisible();
    await user.selectOptions(screen.getByLabelText("可能原因"), "题意误读");
    click("修正可能错因");
    await screen.findByText("可能错因已修正并保存。");
    click("开始定向复习");
    await screen.findByText(task.task.action);
    expect(screen.getByText("定向复习").parentElement).toHaveAttribute(
      "aria-current",
      "step",
    );
    const evidence = within(screen.getByLabelText("当前知识点的课件依据"));
    const sources = evidence.getAllByRole("article");
    expect(sources[0]).toHaveTextContent("第7页");
    expect(sources[0]).not.toHaveTextContent("FIFO");
    expect(sources[1]).toHaveTextContent("管道以字节流");
    expect(sources[2]).toHaveTextContent("第8张");
    expect(sources[2]).toHaveTextContent("FIFO");
    click("完成后开始新题复测");
    expect(screen.getByText("复测").parentElement).toHaveAttribute(
      "aria-current",
      "step",
    );
    expect(screen.queryByText("第4页")).toBeNull();
    expect(screen.queryByText(/已掌握/)).toBeNull();
    fireEvent.change(screen.getByLabelText("你的答案"), {
      target: { value: " FIFO " },
    });
    click("提交复测答案");
    expect(await screen.findByText("复测通过 · 已掌握")).toBeVisible();
    expect(
      fetchMock.mock.calls.map(([url, options]) => [
        new URL(String(url)).pathname,
        options?.method,
      ]),
    ).toEqual([
      ["/api/quiz/diagnostic/generate", "POST"],
      ["/api/quiz/submit", "POST"],
      ["/api/review/mistakes/m-42", "PATCH"],
      ["/api/review/mistakes/m-42/adaptive-task", "POST"],
      ["/api/review/mistakes/m-42/retest", "POST"],
    ]);
    const bodies = fetchMock.mock.calls.map(([, options]) =>
      JSON.parse(String(options?.body ?? "null")),
    );
    expect(bodies[1]).toMatchObject({
      question_id: "19",
      student_answer: "A",
      course_id: 4,
      source_chunk_ids: ["pipe"],
    });
    expect(bodies[2]).toEqual({ error_cause_category: "题意误读" });
    expect(bodies[4]).toEqual({ question_id: 27, student_answer: "FIFO" });
    click("完成诊断");
    expect(screen.getByText("诊断记录已保存")).toBeVisible();
  });

  it("retries with a new server question after a failed retest, including across tab switches", async () => {
    const fetchMock = vi
      .mocked(fetch)
      .mockResolvedValueOnce(response(wrongScore))
      .mockResolvedValueOnce(response(task))
      .mockResolvedValueOnce(
        response({
          mistake_id: "m-42",
          question_id: 27,
          state: "needs_review",
          is_correct: false,
          mastery_updated: false,
          mistake: { id: "m-42", status: "needs_requiz" },
        }),
      )
      .mockResolvedValueOnce(
        response({
          ...task,
          retest_question: {
            ...task.retest_question,
            id: 28,
            question: "另一道新题",
          },
        }),
      )
      .mockResolvedValueOnce(
        response({
          mistake_id: "m-42",
          question_id: 28,
          state: "needs_review",
          is_correct: true,
          mastery_updated: false,
          mistake: { id: "m-42", status: "needs_requiz" },
        }),
      );
    const initial = startQuiz();
    click("A. 无名管道");
    click("提交诊断答案");
    await screen.findByText("可能错因");
    click("开始定向复习");
    await screen.findByText(task.task.action);
    click("完成后开始新题复测");
    initial.unmount();
    render(<Workspace />);
    fireEvent.change(screen.getByLabelText("你的答案"), {
      target: { value: "   " },
    });
    expect(button("提交复测答案")).toBeDisabled();
    fireEvent.change(screen.getByLabelText("你的答案"), {
      target: { value: "LIFO" },
    });
    click("提交复测答案");
    await screen.findByText("复测未通过 · 仍待复习");
    expect(screen.queryByText(/已掌握/)).toBeNull();
    click("继续定向复习");
    await screen.findByText(task.task.action);
    click("完成后开始新题复测");
    expect(screen.getByText("另一道新题")).toBeVisible();
    expect(screen.getByLabelText("你的答案")).toHaveValue("");
    fireEvent.change(screen.getByLabelText("你的答案"), {
      target: { value: "FIFO" },
    });
    click("提交复测答案");
    await screen.findByText("回答正确，状态尚未确认");
    expect(screen.queryByText(/已掌握/)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it("keeps a correction failure retryable and never starts a task with a stale cause", async () => {
    const fetchMock = vi
      .mocked(fetch)
      .mockResolvedValueOnce(response(wrongScore))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ detail: "错因保存失败" }), {
          status: 422,
        }),
      )
      .mockResolvedValueOnce(response({ error_cause_category: "步骤错误" }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ detail: "新题依据不足" }), {
          status: 424,
        }),
      );
    startQuiz();
    click("A. 无名管道");
    click("提交诊断答案");
    await screen.findByText("可能错因");
    fireEvent.change(screen.getByLabelText("可能原因"), {
      target: { value: "步骤错误" },
    });
    click("保存并开始定向复习");
    expect(await screen.findByRole("alert")).toHaveTextContent("错因保存失败");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    click("保存并开始定向复习");
    await screen.findByText("新题依据不足");
    expect(button("开始定向复习")).toBeEnabled();
    expect(screen.queryByText(/已掌握/)).toBeNull();
    click(/稍后复习/);
    expect(screen.getByText("诊断记录已保存")).toBeVisible();
  });

  it("does not infer mastery from a correct diagnostic, or guess a missing mistake id", async () => {
    const fetchMock = vi
      .mocked(fetch)
      .mockResolvedValueOnce(
        response({
          is_correct: true,
          mistake_recorded: false,
          score: 1,
          feedback: "答对",
        }),
      )
      .mockResolvedValueOnce(response({ ...wrongScore, mistake_id: null }));
    startQuiz([
      question,
      {
        ...question,
        id: "20",
        question_type: "fill_blank",
        options: [],
        question: "第二题",
      },
    ]);
    const progress = () =>
      screen.getByRole("progressbar", { name: "诊断进度" });
    click("B. 有名管道");
    expect(progress()).toHaveAttribute("aria-valuenow", "0");
    click("提交诊断答案");
    await screen.findByText("诊断回答正确");
    expect(progress()).toHaveAttribute("aria-valuenow", "1");
    expect(progress()).toHaveTextContent("50%");
    expect(screen.queryByText(/已掌握/)).toBeNull();
    click("继续诊断");
    expect(screen.getByText("第二题")).toBeVisible();
    expect(progress()).toHaveTextContent("50%");
    fireEvent.change(screen.getByLabelText("你的答案"), {
      target: { value: "错误" },
    });
    click("提交诊断答案");
    expect(await screen.findByText(/暂未取得错题记录/)).toBeVisible();
    expect(progress()).toHaveTextContent("100%");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(button("完成诊断")).toBeEnabled();
  });

  it("mounts the real workspace on diagnosis and keeps a pending answer locked across mode changes", async () => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    );
    let resolveAnswer!: (value: Response) => void;
    const pending = new Promise<Response>((resolve) => {
      resolveAnswer = resolve;
    });
    const fetchMock = vi.mocked(fetch).mockImplementation(async (url) => {
      switch (new URL(String(url)).pathname) {
        case "/api/auth/me":
          return response({ id: 1, role: "user", username: "页注" });
        case "/api/conversations":
          return response({ conversations: [], total: 0 });
        case "/api/conversations/active":
          return response({ id: 3 });
        case "/api/conversations/3/messages":
          return response({ messages: [] });
        case "/api/materials":
          return response({ materials: [material], total: 1 });
        case "/api/quiz/diagnostic/generate":
          return response({
            questions: [question],
            uncovered_knowledge_points: [],
          });
        case "/api/quiz/submit":
          return pending;
        default:
          throw new Error("意外请求");
      }
    });
    render(<Home />);
    fireEvent.click(
      await screen.findByRole("checkbox", { name: /进程通信.pdf/ }),
    );
    expect(screen.getByRole("tab", { name: "诊断" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(
      screen.queryByRole("button", { name: "上传资料到当前会话" }),
    ).toBeNull();
    fillDate();
    click("生成15分钟诊断卷");
    await screen.findByRole("navigation", { name: "复习流程" });
    click("A. 无名管道");
    click("提交诊断答案");
    fireEvent.click(screen.getByRole("tab", { name: "问答" }));
    expect(button("上传资料到当前会话")).toBeVisible();
    fireEvent.click(screen.getByRole("tab", { name: "测验" }));
    expect(button("正在提交…")).toBeDisabled();
    expect(button("B. 有名管道")).toBeDisabled();
    resolveAnswer(response(wrongScore));
    expect(
      await screen.findByRole("heading", { name: "可能错因" }),
    ).toBeVisible();
    expect(
      fetchMock.mock.calls.filter(([url]) =>
        String(url).endsWith("/api/quiz/submit"),
      ),
    ).toHaveLength(1);
  });

  it("opens a unique PDF source at the cited page and handles blocked popups", async () => {
    const tab = { location: { href: "" }, opener: window };
    vi.spyOn(window, "open")
      .mockReturnValueOnce(null)
      .mockReturnValueOnce(tab as unknown as Window);
    const fetchMock = vi
      .mocked(fetch)
      .mockResolvedValueOnce(
        response({ url: "https://example.test/source.pdf?key=1" }),
      );
    startQuiz();
    click("打开 PDF 原页");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "请允许浏览器打开课件窗口",
    );
    expect(fetchMock).not.toHaveBeenCalled();
    click("打开 PDF 原页");
    await waitFor(() =>
      expect(tab.location.href).toBe(
        "https://example.test/source.pdf?key=1#page=4",
      ),
    );
    expect(tab.opener).toBeNull();
    expect(String(fetchMock.mock.calls[0][0])).toContain(
      "/api/materials/7/access-url?disposition=inline",
    );
  });
});
