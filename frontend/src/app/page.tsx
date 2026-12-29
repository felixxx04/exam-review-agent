"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { MATERIAL_FILE_ACCEPT } from "@/lib/config";
import { conversationMessageToMessages } from "@/lib/conversationMessages";
import { useChatStream } from "@/hooks/useChatStream";
import { useMaterials } from "@/hooks/useMaterials";
import { useChatStore } from "@/stores/chatStore";
import { AppSidebar } from "@/components/AppSidebar";
import { Header } from "@/components/Header";
import { MessageList } from "@/components/MessageList";
import { ChatInput } from "@/components/ChatInput";
import { QuizCard } from "@/components/QuizCard";
import { DashboardCard } from "@/components/DashboardCard";
import { AuthGate } from "@/components/auth/AuthGate";
import type { Material } from "@/types";
import {
  BarChart3,
  ArrowUpRight,
  FileText,
  Loader2,
  MessageCircle,
  Upload,
} from "lucide-react";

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
    isStreaming,
    materialScope,
    setConversationId,
    setMaterialScope,
    setMessages,
    setMode,
  } = useChatStore();
  const {
    materials,
    loading: materialsLoading,
    uploadMaterial,
    deleteMaterial,
    refetch,
  } = useMaterials();
  const { sendMessage } = useChatStream({
    onConversationChange: refreshConversations,
  });
  const [uploading, setUploading] = useState(false);
  const [conversationsVersion, setConversationsVersion] = useState(0);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const quickUploadRef = useRef<HTMLInputElement>(null);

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
    setUploading(true);
    try {
      for (const file of Array.from(files)) {
        await uploadMaterial(file);
      }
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

  const readyMaterials = materials.filter(
    (material) => material.processing_status === "ready",
  );
  const activeMaterial =
    materials.find((material) =>
      materialScope.includes(material.original_filename),
    ) ??
    readyMaterials[0] ??
    materials[0];

  return (
    <div className="app-shell">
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
      />

      <main className="app-main">
        <Header
          onConversationChange={refreshConversations}
          onMenuOpen={() => setSidebarOpen(true)}
        />
        <div className="app-content">
          {mode === "ask" && (
            <section
              id="mode-panel-ask"
              className="ask-workspace"
              aria-label="问答工作区"
              role="tabpanel"
              aria-labelledby="mode-tab-ask"
            >
              <div className="ask-scroll-area">
                {messages.length === 0 ? (
                  <QuickActions
                    activeMaterial={activeMaterial}
                    materials={materials}
                    uploading={uploading}
                    disabled={isStreaming}
                    onUploadClick={() => quickUploadRef.current?.click()}
                    onQuestionClick={(question) => sendMessage(question)}
                    onReviewClick={() => setMode("review")}
                  />
                ) : (
                  <MessageList />
                )}
              </div>
              <input
                ref={quickUploadRef}
                type="file"
                multiple
                accept={MATERIAL_FILE_ACCEPT}
                className="hidden"
                onChange={async (event) => {
                  const input = event.currentTarget;
                  const files = input.files;
                  await handleUpload(files);
                  input.value = "";
                }}
                aria-label="上传复习资料"
              />
              <ChatInput onConversationChange={refreshConversations} />
            </section>
          )}
          {mode === "quiz" && (
            <div
              id="mode-panel-quiz"
              className="mode-panel"
              role="tabpanel"
              aria-labelledby="mode-tab-quiz"
            >
              <QuizCard />
            </div>
          )}
          {mode === "review" && (
            <div
              id="mode-panel-review"
              className="mode-panel"
              role="tabpanel"
              aria-labelledby="mode-tab-review"
            >
              <DashboardCard />
            </div>
          )}
        </div>
      </main>
    </div>
  );
}

interface QuickActionsProps {
  activeMaterial: Material | undefined;
  materials: Material[];
  uploading: boolean;
  disabled: boolean;
  onUploadClick: () => void;
  onQuestionClick: (question: string) => void;
  onReviewClick: () => void;
}

