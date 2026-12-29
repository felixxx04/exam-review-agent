"use client";

import { useMemo, useState } from "react";
import {
  ArrowRight,
  BookOpen,
  CalendarDays,
  Check,
  LoaderCircle,
  MessageSquareText,
  Upload,
} from "lucide-react";
import { readExamDate, saveExamDate } from "@/lib/studySession";
import { api } from "@/lib/api";
import { useChatStore } from "@/stores/chatStore";
import { useQuizStore } from "@/stores/quizStore";
import type { Material } from "@/types";
import { StudyIllustration } from "@/components/StudyIllustration";
import { StudyTitle } from "@/components/StudyTitle";
import { RollingNumber } from "@/components/RollingNumber";

interface DiagnosticHomeProps {
  materials: Material[];
  materialsLoading: boolean;
  onAskOpen: () => void;
  uploading: boolean;
  onUpload: () => void;
}

const trustNotes = [
  "答案可回到课件页码",
  "资料没有依据时会说明不足",
  "答错后安排定向复习和新题复测",
];

function materialTopic(filename: string) {
  return (filename.replace(/\.[^.]+$/, "").trim() || filename).slice(0, 100);
}

function processingLabel(material: Material) {
  if (material.processing_status === "ready") return "可用于诊断";
  if (material.processing_status === "failed") return "处理失败";
  if (material.processing_status === "processing") return "正在处理";
  return "等待处理";
}

