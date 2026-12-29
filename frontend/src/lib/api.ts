import type {
  Conversation,
  ConversationListData,
  ConversationMessage,
  AdaptiveRetestData,
  AdaptiveTaskData,
  DailySessionData,
  DashboardData,
  DiagnosticQuizData,
  LearningProfile,
  Material,
  MistakeExportData,
  MistakeExplanationData,
  MistakeListData,
  MistakeUpdatePayload,
  QuizData,
  ReviewMistake,
  ScoreResult,
  StudyPlanData,
} from "@/types";
import { API_BASE } from "@/lib/config";

interface MaterialListData {
  materials: Material[];
  total: number;
}

export interface MaterialAccessUrl {
  url: string;
  expires_in_seconds: number;
}

interface ConversationMessagesData {
  conversation_id: number;
  messages: ConversationMessage[];
}

interface QuizSubmitPayload {
  questionId: string;
  courseId?: number;
  correctAnswer: string;
  studentAnswer: string;
  questionType: string;
  concept: string;
  topic: string;
  questionText: string;
  explanation: string;
  sourceChunkIds: string[];
  sourceMaterial: string | null;
}

interface MistakeListParams {
  status?: string;
  concept?: string;
  topic?: string;
  question_type?: string;
  search?: string;
  sort?: string;
  limit?: number;
  offset?: number;
}

interface ApiEnvelope<T> {
  success: boolean;
  data: T | null;
  error: { code: string; message: string } | null;
  meta: Record<string, unknown> | null;
}

export interface AuthUser {
  id: number;
  username: string;
  display_name: string;
  role: "admin" | "user";
  is_disabled: boolean;
  created_at: string;
}

export interface AdminUser extends AuthUser {
  file_limit: number;
  storage_limit_bytes: number;
}

export interface AdminInvite {
  id: number;
  max_uses: number;
  use_count: number;
  expires_at: string;
  disabled_at: string | null;
  created_at?: string;
}

export interface CreatedAdminInvite extends AdminInvite {
  code: string;
}

export interface AdminMaterialJob {
  public_id: string;
  material_id: number;
  status: string;
  progress_percent: number;
  current_step: string | null;
  attempt_count: number;
  max_attempts: number;
  priority: number;
  available_at: string;
  error_code: string | null;
  error_message: string | null;
  created_at: string;
  started_at?: string | null;
  completed_at?: string | null;
}

export interface AdminList<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
}

export interface AuthSession {
  user: AuthUser;
  access_expires_at: string;
  refresh_expires_at: string;
}

export interface RegisterPayload {
  username: string;
  password: string;
  inviteCode: string;
  displayName?: string;
}

export const AUTH_REQUIRED_EVENT = "exam-review:auth-required";

let refreshPromise: Promise<AuthSession> | null = null;

export function getCsrfToken(): string {
  if (typeof document === "undefined") return "";
  const entry = document.cookie
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith("csrf_token="));
  return entry ? decodeURIComponent(entry.slice("csrf_token=".length)) : "";
}

function rawFetch(input: RequestInfo | URL, init: RequestInit = {}) {
  const method = (init.method ?? "GET").toUpperCase();
  const headers = Object.fromEntries(new Headers(init.headers).entries());
  if (["POST", "PUT", "PATCH", "DELETE"].includes(method)) {
    const csrfToken = getCsrfToken();
    if (csrfToken) headers["X-CSRF-Token"] = csrfToken;
  }
  return globalThis.fetch(input, {
    ...init,
    credentials: "include",
    headers,
  });
}

function isSessionEndpoint(input: RequestInfo | URL): boolean {
  const url = new URL(String(input), "http://local");
  return [
    "/api/auth/login",
    "/api/auth/register",
    "/api/auth/refresh",
    "/api/auth/logout",
  ].includes(url.pathname);
}

export function signalAuthRequired(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(AUTH_REQUIRED_EVENT));
  }
}

