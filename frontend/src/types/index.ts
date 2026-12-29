export interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
  citations?: Citation[];
  quiz?: QuizData;
  dashboard?: DashboardData;
  timestamp: number;
}

export interface Citation {
  source: string;
  page?: number;
  chunk_id?: string;
}

export interface QuizQuestion {
  id: string;
  question: string;
  question_type: "multiple_choice" | "fill_blank";
  options?: string[];
  correct: string;
  explanation?: string;
  difficulty: number;
  topic: string;
  source_chunk_ids: string[];
  knowledge_point?: string;
  citations?: QuizCitation[];
}

export interface QuizCitation {
  chunk_id: string;
  source: string;
  page_number: number | null;
  slide_number: number | null;
  location: string;
  excerpt: string;
}

export interface QuizData {
  questions: QuizQuestion[];
  topic: string;
  total: number;
}

export interface DiagnosticQuizData {
  session_id: number | null;
  course_id?: number;
  state: "diagnostic_ready" | "insufficient_evidence";
  questions: QuizQuestion[];
  covered_knowledge_points: Array<{
    knowledge_point: string;
    question_id: string;
    citations: QuizCitation[];
  }>;
  uncovered_knowledge_points: string[];
  uncovered_reasons: Record<string, string>;
  refusal?: string;
  coverage?: string;
}

export interface Material {
  id: number;
  course_id: number;
  filename: string;
  original_filename: string;
  file_type: string;
  file_size: number;
  page_count: number;
  processing_status: "pending" | "processing" | "ready" | "failed";
  storage_status: "reserved" | "available" | "deleting" | "deleted";
  chunk_count: number | null;
  error_message: string | null;
  mime_type: string | null;
  processed_at: string | null;
  created_at: string;
}

export interface Conversation {
  id: number;
  title: string;
  summary: string | null;
  message_count: number;
  last_message_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ConversationListData {
  conversations: Conversation[];
  total: number;
}

export interface ConversationMessage {
  id: number;
  conversation_id: number;
  role: "user" | "assistant" | "system";
  content: string;
  material_scope: string[] | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface LearningProfile {
  current_subject: string | null;
  review_goal: string | null;
  weak_concepts: string[];
  frequent_questions: string[];
  active_materials: string[];
  preferences: Record<string, unknown>;
  updated_at: string;
}

export interface WeakConcept {
  concept: string;
  topic: string;
  accuracy: number;
  attempt_count: number;
}

export interface DashboardData {
  weak_concepts: WeakConcept[];
  total_questions: number;
  accuracy: number;
}

export type ReviewMistakeStatus =
  "unreviewed" | "corrected" | "needs_requiz" | "mastered";

export interface ReviewMistake {
  id: string;
  question_id: string;
  question_text: string;
  question_type: "multiple_choice" | "fill_blank" | string;
  concept: string;
  topic: string;
  wrong_answer: string;
  correct_answer: string;
  explanation: string | null;
  source_material: string | null;
  source_chunk_ids: string[];
  status: ReviewMistakeStatus;
  attempt_count: number;
  last_wrong_at: string;
  correction_note: string;
  mastered_at: string | null;
  next_review_at: string | null;
  review_history: Array<Record<string, unknown>>;
  error_cause_category: ErrorCauseCategory | null;
  error_cause_label: string | null;
}

export type ErrorCauseCategory =
  "概念混淆" | "步骤错误" | "记忆遗漏" | "题意误读";

export interface AdaptiveTaskData {
  mistake_id: string;
  state: "retest_ready";
  task: {
    knowledge_point: string;
    error_cause_category: ErrorCauseCategory;
    action: string;
    evidence: Array<{
      chunk_id: string;
      source: string;
      location: string;
    }>;
  };
  retest_question: Omit<QuizQuestion, "id" | "topic" | "difficulty"> & {
    id: number;
  };
}

export interface AdaptiveRetestData {
  mistake_id: string;
  question_id: number;
  is_correct: boolean;
  state: "mastered" | "needs_review";
  mastery_updated: boolean;
  mistake: ReviewMistake;
}

export interface ReviewSummary {
  total_count: number;
  pending_count: number;
  mastered_count: number;
  corrected_count: number;
  needs_requiz_count: number;
}

export interface MistakeListData {
  mistakes: ReviewMistake[];
  summary: ReviewSummary;
  total: number;
}

export interface MistakeUpdatePayload {
  correction_note?: string;
  status?: ReviewMistakeStatus;
  mastered?: boolean;
  error_cause_category?: ErrorCauseCategory;
}

export interface DailySessionData {
  mistakes: ReviewMistake[];
  total: number;
  message: string;
}

export interface MistakeExplanationData {
  explanation: string;
}

export interface StudyPlanDay {
  day: number;
  topics: string[];
  tasks: string[];
}

export interface StudyPlanData {
  plan: StudyPlanDay[];
  message: string;
}

export interface MistakeExportData {
  format: string;
  filename: string;
  content: string;
}

export type AppMode = "home" | "ask" | "quiz" | "review";

export interface ScoreResult {
  is_correct: boolean;
  mistake_recorded: boolean;
  mistake_id?: string | null;
  possible_error_cause?: {
    label: string;
    category: ErrorCauseCategory;
    attribution_method: "configured_llm" | "fallback";
    editable: boolean;
  } | null;
  score: number;
  feedback: string;
}
