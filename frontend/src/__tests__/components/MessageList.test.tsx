import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MessageList } from "@/components/MessageList";
import { useChatStore } from "@/stores/chatStore";
import type { Message } from "@/types";

describe("MessageList", () => {
  beforeEach(() => {
    useChatStore.setState({
      messages: [],
      mode: "ask",
      isStreaming: false,
      materialScope: [],
    });
  });

  it("renders nothing when no messages", () => {
    const { container } = render(<MessageList />);
    expect(container).toBeEmptyDOMElement();
  });

  it("renders a user message", () => {
    const msg: Message = {
      id: "1",
      role: "user",
      content: "hello",
      timestamp: 0,
    };
    useChatStore.setState({ messages: [msg] });
    render(<MessageList />);
    expect(screen.getByText("hello")).toBeInTheDocument();
  });

  it("renders an assistant message with citations", () => {
    const msg: Message = {
      id: "2",
      role: "assistant",
      content: "reply",
      citations: [{ source: "test.pdf", page: 1, chunk_id: "c1" }],
      timestamp: 1,
    };
    useChatStore.setState({ messages: [msg] });
    render(<MessageList />);
    expect(screen.getByText("reply")).toBeInTheDocument();
    expect(screen.getByText(/test.pdf/)).toBeInTheDocument();
  });

  it("shows streaming cursor when streaming", () => {
    const msg: Message = {
      id: "1",
      role: "assistant",
      content: "partial",
      timestamp: 0,
    };
    useChatStore.setState({ messages: [msg], isStreaming: true });
    render(<MessageList />);
    const cursor = document.querySelector(".streaming-cursor");
    expect(cursor).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /复制/ })).toBeNull();
  });

  it("only confirms a copy after the answer and its sources reach the clipboard", async () => {
    const user = userEvent.setup();
    const write = vi
      .spyOn(navigator.clipboard, "writeText")
      .mockRejectedValueOnce(new Error("Denied"));
    useChatStore.setState({
      messages: [
        { id: "1", role: "user", content: "问题", timestamp: 0 },
        {
          id: "2",
          role: "assistant",
          content: "有名管道",
          timestamp: 1,
          citations: [{ source: "进程.pdf", page: 4 }, { source: "补充讲义" }],
        },
      ],
    });
    render(<MessageList />);
    const copy = screen.getByRole("button", { name: "复制回答和出处" });
    await user.click(copy);
    expect(copy).toHaveTextContent("复制失败，请重试");
    await user.click(copy);
    expect(copy).toHaveTextContent("已复制");
    expect(await navigator.clipboard.readText()).toEqual(
      "有名管道\n\n出处\n进程.pdf · 第 4 页\n补充讲义",
    );
    write.mockRestore();
  });

  it("shows a dynamic thinking state before the first assistant token", () => {
    const msg: Message = {
      id: "1",
      role: "assistant",
      content: "",
      timestamp: 0,
    };
    useChatStore.setState({ messages: [msg], isStreaming: true });
    render(<MessageList />);

    expect(screen.getByText("Agent 正在准备回答")).toBeInTheDocument();
    expect(document.querySelector(".answer-thinking")).toBeInTheDocument();
    expect(document.querySelector(".thinking-steps")).toBeInTheDocument();
    expect(document.querySelectorAll(".thinking-step-text")).toHaveLength(1);
    expect(screen.getByText("理解你的问题")).toBeInTheDocument();
  });
});
