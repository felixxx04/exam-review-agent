"use client";

import { ReviewWorkbench } from "@/components/review/ReviewWorkbench";
import { useChatStore } from "@/stores/chatStore";

import type { Material } from "@/types";

export function DashboardCard({ materials }: { materials: Material[] }) {
  const { mode } = useChatStore();
  if (mode !== "review") return null;
  return <ReviewWorkbench materials={materials} />;
}
