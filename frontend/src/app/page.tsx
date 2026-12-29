"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { MATERIAL_FILE_ACCEPT } from "@/lib/config";
import { conversationMessageToMessages } from "@/lib/conversationMessages";
import "./workspace.css";
import "./study.css";
import { useMaterials } from "@/hooks/useMaterials";
import { useChatStore } from "@/stores/chatStore";
import { AppSidebar } from "@/components/AppSidebar";
import { Header } from "@/components/Header";
import { MessageList } from "@/components/MessageList";
import { ChatInput } from "@/components/ChatInput";
import { QuizCard } from "@/components/QuizCard";
import { DashboardCard } from "@/components/DashboardCard";
import { AuthGate } from "@/components/auth/AuthGate";
import { DiagnosticHome } from "@/components/DiagnosticHome";

export default function Home() {
  return (
    <AuthGate>
      <Workspace />
    </AuthGate>
  );
}

function Workspace() {
  const {
    messages,
    mode,
    setMode,
    materialScope,
    setConversationId,
    setMaterialScope,
    setMessages,
  } = useChatStore();
  const {
    materials,
    loading: materialsLoading,
    uploadMaterial,
    deleteMaterial,
    refetch,
  } = useMaterials();
  const [commandsOpen, setCommandsOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [conversationsVersion, setConversationsVersion] = useState(0);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const quickUploadRef = useRef<HTMLInputElement>(null);
  const [uploadError, setUploadError] = useState("");

  useEffect(() => {
    const media = window.matchMedia("(max-width: 760px)");
    const resetDrawer = () => setSidebarOpen(false);
    media.addEventListener("change", resetDrawer);
    return () => media.removeEventListener("change", resetDrawer);
  }, []);

  useEffect(() => {
    function handleShortcut(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        sidebarOpen ||
        document.querySelector(
          'dialog[open], [role="dialog"][data-state="open"]',
        )
      )
        return;

      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (!event.repeat) setCommandsOpen((open) => !open);
      } else if (
        event.key === "/" &&
        !event.metaKey &&
        !event.ctrlKey &&
        !commandsOpen &&
        mode === "ask" &&
        !(
          event.target instanceof HTMLElement &&
          event.target.closest("input, textarea, select, [contenteditable]")
        )
      ) {
        event.preventDefault();
        document.getElementById("study-question")?.focus();
      }
    }
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, [commandsOpen, mode, sidebarOpen]);

  useEffect(() => {
    let cancelled = false;

    async function loadConversation() {
      const conversation = await api.conversations.active();
      const history = await api.conversations.messages(conversation.id);
      if (cancelled) return;

      setConversationId(conversation.id);
      setMessages(history.messages.flatMap(conversationMessageToMessages));
      const lastScope = [...history.messages]
        .reverse()
        .find(
          (message) =>
            message.material_scope && message.material_scope.length > 0,
        )?.material_scope;
      setMaterialScope(lastScope ?? []);
    }

    loadConversation().catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [setConversationId, setMaterialScope, setMessages]);

  useEffect(() => {
    const hasPending = materials.some(
      (material) =>
        material.processing_status === "pending" ||
        material.processing_status === "processing",
    );
    if (!hasPending) return;

    const id = window.setInterval(refetch, 3000);
    return () => window.clearInterval(id);
  }, [materials, refetch]);

  async function handleUpload(files: FileList | null) {
    if (!files || files.length === 0) return;
    setUploadError("");
    setUploading(true);
    try {
      for (const file of Array.from(files)) {
        await uploadMaterial(file);
      }
    } catch {
      setUploadError("资料上传失败，请检查文件后重试。");
    } finally {
      setUploading(false);
    }
  }

  async function handleDeleteMaterial(id: number) {
    const material = materials.find((item) => item.id === id);
    await deleteMaterial(id);
    if (!material) return;

    setMaterialScope(
      materialScope.filter(
        (filename) => filename !== material.original_filename,
      ),
    );
  }

  function refreshConversations() {
    setConversationsVersion((version) => version + 1);
  }

  return (
    <div className="app-shell" data-collapsed={collapsed} data-mode={mode}>
      <AppSidebar
        conversationsVersion={conversationsVersion}
        materials={materials}
        materialsLoading={materialsLoading}
        uploading={uploading}
        onUpload={handleUpload}
        onDeleteMaterial={handleDeleteMaterial}
        onConversationChange={refreshConversations}
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        commandsOpen={commandsOpen}
        onCommandsClose={() => setCommandsOpen(false)}
      />
      <input
        ref={quickUploadRef}
        type="file"
        multiple
        accept={MATERIAL_FILE_ACCEPT}
        hidden
        onChange={async (event) => {
          const input = event.currentTarget;
          await handleUpload(input.files);
          input.value = "";
        }}
        aria-label="添加课件"
      />
      {uploadError && (
        <div className="upload-notice">
          <span role="alert">{uploadError}</span>
          <button
            type="button"
            aria-label="关闭上传提示"
            onClick={() => setUploadError("")}
          >
            关闭
          </button>
        </div>
      )}
      <main className="app-main" inert={sidebarOpen}>
        <Header
          onConversationChange={refreshConversations}
          onMenuOpen={() => setSidebarOpen(true)}
          collapsed={collapsed}
          onToggleSidebar={() => setCollapsed(!collapsed)}
          onCommandsOpen={() => setCommandsOpen(true)}
        />
        <div className="app-content">
          <section
            hidden={mode !== "home"}
            id="mode-panel-home"
            className="mode-panel diagnostic-home-panel"
            role="tabpanel"
            aria-labelledby="mode-tab-home"
          >
            <DiagnosticHome
              materials={materials}
              materialsLoading={materialsLoading}
              uploading={uploading}
              onUpload={() => quickUploadRef.current?.click()}
              onAskOpen={() => setMode("ask")}
            />
          </section>
          <section
            id="mode-panel-ask"
            className="ask-workspace"
            aria-label="问答工作区"
            role="tabpanel"
            aria-labelledby="mode-tab-ask"
            hidden={mode !== "ask"}
            data-empty={messages.length === 0}
          >
            {messages.length > 0 && (
              <div className="ask-scroll-area">
                <MessageList />
              </div>
            )}
            <ChatInput
              onConversationChange={refreshConversations}
              materials={materials}
              uploading={uploading}
              onUploadClick={() => quickUploadRef.current?.click()}
            />
          </section>
          <div
            hidden={mode !== "quiz"}
            id="mode-panel-quiz"
            className="mode-panel"
            role="tabpanel"
            aria-labelledby="mode-tab-quiz"
          >
            <QuizCard materials={materials} />
          </div>
          {mode === "review" && (
            <div
              id="mode-panel-review"
              className="mode-panel"
              role="tabpanel"
              aria-labelledby="mode-tab-review"
            >
              <DashboardCard materials={materials} />
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
