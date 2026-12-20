"use client";

import {
  AlertCircle,
  BellRing,
  CheckCircle2,
  ChefHat,
  Clock,
  Loader2,
  Minus,
  Plus,
  RefreshCw,
  Search,
  ShoppingBag,
  Trash2,
  UtensilsCrossed,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
} from "firebase/firestore";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { BrandMark } from "@/components/auth/brand-mark";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { DishImage } from "@/components/ui/dish-image";
import { cn } from "@/lib/cn";
import { formatINR } from "@/lib/currency";
import { getFirebaseClientFirestore } from "@/lib/firebase/client";
import {
  logRealtimeDiag,
  signInCustomerClient,
  signOutFirebaseClient,
} from "@/lib/firebase/client-listeners";
import {
  clearScopedCart,
  loadScopedCart,
  saveScopedCart,
  type ScopedCartEntry,
} from "@/lib/customer/cart-storage";
import { EASE_OUT_EXPO } from "@/lib/motion";
import { miseToast } from "@/lib/ui/toast-store";

interface CustomerCategory {
  id: string;
  name: string;
  description?: string;
  sortOrder: number;
}

interface CustomerMenuItem {
  id: string;
  categoryId: string;
  name: string;
  description: string;
  pricePaise: number;
  imageUrl?: string;
  isAvailable: boolean;
}

interface CustomerOrderItem {
  id: string;
  name: string;
  qty: number;
  pricePaise: number;
  specialInstructions?: string;
}

interface CustomerOrder {
  id: string;
  orderNumber: string;
  status: "queued" | "preparing" | "ready" | "served";
  kitchenStatus: "queued" | "preparing" | "ready";
  createdAt: number;
  prepStartedAt?: number;
  readyAt?: number;
  specialInstructions?: string;
  items: CustomerOrderItem[];
}

interface CustomerNotification {
  id: string;
  type: "info" | "warning" | "urgent" | "success";
  title: string;
  message: string;
  createdAt: number;
}

interface CustomerSnapshot {
  cartScopeKey: string;
  restaurantName: string;
  operatingStatus: "open" | "busy";
  tableLabel: string;
  assistanceStatus: "none" | "requested" | "dispatched" | "resolved";
  categories: CustomerCategory[];
  items: CustomerMenuItem[];
  orders: CustomerOrder[];
  notifications: CustomerNotification[];
}

type CartEntry = ScopedCartEntry;

interface CallWaiterButtonProps {
  disabled: boolean;
  assistanceStatus: CustomerSnapshot["assistanceStatus"];
  onConfirm: () => Promise<void>;
}

