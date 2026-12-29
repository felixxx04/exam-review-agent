"use client";

import { useState } from "react";
import { BookOpenCheck, ExternalLink, FileText } from "lucide-react";
import { api } from "@/lib/api";
import type { AdaptiveTaskData, Material, QuizCitation } from "@/types";

type Reference = AdaptiveTaskData["task"]["evidence"][number] &
  Partial<QuizCitation>;

interface EvidencePanelProps {
  topic: string;
  citations: QuizCitation[];
  evidence?: Reference[];
  materials: Material[];
  source?: string | null;
}

export function EvidencePanel({
  topic,
  citations,
  evidence,
  materials,
  source,
}: EvidencePanelProps) {
  // Task retrieval and retest generation can cite different pages of the same file.
  const references = new Map<string, Reference>();
  for (const ref of evidence ?? []) references.set(ref.chunk_id, ref);
  for (const ref of citations) references.set(ref.chunk_id, ref);

  return (
    <aside
      className="adaptive-evidence-panel"
      aria-label="当前知识点的课件依据"
    >
      <div className="adaptive-evidence-heading">
        <span>
          <BookOpenCheck size={16} aria-hidden="true" />
          页注依据
        </span>
        <strong>{topic || "当前知识点"}</strong>
      </div>
      {references.size ? (
        <div className="adaptive-evidence-list">
          {Array.from(references.values()).map((ref) => {
            const sources = materials.filter(
              (item) =>
                item.original_filename === ref.source &&
                item.storage_status === "available",
            );
            return (
              <EvidenceItem
                key={ref.chunk_id}
                citation={ref}
                material={sources.length === 1 ? sources[0] : undefined}
                supplemental={
                  !!evidence &&
                  !evidence.some((item) => item.chunk_id === ref.chunk_id)
                }
              />
            );
          })}
        </div>
      ) : (
        <p className="adaptive-evidence-empty">
          {source && <strong>{source}</strong>}
          暂无可核验的课件片段。生成定向任务时会重新查找依据。
        </p>
      )}
    </aside>
  );
}

function EvidenceItem({
  citation,
  material,
  supplemental,
}: {
  citation: Reference;
  material?: Material;
  supplemental: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState("");
  const text = citation.excerpt?.trim();
  const page =
    citation.page_number ?? citation.location.match(/^第(\d+)页$/)?.[1];
  const canJump = page && /\.pdf$/i.test(citation.source);

  async function openSource() {
    if (!material) return;
    setError("");
    const tab = window.open("", "_blank");
    if (!tab) {
      setError("请允许浏览器打开课件窗口。");
      return;
    }
    tab.opener = null;
    try {
      const { url } = await api.materials.accessUrl(material.id, "inline");
      tab.location.href = canJump ? url.split("#")[0] + "#page=" + page : url;
    } catch {
      tab.close();
      setError("暂时无法打开原件，请重试。");
    }
  }

  return (
    <article className="adaptive-evidence-item">
      {supplemental && <small>相关题目引用</small>}
      <div className="adaptive-evidence-source">
        <FileText size={14} aria-hidden="true" />
        <span>{citation.source}</span>
      </div>
      {text ? (
        <button
          type="button"
          className="adaptive-page-link"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <b>{citation.location}</b>
          {expanded ? "收起原文上下文" : "查看原文上下文"}
        </button>
      ) : (
        <b>{citation.location}</b>
      )}
      {text ? (
        <blockquote data-expanded={expanded}>{text}</blockquote>
      ) : (
        <p>此处仅有页码，请对照课件原件。</p>
      )}
      {material && (
        <button
          type="button"
          className="adaptive-source-link"
          onClick={openSource}
        >
          {canJump ? "打开 PDF 原页" : "打开课件原件"}{" "}
          <ExternalLink size={13} aria-hidden="true" />
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </article>
  );
}