export function DiagnosticHome({
  materials,
  materialsLoading,
  onAskOpen,
  uploading,
  onUpload,
}: DiagnosticHomeProps) {
  const setMode = useChatStore((state) => state.setMode);
  const setQuestions = useQuizStore((state) => state.setQuestions);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [examDate, setExamDate] = useState(() => readExamDate() ?? "");
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedMaterials = useMemo(
    () =>
      materials.filter(
        (material) =>
          material.processing_status === "ready" &&
          selectedIds.includes(material.id),
      ),
    [materials, selectedIds],
  );
  const selectedCourseId = selectedMaterials[0]?.course_id;
  const points = Array.from(
    new Set(
      selectedMaterials.map((material) =>
        materialTopic(material.original_filename),
      ),
    ),
  );
  const tooManyPoints = points.length > 40;

  function toggleMaterial(material: Material) {
    if (material.processing_status !== "ready") return;
    setError(null);
    const current = selectedMaterials.map((item) => item.id);
    setSelectedIds(
      current.includes(material.id)
        ? current.filter((id) => id !== material.id)
        : [...current, material.id],
    );
  }

  async function generateDiagnostic() {
    if (!selectedMaterials.length || !examDate || tooManyPoints || generating)
      return;
    const previousQuestions = useQuizStore.getState().questions;
    setGenerating(true);
    setError(null);
    try {
      const scope = selectedMaterials.map(
        (material) => material.original_filename,
      );
      const result = await api.quiz.generateDiagnostic({
        knowledge_points: points,
        course_id: selectedMaterials[0].course_id,
        material_scope: scope,
      });
      if (!result.questions.length) {
        setError(
          result.refusal ??
            "所选资料暂时没有可核验页码的诊断题。请选择其他已处理资料后重试。",
        );
        return;
      }
      // A later request or a sign-out can replace the active quiz while we wait.
      if (useQuizStore.getState().questions !== previousQuestions) return;
      saveExamDate(examDate);
      setQuestions(result.questions, "期末诊断", "diagnostic", {
        courseId: selectedMaterials[0].course_id,
        uncovered: result.uncovered_knowledge_points,
      });
      if (useChatStore.getState().mode === "home") setMode("quiz");
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "诊断卷生成失败，请重试。",
      );
    } finally {
      setGenerating(false);
    }
  }

  return (
    <div className="diagnostic-home">
      <div className="diagnostic-home-main">
        <header className="diagnostic-home-intro">
          <div className="diagnostic-home-copy">
            <span className="diagnostic-home-kicker">页注 · 考前复习</span>
            <StudyTitle as="h2" />
            <p>
              导入课件和考试日期，用一份 15
              分钟诊断卷找出薄弱知识点，再通过带页码的复习任务和新题复测确认掌握。
            </p>
          </div>
        </header>

        <div className="diagnostic-home-form">
          <section
            className="diagnostic-field"
            aria-labelledby="diagnostic-material-heading"
          >
            <div className="diagnostic-field-heading">
              <span className="diagnostic-field-number" aria-hidden="true">
                {selectedMaterials.length ? <Check size={16} /> : "01"}
              </span>
              <div>
                <h3 id="diagnostic-material-heading">选课程资料</h3>
                <p aria-live="polite">
                  {selectedMaterials.length ? (
                    <>
                      已选 <RollingNumber value={selectedMaterials.length} />{" "}
                      份课件，可继续选择同一课程的资料。
                    </>
                  ) : (
                    "可多选同一课程的课件，按资料标题出题。"
                  )}
                </p>
              </div>
              <button
                className="diagnostic-upload"
                type="button"
                onClick={onUpload}
                disabled={uploading || generating}
                aria-busy={uploading}
              >
                {uploading ? (
                  <LoaderCircle
                    className="upload-spinner"
                    size={15}
                    aria-hidden="true"
                  />
                ) : (
                  <Upload size={15} aria-hidden="true" />
                )}
                {uploading ? "正在上传…" : "上传课件"}
              </button>
            </div>
            {materialsLoading && !materials.length ? (
              <p className="diagnostic-material-empty" role="status">
                正在读取课程资料…
              </p>
            ) : materials.length === 0 ? (
              <p className="diagnostic-material-empty">
                上传 PDF、DOCX 或 PPTX，处理完成后即可选择。
              </p>
            ) : (
              <div
                className="diagnostic-material-list"
                role="group"
                aria-label="选择课程资料"
              >
                {materials.map((material) => {
                  const checked = selectedMaterials.includes(material);
                  const sameCourse =
                    selectedCourseId === undefined ||
                    selectedCourseId === material.course_id;
                  const unavailable = material.processing_status !== "ready";
                  return (
                    <label
                      key={material.id}
                      className="diagnostic-material-option"
                      data-selected={checked}
                      data-disabled={unavailable || !sameCourse || generating}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={unavailable || !sameCourse || generating}
                        onChange={() => toggleMaterial(material)}
                      />
                      <span className="diagnostic-material-name">
                        {material.original_filename}
                      </span>
                      <small>
                        {sameCourse ? processingLabel(material) : "其他课程"}
                      </small>
                    </label>
                  );
                })}
              </div>
            )}
            {tooManyPoints && (
              <p className="diagnostic-form-error" role="alert">
                每次最多诊断 40 个知识点，请减少所选资料。
              </p>
            )}
          </section>

          <label
            className="diagnostic-field diagnostic-date-field"
            htmlFor="diagnostic-exam-date"
          >
            <span className="diagnostic-field-number" aria-hidden="true">
              {examDate ? <Check size={16} /> : "02"}
            </span>
            <span className="diagnostic-date-copy">
              <strong>填考试日期</strong>
              <small>用于安排复习计划。</small>
            </span>
            <span className="diagnostic-date-input-wrap">
              <CalendarDays size={16} aria-hidden="true" />
              <input
                id="diagnostic-exam-date"
                type="date"
                aria-label="填考试日期"
                disabled={generating}
                value={examDate}
                onChange={(event) => setExamDate(event.target.value)}
                required
              />
            </span>
          </label>

          {error && (
            <p className="diagnostic-form-error" role="alert">
              {error}
            </p>
          )}

          <div className="diagnostic-start-row">
            <span className="diagnostic-field-number">03</span>
            <button
              type="button"
              className="diagnostic-start-button"
              onClick={generateDiagnostic}
              aria-busy={generating}
              disabled={
                !selectedMaterials.length ||
                !examDate ||
                tooManyPoints ||
                generating
              }
            >
              {generating ? (
                <LoaderCircle
                  className="animate-spin"
                  size={17}
                  aria-hidden="true"
                />
              ) : (
                <BookOpen size={17} aria-hidden="true" />
              )}
              {generating ? "正在核对课件并生成…" : "生成15分钟诊断卷"}
              {!generating && <ArrowRight size={16} aria-hidden="true" />}
            </button>
          </div>
        </div>

        <button
          type="button"
          className="diagnostic-ask-link"
          onClick={onAskOpen}
        >
          <MessageSquareText size={15} aria-hidden="true" />
          先问课件里的具体问题
          <ArrowRight size={14} aria-hidden="true" />
        </button>
      </div>

      <aside className="diagnostic-trust-panel" aria-label="复习依据说明">
        <StudyIllustration />
        <span className="diagnostic-trust-label">每一步都能核对</span>
        <ul>
          {trustNotes.map((note) => (
            <li key={note}>
              <Check size={15} aria-hidden="true" />
              {note}
            </li>
          ))}
        </ul>
      </aside>
    </div>
  );
}
