"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type TouchEvent,
} from "react";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import { getFirebaseClientFirestore } from "@/lib/firebase/client";
import { signInStaffClient } from "@/lib/firebase/client-listeners";
import {
  AlertCircle,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import { useAdminContext } from "@/components/admin/admin-shell";
import { TableQrCodeCell } from "@/components/ui/table-qr-code";
import { runTablesRefresh } from "@/lib/admin/tables-refresh";
import { cn } from "@/lib/cn";
import type { TableDoc } from "@/lib/firestore/schemas";
import type { Floor, FloorId } from "@/lib/reception/types";

const HOLD_DURATION_MS = 2000;

interface HoldToDeleteButtonProps {
  tableNumber: string;
  disabled: boolean;
  onConfirm: () => Promise<void>;
}

function HoldToDeleteButton({
  tableNumber,
  disabled,
  onConfirm,
}: HoldToDeleteButtonProps) {
  const [holding, setHolding] = useState(false);
  const [progress, setProgress] = useState(0);
  const rafRef = useRef<number | null>(null);
  const startTimeRef = useRef<number>(0);
  const triggeredRef = useRef(false);

  const stopHold = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    setHolding(false);
    if (!triggeredRef.current) {
      setProgress(0);
    }
  }, []);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }
    };
  }, []);

  const startHold = useCallback(() => {
    if (disabled || triggeredRef.current || rafRef.current !== null) return;
    setHolding(true);
    setProgress(0);
    startTimeRef.current = performance.now();

    const tick = (now: number) => {
      const elapsed = now - startTimeRef.current;
      const pct = Math.min(100, (elapsed / HOLD_DURATION_MS) * 100);
      setProgress(pct);

      if (elapsed >= HOLD_DURATION_MS) {
        triggeredRef.current = true;
        rafRef.current = null;
        setHolding(false);
        void onConfirm().finally(() => {
          triggeredRef.current = false;
          setProgress(0);
        });
        return;
      }

      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
  }, [disabled, onConfirm]);

  const handleKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if ((e.key === " " || e.key === "Enter") && !e.repeat) {
      e.preventDefault();
      startHold();
    }
  };

  const handleKeyUp = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      stopHold();
    }
  };

  return (
    <button
      type="button"
      disabled={disabled}
      title={`Hold for 2 seconds to delete ${tableNumber}`}
      aria-label={`Hold for 2 seconds to delete ${tableNumber}`}
      onPointerDown={(e) => {
        if (e.button !== 0 && e.pointerType === "mouse") return;
        startHold();
      }}
      onPointerUp={stopHold}
      onPointerLeave={stopHold}
      onPointerCancel={stopHold}
      onBlur={stopHold}
      onKeyDown={handleKeyDown}
      onKeyUp={handleKeyUp}
      onContextMenu={(e) => e.preventDefault()}
      className={cn(
        "relative inline-flex h-8 touch-none select-none items-center justify-center gap-1 overflow-hidden rounded-lg border px-2.5 text-[11px] font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-red-500/50 disabled:cursor-not-allowed disabled:opacity-60",
        holding
          ? "border-red-500 bg-red-500/15 text-red-500"
          : "border-border bg-section text-muted hover:border-red-500/40 hover:text-red-500",
      )}
    >
      {/* Smooth filling progress bar */}
      <span
        aria-hidden="true"
        style={{ width: `${progress}%` }}
        className="pointer-events-none absolute inset-y-0 left-0 bg-red-500 transition-none"
      />
      <span
        className={cn(
          "relative z-10 inline-flex items-center gap-1 transition-colors",
          progress > 48 ? "text-white" : "",
        )}
      >
        <Trash2 className="h-3 w-3 shrink-0" />
        <span>{disabled ? "Deleting..." : "Delete"}</span>
      </span>
    </button>
  );
}

