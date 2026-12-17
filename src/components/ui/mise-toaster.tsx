"use client";

import { AlertCircle, CheckCircle2, Loader2, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { cn } from "@/lib/cn";
import { EASE_OUT_EXPO } from "@/lib/motion";
import { TOAST_CONFIG, toastStore, type ToastItem } from "@/lib/ui/toast-store";

export function MiseToaster() {
  const [toasts, setToasts] = useState<readonly ToastItem[]>([]);

  useEffect(() => {
    return toastStore.subscribe(setToasts);
  }, []);

  return (
    <div
      role="region"
      aria-label="Notifications"
      className={cn(
        "pointer-events-none fixed left-1/2 flex w-[min(calc(100vw-2rem),26rem)] -translate-x-1/2 flex-col items-stretch gap-2",
        TOAST_CONFIG.topOffsetClass,
        TOAST_CONFIG.zIndexClass,
      )}
    >
      <AnimatePresence initial={false}>
        {toasts.map((item) => {
          const isError = item.kind === "error";
          const isLoading = item.kind === "loading";
          return (
            <motion.div
              key={item.id}
              layout
              initial={{ opacity: 0, y: -12, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -10, scale: 0.96 }}
              transition={{ duration: 0.18, ease: EASE_OUT_EXPO }}
              role={isError ? "alert" : "status"}
              aria-live={isError ? "assertive" : "polite"}
              className={cn(
                "pointer-events-auto flex items-start gap-2.5 rounded-2xl border px-4 py-3 text-xs font-semibold shadow-xl backdrop-blur-md",
                isError
                  ? "border-red-500/40 bg-card/95 text-red-500"
                  : isLoading
                    ? "border-border bg-card/95 text-ink"
                    : "border-emerald-500/40 bg-card/95 text-emerald-500",
              )}
            >
              {isError ? (
                <AlertCircle
                  className="mt-0.5 h-4 w-4 shrink-0"
                  aria-hidden="true"
                />
              ) : isLoading ? (
                <Loader2
                  className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-primary motion-reduce:animate-none"
                  aria-hidden="true"
                />
              ) : (
                <CheckCircle2
                  className="mt-0.5 h-4 w-4 shrink-0"
                  aria-hidden="true"
                />
              )}

              <span className="flex-1 leading-relaxed text-ink">
                {item.message}
              </span>

              <button
                type="button"
                onClick={() => toastStore.dismiss(item.id)}
                aria-label="Dismiss notification"
                className="rounded-lg p-1 text-muted transition hover:bg-section hover:text-ink"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
