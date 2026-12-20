"use client";

import { AlertCircle, ChefHat, Clock, RefreshCw } from "lucide-react";
import { AnimatePresence } from "motion/react";
import { useCallback, useEffect, useState } from "react";
import {
  collection,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
} from "firebase/firestore";
import { BrandMark } from "@/components/auth/brand-mark";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { getFirebaseClientFirestore } from "@/lib/firebase/client";
import {
  logRealtimeDiag,
  signInStaffClient,
} from "@/lib/firebase/client-listeners";
import { toKitchenTicketView } from "@/lib/kitchen/firestore-projection";
import type { OrderDoc } from "@/lib/firestore/schemas";
import { miseToast } from "@/lib/ui/toast-store";
import type {
  KitchenTicket,
  KitchenTransitionAction,
} from "@/lib/kitchen/domain";
import { KitchenTicketCard } from "./kitchen-ticket-card";

type ConnectionState = "connecting" | "connected" | "reconnecting";

export function KitchenWorkspace() {
  const [tickets, setTickets] = useState<KitchenTicket[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [connection, setConnection] = useState<ConnectionState>("connecting");
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(0);
  const [clockStrings, setClockStrings] = useState<{
    time: string;
    date: string;
  }>({ time: "", date: "" });

  const fetchTickets = useCallback(async () => {
    try {
      const res = await fetch("/api/kitchen/tickets", { cache: "no-store" });
      if (!res.ok) {
        throw new Error("Unable to fetch kitchen tickets.");
      }
      const data = (await res.json()) as { tickets: KitchenTicket[] };
      setTickets(data.tickets);
      setErrorMsg(null);
      setIsLoading(false);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to load kitchen tickets.",
      );
      setIsLoading(false);
    }
  }, []);

  // Real-time Firestore onSnapshot subscription with automatic reconnect & cleanup
  useEffect(() => {
    let closed = false;
    let unsubscribe: (() => void) | null = null;

    const start = async () => {
      try {
        const scope = await signInStaffClient();
        if (closed) return;

        const db = getFirebaseClientFirestore();
        const q = query(
          collection(
            db,
            "restaurants",
            scope.restaurantId,
            "branches",
            scope.branchId,
            "orders",
          ),
          where("status", "in", ["queued", "preparing", "ready"]),
          orderBy("createdAt", "asc"),
          limit(100),
        );

        let isInitial = true;
        logRealtimeDiag("kitchen", "subscribing", {
          restaurantId: scope.restaurantId,
          branchId: scope.branchId,
        });
        unsubscribe = onSnapshot(
          q,
          (snap) => {
            if (closed) return;
            logRealtimeDiag("kitchen", isInitial ? "initial:orders" : "update:orders", {
              docs: snap.size,
              changes: snap.docChanges().length,
            });
            isInitial = false;
            const nextTickets = snap.docs
              .map((d) => d.data() as OrderDoc)
              .filter((o) => o.status !== "served" && o.status !== "cancelled" && o.items.length > 0)
              .map(toKitchenTicketView);
            setTickets(nextTickets);
            setConnection("connected");
            setErrorMsg(null);
            setIsLoading(false);
          },
          (err) => {
            if (closed) return;
            logRealtimeDiag("kitchen", "error:orders", {
              code: err.code,
              message: err.message,
            });
            console.error("[realtime:kitchen] Listener failed:", err.code, err.message);
            setConnection("reconnecting");
            setErrorMsg(err.message || "Lost connection to kitchen orders.");
          },
        );
      } catch (err) {
        if (closed) return;
        console.error("[realtime:kitchen] Failed to start listener:", err);
        setConnection("reconnecting");
        setErrorMsg(
          err instanceof Error ? err.message : "Failed to connect to kitchen.",
        );
        void fetchTickets();
      }
    };

    void start();

    return () => {
      closed = true;
      unsubscribe?.();
    };
  }, [fetchTickets]);

  // 1-second local timer tick (zero server queries)
  useEffect(() => {
    const syncClock = () => {
      const now = new Date();
      setNowMs(now.getTime());
      setClockStrings({
        time: now.toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        }),
        date: now.toLocaleDateString([], {
          weekday: "short",
          month: "short",
          day: "numeric",
        }),
      });
    };
    syncClock();
    const id = window.setInterval(syncClock, 1000);
    return () => window.clearInterval(id);
  }, []);

  const handleTransition = async (
    ticketId: string,
    action: KitchenTransitionAction,
  ) => {
    setUpdatingId(ticketId);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/kitchen/tickets", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ticketId, action }),
      });
      const data = (await res.json()) as {
        ticket?: KitchenTicket;
        tickets?: KitchenTicket[];
        error?: string;
      };
      if (!res.ok) {
        const msg = data.error ?? "Failed to update ticket status.";
        setErrorMsg(msg);
        miseToast.error(msg);
        return;
      }
      if (data.tickets) {
        setTickets(data.tickets);
      }
      const actionLabel =
        action === "start_preparing"
          ? "moved to Preparing"
          : action === "mark_ready"
            ? "marked Ready"
            : action === "recall"
              ? "recalled to Preparing"
              : "marked Served";
      miseToast.success(
        data.ticket
          ? `${data.ticket.orderNumber} ${actionLabel}.`
          : `Ticket ${actionLabel}.`,
      );
    } catch {
      const msg = "Network error updating kitchen ticket.";
      setErrorMsg(msg);
      miseToast.error(msg);
    } finally {
      setUpdatingId(null);
    }
  };

  const queuedTickets = tickets.filter((t) => t.kitchenStatus === "queued");
  const preparingTickets = tickets.filter(
    (t) => t.kitchenStatus === "preparing",
  );
  const readyTickets = tickets.filter((t) => t.kitchenStatus === "ready");

  return (
    <div className="flex min-h-dvh flex-col bg-bg text-ink">
      {/* Shared Design System Header — BrandMark, Kitchen Badge, Live Status, Clock & ThemeToggle */}
      <header className="sticky top-0 z-30 border-b border-border bg-section/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3 sm:gap-4">
            <BrandMark />

            <div className="hidden h-5 w-px bg-border sm:block" />

            <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-bg px-2.5 py-1 text-xs font-semibold text-ink">
              <ChefHat
                className="h-3.5 w-3.5 text-primary"
                aria-hidden="true"
              />
              <span>Kitchen</span>
            </span>

            {clockStrings.time ? (
              <div className="hidden items-center gap-1.5 font-mono text-xs text-muted md:flex">
                <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="font-semibold tabular-nums text-ink">
                  {clockStrings.time}
                </span>
                <span>·</span>
                <span>{clockStrings.date}</span>
              </div>
            ) : null}
          </div>

          <div className="flex items-center gap-2.5">
            <div className="inline-flex h-10 items-center gap-2 rounded-full border border-border bg-card px-3.5 text-xs font-medium text-ink shadow-sm">
              <span className="text-muted">Active</span>
              <span className="font-mono font-bold tabular-nums text-primary">
                {tickets.length}
              </span>
            </div>
            <ThemeToggle />
          </div>
        </div>
      </header>

      {/* Error Alert Banner */}
      {errorMsg ? (
        <div
          role="alert"
          className="mx-auto mt-4 flex w-[calc(100%-2rem)] max-w-[1600px] items-center justify-between gap-3 rounded-xl border border-error-border bg-error-bg px-4 py-3 text-xs font-medium text-error"
        >
          <span className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            {errorMsg}
          </span>
          <button
            type="button"
            onClick={() => void fetchTickets()}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-semibold text-ink hover:border-border-strong"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Retry
          </button>
        </div>
      ) : null}

      {/* Main Kitchen Operations Area */}
      <main className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col gap-5 p-4 sm:p-5 lg:p-6">
        {/* Three Status Counters */}
        <section
          aria-label="Order status overview"
          className="grid grid-cols-3 gap-3 sm:gap-4"
        >
          <div className="rounded-2xl border border-border bg-section px-4 py-3.5 shadow-sm">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-primary">
              New / Queued
            </p>
            <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-ink sm:text-3xl">
              {queuedTickets.length}
            </p>
          </div>
          <div className="rounded-2xl border border-border bg-section px-4 py-3.5 shadow-sm">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-secondary">
              Preparing
            </p>
            <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-ink sm:text-3xl">
              {preparingTickets.length}
            </p>
          </div>
          <div className="rounded-2xl border border-border bg-section px-4 py-3.5 shadow-sm">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-success">
              Ready
            </p>
            <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-ink sm:text-3xl">
              {readyTickets.length}
            </p>
          </div>
        </section>

        {/* Loading Skeleton */}
        {isLoading ? (
          <div className="grid flex-1 grid-cols-1 gap-5 lg:grid-cols-3">
            {[0, 1, 2].map((col) => (
              <div
                key={col}
                className="min-h-[420px] animate-pulse rounded-2xl border border-border bg-section"
              />
            ))}
          </div>
        ) : (
          /* Three Clearly Distinguishable Ticket Lanes */
          <div className="grid flex-1 grid-cols-1 gap-5 lg:grid-cols-3">
            {/* 1. New / Queued */}
            <section
              aria-label="New / Queued orders"
              className="flex flex-col rounded-2xl border border-border bg-section shadow-sm"
            >
              <div className="flex items-center justify-between rounded-t-2xl border-b border-border bg-card/70 px-4 py-3.5">
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full bg-primary" />
                  <h2 className="font-heading text-base font-semibold text-ink">
                    New / Queued
                  </h2>
                </div>
                <span className="rounded-md border border-border bg-bg px-2 py-0.5 font-mono text-xs font-bold tabular-nums text-primary">
                  {queuedTickets.length}
                </span>
              </div>
              <div className="flex-1 space-y-3.5 p-3.5">
                {queuedTickets.length === 0 ? (
                  <p className="py-12 text-center font-mono text-xs text-muted">
                    No queued tickets
                  </p>
                ) : (
                  <AnimatePresence>
                    {queuedTickets.map((ticket) => (
                      <KitchenTicketCard
                        key={ticket.id}
                        ticket={ticket}
                        nowMs={nowMs}
                        isUpdating={updatingId === ticket.id}
                        onTransition={handleTransition}
                      />
                    ))}
                  </AnimatePresence>
                )}
              </div>
            </section>

            {/* 2. Preparing */}
            <section
              aria-label="Preparing orders"
              className="flex flex-col rounded-2xl border border-border bg-section shadow-sm"
            >
              <div className="flex items-center justify-between rounded-t-2xl border-b border-border bg-card/70 px-4 py-3.5">
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full bg-secondary" />
                  <h2 className="font-heading text-base font-semibold text-ink">
                    Preparing
                  </h2>
                </div>
                <span className="rounded-md border border-border bg-bg px-2 py-0.5 font-mono text-xs font-bold tabular-nums text-secondary">
                  {preparingTickets.length}
                </span>
              </div>
              <div className="flex-1 space-y-3.5 p-3.5">
                {preparingTickets.length === 0 ? (
                  <p className="py-12 text-center font-mono text-xs text-muted">
                    No tickets currently preparing
                  </p>
                ) : (
                  <AnimatePresence>
                    {preparingTickets.map((ticket) => (
                      <KitchenTicketCard
                        key={ticket.id}
                        ticket={ticket}
                        nowMs={nowMs}
                        isUpdating={updatingId === ticket.id}
                        onTransition={handleTransition}
                      />
                    ))}
                  </AnimatePresence>
                )}
              </div>
            </section>

            {/* 3. Ready */}
            <section
              aria-label="Ready orders"
              className="flex flex-col rounded-2xl border border-border bg-section shadow-sm"
            >
              <div className="flex items-center justify-between rounded-t-2xl border-b border-border bg-card/70 px-4 py-3.5">
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full bg-success" />
                  <h2 className="font-heading text-base font-semibold text-ink">
                    Ready
                  </h2>
                </div>
                <span className="rounded-md border border-border bg-bg px-2 py-0.5 font-mono text-xs font-bold tabular-nums text-success">
                  {readyTickets.length}
                </span>
              </div>
              <div className="flex-1 space-y-3.5 p-3.5">
                {readyTickets.length === 0 ? (
                  <p className="py-12 text-center font-mono text-xs text-muted">
                    No ready tickets
                  </p>
                ) : (
                  <AnimatePresence>
                    {readyTickets.map((ticket) => (
                      <KitchenTicketCard
                        key={ticket.id}
                        ticket={ticket}
                        nowMs={nowMs}
                        isUpdating={updatingId === ticket.id}
                        onTransition={handleTransition}
                      />
                    ))}
                  </AnimatePresence>
                )}
              </div>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