export function AdminTablesView() {
  const { refresh: refreshOverview, notify } = useAdminContext();
  const [tables, setTables] = useState<TableDoc[]>([]);
  const [floors, setFloors] = useState<Floor[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pullDistance, setPullDistance] = useState(0);

  const inFlightRef = useRef(false);
  const touchStartYRef = useRef<number | null>(null);

  const [search, setSearch] = useState("");
  const [floorFilter, setFloorFilter] = useState<"all" | FloorId>("all");
  const [statusFilter, setStatusFilter] = useState<
    "all" | "available" | "occupied"
  >("all");

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<TableDoc | null>(null);
  const [number, setNumber] = useState("");
  const [floorId, setFloorId] = useState<FloorId>("");
  const [capacity, setCapacity] = useState("4");
  const [submitting, setSubmitting] = useState(false);

  const [deletingId, setDeletingId] = useState<string | null>(null);

  const loadTables = useCallback(async () => {
    await runTablesRefresh({
      inFlightRef,
      hasExistingData: tables.length > 0,
      setLoading,
      setRefreshing,
      setError,
      fetcher: async () => {
        const res = await fetch("/api/admin/tables", { cache: "no-store" });
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as {
            error?: string;
          };
          throw new Error(body.error ?? "Unable to load tables.");
        }
        return (await res.json()) as {
          tables: TableDoc[];
          floors: Floor[];
        };
      },
      onSuccess: (payload) => {
        setTables(payload.tables);
        setFloors(payload.floors);
      },
    });
  }, [tables.length]);

  const handleTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    if (typeof window !== "undefined" && window.scrollY <= 0) {
      touchStartYRef.current = e.touches[0]?.clientY ?? null;
    } else {
      touchStartYRef.current = null;
    }
  };

  const handleTouchMove = (e: TouchEvent<HTMLDivElement>) => {
    if (touchStartYRef.current === null || refreshing || loading) return;
    const currentY = e.touches[0]?.clientY;
    if (currentY === undefined) return;
    const delta = currentY - touchStartYRef.current;
    if (delta > 0) {
      setPullDistance(Math.min(72, Math.round(delta * 0.45)));
    }
  };

  const handleTouchEnd = () => {
    if (pullDistance >= 52 && !refreshing && !loading) {
      void loadTables();
    }
    touchStartYRef.current = null;
    setPullDistance(0);
  };

  useEffect(() => {
    let active = true;
    fetch("/api/admin/tables", { cache: "no-store" })
      .then(async (res) => {
        if (!active) return;
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as {
            error?: string;
          };
          setError(body.error ?? "Unable to load tables.");
          return;
        }
        const payload = (await res.json()) as {
          tables: TableDoc[];
          floors: Floor[];
        };
        setTables(payload.tables);
        setFloors(payload.floors);
        setError(null);
      })
      .catch(() => {
        if (active) setError("Unable to reach table management service.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let closed = false;
    let unsub: (() => void) | null = null;
    let isInitial = true;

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
            "tables",
          ),
          where("isActive", "==", true),
        );
        unsub = onSnapshot(
          q,
          (snap) => {
            if (closed) return;
            if (isInitial) {
              isInitial = false;
              return;
            }
            const nextTables = snap.docs
              .map((d) => d.data() as TableDoc)
              .sort((a, b) => a.number.localeCompare(b.number));
            setTables(nextTables);
          },
          (err) => {
            console.error("[realtime:admin-tables] Listener failed:", err.code, err.message);
          },
        );
      } catch (err) {
        console.error("[realtime:admin-tables] Failed to start listener:", err);
      }
    };
    void start();
    return () => {
      closed = true;
      unsub?.();
    };
  }, [loadTables]);

  const floorNameMap = useMemo(
    () => new Map(floors.map((f) => [f.id, f.name])),
    [floors],
  );

  const filteredTables = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tables.filter((t) => {
      if (t.isActive === false) return false;
      if (floorFilter !== "all" && t.floorId !== floorFilter) return false;
      if (statusFilter === "available" && t.status !== "available")
        return false;
      if (statusFilter === "occupied" && t.status === "available") return false;
      if (q && !t.number.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [tables, search, floorFilter, statusFilter]);

  const openCreate = () => {
    setEditing(null);
    setNumber("");
    setFloorId("");
    setCapacity("4");
    setModalOpen(true);
  };

  const openEdit = (table: TableDoc) => {
    setEditing(table);
    setNumber(table.number);
    setFloorId(floorNameMap.get(table.floorId) ?? table.floorId);
    setCapacity(String(table.capacity));
    setModalOpen(true);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await fetch("/api/admin/tables", {
        method: editing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          editing
            ? {
                tableId: editing.id,
                number,
                floorId,
                capacity: Number(capacity),
              }
            : {
                number,
                floorId,
                capacity: Number(capacity),
              },
        ),
      });
      const body = (await res.json()) as { error?: string };
      if (!res.ok) {
        notify("error", body.error ?? "Failed to save table.");
        return;
      }
      await Promise.all([loadTables(), refreshOverview()]);
      setModalOpen(false);
      notify("success", editing ? "Table updated." : "New table created.");
    } finally {
      setSubmitting(false);
    }
  };

  const executeDelete = async (table: TableDoc) => {
    if (deletingId) return;
    setDeletingId(table.id);
    try {
      const res = await fetch(
        `/api/admin/tables?tableId=${encodeURIComponent(table.id)}`,
        { method: "DELETE" },
      );
      const body = (await res.json()) as { error?: string };
      if (!res.ok) {
        notify("error", body.error ?? "Unable to delete table.");
        return;
      }
      await Promise.all([loadTables(), refreshOverview()]);
      notify("success", `${table.number} deleted.`);
    } catch {
      notify("error", "Unable to delete table.");
    } finally {
      setDeletingId(null);
    }
  };

  if (loading && tables.length === 0) {
    return (
      <div
        className="mx-auto max-w-6xl space-y-5"
        aria-busy="true"
        aria-live="polite"
      >
        <span className="sr-only">Loading tables...</span>
        <div className="flex items-center justify-between rounded-2xl border border-border bg-card p-4">
          <div className="h-10 w-56 animate-pulse rounded-xl bg-section motion-reduce:animate-none" />
          <div className="inline-flex items-center gap-2 text-xs font-medium text-muted">
            <RefreshCw className="h-4 w-4 animate-spin text-primary motion-reduce:animate-none" />
            <span>Loading tables...</span>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div
              key={`table-skeleton-${idx}`}
              className="space-y-3 rounded-2xl border border-border bg-card p-4"
            >
              <div className="flex items-center justify-between">
                <div className="h-5 w-24 animate-pulse rounded-lg bg-section motion-reduce:animate-none" />
                <div className="h-5 w-16 animate-pulse rounded-full bg-section motion-reduce:animate-none" />
              </div>
              <div className="h-4 w-36 animate-pulse rounded-md bg-section motion-reduce:animate-none" />
              <div className="flex items-center justify-between pt-2">
                <div className="h-4 w-20 animate-pulse rounded-md bg-section motion-reduce:animate-none" />
                <div className="h-8 w-28 animate-pulse rounded-lg bg-section motion-reduce:animate-none" />
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (error && tables.length === 0) {
    return (
      <div
        role="alert"
        className="mx-auto max-w-xl rounded-2xl border border-red-500/30 bg-card p-6 text-center"
      >
        <AlertCircle className="mx-auto h-6 w-6 text-red-500" />
        <p className="mt-2 text-sm font-semibold text-red-500">{error}</p>
        <button
          type="button"
          disabled={refreshing}
          onClick={() => void loadTables()}
          className="mt-4 inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-primary px-4 text-xs font-semibold text-white transition hover:bg-primary/90 disabled:opacity-60"
        >
          <RefreshCw
            className={cn(
              "h-3.5 w-3.5",
              refreshing && "animate-spin motion-reduce:animate-none",
            )}
          />
          {refreshing ? "Retrying..." : "Retry"}
        </button>
      </div>
    );
  }

  return (
    <div
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      className="mx-auto max-w-6xl space-y-5"
    >
      <div aria-live="polite" className="sr-only">
        {refreshing ? "Refreshing tables..." : ""}
      </div>

      {pullDistance > 8 || refreshing ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-xs font-medium text-muted sm:hidden">
          <RefreshCw
            className={cn(
              "h-3.5 w-3.5 text-primary",
              refreshing && "animate-spin motion-reduce:animate-none",
            )}
          />
          <span>
            {refreshing
              ? "Refreshing tables..."
              : pullDistance >= 52
                ? "Release to refresh"
                : "Pull down to refresh"}
          </span>
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs text-red-500"
        >
          <div className="flex items-center gap-2 font-medium">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void loadTables()}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-red-500/30 bg-card px-3 text-xs font-semibold text-ink hover:border-red-500/60 disabled:opacity-60"
          >
            <RefreshCw
              className={cn(
                "h-3 w-3",
                refreshing && "animate-spin motion-reduce:animate-none",
              )}
            />
            {refreshing ? "Retrying..." : "Retry"}
          </button>
        </div>
      ) : null}
      {/* Toolbar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-1 flex-wrap items-center gap-2.5">
          <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search table number..."
              className="h-10 w-full rounded-xl border border-border bg-bg pr-3 pl-9 text-xs text-ink placeholder:text-muted/60 focus:border-primary focus:outline-none"
            />
          </div>

          <select
            aria-label="Filter by floor"
            value={floorFilter}
            onChange={(e) => setFloorFilter(e.target.value as "all" | FloorId)}
            className="h-10 rounded-xl border border-border bg-bg px-3 text-xs text-ink focus:border-primary focus:outline-none"
          >
            <option value="all">All Floors</option>
            {floors.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(
                e.target.value as "all" | "available" | "occupied",
              )
            }
            className="h-10 rounded-xl border border-border bg-bg px-3 text-xs text-ink focus:border-primary focus:outline-none"
          >
            <option value="all">All States</option>
            <option value="available">Available</option>
            <option value="occupied">Occupied</option>
          </select>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={refreshing || loading}
            onClick={() => void loadTables()}
            aria-label="Refresh tables"
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-border bg-bg px-3.5 text-xs font-semibold text-ink transition hover:border-primary/50 disabled:opacity-60"
          >
            <RefreshCw
              className={cn(
                "h-3.5 w-3.5",
                refreshing && "animate-spin motion-reduce:animate-none",
              )}
            />
            <span className="hidden sm:inline">
              {refreshing ? "Refreshing..." : "Refresh"}
            </span>
          </button>

          <button
            type="button"
            onClick={openCreate}
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-primary px-4 text-xs font-semibold text-white shadow-xs transition hover:bg-primary/90"
          >
            <Plus className="h-4 w-4" />
            Add Table
          </button>
        </div>
      </div>

      {/* Table List */}
      <div className="overflow-hidden rounded-2xl border border-border bg-card">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border bg-section/70 text-[11px] font-semibold tracking-wider uppercase text-muted">
              <tr>
                <th className="px-4 py-3">Table</th>
                <th className="px-4 py-3">Floor</th>
                <th className="px-4 py-3">Capacity</th>
                <th className="px-4 py-3">Live Status</th>
                <th className="px-4 py-3">QR Code</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filteredTables.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="px-4 py-10 text-center text-xs text-muted"
                  >
                    {tables.length === 0
                      ? "No tables configured yet. Use Add Table to create your first floor table."
                      : "No tables match the current search or filters."}
                  </td>
                </tr>
              ) : (
                filteredTables.map((table) => {
                  const isOccupied = table.status !== "available";
                  const isDeleting = deletingId === table.id;
                  return (
                    <tr
                      key={table.id}
                      className="transition-colors hover:bg-section/40"
                    >
                      <td className="px-4 py-3 font-heading text-sm font-bold text-ink">
                        {table.number}
                      </td>
                      <td className="px-4 py-3 text-muted">
                        {floorNameMap.get(table.floorId) ?? table.floorId}
                      </td>
                      <td className="px-4 py-3 font-mono text-ink">
                        {table.capacity} seats
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={cn(
                            "inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold",
                            isOccupied
                              ? "bg-red-500/15 text-red-500"
                              : "bg-emerald-500/15 text-emerald-500",
                          )}
                        >
                          {isOccupied ? "Occupied" : "Available"}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <TableQrCodeCell
                          qrCodeId={table.qrCodeId}
                          tableNumber={table.number}
                        />
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => openEdit(table)}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-section px-2.5 text-[11px] font-medium text-ink transition hover:border-primary/50"
                          >
                            <Pencil className="h-3 w-3" />
                            Edit
                          </button>
                          <HoldToDeleteButton
                            tableNumber={table.number}
                            disabled={isDeleting || Boolean(deletingId)}
                            onConfirm={() => executeDelete(table)}
                          />
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create / Edit Modal */}
      {modalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-heading text-lg font-bold text-ink">
                {editing ? `Edit ${editing.number}` : "Add New Table"}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Close modal"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-border text-muted hover:text-ink"
              >
                ×
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-muted">
                  Table Name / Number
                </label>
                <input
                  type="text"
                  required
                  value={number}
                  onChange={(e) => setNumber(e.target.value)}
                  placeholder="e.g. T9 or Patio 1"
                  className="h-10 w-full rounded-xl border border-border bg-bg px-3 text-sm text-ink focus:border-primary focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-muted">
                    Floor
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={40}
                    value={floorId}
                    onChange={(e) => setFloorId(e.target.value)}
                    placeholder="e.g. Ground Floor or Patio"
                    className="h-10 w-full rounded-xl border border-border bg-bg px-3 text-sm text-ink focus:border-primary focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-muted">
                    Seats (Capacity)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={24}
                    required
                    value={capacity}
                    onChange={(e) => setCapacity(e.target.value)}
                    className="h-10 w-full rounded-xl border border-border bg-bg px-3 text-sm text-ink focus:border-primary focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="h-10 rounded-xl border border-border bg-section px-4 text-xs font-semibold text-muted hover:text-ink"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="h-10 rounded-xl bg-primary px-4 text-xs font-semibold text-white hover:bg-primary/90 disabled:opacity-60"
                >
                  {submitting
                    ? "Saving..."
                    : editing
                      ? "Save Changes"
                      : "Create Table"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
