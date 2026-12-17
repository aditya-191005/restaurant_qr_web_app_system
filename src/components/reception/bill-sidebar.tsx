"use client";

import {
  AlertCircle,
  CreditCard,
  Layers,
  Plus,
  Receipt,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useRef, useState } from "react";
import { formatINR } from "@/lib/currency";
import { computeOrderTotals } from "@/lib/reception/domain";
import { cn } from "@/lib/cn";
import { EASE_OUT_EXPO } from "@/lib/motion";
import type { ReceptionState } from "@/lib/reception/types";
import { ORDER_STATUS_META } from "./status-styles";

interface BillSidebarProps {
  state: ReceptionState;
  target: { type: "table" | "group"; id: string } | null;
  onClose: () => void;
  isMutating: boolean;
  onAddOrderItem: (input: {
    targetType: "table" | "group";
    targetId: string;
    menuItemId: string;
    itemName: string;
    qty: number;
  }) => Promise<boolean>;
  onGenerateBill?: (orderId: string) => Promise<boolean>;
  onApplyDiscount: (
    orderId: string,
    discountAmount: number,
  ) => Promise<boolean>;
  onSettleBill: (
    orderId: string,
    paymentMethod: "card" | "cash" | "upi",
    amountRupees?: number,
    idempotencyKey?: string,
  ) => Promise<boolean>;
}

