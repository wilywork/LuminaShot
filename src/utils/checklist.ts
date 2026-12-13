import type { ChecklistItem } from "../types/bootstrap";

export interface ChecklistSummary {
  planned: number;
  ready: number;
  scaffolded: number;
}

export function summarizeChecklist(items: ChecklistItem[]): ChecklistSummary {
  return items.reduce<ChecklistSummary>(
    (summary, item) => {
      if (item.status === "ready") {
        summary.ready += 1;
      } else if (item.status === "scaffolded") {
        summary.scaffolded += 1;
      } else {
        summary.planned += 1;
      }

      return summary;
    },
    {
      planned: 0,
      ready: 0,
      scaffolded: 0,
    },
  );
}
