"use client";

import {
  AlertCircle,
  Banknote,
  CheckCircle2,
  ExternalLink,
  Layers,
  Loader2,
  MessageCircle,
  Plus,
  Printer,
  QrCode,
  Receipt,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { QRCodeSVG } from "qrcode.react";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatINR } from "@/lib/currency";
import {
  computeOrderTotals,
  getTargetSessionOrders,
  mergeSessionOrderItems,
} from "@/lib/reception/domain";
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
  onInitiateOnlinePayment?: (input: {
    orderId: string;
    delivery: "whatsapp" | "print";
    whatsappNumber?: string;
    idempotencyKey?: string;
  }) => Promise<{
    billId: string;
    paymentId: string;
    amountPaise: number;
    upiUri: string;
    paymentUrl: string;
  } | null>;
  onVerifyOnlinePayment?: (
    billId: string,
    paymentId: string,
  ) => Promise<{
    paymentStatus: "pending" | "succeeded" | "failed" | "expired";
  } | null>;
}

export function BillSidebar({
  state,
  target,
  onClose,
  isMutating,
  onAddOrderItem,
  onApplyDiscount,
  onSettleBill,
  onInitiateOnlinePayment,
  onVerifyOnlinePayment,
}: BillSidebarProps) {
  const [selectedMenuItemId, setSelectedMenuItemId] = useState("");
  const [itemSearch, setItemSearch] = useState("");
  const [itemDropdownOpen, setItemDropdownOpen] = useState(false);
  const itemPickerRef = useRef<HTMLDivElement | null>(null);
  const [itemQty, setItemQty] = useState("1");
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [discountDraft, setDiscountDraft] = useState<{
    orderId: string;
    value: string;
  } | null>(null);
  const [discountError, setDiscountError] = useState<string | null>(null);
  const [deliveryMethod, setDeliveryMethod] = useState<"whatsapp" | "print">(
    "print",
  );
  const [whatsappDigits, setWhatsappDigits] = useState("");
  const [paymentMode, setPaymentMode] = useState<"cash" | "online">("cash");
  const [cashConfirmed, setCashConfirmed] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isCheckingStatus, setIsCheckingStatus] = useState(false);
  const [paymentNotice, setPaymentNotice] = useState<{
    kind: "success" | "error";
    message: string;
  } | null>(null);
  const [pendingOnline, setPendingOnline] = useState<{
    orderId: string;
    billId: string;
    paymentId: string;
    amountPaise: number;
    upiUri: string;
    paymentUrl: string;
  } | null>(null);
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

  const sessionOrders = useMemo(
    () => (target ? getTargetSessionOrders(state, target) : []),
    [state, target],
  );
  const activeOrderId = group ? group.activeOrderId : table?.activeOrderId;
  const activeOrder =
    (activeOrderId
      ? sessionOrders.find((o) => o.id === activeOrderId)
      : undefined) ?? sessionOrders[0];
  const combinedItems = useMemo(
    () => mergeSessionOrderItems(sessionOrders),
    [sessionOrders],
  );

  const activePending = useMemo(() => {
    if (!activeOrder || activeOrder.paid) return null;
    if (pendingOnline && pendingOnline.orderId === activeOrder.id) {
      return pendingOnline;
    }
    if (activeOrder.pendingPayment) {
      return {
        orderId: activeOrder.id,
        billId: activeOrder.pendingPayment.billId,
        paymentId: activeOrder.pendingPayment.paymentId,
        amountPaise: activeOrder.pendingPayment.amountPaise,
        upiUri:
          activeOrder.pendingPayment.upiUri ??
          activeOrder.pendingPayment.paymentUrl ??
          "",
        paymentUrl: activeOrder.pendingPayment.paymentUrl ?? "",
      };
    }
    return null;
  }, [activeOrder, pendingOnline]);

  useEffect(() => {
    if (!activePending || !onVerifyOnlinePayment || activeOrder?.paid) return;
    let cancelled = false;
    const interval = window.setInterval(async () => {
      if (cancelled) return;
      const res = await onVerifyOnlinePayment(
        activePending.billId,
        activePending.paymentId,
      );
      if (cancelled || !res) return;
      if (res.paymentStatus === "succeeded") {
        setPendingOnline(null);
        setPaymentNotice({
          kind: "success",
          message: "Online payment verified and table released.",
        });
      } else if (
        res.paymentStatus === "failed" ||
        res.paymentStatus === "expired"
      ) {
        setPendingOnline(null);
        setPaymentNotice({
          kind: "error",
          message:
            res.paymentStatus === "expired"
              ? "Payment link expired. Generate a new payment link or collect Cash."
              : "Online payment failed. Retry or collect Cash.",
        });
      }
    }, 5000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [activePending, activeOrder?.paid, onVerifyOnlinePayment]);

  useEffect(() => {
    if (!itemDropdownOpen) return;
    const handleOutside = (event: MouseEvent) => {
      if (
        itemPickerRef.current &&
        !itemPickerRef.current.contains(event.target as Node)
      ) {
        setItemDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [itemDropdownOpen]);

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
    ? computeOrderTotals({ ...activeOrder, items: combinedItems })
    : {
        subtotal: 0,
        taxRate: 0.085,
        taxAmount: 0,
        discountAmount: 0,
        finalTotal: 0,
      };

  const availableMenuItems = state.menuItems.filter((m) => m.isAvailable);
  const trimmedItemSearch = itemSearch.trim().toLowerCase();
  const filteredMenuItems =
    trimmedItemSearch === ""
      ? availableMenuItems
      : availableMenuItems.filter((m) =>
          m.name.toLowerCase().includes(trimmedItemSearch),
        );
  const selectedMenuItem = selectedMenuItemId
    ? availableMenuItems.find((m) => m.id === selectedMenuItemId)
    : undefined;

  const paidAmount = activeOrder?.paidAmount ?? 0;
  const remainingAmount = Math.max(
    0,
    Number((totals.finalTotal - paidAmount).toFixed(2)),
  );

  const handleAddItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMenuItem) return;
    const ok = await onAddOrderItem({
      targetType: target.type,
      targetId: target.id,
      menuItemId: selectedMenuItem.id,
      itemName: selectedMenuItem.name,
      qty: Number(itemQty) || 1,
    });
    if (ok) {
      setItemQty("1");
      setSelectedMenuItemId("");
      setItemSearch("");
      setItemDropdownOpen(false);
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

  const busy = isMutating || isSubmitting;

  const renderQrGraphic = (value: string, size: number) => {
    if (value.startsWith("data:image/")) {
      return (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={value}
          alt="Dynamic UPI Payment QR Code"
          width={size}
          height={size}
          className="block rounded"
        />
      );
    }
    return <QRCodeSVG value={value} size={size} />;
  };

  return (
    <>
      <AnimatePresence>
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="fixed inset-0 z-50 flex justify-end bg-black/35 print:hidden"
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
                {sessionOrders.length > 1
                  ? `${sessionOrders.length} Orders (${sessionOrders.map((o) => o.orderNumber).join(", ")})`
                  : activeOrder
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

                {combinedItems.length === 0 ? (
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
                        {combinedItems.map((item) => (
                          <tr key={`${item.name}-${item.price}`}>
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
                    <div ref={itemPickerRef} className="relative col-span-3">
                      <Search
                        className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted"
                        aria-hidden="true"
                      />
                      <input
                        type="text"
                        role="combobox"
                        aria-label="Search available menu dish"
                        aria-expanded={itemDropdownOpen}
                        aria-controls="bill-item-search-listbox"
                        aria-autocomplete="list"
                        autoComplete="off"
                        value={itemSearch}
                        onFocus={() => setItemDropdownOpen(true)}
                        onKeyDown={(e) => {
                          if (e.key === "Escape" && itemDropdownOpen) {
                            e.stopPropagation();
                            setItemDropdownOpen(false);
                          }
                        }}
                        onChange={(e) => {
                          setItemSearch(e.target.value);
                          setSelectedMenuItemId("");
                          setItemDropdownOpen(true);
                        }}
                        placeholder="Search item..."
                        className="h-9 w-full rounded-lg border border-border bg-bg pr-2.5 pl-8 text-xs text-ink placeholder:text-muted/65 focus:border-primary focus:outline-none"
                      />
                      {itemDropdownOpen ? (
                        <ul
                          id="bill-item-search-listbox"
                          role="listbox"
                          className="absolute right-0 left-0 z-30 mt-1 max-h-48 overflow-y-auto rounded-lg border border-border bg-card py-1 shadow-lg"
                        >
                          {filteredMenuItems.length === 0 ? (
                            <li
                              role="option"
                              aria-selected="false"
                              aria-disabled="true"
                              className="cursor-not-allowed select-none px-3 py-2 text-xs text-muted"
                            >
                              Nothing
                            </li>
                          ) : (
                            filteredMenuItems.map((m) => (
                              <li
                                key={m.id}
                                role="option"
                                aria-selected={selectedMenuItemId === m.id}
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedMenuItemId(m.id);
                                    setItemSearch(m.name);
                                    setItemDropdownOpen(false);
                                  }}
                                  className={cn(
                                    "flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition-colors hover:bg-bg",
                                    selectedMenuItemId === m.id
                                      ? "bg-primary/10 font-semibold text-primary"
                                      : "text-ink",
                                  )}
                                >
                                  <span className="truncate">{m.name}</span>
                                  <span className="shrink-0 tabular-nums text-muted">
                                    {formatINR(m.price)}
                                  </span>
                                </button>
                              </li>
                            ))
                          )}
                        </ul>
                      ) : null}
                    </div>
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
                      disabled={isMutating || !selectedMenuItem}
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

            {activeOrder && !activeOrder.paid ? (
              <div className="space-y-3">
                {/* WhatsApp Number Input (+91 prefix) */}
                <div>
                  <label
                    htmlFor="bill-whatsapp-input"
                    className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-muted"
                  >
                    Customer WhatsApp
                  </label>
                  <div className="flex items-center overflow-hidden rounded-xl border border-border bg-bg focus-within:border-primary">
                    <span className="border-r border-border bg-card px-2.5 py-2 text-xs font-semibold text-muted">
                      +91
                    </span>
                    <input
                      id="bill-whatsapp-input"
                      type="tel"
                      inputMode="numeric"
                      maxLength={10}
                      value={whatsappDigits}
                      onChange={(e) => {
                        setWhatsappDigits(
                          e.target.value.replace(/\D/g, "").slice(0, 10),
                        );
                        if (paymentError) setPaymentError(null);
                      }}
                      placeholder="10-digit mobile number"
                      className="h-9 flex-1 bg-transparent px-3 text-xs text-ink placeholder:text-muted/65 focus:outline-none"
                    />
                  </div>
                </div>

                {/* Bill Delivery Options */}
                <div>
                  <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-muted">
                    Bill Delivery
                  </p>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setDeliveryMethod("whatsapp")}
                      className={cn(
                        "inline-flex items-center justify-center gap-1.5 rounded-lg border py-2 text-xs font-semibold transition-colors",
                        deliveryMethod === "whatsapp"
                          ? "border-primary bg-primary/12 text-primary"
                          : "border-border bg-bg text-muted hover:text-ink",
                      )}
                    >
                      <MessageCircle className="h-3.5 w-3.5" />
                      WhatsApp
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeliveryMethod("print")}
                      className={cn(
                        "inline-flex items-center justify-center gap-1.5 rounded-lg border py-2 text-xs font-semibold transition-colors",
                        deliveryMethod === "print"
                          ? "border-primary bg-primary/12 text-primary"
                          : "border-border bg-bg text-muted hover:text-ink",
                      )}
                    >
                      <Printer className="h-3.5 w-3.5" />
                      Print
                    </button>
                  </div>
                </div>

                {/* Payment Options */}
                <div>
                  <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-muted">
                    Payment Method
                  </p>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setPaymentMode("cash");
                        setPaymentError(null);
                      }}
                      className={cn(
                        "inline-flex items-center justify-center gap-1.5 rounded-lg border py-2 text-xs font-semibold transition-colors",
                        paymentMode === "cash"
                          ? "border-primary bg-primary/12 text-primary"
                          : "border-border bg-bg text-muted hover:text-ink",
                      )}
                    >
                      <Banknote className="h-3.5 w-3.5" />
                      Cash
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPaymentMode("online");
                        setPaymentError(null);
                      }}
                      className={cn(
                        "inline-flex items-center justify-center gap-1.5 rounded-lg border py-2 text-xs font-semibold transition-colors",
                        paymentMode === "online"
                          ? "border-primary bg-primary/12 text-primary"
                          : "border-border bg-bg text-muted hover:text-ink",
                      )}
                    >
                      <QrCode className="h-3.5 w-3.5" />
                      Online / UPI
                    </button>
                  </div>
                </div>

                {paymentMode === "cash" ? (
                  <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-border bg-bg px-3 py-2 text-xs text-ink">
                    <input
                      type="checkbox"
                      checked={cashConfirmed}
                      onChange={(e) => {
                        setCashConfirmed(e.target.checked);
                        if (paymentError) setPaymentError(null);
                      }}
                      className="h-3.5 w-3.5 accent-primary"
                    />
                    <span>I confirm cash of {formatINR(remainingAmount)} has been received</span>
                  </label>
                ) : null}

                {activePending ? (
                  <div className="space-y-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
                    <div className="flex items-center justify-between font-semibold text-amber-600 dark:text-amber-400">
                      <span className="inline-flex items-center gap-1.5">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Awaiting Verified Gateway Payment
                      </span>
                      <span className="tabular-nums">
                        {formatINR(activePending.amountPaise / 100)}
                      </span>
                    </div>
                    <p className="text-[11px] text-muted">
                      Bill {activePending.billId} · Payment{" "}
                      {activePending.paymentId}. Table stays occupied and will
                      release automatically once gateway confirmation arrives.
                    </p>
                    <div className="flex items-center gap-3 pt-1">
                      <div className="shrink-0 rounded-lg bg-white p-1.5 shadow-xs">
                        {renderQrGraphic(
                          activePending.upiUri || activePending.paymentUrl,
                          84,
                        )}
                      </div>
                      <div className="flex flex-1 flex-col gap-1.5">
                        <button
                          type="button"
                          onClick={() => window.print()}
                          className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-border bg-bg px-2.5 text-[11px] font-semibold text-ink hover:border-primary/50"
                        >
                          <Printer className="h-3 w-3" />
                          Print Bill &amp; QR
                        </button>
                        {whatsappDigits.length === 10 &&
                        activePending.paymentUrl ? (
                          <button
                            type="button"
                            onClick={() => {
                              const msg = encodeURIComponent(
                                `Mise Restaurant Bill (${title}): ${formatINR(activePending.amountPaise / 100)}. Pay securely here: ${activePending.paymentUrl}`,
                              );
                              window.open(
                                `https://wa.me/91${whatsappDigits}?text=${msg}`,
                                "_blank",
                                "noopener,noreferrer",
                              );
                            }}
                            className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-border bg-bg px-2.5 text-[11px] font-semibold text-ink hover:border-primary/50"
                          >
                            <MessageCircle className="h-3 w-3" />
                            Send via WhatsApp
                          </button>
                        ) : null}
                        {activePending.paymentUrl ? (
                          <a
                            href={activePending.paymentUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-primary/40 bg-primary/10 px-2.5 text-[11px] font-semibold text-primary hover:bg-primary/15"
                          >
                            <ExternalLink className="h-3 w-3" />
                            Open Payment Link
                          </a>
                        ) : null}
                        {onVerifyOnlinePayment ? (
                          <button
                            type="button"
                            disabled={isCheckingStatus || busy}
                            onClick={async () => {
                              setIsCheckingStatus(true);
                              setPaymentError(null);
                              try {
                                const res = await onVerifyOnlinePayment(
                                  activePending.billId,
                                  activePending.paymentId,
                                );
                                if (!res) {
                                  setPaymentNotice({
                                    kind: "error",
                                    message:
                                      "Unable to reach gateway to verify status. Try again.",
                                  });
                                } else if (res.paymentStatus === "pending") {
                                  setPaymentNotice({
                                    kind: "error",
                                    message:
                                      "Payment is still pending confirmation at the gateway.",
                                  });
                                } else if (
                                  res.paymentStatus === "failed" ||
                                  res.paymentStatus === "expired"
                                ) {
                                  setPendingOnline(null);
                                  setPaymentNotice({
                                    kind: "error",
                                    message:
                                      res.paymentStatus === "expired"
                                        ? "Payment link expired. Generate a new payment link or collect Cash."
                                        : "Online payment failed. Retry or collect Cash.",
                                  });
                                }
                              } finally {
                                setIsCheckingStatus(false);
                              }
                            }}
                            className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-border bg-bg px-2.5 text-[11px] font-semibold text-ink hover:border-primary/50 disabled:opacity-50"
                          >
                            <RefreshCw
                              className={cn(
                                "h-3 w-3",
                                isCheckingStatus && "animate-spin",
                              )}
                            />
                            Check Payment Status
                          </button>
                        ) : null}
                      </div>
                    </div>
                  </div>
                ) : null}

                {paymentNotice ? (
                  <div
                    role="status"
                    className={cn(
                      "flex items-start gap-2 rounded-lg border px-3 py-2 text-[11px] font-medium",
                      paymentNotice.kind === "success"
                        ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                        : "border-error/40 bg-error/10 text-error",
                    )}
                  >
                    {paymentNotice.kind === "success" ? (
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    )}
                    <span>{paymentNotice.message}</span>
                  </div>
                ) : null}

                <button
                  type="button"
                  disabled={
                    busy ||
                    remainingAmount <= 0 ||
                    (paymentMode === "cash" && !cashConfirmed) ||
                    (paymentMode === "online" && Boolean(activePending))
                  }
                  onClick={async () => {
                    if (!activeOrder || busy) return;
                    setPaymentError(null);
                    setPaymentNotice(null);

                    if (
                      deliveryMethod === "whatsapp" &&
                      whatsappDigits.length !== 10
                    ) {
                      setPaymentError(
                        "Enter a valid 10-digit WhatsApp number (+91).",
                      );
                      return;
                    }
                    const sig = `${activeOrder.id}:${paymentMode}:${remainingAmount}`;
                    const attempt = idempotencyAttemptRef.current;
                    const idempotencyKey =
                      attempt && attempt.signature === sig
                        ? attempt.key
                        : `idem_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
                    idempotencyAttemptRef.current = {
                      signature: sig,
                      key: idempotencyKey,
                    };

                    setIsSubmitting(true);
                    try {
                      if (paymentMode === "cash") {
                        const ok = await onSettleBill(
                          activeOrder.id,
                          "cash",
                          undefined,
                          idempotencyKey,
                        );
                        if (ok) {
                          setPaymentNotice({
                            kind: "success",
                            message: "Cash payment recorded and table released.",
                          });
                          if (deliveryMethod === "print") {
                            window.print();
                          } else if (
                            deliveryMethod === "whatsapp" &&
                            whatsappDigits.length === 10
                          ) {
                            const msg = encodeURIComponent(
                              `Thank you for dining at Mise! Your bill for ${title} (${formatINR(totals.finalTotal)}) has been paid via Cash.`,
                            );
                            window.open(
                              `https://wa.me/91${whatsappDigits}?text=${msg}`,
                              "_blank",
                              "noopener,noreferrer",
                            );
                          }
                          idempotencyAttemptRef.current = null;
                          setCashConfirmed(false);
                        }
                        return;
                      }

                      if (onInitiateOnlinePayment) {
                        const res = await onInitiateOnlinePayment({
                          orderId: activeOrder.id,
                          delivery: deliveryMethod,
                          whatsappNumber: whatsappDigits || undefined,
                          idempotencyKey,
                        });
                        if (res) {
                          setPendingOnline({
                            orderId: activeOrder.id,
                            ...res,
                          });
                          idempotencyAttemptRef.current = null;
                          if (deliveryMethod === "print") {
                            window.setTimeout(() => window.print(), 150);
                          } else if (
                            deliveryMethod === "whatsapp" &&
                            whatsappDigits.length === 10
                          ) {
                            const msg = encodeURIComponent(
                              `Mise Restaurant Bill (${title}): ${formatINR(res.amountPaise / 100)}. Pay securely here: ${res.paymentUrl}`,
                            );
                            window.open(
                              `https://wa.me/91${whatsappDigits}?text=${msg}`,
                              "_blank",
                              "noopener,noreferrer",
                            );
                          }
                        }
                      }
                    } finally {
                      setIsSubmitting(false);
                    }
                  }}
                  className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 text-xs font-semibold text-white shadow-sm hover:bg-primary-hover disabled:opacity-50"
                >
                  {busy ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4" />
                  )}
                  <span>
                    {busy
                      ? paymentMode === "cash"
                        ? "Recording Cash & Releasing Table..."
                        : "Creating Gateway Payment..."
                      : "Process Payment & Release Table"}
                  </span>
                </button>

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

    {/* Dedicated Printable Receipt Sheet */}
    <section
      id="printable-bill-sheet"
      aria-hidden="true"
      className="hidden print:block mx-auto max-w-md bg-white p-6 text-black"
    >
      <div className="border-b border-gray-300 pb-3 text-center">
        <h1 className="text-lg font-bold tracking-tight">Mise Restaurant</h1>
        <p className="text-xs text-gray-600">Official Tax Invoice &amp; Bill</p>
      </div>

      <div className="mt-3 space-y-1 border-b border-gray-300 pb-3 text-xs">
        <div className="flex justify-between">
          <span className="text-gray-600">Table / Group:</span>
          <span className="font-semibold">{title}</span>
        </div>
        {activeOrder ? (
          <div className="flex justify-between">
            <span className="text-gray-600">
              {sessionOrders.length > 1 ? "Orders:" : "Order:"}
            </span>
            <span className="font-semibold">
              {sessionOrders.map((o) => o.orderNumber).join(", ")}
            </span>
          </div>
        ) : null}
        {activePending || activeOrder?.billId ? (
          <div className="flex justify-between">
            <span className="text-gray-600">Bill ID:</span>
            <span className="font-mono text-[11px]">
              {activePending?.billId ?? activeOrder?.billId}
            </span>
          </div>
        ) : null}
        <div className="flex justify-between">
          <span className="text-gray-600">Date:</span>
          <span>{new Date().toLocaleString("en-IN")}</span>
        </div>
      </div>

      {combinedItems.length > 0 ? (
        <table className="mt-3 w-full border-collapse text-xs">
          <thead>
            <tr className="border-b border-gray-300 text-left text-[11px] text-gray-600">
              <th className="py-1.5">Item</th>
              <th className="py-1.5 text-right">Qty</th>
              <th className="py-1.5 text-right">Rate</th>
              <th className="py-1.5 text-right">Amt</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-200">
            {combinedItems.map((item) => (
              <tr key={`print-${item.name}-${item.price}`}>
                <td className="py-1.5 pr-2 font-medium">{item.name}</td>
                <td className="py-1.5 text-right tabular-nums">{item.qty}</td>
                <td className="py-1.5 text-right tabular-nums">
                  {formatINR(item.price)}
                </td>
                <td className="py-1.5 text-right font-semibold tabular-nums">
                  {formatINR(item.qty * item.price)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}

      <dl className="mt-3 space-y-1 border-t border-gray-300 pt-3 text-xs">
        <div className="flex justify-between">
          <dt className="text-gray-600">Subtotal</dt>
          <dd className="tabular-nums">{formatINR(totals.subtotal)}</dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-gray-600">
            Taxes ({(totals.taxRate * 100).toFixed(1)}%)
          </dt>
          <dd className="tabular-nums">{formatINR(totals.taxAmount)}</dd>
        </div>
        {totals.discountAmount > 0 ? (
          <div className="flex justify-between">
            <dt className="text-gray-600">Discount</dt>
            <dd className="tabular-nums">-{formatINR(totals.discountAmount)}</dd>
          </div>
        ) : null}
        <div className="flex justify-between border-t border-gray-300 pt-2 text-sm font-bold">
          <dt>Final Payable</dt>
          <dd className="tabular-nums">{formatINR(totals.finalTotal)}</dd>
        </div>
        {paidAmount > 0 ? (
          <div className="flex justify-between text-xs font-semibold">
            <dt>Balance Due</dt>
            <dd className="tabular-nums">{formatINR(remainingAmount)}</dd>
          </div>
        ) : null}
      </dl>

      {activePending ? (
        <div className="mt-4 flex flex-col items-center border-t border-dashed border-gray-400 pt-4 text-center">
          <p className="text-xs font-bold uppercase tracking-wider">
            Scan &amp; Pay via UPI
          </p>
          <p className="mt-0.5 text-[11px] text-gray-600">
            Exact Amount: {formatINR(activePending.amountPaise / 100)}
          </p>
          <div className="my-3 rounded border border-gray-200 bg-white p-2">
            {renderQrGraphic(
              activePending.upiUri || activePending.paymentUrl,
              148,
            )}
          </div>
          <p className="font-mono text-[10px] text-gray-600">
            Payment Ref: {activePending.paymentId}
          </p>
        </div>
      ) : (
        <div className="mt-4 border-t border-dashed border-gray-400 pt-3 text-center text-xs">
          <p className="font-semibold">
            {activeOrder?.paid
              ? "Payment Status: PAID (Cash)"
              : `Payment Method: ${paymentMode === "cash" ? "Cash" : "Online / UPI"}`}
          </p>
          <p className="mt-1 text-[11px] text-gray-600">
            Thank you for dining with us!
          </p>
        </div>
      )}
    </section>
  </>
  );
}
