export type ToastKind = "success" | "error" | "loading";

export interface ToastItem {
  id: string;
  kind: ToastKind;
  message: string;
  createdAt: number;
  durationMs: number;
  dedupeKey: string;
}

export interface ToastOptions {
  id?: string;
  durationMs?: number;
  dedupeKey?: string;
}

export const TOAST_CONFIG = {
  position: "top-center" as const,
  zIndexClass: "z-[100]",
  topOffsetClass: "top-[max(1rem,env(safe-area-inset-top))]",
  maxVisible: 4,
  defaultSuccessDurationMs: 4000,
  defaultErrorDurationMs: 5000,
  dedupeWindowMs: 1500,
} as const;

type Listener = (toasts: readonly ToastItem[]) => void;

export function createToastStore() {
  let items: ToastItem[] = [];
  let seq = 0;
  const listeners = new Set<Listener>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();

  const emit = () => {
    const snapshot = [...items];
    for (const listener of listeners) {
      listener(snapshot);
    }
  };

  const clearTimer = (id: string) => {
    const existing = timers.get(id);
    if (existing !== undefined) {
      clearTimeout(existing);
      timers.delete(id);
    }
  };

  const scheduleAutoDismiss = (item: ToastItem) => {
    clearTimer(item.id);
    if (item.kind === "loading" || item.durationMs <= 0) {
      return;
    }
    const timer = setTimeout(() => {
      dismiss(item.id);
    }, item.durationMs);
    timers.set(item.id, timer);
  };

  const dismiss = (id: string) => {
    clearTimer(id);
    const next = items.filter((t) => t.id !== id);
    if (next.length !== items.length) {
      items = next;
      emit();
    }
  };

  const clearAll = () => {
    for (const id of Array.from(timers.keys())) {
      clearTimer(id);
    }
    if (items.length > 0) {
      items = [];
      emit();
    }
  };

  const push = (
    kind: ToastKind,
    rawMessage: string,
    options: ToastOptions = {},
    now: number = Date.now(),
  ): string => {
    const message = rawMessage.trim() || "Notification";
    const defaultDuration =
      kind === "loading"
        ? 0
        : kind === "error"
          ? TOAST_CONFIG.defaultErrorDurationMs
          : TOAST_CONFIG.defaultSuccessDurationMs;
    const durationMs = options.durationMs ?? defaultDuration;
    const dedupeKey = options.dedupeKey ?? `${kind}:${message}`;

    // Update in-place if explicit id matches an active toast
    if (options.id) {
      const existingIdx = items.findIndex((t) => t.id === options.id);
      if (existingIdx !== -1) {
        const updated: ToastItem = {
          id: options.id,
          kind,
          message,
          createdAt: now,
          durationMs,
          dedupeKey,
        };
        items = items.map((t, idx) => (idx === existingIdx ? updated : t));
        scheduleAutoDismiss(updated);
        emit();
        return updated.id;
      }
    }

    // Deduplicate rapid repeated identical toasts
    const duplicate = items.find(
      (t) =>
        t.dedupeKey === dedupeKey &&
        now - t.createdAt <= TOAST_CONFIG.dedupeWindowMs,
    );
    if (duplicate) {
      const refreshed: ToastItem = { ...duplicate, createdAt: now, durationMs };
      items = items.map((t) => (t.id === duplicate.id ? refreshed : t));
      scheduleAutoDismiss(refreshed);
      emit();
      return refreshed.id;
    }

    seq += 1;
    const id = options.id ?? `mise-toast-${now}-${seq}`;
    const nextItem: ToastItem = {
      id,
      kind,
      message,
      createdAt: now,
      durationMs,
      dedupeKey,
    };

    const combined = [...items, nextItem];
    if (combined.length > TOAST_CONFIG.maxVisible) {
      const evicted = combined.slice(
        0,
        combined.length - TOAST_CONFIG.maxVisible,
      );
      for (const e of evicted) {
        clearTimer(e.id);
      }
      items = combined.slice(combined.length - TOAST_CONFIG.maxVisible);
    } else {
      items = combined;
    }

    scheduleAutoDismiss(nextItem);
    emit();
    return id;
  };

  return {
    subscribe(listener: Listener): () => void {
      listeners.add(listener);
      listener([...items]);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot(): readonly ToastItem[] {
      return [...items];
    },
    success: (message: string, options?: ToastOptions, now?: number) =>
      push("success", message, options, now),
    error: (message: string, options?: ToastOptions, now?: number) =>
      push("error", message, options, now),
    loading: (message: string, options?: ToastOptions, now?: number) =>
      push("loading", message, options, now),
    dismiss,
    clearAll,
  };
}

export const toastStore = createToastStore();

export const miseToast = {
  success: (message: string, options?: ToastOptions) =>
    toastStore.success(message, options),
  error: (message: string, options?: ToastOptions) =>
    toastStore.error(message, options),
  loading: (message: string, options?: ToastOptions) =>
    toastStore.loading(message, options),
  dismiss: (id: string) => toastStore.dismiss(id),
  clearAll: () => toastStore.clearAll(),
};
