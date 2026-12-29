"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useChatStore } from "@/stores/chatStore";
import { useCreateConversation } from "@/hooks/useCreateConversation";
import { api, type AuthUser } from "@/lib/api";
import {
  BarChart3,
  BookOpen,
  Loader2,
  LogOut,
  Menu,
  MessageCircle,
  Plus,
  ShieldCheck,
} from "lucide-react";
import type { AppMode } from "@/types";

const modes: { key: AppMode; label: string; icon: React.ReactNode }[] = [
  { key: "ask", label: "问答", icon: <MessageCircle size={16} /> },
  { key: "quiz", label: "测验", icon: <BookOpen size={16} /> },
  { key: "review", label: "复习", icon: <BarChart3 size={16} /> },
];

interface HeaderProps {
  onConversationChange?: () => void;
  onMenuOpen?: () => void;
}

export function Header({ onConversationChange, onMenuOpen }: HeaderProps) {
  const router = useRouter();
  const { mode, isStreaming, setMode } = useChatStore();
  const handleNewConversation = useCreateConversation(onConversationChange);
  const [loggingOut, setLoggingOut] = useState(false);
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);

  useEffect(() => {
    let active = true;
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
      router.replace("/login");
    } finally {
      setLoggingOut(false);
    }
  }

  return (
    <header className="app-header">
      <div className="workspace-header-inner flex h-full items-center justify-between gap-4 px-4 sm:px-6">
        <div className="workspace-brand-group flex min-w-0 items-center gap-3">
          <button
            type="button"
            className="header-menu-action"
            onClick={onMenuOpen}
            aria-label="打开侧栏"
            title="打开侧栏"
          >
            <Menu size={20} aria-hidden="true" />
          </button>
          <div className="brand-mark" aria-hidden="true">
            AI
          </div>
          <div className="workspace-brand-copy min-w-0">
            <h1 className="truncate text-base font-semibold text-[color:var(--color-ink)] sm:text-lg">
              AI 学习工作台
            </h1>
            <p className="hidden text-xs text-[color:var(--color-muted)] sm:block">
              资料问答 · 自动测验 · 错题复习
            </p>
          </div>
        </div>

        <div className="workspace-header-actions flex items-center gap-3">
          <nav
            className="mode-pill-nav"
            role="tablist"
            aria-label="功能模式切换"
          >
            {modes.map((m, i) => {
              const active = mode === m.key;
              return (
                <button
                  key={m.key}
                  role="tab"
                  id={`mode-tab-${m.key}`}
                  aria-controls={`mode-panel-${m.key}`}
                  aria-selected={active}
                  tabIndex={active ? 0 : -1}
                  onClick={() => setMode(m.key)}
                  onKeyDown={(e) => {
                    const dirs: Record<string, number> = {
                      ArrowRight: 1,
                      ArrowLeft: -1,
                    };
                    if (dirs[e.key] !== undefined) {
                      e.preventDefault();
                      const next =
                        (i + dirs[e.key] + modes.length) % modes.length;
                      setMode(modes[next].key);
                      (
                        e.currentTarget.parentElement?.children[next] as
                          HTMLButtonElement | undefined
                      )?.focus();
                    }
                  }}
                  className="mode-pill"
                  data-active={active}
                >
                  {m.icon}
                  <span>{m.label}</span>
                </button>
              );
            })}
          </nav>

          <button
            type="button"
            onClick={handleNewConversation}
            disabled={isStreaming}
            className="primary-action"
            aria-label="新会话：新建复习会话"
            title="新会话：新建复习会话"
          >
            <Plus size={16} aria-hidden="true" />
            <span className="hidden sm:inline">新会话</span>
          </button>

          {currentUser?.role === "admin" && !currentUser.is_disabled && (
            <Link
              href="/admin"
              className="header-icon-action"
              aria-label="管理后台"
              title="管理后台"
            >
              <ShieldCheck size={18} aria-hidden="true" />
            </Link>
          )}

          <button
            type="button"
            className="header-icon-action"
            aria-label="退出登录"
            title="退出登录"
            onClick={handleLogout}
            disabled={loggingOut}
          >
            {loggingOut ? (
              <Loader2 className="animate-spin" size={18} aria-hidden="true" />
            ) : (
              <LogOut size={18} aria-hidden="true" />
            )}
          </button>
        </div>
      </div>
    </header>
  );
}
