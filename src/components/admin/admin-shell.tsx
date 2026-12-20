"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import {
  AlertCircle,
  ClipboardList,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  ShieldAlert,
  Table2,
  Users,
  UtensilsCrossed,
  X,
} from "lucide-react";
import { BrandMark } from "@/components/auth/brand-mark";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { signOutFirebaseClient } from "@/lib/firebase/client-listeners";
import type { AdminOverviewStats } from "@/lib/firestore/repositories";
import { EASE_OUT_EXPO, SPRING_SNAPPY } from "@/lib/motion";
import type {
  CombinedTableGroup,
  Floor,
  MenuCategory,
  MenuItem,
  PublicStaffMember,
  ReceptionOrder,
  RestaurantTable,
} from "@/lib/reception/types";
import { cn } from "@/lib/cn";
import { miseToast } from "@/lib/ui/toast-store";

export interface AdminOverviewPayload {
  overview: AdminOverviewStats;
  floors: Floor[];
  tables: RestaurantTable[];
  combinedGroups: CombinedTableGroup[];
  orders: ReceptionOrder[];
  menuCategories: MenuCategory[];
  menuItems: MenuItem[];
  staffMembers: PublicStaffMember[];
  updatedAt: number;
}

interface AdminContextValue {
  user: PublicStaffMember;
  data: AdminOverviewPayload;
  refresh: () => Promise<void>;
  notify: (tone: "success" | "error", text: string) => void;
}

const AdminContext = createContext<AdminContextValue | null>(null);

export function useAdminContext(): AdminContextValue {
  const ctx = useContext(AdminContext);
  if (!ctx) {
    throw new Error("useAdminContext must be used inside AdminShell");
  }
  return ctx;
}

const NAV_ITEMS = [
  {
    href: "/admin",
    label: "Overview",
    icon: LayoutDashboard,
    exact: true,
  },
  {
    href: "/admin/tables",
    label: "Table Management",
    icon: Table2,
    exact: false,
  },
  {
    href: "/admin/orders",
    label: "Order Management",
    icon: ClipboardList,
    exact: false,
  },
  {
    href: "/admin/menu",
    label: "Menu Management",
    icon: UtensilsCrossed,
    exact: false,
  },
  {
    href: "/admin/staff",
    label: "Staff Management",
    icon: Users,
    exact: false,
  },
] as const;

interface AdminShellProps {
  title: string;
  breadcrumb: string;
  children: ReactNode;
}