function QuickActions({
  activeMaterial,
  materials,
  uploading,
  disabled,
  onUploadClick,
  onQuestionClick,
  onReviewClick,
}: QuickActionsProps) {
  const materialName = activeMaterial?.original_filename ?? "MQ.docx";
  const materialReady = activeMaterial?.processing_status === "ready";
  const materialStatus =
    activeMaterial?.processing_status === "processing"
      ? "资料处理中"
      : activeMaterial?.processing_status === "pending"
        ? "资料排队中"
        : activeMaterial
          ? "资料暂不可用"
          : "等待上传资料";
  const canAsk = !activeMaterial || materialReady;
  const questions = [
    `请总结 ${materialName} 的考试重点`,
    `根据 ${materialName} 推荐 3 个最值得练习的问题`,
    `梳理 ${materialName} 中容易混淆的概念`,
  ];

  return (
    <div className="quick-actions">
      <div className="quick-actions-heading">
        <div className="quick-actions-heading-copy">
          <p className="eyebrow">开始复习</p>
          <h2>从当前资料开始提问</h2>
          <p>
            选择一个问题快速开始，回答会保留在当前会话中，并且始终围绕你选中的资料。
          </p>
        </div>
        <div className="quick-actions-status" role="status">
          <span aria-hidden="true" />
          {materialReady ? "资料已就绪" : materialStatus}
        </div>
      </div>

      <div className="quick-action-grid">
        <article className="quick-card quick-card-primary">
          <div className="quick-card-kicker">
            <span className="quick-card-icon">
              <MessageCircle size={20} />
            </span>
            <span>推荐起步</span>
          </div>
          <div>
            <h3>先从一个具体问题开始</h3>
            <p>点击问题会直接发送，也可以在下方输入框中改写成自己的问法。</p>
          </div>
          <div className="recommended-questions">
            {questions.map((question) => (
              <button
                type="button"
                key={question}
                onClick={() => onQuestionClick(question)}
                disabled={disabled || !canAsk}
              >
                <span>{question}</span>
                <ArrowUpRight size={16} aria-hidden="true" />
              </button>
            ))}
          </div>
        </article>

        <aside className="quick-support-column" aria-label="学习辅助操作">
          <section className="quick-context-panel">
            <div className="quick-context-header">
              <div>
                <span className="quick-context-label">当前资料</span>
                <h3>{activeMaterial?.original_filename ?? "尚未选择资料"}</h3>
              </div>
              <span className="quick-context-icon" aria-hidden="true">
                {uploading ? (
                  <Loader2 size={18} className="upload-spinner animate-spin" />
                ) : (
                  <Upload size={18} />
                )}
              </span>
            </div>
            <p>支持 PDF、DOCX、PPTX。上传后可在左侧文档库切换资料范围。</p>
            <div className="document-strip">
              {materials.length === 0 ? (
                <span className="document-chip muted">
                  <FileText size={14} />
                  上传资料后会显示在这里
                </span>
              ) : (
                materials.slice(0, 3).map((material) => (
                  <span className="document-chip" key={material.id}>
                    <FileText size={14} />
                    {material.original_filename}
                  </span>
                ))
              )}
            </div>
            <button
              type="button"
              className="quick-card-button"
              aria-label="上传资料到当前会话"
              onClick={onUploadClick}
              disabled={uploading}
            >
              {uploading ? "上传中" : "上传资料"}
            </button>
          </section>

          <section className="quick-context-panel quick-review-panel">
            <div className="quick-context-header">
              <div>
                <span className="quick-context-label">复习入口</span>
                <h3>薄弱知识点复习</h3>
              </div>
              <span className="quick-context-icon" aria-hidden="true">
                <BarChart3 size={18} />
              </span>
            </div>
            <p>查看测验后沉淀的薄弱概念，并针对低正确率内容重新练习。</p>
            <button
              type="button"
              className="quick-card-button secondary"
              onClick={onReviewClick}
            >
              查看复习面板
            </button>
          </section>
        </aside>
      </div>
    </div>
  );
}
