import type { OrderPrepStatus, TableStatus } from "@/lib/reception/types";

export type ReceptionTableVisualStatus = "available" | "occupied";

/**
 * Maps internal table statuses to reception's two visual states:
 * Available (green) or Occupied (red).
 */
export function getReceptionTableVisualStatus(
  status: TableStatus,
): ReceptionTableVisualStatus {
  return status === "available" ? "available" : "occupied";
}

export const RECEPTION_TABLE_VISUAL_META: Record<
  ReceptionTableVisualStatus,
  {
    label: string;
    dotClass: string;
    badgeClass: string;
    surfaceClass: string;
    borderClass: string;
  }
> = {
  available: {
    label: "Available",
    dotClass: "bg-emerald-500",
    badgeClass:
      "border-emerald-500/30 bg-emerald-500/12 text-emerald-600 dark:text-emerald-400",
    surfaceClass: "bg-emerald-500/8 dark:bg-emerald-500/10",
    borderClass: "border-emerald-500/45",
  },
  occupied: {
    label: "Occupied",
    dotClass: "bg-rose-500",
    badgeClass:
      "border-rose-500/30 bg-rose-500/12 text-rose-600 dark:text-rose-400",
    surfaceClass: "bg-rose-500/8 dark:bg-rose-500/10",
    borderClass: "border-rose-500/45",
  },
};

export const ORDER_STATUS_META: Record<
  OrderPrepStatus,
  { label: string; badgeClass: string }
> = {
  preparing: {
    label: "Preparing",
    badgeClass:
      "border-amber-500/35 bg-amber-500/14 text-amber-600 dark:text-amber-400",
  },
  ready: {
    label: "Ready",
    badgeClass:
      "border-emerald-500/35 bg-emerald-500/14 text-emerald-600 dark:text-emerald-400",
  },
  served: {
    label: "Served",
    badgeClass: "border-border bg-border/30 text-muted",
  },
};

export function formatElapsedMinutes(
  sinceMs?: number,
  nowMs: number = Date.now(),
): string {
  if (!sinceMs) return "0m";
  const mins = Math.max(1, Math.floor((nowMs - sinceMs) / 60000));
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return `${hrs}h ${rem}m`;
}
