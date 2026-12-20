"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { collection, limit, onSnapshot, orderBy, query } from "firebase/firestore";
import { AnimatePresence, motion } from "motion/react";
import {
  AlertCircle,
  Ban,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  CreditCard,
  Eye,
  Flame,
  Layers,
  Loader2,
  Receipt,
  RefreshCw,
  Search,
  Sparkles,
  User,
  Utensils,
  X,
} from "lucide-react";
import { useAdminContext } from "@/components/admin/admin-shell";
import { cn } from "@/lib/cn";
import { formatINR } from "@/lib/currency";
import { getFirebaseClientFirestore } from "@/lib/firebase/client";
import { signInStaffClient } from "@/lib/firebase/client-listeners";
import type {
  AdminOrderDetail,
  AdminOrderListItem,
  AdminOrderSummary,
} from "@/lib/firestore/repositories";
import { EASE_OUT_EXPO } from "@/lib/motion";

type OrderStatusFilter =
  | "all"
  | "queued"
  | "preparing"
  | "ready"
  | "served"
  | "cancelled";
type PaymentStatusFilter = "all" | "paid" | "unpaid" | "partially_paid";
type DatePreset = "all" | "today" | "7d" | "30d" | "custom";
type SortOption = "newest" | "oldest" | "amount_desc" | "amount_asc";

const ORDER_STATUS_BADGE: Record<
  AdminOrderListItem["status"],
  { label: string; className: string }
> = {
  queued: {
    label: "New",
    className:
      "border-sky-500/35 bg-sky-500/12 text-sky-600 dark:text-sky-400",
  },
  preparing: {
    label: "Preparing",
    className:
      "border-amber-500/35 bg-amber-500/12 text-amber-600 dark:text-amber-400",
  },
  ready: {
    label: "Ready",
    className:
      "border-violet-500/35 bg-violet-500/12 text-violet-600 dark:text-violet-400",
  },
  served: {
    label: "Completed",
    className:
      "border-emerald-500/35 bg-emerald-500/12 text-emerald-600 dark:text-emerald-400",
  },
  cancelled: {
    label: "Cancelled",
    className: "border-error/35 bg-error/10 text-error",
  },
};

const PAYMENT_STATUS_BADGE: Record<
  AdminOrderListItem["paymentStatus"],
  { label: string; className: string }
> = {
  paid: {
    label: "Paid",
    className:
      "border-emerald-500/35 bg-emerald-500/12 text-emerald-600 dark:text-emerald-400",
  },
  partially_paid: {
    label: "Partially Paid",
    className:
      "border-amber-500/35 bg-amber-500/12 text-amber-600 dark:text-amber-400",
  },
  unpaid: {
    label: "Unpaid",
    className: "border-border bg-bg text-muted",
  },
  refunded: {
    label: "Refunded",
    className:
      "border-purple-500/35 bg-purple-500/12 text-purple-600 dark:text-purple-400",
  },
};

