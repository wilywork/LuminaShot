import type {
  BuildStatus,
  ChecklistStatus,
  CommandReadiness,
  RoadmapStatus,
} from "../types/bootstrap";

export type BadgeTone = "accent" | "neutral" | "success";

export function toneFromStatus(
  status: BuildStatus | ChecklistStatus | CommandReadiness | RoadmapStatus,
): BadgeTone {
  if (status === "ready" || status === "available") {
    return "success";
  }

  if (status === "scaffolded" || status === "current" || status === "next") {
    return "accent";
  }

  return "neutral";
}
