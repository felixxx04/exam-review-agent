"use client";

import { useEffect, useRef, useState } from "react";
import { useChatStream } from "@/hooks/useChatStream";
import { useChatStore } from "@/stores/chatStore";
import type { Material } from "@/types";
import {
  ArrowUp,
  ArrowUpRight,
  BookOpen,
  CalendarDays,
  Check,
  ChevronDown,
  FileText,
  GitCompareArrows,
  ListTree,
  Loader2,
  Paperclip,
  PencilLine,
  RefreshCw,
  Square,
} from "lucide-react";
import { StudyIllustration } from "./StudyIllustration";

interface ChatInputProps {
  onConversationChange?: () => void;
  materials?: Material[];
  uploading?: boolean;
  onUploadClick?: () => void;
}

const suggestions = [
  [
    [ListTree, "梳理考点", "总结考试重点，按重要程度排序"],
    [GitCompareArrows, "辨析概念", "对比容易混淆的概念，举例说明区别"],
    [PencilLine, "自测练习", "推荐 3 个最值得练习的问题"],
  ],
  [
    [ListTree, "串联知识", "用大纲整理各章节之间的联系"],
    [GitCompareArrows, "查漏补缺", "列出常见的理解误区和纠正方法"],
    [PencilLine, "模拟测验", "出 5 道单选题，检验我对核心概念的掌握"],
  ],
] as const;

