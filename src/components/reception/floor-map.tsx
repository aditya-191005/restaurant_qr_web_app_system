"use client";

import {
  BellRing,
  Check,
  Clock,
  Layers,
  Plus,
  Receipt,
  Sparkles,
  Timer,
  Users,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import {
  calculateCombinedCapacity,
  computeOrderTotals,
  getTableCombineEligibility,
} from "@/lib/reception/domain";
import { cn } from "@/lib/cn";
import { EASE_OUT_EXPO, SPRING_SNAPPY } from "@/lib/motion";
import type {
  CombinedTableGroup,
  FloorId,
  ReceptionState,
  RestaurantTable,
} from "@/lib/reception/types";
import { formatINR } from "@/lib/currency";
import {
  RECEPTION_TABLE_VISUAL_META,
  formatElapsedMinutes,
  getReceptionTableVisualStatus,
} from "./status-styles";

export type FloorFilter = "all" | FloorId;

interface FloorMapProps {
  state: ReceptionState;
  floorFilter: FloorFilter;
  onChangeFloorFilter: (filter: FloorFilter) => void;
  selectedTarget: { type: "table" | "group"; id: string } | null;
  onSelectTarget: (target: { type: "table" | "group"; id: string }) => void;
  onOpenBill: (target: { type: "table" | "group"; id: string }) => void;
  combineMode: boolean;
  onToggleCombineMode: () => void;
  combineSelection: string[];
  onToggleCombineTable: (tableId: string) => void;
  onClearCombineSelection: () => void;
  onConfirmCombine: (note?: string) => Promise<boolean>;
  isMutating: boolean;
  searchQuery: string;
  onNotifyIneligible: (reason: string) => void;
}

export function FloorMap({
  state,
  floorFilter,
  onChangeFloorFilter,
  selectedTarget,
  onSelectTarget,
  onOpenBill,
  combineMode,
  onToggleCombineMode,
  combineSelection,
  onToggleCombineTable,
  onClearCombineSelection,
  onConfirmCombine,
  isMutating,
  searchQuery,
  onNotifyIneligible,
}: FloorMapProps) {
  const [confirmModalOpen, setConfirmModalOpen] = useState(false);
  const [combineNote, setCombineNote] = useState("");
  const [statusFilter, setStatusFilter] = useState<
    "all" | "occupied" | "available"
  >("all");
  const [nowMs, setNowMs] = useState(() => Date.now());

  const hasLiveTimers =
    state.combinedGroups.some((g) => g.isTemporary) ||
    state.tables.some((t) => t.waiterCallRequested || t.seatedAt);
  useEffect(() => {
    if (!hasLiveTimers) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [hasLiveTimers]);

  const visibleFloors =
    floorFilter === "all"
      ? state.floors
      : state.floors.filter((f) => f.id === floorFilter);

  const visibleFloorIds = new Set(visibleFloors.map((f) => f.id));

  // If combining while "All Floors" is active, lock eligibility to the first selected table's floor
  const firstSelectedTable =
    combineSelection.length > 0
      ? state.tables.find((t) => t.id === combineSelection[0])
      : undefined;
  const activeCombineFloorId: FloorId | null =
    firstSelectedTable?.floorId ?? (floorFilter !== "all" ? floorFilter : null);

  const selectedCombineTables = state.tables.filter((t) =>
    combineSelection.includes(t.id),
  );
  const combinedCapacity = calculateCombinedCapacity(
    state.tables,
    combineSelection,
  );

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const matchesQuery = (text: string) =>
    !normalizedQuery || text.toLowerCase().includes(normalizedQuery);

  const floorTablesAll = state.tables.filter(
    (t) => visibleFloorIds.has(t.floorId) && t.isActive !== false,
  );
  const visibleGroupsAll = state.combinedGroups.filter((g) =>
    visibleFloorIds.has(g.floorId),
  );
  const visibleGroupedMemberIds = new Set(
    visibleGroupsAll.flatMap((g) => g.tableIds),
  );
  const visibleUnitsAll = [
    ...visibleGroupsAll,
    ...floorTablesAll.filter((t) => !visibleGroupedMemberIds.has(t.id)),
  ];

  const occupiedCount = visibleUnitsAll.filter(
    (u) => getReceptionTableVisualStatus(u.status) === "occupied",
  ).length;
  const availableCount = visibleUnitsAll.filter(
    (u) => getReceptionTableVisualStatus(u.status) === "available",
  ).length;
  const freeSeats = floorTablesAll
    .filter((t) => getReceptionTableVisualStatus(t.status) === "available")
    .reduce((sum, t) => sum + t.capacity, 0);

  const matchesStatusFilter = (status: RestaurantTable["status"]) => {
    const visualStatus = getReceptionTableVisualStatus(status);
    if (statusFilter === "occupied") {
      return visualStatus === "occupied";
    }
    if (statusFilter === "available") {
      return visualStatus === "available";
    }
    return true;
  };

  const getOrderTotalForTarget = (activeOrderId?: string): number | null => {
    if (!activeOrderId) return null;
    const order = state.orders.find((o) => o.id === activeOrderId);
    if (!order) return null;
    return computeOrderTotals(order).finalTotal;
  };

  const handleTableClick = (table: RestaurantTable, shiftPressed: boolean) => {
    if (combineMode || shiftPressed) {
      if (!combineMode && shiftPressed) {
        onToggleCombineMode();
      }
      const targetFloor = activeCombineFloorId ?? table.floorId;
      const eligibility = getTableCombineEligibility(state, table, targetFloor);
      if (!eligibility.eligible) {
        onNotifyIneligible(eligibility.reason);
        return;
      }
      onToggleCombineTable(table.id);
      return;
    }

    onSelectTarget({ type: "table", id: table.id });
  };

  const handleCommitCombine = async () => {
    const ok = await onConfirmCombine(combineNote);
    if (ok) {
      setCombineNote("");
      setConfirmModalOpen(false);
    }
  };

  return (
    <section
      aria-label="Main Dining Area"
      className="relative flex w-full flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-section shadow-sm"
    >
      {/* Main Dining Header with Top-Right Floor Selector */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-card/70 px-4 py-3.5 sm:px-6">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-heading text-lg font-semibold text-ink sm:text-xl">
              Main Dining Area
            </h1>
            <span className="rounded-full border border-border bg-bg px-2.5 py-0.5 text-xs font-medium text-muted tabular-nums">
              {availableCount}/{floorTablesAll.length} available · {freeSeats}{" "}
              seats free
            </span>
          </div>
          <p className="mt-0.5 text-xs text-muted">
            Click any table for actions, or click a running bill to open the
            billing sidebar.
          </p>
        </div>

        {/* Top-Right Status Filters + Floor Selector + Combine Action */}
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Simplified Status Filters: Only Occupied & Available */}
          <div
            role="group"
            aria-label="Table status filter"
            className="inline-flex items-center gap-1 rounded-xl border border-border bg-bg p-1"
          >
            <button
              type="button"
              aria-pressed={statusFilter === "occupied"}
              onClick={() =>
                setStatusFilter((prev) =>
                  prev === "occupied" ? "all" : "occupied",
                )
              }
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-primary",
                statusFilter === "occupied"
                  ? "bg-card text-ink shadow-xs ring-1 ring-rose-500/45"
                  : "text-muted hover:text-ink",
              )}
            >
              <span className="h-2 w-2 rounded-full bg-rose-500" />
              <span>Occupied</span>
              <span className="rounded bg-bg px-1.5 py-0.2 text-[10px] font-semibold tabular-nums text-muted">
                {occupiedCount}
              </span>
            </button>

            <button
              type="button"
              aria-pressed={statusFilter === "available"}
              onClick={() =>
                setStatusFilter((prev) =>
                  prev === "available" ? "all" : "available",
                )
              }
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-primary",
                statusFilter === "available"
                  ? "bg-card text-ink shadow-xs ring-1 ring-emerald-500/45"
                  : "text-muted hover:text-ink",
              )}
            >
              <span className="h-2 w-2 rounded-full bg-emerald-500" />
              <span>Available</span>
              <span className="rounded bg-bg px-1.5 py-0.2 text-[10px] font-semibold tabular-nums text-muted">
                {availableCount}
              </span>
            </button>
          </div>

          <div
            role="tablist"
            aria-label="Floor selector"
            className="inline-flex items-center gap-1 rounded-xl border border-border bg-bg p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={floorFilter === "all"}
              onClick={() => onChangeFloorFilter("all")}
              className={cn(
                "relative rounded-lg px-3 py-1.5 text-xs font-medium transition-colors",
                floorFilter === "all"
                  ? "text-white"
                  : "text-muted hover:text-ink",
              )}
            >
              {floorFilter === "all" ? (
                <motion.span
                  layoutId="main-floor-selector"
                  transition={SPRING_SNAPPY}
                  className="absolute inset-0 rounded-lg bg-primary shadow-xs"
                />
              ) : null}
              <span className="relative z-10">All Floors</span>
            </button>

            {state.floors.map((floor) => {
              const isActive = floorFilter === floor.id;
              return (
                <button
                  key={floor.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => onChangeFloorFilter(floor.id)}
                  className={cn(
                    "relative rounded-lg px-3 py-1.5 text-xs font-medium transition-colors",
                    isActive ? "text-white" : "text-muted hover:text-ink",
                  )}
                >
                  {isActive ? (
                    <motion.span
                      layoutId="main-floor-selector"
                      transition={SPRING_SNAPPY}
                      className="absolute inset-0 rounded-lg bg-primary shadow-xs"
                    />
                  ) : null}
                  <span className="relative z-10">{floor.shortLabel}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Combine Mode Instruction Banner */}
      <AnimatePresence initial={false}>
        {combineMode ? (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
            className="overflow-hidden border-b border-primary/25 bg-primary/8 px-4 py-2.5 text-xs text-ink sm:px-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-start gap-2">
                <Sparkles
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary"
                  aria-hidden="true"
                />
                <span>
                  Select compatible available tables on the{" "}
                  <strong>same floor</strong> to combine for customer
                  assignment.
                </span>
              </span>
              <button
                type="button"
                onClick={onToggleCombineMode}
                className="font-semibold text-primary hover:underline"
              >
                Cancel Combine
              </button>
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>

      {/* Uniform Table Grid — Grouped Tables Displayed First, Member Tables Hidden */}
      <div
        className={cn(
          "flex-1 space-y-6 p-4 sm:p-6",
          combineSelection.length >= 2 && "pb-28 sm:pb-24",
        )}
      >
        {visibleFloors.map((floor) => {
          const floorGroupsAll = state.combinedGroups.filter(
            (g) => g.floorId === floor.id,
          );
          const groupedMemberIds = new Set(
            floorGroupsAll.flatMap((g) => g.tableIds),
          );
          const floorGroups = floorGroupsAll.filter((g) =>
            matchesStatusFilter(g.status),
          );
          // Hide individual tables that belong to an active group; keep all other tables independent
          const standaloneTables = state.tables.filter(
            (t) =>
              t.floorId === floor.id &&
              !groupedMemberIds.has(t.id) &&
              matchesStatusFilter(t.status),
          );

          if (floorGroups.length === 0 && standaloneTables.length === 0) {
            return null;
          }

          return (
            <div key={floor.id} className="space-y-3">
              {floorFilter === "all" ? (
                <div className="flex items-center justify-between border-b border-border/70 pb-2">
                  <div className="flex items-center gap-2">
                    <h2 className="font-heading text-sm font-semibold text-ink">
                      {floor.name}
                    </h2>
                    <span className="text-xs text-muted">
                      · {floor.description}
                    </span>
                  </div>
                </div>
              ) : null}

              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                {/* 1. Grouped Tables Displayed First */}
                {floorGroups.map((group: CombinedTableGroup) => {
                  const visualStatus = getReceptionTableVisualStatus(
                    group.status,
                  );
                  const meta = RECEPTION_TABLE_VISUAL_META[visualStatus];
                  const isOccupied = visualStatus === "occupied";
                  const runningBill = getOrderTotalForTarget(
                    group.activeOrderId,
                  );
                  const isSelected =
                    selectedTarget?.type === "group" &&
                    selectedTarget.id === group.id;
                  const dimmed = !matchesQuery(
                    `${group.label} ${group.guestName ?? ""} ${meta.label}`,
                  );

                  return (
                    <motion.div
                      key={group.id}
                      layout
                      initial={{ opacity: 0, scale: 0.96 }}
                      animate={{ opacity: 1, scale: 1 }}
                      transition={SPRING_SNAPPY}
                      role="button"
                      tabIndex={0}
                      onClick={() =>
                        !combineMode &&
                        onSelectTarget({ type: "group", id: group.id })
                      }
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          if (!combineMode) {
                            onSelectTarget({ type: "group", id: group.id });
                          }
                        }
                      }}
                      className={cn(
                        "group relative flex h-[156px] cursor-pointer flex-col justify-between rounded-2xl border-2 p-4 text-left transition-all duration-200 focus-visible:outline-2 focus-visible:outline-primary",
                        meta.surfaceClass,
                        isSelected
                          ? "border-primary ring-3 ring-primary/30"
                          : "border-primary/60 hover:border-primary",
                        combineMode && "cursor-not-allowed opacity-45",
                        dimmed && "opacity-30",
                      )}
                    >
                      {/* Top Row: Grouped Table Label & Status */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <Layers
                              className="h-3.5 w-3.5 shrink-0 text-primary"
                              aria-hidden="true"
                            />
                            <span className="truncate font-heading text-sm font-bold text-ink">
                              {group.label}
                            </span>
                          </div>
                          <p className="mt-0.5 flex items-center gap-1 text-[11px] font-medium text-muted">
                            <Users className="h-3 w-3" aria-hidden="true" />
                            <span>{group.totalCapacity} seats · Grouped</span>
                          </p>
                        </div>

                        <span
                          className={cn(
                            "shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold",
                            meta.badgeClass,
                          )}
                        >
                          {meta.label}
                        </span>
                      </div>

                      {/* Waiter Request Indicator */}
                      {group.waiterCallRequested ? (
                        <span className="inline-flex w-fit items-center gap-1.5 rounded-lg border border-amber-500/45 bg-amber-500/18 px-2 py-1 text-[11px] font-semibold text-amber-500">
                          <BellRing className="h-3 w-3 animate-pulse" />
                          <span>
                            {group.waiterStatus === "dispatched"
                              ? "Waiter Sent"
                              : "Assistance Requested"}{" "}
                            · {formatElapsedMinutes(group.waiterCallAt, nowMs)}
                          </span>
                        </span>
                      ) : null}

                      {/* Bottom Row: Available Status OR Occupied Bill + Timer */}
                      {isOccupied ? (
                        <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenBill({ type: "group", id: group.id });
                            }}
                            className="inline-flex items-center gap-1 rounded-lg bg-card px-2 py-1 text-xs font-bold text-ink shadow-xs ring-1 ring-border transition-colors hover:ring-primary"
                          >
                            <Receipt className="h-3 w-3 text-primary" />
                            <span className="tabular-nums">
                              {formatINR(runningBill ?? 0)}
                            </span>
                          </button>

                          <span className="inline-flex items-center gap-1 text-xs font-semibold tabular-nums text-muted">
                            <Clock className="h-3 w-3" aria-hidden="true" />
                            {formatElapsedMinutes(group.seatedAt, nowMs)}
                          </span>
                        </div>
                      ) : group.isTemporary && group.expiresAt ? (
                        <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2.5 text-xs">
                          <span className="inline-flex items-center gap-1 font-semibold text-primary tabular-nums">
                            <Timer className="h-3.5 w-3.5" aria-hidden="true" />
                            {(() => {
                              const rem = Math.max(
                                0,
                                Math.ceil((group.expiresAt - nowMs) / 1000),
                              );
                              const m = Math.floor(rem / 60);
                              const s = rem % 60;
                              return `Assign in ${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
                            })()}
                          </span>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between border-t border-border/60 pt-2.5 text-xs text-muted">
                          <span>{group.note ?? "Ready to assign"}</span>
                        </div>
                      )}
                    </motion.div>
                  );
                })}

                {/* 2. Individual Standalone Tables (Uniform Size & Shape) */}
                {standaloneTables.map((table) => {
                  const visualStatus = getReceptionTableVisualStatus(
                    table.status,
                  );
                  const meta = RECEPTION_TABLE_VISUAL_META[visualStatus];
                  const isOccupied = visualStatus === "occupied";
                  const runningBill = getOrderTotalForTarget(
                    table.activeOrderId,
                  );
                  const isSelected =
                    selectedTarget?.type === "table" &&
                    selectedTarget.id === table.id;
                  const isCombineSelected = combineSelection.includes(table.id);
                  const targetFloor = activeCombineFloorId ?? table.floorId;
                  const eligibility = getTableCombineEligibility(
                    state,
                    table,
                    targetFloor,
                  );
                  const isDisabledInCombine =
                    combineMode && !eligibility.eligible;
                  const dimmed = !matchesQuery(
                    `${table.number} ${table.guestName ?? ""} ${meta.label}`,
                  );

                  return (
                    <motion.div
                      key={table.id}
                      layout
                      whileHover={isDisabledInCombine ? undefined : { y: -2 }}
                      transition={SPRING_SNAPPY}
                      role="button"
                      tabIndex={0}
                      aria-label={`${table.number}, ${table.capacity} seats, ${meta.label}`}
                      title={
                        isDisabledInCombine
                          ? eligibility.reason
                          : `${table.number} · ${meta.label}`
                      }
                      onClick={(e) => handleTableClick(table, e.shiftKey)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          handleTableClick(table, e.shiftKey);
                        }
                      }}
                      className={cn(
                        "group relative flex h-[156px] cursor-pointer flex-col justify-between rounded-2xl border-2 p-4 text-left transition-all duration-200 focus-visible:outline-2 focus-visible:outline-primary",
                        meta.surfaceClass,
                        isCombineSelected
                          ? "border-primary bg-primary/15 ring-3 ring-primary/35"
                          : isSelected
                            ? "border-primary ring-3 ring-primary/30"
                            : meta.borderClass,
                        isDisabledInCombine && "cursor-not-allowed opacity-40",
                        dimmed && "opacity-30",
                      )}
                    >
                      {/* Combine Selection Badge */}
                      {combineMode && eligibility.eligible ? (
                        <span
                          className={cn(
                            "absolute -right-2 -top-2 flex h-6 w-6 items-center justify-center rounded-full border text-xs font-bold shadow-sm",
                            isCombineSelected
                              ? "border-primary bg-primary text-white"
                              : "border-border bg-card text-muted",
                          )}
                        >
                          {isCombineSelected ? (
                            <Check className="h-3.5 w-3.5" />
                          ) : (
                            <Plus className="h-3.5 w-3.5" />
                          )}
                        </span>
                      ) : null}

                      {/* Top Row: Table Name + Status */}
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <span className="font-heading text-base font-bold text-ink">
                            {table.number}
                          </span>
                          <p className="mt-0.5 flex items-center gap-1 text-[11px] font-medium text-muted">
                            <Users className="h-3 w-3" aria-hidden="true" />
                            <span>{table.capacity} seats</span>
                          </p>
                        </div>

                        <span
                          className={cn(
                            "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-semibold",
                            meta.badgeClass,
                          )}
                        >
                          <span
                            className={cn(
                              "h-1.5 w-1.5 rounded-full",
                              meta.dotClass,
                            )}
                          />
                          {meta.label}
                        </span>
                      </div>

                      {/* Waiter Request Indicator */}
                      {table.waiterCallRequested ? (
                        <span className="inline-flex w-fit items-center gap-1.5 rounded-lg border border-amber-500/45 bg-amber-500/18 px-2 py-1 text-[11px] font-semibold text-amber-500">
                          <BellRing className="h-3 w-3 animate-pulse" />
                          <span>
                            {table.waiterStatus === "dispatched"
                              ? "Waiter Sent"
                              : "Assistance Requested"}{" "}
                            · {formatElapsedMinutes(table.waiterCallAt, nowMs)}
                          </span>
                        </span>
                      ) : null}

                      {/* Bottom Row: Available Status OR Occupied Bill + Timer */}
                      {isOccupied ? (
                        <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenBill({ type: "table", id: table.id });
                            }}
                            aria-label={`Open bill for ${table.number}`}
                            className="inline-flex items-center gap-1 rounded-lg bg-card px-2 py-1 text-xs font-bold text-ink shadow-xs ring-1 ring-border transition-colors hover:ring-primary"
                          >
                            <Receipt className="h-3 w-3 text-primary" />
                            <span className="tabular-nums">
                              {formatINR(runningBill ?? 0)}
                            </span>
                          </button>

                          <span className="inline-flex items-center gap-1 text-xs font-semibold tabular-nums text-muted">
                            <Clock className="h-3 w-3" aria-hidden="true" />
                            {formatElapsedMinutes(table.seatedAt, nowMs)}
                          </span>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between border-t border-border/60 pt-2.5 text-xs text-muted">
                          <span>Ready to seat</span>
                        </div>
                      )}
                    </motion.div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      {/* Fixed Viewport-Bottom Floating Combine Tables Action Bar */}
      <AnimatePresence>
        {combineSelection.length >= 2 ? (
          <div
            className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex justify-center px-3 sm:px-6"
            style={{
              paddingBottom: "max(1rem, env(safe-area-inset-bottom))",
            }}
          >
            <motion.div
              role="region"
              aria-label="Combine selected tables"
              initial={{ opacity: 0, y: 24, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 24, scale: 0.98 }}
              transition={{ duration: 0.24, ease: EASE_OUT_EXPO }}
              className="pointer-events-auto flex w-full max-w-2xl flex-col gap-3 rounded-2xl border border-primary/40 bg-card/90 px-4 py-3.5 shadow-2xl backdrop-blur-xl sm:flex-row sm:items-center sm:justify-between sm:px-5"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center rounded-full bg-primary/15 px-2.5 py-0.5 text-[11px] font-semibold text-primary tabular-nums">
                    {selectedCombineTables.length} tables selected
                  </span>
                  <span className="truncate text-xs font-semibold text-ink">
                    {selectedCombineTables.map((t) => t.number).join(" + ")}
                  </span>
                </div>
                <p className="text-xs text-muted">
                  Combined seating capacity:{" "}
                  <strong className="font-semibold text-primary">
                    {combinedCapacity} seats
                  </strong>
                </p>
              </div>

              <div className="flex shrink-0 items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={onClearCombineSelection}
                  className="rounded-xl border border-border bg-bg/80 px-3.5 py-2 text-xs font-medium text-muted transition-colors hover:border-border-strong hover:text-ink focus-visible:outline-2 focus-visible:outline-primary"
                >
                  Clear Selection
                </button>
                <button
                  type="button"
                  disabled={isMutating}
                  onClick={() => setConfirmModalOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-60"
                >
                  <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Combine Tables</span>
                </button>
              </div>
            </motion.div>
          </div>
        ) : null}
      </AnimatePresence>

      {/* Combine Preview & Confirmation Modal */}
      <AnimatePresence>
        {confirmModalOpen ? (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-labelledby="combine-dialog-title"
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
              className="w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-2xl"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2
                    id="combine-dialog-title"
                    className="font-heading text-lg font-semibold text-ink"
                  >
                    Confirm Table Combination
                  </h2>
                  <p className="mt-0.5 text-xs text-muted">
                    Exact selected tables · Active session group
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setConfirmModalOpen(false)}
                  aria-label="Close confirmation"
                  className="rounded-lg p-1 text-muted hover:text-ink"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="mt-4 space-y-3 rounded-xl border border-border bg-bg p-4">
                <div className="flex flex-wrap gap-2">
                  {selectedCombineTables.map((t) => (
                    <span
                      key={t.id}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1 text-xs font-semibold text-ink"
                    >
                      {t.number}
                      <span className="font-normal text-muted">
                        ({t.capacity} seats)
                      </span>
                    </span>
                  ))}
                </div>
                <div className="flex items-center justify-between border-t border-border pt-2.5 text-xs">
                  <span className="text-muted">
                    Resulting Combined Capacity
                  </span>
                  <span className="font-heading text-base font-bold text-primary">
                    {combinedCapacity} Seats
                  </span>
                </div>
              </div>

              <div className="mt-4 space-y-1.5">
                <label
                  htmlFor="combine-note"
                  className="block text-xs font-medium text-muted"
                >
                  Group Note (Optional)
                </label>
                <input
                  id="combine-note"
                  type="text"
                  value={combineNote}
                  onChange={(e) => setCombineNote(e.target.value)}
                  placeholder="e.g. Family dinner setup"
                  className="h-10 w-full rounded-xl border border-border bg-bg px-3 text-sm text-ink placeholder:text-muted/65 focus:border-primary focus:outline-none"
                />
              </div>

              <div className="mt-5 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmModalOpen(false)}
                  className="rounded-xl border border-border px-4 py-2 text-xs font-medium text-muted hover:text-ink"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isMutating}
                  onClick={handleCommitCombine}
                  className="rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-white hover:bg-primary-hover disabled:opacity-60"
                >
                  {isMutating ? "Combining…" : "Confirm & Continue"}
                </button>
              </div>
            </motion.div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </section>
  );
}
