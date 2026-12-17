"use client";

import { AlertCircle, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { formatINR } from "@/lib/currency";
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

  useEffect(() => {
    let active = true;
    fetch("/api/reception/state", { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error("Unable to load reception floor data.");
        }
        return (await res.json()) as { state: ReceptionState };
      })
      .then((data) => {
        if (active) {
          setState(data.state);
          setLoadError(null);
          setIsLoading(false);
        }
      })
      .catch((err) => {
        if (active) {
          setLoadError(
            err instanceof Error
              ? err.message
              : "Failed to load reception state.",
          );
          setIsLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, []);

  // Real-time synchronization with Admin / Kitchen / Waiter updates
  useEffect(() => {
    const source = new EventSource("/api/reception/stream");
    source.addEventListener("state", (event) => {
      try {
        const parsed = JSON.parse((event as MessageEvent<string>).data) as {
          state?: ReceptionState;
        };
        if (parsed.state) {
          setState(parsed.state);
        }
      } catch {
        // Ignore malformed event payloads
      }
    });
    return () => {
      source.close();
    };
  }, []);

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

  const handleGenerateBill = async (orderId: string): Promise<boolean> => {
    const res = await postJson("/api/reception/tables/action", "POST", {
      action: "generate-bill",
      orderId,
    });
    if (!res.ok) {
      pushToast("error", res.error);
      return false;
    }
    pushToast("success", "Official bill generated.");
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
      <ReceptionHeader
        searchQuery={searchQuery}
        onChangeSearchQuery={setSearchQuery}
        operatingStatus={state.operatingStatus}
      />

      <main className="mx-auto flex w-full max-w-[1600px] flex-1 p-4 sm:p-5 lg:p-6">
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

      <BillSidebar
        state={state}
        target={billTarget}
        onClose={() => setBillTarget(null)}
        isMutating={isMutating}
        onAddOrderItem={handleAddOrderItem}
        onGenerateBill={handleGenerateBill}
        onApplyDiscount={handleApplyDiscount}
        onSettleBill={handleSettleBill}
      />
    </div>
  );
}
