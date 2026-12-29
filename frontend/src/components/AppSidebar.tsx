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
  History,
  Plus,
  Trash2,
  Upload,
  X,
  Loader2,
} from "lucide-react";

interface AppSidebarProps {
  conversationsVersion: number;
  materials: Material[];
  materialsLoading: boolean;
  uploading: boolean;
  onUpload: (files: FileList | null) => Promise<void>;
  onDeleteMaterial: (id: number) => Promise<void>;
  onConversationChange: () => void;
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
  isOpen = false,
  onClose = () => undefined,
}: AppSidebarProps) {
  const {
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
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  return (
    <>
      <aside
        className="app-sidebar"
        data-open={isOpen}
        aria-label="学习资料与会话侧栏"
      >
        <button
          type="button"
          className="sidebar-close-button"
          onClick={onClose}
          aria-label="关闭侧栏"
          title="关闭侧栏"
        >
          <X size={20} aria-hidden="true" />
        </button>
        <section className="sidebar-section">
          <div className="sidebar-section-title">
            <History size={15} />
            <span>会话列表</span>
          </div>
          <button
            type="button"
            className="sidebar-new-button"
            onClick={handleNewConversation}
            disabled={isStreaming}
          >
            <Plus size={15} />
            新建复习会话
          </button>
          <div className="sidebar-list">
            {loadingConversations && conversations.length === 0 && (
              <div className="sidebar-empty">正在加载会话</div>
            )}
            {!loadingConversations && conversations.length === 0 && (
              <div className="sidebar-empty">还没有历史会话</div>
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
                    className="sidebar-row-main"
                    onClick={() => switchConversation(conversation.id)}
                  >
                    <span
                      className="conversation-title"
                      title={conversation.title}
                    >
                      {conversation.title}
                    </span>
                    <span className="conversation-meta">
                      {conversation.message_count} 条消息
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label={`删除会话 ${conversation.id}`}
                    className="sidebar-icon-button"
                    onClick={() => deleteConversation(conversation.id)}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              );
            })}
          </div>
        </section>

        <section className="sidebar-section">
          <div className="sidebar-section-title">
            <FileText size={15} />
            <span>文档库</span>
          </div>
          <button
            type="button"
            className="sidebar-upload-button"
            onClick={() => !uploading && inputRef.current?.click()}
            disabled={uploading}
          >
            {uploading ? (
              <Loader2 size={15} className="upload-spinner animate-spin" />
            ) : (
              <Upload size={15} />
            )}
            上传资料
          </button>
          <input
            ref={inputRef}
            type="file"
            multiple
            accept={MATERIAL_FILE_ACCEPT}
            className="hidden"
            onChange={async (event) => {
              const input = event.currentTarget;
              const files = input.files;
              await onUpload(files);
              input.value = "";
            }}
            aria-label="上传复习资料"
          />
          {downloadError && (
            <div className="sidebar-empty" role="alert">
              {downloadError}
            </div>
          )}
          <div className="sidebar-list">
            {materialsLoading && materials.length === 0 && (
              <div className="sidebar-empty">正在加载文档</div>
            )}
            {!materialsLoading && materials.length === 0 && (
              <div className="sidebar-empty">上传资料后会显示在这里</div>
            )}
            {materials.map((material) => {
              const selected = materialScope.includes(
                material.original_filename,
              );
              return (
                <div
                  className="material-row"
                  data-active={selected}
                  data-status={material.processing_status}
                  key={material.id}
                >
                  <button
                    type="button"
                    className="material-row-main"
                    onClick={() => toggleScope(material.original_filename)}
                  >
                    <FileText size={15} />
                    <span className="min-w-0 flex-1 truncate">
                      {material.original_filename}
                    </span>
                    <span
                      className="material-status"
                      title={materialStatusLabel[material.processing_status]}
                    >
                      {getMaterialStatusIcon(material.processing_status)}
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label={`删除 ${material.original_filename}`}
                    className="sidebar-icon-button sidebar-icon-button-material-delete"
                    onClick={() => {
                      setMaterialScope(
                        materialScope.filter(
                          (filename) => filename !== material.original_filename,
                        ),
                      );
                      onDeleteMaterial(material.id);
                    }}
                  >
                    <X size={14} />
                  </button>
                  <button
                    type="button"
                    aria-label={`下载 ${material.original_filename}`}
                    title="下载资料"
                    className="sidebar-icon-button"
                    disabled={material.storage_status !== "available"}
                    onClick={() => {
                      void downloadMaterial(material.id);
                    }}
                  >
                    <Download size={14} />
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      </aside>
      {isOpen ? (
        <button
          type="button"
          className="sidebar-scrim"
          onClick={onClose}
          aria-label="关闭侧栏"
        />
      ) : null}
    </>
  );
}