function CallWaiterButton({
  disabled,
  assistanceStatus,
  onConfirm,
}: CallWaiterButtonProps) {
  const [submitting, setSubmitting] = useState(false);

  const isActive =
    assistanceStatus === "requested" || assistanceStatus === "dispatched";

  const handleClick = async () => {
    if (disabled || submitting || isActive) return;
    setSubmitting(true);
    try {
      await onConfirm();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <button
      type="button"
      disabled={disabled || submitting || isActive}
      title={isActive ? "Waiter already notified" : "Call a waiter"}
      aria-label={
        assistanceStatus === "dispatched"
          ? "Waiter on the way"
          : assistanceStatus === "requested"
            ? "Waiter called"
            : "Call a waiter"
      }
      onClick={() => void handleClick()}
      className={cn(
        "inline-flex h-9 select-none items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 text-xs font-semibold transition focus:outline-none focus:ring-2 focus:ring-amber-500/50 disabled:cursor-not-allowed disabled:opacity-65",
        isActive
          ? "border-amber-500/40 bg-amber-500/12 text-amber-500"
          : "border-border bg-card text-ink hover:border-primary/50",
      )}
    >
      <BellRing className="h-3.5 w-3.5 shrink-0" />
      <span>
        {assistanceStatus === "dispatched"
          ? "On the Way"
          : assistanceStatus === "requested"
            ? "Waiter Called"
            : submitting
              ? "Calling..."
              : "Call Waiter"}
      </span>
    </button>
  );
}

function getCustomerStatusStep(order: CustomerOrder): {
  step: 1 | 2 | 3 | 4;
  label: string;
  badgeClass: string;
} {
  if (order.status === "served") {
    return {
      step: 4,
      label: "Served",
      badgeClass: "border-emerald-500/35 bg-emerald-500/12 text-emerald-500",
    };
  }
  if (order.status === "ready" || order.kitchenStatus === "ready") {
    return {
      step: 3,
      label: "Ready",
      badgeClass: "border-emerald-500/35 bg-emerald-500/12 text-emerald-500",
    };
  }
  if (order.status === "preparing" || order.kitchenStatus === "preparing") {
    return {
      step: 2,
      label: "Preparing",
      badgeClass: "border-amber-500/35 bg-amber-500/12 text-amber-500",
    };
  }
  return {
    step: 1,
    label: "Order received",
    badgeClass: "border-primary/35 bg-primary/12 text-primary",
  };
}

export function CustomerMenuApp() {
  const [snapshot, setSnapshot] = useState<CustomerSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sessionEnded, setSessionEnded] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  const [activeTab, setActiveTab] = useState<"menu" | "orders">("menu");
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [orderInstructions, setOrderInstructions] = useState("");
  const [submittingOrder, setSubmittingOrder] = useState(false);
  const [orderError, setOrderError] = useState<string | null>(null);
  const [confirmationOrder, setConfirmationOrder] =
    useState<CustomerOrder | null>(null);
  const [requestingAssistance, setRequestingAssistance] = useState(false);

  const [cart, setCart] = useState<CartEntry[]>([]);

  const idempotencyAttemptRef = useRef<{
    signature: string;
    key: string;
  } | null>(null);
  const seenNotificationIdsRef = useRef<Set<string>>(new Set());

  const activeCartScopeKey = snapshot?.cartScopeKey;
  useEffect(() => {
    if (typeof window === "undefined" || !activeCartScopeKey || sessionEnded) {
      return;
    }
    try {
      saveScopedCart(window.localStorage, activeCartScopeKey, cart);
    } catch {
      // Ignore storage quota errors
    }
  }, [cart, activeCartScopeKey, sessionEnded]);

  // Initial load from Firestore-backed customer menu API
  useEffect(() => {
    let active = true;
    fetch("/api/customer/menu", { cache: "no-store" })
      .then(async (res) => {
        const body = (await res.json()) as CustomerSnapshot & {
          error?: string;
        };
        if (res.status === 401 || res.status === 403 || res.status === 409) {
          if (!active) return;
          setSessionEnded(true);
          setCart([]);
          idempotencyAttemptRef.current = null;
          if (typeof window !== "undefined") {
            try {
              clearScopedCart(window.localStorage);
            } catch {
              // Ignore storage errors
            }
          }
          setLoadError(body.error ?? "Your dining session has ended.");
          return;
        }
        if (!res.ok) {
          throw new Error(body.error ?? "Unable to load the menu.");
        }
        if (!active) return;
        for (const n of body.notifications ?? []) {
          seenNotificationIdsRef.current.add(n.id);
        }
        idempotencyAttemptRef.current = null;
        if (typeof window !== "undefined" && body.cartScopeKey) {
          try {
            setCart(loadScopedCart(window.localStorage, body.cartScopeKey));
          } catch {
            setCart([]);
          }
        } else {
          setCart([]);
        }
        setSnapshot(body);
        setSessionEnded(false);
        setLoadError(null);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setLoadError(
          err instanceof Error ? err.message : "Unable to load the menu.",
        );
      })
      .finally(() => {
        if (!active) return;
        setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [reloadKey]);

  // Scoped Firestore onSnapshot listeners for real-time order, notification, session & menu updates
  const hasSnapshot = snapshot !== null;
  useEffect(() => {
    if (sessionEnded || !hasSnapshot) return;
    let closed = false;
    const unsubs: Array<() => void> = [];

    const start = async () => {
      try {
        const scope = await signInCustomerClient();
        if (closed) return;

        const db = getFirebaseClientFirestore();
        const branchBase = [
          "restaurants",
          scope.restaurantId,
          "branches",
          scope.branchId,
        ] as const;

        const sessionRef = doc(db, ...branchBase, "tableSessions", scope.sessionId);
        let isInitialSession = true;
        logRealtimeDiag("customer", "subscribing", {
          restaurantId: scope.restaurantId,
          branchId: scope.branchId,
          sessionId: scope.sessionId,
        });
        unsubs.push(
          onSnapshot(
            sessionRef,
            (snap) => {
              if (closed) return;
              logRealtimeDiag(
                "customer",
                isInitialSession ? "initial:session" : "update:session",
                { exists: snap.exists() },
              );
              isInitialSession = false;
              const data = snap.data() as
                | {
                    status?: string;
                    assistanceStatus?: CustomerSnapshot["assistanceStatus"];
                  }
                | undefined;
              if (!snap.exists() || data?.status !== "active") {
                setSessionEnded(true);
                void signOutFirebaseClient();
                setCart([]);
                idempotencyAttemptRef.current = null;
                if (typeof window !== "undefined") {
                  try {
                    clearScopedCart(window.localStorage);
                  } catch {
                    // Ignore storage errors
                  }
                }
                return;
              }
              if (data.assistanceStatus) {
                setSnapshot((prev) =>
                  prev
                    ? { ...prev, assistanceStatus: data.assistanceStatus! }
                    : prev,
                );
              }
            },
            (err) => {
              logRealtimeDiag("customer", "error:session", {
                code: err.code,
                message: err.message,
              });
              console.error("[realtime:customer] session listener failed:", err.code, err.message);
              if (!closed && err.code === "permission-denied") {
                setSessionEnded(true);
              }
            },
          ),
        );

        const ordersQ = query(
          collection(db, ...branchBase, "orders"),
          where("sessionId", "==", scope.sessionId),
          orderBy("createdAt", "desc"),
          limit(50),
        );
        let isInitialOrders = true;
        unsubs.push(
          onSnapshot(
            ordersQ,
            (snap) => {
              if (closed) return;
              logRealtimeDiag(
                "customer",
                isInitialOrders ? "initial:orders" : "update:orders",
                { docs: snap.size, changes: snap.docChanges().length },
              );
              isInitialOrders = false;
              const orders = snap.docs.map((d) => {
                const o = d.data() as CustomerOrder & { kitchenStatus?: string };
                return {
                  id: d.id,
                  orderNumber: o.orderNumber,
                  status: o.status,
                  kitchenStatus: o.kitchenStatus ?? "queued",
                  createdAt: o.createdAt,
                  prepStartedAt: o.prepStartedAt,
                  readyAt: o.readyAt,
                  specialInstructions: o.specialInstructions,
                  items: o.items ?? [],
                } as CustomerOrder;
              });
              setSnapshot((prev) => (prev ? { ...prev, orders } : prev));
            },
            (err) => {
              logRealtimeDiag("customer", "error:orders", {
                code: err.code,
                message: err.message,
              });
              console.error("[realtime:customer] orders listener failed:", err.code, err.message);
            },
          ),
        );

        const notifsQ = query(
          collection(db, ...branchBase, "notifications"),
          where("sessionId", "==", scope.sessionId),
          orderBy("createdAt", "desc"),
          limit(25),
        );
        let isInitialNotifs = true;
        unsubs.push(
          onSnapshot(
            notifsQ,
            (snap) => {
              if (closed) return;
              logRealtimeDiag(
                "customer",
                isInitialNotifs ? "initial:notifications" : "update:notifications",
                { docs: snap.size },
              );
              isInitialNotifs = false;
              const notifications = snap.docs.map((d) => {
                const n = d.data() as CustomerNotification;
                return {
                  id: d.id,
                  type: n.type,
                  title: n.title,
                  message: n.message,
                  createdAt: n.createdAt,
                };
              });
              for (const n of notifications) {
                if (!seenNotificationIdsRef.current.has(n.id)) {
                  seenNotificationIdsRef.current.add(n.id);
                  if (n.title.toLowerCase().includes("ready")) {
                    miseToast.success(`${n.title} — ${n.message}`, {
                      dedupeKey: `ready:${n.id}`,
                    });
                  }
                }
              }
              setSnapshot((prev) => (prev ? { ...prev, notifications } : prev));
            },
            (err) => {
              logRealtimeDiag("customer", "error:notifications", {
                code: err.code,
                message: err.message,
              });
              console.error("[realtime:customer] notifications listener failed:", err.code, err.message);
            },
          ),
        );

        let isInitialMenu = true;
        const menuItemsQ = query(
          collection(db, ...branchBase, "menuItems"),
          where("isAvailable", "==", true),
        );
        unsubs.push(
          onSnapshot(
            menuItemsQ,
            (snap) => {
              if (closed) return;
              logRealtimeDiag(
                "customer",
                isInitialMenu ? "initial:menuItems" : "update:menuItems",
                { docs: snap.size, changes: snap.docChanges().length },
              );
              if (isInitialMenu) {
                isInitialMenu = false;
                return;
              }
              const items = snap.docs.map((d) => {
                const m = d.data() as CustomerSnapshot["items"][number];
                return {
                  id: d.id,
                  categoryId: m.categoryId,
                  name: m.name,
                  description: m.description,
                  pricePaise: m.pricePaise,
                  imageUrl: m.imageUrl,
                  isAvailable: m.isAvailable,
                };
              });
              setSnapshot((prev) => (prev ? { ...prev, items } : prev));
            },
            (err) => {
              logRealtimeDiag("customer", "error:menuItems", {
                code: err.code,
                message: err.message,
              });
              console.error("[realtime:customer] menuItems listener failed:", err.code, err.message);
            },
          ),
        );
      } catch (err) {
        logRealtimeDiag("customer", "auth-or-init-error", {
          message: err instanceof Error ? err.message : "unknown",
        });
        console.error("[realtime:customer] Failed to start listeners:", err);
      }
    };

    void start();

    return () => {
      closed = true;
      for (const unsub of unsubs) {
        unsub();
      }
    };
  }, [sessionEnded, hasSnapshot]);

  const filteredItems = useMemo(() => {
    if (!snapshot) return [];
    const q = search.trim().toLowerCase();
    return snapshot.items.filter((item) => {
      if (
        selectedCategoryId !== "all" &&
        item.categoryId !== selectedCategoryId
      ) {
        return false;
      }
      if (
        q &&
        !item.name.toLowerCase().includes(q) &&
        !item.description.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [snapshot, selectedCategoryId, search]);

  const cartMap = useMemo(
    () => new Map(cart.map((c) => [c.menuItemId, c.qty])),
    [cart],
  );

  const cartSummary = useMemo(() => {
    const count = cart.reduce((s, c) => s + c.qty, 0);
    const totalPaise = cart.reduce((s, c) => s + c.pricePaise * c.qty, 0);
    return { count, totalPaise };
  }, [cart]);

  const addToCart = (item: CustomerMenuItem) => {
    if (!item.isAvailable) return;
    setCart((prev) => {
      const existing = prev.find((c) => c.menuItemId === item.id);
      if (existing) {
        return prev.map((c) =>
          c.menuItemId === item.id
            ? {
                ...c,
                qty: Math.min(20, c.qty + 1),
                pricePaise: item.pricePaise,
              }
            : c,
        );
      }
      return [
        ...prev,
        {
          menuItemId: item.id,
          name: item.name,
          pricePaise: item.pricePaise,
          qty: 1,
        },
      ];
    });
  };

  const updateCartQty = (menuItemId: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((c) =>
          c.menuItemId === menuItemId ? { ...c, qty: c.qty + delta } : c,
        )
        .filter((c) => c.qty > 0),
    );
  };

  const handleSubmitOrder = async () => {
    if (submittingOrder || cart.length === 0 || sessionEnded) return;
    setSubmittingOrder(true);
    setOrderError(null);

    const payloadItems = cart.map((c) => ({
      menuItemId: c.menuItemId,
      qty: c.qty,
    }));
    const signature = JSON.stringify({
      items: payloadItems,
      orderInstructions: orderInstructions.trim(),
    });
    if (idempotencyAttemptRef.current?.signature !== signature) {
      idempotencyAttemptRef.current = {
        signature,
        key: `cust_${crypto.randomUUID().replace(/-/g, "").slice(0, 18)}`,
      };
    }

    try {
      const res = await fetch("/api/customer/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          idempotencyKey: idempotencyAttemptRef.current.key,
          items: payloadItems,
          ...(orderInstructions.trim()
            ? { orderInstructions: orderInstructions.trim() }
            : {}),
        }),
      });
      const body = (await res.json()) as {
        order?: CustomerOrder;
        error?: string;
      };
      if (res.status === 401 || res.status === 403) {
        setSessionEnded(true);
        setCart([]);
        idempotencyAttemptRef.current = null;
        if (typeof window !== "undefined") {
          try {
            clearScopedCart(window.localStorage);
          } catch {
            // Ignore storage errors
          }
        }
        setCartOpen(false);
        return;
      }
      if (!res.ok || !body.order) {
        setOrderError(body.error ?? "Unable to submit your order.");
        return;
      }

      idempotencyAttemptRef.current = null;
      setCart([]);
      setOrderInstructions("");
      setCartOpen(false);
      setConfirmationOrder(body.order);
      setActiveTab("orders");
      setSnapshot((prev) =>
        prev
          ? {
              ...prev,
              orders: [
                body.order!,
                ...prev.orders.filter((o) => o.id !== body.order!.id),
              ],
            }
          : prev,
      );
      miseToast.success(`Order ${body.order.orderNumber} sent to the kitchen!`);
    } catch {
      const msg = "Network error submitting your order. Please retry.";
      setOrderError(msg);
      miseToast.error(msg);
    } finally {
      setSubmittingOrder(false);
    }
  };

  const handleRequestAssistance = async () => {
    if (requestingAssistance || sessionEnded) return;
    setRequestingAssistance(true);
    try {
      const res = await fetch("/api/customer/waiter-request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
      const body = (await res.json()) as {
        assistanceStatus?: CustomerSnapshot["assistanceStatus"];
        error?: string;
      };
      if (res.status === 401) {
        setSessionEnded(true);
        setCart([]);
        return;
      }
      if (!res.ok) {
        miseToast.error(body.error ?? "Unable to request assistance.");
        return;
      }
      setSnapshot((prev) =>
        prev
          ? {
              ...prev,
              assistanceStatus: body.assistanceStatus ?? "requested",
            }
          : prev,
      );
      miseToast.success("Called a waiter — he will be there soon!");
    } catch {
      miseToast.error("Unable to reach server. Please try again.");
    } finally {
      setRequestingAssistance(false);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-dvh flex-col bg-bg text-ink">
        <div className="h-16 border-b border-border bg-section" />
        <div className="mx-auto w-full max-w-5xl space-y-4 p-4">
          <div className="h-11 animate-pulse rounded-xl bg-section" />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div
                key={i}
                className="h-44 animate-pulse rounded-2xl border border-border bg-section"
              />
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (sessionEnded) {
    return (
      <div className="flex min-h-dvh flex-col bg-bg text-ink">
        <header className="flex items-center justify-between border-b border-border bg-section px-4 py-3 sm:px-6">
          <BrandMark />
          <ThemeToggle iconOnly />
        </header>
        <main className="flex flex-1 items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-2xl border border-border bg-card p-6 text-center shadow-lg">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500/12 text-amber-500">
              <Clock className="h-6 w-6" />
            </div>
            <h1 className="mt-4 font-heading text-lg font-bold text-ink">
              Dining Session Ended
            </h1>
            <p className="mt-2 text-xs leading-relaxed text-muted">
              This table session has been closed or your QR session has expired.
              Please scan the table QR code again when a new session begins.
            </p>
          </div>
        </main>
      </div>
    );
  }

  if (loadError || !snapshot) {
    return (
      <div className="flex min-h-dvh flex-col bg-bg text-ink">
        <header className="flex items-center justify-between border-b border-border bg-section px-4 py-3 sm:px-6">
          <BrandMark />
          <ThemeToggle iconOnly />
        </header>
        <main className="flex flex-1 items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-2xl border border-border bg-card p-6 text-center shadow-lg">
            <AlertCircle className="mx-auto h-7 w-7 text-red-500" />
            <h1 className="mt-3 font-heading text-lg font-bold text-ink">
              Unable to Load Menu
            </h1>
            <p className="mt-1.5 text-xs text-muted">
              {loadError ?? "Please check your connection and try again."}
            </p>
            <button
              type="button"
              onClick={() => {
                setLoading(true);
                setLoadError(null);
                setReloadKey((k) => k + 1);
              }}
              className="mt-5 inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-xs font-semibold text-white"
            >
              <RefreshCw className="h-4 w-4" />
              Retry
            </button>
          </div>
        </main>
      </div>
    );
  }

  const activeOrderCount = snapshot.orders.filter(
    (o) => o.status !== "served",
  ).length;

  return (
    <div className="flex min-h-dvh flex-col bg-bg pb-24 text-ink">
      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-border bg-section/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex min-w-0 items-center">
            <BrandMark />
          </div>

          <div className="flex items-center gap-2">
            <CallWaiterButton
              disabled={
                requestingAssistance ||
                snapshot.assistanceStatus === "requested" ||
                snapshot.assistanceStatus === "dispatched"
              }
              assistanceStatus={snapshot.assistanceStatus}
              onConfirm={handleRequestAssistance}
            />
            <ThemeToggle iconOnly />
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="mx-auto flex max-w-5xl gap-2 px-4 pb-2.5">
          <button
            type="button"
            onClick={() => setActiveTab("menu")}
            className={cn(
              "inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl text-xs font-semibold transition sm:flex-none sm:px-5",
              activeTab === "menu"
                ? "bg-primary text-white"
                : "border border-border bg-card text-muted hover:text-ink",
            )}
          >
            <UtensilsCrossed className="h-3.5 w-3.5" />
            Menu
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("orders")}
            className={cn(
              "inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl text-xs font-semibold transition sm:flex-none sm:px-5",
              activeTab === "orders"
                ? "bg-primary text-white"
                : "border border-border bg-card text-muted hover:text-ink",
            )}
          >
            <ChefHat className="h-3.5 w-3.5" />
            My Orders
            {activeOrderCount > 0 ? (
              <span
                className={cn(
                  "rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums",
                  activeTab === "orders"
                    ? "bg-white/20 text-white"
                    : "bg-primary/15 text-primary",
                )}
              >
                {activeOrderCount}
              </span>
            ) : null}
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-5xl flex-1 space-y-4 p-4">
        {activeTab === "menu" ? (
          <>
            {/* Category Pills (Left) + Click-to-Expand Search Bar (Right) */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto pb-1">
                <button
                  type="button"
                  onClick={() => setSelectedCategoryId("all")}
                  className={cn(
                    "shrink-0 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition",
                    selectedCategoryId === "all"
                      ? "border-primary bg-primary/12 text-primary"
                      : "border-border bg-card text-muted hover:text-ink",
                  )}
                >
                  All
                </button>
                {snapshot.categories.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setSelectedCategoryId(cat.id)}
                    className={cn(
                      "shrink-0 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition",
                      selectedCategoryId === cat.id
                        ? "border-primary bg-primary/12 text-primary"
                        : "border-border bg-card text-muted hover:text-ink",
                    )}
                  >
                    {cat.name}
                  </button>
                ))}
              </div>

              <div className="flex shrink-0 items-center pb-1">
                {searchOpen || search.length > 0 ? (
                  <div className="relative flex h-9 w-44 items-center sm:w-64">
                    <Search className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-muted" />
                    <input
                      ref={searchInputRef}
                      type="text"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") {
                          setSearch("");
                          setSearchOpen(false);
                        }
                      }}
                      placeholder="Search dishes..."
                      aria-label="Search dishes"
                      className="h-9 w-full rounded-full border border-border bg-card pr-8 pl-8 text-xs text-ink placeholder:text-muted/60 focus:border-primary focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setSearch("");
                        setSearchOpen(false);
                      }}
                      aria-label="Close search"
                      className="absolute right-1.5 flex h-6 w-6 items-center justify-center rounded-full text-muted transition hover:bg-section hover:text-ink"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchOpen(true);
                      window.setTimeout(() => {
                        searchInputRef.current?.focus();
                      }, 0);
                    }}
                    aria-label="Search dishes"
                    aria-expanded={false}
                    title="Search dishes"
                    className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-border bg-card text-muted transition hover:border-primary/50 hover:text-ink"
                  >
                    <Search className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>

            {/* Menu Grid */}
            {filteredItems.length === 0 ? (
              <div className="rounded-2xl border border-border bg-card p-10 text-center">
                <UtensilsCrossed className="mx-auto h-7 w-7 text-muted" />
                <p className="mt-3 font-heading text-sm font-bold text-ink">
                  No dishes available
                </p>
                <p className="mt-1 text-xs text-muted">
                  Try clearing your search or selecting another category.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {filteredItems.map((item) => {
                  const qtyInCart = cartMap.get(item.id) ?? 0;
                  return (
                    <article
                      key={item.id}
                      className="flex flex-col self-start overflow-hidden rounded-2xl border border-border bg-card shadow-xs transition hover:border-primary/40"
                    >
                      <DishImage
                        src={item.imageUrl}
                        alt={item.name}
                        fit="contain"
                      />
                      <div className="flex items-start justify-between gap-3 p-3.5">
                        <div className="min-w-0 flex-1">
                          <h2 className="font-heading text-base font-bold leading-snug text-ink">
                            {item.name}
                          </h2>
                          {item.description ? (
                            <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted">
                              {item.description}
                            </p>
                          ) : null}
                        </div>

                        <div className="flex shrink-0 flex-col items-end gap-1.5">
                          <span className="font-heading text-sm font-bold tabular-nums text-primary">
                            {formatINR(item.pricePaise / 100)}
                          </span>
                          {qtyInCart > 0 ? (
                            <div className="inline-flex items-center gap-1 rounded-xl border border-primary/40 bg-primary/10 p-1">
                              <button
                                type="button"
                                onClick={() => updateCartQty(item.id, -1)}
                                aria-label={`Decrease ${item.name}`}
                                className="flex h-7 w-7 items-center justify-center rounded-lg bg-card text-ink hover:bg-section"
                              >
                                <Minus className="h-3.5 w-3.5" />
                              </button>
                              <span className="min-w-6 text-center text-xs font-bold tabular-nums text-primary">
                                {qtyInCart}
                              </span>
                              <button
                                type="button"
                                onClick={() => updateCartQty(item.id, 1)}
                                aria-label={`Increase ${item.name}`}
                                className="flex h-7 w-7 items-center justify-center rounded-lg bg-card text-ink hover:bg-section"
                              >
                                <Plus className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => addToCart(item)}
                              className="inline-flex h-8 items-center gap-1 rounded-xl bg-primary px-3 text-xs font-semibold text-white transition hover:bg-primary/90"
                            >
                              <Plus className="h-3.5 w-3.5" />
                              Add
                            </button>
                          )}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </>
        ) : (
          /* Live Order Tracking View */
          <div className="space-y-4">
            {confirmationOrder ? (
              <div className="rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-500" />
                    <div>
                      <p className="font-heading text-sm font-bold text-ink">
                        Order {confirmationOrder.orderNumber} Confirmed
                      </p>
                      <p className="mt-0.5 text-xs text-muted">
                        Sent to the kitchen for {snapshot.tableLabel}. Track
                        live updates below.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setConfirmationOrder(null)}
                    aria-label="Close confirmation"
                    className="text-muted hover:text-ink"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ) : null}

            {snapshot.orders.length === 0 ? (
              <div className="rounded-2xl border border-border bg-card p-10 text-center">
                <ChefHat className="mx-auto h-7 w-7 text-muted" />
                <p className="mt-3 font-heading text-sm font-bold text-ink">
                  No orders submitted yet
                </p>
                <p className="mt-1 text-xs text-muted">
                  Browse the menu and add dishes to place your first order.
                </p>
                <button
                  type="button"
                  onClick={() => setActiveTab("menu")}
                  className="mt-4 inline-flex h-10 items-center rounded-xl bg-primary px-4 text-xs font-semibold text-white"
                >
                  Browse Menu
                </button>
              </div>
            ) : (
              snapshot.orders.map((order) => {
                const statusInfo = getCustomerStatusStep(order);
                const orderTotalPaise = order.items.reduce(
                  (sum, it) => sum + it.pricePaise * it.qty,
                  0,
                );
                return (
                  <article
                    key={order.id}
                    className="rounded-2xl border border-border bg-card p-4 shadow-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-heading text-base font-bold text-ink">
                          Order {order.orderNumber}
                        </p>
                        <p className="text-[11px] text-muted">
                          Placed{" "}
                          {new Date(order.createdAt).toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </p>
                      </div>
                      <span
                        className={cn(
                          "rounded-full border px-3 py-1 text-xs font-semibold",
                          statusInfo.badgeClass,
                        )}
                      >
                        {statusInfo.label}
                      </span>
                    </div>

                    {/* 4-Step Progress Bar */}
                    <div className="mt-3 grid grid-cols-4 gap-1.5">
                      {["Order received", "Preparing", "Ready", "Served"].map(
                        (label, idx) => {
                          const active = statusInfo.step >= idx + 1;
                          return (
                            <div key={label} className="space-y-1">
                              <div
                                className={cn(
                                  "h-1.5 rounded-full transition-colors",
                                  active ? "bg-primary" : "bg-border",
                                )}
                              />
                              <p
                                className={cn(
                                  "text-[10px] font-medium",
                                  active ? "text-ink" : "text-muted",
                                )}
                              >
                                {label}
                              </p>
                            </div>
                          );
                        },
                      )}
                    </div>

                    <ul className="mt-3 space-y-1.5 border-t border-border pt-3 text-xs">
                      {order.items.map((it) => (
                        <li
                          key={it.id}
                          className="flex items-center justify-between"
                        >
                          <span className="text-ink">
                            {it.qty}× {it.name}
                          </span>
                          <span className="tabular-nums text-muted">
                            {formatINR((it.pricePaise * it.qty) / 100)}
                          </span>
                        </li>
                      ))}
                    </ul>

                    <div className="mt-2.5 flex items-center justify-between border-t border-border pt-2.5 text-xs font-bold">
                      <span className="text-muted">Items Subtotal</span>
                      <span className="tabular-nums text-primary">
                        {formatINR(orderTotalPaise / 100)}
                      </span>
                    </div>
                  </article>
                );
              })
            )}
          </div>
        )}
      </main>

      {/* Floating Cart Bar */}
      {cartSummary.count > 0 && activeTab === "menu" ? (
        <div className="fixed inset-x-0 bottom-4 z-40 mx-auto max-w-md px-4">
          <button
            type="button"
            onClick={() => {
              setOrderError(null);
              setCartOpen(true);
            }}
            className="flex h-14 w-full items-center justify-between rounded-2xl bg-primary px-5 text-white shadow-xl transition hover:bg-primary/95"
          >
            <div className="flex items-center gap-2.5">
              <ShoppingBag className="h-5 w-5" />
              <span className="text-xs font-bold">
                {cartSummary.count} {cartSummary.count === 1 ? "item" : "items"}
              </span>
            </div>
            <span className="font-heading text-sm font-bold tabular-nums">
              Review Order · {formatINR(cartSummary.totalPaise / 100)}
            </span>
          </button>
        </div>
      ) : null}

      {/* Cart Review Sheet */}
      <AnimatePresence>
        {cartOpen ? (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setCartOpen(false)}
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 sm:items-center sm:p-4"
          >
            <motion.div
              initial={{ y: 40, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 40, opacity: 0 }}
              transition={{ duration: 0.22, ease: EASE_OUT_EXPO }}
              onClick={(e) => e.stopPropagation()}
              className="flex max-h-[85dvh] w-full max-w-lg flex-col rounded-t-3xl border border-border bg-section shadow-2xl sm:rounded-3xl"
            >
              <div className="flex items-center justify-between border-b border-border px-5 py-4">
                <div>
                  <h2 className="font-heading text-lg font-bold text-ink">
                    Your Order
                  </h2>
                  <p className="text-xs text-muted">{snapshot.tableLabel}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setCartOpen(false)}
                  aria-label="Close cart"
                  className="rounded-lg border border-border bg-card p-1.5 text-muted hover:text-ink"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="flex-1 space-y-3 overflow-y-auto p-5">
                {orderError ? (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-xl border border-red-500/35 bg-red-500/12 px-3 py-2.5 text-xs text-red-500"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{orderError}</span>
                  </div>
                ) : null}

                {cart.map((entry) => (
                  <div
                    key={entry.menuItemId}
                    className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card p-3"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-ink">
                        {entry.name}
                      </p>
                      <p className="text-xs tabular-nums text-muted">
                        {formatINR(entry.pricePaise / 100)} each
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="inline-flex items-center gap-1 rounded-lg border border-border bg-bg p-0.5">
                        <button
                          type="button"
                          onClick={() => updateCartQty(entry.menuItemId, -1)}
                          aria-label={`Decrease ${entry.name}`}
                          className="flex h-7 w-7 items-center justify-center rounded-md text-ink hover:bg-section"
                        >
                          <Minus className="h-3 w-3" />
                        </button>
                        <span className="min-w-5 text-center text-xs font-bold tabular-nums">
                          {entry.qty}
                        </span>
                        <button
                          type="button"
                          onClick={() => updateCartQty(entry.menuItemId, 1)}
                          aria-label={`Increase ${entry.name}`}
                          className="flex h-7 w-7 items-center justify-center rounded-md text-ink hover:bg-section"
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          updateCartQty(entry.menuItemId, -entry.qty)
                        }
                        aria-label={`Remove ${entry.name}`}
                        className="rounded-lg p-1.5 text-muted hover:text-red-500"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ))}

                <div>
                  <label
                    htmlFor="customer-order-notes"
                    className="mb-1.5 block text-xs font-medium text-muted"
                  >
                    Kitchen Notes (optional)
                  </label>
                  <textarea
                    id="customer-order-notes"
                    rows={2}
                    maxLength={240}
                    value={orderInstructions}
                    onChange={(e) => setOrderInstructions(e.target.value)}
                    placeholder="Allergies, spice level, or preparation notes..."
                    className="w-full rounded-xl border border-border bg-card p-3 text-xs text-ink placeholder:text-muted/60 focus:border-primary focus:outline-none"
                  />
                </div>
              </div>

              <div className="space-y-3 border-t border-border bg-card p-5">
                <div className="flex items-center justify-between text-sm font-bold">
                  <span className="text-muted">Estimated Subtotal</span>
                  <span className="font-heading text-lg tabular-nums text-primary">
                    {formatINR(cartSummary.totalPaise / 100)}
                  </span>
                </div>
                <p className="text-[11px] text-muted">
                  Final pricing and taxes are confirmed by the restaurant.
                </p>
                <button
                  type="button"
                  disabled={submittingOrder || cart.length === 0}
                  onClick={() => void handleSubmitOrder()}
                  className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary text-sm font-semibold text-white shadow-sm transition hover:bg-primary/90 disabled:opacity-60"
                >
                  {submittingOrder ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Submitting Order...</span>
                    </>
                  ) : (
                    <span>Place Order</span>
                  )}
                </button>
              </div>
            </motion.div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
