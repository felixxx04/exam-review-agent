import { create } from "zustand";
import type { QuizQuestion, ScoreResult } from "@/types";

interface DiagnosticInfo {
  courseId: number;
  uncovered: string[];
}

interface QuizState {
  diagnostic?: DiagnosticInfo;
  completed: boolean;
  finishDiagnostic: () => void;
  questions: QuizQuestion[];
  currentIndex: number;
  answers: Record<string, string>;
  scores: Record<string, ScoreResult>;
  isGenerating: boolean;
  topic: string;
  kind: "practice" | "diagnostic";
  setQuestions: (
    questions: QuizQuestion[],
    topic?: string,
    kind?: "practice" | "diagnostic",
    diagnostic?: DiagnosticInfo,
  ) => void;
  answerQuestion: (questionId: string, answer: string) => void;
  recordScore: (questionId: string, result: ScoreResult) => void;
  nextQuestion: () => void;
  prevQuestion: () => void;
  restartQuiz: () => void;
  resetQuiz: () => void;
  setGenerating: (v: boolean) => void;
}

export const useQuizStore = create<QuizState>((set) => ({
  questions: [],
  currentIndex: 0,
  answers: {},
  scores: {},
  isGenerating: false,
  topic: "",
  kind: "practice",
  completed: false,
  finishDiagnostic: () => set({ completed: true }),
  setQuestions: (questions, topic = "", kind = "practice", diagnostic) =>
    set({
      questions,
      topic,
      kind,
      diagnostic,
      completed: false,
      currentIndex: 0,
      answers: {},
      scores: {},
    }),
  answerQuestion: (questionId, answer) =>
    set((s) => ({ answers: { ...s.answers, [questionId]: answer } })),
  recordScore: (questionId, result) =>
    set((s) => ({ scores: { ...s.scores, [questionId]: result } })),
  nextQuestion: () =>
    set((s) => ({
      currentIndex: Math.min(s.currentIndex + 1, s.questions.length - 1),
    })),
  prevQuestion: () =>
    set((s) => ({ currentIndex: Math.max(s.currentIndex - 1, 0) })),
  restartQuiz: () =>
    set({
      completed: false,
      currentIndex: 0,
      answers: {},
      scores: {},
    }),
  resetQuiz: () =>
    set({
      questions: [],
      isGenerating: false,
      completed: false,
      currentIndex: 0,
      answers: {},
      scores: {},
      topic: "",
      kind: "practice",
      diagnostic: undefined,
    }),
  setGenerating: (v) => set({ isGenerating: v }),
}));
