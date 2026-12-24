"use client";

import {
  BellRing,
  CheckCircle2,
  Clock,
  History,
  Layers,
  Plus,
  Receipt,
  Split,
  Timer,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { formatINR } from "@/lib/currency";
import {
  computeOrderTotals,
  getBlockingBillForRelease,
  getTargetSessionOrders,
  mergeSessionOrderItems,
  validateSplitGroup,
} from "@/lib/reception/domain";
import { cn } from "@/lib/cn";
import { EASE_OUT_EXPO } from "@/lib/motion";
import { TableQrHeaderPopover } from "@/components/ui/table-qr-code";
import type { ReceptionState } from "@/lib/reception/types";
import {
  ORDER_STATUS_META,
  RECEPTION_TABLE_VISUAL_META,
  formatElapsedMinutes,
  getReceptionTableVisualStatus,
} from "./status-styles";

interface TableDetailDrawerProps {
  state: ReceptionState;
  selectedTarget: { type: "table" | "group"; id: string } | null;
  onClose: () => void;
  isMutating: boolean;
  onAssignTable: (
    targetType: "table" | "group",
    targetId: string,
  ) => Promise<boolean>;
  onAddOrderItem: (input: {
    targetType: "table" | "group";
    targetId: string;
    menuItemId: string;
    itemName: string;
    qty: number;
  }) => Promise<boolean>;
  onUpdateOrderItemQty?: (
    orderId: string,
    itemId: string,
    qty: number,
  ) => Promise<boolean>;
  onReleaseTable: (
    targetType: "table" | "group",
    targetId: string,
  ) => Promise<void>;
  onStartCombineFromTable: (tableId: string) => void;
  onSplitGroup: (groupId: string) => Promise<boolean>;
  onOpenBill: (target: { type: "table" | "group"; id: string }) => void;
  onWaiterAction: (
    targetType: "table" | "group",
    targetId: string,
    mode: "send" | "resolve",
  ) => Promise<void>;
}

export function TableDetailDrawer({
  state,
  selectedTarget,
  onClose,
  isMutating,
  onAssignTable,
  onAddOrderItem,
  onUpdateOrderItemQty,
  onReleaseTable,
  onStartCombineFromTable,
  onSplitGroup,
  onOpenBill,
  onWaiterAction,
}: TableDetailDrawerProps) {
  const [showAddItemForm, setShowAddItemForm] = useState(false);
  const [selectedMenuItemId, setSelectedMenuItemId] = useState("");
  const [itemQty, setItemQty] = useState("1");
  const [nowMs, setNowMs] = useState(() => Date.now());

  const selectedGroup =
    selectedTarget?.type === "group"
      ? state.combinedGroups.find((g) => g.id === selectedTarget.id)
      : undefined;
  const selectedTable =
    selectedTarget?.type === "table"
      ? state.tables.find((t) => t.id === selectedTarget.id)
      : undefined;

  const hasLiveTimer = Boolean(
    selectedGroup?.isTemporary ||
    selectedGroup?.waiterCallRequested ||
    selectedTable?.waiterCallRequested,
  );

  useEffect(() => {
    if (!hasLiveTimer) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [hasLiveTimer]);

  if (!selectedTarget) return null;

  const isGroup = selectedTarget.type === "group";
  const group = selectedGroup;
  const table = selectedTable;

  if (!group && !table) return null;

  const memberTables = group
    ? state.tables.filter((t) => group.tableIds.includes(t.id))
    : [];
  const status = group ? group.status : table!.status;
  const visualStatus = getReceptionTableVisualStatus(status);
  const isAvailable = visualStatus === "available";
  const capacity = group ? group.totalCapacity : table!.capacity;
  const title = group ? group.label : table!.number;
  const floor = state.floors.find(
    (f) => f.id === (group ? group.floorId : table!.floorId),
  );
  const statusMeta = RECEPTION_TABLE_VISUAL_META[visualStatus];

  const sessionOrders = getTargetSessionOrders(state, selectedTarget);
  const activeOrderId = group ? group.activeOrderId : table!.activeOrderId;
  const activeOrder =
    (activeOrderId
      ? sessionOrders.find((o) => o.id === activeOrderId)
      : undefined) ?? sessionOrders[0];
  const combinedSessionItems =
    sessionOrders.length > 1
      ? mergeSessionOrderItems(sessionOrders)
      : activeOrder?.items ?? [];
  const activeOrderTotals = activeOrder
    ? computeOrderTotals({ ...activeOrder, items: combinedSessionItems })
    : null;
  const qrSourceTable = isGroup
    ? memberTables.find((m) => Boolean(m.qrCodeId)) ?? memberTables[0]
    : table;
  const blockingBill = getBlockingBillForRelease(
    state,
    selectedTarget.type,
    selectedTarget.id,
  );

  const waiterRequested = group
    ? Boolean(group.waiterCallRequested)
    : Boolean(table!.waiterCallRequested);
  const waiterStatus = group ? group.waiterStatus : table!.waiterStatus;
  const waiterCallAt = group ? group.waiterCallAt : table!.waiterCallAt;

  const splitValidation = group
    ? validateSplitGroup(state, group.id)
    : undefined;

  const historyEntries = group
    ? (memberTables[0]?.history ?? [])
    : table!.history;

  const remainingExpirySeconds =
    group?.isTemporary && group.expiresAt
      ? Math.max(0, Math.ceil((group.expiresAt - nowMs) / 1000))
      : null;

  const availableMenuItems = state.menuItems.filter((m) => m.isAvailable);
  const activeMenuItemId =
    selectedMenuItemId &&
    availableMenuItems.some((m) => m.id === selectedMenuItemId)
      ? selectedMenuItemId
      : (availableMenuItems[0]?.id ?? "");

  const handleItemSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const picked = availableMenuItems.find((m) => m.id === activeMenuItemId);
    if (!picked) return;
    const ok = await onAddOrderItem({
      targetType: selectedTarget.type,
      targetId: selectedTarget.id,
      menuItemId: picked.id,
      itemName: picked.name,
      qty: Number(itemQty) || 1,
    });
    if (ok) {
      setItemQty("1");
      setShowAddItemForm(false);
    }
  };

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-40 flex justify-end bg-black/50 backdrop-blur-xs"
        onClick={onClose}
      >
        <motion.aside
          aria-label={`${title} details`}
          initial={{ x: "100%" }}
          animate={{ x: 0 }}
          exit={{ x: "100%" }}
          transition={{ duration: 0.26, ease: EASE_OUT_EXPO }}
          onClick={(e) => e.stopPropagation()}
          className="flex h-full w-full max-w-md flex-col border-l border-border bg-section shadow-2xl"
        >
          {/* Drawer Header */}
          <div className="flex items-start justify-between gap-2 border-b border-border bg-card px-5 py-4">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-heading text-lg font-bold text-ink">
                  {title}
                </h2>
                <span
                  className={cn(
                    "rounded-full border px-2.5 py-0.5 text-[11px] font-semibold",
                    statusMeta.badgeClass,
                  )}
                >
                  {statusMeta.label}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-muted">
                {floor?.name} · {capacity} seats
                {group
                  ? ` (${memberTables.map((m) => `${m.number}:${m.capacity}`).join(" + ")})`
                  : ""}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {qrSourceTable?.qrCodeId ? (
                <TableQrHeaderPopover
                  key={qrSourceTable.id}
                  qrCodeId={qrSourceTable.qrCodeId}
                  tableNumber={isGroup ? title : qrSourceTable.number}
                />
              ) : null}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close table details"
                className="rounded-lg border border-border bg-bg p-1.5 text-muted hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Drawer Content */}
          <div className="flex-1 space-y-5 overflow-y-auto p-5">
            {/* Temporary Group 2-Minute Countdown Notice */}
            {group?.isTemporary && remainingExpirySeconds !== null ? (
              <div className="rounded-xl border border-primary/40 bg-primary/10 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary">
                    <Timer className="h-4 w-4" />
                    Temporary Combination
                  </span>
                  <span className="rounded-md bg-card px-2 py-0.5 font-mono text-xs font-bold tabular-nums text-primary">
                    {String(Math.floor(remainingExpirySeconds / 60)).padStart(
                      2,
                      "0",
                    )}
                    :{String(remainingExpirySeconds % 60).padStart(2, "0")}
                  </span>
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-ink/85">
                  Assign this {capacity}-seat group within 2 minutes or these
                  tables will automatically split back to individual Available
                  tables.
                </p>
              </div>
            ) : null}

            {/* Customer Staff Assistance Card (Only shown when a customer request exists) */}
            {waiterRequested ? (
              <div className="rounded-xl border border-amber-500/45 bg-amber-500/12 p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-500">
                    <BellRing className="h-4 w-4 animate-pulse" />
                    {waiterStatus === "dispatched"
                      ? "Staff Assistance Dispatched"
                      : "Customer Requested Assistance"}
                  </span>
                  <span className="rounded-md bg-card px-2 py-0.5 text-[11px] font-semibold tabular-nums text-amber-500">
                    Waiting {formatElapsedMinutes(waiterCallAt, nowMs)}
                  </span>
                </div>

                <div className="mt-3">
                  <button
                    type="button"
                    disabled={isMutating}
                    onClick={() =>
                      void onWaiterAction(
                        selectedTarget.type,
                        selectedTarget.id,
                        "resolve",
                      )
                    }
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-3 py-2 text-xs font-semibold text-black hover:bg-amber-400 disabled:opacity-60"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Waiter Sent
                  </button>
                </div>
              </div>
            ) : null}

            {/* Occupied Session Info */}
            {!isAvailable ? (
              <div className="rounded-xl border border-border bg-card p-3.5">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-xs text-muted">Active Table Session</p>
                    <p className="mt-0.5 flex items-center gap-1.5 text-sm font-semibold text-ink">
                      <Users className="h-3.5 w-3.5 text-primary" />
                      <span>{capacity} seats allocated</span>
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-lg bg-bg px-2.5 py-1 text-xs font-semibold tabular-nums text-ink">
                    <Clock className="h-3 w-3 text-primary" />
                    {formatElapsedMinutes(
                      group ? group.seatedAt : table!.seatedAt,
                      nowMs,
                    )}
                  </span>
                </div>
              </div>
            ) : null}

            {/* Active Order Card (Read-only kitchen prep status; no Mark Order Ready) */}
            {activeOrder ? (
              <div className="rounded-xl border border-border bg-card p-3.5">
                <div className="flex items-center justify-between">
                  <span className="font-heading text-sm font-bold text-ink">
                    Order {activeOrder.orderNumber}
                  </span>
                  <span
                    className={cn(
                      "rounded-full border px-2 py-0.5 text-[10px] font-semibold",
                      ORDER_STATUS_META[activeOrder.status].badgeClass,
                    )}
                  >
                    {ORDER_STATUS_META[activeOrder.status].label}
                  </span>
                </div>
                <ul className="mt-2.5 space-y-1.5 text-xs text-muted">
                  {activeOrder.items.map((item) => (
                    <li
                      key={item.id}
                      className="flex items-center justify-between gap-2"
                    >
                      <span className="min-w-0 truncate">
                        {item.qty}× {item.name}
                      </span>
                      <div className="flex items-center gap-2">
                        {onUpdateOrderItemQty && !activeOrder.paid ? (
                          <div className="inline-flex items-center rounded-lg border border-border bg-bg">
                            <button
                              type="button"
                              disabled={isMutating || item.qty <= 1}
                              onClick={() =>
                                void onUpdateOrderItemQty(
                                  activeOrder.id,
                                  item.id,
                                  item.qty - 1,
                                )
                              }
                              aria-label={`Decrease ${item.name} quantity`}
                              className="px-1.5 py-0.5 text-[11px] font-semibold text-muted hover:text-ink disabled:opacity-40"
                            >
                              -
                            </button>
                            <span className="px-1.5 text-[11px] tabular-nums text-ink">
                              {item.qty}
                            </span>
                            <button
                              type="button"
                              disabled={isMutating}
                              onClick={() =>
                                void onUpdateOrderItemQty(
                                  activeOrder.id,
                                  item.id,
                                  item.qty + 1,
                                )
                              }
                              aria-label={`Increase ${item.name} quantity`}
                              className="px-1.5 py-0.5 text-[11px] font-semibold text-muted hover:text-ink disabled:opacity-40"
                            >
                              +
                            </button>
                          </div>
                        ) : null}
                        <span className="font-medium text-ink tabular-nums">
                          {formatINR(item.qty * item.price)}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
                <div className="mt-3 flex items-baseline justify-between border-t border-border pt-2.5">
                  <span className="text-xs font-semibold tracking-wider uppercase text-muted">
                    Total
                  </span>
                  <span className="font-heading text-base font-bold tabular-nums text-primary">
                    {formatINR(
                      activeOrderTotals?.finalTotal ?? activeOrder.totalAmount,
                    )}
                  </span>
                </div>
              </div>
            ) : null}

            {/* Contextual Actions */}
            <div className="space-y-2">
              <p className="font-heading text-xs font-semibold tracking-wider uppercase text-muted">
                Contextual Actions
              </p>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {isAvailable ? (
                  <>
                    <button
                      type="button"
                      disabled={isMutating}
                      onClick={() =>
                        void onAssignTable(
                          selectedTarget.type,
                          selectedTarget.id,
                        )
                      }
                      className={cn(
                        "inline-flex items-center justify-center gap-2 rounded-xl bg-primary px-3 py-2.5 text-xs font-semibold text-white hover:bg-primary-hover disabled:opacity-60",
                        isGroup && "sm:col-span-2",
                      )}
                    >
                      <UserPlus className="h-3.5 w-3.5" />
                      Assign Table ({capacity} seats)
                    </button>
                    {!isGroup ? (
                      <button
                        type="button"
                        onClick={() => onStartCombineFromTable(table!.id)}
                        className="inline-flex items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 py-2.5 text-xs font-semibold text-ink hover:border-primary/60"
                      >
                        <Layers className="h-3.5 w-3.5 text-primary" />
                        Combine Table
                      </button>
                    ) : null}
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => onOpenBill(selectedTarget)}
                      className="inline-flex items-center justify-center gap-2 rounded-xl bg-primary px-3 py-2.5 text-xs font-semibold text-white hover:bg-primary-hover"
                    >
                      <Receipt className="h-3.5 w-3.5" />
                      Open Bill
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowAddItemForm((prev) => !prev)}
                      className="inline-flex items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 py-2.5 text-xs font-semibold text-ink hover:border-primary/60"
                    >
                      <Plus className="h-3.5 w-3.5 text-primary" />
                      Add Order Item
                    </button>
                    {!blockingBill ? (
                      <button
                        type="button"
                        disabled={isMutating}
                        onClick={() =>
                          void onReleaseTable(
                            selectedTarget.type,
                            selectedTarget.id,
                          )
                        }
                        className="inline-flex items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 py-2.5 text-xs font-semibold text-ink hover:border-border-strong sm:col-span-2"
                      >
                        Release Table
                      </button>
                    ) : (
                      <p className="rounded-xl border border-border/70 bg-bg px-3 py-2 text-center text-[11px] text-muted sm:col-span-2">
                        Settle bill {blockingBill.orderNumber} before releasing
                        this table.
                      </p>
                    )}
                  </>
                )}
              </div>

              {/* Split Combined Group Section */}
              {isGroup && group ? (
                <div className="mt-2 rounded-xl border border-border bg-card p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold text-ink">
                        Combined Group Management
                      </p>
                      <p className="mt-0.5 text-[11px] text-muted">
                        {splitValidation?.ok
                          ? "Safe to split back into individual tables."
                          : splitValidation?.reason}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={isMutating || !splitValidation?.ok}
                      onClick={() => onSplitGroup(group.id)}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-border bg-bg px-3 py-2 text-xs font-semibold text-ink transition-colors hover:border-primary/60 disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <Split className="h-3.5 w-3.5 text-primary" />
                      Split Tables
                    </button>
                  </div>
                </div>
              ) : null}
            </div>

            {/* Add Order Item Form */}
            <AnimatePresence initial={false}>
              {showAddItemForm ? (
                <motion.form
                  key="item-form"
                  initial={{ opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  onSubmit={handleItemSubmit}
                  className="space-y-3 rounded-xl border border-border bg-card p-4"
                >
                  <p className="text-xs font-semibold text-ink">
                    Add Catalog Item to {title}
                  </p>
                  {availableMenuItems.length === 0 ? (
                    <p className="rounded-xl border border-border bg-bg px-3 py-2.5 text-xs text-muted">
                      No available dishes in catalog. Ask Admin to add or enable
                      menu items.
                    </p>
                  ) : (
                    <>
                      <div className="grid grid-cols-4 gap-2">
                        <select
                          aria-label="Select catalog dish"
                          value={activeMenuItemId}
                          onChange={(e) =>
                            setSelectedMenuItemId(e.target.value)
                          }
                          className="col-span-3 h-10 rounded-xl border border-border bg-bg px-3 text-sm text-ink focus:border-primary focus:outline-none"
                        >
                          {availableMenuItems.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.name} — {formatINR(m.price)}
                            </option>
                          ))}
                        </select>
                        <input
                          type="number"
                          min={1}
                          max={50}
                          value={itemQty}
                          onChange={(e) => setItemQty(e.target.value)}
                          aria-label="Quantity"
                          className="col-span-1 h-10 rounded-xl border border-border bg-bg px-3 text-sm text-ink focus:border-primary focus:outline-none"
                        />
                      </div>
                      <button
                        type="submit"
                        disabled={isMutating}
                        className="h-10 w-full rounded-xl bg-primary text-xs font-semibold text-white hover:bg-primary-hover disabled:opacity-60"
                      >
                        Add to Order
                      </button>
                    </>
                  )}
                </motion.form>
              ) : null}
            </AnimatePresence>

            {/* Activity History */}
            <div className="space-y-2.5 border-t border-border pt-4">
              <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted">
                <History className="h-3.5 w-3.5" />
                <span>Table Activity</span>
              </div>
              {historyEntries.length === 0 ? (
                <p className="text-xs text-muted">No recent table events.</p>
              ) : (
                <ul className="space-y-2">
                  {historyEntries.slice(0, 6).map((entry) => (
                    <li
                      key={entry.id}
                      className="rounded-xl border border-border/70 bg-card/60 px-3 py-2 text-xs"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-ink">
                          {entry.action}
                        </span>
                        <span className="text-[10px] text-muted">
                          {entry.actor}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-muted">
                        {entry.detail}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </motion.aside>
      </motion.div>
    </AnimatePresence>
  );
}
