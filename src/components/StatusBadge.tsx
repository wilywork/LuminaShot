import type { PropsWithChildren } from "react";
import type { BadgeTone } from "../utils/badges";

interface StatusBadgeProps extends PropsWithChildren {
  tone: BadgeTone | "light";
}

export function StatusBadge({ children, tone }: StatusBadgeProps) {
  return <span className={`status-badge status-badge--${tone}`}>{children}</span>;
}
