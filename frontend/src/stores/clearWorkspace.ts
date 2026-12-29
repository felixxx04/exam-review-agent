import { clearStudySession } from "@/lib/studySession";
import { useAdaptiveStore } from "./adaptiveStore";
import { useChatStore } from "./chatStore";
import { useQuizStore } from "./quizStore";

export function clearWorkspace() {
  useAdaptiveStore.setState(useAdaptiveStore.getInitialState());
  useQuizStore.getState().resetQuiz();
  useChatStore.setState(useChatStore.getInitialState());
  clearStudySession();
}
