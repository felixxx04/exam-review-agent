"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { MATERIAL_FILE_ACCEPT } from "@/lib/config";
import { conversationMessageToMessages } from "@/lib/conversationMessages";
import { getNextReadyMaterialScope, sameStringList } from "@/lib/materialScope";
import {
  getMaterialStatusIcon,
  materialStatusLabel,
} from "@/lib/materialStatus";
import { useCreateConversation } from "@/hooks/useCreateConversation";
import { useChatStore } from "@/stores/chatStore";
import type { Conversation, Material } from "@/types";
import {
  FileText,
  Download,
  Check,
  BookOpenCheck,
  ChevronRight,
  MessageSquare,
  Plus,
  FileUp,
  Trash2,
  Upload,
  X,
  Loader2,
} from "lucide-react";
import { StudyCommands } from "./StudyCommands";

interface AppSidebarProps {
  conversationsVersion: number;
  materials: Material[];
  materialsLoading: boolean;
  uploading: boolean;
  onUpload: (files: FileList | null) => Promise<void>;
  onDeleteMaterial: (id: number) => Promise<void>;
  onConversationChange: () => void;
  commandsOpen?: boolean;
  onCommandsClose?: () => void;
  isOpen?: boolean;
  onClose?: () => void;
}

export function AppSidebar({
  conversationsVersion,
  materials,
  materialsLoading,
  uploading,
  onUpload,
  onDeleteMaterial,
  onConversationChange,
  commandsOpen,
  onCommandsClose,
  isOpen = false,
  onClose = () => undefined,
}: AppSidebarProps) {
  const {
    mode,
    conversationId,
    isStreaming,
    materialScope,
    setConversationId,
    setMaterialScope,
    setMessages,
    setMode,
    startNewConversation,
  } = useChatStore();
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [loadingConversations, setLoadingConversations] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const previousReadyNamesRef = useRef<Set<string> | null>(null);
  const handleNewConversation = useCreateConversation(onConversationChange);

  const loadConversations = useCallback(async () => {
    setLoadingConversations(true);
    try {
      const data = await api.conversations.list();
      setConversations(data.conversations);
    } finally {
      setLoadingConversations(false);
    }
  }, []);

  useEffect(() => {
    loadConversations().catch(() => undefined);
  }, [loadConversations, conversationsVersion]);

  useEffect(() => {
    if (materialsLoading && materials.length === 0) return;

    const { nextScope, readyNames } = getNextReadyMaterialScope({
      materials,
      currentScope: materialScope,
      previousReadyNames: previousReadyNamesRef.current,
    });

    previousReadyNamesRef.current = readyNames;
    if (!sameStringList(nextScope, materialScope)) {
      setMaterialScope(nextScope);
    }
  }, [materials, materialsLoading, materialScope, setMaterialScope]);

  async function switchConversation(id: number) {
    const history = await api.conversations.messages(id);
    const restoredMessages = history.messages.flatMap(
      conversationMessageToMessages,
    );
    const lastScope = [...history.messages]
      .reverse()
      .find(
        (message) =>
          message.material_scope && message.material_scope.length > 0,
      )?.material_scope;

    setConversationId(id);
    setMessages(restoredMessages);
    setMaterialScope(lastScope ?? []);
    setMode("ask");
    onClose();
  }

  async function deleteConversation(id: number) {
    await api.conversations.delete(id);
    const data = await api.conversations.list();
    setConversations(data.conversations);
    onConversationChange();

    if (id !== conversationId) return;
    const fallback = data.conversations[0];
    if (fallback) {
      await switchConversation(fallback.id);
      return;
    }

    const created = await api.conversations.create();
    startNewConversation(created.id);
    onConversationChange();
  }

  function toggleScope(filename: string) {
    if (materialScope.includes(filename)) {
      setMaterialScope(materialScope.filter((item) => item !== filename));
      return;
    }
    setMaterialScope([...materialScope, filename]);
  }

  async function downloadMaterial(id: number) {
    setDownloadError(null);
    const downloadWindow = window.open("", "_blank");
    if (!downloadWindow) {
      setDownloadError("浏览器阻止了下载窗口，请允许弹出窗口后重试。");
      return;
    }

    downloadWindow.opener = null;

    try {
      const access = await api.materials.accessUrl(id);
      downloadWindow.location.href = access.url;
    } catch {
      downloadWindow.close();
      setDownloadError("下载资料失败，请重试。");
    }
  }

  useEffect(() => {
    if (!isOpen) return;
    const previous = document.activeElement;
    closeRef.current?.focus();
    return () => {
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (
          event.target instanceof Element &&
          event.target.closest(".scope-picker") &&
          sidebarRef.current?.querySelector(".scope-options")
        ) {
          return;
        }
        onClose();
      }
      if (event.key !== "Tab") return;

      const focusable = sidebarRef.current?.querySelectorAll<HTMLElement>(
        'button:not([disabled]):not([hidden]), a[href]:not([hidden]), input:not([disabled]):not([hidden]):not([type="hidden"]), textarea:not([disabled]):not([hidden])',
      );
      if (!focusable?.length) {
        event.preventDefault();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  function startConversation() {
    onClose();
    void handleNewConversation();
  }

  const openUpload = () => inputRef.current?.click();
  const emptyLibrary = !materialsLoading && !materials.length;

  return (
    <>
      <aside
        ref={sidebarRef}
        id="study-sidebar"
        className="app-sidebar"
        data-open={isOpen}
        aria-label="学习资料与会话侧栏"
        role={isOpen ? "dialog" : undefined}
        aria-modal={isOpen || undefined}
      >
        <div className="sidebar-brand">
          <svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true">
            <path
              fill="currentColor"
              d="M1 6Q9 6 15 11V29Q9 24 1 24ZM31 6Q23 6 17 11V29Q23 24 31 24Z"
            />
            <path fill="var(--color-accent)" d="M6 1Q13 2 15 9Q10 5 6 5Z" />
            <path fill="var(--color-accent)" d="M23 7L27 6V18L25 17L23 19Z" />
          </svg>
          <span>
            页注 <b>期末复习</b>
          </span>
          <button
            ref={closeRef}
            type="button"
            className="study-icon sidebar-close-button"
            onClick={onClose}
            aria-label="关闭侧栏"
          >
            <X size={19} />
          </button>
        </div>
        {mode === "ask" && (
          <button
            type="button"
            className="sidebar-new-button"
            onClick={startConversation}
            disabled={isStreaming}
          >
            <Plus size={17} />
            新建复习会话
          </button>
        )}

        <section className="sidebar-section">
          <div className="sidebar-section-title">
            <h2>文档库</h2>
            <span>{materials.length}</span>
            {!emptyLibrary && (
              <button
                type="button"
                className="study-icon"
                onClick={openUpload}
                aria-label="上传资料"
                title="上传资料"
                disabled={uploading}
              >
                {uploading ? (
                  <Loader2 size={16} className="upload-spinner" />
                ) : (
                  <Upload size={16} />
                )}
              </button>
            )}
          </div>
          <input
            ref={inputRef}
            type="file"
            multiple
            accept={MATERIAL_FILE_ACCEPT}
            hidden
            onChange={async (event) => {
              const input = event.currentTarget;
              await onUpload(input.files);
              input.value = "";
            }}
            aria-label="上传复习资料"
          />
          {downloadError && (
            <div className="sidebar-empty" role="alert">
              {downloadError}
            </div>
          )}
          {emptyLibrary && (
            <button
              type="button"
              className="sidebar-upload-button"
              onClick={openUpload}
              disabled={uploading}
              aria-label="上传资料"
            >
              {uploading ? (
                <Loader2 size={20} className="upload-spinner" />
              ) : (
                <FileUp size={20} />
              )}
              <span>{uploading ? "正在上传" : "上传资料"}</span>
              <small>PDF · DOCX · PPTX</small>
            </button>
          )}
          <div className="sidebar-list">
            {materialsLoading && !materials.length && (
              <div className="sidebar-empty">正在加载文档…</div>
            )}
            {materials.map((material) => {
              const filename = material.original_filename;
              const selected =
                mode === "ask" && materialScope.includes(filename);
              const status = material.processing_status;
              const ready = status === "ready";
              return (
                <div
                  className="material-row"
                  data-active={selected}
                  data-status={status}
                  key={material.id}
                >
                  <button
                    type="button"
                    className="material-row-main"
                    aria-pressed={mode === "ask" ? selected : undefined}
                    aria-label={filename}
                    title={`${filename} · ${materialStatusLabel[status]}`}
                    disabled={mode !== "ask" || !ready || isStreaming}
                    onClick={() => toggleScope(filename)}
                  >
                    <FileText size={16} />
                    <span className="material-name">{filename}</span>
                    <span className="material-status">
                      {ready ? (
                        selected && <Check size={15} />
                      ) : (
                        <>
                          {getMaterialStatusIcon(status)}
                          {materialStatusLabel[status]}
                        </>
                      )}
                    </span>
                  </button>
                  <div className="row-actions">
                    <button
                      type="button"
                      aria-label={`下载 ${filename}`}
                      title="下载资料"
                      className="study-icon"
                      disabled={material.storage_status !== "available"}
                      onClick={() => void downloadMaterial(material.id)}
                    >
                      <Download size={14} />
                    </button>
                    <button
                      type="button"
                      aria-label={`删除 ${filename}`}
                      title="删除资料"
                      className="study-icon delete-action"
                      onClick={() => {
                        setMaterialScope(
                          materialScope.filter((name) => name !== filename),
                        );
                        onDeleteMaterial(material.id);
                      }}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
        {mode === "ask" && (
          <section className="sidebar-section sidebar-history">
            <div className="sidebar-section-title">
              <h2>最近会话</h2>
              <span>{conversations.length}</span>
            </div>
            <div className="sidebar-list">
              {!conversations.length && (
                <div className="sidebar-empty">
                  {loadingConversations ? "正在加载会话…" : "还没有历史会话"}
                </div>
              )}
              {conversations.map((conversation) => {
                const active = conversation.id === conversationId;
                return (
                  <div
                    className="sidebar-row"
                    data-active={active}
                    key={conversation.id}
                  >
                    <button
                      type="button"
                      aria-label={`会话 ${conversation.id}`}
                      aria-current={active ? "true" : undefined}
                      aria-describedby={`conversation-title-${conversation.id}`}
                      title={conversation.title}
                      className="sidebar-row-main"
                      disabled={isStreaming}
                      onClick={() => switchConversation(conversation.id)}
                    >
                      <MessageSquare size={15} />
                      <span
                        id={`conversation-title-${conversation.id}`}
                        className="conversation-title"
                        title={conversation.title}
                      >
                        {conversation.title}
                      </span>
                      <span
                        className="conversation-meta"
                        title={`${conversation.message_count} 条消息`}
                      >
                        {conversation.message_count}
                      </span>
                    </button>
                    <div className="row-actions">
                      <button
                        type="button"
                        aria-label={`删除会话 ${conversation.id}`}
                        title="删除会话"
                        className="study-icon delete-action"
                        disabled={isStreaming}
                        onClick={() => deleteConversation(conversation.id)}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}
        <button
          type="button"
          className="sidebar-review"
          onClick={() => {
            onClose();
            setMode("review");
          }}
        >
          <BookOpenCheck size={17} />
          错题与薄弱点
          <ChevronRight size={15} />
        </button>
      </aside>
      {isOpen && (
        <div className="sidebar-scrim" onClick={onClose} aria-hidden="true" />
      )}
      {commandsOpen && onCommandsClose && (
        <StudyCommands
          conversations={conversations}
          onClose={onCommandsClose}
          onCreate={startConversation}
          onUpload={openUpload}
          uploading={uploading}
          onSwitch={switchConversation}
        />
      )}
    </>
  );
}