function formatDateTime(ts: number): string {
  return new Date(ts).toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function summarizeItems(items: AdminOrderListItem["items"]): string {
  if (items.length === 0) return "No items";
  const head = items
    .slice(0, 2)
    .map((it) => `${it.qty}× ${it.name}`)
    .join(", ");
  return items.length > 2 ? `${head} +${items.length - 2} more` : head;
}

export function AdminOrdersView() {
  const { notify } = useAdminContext();

  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<OrderStatusFilter>("all");
  const [paymentFilter, setPaymentFilter] =
    useState<PaymentStatusFilter>("all");
  const [datePreset, setDatePreset] = useState<DatePreset>("all");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [sortBy, setSortBy] = useState<SortOption>("newest");
  const [page, setPage] = useState(1);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<AdminOrderSummary>({
    totalOrders: 0,
    newOrders: 0,
    preparingOrders: 0,
    readyOrders: 0,
    completedOrders: 0,
    cancelledOrders: 0,
  });
  const [orders, setOrders] = useState<AdminOrderListItem[]>([]);
  const [pagination, setPagination] = useState({
    page: 1,
    pageSize: 15,
    totalItems: 0,
    totalPages: 1,
  });

  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [orderDetail, setOrderDetail] = useState<AdminOrderDetail | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const buildQueryParams = useCallback(() => {
    const params = new URLSearchParams();
    params.set("page", String(page));
    params.set("pageSize", "15");
    params.set("status", statusFilter);
    params.set("paymentStatus", paymentFilter);
    params.set("sort", sortBy);
    if (debouncedSearch) params.set("search", debouncedSearch);

    const now = new Date();
    if (datePreset === "today") {
      const start = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate(),
      ).getTime();
      params.set("dateFrom", String(start));
    } else if (datePreset === "7d") {
      params.set("dateFrom", String(Date.now() - 7 * 86_400_000));
    } else if (datePreset === "30d") {
      params.set("dateFrom", String(Date.now() - 30 * 86_400_000));
    } else if (datePreset === "custom") {
      const fromMs = customFrom
        ? new Date(`${customFrom}T00:00:00`).getTime()
        : undefined;
      const toMs = customTo
        ? new Date(`${customTo}T23:59:59.999`).getTime()
        : undefined;
      if (fromMs && Number.isFinite(fromMs)) {
        params.set("dateFrom", String(fromMs));
      }
      if (toMs && Number.isFinite(toMs)) {
        params.set("dateTo", String(toMs));
      }
    }
    return params;
  }, [
    page,
    statusFilter,
    paymentFilter,
    sortBy,
    debouncedSearch,
    datePreset,
    customFrom,
    customTo,
  ]);

  const fetchOrders = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = buildQueryParams();
      const res = await fetch(`/api/admin/orders?${params.toString()}`, {
        cache: "no-store",
      });
      const body = (await res.json().catch(() => ({}))) as {
        summary?: AdminOrderSummary;
        items?: AdminOrderListItem[];
        pagination?: typeof pagination;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(body.error ?? "Failed to load orders.");
      }
      if (body.summary) setSummary(body.summary);
      setOrders(body.items ?? []);
      if (body.pagination) setPagination(body.pagination);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Unable to load orders.";
      setError(msg);
      notify("error", msg);
    } finally {
      setLoading(false);
    }
  }, [buildQueryParams, notify]);

  useEffect(() => {
    let active = true;
    const params = buildQueryParams();
    fetch(`/api/admin/orders?${params.toString()}`, { cache: "no-store" })
      .then(async (res) => {
        const body = (await res.json().catch(() => ({}))) as {
          summary?: AdminOrderSummary;
          items?: AdminOrderListItem[];
          pagination?: typeof pagination;
          error?: string;
        };
        if (!active) return;
        if (!res.ok) {
          throw new Error(body.error ?? "Failed to load orders.");
        }
        if (body.summary) setSummary(body.summary);
        setOrders(body.items ?? []);
        if (body.pagination) setPagination(body.pagination);
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        const msg =
          err instanceof Error ? err.message : "Unable to load orders.";
        setError(msg);
        notify("error", msg);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [buildQueryParams, notify]);

  const fetchOrdersRef = useRef(fetchOrders);
  useEffect(() => {
    fetchOrdersRef.current = fetchOrders;
  }, [fetchOrders]);

  // Scoped Firestore onSnapshot listener for live order updates
  useEffect(() => {
    let closed = false;
    let unsub: (() => void) | null = null;
    let debounceTimer: number | null = null;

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
          orderBy("createdAt", "desc"),
          limit(15),
        );
        let isInitial = true;
        unsub = onSnapshot(
          q,
          () => {
            if (closed) return;
            if (isInitial) {
              isInitial = false;
              return;
            }
            if (debounceTimer !== null) {
              window.clearTimeout(debounceTimer);
            }
            debounceTimer = window.setTimeout(() => {
              if (!closed) {
                void fetchOrdersRef.current();
              }
            }, 200);
          },
          (err) => {
            console.error("[realtime:admin-orders] Listener failed:", err.code, err.message);
          },
        );
      } catch (err) {
        console.error("[realtime:admin-orders] Failed to start listener:", err);
      }
    };

    void start();
    return () => {
      closed = true;
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      unsub?.();
    };
  }, []);

  const openOrderDetail = useCallback(
    async (orderId: string) => {
      setSelectedOrderId(orderId);
      setDetailLoading(true);
      setDetailError(null);
      setOrderDetail(null);
      try {
        const res = await fetch(
          `/api/admin/orders/${encodeURIComponent(orderId)}`,
          { cache: "no-store" },
        );
        const body = (await res.json().catch(() => ({}))) as AdminOrderDetail & {
          error?: string;
        };
        if (!res.ok) {
          throw new Error(body.error ?? "Failed to load order details.");
        }
        setOrderDetail(body);
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : "Unable to load order details.";
        setDetailError(msg);
        notify("error", msg);
      } finally {
        setDetailLoading(false);
      }
    },
    [notify],
  );

  const summaryCards = [
    {
      key: "all" as const,
      label: "Total Orders",
      value: summary.totalOrders,
      icon: Receipt,
      tone: "text-primary bg-primary/10",
    },
    {
      key: "queued" as const,
      label: "New Orders",
      value: summary.newOrders,
      icon: Sparkles,
      tone: "text-sky-600 dark:text-sky-400 bg-sky-500/10",
    },
    {
      key: "preparing" as const,
      label: "Preparing",
      value: summary.preparingOrders,
      icon: Flame,
      tone: "text-amber-600 dark:text-amber-400 bg-amber-500/10",
    },
    {
      key: "ready" as const,
      label: "Ready",
      value: summary.readyOrders,
      icon: Clock,
      tone: "text-violet-600 dark:text-violet-400 bg-violet-500/10",
    },
    {
      key: "served" as const,
      label: "Completed",
      value: summary.completedOrders,
      icon: CheckCircle2,
      tone: "text-emerald-600 dark:text-emerald-400 bg-emerald-500/10",
    },
    {
      key: "cancelled" as const,
      label: "Cancelled",
      value: summary.cancelledOrders,
      icon: Ban,
      tone: "text-error bg-error/10",
    },
  ];

  const startRow =
    pagination.totalItems === 0
      ? 0
      : (pagination.page - 1) * pagination.pageSize + 1;
  const endRow = Math.min(
    pagination.totalItems,
    pagination.page * pagination.pageSize,
  );

  return (
    <div className="space-y-6">
      {/* Overview Cards */}
      <section
        aria-label="Order summary"
        className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6"
      >
        {summaryCards.map((card) => {
          const Icon = card.icon;
          const active = statusFilter === card.key;
          return (
            <button
              key={card.key}
              type="button"
              onClick={() => {
                setStatusFilter(card.key);
                setPage(1);
              }}
              className={cn(
                "flex flex-col justify-between rounded-2xl border bg-card p-4 text-left transition-all",
                active
                  ? "border-primary ring-1 ring-primary/30"
                  : "border-border hover:border-border-strong",
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted">
                  {card.label}
                </span>
                <span
                  className={cn(
                    "inline-flex h-8 w-8 items-center justify-center rounded-xl",
                    card.tone,
                  )}
                >
                  <Icon className="h-4 w-4" />
                </span>
              </div>
              <p className="mt-3 font-heading text-2xl font-bold tabular-nums text-ink">
                {card.value}
              </p>
            </button>
          );
        })}
      </section>

      {/* Filters & Search Toolbar */}
      <section className="space-y-3 rounded-2xl border border-border bg-card p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted" />
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search by Order ID, table number, or customer..."
              aria-label="Search orders"
              className="h-10 w-full rounded-xl border border-border bg-bg pr-3 pl-9 text-xs text-ink placeholder:text-muted/70 focus:border-primary focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by order status"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as OrderStatusFilter);
                setPage(1);
              }}
              className="h-10 rounded-xl border border-border bg-bg px-3 text-xs font-medium text-ink focus:border-primary focus:outline-none"
            >
              <option value="all">All Order Statuses</option>
              <option value="queued">New</option>
              <option value="preparing">Preparing</option>
              <option value="ready">Ready</option>
              <option value="served">Completed</option>
              <option value="cancelled">Cancelled</option>
            </select>

            <select
              aria-label="Filter by payment status"
              value={paymentFilter}
              onChange={(e) => {
                setPaymentFilter(e.target.value as PaymentStatusFilter);
                setPage(1);
              }}
              className="h-10 rounded-xl border border-border bg-bg px-3 text-xs font-medium text-ink focus:border-primary focus:outline-none"
            >
              <option value="all">All Payments</option>
              <option value="paid">Paid</option>
              <option value="partially_paid">Partially Paid</option>
              <option value="unpaid">Unpaid</option>
            </select>

            <select
              aria-label="Filter by date"
              value={datePreset}
              onChange={(e) => {
                setDatePreset(e.target.value as DatePreset);
                setPage(1);
              }}
              className="h-10 rounded-xl border border-border bg-bg px-3 text-xs font-medium text-ink focus:border-primary focus:outline-none"
            >
              <option value="all">All Dates</option>
              <option value="today">Today</option>
              <option value="7d">Last 7 Days</option>
              <option value="30d">Last 30 Days</option>
              <option value="custom">Custom Range</option>
            </select>

            <select
              aria-label="Sort orders"
              value={sortBy}
              onChange={(e) => {
                setSortBy(e.target.value as SortOption);
                setPage(1);
              }}
              className="h-10 rounded-xl border border-border bg-bg px-3 text-xs font-medium text-ink focus:border-primary focus:outline-none"
            >
              <option value="newest">Newest First</option>
              <option value="oldest">Oldest First</option>
              <option value="amount_desc">Amount: High to Low</option>
              <option value="amount_asc">Amount: Low to High</option>
            </select>

            <button
              type="button"
              onClick={() => void fetchOrders()}
              disabled={loading}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-border bg-bg px-3 text-xs font-semibold text-ink hover:border-primary/60 disabled:opacity-50"
            >
              <RefreshCw
                className={cn("h-3.5 w-3.5", loading && "animate-spin")}
              />
              Refresh
            </button>
          </div>
        </div>

        {datePreset === "custom" ? (
          <div className="flex flex-wrap items-center gap-3 border-t border-border pt-3 text-xs">
            <label className="flex items-center gap-2 text-muted">
              <span>From</span>
              <input
                type="date"
                value={customFrom}
                onChange={(e) => {
                  setCustomFrom(e.target.value);
                  setPage(1);
                }}
                className="h-9 rounded-lg border border-border bg-bg px-2.5 text-xs text-ink focus:border-primary focus:outline-none"
              />
            </label>
            <label className="flex items-center gap-2 text-muted">
              <span>To</span>
              <input
                type="date"
                value={customTo}
                onChange={(e) => {
                  setCustomTo(e.target.value);
                  setPage(1);
                }}
                className="h-9 rounded-lg border border-border bg-bg px-2.5 text-xs text-ink focus:border-primary focus:outline-none"
              />
            </label>
          </div>
        ) : null}
      </section>

      {/* Orders Table */}
      <section className="overflow-hidden rounded-2xl border border-border bg-card">
        {error ? (
          <div className="flex flex-col items-center justify-center p-10 text-center">
            <AlertCircle className="h-7 w-7 text-error" />
            <p className="mt-2 text-sm font-semibold text-ink">{error}</p>
            <button
              type="button"
              onClick={() => void fetchOrders()}
              className="mt-3 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-white hover:bg-primary-hover"
            >
              Retry
            </button>
          </div>
        ) : loading && orders.length === 0 ? (
          <div className="flex items-center justify-center gap-2 p-12 text-xs text-muted">
            <Loader2 className="h-4 w-4 animate-spin text-primary" />
            <span>Loading orders...</span>
          </div>
        ) : orders.length === 0 ? (
          <div className="p-12 text-center">
            <Utensils className="mx-auto h-8 w-8 text-muted/60" />
            <p className="mt-3 font-heading text-base font-semibold text-ink">
              No matching orders
            </p>
            <p className="mt-1 text-xs text-muted">
              Try adjusting your search query, status, payment, or date filters.
            </p>
          </div>
        ) : (
          <>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-border bg-bg/70 text-[11px] font-semibold uppercase tracking-wider text-muted">
                    <th className="px-4 py-3">Order ID</th>
                    <th className="px-4 py-3">Table</th>
                    <th className="px-4 py-3">Customer</th>
                    <th className="px-4 py-3">Items</th>
                    <th className="px-4 py-3 text-right">Total</th>
                    <th className="px-4 py-3">Payment</th>
                    <th className="px-4 py-3">Order Status</th>
                    <th className="px-4 py-3">Date &amp; Time</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {orders.map((order) => {
                    const orderMeta = ORDER_STATUS_BADGE[order.status];
                    const payMeta = PAYMENT_STATUS_BADGE[order.paymentStatus];
                    return (
                      <tr
                        key={order.id}
                        className="transition-colors hover:bg-bg/45"
                      >
                        <td className="px-4 py-3">
                          <div className="font-semibold text-ink">
                            {order.orderNumber}
                          </div>
                          <div className="font-mono text-[10px] text-muted">
                            {order.id}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-medium text-ink">
                          {order.tableLabel}
                        </td>
                        <td className="px-4 py-3 text-muted">
                          {order.customerName || order.customerPhone ? (
                            <div>
                              {order.customerName ? (
                                <div className="font-medium text-ink">
                                  {order.customerName}
                                </div>
                              ) : null}
                              {order.customerPhone ? (
                                <div className="text-[11px] text-muted">
                                  {order.customerPhone}
                                </div>
                              ) : null}
                            </div>
                          ) : (
                            <span>Walk-in Guest</span>
                          )}
                        </td>
                        <td className="max-w-[240px] px-4 py-3">
                          <div className="truncate font-medium text-ink">
                            {summarizeItems(order.items)}
                          </div>
                          <div className="text-[11px] text-muted">
                            {order.itemCount}{" "}
                            {order.itemCount === 1 ? "item" : "items"}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right font-semibold tabular-nums text-ink">
                          {formatINR(order.totalAmountPaise / 100)}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={cn(
                              "inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-semibold",
                              payMeta.className,
                            )}
                          >
                            {payMeta.label}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={cn(
                              "inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-semibold",
                              orderMeta.className,
                            )}
                          >
                            {orderMeta.label}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-muted">
                          {formatDateTime(order.createdAt)}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => void openOrderDetail(order.id)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-bg px-2.5 py-1.5 text-[11px] font-semibold text-ink hover:border-primary/60 hover:text-primary"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            View Details
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Card List */}
            <div className="divide-y divide-border md:hidden">
              {orders.map((order) => {
                const orderMeta = ORDER_STATUS_BADGE[order.status];
                const payMeta = PAYMENT_STATUS_BADGE[order.paymentStatus];
                return (
                  <div key={order.id} className="space-y-2.5 p-4 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-semibold text-ink">
                          {order.orderNumber} · {order.tableLabel}
                        </p>
                        <p className="font-mono text-[10px] text-muted">
                          {order.id}
                        </p>
                      </div>
                      <p className="font-heading text-sm font-bold tabular-nums text-ink">
                        {formatINR(order.totalAmountPaise / 100)}
                      </p>
                    </div>
                    <p className="text-muted">{summarizeItems(order.items)}</p>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={cn(
                            "inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold",
                            payMeta.className,
                          )}
                        >
                          {payMeta.label}
                        </span>
                        <span
                          className={cn(
                            "inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold",
                            orderMeta.className,
                          )}
                        >
                          {orderMeta.label}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void openOrderDetail(order.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-border bg-bg px-2.5 py-1 text-[11px] font-semibold text-ink"
                      >
                        <Eye className="h-3 w-3" />
                        View Details
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Pagination */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-bg/40 px-4 py-3 text-xs">
              <p className="text-muted">
                Showing{" "}
                <span className="font-semibold text-ink">
                  {startRow}–{endRow}
                </span>{" "}
                of{" "}
                <span className="font-semibold text-ink">
                  {pagination.totalItems}
                </span>{" "}
                orders
              </p>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={pagination.page <= 1 || loading}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-card px-2.5 font-semibold text-ink hover:border-primary/50 disabled:opacity-45"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  Prev
                </button>
                <span className="px-2 font-medium tabular-nums text-muted">
                  Page {pagination.page} of {pagination.totalPages}
                </span>
                <button
                  type="button"
                  disabled={pagination.page >= pagination.totalPages || loading}
                  onClick={() =>
                    setPage((p) => Math.min(pagination.totalPages, p + 1))
                  }
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-card px-2.5 font-semibold text-ink hover:border-primary/50 disabled:opacity-45"
                >
                  Next
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </>
        )}
      </section>

      {/* Order Details Slide-Over Drawer */}
      <AnimatePresence>
        {selectedOrderId ? (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setSelectedOrderId(null)}
            className="fixed inset-0 z-50 flex justify-end bg-black/40"
          >
            <motion.aside
              aria-label="Order details"
              initial={{ x: "100%" }}
              animate={{ x: 0 }}
              exit={{ x: "100%" }}
              transition={{ duration: 0.24, ease: EASE_OUT_EXPO }}
              onClick={(e) => e.stopPropagation()}
              className="flex h-full w-full max-w-2xl flex-col border-l border-border bg-section shadow-2xl"
            >
              <div className="flex items-start justify-between border-b border-border bg-card px-5 py-4">
                <div>
                  <h2 className="font-heading text-lg font-bold text-ink">
                    {orderDetail
                      ? `Order ${orderDetail.order.orderNumber}`
                      : "Order Details"}
                  </h2>
                  <p className="mt-0.5 font-mono text-[11px] text-muted">
                    {selectedOrderId}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedOrderId(null)}
                  aria-label="Close order details"
                  className="rounded-lg border border-border bg-bg p-1.5 text-muted hover:text-ink"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="flex-1 space-y-5 overflow-y-auto p-5 text-xs">
                {detailLoading ? (
                  <div className="flex items-center justify-center gap-2 py-16 text-muted">
                    <Loader2 className="h-4 w-4 animate-spin text-primary" />
                    <span>Loading order details...</span>
                  </div>
                ) : detailError || !orderDetail ? (
                  <div className="rounded-xl border border-error/30 bg-error/10 p-4 text-center text-error">
                    {detailError ?? "Unable to load order details."}
                  </div>
                ) : (
                  <>
                    {/* Status & Header Meta */}
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4">
                      <div className="space-y-1">
                        <p className="text-[11px] text-muted">
                          Placed {formatDateTime(orderDetail.order.createdAt)}
                        </p>
                        <p className="font-semibold text-ink">
                          {orderDetail.order.tableLabel}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={cn(
                            "rounded-full border px-2.5 py-0.5 text-[11px] font-semibold",
                            ORDER_STATUS_BADGE[orderDetail.order.status]
                              .className,
                          )}
                        >
                          Order:{" "}
                          {ORDER_STATUS_BADGE[orderDetail.order.status].label}
                        </span>
                        <span
                          className={cn(
                            "rounded-full border px-2.5 py-0.5 text-[11px] font-semibold",
                            PAYMENT_STATUS_BADGE[
                              orderDetail.order.paymentStatus
                            ].className,
                          )}
                        >
                          Payment:{" "}
                          {
                            PAYMENT_STATUS_BADGE[
                              orderDetail.order.paymentStatus
                            ].label
                          }
                        </span>
                      </div>
                    </div>

                    {/* Order Timeline */}
                    <div className="rounded-xl border border-border bg-card p-4">
                      <h3 className="font-heading text-xs font-semibold uppercase tracking-wider text-muted">
                        Order Timeline
                      </h3>
                      <ol className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                        {orderDetail.timeline.map((step) => (
                          <li
                            key={step.key}
                            className={cn(
                              "rounded-lg border p-2.5",
                              step.completed
                                ? "border-primary/40 bg-primary/8"
                                : "border-border bg-bg opacity-65",
                            )}
                          >
                            <p className="font-semibold text-ink">
                              {step.label}
                            </p>
                            <p className="mt-1 text-[10px] text-muted">
                              {step.timestamp
                                ? formatDateTime(step.timestamp)
                                : "Pending"}
                            </p>
                          </li>
                        ))}
                      </ol>
                    </div>

                    {/* Ordered Items */}
                    <div className="overflow-hidden rounded-xl border border-border bg-card">
                      <div className="border-b border-border px-4 py-3">
                        <h3 className="font-heading text-xs font-semibold uppercase tracking-wider text-muted">
                          Ordered Items ({orderDetail.order.itemCount})
                        </h3>
                      </div>
                      <table className="w-full border-collapse text-left text-xs">
                        <thead>
                          <tr className="border-b border-border bg-bg/60 text-[11px] font-semibold text-muted">
                            <th className="px-4 py-2.5">Item</th>
                            <th className="px-3 py-2.5 text-right">Qty</th>
                            <th className="px-3 py-2.5 text-right">
                              Unit Price
                            </th>
                            <th className="px-4 py-2.5 text-right">Total</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border/70">
                          {orderDetail.order.items.map((it) => (
                            <tr key={it.id}>
                              <td className="px-4 py-2.5">
                                <p className="font-medium text-ink">
                                  {it.name}
                                </p>
                                {it.specialInstructions ? (
                                  <p className="text-[11px] text-muted">
                                    Note: {it.specialInstructions}
                                  </p>
                                ) : null}
                                {it.allergyWarning ? (
                                  <p className="text-[11px] font-medium text-error">
                                    Allergy: {it.allergyWarning}
                                  </p>
                                ) : null}
                              </td>
                              <td className="px-3 py-2.5 text-right tabular-nums text-muted">
                                {it.qty}
                              </td>
                              <td className="px-3 py-2.5 text-right tabular-nums text-muted">
                                {formatINR(it.pricePaise / 100)}
                              </td>
                              <td className="px-4 py-2.5 text-right font-semibold tabular-nums text-ink">
                                {formatINR((it.pricePaise * it.qty) / 100)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {/* Financials + Table/Session Info */}
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="rounded-xl border border-border bg-card p-4">
                        <h3 className="font-heading text-xs font-semibold uppercase tracking-wider text-muted">
                          Bill Breakdown
                        </h3>
                        <dl className="mt-3 space-y-1.5">
                          <div className="flex justify-between text-muted">
                            <dt>Subtotal</dt>
                            <dd className="tabular-nums text-ink">
                              {formatINR(
                                orderDetail.financials.subtotalPaise / 100,
                              )}
                            </dd>
                          </div>
                          <div className="flex justify-between text-muted">
                            <dt>
                              Taxes (
                              {(orderDetail.financials.taxBps / 100).toFixed(1)}
                              %)
                            </dt>
                            <dd className="tabular-nums text-ink">
                              {formatINR(orderDetail.financials.taxPaise / 100)}
                            </dd>
                          </div>
                          <div className="flex justify-between text-muted">
                            <dt>Discounts</dt>
                            <dd className="tabular-nums text-emerald-500">
                              -
                              {formatINR(
                                orderDetail.financials.discountPaise / 100,
                              )}
                            </dd>
                          </div>
                          <div className="flex justify-between border-t border-border pt-2 font-bold text-ink">
                            <dt>Final Payable</dt>
                            <dd className="tabular-nums text-primary">
                              {formatINR(
                                orderDetail.financials.finalPayablePaise / 100,
                              )}
                            </dd>
                          </div>
                          <div className="flex justify-between text-muted">
                            <dt>Paid Amount</dt>
                            <dd className="tabular-nums text-emerald-500">
                              {formatINR(
                                orderDetail.financials.paidAmountPaise / 100,
                              )}
                            </dd>
                          </div>
                          <div className="flex justify-between font-semibold text-ink">
                            <dt>Outstanding</dt>
                            <dd className="tabular-nums">
                              {formatINR(
                                orderDetail.financials.outstandingPaise / 100,
                              )}
                            </dd>
                          </div>
                        </dl>
                      </div>

                      <div className="space-y-3 rounded-xl border border-border bg-card p-4">
                        <div>
                          <h3 className="flex items-center gap-1.5 font-heading text-xs font-semibold uppercase tracking-wider text-muted">
                            <Layers className="h-3.5 w-3.5" />
                            Table &amp; Session
                          </h3>
                          {orderDetail.session ? (
                            <dl className="mt-2.5 space-y-1">
                              <div className="flex justify-between">
                                <dt className="text-muted">Session ID</dt>
                                <dd className="font-mono text-[11px] text-ink">
                                  {orderDetail.session.id}
                                </dd>
                              </div>
                              <div className="flex justify-between">
                                <dt className="text-muted">Session Status</dt>
                                <dd className="font-semibold capitalize text-ink">
                                  {orderDetail.session.status}
                                </dd>
                              </div>
                              <div className="flex justify-between">
                                <dt className="text-muted">Tables</dt>
                                <dd className="font-medium text-ink">
                                  {orderDetail.session.combinedGroupLabel ??
                                    (orderDetail.session.tableNumbers.join(
                                      ", ",
                                    ) ||
                                      orderDetail.order.tableLabel)}
                                </dd>
                              </div>
                              <div className="flex justify-between">
                                <dt className="text-muted">Opened</dt>
                                <dd className="text-ink">
                                  {formatDateTime(orderDetail.session.openedAt)}
                                </dd>
                              </div>
                              {orderDetail.session.closedAt ? (
                                <div className="flex justify-between">
                                  <dt className="text-muted">Closed</dt>
                                  <dd className="text-ink">
                                    {formatDateTime(
                                      orderDetail.session.closedAt,
                                    )}
                                  </dd>
                                </div>
                              ) : null}
                            </dl>
                          ) : (
                            <p className="mt-2 text-muted">
                              No session record found.
                            </p>
                          )}
                        </div>

                        <div className="border-t border-border pt-3">
                          <h4 className="flex items-center gap-1.5 font-heading text-xs font-semibold uppercase tracking-wider text-muted">
                            <User className="h-3.5 w-3.5" />
                            Customer
                          </h4>
                          <p className="mt-1.5 text-ink">
                            {orderDetail.order.customerName ||
                            orderDetail.order.customerPhone
                              ? `${orderDetail.order.customerName ?? "Guest"} ${orderDetail.order.customerPhone ? `(${orderDetail.order.customerPhone})` : ""}`
                              : "Walk-in / Table QR Guest"}
                          </p>
                        </div>
                      </div>
                    </div>

                    {/* Payment Records */}
                    <div className="rounded-xl border border-border bg-card p-4">
                      <h3 className="flex items-center gap-1.5 font-heading text-xs font-semibold uppercase tracking-wider text-muted">
                        <CreditCard className="h-3.5 w-3.5" />
                        Payment Records
                      </h3>
                      {orderDetail.payments.length === 0 ? (
                        <p className="mt-2 text-muted">
                          No payment transactions recorded yet.
                        </p>
                      ) : (
                        <div className="mt-3 space-y-2">
                          {orderDetail.payments.map((p) => (
                            <div
                              key={p.id}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-bg p-3"
                            >
                              <div>
                                <p className="font-semibold uppercase text-ink">
                                  {p.method} · {p.status}
                                </p>
                                <p className="font-mono text-[10px] text-muted">
                                  Payment: {p.id}
                                  {p.providerReference
                                    ? ` · Ref: ${p.providerReference}`
                                    : ""}
                                </p>
                                <p className="text-[10px] text-muted">
                                  Staff: {p.processedByStaffId} ·{" "}
                                  {formatDateTime(p.createdAt)}
                                </p>
                              </div>
                              <p className="font-heading text-sm font-bold tabular-nums text-ink">
                                {formatINR(p.amountPaise / 100)}
                              </p>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Related Bills & Session Orders */}
                    {orderDetail.relatedBills.length > 0 ||
                    orderDetail.sessionOrders.length > 1 ? (
                      <div className="grid gap-4 sm:grid-cols-2">
                        {orderDetail.relatedBills.length > 0 ? (
                          <div className="rounded-xl border border-border bg-card p-4">
                            <h3 className="font-heading text-xs font-semibold uppercase tracking-wider text-muted">
                              Related Bills
                            </h3>
                            <div className="mt-2.5 space-y-2">
                              {orderDetail.relatedBills.map((b) => (
                                <div
                                  key={b.id}
                                  className="flex items-center justify-between rounded-lg border border-border bg-bg px-3 py-2"
                                >
                                  <div>
                                    <p className="font-mono text-[11px] font-semibold text-ink">
                                      {b.id}
                                    </p>
                                    <p className="text-[10px] capitalize text-muted">
                                      {b.status.replace("_", " ")}
                                    </p>
                                  </div>
                                  <p className="font-semibold tabular-nums text-ink">
                                    {formatINR(b.finalPayablePaise / 100)}
                                  </p>
                                </div>
                              ))}
                            </div>
                          </div>
                        ) : null}

                        {orderDetail.sessionOrders.length > 1 ? (
                          <div className="rounded-xl border border-border bg-card p-4">
                            <h3 className="font-heading text-xs font-semibold uppercase tracking-wider text-muted">
                              Other Session Orders
                            </h3>
                            <div className="mt-2.5 space-y-2">
                              {orderDetail.sessionOrders
                                .filter((so) => so.id !== orderDetail.order.id)
                                .map((so) => (
                                  <button
                                    key={so.id}
                                    type="button"
                                    onClick={() => void openOrderDetail(so.id)}
                                    className="flex w-full items-center justify-between rounded-lg border border-border bg-bg px-3 py-2 text-left hover:border-primary/50"
                                  >
                                    <div>
                                      <p className="font-semibold text-ink">
                                        {so.orderNumber}
                                      </p>
                                      <p className="text-[10px] text-muted">
                                        {ORDER_STATUS_BADGE[so.status].label}
                                      </p>
                                    </div>
                                    <p className="font-semibold tabular-nums text-ink">
                                      {formatINR(so.totalAmountPaise / 100)}
                                    </p>
                                  </button>
                                ))}
                            </div>
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </>
                )}
              </div>
            </motion.aside>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