export function AdminShell({ title, breadcrumb, children }: AdminShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [authLoading, setAuthLoading] = useState(true);
  const [user, setUser] = useState<PublicStaffMember | null>(null);
  const [data, setData] = useState<AdminOverviewPayload | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [mobileOpen, setMobileOpen] = useState(false);

  // Sign-in form state
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [signingIn, setSigningIn] = useState(false);
  const [signInError, setSignInError] = useState<string | null>(null);

  const notify = useCallback((tone: "success" | "error", text: string) => {
    if (tone === "success") {
      miseToast.success(text);
    } else {
      miseToast.error(text);
    }
  }, []);

  const fetchOverview = useCallback(async () => {
    const res = await fetch("/api/admin/overview", { cache: "no-store" });
    if (res.status === 401) {
      setUser(null);
      setData(null);
      return;
    }
    if (res.status === 403) {
      setData(null);
      setLoadError("Admin privileges are required to access this workspace.");
      return;
    }
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      setLoadError(body.error ?? "Unable to load Admin workspace data.");
      return;
    }
    const payload = (await res.json()) as AdminOverviewPayload;
    setData(payload);
    setLoadError(null);
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/api/auth/session", { cache: "no-store" })
      .then(async (sessionRes) => {
        const sessionData = (await sessionRes.json()) as {
          authenticated: boolean;
          user: PublicStaffMember | null;
        };
        if (!active) return;
        if (!sessionData.authenticated || !sessionData.user) {
          setUser(null);
          setData(null);
          setAuthLoading(false);
          return;
        }
        setUser(sessionData.user);
        if (sessionData.user.role === "admin") {
          await fetchOverview();
        }
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(
          err instanceof Error ? err.message : "Failed to verify session.",
        );
      })
      .finally(() => {
        if (active) setAuthLoading(false);
      });

    return () => {
      active = false;
    };
  }, [fetchOverview]);

  const handleSignIn = async (e: FormEvent) => {
    e.preventDefault();
    setSignInError(null);
    setSigningIn(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const body = (await res.json()) as {
        error?: string;
        user?: PublicStaffMember;
      };
      if (!res.ok || !body.user) {
        setSignInError(body.error ?? "Invalid credentials.");
        return;
      }
      setUser(body.user);
      setPassword("");
      if (body.user.role === "admin") {
        await fetchOverview();
      }
    } catch {
      setSignInError("Unable to reach authentication server.");
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    await signOutFirebaseClient();
    setUser(null);
    setData(null);
    setLoadError(null);
    setMobileOpen(false);
    router.push("/");
  };

  const contextValue = useMemo<AdminContextValue | null>(() => {
    if (!user || !data) return null;
    return {
      user,
      data,
      refresh: fetchOverview,
      notify,
    };
  }, [user, data, fetchOverview, notify]);

  if (authLoading) {
    return (
      <div className="min-h-screen bg-bg text-ink">
        <div className="flex h-16 items-center justify-between border-b border-border bg-section px-6">
          <BrandMark />
          <ThemeToggle />
        </div>
        <div className="mx-auto max-w-5xl space-y-6 p-6">
          <div className="h-8 w-56 animate-pulse rounded-lg bg-card" />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
            {Array.from({ length: 5 }).map((_, i) => (
              <div
                key={i}
                className="h-28 animate-pulse rounded-2xl border border-border bg-card"
              />
            ))}
          </div>
          <div className="h-72 animate-pulse rounded-2xl border border-border bg-card" />
        </div>
      </div>
    );
  }

  // Unauthenticated gate
  if (!user) {
    return (
      <div className="relative flex min-h-screen flex-col bg-bg text-ink">
        <header className="flex h-16 items-center justify-between border-b border-border bg-section/95 px-6 backdrop-blur-md">
          <BrandMark />
          <ThemeToggle />
        </header>
        <main className="flex flex-1 items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, ease: EASE_OUT_EXPO }}
            className="w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-xl sm:p-8"
          >
            <div className="mb-6 flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/12 text-primary">
                <Lock className="h-5 w-5" />
              </div>
              <div>
                <h1 className="font-heading text-xl font-bold text-ink">
                  Admin Sign In
                </h1>
                <p className="text-xs text-muted">
                  Authorized restaurant administrators only
                </p>
              </div>
            </div>

            {signInError ? (
              <div
                role="alert"
                className="mb-4 flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs font-medium text-red-500"
              >
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{signInError}</span>
              </div>
            ) : null}

            <form onSubmit={handleSignIn} className="space-y-4">
              <div>
                <label
                  htmlFor="admin-email"
                  className="mb-1.5 block text-xs font-medium text-muted"
                >
                  Admin Email
                </label>
                <input
                  id="admin-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="admin@restro.com"
                  className="h-11 w-full rounded-xl border border-border bg-bg px-3.5 text-sm text-ink placeholder:text-muted/60 focus:border-primary focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="admin-password"
                  className="mb-1.5 block text-xs font-medium text-muted"
                >
                  Password
                </label>
                <input
                  id="admin-password"
                  type="password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  className="h-11 w-full rounded-xl border border-border bg-bg px-3.5 text-sm text-ink placeholder:text-muted/60 focus:border-primary focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={signingIn}
                className="flex h-11 w-full items-center justify-center rounded-xl bg-primary px-4 text-sm font-semibold text-white shadow-sm transition hover:bg-primary/90 disabled:opacity-60"
              >
                {signingIn ? "Verifying..." : "Sign In to Admin"}
              </button>
            </form>
          </motion.div>
        </main>
      </div>
    );
  }

  // Non-admin role blocked
  if (user.role !== "admin") {
    const roleHref =
      user.role === "kitchen"
        ? "/kitchen"
        : user.role === "reception"
          ? "/reception"
          : "/";
    return (
      <div className="flex min-h-screen flex-col bg-bg text-ink">
        <header className="flex h-16 items-center justify-between border-b border-border bg-section px-6">
          <BrandMark />
          <ThemeToggle />
        </header>
        <main className="flex flex-1 items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-7 text-center shadow-xl">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-red-500/12 text-red-500">
              <ShieldAlert className="h-6 w-6" />
            </div>
            <h1 className="font-heading text-xl font-bold text-ink">
              Access Restricted
            </h1>
            <p className="mt-2 text-sm text-muted">
              Signed in as{" "}
              <span className="font-semibold text-ink">{user.name}</span> (
              <span className="uppercase">{user.role}</span>). Only Admin
              accounts can access the Mise Admin Dashboard.
            </p>
            <div className="mt-6 flex flex-col gap-2.5 sm:flex-row sm:justify-center">
              <Link
                href={roleHref}
                className="inline-flex h-10 items-center justify-center rounded-xl border border-border bg-section px-4 text-xs font-semibold text-ink transition hover:border-primary/50"
              >
                Go to {user.role} workspace
              </Link>
              <button
                type="button"
                onClick={handleSignOut}
                className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-primary px-4 text-xs font-semibold text-white transition hover:bg-primary/90"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign Out
              </button>
            </div>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-bg text-ink">
      {/* Desktop Fixed Sidebar */}
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r border-border bg-section lg:flex">
        <div className="flex h-16 items-center border-b border-border px-4">
          <Link href="/admin" className="flex items-center gap-2">
            <BrandMark />
            <span className="rounded-md bg-primary/12 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide uppercase text-primary">
              Admin
            </span>
          </Link>
        </div>

        <nav className="flex-1 space-y-1.5 p-3" aria-label="Admin Navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = item.exact
              ? pathname === item.href
              : pathname.startsWith(item.href);

            return (
              <Link
                key={item.href}
                href={item.href}
                aria-label={item.label}
                className={cn(
                  "group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors",
                  active
                    ? "text-white"
                    : "text-muted hover:bg-card hover:text-ink",
                )}
              >
                {active ? (
                  <motion.span
                    layoutId="admin-sidebar-active"
                    transition={SPRING_SNAPPY}
                    className="absolute inset-0 rounded-xl bg-primary shadow-sm"
                  />
                ) : null}
                <Icon className="relative z-10 h-4.5 w-4.5 shrink-0" />
                <span className="relative z-10 truncate">{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-border p-3">
          <button
            type="button"
            onClick={handleSignOut}
            className="flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 text-xs font-semibold text-muted transition hover:border-red-500/40 hover:text-red-500"
          >
            <LogOut className="h-4 w-4" />
            <span>Logout</span>
          </button>
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      <AnimatePresence>
        {mobileOpen ? (
          <div className="fixed inset-0 z-50 lg:hidden">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setMobileOpen(false)}
              className="fixed inset-0 bg-black/50 backdrop-blur-xs"
            />
            <motion.aside
              initial={{ x: "-100%" }}
              animate={{ x: 0 }}
              exit={{ x: "-100%" }}
              transition={{ duration: 0.25, ease: EASE_OUT_EXPO }}
              className="fixed inset-y-0 left-0 flex w-72 flex-col border-r border-border bg-section shadow-2xl"
            >
              <div className="flex h-16 items-center justify-between border-b border-border px-4">
                <div className="flex items-center gap-2">
                  <BrandMark />
                  <span className="rounded-md bg-primary/12 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-primary">
                    Admin
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setMobileOpen(false)}
                  aria-label="Close navigation menu"
                  className="flex h-9 w-9 items-center justify-center rounded-xl border border-border bg-card text-muted hover:text-ink"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <nav className="flex-1 space-y-1.5 p-3">
                {NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const active = item.exact
                    ? pathname === item.href
                    : pathname.startsWith(item.href);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={() => setMobileOpen(false)}
                      className={cn(
                        "flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors",
                        active
                          ? "bg-primary text-white shadow-sm"
                          : "text-muted hover:bg-card hover:text-ink",
                      )}
                    >
                      <Icon className="h-4.5 w-4.5 shrink-0" />
                      <span>{item.label}</span>
                    </Link>
                  );
                })}
              </nav>
              <div className="border-t border-border p-3">
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 text-xs font-semibold text-muted transition hover:border-red-500/40 hover:text-red-500"
                >
                  <LogOut className="h-4 w-4" />
                  <span>Logout</span>
                </button>
              </div>
            </motion.aside>
          </div>
        ) : null}
      </AnimatePresence>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b border-border bg-section/95 px-4 backdrop-blur-md sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen((prev) => !prev)}
              aria-label={
                mobileOpen ? "Close navigation menu" : "Open navigation menu"
              }
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border bg-card text-ink lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="min-w-0">
              <p className="truncate text-[11px] font-medium tracking-wide text-muted">
                {breadcrumb}
              </p>
              <h1 className="truncate font-heading text-base font-bold text-ink sm:text-lg">
                {title}
              </h1>
            </div>
          </div>

          <div className="flex items-center">
            <ThemeToggle />
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6">
          {loadError ? (
            <div className="mx-auto max-w-xl rounded-2xl border border-red-500/30 bg-card p-6 text-center">
              <p className="text-sm font-semibold text-red-500">{loadError}</p>
              <button
                type="button"
                onClick={() => void fetchOverview()}
                className="mt-4 inline-flex h-9 items-center justify-center rounded-xl bg-primary px-4 text-xs font-semibold text-white transition hover:bg-primary/90"
              >
                Retry
              </button>
            </div>
          ) : contextValue ? (
            <AdminContext.Provider value={contextValue}>
              {children}
            </AdminContext.Provider>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {Array.from({ length: 4 }).map((_, i) => (
                <div
                  key={i}
                  className="h-28 animate-pulse rounded-2xl border border-border bg-card"
                />
              ))}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