export function ChatInput({
  onConversationChange,
  materials = [],
  uploading,
  onUploadClick,
}: ChatInputProps) {
  const [text, setText] = useState("");
  const [group, setGroup] = useState(0);
  const [dateLabel, setDateLabel] = useState("");
  const { sendMessage, abort } = useChatStream({ onConversationChange });
  const { isStreaming, messages, materialScope } = useChatStore();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const welcome = messages.length === 0;

  useEffect(() => {
    setDateLabel(
      new Date().toLocaleDateString("zh-CN", {
        month: "long",
        day: "numeric",
        weekday: "long",
      }),
    );
  }, []);
  const ready = materials.filter((m) => m.processing_status === "ready");
  const processing = materials.some((m) =>
    ["pending", "processing"].includes(m.processing_status),
  );
  const waitingForMaterials = processing && ready.length === 0;
  const context = materialScope.length === 1
    ? `《${materialScope[0]}》`
    : "课程资料";

  function submit() {
    if (!text.trim() || isStreaming || waitingForMaterials) return;
    void sendMessage(text.trim());
    setText("");
    if (textareaRef.current) textareaRef.current.style.height = "auto";
  }

  return (
    <div className="chat-input-dock">
      {welcome && (
        <div className="study-intro">
          <div>
            <span className="study-date">
              <CalendarDays size={14} />
              {dateLabel}
            </span>
            <h2>今天想<span>复习</span>什么？</h2>
            <p role="status">
              {ready.length
                ? "围绕课件提问，回答会标注引用出处。"
                : processing
                  ? "课件正在处理，完成后会自动加入提问范围。"
                  : materials.length
                    ? "资料处理失败，请重新上传课件。"
                    : "上传课件或笔记，提问时就能查阅引用出处。"}
            </p>
          </div>
          <StudyIllustration />
        </div>
      )}
      <div className="chat-input-shell">
        <textarea
          id="study-question"
          ref={textareaRef}
          value={text}
          onChange={(event) => {
            const input = event.currentTarget;
            setText(input.value);
            input.style.height = "auto";
            input.style.height = `${Math.min(input.scrollHeight, 160)}px`;
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (
              event.key === "Enter" &&
              !event.shiftKey &&
              !waitingForMaterials
            ) {
              event.preventDefault();
              submit();
            }
          }}
          placeholder={
            isStreaming
              ? "等待回复…"
              : welcome
                ? "输入你的问题，或让助手出几道练习题…"
                : "输入你的问题，继续追问…"
          }
          readOnly={isStreaming}
          disabled={waitingForMaterials}
          rows={1}
          className="chat-textarea"
          aria-label="输入问题"
          aria-keyshortcuts="/"
        />
        <div className="chat-toolbar">
          {onUploadClick && (
            <button
              type="button"
              className="attach-button"
              onClick={onUploadClick}
              disabled={uploading}
              aria-label="上传资料到当前会话"
              title="上传资料到当前会话"
            >
              {uploading ? (
                <Loader2 size={16} className="upload-spinner" />
              ) : (
                <Paperclip size={16} />
              )}
              {!ready.length && (uploading ? "上传中" : "上传资料")}
            </button>
          )}
          {ready.length > 0 && <ScopePicker ready={ready} welcome={welcome} />}
          <span className="input-hint">
            {isStreaming ? "正在生成" : "Shift + Enter 换行"}
          </span>
          <button
            type="button"
            onClick={isStreaming ? abort : submit}
            disabled={
              !isStreaming && (!text.trim() || waitingForMaterials)
            }
            className="chat-send-button"
            data-streaming={isStreaming}
            aria-label={isStreaming ? "停止生成" : "发送"}
            title={isStreaming ? "停止生成" : "发送 (Enter)"}
          >
            {isStreaming ? (
              <Square size={14} fill="currentColor" />
            ) : (
              <ArrowUp size={20} strokeWidth={2.3} />
            )}
          </button>
        </div>
      </div>

      {welcome && (
        <section className="study-suggestions">
          <div className="suggestions-heading">
            <h3>从当前资料开始提问</h3>
            <button type="button" onClick={() => setGroup(1 - group)}>
              <RefreshCw size={13} />
              换一组
            </button>
          </div>
          <div key={group} className="suggestion-list">
            {suggestions[group].map(([Icon, name, prompt]) => (
              <button
                type="button"
                key={name}
                onClick={() => {
                  textareaRef.current?.focus();
                  void sendMessage(`请结合${context}，${prompt}。`);
                }}
                disabled={isStreaming || (!!materials.length && !ready.length)}
              >
                <span className="prompt-mark"><Icon size={17} /></span>
                <strong>{name}</strong>
                <span>{prompt}</span>
                <ArrowUpRight size={16} />
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function ScopePicker({ ready, welcome }: { ready: Material[]; welcome: boolean }) {
  const { materialScope, setMaterialScope, mode } = useChatStore();
  const [open, setOpen] = useState(false);
  const { isStreaming } = useChatStore();
  const picker = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    function dismiss(event: PointerEvent) {
      if (!picker.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);

  useEffect(() => setOpen(false), [mode, welcome]);

  const label = !materialScope.length
    ? `全部资料 · ${ready.length}`
    : materialScope.length === 1
      ? materialScope[0]
      : `已选 ${materialScope.length} 份资料`;

  return (
    <div
      className="scope-picker"
      ref={picker}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <button
        type="button"
        className="scope-trigger"
        ref={trigger}
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        title={label}
        disabled={isStreaming}
      >
        <BookOpen size={15} />
        <span>{label}</span>
        <ChevronDown size={13} />
      </button>
      {open && (
        <div className="scope-options" role="group" aria-label="提问范围">
          <button
            type="button"
            aria-pressed={!materialScope.length}
            disabled={isStreaming}
            onClick={() => setMaterialScope([])}
          >
            <BookOpen size={15} />
            <span>全部资料</span>
            {!materialScope.length && <Check size={15} />}
          </button>
          {ready.map(({ id, original_filename: filename }) => {
            const selected = materialScope.includes(filename);
            return (
              <button
                key={id}
                type="button"
                aria-pressed={selected}
                disabled={isStreaming}
                onClick={() => setMaterialScope(
                  selected
                    ? materialScope.filter((name) => name !== filename)
                    : [...materialScope, filename],
                )}
              >
                <FileText size={15} />
                <span>{filename}</span>
                {selected && <Check size={15} />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
