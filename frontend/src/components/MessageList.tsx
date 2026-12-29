"use client";

import { useEffect, useState } from "react";
import { Check, Copy, FileText, LoaderCircle, X } from "lucide-react";
import { useChatStore } from "@/stores/chatStore";
import type { Message } from "@/types";

const THINKING_STEPS = [
  "理解你的问题",
  "检索相关资料",
  "组织回答结构",
  "准备生成答案",
];

export function MessageList() {
  const { messages, isStreaming } = useChatStore();

  if (messages.length === 0) {
    return null;
  }

  return (
    <div className="message-list px-5 py-5">
      <div
        className="mx-auto space-y-4"
        style={{ maxWidth: "var(--content-max)" }}
      >
        {messages.map((msg, i) => {
          const isUser = msg.role === "user";
          const isLast = i === messages.length - 1;
          const showCursor = isStreaming && !isUser && isLast;
          const showThinking = showCursor && msg.content.trim().length === 0;
          const canCopy = !isUser && !showCursor && !!msg.content.trim();

          return (
            <div
              key={msg.id}
              className={`flex ${isUser ? "justify-end" : "justify-start"}`}
            >
              <div
                className="message-bubble"
                data-role={isUser ? "user" : "assistant"}
                data-streaming={showCursor}
              >
                {showThinking ? (
                  <AnswerThinking />
                ) : (
                  <div className={showCursor ? "streaming-cursor" : ""}>
                    {msg.content}
                  </div>
                )}

                {(canCopy || !!msg.citations?.length) && (
                  <div className="message-citations">
                    {msg.citations?.map((c, ci) => (
                      <span
                        key={ci}
                        className="citation-chip"
                        role="note"
                        data-role={isUser ? "user" : "assistant"}
                        aria-label={`引用 ${c.source}${c.page ? `，第 ${c.page} 页` : ""}`}
                      >
                        <FileText size={12} aria-hidden="true" />
                        {c.source}
                        {c.page ? ` · 第 ${c.page} 页` : ""}
                      </span>
                    ))}
                    {canCopy && <CopyAnswer message={msg} />}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function CopyAnswer({ message }: { message: Message }) {
  const [status, setStatus] = useState<"idle" | "busy" | "copied" | "error">(
    "idle",
  );
  const label = message.citations?.length ? "复制回答和出处" : "复制回答";
  const Icon = { idle: Copy, busy: LoaderCircle, copied: Check, error: X }[
    status
  ];

  useEffect(() => {
    if (status !== "copied" && status !== "error") return;
    const timeout = window.setTimeout(() => setStatus("idle"), 2200);
    return () => window.clearTimeout(timeout);
  }, [status]);

  async function copy() {
    if (status === "busy") return;
    setStatus("busy");
    try {
      const sources = message.citations?.map(({ source, page }) =>
        page ? `${source} · 第 ${page} 页` : source,
      );
      const note = sources?.length ? `\n\n出处\n${sources.join("\n")}` : "";
      await navigator.clipboard.writeText(message.content + note);
      setStatus("copied");
    } catch {
      setStatus("error");
    }
  }

  return (
    <button
      type="button"
      className="answer-copy"
      data-status={status}
      onClick={copy}
      aria-busy={status === "busy"}
      aria-disabled={status === "busy"}
    >
      <Icon
        size={14}
        aria-hidden="true"
        className={status === "busy" ? "animate-spin" : undefined}
      />
      <span role="status">
        {
          {
            idle: label,
            busy: "正在复制",
            copied: "已复制",
            error: "复制失败，请重试",
          }[status]
        }
      </span>
    </button>
  );
}

function AnswerThinking() {
  const [stepIndex, setStepIndex] = useState(0);
  const step = THINKING_STEPS[stepIndex];

  useEffect(() => {
    const id = window.setInterval(() => {
      setStepIndex((index) => (index + 1) % THINKING_STEPS.length);
    }, 1400);
    return () => window.clearInterval(id);
  }, []);

  return (
    <div className="answer-thinking" role="status" aria-live="polite">
      <span className="thinking-core" aria-hidden="true">
        <span className="thinking-ring" />
        <span className="thinking-pulse" />
      </span>
      <span className="thinking-copy">
        <span className="thinking-title">Agent 正在准备回答</span>
        <span className="thinking-steps">
          <span className="thinking-step-text" key={step}>
            {step}
          </span>
        </span>
      </span>
    </div>
  );
}