export function BillSidebar({
  state,
  target,
  onClose,
  isMutating,
  onAddOrderItem,
  onGenerateBill,
  onApplyDiscount,
  onSettleBill,
}: BillSidebarProps) {
  const [selectedMenuItemId, setSelectedMenuItemId] = useState("");
  const [itemQty, setItemQty] = useState("1");
  const [paymentDraft, setPaymentDraft] = useState<{
    orderId: string;
    value: string;
  } | null>(null);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [discountDraft, setDiscountDraft] = useState<{
    orderId: string;
    value: string;
  } | null>(null);
  const [discountError, setDiscountError] = useState<string | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<"card" | "cash" | "upi">(
    "cash",
  );
  const idempotencyAttemptRef = useRef<{
    signature: string;
    key: string;
  } | null>(null);

  const isGroup = target?.type === "group";
  const group =
    target && isGroup
      ? state.combinedGroups.find((g) => g.id === target.id)
      : undefined;
  const table =
    target && !isGroup
      ? state.tables.find((t) => t.id === target.id)
      : undefined;

  const activeOrderId = group ? group.activeOrderId : table?.activeOrderId;
  const activeOrder = activeOrderId
    ? state.orders.find((o) => o.id === activeOrderId)
    : undefined;

  const persistedDiscount = activeOrder?.discountAmount ?? 0;
  const activeOrderKey = activeOrder?.id ?? "";
  const discountInput =
    discountDraft && discountDraft.orderId === activeOrderKey
      ? discountDraft.value
      : persistedDiscount > 0
        ? String(persistedDiscount)
        : "";

  if (!target || (!group && !table)) return null;

  const memberTables = group
    ? state.tables.filter((t) => group.tableIds.includes(t.id))
    : [];
  const title = group ? group.label : table!.number;

  const totals = activeOrder
    ? computeOrderTotals(activeOrder)
    : {
        subtotal: 0,
        taxRate: 0.085,
        taxAmount: 0,
        discountAmount: 0,
        finalTotal: 0,
      };

  const availableMenuItems = state.menuItems.filter((m) => m.isAvailable);
  const activeMenuItemId =
    selectedMenuItemId &&
    availableMenuItems.some((m) => m.id === selectedMenuItemId)
      ? selectedMenuItemId
      : (availableMenuItems[0]?.id ?? "");

  const paidAmount = activeOrder?.paidAmount ?? 0;
  const remainingAmount =
    activeOrder?.remainingAmount !== undefined
      ? activeOrder.remainingAmount
      : Math.max(0, totals.finalTotal - paidAmount);

  const paymentAmountInput =
    paymentDraft && paymentDraft.orderId === activeOrderKey
      ? paymentDraft.value
      : remainingAmount > 0
        ? String(remainingAmount)
        : "";

  const handleAddItem = async (e: React.FormEvent) => {
    e.preventDefault();
    const picked = availableMenuItems.find((m) => m.id === activeMenuItemId);
    if (!picked) return;
    const ok = await onAddOrderItem({
      targetType: target.type,
      targetId: target.id,
      menuItemId: picked.id,
      itemName: picked.name,
      qty: Number(itemQty) || 1,
    });
    if (ok) {
      setItemQty("1");
    }
  };

  const handleApplyDiscount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrder) return;

    const trimmed = discountInput.trim();
    const amount = trimmed === "" ? 0 : Number(trimmed);

    if (!Number.isFinite(amount) || amount < 0) {
      setDiscountError("Discount must be ₹0 or greater.");
      return;
    }

    if (amount >= totals.subtotal) {
      setDiscountError(
        `Discount must be strictly less than the original bill (${formatINR(totals.subtotal)}).`,
      );
      return;
    }

    setDiscountError(null);
    const ok = await onApplyDiscount(activeOrder.id, amount);
    if (ok) {
      setDiscountDraft({ orderId: activeOrder.id, value: trimmed });
    }
  };

  const handleSettle = async () => {
    if (!activeOrder) return;
    const parsedAmount = Number(paymentAmountInput);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setPaymentError("Enter a payment amount greater than ₹0.");
      return;
    }
    if (parsedAmount > remainingAmount + 0.001) {
      setPaymentError(
        `Payment cannot exceed remaining balance (${formatINR(remainingAmount)}).`,
      );
      return;
    }
    setPaymentError(null);
    const isFullSettlement = parsedAmount >= remainingAmount - 0.001;
    const signature = `${activeOrder.id}:${paymentMethod}:${isFullSettlement ? "full" : parsedAmount}`;
    if (idempotencyAttemptRef.current?.signature !== signature) {
      idempotencyAttemptRef.current = {
        signature,
        key: `idem_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
      };
    }
    const idempotencyKey = idempotencyAttemptRef.current.key;
    const ok = await onSettleBill(
      activeOrder.id,
      paymentMethod,
      isFullSettlement ? undefined : parsedAmount,
      idempotencyKey,
    );
    if (ok) {
      idempotencyAttemptRef.current = null;
      setPaymentDraft(null);
      if (paymentMethod === "cash" && isFullSettlement) {
        onClose();
      }
    }
  };

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
        className="fixed inset-0 z-50 flex justify-end bg-black/35"
      >
        <motion.aside
          aria-label={`Bill for ${title}`}
          initial={{ x: "100%" }}
          animate={{ x: 0 }}
          exit={{ x: "100%" }}
          transition={{ duration: 0.26, ease: EASE_OUT_EXPO }}
          onClick={(e) => e.stopPropagation()}
          className="flex h-full w-full max-w-md flex-col border-l border-border bg-section shadow-2xl"
        >
          {/* Header */}
          <div className="flex items-start justify-between border-b border-border bg-card px-5 py-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Receipt className="h-4 w-4 text-primary" aria-hidden="true" />
                <h2 className="truncate font-heading text-lg font-bold text-ink">
                  {title}
                </h2>
              </div>
              <p className="mt-0.5 text-xs text-muted">
                {activeOrder
                  ? `Order ${activeOrder.orderNumber}`
                  : "Active Bill"}
              </p>
              {isGroup && memberTables.length > 0 ? (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {memberTables.map((m) => (
                    <span
                      key={m.id}
                      className="inline-flex items-center gap-1 rounded-md border border-border bg-bg px-2 py-0.5 text-[10px] font-semibold text-muted"
                    >
                      <Layers className="h-2.5 w-2.5 text-primary" />
                      {m.number} ({m.capacity})
                    </span>
                  ))}
                </div>
              ) : null}
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close bill sidebar"
              className="rounded-lg border border-border bg-bg p-1.5 text-muted hover:text-ink"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Order Items & Add Item */}
          <div className="flex-1 space-y-5 overflow-y-auto p-5">
            {activeOrder ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="font-heading text-xs font-semibold tracking-wider uppercase text-muted">
                    Order Items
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

                {activeOrder.items.length === 0 ? (
                  <p className="rounded-xl border border-border bg-card p-4 text-center text-xs text-muted">
                    No items in this order yet.
                  </p>
                ) : (
                  <div className="overflow-x-auto rounded-xl border border-border bg-card">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-border bg-bg/60 text-[11px] font-semibold text-muted">
                          <th scope="col" className="px-3 py-2.5">
                            Item Name
                          </th>
                          <th scope="col" className="px-2.5 py-2.5 text-right">
                            Quantity
                          </th>
                          <th scope="col" className="px-2.5 py-2.5 text-right">
                            Rate
                          </th>
                          <th scope="col" className="px-3 py-2.5 text-right">
                            Amount
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/70">
                        {activeOrder.items.map((item) => (
                          <tr key={item.id}>
                            <td className="px-3 py-2.5 font-medium text-ink">
                              {item.name}
                            </td>
                            <td className="px-2.5 py-2.5 text-right tabular-nums text-muted">
                              {item.qty}
                            </td>
                            <td className="px-2.5 py-2.5 text-right tabular-nums text-muted">
                              {formatINR(item.price)}
                            </td>
                            <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-ink">
                              {formatINR(item.qty * item.price)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-xl border border-border bg-card p-4 text-center">
                <p className="text-xs font-medium text-ink">
                  No active items billed yet
                </p>
                <p className="mt-1 text-[11px] text-muted">
                  Add an item below to start the running bill for {title}.
                </p>
              </div>
            )}

            {/* Add Item Form */}
            {!activeOrder?.paid ? (
              <form
                onSubmit={handleAddItem}
                className="space-y-2.5 rounded-xl border border-border bg-card p-3.5"
              >
                <p className="font-heading text-xs font-semibold tracking-wider uppercase text-muted">
                  Add Catalog Item
                </p>
                {availableMenuItems.length === 0 ? (
                  <p className="rounded-lg border border-border bg-bg px-3 py-2 text-xs text-muted">
                    No available dishes in catalog.
                  </p>
                ) : (
                  <div className="grid grid-cols-6 gap-2">
                    <select
                      aria-label="Select available menu dish"
                      value={activeMenuItemId}
                      onChange={(e) => setSelectedMenuItemId(e.target.value)}
                      className="col-span-3 h-9 rounded-lg border border-border bg-bg px-2.5 text-xs text-ink focus:border-primary focus:outline-none"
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
                      className="col-span-1 h-9 rounded-lg border border-border bg-bg px-2 text-xs text-ink focus:border-primary focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={isMutating}
                      className="col-span-2 inline-flex h-9 items-center justify-center gap-1 rounded-lg bg-primary text-xs font-semibold text-white hover:bg-primary-hover disabled:opacity-60"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add
                    </button>
                  </div>
                )}
              </form>
            ) : null}

            {/* Validated Discount Control */}
            {activeOrder && !activeOrder.paid ? (
              <form
                noValidate
                onSubmit={handleApplyDiscount}
                className="space-y-2 rounded-xl border border-border bg-card p-3.5"
              >
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="bill-discount-input"
                    className="font-heading text-xs font-semibold tracking-wider uppercase text-muted"
                  >
                    Discount (INR)
                  </label>
                  <span className="text-[11px] text-muted">
                    Must be &lt; {formatINR(totals.subtotal)}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    id="bill-discount-input"
                    type="number"
                    step="any"
                    value={discountInput}
                    onChange={(e) => {
                      setDiscountDraft({
                        orderId: activeOrderKey,
                        value: e.target.value,
                      });
                      if (discountError) setDiscountError(null);
                    }}
                    placeholder="0"
                    aria-invalid={Boolean(discountError)}
                    className={cn(
                      "h-9 flex-1 rounded-lg border bg-bg px-3 text-xs text-ink placeholder:text-muted/65 focus:outline-none",
                      discountError
                        ? "border-error focus:border-error"
                        : "border-border focus:border-primary",
                    )}
                  />
                  <button
                    type="submit"
                    disabled={isMutating}
                    className="h-9 rounded-lg border border-border bg-bg px-3 text-xs font-semibold text-ink hover:border-primary/60 disabled:opacity-60"
                  >
                    Apply
                  </button>
                </div>
                {discountError ? (
                  <p
                    role="alert"
                    className="flex items-center gap-1.5 text-[11px] font-medium text-error"
                  >
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                    <span>{discountError}</span>
                  </p>
                ) : null}
              </form>
            ) : null}
          </div>

          {/* Bill Breakdown & Payment Footer */}
          <div className="space-y-3.5 border-t border-border bg-card p-5">
            <dl className="space-y-1.5 text-xs">
              <div className="flex items-center justify-between text-muted">
                <dt>Subtotal</dt>
                <dd className="font-medium tabular-nums text-ink">
                  {formatINR(totals.subtotal)}
                </dd>
              </div>
              <div className="flex items-center justify-between text-muted">
                <dt>Taxes ({(totals.taxRate * 100).toFixed(1)}%)</dt>
                <dd className="font-medium tabular-nums text-ink">
                  {formatINR(totals.taxAmount)}
                </dd>
              </div>
              <div className="flex items-center justify-between text-muted">
                <dt>Discounts</dt>
                <dd className="font-medium tabular-nums text-emerald-500">
                  -{formatINR(totals.discountAmount)}
                </dd>
              </div>
              <div className="flex items-center justify-between border-t border-border pt-2 text-sm font-bold text-ink">
                <dt>Final Payable</dt>
                <dd className="font-heading text-lg tabular-nums text-primary">
                  {formatINR(totals.finalTotal)}
                </dd>
              </div>
              {paidAmount > 0 ? (
                <>
                  <div className="flex items-center justify-between text-emerald-500">
                    <dt>Paid So Far</dt>
                    <dd className="font-semibold tabular-nums">
                      -{formatINR(paidAmount)}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between font-bold text-ink">
                    <dt>Remaining Balance</dt>
                    <dd className="tabular-nums text-primary">
                      {formatINR(remainingAmount)}
                    </dd>
                  </div>
                </>
              ) : null}
            </dl>

            {activeOrder && !activeOrder.billId && onGenerateBill ? (
              <button
                type="button"
                disabled={isMutating || activeOrder.items.length === 0}
                onClick={() => void onGenerateBill(activeOrder.id)}
                className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-border bg-bg text-xs font-semibold text-ink hover:border-primary/60 disabled:opacity-50"
              >
                <Receipt className="h-3.5 w-3.5 text-primary" />
                <span>Generate Official Bill</span>
              </button>
            ) : null}

            {activeOrder && !activeOrder.paid ? (
              <div className="space-y-2.5">
                <div className="grid grid-cols-3 gap-1.5">
                  {(["card", "cash", "upi"] as const).map((method) => (
                    <button
                      key={method}
                      type="button"
                      onClick={() => setPaymentMethod(method)}
                      className={cn(
                        "rounded-lg border py-1.5 text-xs font-semibold uppercase transition-colors",
                        paymentMethod === method
                          ? "border-primary bg-primary/12 text-primary"
                          : "border-border bg-bg text-muted hover:text-ink",
                      )}
                    >
                      {method}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={1}
                    step="0.01"
                    aria-label="Payment amount in INR"
                    value={paymentAmountInput}
                    onChange={(e) => {
                      setPaymentDraft({
                        orderId: activeOrderKey,
                        value: e.target.value,
                      });
                      if (paymentError) setPaymentError(null);
                    }}
                    className="h-10 w-32 rounded-xl border border-border bg-bg px-3 text-xs font-semibold tabular-nums text-ink focus:border-primary focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={isMutating || remainingAmount <= 0}
                    onClick={handleSettle}
                    className="inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-xl bg-primary px-3 text-xs font-semibold text-white shadow-sm hover:bg-primary-hover disabled:opacity-50"
                  >
                    <CreditCard className="h-4 w-4" />
                    <span>
                      Pay ({formatINR(Number(paymentAmountInput) || 0)})
                    </span>
                  </button>
                </div>
                {paymentError ? (
                  <p
                    role="alert"
                    className="text-[11px] font-medium text-error"
                  >
                    {paymentError}
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>
        </motion.aside>
      </motion.div>
    </AnimatePresence>
  );
}
