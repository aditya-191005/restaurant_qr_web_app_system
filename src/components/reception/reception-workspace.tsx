"use client";

import { AlertCircle, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
} from "firebase/firestore";
import { formatINR } from "@/lib/currency";
import { getFirebaseClientFirestore } from "@/lib/firebase/client";
import {
  logRealtimeDiag,
  signInStaffClient,
} from "@/lib/firebase/client-listeners";
import type {
  BillDoc,
  BranchDoc,
  CombinedGroupDoc,
  MenuItemDoc,
  NotificationDoc,
  OrderDoc,
  TableDoc,
  TableSessionDoc,
} from "@/lib/firestore/schemas";
import { projectReceptionStateFromSnapshot } from "@/lib/reception/client-projection";
import { miseToast } from "@/lib/ui/toast-store";
import type { ReceptionState } from "@/lib/reception/types";
import { BillSidebar } from "./bill-sidebar";
import { FloorMap, type FloorFilter } from "./floor-map";
import { ReceptionHeader } from "./reception-header";
import { TableDetailDrawer } from "./table-detail-drawer";

export function ReceptionWorkspace() {
  const [state, setState] = useState<ReceptionState | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isMutating, setIsMutating] = useState(false);

  const [floorFilter, setFloorFilter] = useState<FloorFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedTarget, setSelectedTarget] = useState<{
    type: "table" | "group";
    id: string;
  } | null>(null);
  const [billTarget, setBillTarget] = useState<{
    type: "table" | "group";
    id: string;
  } | null>(null);

  const [combineMode, setCombineMode] = useState(false);
  const [combineSelection, setCombineSelection] = useState<string[]>([]);

  const pushToast = useCallback((kind: "success" | "error", text: string) => {
    if (kind === "success") {
      miseToast.success(text);
    } else {
      miseToast.error(text);
    }
  }, []);

  const fetchState = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const res = await fetch("/api/reception/state", { cache: "no-store" });
      if (!res.ok) {
        throw new Error("Unable to load reception floor data.");
      }
      const data = (await res.json()) as { state: ReceptionState };
      setState(data.state);
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : "Failed to load reception state.",
      );
    } finally {
      setIsLoading(false);
    }
  }, []);

  // Real-time synchronization via scoped Firestore onSnapshot listeners (zero polling / zero re-fetch)
  useEffect(() => {
    let closed = false;
    const unsubs: Array<() => void> = [];
    let projectTimer: number | null = null;

    const liveDocs = {
      branch: null as BranchDoc | null,
      tables: [] as TableDoc[],
      sessions: [] as TableSessionDoc[],
      combinedGroups: [] as CombinedGroupDoc[],
      orders: [] as OrderDoc[],
      bills: [] as BillDoc[],
      notifications: [] as NotificationDoc[],
      menuItems: [] as MenuItemDoc[],
    };
    const readyFlags = {
      branch: false,
      tables: false,
      sessions: false,
      combinedGroups: false,
      orders: false,
      bills: false,
      notifications: false,
      menuItems: false,
    };

    const scheduleProject = () => {
      if (closed) return;
      if (projectTimer !== null) {
        window.clearTimeout(projectTimer);
      }
      projectTimer = window.setTimeout(() => {
        if (closed) return;
        const allReady = Object.values(readyFlags).every(Boolean);
        if (!allReady) return;
        setState(projectReceptionStateFromSnapshot(liveDocs));
        setLoadError(null);
        setIsLoading(false);
      }, 40);
    };

    const start = async () => {
      try {
        const scope = await signInStaffClient();
        if (closed) return;

        const db = getFirebaseClientFirestore();
        const branchDocRef = doc(
          db,
          "restaurants",
          scope.restaurantId,
          "branches",
          scope.branchId,
        );
        const branchBase = [
          "restaurants",
          scope.restaurantId,
          "branches",
          scope.branchId,
        ] as const;

        const onListenerError = (label: string) => (err: { code?: string; message?: string }) => {
          if (closed) return;
          logRealtimeDiag("reception", `error:${label}`, {
            code: err.code,
            message: err.message,
          });
          console.error(`[realtime:reception] Listener "${label}" failed:`, err.code, err.message);
          readyFlags[label as keyof typeof readyFlags] = true;
          scheduleProject();
        };

        const trackSnapshot = (label: keyof typeof readyFlags, size: number) => {
          const isInitial = !readyFlags[label];
          readyFlags[label] = true;
          logRealtimeDiag("reception", isInitial ? `initial:${label}` : `update:${label}`, {
            docs: size,
          });
          scheduleProject();
        };

        logRealtimeDiag("reception", "subscribing", {
          restaurantId: scope.restaurantId,
          branchId: scope.branchId,
        });

        unsubs.push(
          onSnapshot(
            branchDocRef,
            (snap) => {
              if (closed) return;
              liveDocs.branch = snap.exists() ? (snap.data() as BranchDoc) : null;
              trackSnapshot("branch", snap.exists() ? 1 : 0);
            },
            onListenerError("branch"),
          ),
        );

        unsubs.push(
          onSnapshot(
            query(
              collection(db, ...branchBase, "tables"),
              where("isActive", "==", true),
            ),
            (snap) => {
              if (closed) return;
              liveDocs.tables = snap.docs.map((d) => d.data() as TableDoc);
              trackSnapshot("tables", snap.size);
            },
            onListenerError("tables"),
          ),
        );

        unsubs.push(
          onSnapshot(
            query(
              collection(db, ...branchBase, "tableSessions"),
              where("status", "==", "active"),
            ),
            (snap) => {
              if (closed) return;
              liveDocs.sessions = snap.docs.map(
                (d) => d.data() as TableSessionDoc,
              );
              trackSnapshot("sessions", snap.size);
            },
            onListenerError("sessions"),
          ),
        );

        unsubs.push(
          onSnapshot(
            query(collection(db, ...branchBase, "combinedGroups")),
            (snap) => {
              if (closed) return;
              liveDocs.combinedGroups = snap.docs.map(
                (d) => d.data() as CombinedGroupDoc,
              );
              trackSnapshot("combinedGroups", snap.size);
            },
            onListenerError("combinedGroups"),
          ),
        );

        unsubs.push(
          onSnapshot(
            query(
              collection(db, ...branchBase, "orders"),
              where("paid", "==", false),
              limit(150),
            ),
            (snap) => {
              if (closed) return;
              liveDocs.orders = snap.docs.map((d) => d.data() as OrderDoc);
              trackSnapshot("orders", snap.size);
            },
            onListenerError("orders"),
          ),
        );

        unsubs.push(
          onSnapshot(
            query(
              collection(db, ...branchBase, "bills"),
              where("status", "!=", "paid"),
              limit(150),
            ),
            (snap) => {
              if (closed) return;
              liveDocs.bills = snap.docs.map((d) => d.data() as BillDoc);
              trackSnapshot("bills", snap.size);
            },
            onListenerError("bills"),
          ),
        );

        unsubs.push(
          onSnapshot(
            query(
              collection(db, ...branchBase, "notifications"),
              orderBy("createdAt", "desc"),
              limit(50),
            ),
            (snap) => {
              if (closed) return;
              liveDocs.notifications = snap.docs.map(
                (d) => d.data() as NotificationDoc,
              );
              trackSnapshot("notifications", snap.size);
            },
            onListenerError("notifications"),
          ),
        );

        unsubs.push(
          onSnapshot(
            query(
              collection(db, ...branchBase, "menuItems"),
              where("isAvailable", "==", true),
            ),
            (snap) => {
              if (closed) return;
              liveDocs.menuItems = snap.docs.map((d) => d.data() as MenuItemDoc);
              trackSnapshot("menuItems", snap.size);
            },
            onListenerError("menuItems"),
          ),
        );
      } catch (err) {
        logRealtimeDiag("reception", "auth-or-init-error", {
          message: err instanceof Error ? err.message : "unknown",
        });
        console.error("[realtime:reception] Failed to start listeners:", err);
        if (!closed) {
          void fetchState();
        }
      }
    };

    void start();

    return () => {
      closed = true;
      if (projectTimer !== null) {
        window.clearTimeout(projectTimer);
      }
      for (const unsub of unsubs) {
        unsub();
      }
    };
  }, [fetchState]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setBillTarget(null);
        setSelectedTarget(null);
        setCombineMode(false);
        setCombineSelection([]);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Auto-sync with backend when any temporary combination's 2-minute window expires
  useEffect(() => {
    if (!state) return;
    const temporaryGroups = state.combinedGroups.filter(
      (g) => g.isTemporary && g.expiresAt !== undefined,
    );
    if (temporaryGroups.length === 0) return;

    const earliestExpiry = Math.min(
      ...temporaryGroups.map((g) => g.expiresAt!),
    );
    const delayMs = Math.max(50, earliestExpiry - Date.now() + 50);

    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch("/api/reception/state", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as { state: ReceptionState };
        setState(data.state);
        if (
          selectedTarget?.type === "group" &&
          !data.state.combinedGroups.some((g) => g.id === selectedTarget.id)
        ) {
          setSelectedTarget(null);
        }
        pushToast(
          "error",
          "Temporary table combination expired after 2 minutes without customer assignment.",
        );
      } catch {
        // Ignore transient network errors
      }
    }, delayMs);

    return () => window.clearTimeout(timer);
  }, [state, selectedTarget, pushToast]);

  const handleChangeFloorFilter = (nextFilter: FloorFilter) => {
    setFloorFilter(nextFilter);
    setCombineSelection([]);
    setSelectedTarget(null);
  };

  const handleToggleCombineMode = () => {
    setCombineMode((prev) => {
      if (prev) {
        setCombineSelection([]);
      } else {
        setSelectedTarget(null);
        setBillTarget(null);
      }
      return !prev;
    });
  };

  const handleToggleCombineTable = (tableId: string) => {
    setCombineSelection((prev) =>
      prev.includes(tableId)
        ? prev.filter((id) => id !== tableId)
        : [...prev, tableId],
    );
  };

  const postJson = async <T extends { state?: ReceptionState; error?: string }>(
    url: string,
    method: "POST" | "PATCH",
    body?: unknown,
  ): Promise<{ ok: true; data: T } | { ok: false; error: string }> => {
    setIsMutating(true);
    try {
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = (await res.json()) as T;
      if (!res.ok) {
        return {
          ok: false,
          error: data.error ?? "Operation could not be completed.",
        };
      }
      if (data.state) {
        setState(data.state);
      }
      return { ok: true, data };
    } catch {
      return { ok: false, error: "Network error communicating with server." };
    } finally {
      setIsMutating(false);
    }
  };

  const handleConfirmCombine = async (note?: string): Promise<boolean> => {
    if (!state || combineSelection.length < 2) return false;
    const firstTable = state.tables.find((t) => t.id === combineSelection[0]);
    const targetFloorId =
      firstTable?.floorId ?? (floorFilter !== "all" ? floorFilter : "");

    const res = await postJson<{
      state: ReceptionState;
      group: { id: string; label: string; totalCapacity: number };
      error?: string;
    }>("/api/reception/tables/combine", "POST", {
      floorId: targetFloorId,
      tableIds: combineSelection,
      note,
    });

    if (!res.ok) {
      pushToast("error", res.error);
      return false;
    }

    pushToast(
      "success",
      `Combined ${res.data.group.label} (${res.data.group.totalCapacity} seats).`,
    );
    setCombineSelection([]);
    setCombineMode(false);
    setSelectedTarget({ type: "group", id: res.data.group.id });
    return true;
  };

  const handleSplitGroup = async (groupId: string): Promise<boolean> => {
    const res = await postJson<{ state: ReceptionState; error?: string }>(
      "/api/reception/tables/split",
      "POST",
      { groupId },
    );

    if (!res.ok) {
      pushToast("error", res.error);
      return false;
    }

    pushToast("success", "Combined group split back into individual tables.");
    setSelectedTarget(null);
    return true;
  };

  const handleAssignTable = async (
    targetType: "table" | "group",
    targetId: string,
  ): Promise<boolean> => {
    const res = await postJson("/api/reception/tables/action", "POST", {
      action: "seat",
      targetType,
      targetId,
    });
    if (!res.ok) {
      pushToast("error", res.error);
      return false;
    }
    pushToast("success", "Table assigned.");
    return true;
  };

  const handleAddOrderItem = async (input: {
    targetType: "table" | "group";
    targetId: string;
    menuItemId: string;
    itemName: string;
    qty: number;
  }): Promise<boolean> => {
    const res = await postJson("/api/reception/tables/action", "POST", {
      action: "add-item",
      targetType: input.targetType,
      targetId: input.targetId,
      menuItemId: input.menuItemId,
      qty: input.qty,
    });
    if (!res.ok) {
      pushToast("error", res.error);
      return false;
    }
    pushToast("success", `Added ${input.qty}× ${input.itemName} to order.`);
    return true;
  };

  const handleUpdateOrderItemQty = async (
    orderId: string,
    itemId: string,
    qty: number,
  ): Promise<boolean> => {
    const res = await postJson("/api/reception/tables/action", "POST", {
      action: "update-item-qty",
      orderId,
      itemId,
      qty,
    });
    if (!res.ok) {
      pushToast("error", res.error);
      return false;
    }
    pushToast("success", "Order quantity updated.");
    return true;
  };

  const handleWaiterAction = async (
    targetType: "table" | "group",
    targetId: string,
    mode: "send" | "resolve",
  ) => {
    const res = await postJson("/api/reception/tables/action", "POST", {
      action:
        mode === "send"
          ? "request-staff-assistance"
          : "resolve-staff-assistance",
      targetType,
      targetId,
    });
    if (!res.ok) {
      pushToast("error", res.error);
      return;
    }
    pushToast(
      "success",
      mode === "send"
        ? "Waiter sent for table."
        : "Waiter sent and call closed.",
    );
  };

  const handleApplyDiscount = async (
    orderId: string,
    discountAmount: number,
  ): Promise<boolean> => {
    const res = await postJson("/api/reception/tables/action", "POST", {
      action: "apply-discount",
      orderId,
      discountAmount,
    });
    if (!res.ok) {
      pushToast("error", res.error);
      return false;
    }
    pushToast("success", `Discount of ${formatINR(discountAmount)} applied.`);
    return true;
  };

  const handleSettleBill = async (
    orderId: string,
    paymentMethod: "card" | "cash" | "upi",
    amountRupees?: number,
    idempotencyKey?: string,
  ): Promise<boolean> => {
    const res = await postJson<{
      state?: ReceptionState;
      paymentStatus?: "pending" | "succeeded" | "failed";
      error?: string;
    }>("/api/reception/tables/action", "POST", {
      action: "settle-bill",
      orderId,
      paymentMethod,
      amountRupees,
      idempotencyKey,
    });
    if (!res.ok) {
      pushToast("error", res.error);
      return false;
    }
    if (res.data.paymentStatus === "pending") {
      pushToast(
        "success",
        "Online payment initiated (pending provider confirmation).",
      );
      return true;
    }
    if (res.data.paymentStatus === "succeeded") {
      setBillTarget(null);
      setSelectedTarget(null);
      pushToast("success", "Payment recorded and table released.");
      return true;
    }
    if (amountRupees !== undefined) {
      pushToast(
        "success",
        `Partial payment of ${formatINR(amountRupees)} recorded.`,
      );
    } else {
      setSelectedTarget(null);
      pushToast("success", "Bill settled and session closed.");
    }
    return true;
  };

  const handleInitiateOnlinePayment = async (input: {
    orderId: string;
    delivery: "whatsapp" | "print";
    whatsappNumber?: string;
    idempotencyKey?: string;
  }): Promise<{
    billId: string;
    paymentId: string;
    amountPaise: number;
    upiUri: string;
    paymentUrl: string;
  } | null> => {
    const res = await postJson<{
      state?: ReceptionState;
      billId: string;
      paymentId: string;
      amountPaise: number;
      upiUri: string;
      paymentUrl: string;
      error?: string;
    }>("/api/reception/tables/action", "POST", {
      action: "initiate-online-payment",
      ...input,
    });
    if (!res.ok) {
      pushToast("error", res.error);
      return null;
    }
    pushToast(
      "success",
      "Online payment link generated (awaiting verified gateway confirmation).",
    );
    return {
      billId: res.data.billId,
      paymentId: res.data.paymentId,
      amountPaise: res.data.amountPaise,
      upiUri: res.data.upiUri,
      paymentUrl: res.data.paymentUrl,
    };
  };

  const handleVerifyOnlinePayment = async (
    billId: string,
    paymentId: string,
  ): Promise<{
    paymentStatus: "pending" | "succeeded" | "failed" | "expired";
  } | null> => {
    const res = await postJson<{
      state?: ReceptionState;
      paymentStatus: "pending" | "succeeded" | "failed" | "expired";
      error?: string;
    }>("/api/reception/tables/action", "POST", {
      action: "verify-online-payment",
      billId,
      paymentId,
    });
    if (!res.ok) {
      return null;
    }
    if (res.data.paymentStatus === "succeeded") {
      setBillTarget(null);
      setSelectedTarget(null);
      pushToast("success", "Online payment verified and table released.");
    } else if (
      res.data.paymentStatus === "failed" ||
      res.data.paymentStatus === "expired"
    ) {
      pushToast(
        "error",
        res.data.paymentStatus === "expired"
          ? "Payment link expired. Please generate a new payment link or collect Cash."
          : "Online payment failed. Please retry or collect Cash.",
      );
    }
    return { paymentStatus: res.data.paymentStatus };
  };

  const handleReleaseTable = async (
    targetType: "table" | "group",
    targetId: string,
  ) => {
    const res = await postJson("/api/reception/tables/action", "POST", {
      action: "set-status",
      targetType,
      targetId,
      nextStatus: "available",
    });
    if (!res.ok) {
      pushToast("error", res.error);
      return;
    }
    pushToast("success", "Table released and marked Available.");
  };

  if (isLoading) {
    return (
      <div className="flex min-h-dvh flex-col bg-bg">
        <div className="h-16 border-b border-border bg-section/80" />
        <div className="mx-auto w-full max-w-[1600px] flex-1 p-4 lg:p-6">
          <div className="h-full min-h-[520px] animate-pulse rounded-2xl border border-border bg-section" />
        </div>
      </div>
    );
  }

  if (loadError || !state) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-bg p-6">
        <div className="max-w-sm rounded-2xl border border-border bg-card p-6 text-center shadow-lg">
          <AlertCircle className="mx-auto h-8 w-8 text-error" />
          <h1 className="mt-3 font-heading text-lg font-semibold text-ink">
            Failed to load Reception
          </h1>
          <p className="mt-1 text-xs text-muted">
            {loadError ?? "Unexpected error."}
          </p>
          <button
            type="button"
            onClick={() => void fetchState()}
            className="mt-4 inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-white hover:bg-primary-hover"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Retry
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-dvh flex-col bg-bg text-ink">
      <div className="print:hidden">
        <ReceptionHeader
          searchQuery={searchQuery}
          onChangeSearchQuery={setSearchQuery}
          operatingStatus={state.operatingStatus}
        />
      </div>

      <main className="mx-auto flex w-full max-w-[1600px] flex-1 p-4 sm:p-5 lg:p-6 print:hidden">
        <FloorMap
          state={state}
          floorFilter={floorFilter}
          onChangeFloorFilter={handleChangeFloorFilter}
          selectedTarget={selectedTarget}
          onSelectTarget={(target) => {
            setBillTarget(null);
            setSelectedTarget(target);
          }}
          onOpenBill={(target) => {
            setSelectedTarget(null);
            setBillTarget(target);
          }}
          combineMode={combineMode}
          onToggleCombineMode={handleToggleCombineMode}
          combineSelection={combineSelection}
          onToggleCombineTable={handleToggleCombineTable}
          onClearCombineSelection={() => setCombineSelection([])}
          onConfirmCombine={handleConfirmCombine}
          isMutating={isMutating}
          searchQuery={searchQuery}
          onNotifyIneligible={(reason) => pushToast("error", reason)}
        />
      </main>

      <div className="print:hidden">
        <TableDetailDrawer
          state={state}
          selectedTarget={selectedTarget}
          onClose={() => setSelectedTarget(null)}
          isMutating={isMutating}
          onAssignTable={handleAssignTable}
          onAddOrderItem={handleAddOrderItem}
          onUpdateOrderItemQty={handleUpdateOrderItemQty}
          onReleaseTable={handleReleaseTable}
          onStartCombineFromTable={(tableId) => {
            setSelectedTarget(null);
            setCombineMode(true);
            setCombineSelection([tableId]);
          }}
          onSplitGroup={handleSplitGroup}
          onOpenBill={(target) => {
            setSelectedTarget(null);
            setBillTarget(target);
          }}
          onWaiterAction={handleWaiterAction}
        />
      </div>

      <BillSidebar
        state={state}
        target={billTarget}
        onClose={() => setBillTarget(null)}
        isMutating={isMutating}
        onAddOrderItem={handleAddOrderItem}
        onApplyDiscount={handleApplyDiscount}
        onSettleBill={handleSettleBill}
        onInitiateOnlinePayment={handleInitiateOnlinePayment}
        onVerifyOnlinePayment={handleVerifyOnlinePayment}
      />
    </div>
  );
}
