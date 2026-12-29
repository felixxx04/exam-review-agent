"use client";

import { type CSSProperties, useEffect, useState } from "react";
import Link from "next/link";
import { clearWorkspace } from "@/stores/clearWorkspace";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { useChatStore } from "@/stores/chatStore";
import { useCreateConversation } from "@/hooks/useCreateConversation";
import { api, type AuthUser } from "@/lib/api";
import {
  BookOpenCheck,
  ClipboardCheck,
  ListChecks,
  Loader2,
  LogOut,
  Menu,
  MessageSquareText,
  Moon,
  PanelLeft,
  Search,
  ShieldCheck,
  SquarePen,
  Sun,
} from "lucide-react";
import type { AppMode } from "@/types";

const modes = [
  { key: "home", label: "诊断", icon: ClipboardCheck },
  { key: "quiz", label: "测验", icon: ListChecks },
  { key: "review", label: "复习", icon: BookOpenCheck },
  { key: "ask", label: "问答", icon: MessageSquareText },
] as const;

interface HeaderProps {
  onConversationChange?: () => void;
  onMenuOpen?: () => void;
  collapsed?: boolean;
  onToggleSidebar?: () => void;
  onCommandsOpen?: () => void;
}

export function Header({
  onConversationChange,
  onMenuOpen,
  collapsed,
  onToggleSidebar,
  onCommandsOpen,
}: HeaderProps) {
  const router = useRouter();
  const { mode, isStreaming, setMode } = useChatStore();
  const handleNewConversation = useCreateConversation(onConversationChange);
  const { resolvedTheme, setTheme } = useTheme();
  const dark = resolvedTheme === "dark";
  const [loggingOut, setLoggingOut] = useState(false);
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [mac, setMac] = useState(false);

  useEffect(() => {
    let active = true;
    setMac(/Mac|iPhone|iPad/.test(navigator.platform));
    Promise.resolve(api.auth.me())
      .then((user) => {
        if (active) setCurrentUser(user);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  async function handleLogout() {
    setLoggingOut(true);
    try {
      await api.auth.logout();
      clearWorkspace();
      router.replace("/login");
    } finally {
      setLoggingOut(false);
    }
  }

  function selectTab(key: AppMode) {
    setMode(key);
    document.getElementById(`mode-tab-${key}`)?.focus();
  }

  const name = currentUser?.display_name || currentUser?.username;
  const themeLabel = dark ? "切换到浅色模式" : "切换到深色模式";

  return (
    <header className="app-header">
      <h1 className="sr-only">AI 学习工作台</h1>
      <button
        type="button"
        className="study-icon header-menu-action"
        onClick={onMenuOpen}
        aria-label="打开侧栏"
        aria-controls="study-sidebar"
      >
        <Menu size={19} />
        <span className="mobile-brand-label" aria-hidden="true">
          页注
        </span>
      </button>
      <button
        type="button"
        className="study-icon sidebar-toggle"
        onClick={onToggleSidebar}
        aria-expanded={!collapsed}
        aria-controls="study-sidebar"
        aria-label={collapsed ? "展开侧栏" : "收起侧栏"}
        title={collapsed ? "展开侧栏" : "收起侧栏"}
      >
        <PanelLeft size={18} />
      </button>
      <nav className="study-tabs" role="tablist" aria-label="功能模式切换">
        <span
          className="study-tab-marker"
          aria-hidden="true"
          style={
            {
              "--active-tab": modes.findIndex(({ key }) => key === mode),
              "--tab-count": modes.length,
            } as CSSProperties
          }
        />
        {modes.map(({ key, label, icon: Icon }, i) => (
          <button
            type="button"
            key={key}
            role="tab"
            id={`mode-tab-${key}`}
            aria-controls={`mode-panel-${key}`}
            aria-selected={mode === key}
            tabIndex={mode === key ? 0 : -1}
            onClick={() => setMode(key)}
            onKeyDown={(event) => {
              const count = modes.length;
              const indices: Record<string, number> = {
                ArrowRight: (i + 1) % count,
                ArrowLeft: (i + count - 1) % count,
                Home: 0,
                End: count - 1,
              };
              const index = indices[event.key];
              if (index === undefined) return;
              event.preventDefault();
              selectTab(modes[index].key);
            }}
          >
            <Icon size={16} aria-hidden="true" />
            {label}
          </button>
        ))}
      </nav>
      <div className="header-actions">
        {mode === "ask" && (
          <button
            type="button"
            className="study-icon header-new"
            onClick={handleNewConversation}
            disabled={isStreaming}
            aria-label="新会话：新建复习会话"
            title="新建会话"
          >
            <SquarePen size={17} />
          </button>
        )}
        <button
          type="button"
          className="command-trigger"
          aria-label="搜索会话与命令"
          aria-haspopup="dialog"
          aria-keyshortcuts="Meta+k Control+k"
          onClick={onCommandsOpen}
        >
          <Search size={16} />
          <span>搜索与命令</span>
          <kbd>{mac ? "⌘ K" : "Ctrl K"}</kbd>
        </button>
        <button
          type="button"
          className="study-icon theme-toggle"
          onClick={() => setTheme(dark ? "light" : "dark")}
          aria-label={themeLabel}
          title={themeLabel}
        >
          <Sun size={18} aria-hidden={!dark} />
          <Moon size={17} aria-hidden={dark} />
        </button>
        {currentUser?.role === "admin" && !currentUser.is_disabled && (
          <Link
            href="/admin"
            className="study-icon"
            aria-label="管理后台"
            title="管理后台"
          >
            <ShieldCheck size={18} />
          </Link>
        )}
        {name && (
          <span className="study-avatar" title={name} aria-label={name}>
            {Array.from(name)[0]?.toUpperCase()}
          </span>
        )}
        <button
          type="button"
          className="study-icon"
          aria-label="退出登录"
          title="退出登录"
          onClick={handleLogout}
          disabled={loggingOut}
        >
          {loggingOut ? (
            <Loader2 className="animate-spin" size={17} />
          ) : (
            <LogOut size={17} />
          )}
        </button>
      </div>
    </header>
  );
}