export function refreshSession(): Promise<AuthSession> {
  if (!refreshPromise) {
    refreshPromise = rawFetch(`${API_BASE}/api/auth/refresh`, {
      method: "POST",
    })
      .then((response) => unwrap<AuthSession>(response))
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

async function fetch(input: RequestInfo | URL, init: RequestInit = {}) {
  const response = await rawFetch(input, init);
  if (response.status !== 401 || isSessionEndpoint(input)) {
    return response;
  }

  try {
    await refreshSession();
  } catch {
    signalAuthRequired();
    return response;
  }

  const retried = await rawFetch(input, init);
  if (retried.status === 401) {
    signalAuthRequired();
  }
  return retried;
}

async function unwrap<T>(response: Response): Promise<T> {
  const body = (await response.json()) as ApiEnvelope<T> & {
    detail?:
      | string
      | { message: string }
      | Array<{ msg?: string; loc?: Array<string | number> }>;
  };
  if (!body.success) {
    const validationMessage = Array.isArray(body.detail)
      ? body.detail
          .map((item) => item.msg)
          .filter((message): message is string => Boolean(message))
          .join("；")
      : typeof body.detail === "string"
        ? body.detail
        : body.detail?.message;
    throw new Error(
      body.error?.message ?? validationMessage ?? "Request failed",
    );
  }
  return body.data as T;
}

async function unwrapWithMeta<T>(
  response: Response,
): Promise<{ data: T; meta: Record<string, unknown> }> {
  const body: ApiEnvelope<T> = await response.json();
  if (!body.success) {
    throw new Error(body.error?.message ?? "Request failed");
  }
  return { data: body.data as T, meta: body.meta ?? {} };
}

function paged<T>(data: T[], meta: Record<string, unknown>): AdminList<T> {
  return {
    items: data,
    total: Number(meta.total ?? data.length),
    limit: Number(meta.limit ?? data.length),
    offset: Number(meta.offset ?? 0),
  };
}

export const api = {
  auth: {
    login: (username: string, password: string) =>
      fetch(`${API_BASE}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      }).then((response) => unwrap<AuthSession>(response)),

    register: (payload: RegisterPayload) =>
      fetch(`${API_BASE}/api/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: payload.username,
          password: payload.password,
          invite_code: payload.inviteCode,
          display_name: payload.displayName || undefined,
        }),
      }).then((response) => unwrap<AuthSession>(response)),

    refresh: refreshSession,

    logout: () =>
      fetch(`${API_BASE}/api/auth/logout`, { method: "POST" }).then(
        (response) => unwrap<{ status: string }>(response),
      ),

    me: () =>
      fetch(`${API_BASE}/api/auth/me`).then((response) =>
        unwrap<AuthUser>(response),
      ),
  },

  conversations: {
    active: () =>
      fetch(`${API_BASE}/api/conversations/active`).then((r) =>
        unwrap<Conversation>(r),
      ),

    list: () =>
      fetch(`${API_BASE}/api/conversations`).then((r) =>
        unwrap<ConversationListData>(r),
      ),

    create: () =>
      fetch(`${API_BASE}/api/conversations`, { method: "POST" }).then((r) =>
        unwrap<Conversation>(r),
      ),

    delete: (id: number) =>
      fetch(`${API_BASE}/api/conversations/${id}`, { method: "DELETE" }).then(
        (r) => unwrap<unknown>(r),
      ),

    messages: (id: number) =>
      fetch(`${API_BASE}/api/conversations/${id}/messages`).then((r) =>
        unwrap<ConversationMessagesData>(r),
      ),
  },

  materials: {
    list: () =>
      fetch(`${API_BASE}/api/materials`).then((r) =>
        unwrap<MaterialListData>(r),
      ),

    upload: (file: File) => {
      const fd = new FormData();
      fd.append("file", file);
      return fetch(`${API_BASE}/api/materials`, {
        method: "POST",
        body: fd,
      }).then((r) => unwrap<Material>(r));
    },

    delete: (id: number) =>
      fetch(`${API_BASE}/api/materials/${id}`, { method: "DELETE" }).then((r) =>
        unwrap<unknown>(r),
      ),

    accessUrl: (
      id: number,
      disposition: "inline" | "attachment" = "attachment",
    ) =>
      fetch(
        `${API_BASE}/api/materials/${id}/access-url?disposition=${disposition}`,
      ).then((r) => unwrap<MaterialAccessUrl>(r)),
  },

  quiz: {
    generateDiagnostic: (payload: {
      knowledge_points: string[];
      course_id: number;
      material_scope: string[];
    }) =>
      fetch(`${API_BASE}/api/quiz/diagnostic/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }).then((r) => unwrap<DiagnosticQuizData>(r)),

    generate: (topic: string, difficulty: number, count: number) =>
      fetch(`${API_BASE}/api/quiz/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ topic, difficulty, count }),
      }).then((r) => unwrap<QuizData>(r)),

    submit: (payload: QuizSubmitPayload) =>
      fetch(`${API_BASE}/api/quiz/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question_id: payload.questionId,
          course_id: payload.courseId,
          correct_answer: payload.correctAnswer,
          student_answer: payload.studentAnswer,
          question_type: payload.questionType,
          concept: payload.concept,
          topic: payload.topic,
          question_text: payload.questionText,
          explanation: payload.explanation,
          source_chunk_ids: payload.sourceChunkIds,
          source_material: payload.sourceMaterial,
        }),
      }).then((r) => unwrap<ScoreResult>(r)),
  },

  review: {
    weakPoints: () =>
      fetch(`${API_BASE}/api/review/weak-points`).then((r) =>
        unwrap<DashboardData>(r),
      ),

    mistakes: (params: MistakeListParams = {}) => {
      const search = new URLSearchParams();
      Object.entries(params).forEach(([key, value]) => {
        if (value !== undefined && value !== "" && value !== null) {
          search.set(key, String(value));
        }
      });
      const query = search.toString();
      return fetch(
        `${API_BASE}/api/review/mistakes${query ? `?${query}` : ""}`,
      ).then((r) => unwrap<MistakeListData>(r));
    },

    mistake: (id: string) =>
      fetch(`${API_BASE}/api/review/mistakes/${encodeURIComponent(id)}`).then(
        (r) => unwrap<ReviewMistake>(r),
      ),

    updateMistake: (id: string, payload: MistakeUpdatePayload) =>
      fetch(`${API_BASE}/api/review/mistakes/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }).then((r) => unwrap<ReviewMistake>(r)),

    adaptiveTask: (id: string) =>
      fetch(
        `${API_BASE}/api/review/mistakes/${encodeURIComponent(id)}/adaptive-task`,
        {
          method: "POST",
        },
      ).then((r) => unwrap<AdaptiveTaskData>(r)),

    retest: (
      id: string,
      payload: { question_id: number; student_answer: string },
    ) =>
      fetch(
        `${API_BASE}/api/review/mistakes/${encodeURIComponent(id)}/retest`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      ).then((r) => unwrap<AdaptiveRetestData>(r)),

    dailySession: (payload: { limit: number }) =>
      fetch(`${API_BASE}/api/review/daily-session`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }).then((r) => unwrap<DailySessionData>(r)),

    similarQuiz: (id: string) =>
      fetch(`${API_BASE}/api/review/mistakes/${id}/similar-quiz`, {
        method: "POST",
      }).then((r) => unwrap<QuizData>(r)),

    explainMistake: (id: string) =>
      fetch(`${API_BASE}/api/review/mistakes/${id}/explanation`, {
        method: "POST",
      }).then((r) => unwrap<MistakeExplanationData>(r)),

    studyPlan: (payload: { exam_date: string; days_before_exam: number }) =>
      fetch(`${API_BASE}/api/review/study-plan`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }).then((r) => unwrap<StudyPlanData>(r)),

    exportMistakes: (params: { format: "markdown" | "csv" }) =>
      fetch(
        `${API_BASE}/api/review/export?${new URLSearchParams(params)}`,
      ).then((r) => unwrap<MistakeExportData>(r)),
  },

  memory: {
    profile: () =>
      fetch(`${API_BASE}/api/memory/profile`).then((r) =>
        unwrap<LearningProfile>(r),
      ),
  },

  admin: {
    invites: async (params: { offset?: number; limit?: number } = {}) => {
      const query = new URLSearchParams();
      if (params.offset !== undefined)
        query.set("offset", String(params.offset));
      if (params.limit !== undefined) query.set("limit", String(params.limit));
      const suffix = query.toString() ? `?${query.toString()}` : "";
      const result = await unwrapWithMeta<AdminInvite[]>(
        await fetch(`${API_BASE}/api/admin/invites${suffix}`),
      );
      return paged(result.data, result.meta);
    },

    createInvite: (payload: { max_uses: number; expires_at?: string }) =>
      fetch(`${API_BASE}/api/auth/invites`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }).then((r) => unwrap<CreatedAdminInvite>(r)),

    updateInvite: (id: number, disabled: boolean) =>
      fetch(`${API_BASE}/api/auth/invites/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ disabled }),
      }).then((r) => unwrap<{ id: number; disabled: boolean }>(r)),

    users: async (params: { offset?: number; limit?: number } = {}) => {
      const query = new URLSearchParams();
      if (params.offset !== undefined)
        query.set("offset", String(params.offset));
      if (params.limit !== undefined) query.set("limit", String(params.limit));
      const suffix = query.toString() ? `?${query.toString()}` : "";
      const result = await unwrapWithMeta<AdminUser[]>(
        await fetch(`${API_BASE}/api/admin/users${suffix}`),
      );
      return paged(result.data, result.meta);
    },

    updateUser: (id: number, payload: { disabled: boolean }) =>
      fetch(`${API_BASE}/api/auth/users/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }).then((r) => unwrap<AdminUser>(r)),

    jobs: () =>
      fetch(`${API_BASE}/api/admin/material-jobs`).then((r) =>
        unwrap<AdminMaterialJob[]>(r),
      ),

    setJobPriority: (id: string, priority: number) =>
      fetch(`${API_BASE}/api/admin/material-jobs/${id}/priority`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ priority }),
      }).then((r) => unwrap<AdminMaterialJob>(r)),

    retryJob: (id: string) =>
      fetch(`${API_BASE}/api/admin/material-jobs/${id}/retry`, {
        method: "POST",
      }).then((r) => unwrap<AdminMaterialJob>(r)),
  },
};
