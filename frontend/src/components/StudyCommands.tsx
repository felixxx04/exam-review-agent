"use client";

import { useEffect, useRef, useState } from "react";
import { useTheme } from "next-themes";
import {
  BookOpenCheck,
  ClipboardCheck,
  CornerDownLeft,
  ListChecks,
  MessageSquare,
  Monitor,
  Plus,
  Search,
  SquarePen,
  Upload,
  X,
} from "lucide-react";
import { useChatStore } from "@/stores/chatStore";
import type { Conversation } from "@/types";

interface StudyCommandsProps {
  conversations: Conversation[];
  onClose: () => void;
  onCreate: () => void;
  onSwitch: (id: number) => void;
  uploading: boolean;
  onUpload: () => void;
}

export function StudyCommands({
  conversations,
  onClose,
  onCreate,
  onSwitch,
  uploading,
  onUpload,
}: StudyCommandsProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const { setMode, isStreaming } = useChatStore();
  const { setTheme } = useTheme();

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  const commands: {
    label: string;
    icon: typeof SquarePen;
    run: () => void;
    disabled?: boolean;
  }[] = [
    { label: "开始诊断", icon: ClipboardCheck, run: () => setMode("home") },
    {
      label: "在问答中提问",
      icon: SquarePen,
      run: () => {
        setMode("ask");
        requestAnimationFrame(() =>
          document.getElementById("study-question")?.focus(),
        );
      },
    },
    { label: "新建复习会话", icon: Plus, run: onCreate, disabled: isStreaming },
    { label: "上传资料", icon: Upload, run: onUpload, disabled: uploading },
    { label: "打开测验", icon: ListChecks, run: () => setMode("quiz") },
    {
      label: "复习错题与薄弱点",
      icon: BookOpenCheck,
      run: () => setMode("review"),
    },
    { label: "主题跟随系统", icon: Monitor, run: () => setTheme("system") },
    ...conversations.map(({ id, title }) => ({
      label: title,
      icon: MessageSquare,
      run: () => onSwitch(id),
      disabled: isStreaming,
    })),
  ].filter(
    (item) =>
      !item.disabled &&
      item.label.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const active = index < commands.length ? index : 0;

  function execute(i: number) {
    if (!commands[i]) return;
    dialog.current?.close();
    onClose();
    commands[i].run();
  }

  return (
    <dialog
      className="study-commands"
      ref={dialog}
      aria-label="搜索会话与命令"
      onCancel={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="command-search">
        <Search size={18} />
        <input
          role="combobox"
          autoFocus
          aria-label="搜索会话与命令"
          aria-expanded="true"
          aria-controls="study-options"
          aria-activedescendant={
            commands.length ? `command-${active}` : undefined
          }
          placeholder="搜索会话与命令…"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setIndex(0);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || !commands.length) return;
            if (event.key === "Enter") {
              event.preventDefault();
              execute(active);
            }
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              const delta = event.key === "ArrowDown" ? 1 : -1;
              const next = (active + delta + commands.length) % commands.length;
              setIndex(next);
              document.getElementById(`command-${next}`)?.scrollIntoView({
                block: "nearest",
              });
            }
          }}
        />
        <button
          type="button"
          className="study-icon"
          aria-label="关闭搜索"
          onClick={onClose}
        >
          <X size={16} />
        </button>
      </div>
      <div className="command-list" role="listbox" id="study-options">
        {commands.map(({ icon: Icon, label }, i) => (
          <button
            type="button"
            key={i}
            id={`command-${i}`}
            role="option"
            aria-selected={active === i}
            tabIndex={-1}
            onPointerMove={() => setIndex(i)}
            onClick={() => execute(i)}
          >
            <Icon size={16} />
            <span>{label}</span>
            {active === i && <CornerDownLeft size={15} />}
          </button>
        ))}
        {!commands.length && <p>没有匹配的会话或命令</p>}
      </div>
      <footer>↑ ↓ 选择　 Enter 确认　 Esc 关闭</footer>
    </dialog>
  );
}
