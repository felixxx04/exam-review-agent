import { create } from "zustand";
import type {
  AdaptiveRetestData,
  AdaptiveTaskData,
  ErrorCauseCategory,
} from "@/types";

interface StudyProgress {
  cause?: ErrorCauseCategory;
  task?: AdaptiveTaskData;
  testing?: boolean;
  answer?: string;
  result?: AdaptiveRetestData;
  pending?: "save" | "task" | "retest";
  error?: string;
}

// The same mistake may be opened from a diagnostic or from the review index.
interface AdaptiveState {
  progress: Record<string, StudyProgress>;
  update: (id: string, patch: Partial<StudyProgress>) => void;
}

export const useAdaptiveStore = create<AdaptiveState>((set) => ({
  progress: {},
  update: (id, patch) =>
    set(({ progress }) => ({
      progress: { ...progress, [id]: { ...progress[id], ...patch } },
    })),
}));
