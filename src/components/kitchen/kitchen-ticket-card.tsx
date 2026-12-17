"use client";

import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Flame,
  Loader2,
  RotateCcw,
  Utensils,
} from "lucide-react";
import { motion } from "motion/react";
import { useState } from "react";
import { cn } from "@/lib/cn";
import type {
  KitchenTicket,
  KitchenTransitionAction,
} from "@/lib/kitchen/domain";
import { EASE_OUT_EXPO, SPRING_SNAPPY } from "@/lib/motion";

interface KitchenTicketCardProps {
  ticket: KitchenTicket;
  nowMs: number;
  isUpdating: boolean;
  onTransition: (
    ticketId: string,
    action: KitchenTransitionAction,
  ) => Promise<void>;
}

function formatClockTime(timestampMs: number): string {
  return new Date(timestampMs).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatTimerMmSs(sinceMs: number, nowMs: number): string {
  const totalSec = Math.max(0, Math.floor((nowMs - sinceMs) / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function KitchenTicketCard({
  ticket,
  nowMs,
  isUpdating,
  onTransition,
}: KitchenTicketCardProps) {
  const [confirmRecall, setConfirmRecall] = useState(false);

  const isQueued = ticket.kitchenStatus === "queued";
  const isPreparing = ticket.kitchenStatus === "preparing";
  const isReady = ticket.kitchenStatus === "ready";

  const elapsedAnchor = isPreparing
    ? (ticket.prepStartedAt ?? ticket.createdAt)
    : isReady
      ? (ticket.prepStartedAt ?? ticket.createdAt)
      : ticket.createdAt;

  const elapsedFrozenEnd =
    isReady && ticket.readyAt
      ? ticket.readyAt
      : nowMs > 0
        ? nowMs
        : elapsedAnchor;
  const elapsedLabel = formatTimerMmSs(elapsedAnchor, elapsedFrozenEnd);

  const elapsedMinutes = Math.floor((elapsedFrozenEnd - elapsedAnchor) / 60000);
  const isUrgent = !isReady && elapsedMinutes >= 15;

  return (
    <motion.article
      layout
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.97 }}
      transition={{ duration: 0.22, ease: EASE_OUT_EXPO }}
      aria-label={`Order ${ticket.orderNumber} for ${ticket.tableLabel}`}
      className={cn(
        "flex flex-col justify-between overflow-hidden rounded-2xl border-2 bg-card text-ink shadow-sm transition-colors duration-200",
        isReady
          ? "border-success-border"
          : isPreparing
            ? isUrgent
              ? "border-primary"
              : "border-secondary/60"
            : "border-border hover:border-border-strong",
      )}
    >
      {/* Ticket Header */}
      <div
        className={cn(
          "flex items-start justify-between gap-3 border-b px-4 py-3.5",
          isReady
            ? "border-success-border/60 bg-success-bg"
            : isPreparing
              ? "border-secondary/30 bg-secondary/10"
              : "border-border bg-bg/60",
        )}
      >
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-heading text-xl font-bold tracking-tight text-ink">
              {ticket.tableLabel}
            </span>
            <span className="rounded-lg border border-border bg-card px-2 py-0.5 font-mono text-xs font-semibold text-ink">
              {ticket.orderNumber}
            </span>
          </div>
          <div className="mt-1 flex items-center gap-2 font-mono text-[11px] text-muted">
            <span>IN {formatClockTime(ticket.createdAt)}</span>
            <span>·</span>
            <span className="uppercase">{ticket.type}</span>
          </div>
        </div>

        <div className="flex flex-col items-end gap-1.5">
          <span
            className={cn(
              "rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider",
              isReady
                ? "border-success-border bg-success-bg text-success"
                : isPreparing
                  ? "border-secondary/45 bg-secondary/15 text-secondary"
                  : "border-primary/40 bg-primary/12 text-primary",
            )}
          >
            {isQueued ? "Queued" : isPreparing ? "Preparing" : "Ready"}
          </span>

          <div
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 font-mono text-sm font-bold tabular-nums",
              isUrgent
                ? "border-primary/50 bg-primary/12 text-primary"
                : "border-border bg-card text-ink",
            )}
          >
            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{elapsedLabel}</span>
          </div>
        </div>
      </div>

      {/* Ticket Body: Allergies, Order Notes, & Dish Items */}
      <div className="flex-1 space-y-3 p-4">
        {/* Ticket-Level Allergy Warning (Always Visible) */}
        {ticket.allergyWarning ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-xl border border-error-border bg-error-bg px-3 py-2 text-xs font-semibold text-error"
          >
            <AlertTriangle
              className="mt-0.5 h-4 w-4 shrink-0"
              aria-hidden="true"
            />
            <span>ALLERGY: {ticket.allergyWarning}</span>
          </div>
        ) : null}

        {/* Order-Level Special Instructions (Always Visible) */}
        {ticket.specialInstructions ? (
          <div className="rounded-xl border border-secondary/35 bg-secondary/12 px-3 py-2 text-xs font-medium text-ink">
            <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-secondary">
              Order Note:{" "}
            </span>
            {ticket.specialInstructions}
          </div>
        ) : null}

        {/* Dish Items */}
        <ul className="space-y-2.5">
          {ticket.items.map((item) => (
            <li
              key={item.id}
              className="rounded-xl border border-border bg-bg/70 p-3"
            >
              <div className="flex items-baseline gap-2.5">
                <span className="inline-flex min-w-7 items-center justify-center rounded-md bg-primary/14 px-1.5 py-0.5 font-mono text-sm font-bold text-primary tabular-nums">
                  {item.qty}×
                </span>
                <span className="text-sm font-semibold leading-snug text-ink">
                  {item.name}
                </span>
              </div>

              {item.specialInstructions ? (
                <p className="mt-2 rounded-lg border border-secondary/30 bg-secondary/10 px-2.5 py-1.5 text-xs font-medium text-ink">
                  {item.specialInstructions}
                </p>
              ) : null}

              {item.allergyWarning ? (
                <p className="mt-1.5 flex items-center gap-1.5 rounded-lg border border-error-border bg-error-bg px-2.5 py-1.5 text-xs font-semibold text-error">
                  <AlertTriangle
                    className="h-3.5 w-3.5 shrink-0"
                    aria-hidden="true"
                  />
                  <span>{item.allergyWarning}</span>
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      </div>

      {/* Touch-Friendly Actions (min 48px) */}
      <div className="border-t border-border bg-bg/50 p-3.5">
        {isQueued ? (
          <motion.button
            type="button"
            disabled={isUpdating}
            whileHover={isUpdating ? undefined : { y: -1 }}
            whileTap={isUpdating ? undefined : { scale: 0.985 }}
            transition={SPRING_SNAPPY}
            onClick={() => void onTransition(ticket.id, "start_preparing")}
            className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60"
          >
            {isUpdating ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Flame className="h-4 w-4" aria-hidden="true" />
            )}
            <span>Start Preparing</span>
          </motion.button>
        ) : null}

        {isPreparing ? (
          <motion.button
            type="button"
            disabled={isUpdating}
            whileHover={isUpdating ? undefined : { y: -1 }}
            whileTap={isUpdating ? undefined : { scale: 0.985 }}
            transition={SPRING_SNAPPY}
            onClick={() => void onTransition(ticket.id, "mark_ready")}
            className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-success px-4 text-sm font-semibold text-white shadow-sm transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-success disabled:opacity-60"
          >
            {isUpdating ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            )}
            <span>Mark Ready</span>
          </motion.button>
        ) : null}

        {isReady ? (
          confirmRecall ? (
            <div className="space-y-2">
              <p className="text-center text-xs font-medium text-secondary">
                Recall {ticket.orderNumber} back to Preparing?
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={isUpdating}
                  onClick={() => setConfirmRecall(false)}
                  className="min-h-12 rounded-xl border border-border bg-card px-3 text-xs font-semibold text-muted hover:text-ink"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isUpdating}
                  onClick={async () => {
                    await onTransition(ticket.id, "recall");
                    setConfirmRecall(false);
                  }}
                  className="inline-flex min-h-12 items-center justify-center gap-1.5 rounded-xl bg-secondary px-3 text-xs font-bold text-[#0F1115] transition-opacity hover:opacity-90"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Confirm Recall
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                disabled={isUpdating}
                onClick={() => setConfirmRecall(true)}
                className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-border bg-card px-3.5 text-xs font-semibold text-ink transition-colors hover:border-secondary/60 hover:text-secondary focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-60"
              >
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                <span>Recall</span>
              </button>
              <button
                type="button"
                disabled={isUpdating}
                onClick={() => void onTransition(ticket.id, "mark_served")}
                className="inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-success px-4 text-xs font-semibold text-white shadow-sm transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-success disabled:opacity-60"
              >
                <Utensils className="h-4 w-4" aria-hidden="true" />
                <span>Mark Served</span>
              </button>
            </div>
          )
        ) : null}
      </div>
    </motion.article>
  );
}
