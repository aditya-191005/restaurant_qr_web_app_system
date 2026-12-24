import type {
  CombinedTableGroup,
  FloorId,
  OrderPrepStatus,
  ReceptionNotification,
  ReceptionOrder,
  ReceptionState,
  Reservation,
  RestaurantTable,
  TableActivityEntry,
} from "./types.ts";
import { formatINR } from "../currency.ts";

export const TEMPORARY_COMBINE_TTL_MS = 2 * 60 * 1000;

export interface DomainError {
  ok: false;
  code:
    | "INVALID_INPUT"
    | "NOT_FOUND"
    | "CROSS_FLOOR_FORBIDDEN"
    | "TABLE_UNAVAILABLE"
    | "ALREADY_COMBINED"
    | "DUPLICATE_GROUP"
    | "UNSAFE_SPLIT"
    | "INVALID_STATE";
  reason: string;
}

export type DomainResult<T> = ({ ok: true } & T) | DomainError;

function makeId(prefix: string, now: number): string {
  return `${prefix}-${now}-${Math.random().toString(36).slice(2, 7)}`;
}

function addNotification(
  notifications: ReceptionNotification[],
  entry: Omit<ReceptionNotification, "id" | "read">,
): ReceptionNotification[] {
  const next: ReceptionNotification = {
    id: makeId("notif", entry.createdAt),
    read: false,
    ...entry,
  };
  return [next, ...notifications].slice(0, 24);
}

function appendHistory(
  table: RestaurantTable,
  entry: Omit<TableActivityEntry, "id">,
): RestaurantTable {
  const historyEntry: TableActivityEntry = {
    id: makeId("hist", entry.timestamp),
    ...entry,
  };
  return {
    ...table,
    history: [historyEntry, ...table.history].slice(0, 20),
  };
}

/**
 * Calculates total seating capacity from the actual capacities of the selected tables.
 */
export function calculateCombinedCapacity(
  tables: readonly RestaurantTable[],
  tableIds: readonly string[],
): number {
  const uniqueIds = new Set(tableIds);
  return tables.reduce(
    (sum, table) => (uniqueIds.has(table.id) ? sum + table.capacity : sum),
    0,
  );
}

/**
 * Checks whether a single table is eligible to be combined on the given floor.
 */
export function getTableCombineEligibility(
  state: ReceptionState,
  table: RestaurantTable,
  activeFloorId: FloorId,
): { eligible: true } | { eligible: false; reason: string } {
  if (table.isActive === false) {
    return {
      eligible: false,
      reason: `${table.number} is currently deactivated.`,
    };
  }
  if (table.floorId !== activeFloorId) {
    return {
      eligible: false,
      reason: "Tables from different floors cannot be combined.",
    };
  }
  if (table.combinedGroupId) {
    return {
      eligible: false,
      reason: "Already part of a combined group.",
    };
  }
  if (table.status !== "available") {
    return {
      eligible: false,
      reason: `Table ${table.number} is currently ${table.status}.`,
    };
  }
  if (table.activeOrderId) {
    return {
      eligible: false,
      reason: `Table ${table.number} has an active order.`,
    };
  }
  if (
    table.reservationId ||
    state.reservations.some(
      (r) => r.tableId === table.id && r.status === "confirmed",
    )
  ) {
    return {
      eligible: false,
      reason: `Table ${table.number} has an active reservation.`,
    };
  }
  return { eligible: true };
}

/**
 * Validates all business rules for combining two or more tables on the same floor.
 */
export function validateCombineTables(
  state: ReceptionState,
  input: { floorId: FloorId; tableIds: readonly string[] },
): DomainResult<{
  selectedTables: RestaurantTable[];
  totalCapacity: number;
}> {
  const uniqueIds = Array.from(new Set(input.tableIds));
  if (uniqueIds.length !== input.tableIds.length) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      reason: "Duplicate tables cannot be included in a combination.",
    };
  }

  if (uniqueIds.length < 2) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      reason: "Select at least two tables on the same floor to combine.",
    };
  }

  const floorExists = state.floors.some((f) => f.id === input.floorId);
  if (!floorExists) {
    return {
      ok: false,
      code: "NOT_FOUND",
      reason: "Selected floor does not exist.",
    };
  }

  const tableMap = new Map(state.tables.map((t) => [t.id, t]));
  const selectedTables: RestaurantTable[] = [];

  for (const tableId of uniqueIds) {
    const table = tableMap.get(tableId);
    if (!table) {
      return {
        ok: false,
        code: "NOT_FOUND",
        reason: `Table "${tableId}" was not found.`,
      };
    }

    if (table.floorId !== input.floorId) {
      return {
        ok: false,
        code: "CROSS_FLOOR_FORBIDDEN",
        reason: `Table ${table.number} is on a different floor. Only same-floor tables can be combined.`,
      };
    }

    if (table.isActive === false) {
      return {
        ok: false,
        code: "TABLE_UNAVAILABLE",
        reason: `${table.number} is currently deactivated.`,
      };
    }
    if (table.combinedGroupId) {
      return {
        ok: false,
        code: "ALREADY_COMBINED",
        reason: `Table ${table.number} already belongs to a combined group.`,
      };
    }

    const eligibility = getTableCombineEligibility(state, table, input.floorId);
    if (!eligibility.eligible) {
      return {
        ok: false,
        code: "TABLE_UNAVAILABLE",
        reason: eligibility.reason,
      };
    }

    selectedTables.push(table);
  }

  // Prevent duplicate group with the exact same table set
  const sortedTargetKey = [...uniqueIds].sort().join("|");
  const duplicateGroup = state.combinedGroups.find(
    (g) => [...g.tableIds].sort().join("|") === sortedTargetKey,
  );
  if (duplicateGroup) {
    return {
      ok: false,
      code: "DUPLICATE_GROUP",
      reason: `A combined group (${duplicateGroup.label}) already exists for these tables.`,
    };
  }

  const totalCapacity = calculateCombinedCapacity(selectedTables, uniqueIds);

  return {
    ok: true,
    selectedTables,
    totalCapacity,
  };
}

/**
 * Combines 2+ compatible same-floor tables into a traceable seating group.
 */
export function combineTables(
  state: ReceptionState,
  input: {
    floorId: FloorId;
    tableIds: readonly string[];
    note?: string;
    actor?: string;
  },
  now: number = Date.now(),
): DomainResult<{ state: ReceptionState; group: CombinedTableGroup }> {
  const validation = validateCombineTables(state, input);
  if (!validation.ok) {
    return validation;
  }

  const { selectedTables, totalCapacity } = validation;
  const actor = input.actor?.trim() || "Reception Desk";
  const groupId = makeId("group", now);
  const tableNumbers = selectedTables.map((t) => t.number).join(" + ");
  const label = tableNumbers;

  const group: CombinedTableGroup = {
    id: groupId,
    label,
    floorId: input.floorId,
    tableIds: selectedTables.map((t) => t.id),
    totalCapacity,
    status: "available",
    createdAt: now,
    isTemporary: true,
    expiresAt: now + TEMPORARY_COMBINE_TTL_MS,
    note: input.note?.trim() || undefined,
  };

  const selectedSet = new Set(group.tableIds);
  const nextTables = state.tables.map((table) => {
    if (!selectedSet.has(table.id)) {
      return table;
    }
    return appendHistory(
      {
        ...table,
        combinedGroupId: groupId,
      },
      {
        timestamp: now,
        action: "Combined",
        detail: `Joined ${label} (${tableNumbers}) · ${totalCapacity} seats total`,
        actor,
      },
    );
  });

  const nextNotifications = addNotification(state.notifications, {
    type: "info",
    title: `Tables Combined (${label})`,
    message: `${tableNumbers} combined into ${totalCapacity}-seat group.`,
    createdAt: now,
    targetTableId: selectedTables[0]?.id,
  });

  return {
    ok: true,
    group,
    state: {
      ...state,
      tables: nextTables,
      combinedGroups: [...state.combinedGroups, group],
      notifications: nextNotifications,
      updatedAt: now,
    },
  };
}

/**
 * Verifies whether a combined group can be safely split back into individual tables.
 */
export function validateSplitGroup(
  state: ReceptionState,
  groupId: string,
): DomainResult<{ group: CombinedTableGroup }> {
  const group = state.combinedGroups.find((g) => g.id === groupId);
  if (!group) {
    return {
      ok: false,
      code: "NOT_FOUND",
      reason: "Combined table group was not found.",
    };
  }

  const memberTables = state.tables.filter((t) =>
    group.tableIds.includes(t.id),
  );

  const hasActiveOrder =
    Boolean(group.activeOrderId) ||
    memberTables.some((t) => Boolean(t.activeOrderId)) ||
    state.orders.some(
      (o) =>
        o.status !== "served" &&
        (o.combinedGroupId === group.id ||
          (o.tableId ? group.tableIds.includes(o.tableId) : false)),
    );

  if (hasActiveOrder) {
    return {
      ok: false,
      code: "UNSAFE_SPLIT",
      reason: `Cannot split ${group.label} while an active order is in progress. Complete or move the order first.`,
    };
  }

  const isSeatedOrPreparing =
    group.status === "occupied" ||
    group.status === "preparing" ||
    Boolean(group.seatedAt) ||
    Boolean(group.guestName) ||
    memberTables.some(
      (t) =>
        t.status === "occupied" ||
        t.status === "preparing" ||
        Boolean(t.seatedAt),
    );

  if (isSeatedOrPreparing) {
    return {
      ok: false,
      code: "UNSAFE_SPLIT",
      reason: `Cannot split ${group.label} while guests are seated. Clear or move the party first.`,
    };
  }

  const hasReservation =
    group.status === "reserved" ||
    Boolean(group.reservationId) ||
    state.reservations.some(
      (r) =>
        r.status === "confirmed" &&
        (r.combinedGroupId === group.id ||
          (r.tableId ? group.tableIds.includes(r.tableId) : false)),
    );

  if (hasReservation) {
    return {
      ok: false,
      code: "UNSAFE_SPLIT",
      reason: `Cannot split ${group.label} while a reservation is assigned. Cancel or reassign the reservation first.`,
    };
  }

  if (group.status === "cleaning") {
    return {
      ok: false,
      code: "UNSAFE_SPLIT",
      reason: `Mark ${group.label} as available after cleaning before splitting.`,
    };
  }

  return { ok: true, group };
}

/**
 * Splits an idle combined group back into its original individual tables.
 */
export function splitCombinedGroup(
  state: ReceptionState,
  groupId: string,
  actor: string = "Reception Desk",
  now: number = Date.now(),
): DomainResult<{ state: ReceptionState; releasedTableIds: string[] }> {
  const validation = validateSplitGroup(state, groupId);
  if (!validation.ok) {
    return validation;
  }

  const { group } = validation;
  const memberSet = new Set(group.tableIds);

  const nextTables = state.tables.map((table) => {
    if (!memberSet.has(table.id)) {
      return table;
    }
    return appendHistory(
      {
        ...table,
        combinedGroupId: undefined,
      },
      {
        timestamp: now,
        action: "Split Group",
        detail: `Released from ${group.label} back to standalone ${table.capacity}-seat table`,
        actor,
      },
    );
  });

  const nextNotifications = addNotification(state.notifications, {
    type: "info",
    title: `Group Split (${group.label})`,
    message: `Tables restored to individual seating.`,
    createdAt: now,
    targetTableId: group.tableIds[0],
  });

  return {
    ok: true,
    releasedTableIds: [...group.tableIds],
    state: {
      ...state,
      tables: nextTables,
      combinedGroups: state.combinedGroups.filter((g) => g.id !== groupId),
      notifications: nextNotifications,
      updatedAt: now,
    },
  };
}

/**
 * Automatically splits any temporary unassigned combined groups whose 2-minute window has elapsed.
 */
export function purgeExpiredTemporaryGroups(
  state: ReceptionState,
  now: number = Date.now(),
): { state: ReceptionState; expiredLabels: string[] } {
  const expiredGroups = state.combinedGroups.filter(
    (g) =>
      g.isTemporary === true &&
      g.expiresAt !== undefined &&
      now >= g.expiresAt &&
      g.status === "available" &&
      !g.seatedAt &&
      !g.activeOrderId,
  );

  if (expiredGroups.length === 0) {
    return { state, expiredLabels: [] };
  }

  const expiredIds = new Set(expiredGroups.map((g) => g.id));
  const releasedTableIds = new Set(expiredGroups.flatMap((g) => g.tableIds));
  const expiredLabels = expiredGroups.map((g) => g.label);

  const nextTables = state.tables.map((table) => {
    if (!releasedTableIds.has(table.id)) {
      return table;
    }
    const group = expiredGroups.find((g) => g.tableIds.includes(table.id));
    return appendHistory(
      {
        ...table,
        combinedGroupId: undefined,
        status: "available",
      },
      {
        timestamp: now,
        action: "Combination Expired",
        detail: `Temporary group ${group?.label ?? ""} expired after 2 minutes without assignment`,
        actor: "System Timer",
      },
    );
  });

  let nextNotifications = state.notifications;
  for (const group of expiredGroups) {
    nextNotifications = addNotification(nextNotifications, {
      type: "warning",
      title: `Temporary Combination Expired`,
      message: `${group.label} expired after 2 minutes without assignment. Tables returned to Available.`,
      createdAt: now,
      targetTableId: group.tableIds[0],
    });
  }

  return {
    expiredLabels,
    state: {
      ...state,
      tables: nextTables,
      combinedGroups: state.combinedGroups.filter((g) => !expiredIds.has(g.id)),
      notifications: nextNotifications,
      updatedAt: now,
    },
  };
}

/**
 * Seats a walk-in or waitlist party at an available table or combined group.
 * Always allocates the full table/group capacity.
 */
export function seatGuests(
  state: ReceptionState,
  input: {
    targetType: "table" | "group";
    targetId: string;
    guestName?: string;
    partySize?: number;
    waitlistId?: string;
    actor?: string;
  },
  now: number = Date.now(),
): DomainResult<{ state: ReceptionState }> {
  const guestName = input.guestName?.trim() || "Assigned Party";

  const actor = input.actor?.trim() || "Reception Desk";

  if (input.targetType === "group") {
    const group = state.combinedGroups.find((g) => g.id === input.targetId);
    if (!group) {
      return {
        ok: false,
        code: "NOT_FOUND",
        reason: "Combined group not found.",
      };
    }
    if (
      group.isTemporary &&
      group.expiresAt !== undefined &&
      now >= group.expiresAt
    ) {
      return {
        ok: false,
        code: "INVALID_STATE",
        reason: `Temporary combination ${group.label} expired after 2 minutes without assignment.`,
      };
    }
    if (group.status !== "available" && group.status !== "reserved") {
      return {
        ok: false,
        code: "TABLE_UNAVAILABLE",
        reason: `${group.label} is currently ${group.status}.`,
      };
    }

    const assignedCapacity = group.totalCapacity;
    if (
      input.partySize !== undefined &&
      input.partySize > group.totalCapacity
    ) {
      return {
        ok: false,
        code: "INVALID_INPUT",
        reason: `Party of ${input.partySize} exceeds ${group.label} capacity (${group.totalCapacity}).`,
      };
    }

    const memberSet = new Set(group.tableIds);
    const nextTables = state.tables.map((t) =>
      memberSet.has(t.id)
        ? appendHistory(
            {
              ...t,
              status: "occupied",
              seatedAt: now,
              guestName,
              partySize: assignedCapacity,
            },
            {
              timestamp: now,
              action: "Assigned",
              detail: `Assigned ${guestName} to ${group.label} (full capacity: ${assignedCapacity} seats)`,
              actor,
            },
          )
        : t,
    );

    const nextGroups = state.combinedGroups.map((g) =>
      g.id === group.id
        ? {
            ...g,
            isTemporary: false,
            expiresAt: undefined,
            status: "occupied" as const,
            seatedAt: now,
            guestName,
            partySize: assignedCapacity,
          }
        : g,
    );

    const nextWaitlist = input.waitlistId
      ? state.waitlist.filter((w) => w.id !== input.waitlistId)
      : state.waitlist;

    return {
      ok: true,
      state: {
        ...state,
        tables: nextTables,
        combinedGroups: nextGroups,
        waitlist: nextWaitlist,
        notifications: addNotification(state.notifications, {
          type: "success",
          title: `Group Assigned (${group.label})`,
          message: `${guestName} assigned to ${group.label} (${assignedCapacity} seats).`,
          createdAt: now,
          targetTableId: group.tableIds[0],
        }),
        updatedAt: now,
      },
    };
  }

  const table = state.tables.find((t) => t.id === input.targetId);
  if (!table) {
    return { ok: false, code: "NOT_FOUND", reason: "Table not found." };
  }
  if (table.isActive === false) {
    return {
      ok: false,
      code: "TABLE_UNAVAILABLE",
      reason: `${table.number} is currently deactivated.`,
    };
  }
  if (table.combinedGroupId) {
    return {
      ok: false,
      code: "INVALID_STATE",
      reason: `${table.number} is part of a combined group. Assign the group instead.`,
    };
  }
  if (table.status !== "available" && table.status !== "reserved") {
    return {
      ok: false,
      code: "TABLE_UNAVAILABLE",
      reason: `${table.number} is currently ${table.status}.`,
    };
  }

  const assignedCapacity = table.capacity;
  if (input.partySize !== undefined && input.partySize > table.capacity) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      reason: `Party of ${input.partySize} exceeds ${table.number} capacity (${table.capacity}). Combine tables to seat larger groups.`,
    };
  }

  const nextTables = state.tables.map((t) =>
    t.id === table.id
      ? appendHistory(
          {
            ...t,
            status: "occupied",
            seatedAt: now,
            guestName,
            partySize: assignedCapacity,
            reservationId: undefined,
          },
          {
            timestamp: now,
            action: "Assigned",
            detail: `Assigned ${guestName} (full table capacity: ${assignedCapacity} seats)`,
            actor,
          },
        )
      : t,
  );

  const nextReservations = table.reservationId
    ? state.reservations.map((r) =>
        r.id === table.reservationId ? { ...r, status: "seated" as const } : r,
      )
    : state.reservations;

  const nextWaitlist = input.waitlistId
    ? state.waitlist.filter((w) => w.id !== input.waitlistId)
    : state.waitlist;

  return {
    ok: true,
    state: {
      ...state,
      tables: nextTables,
      reservations: nextReservations,
      waitlist: nextWaitlist,
      notifications: addNotification(state.notifications, {
        type: "success",
        title: `Table Assigned (${table.number})`,
        message: `${guestName} assigned to ${table.number} (${assignedCapacity} seats).`,
        createdAt: now,
        targetTableId: table.id,
      }),
      updatedAt: now,
    },
  };
}

/**
 * Assigns a reservation to an available table or combined group.
 */
export function assignReservation(
  state: ReceptionState,
  input: {
    targetType: "table" | "group";
    targetId: string;
    guestName: string;
    partySize: number;
    timeLabel: string;
    phone?: string;
    notes?: string;
    actor?: string;
  },
  now: number = Date.now(),
): DomainResult<{ state: ReceptionState }> {
  const guestName = input.guestName.trim();
  const timeLabel = input.timeLabel.trim();
  if (!guestName || !timeLabel || input.partySize < 1) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      reason: "Guest name, party size, and reservation time are required.",
    };
  }

  const actor = input.actor?.trim() || "Reception Desk";
  const reservationId = makeId("res", now);

  if (input.targetType === "group") {
    const group = state.combinedGroups.find((g) => g.id === input.targetId);
    if (!group) {
      return {
        ok: false,
        code: "NOT_FOUND",
        reason: "Combined group not found.",
      };
    }
    if (group.status !== "available") {
      return {
        ok: false,
        code: "TABLE_UNAVAILABLE",
        reason: `${group.label} must be available to assign a reservation.`,
      };
    }
    if (input.partySize > group.totalCapacity) {
      return {
        ok: false,
        code: "INVALID_INPUT",
        reason: `Party of ${input.partySize} exceeds ${group.label} capacity (${group.totalCapacity}).`,
      };
    }

    const reservation: Reservation = {
      id: reservationId,
      floorId: group.floorId,
      combinedGroupId: group.id,
      guestName,
      partySize: input.partySize,
      timeLabel,
      phone: input.phone?.trim() || "—",
      status: "confirmed",
      notes: input.notes?.trim() || undefined,
    };

    const memberSet = new Set(group.tableIds);
    return {
      ok: true,
      state: {
        ...state,
        tables: state.tables.map((t) =>
          memberSet.has(t.id)
            ? appendHistory(
                { ...t, status: "reserved", reservationId },
                {
                  timestamp: now,
                  action: "Reserved",
                  detail: `Reserved for ${guestName} (${input.partySize}) at ${timeLabel}`,
                  actor,
                },
              )
            : t,
        ),
        combinedGroups: state.combinedGroups.map((g) =>
          g.id === group.id
            ? {
                ...g,
                status: "reserved",
                reservationId,
                guestName,
                partySize: input.partySize,
              }
            : g,
        ),
        reservations: [reservation, ...state.reservations],
        notifications: addNotification(state.notifications, {
          type: "info",
          title: `Reservation Assigned (${group.label})`,
          message: `${guestName} · ${input.partySize} guests at ${timeLabel}.`,
          createdAt: now,
          targetTableId: group.tableIds[0],
        }),
        updatedAt: now,
      },
    };
  }

  const table = state.tables.find((t) => t.id === input.targetId);
  if (!table) {
    return { ok: false, code: "NOT_FOUND", reason: "Table not found." };
  }
  if (table.status !== "available") {
    return {
      ok: false,
      code: "TABLE_UNAVAILABLE",
      reason: `Table ${table.number} is currently ${table.status}.`,
    };
  }
  if (input.partySize > table.capacity) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      reason: `Party of ${input.partySize} exceeds Table ${table.number} capacity (${table.capacity}).`,
    };
  }

  const reservation: Reservation = {
    id: reservationId,
    floorId: table.floorId,
    tableId: table.id,
    guestName,
    partySize: input.partySize,
    timeLabel,
    phone: input.phone?.trim() || "—",
    status: "confirmed",
    notes: input.notes?.trim() || undefined,
  };

  return {
    ok: true,
    state: {
      ...state,
      tables: state.tables.map((t) =>
        t.id === table.id
          ? appendHistory(
              { ...t, status: "reserved", reservationId },
              {
                timestamp: now,
                action: "Reserved",
                detail: `Reserved for ${guestName} (${input.partySize}) at ${timeLabel}`,
                actor,
              },
            )
          : t,
      ),
      reservations: [reservation, ...state.reservations],
      notifications: addNotification(state.notifications, {
        type: "info",
        title: `Reservation Assigned (${table.number})`,
        message: `${guestName} · ${input.partySize} guests at ${timeLabel}.`,
        createdAt: now,
        targetTableId: table.id,
      }),
      updatedAt: now,
    },
  };
}

/**
 * Moves a seated party (and active order) from an occupied table to another available table.
 */
export function movePartyToTable(
  state: ReceptionState,
  input: {
    sourceTableId: string;
    destinationTableId: string;
    actor?: string;
  },
  now: number = Date.now(),
): DomainResult<{ state: ReceptionState }> {
  if (input.sourceTableId === input.destinationTableId) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      reason: "Select a different destination table.",
    };
  }

  const source = state.tables.find((t) => t.id === input.sourceTableId);
  const dest = state.tables.find((t) => t.id === input.destinationTableId);
  if (!source || !dest) {
    return {
      ok: false,
      code: "NOT_FOUND",
      reason: "Source or destination table not found.",
    };
  }

  if (source.combinedGroupId || dest.combinedGroupId) {
    return {
      ok: false,
      code: "INVALID_STATE",
      reason: "Standalone table move only supports uncombined tables.",
    };
  }

  if (source.status !== "occupied" && source.status !== "preparing") {
    return {
      ok: false,
      code: "INVALID_STATE",
      reason: `Table ${source.number} has no seated party to move.`,
    };
  }

  if (dest.status !== "available") {
    return {
      ok: false,
      code: "TABLE_UNAVAILABLE",
      reason: `Destination Table ${dest.number} is ${dest.status}.`,
    };
  }

  if ((source.partySize ?? 1) > dest.capacity) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      reason: `Party of ${source.partySize} exceeds Table ${dest.number} capacity (${dest.capacity}).`,
    };
  }

  const actor = input.actor?.trim() || "Reception Desk";
  const movedStatus = source.status;

  const nextTables = state.tables.map((t) => {
    if (t.id === source.id) {
      return appendHistory(
        {
          ...t,
          status: "cleaning",
          seatedAt: undefined,
          guestName: undefined,
          partySize: undefined,
          activeOrderId: undefined,
        },
        {
          timestamp: now,
          action: "Moved Out",
          detail: `Party moved to Table ${dest.number}`,
          actor,
        },
      );
    }
    if (t.id === dest.id) {
      return appendHistory(
        {
          ...t,
          status: movedStatus,
          seatedAt: source.seatedAt ?? now,
          guestName: source.guestName,
          partySize: source.partySize,
          activeOrderId: source.activeOrderId,
        },
        {
          timestamp: now,
          action: "Moved In",
          detail: `Party moved from Table ${source.number} (${source.guestName ?? "Guest"})`,
          actor,
        },
      );
    }
    return t;
  });

  const nextOrders = source.activeOrderId
    ? state.orders.map((o) =>
        o.id === source.activeOrderId
          ? {
              ...o,
              tableId: dest.id,
              floorId: dest.floorId,
              tableLabel: dest.number,
            }
          : o,
      )
    : state.orders;

  return {
    ok: true,
    state: {
      ...state,
      tables: nextTables,
      orders: nextOrders,
      notifications: addNotification(state.notifications, {
        type: "info",
        title: `Party Moved (${source.number} → ${dest.number})`,
        message: `${source.guestName ?? "Guests"} relocated to ${dest.number}.`,
        createdAt: now,
        targetTableId: dest.id,
      }),
      updatedAt: now,
    },
  };
}

/**
 * Adds an order item to an occupied/preparing table or combined group (creating an order if none exists).
 */
export function addOrderItem(
  state: ReceptionState,
  input: {
    targetType: "table" | "group";
    targetId: string;
    itemName: string;
    qty: number;
    price: number;
    actor?: string;
  },
  now: number = Date.now(),
): DomainResult<{ state: ReceptionState }> {
  const itemName = input.itemName.trim();
  if (!itemName || input.qty < 1 || input.price <= 0) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      reason: "Provide a valid item name, quantity, and price.",
    };
  }

  const matchedMenuItem = state.menuItems.find(
    (m) => m.name.trim().toLowerCase() === itemName.toLowerCase(),
  );
  if (matchedMenuItem && !matchedMenuItem.isAvailable) {
    return {
      ok: false,
      code: "INVALID_STATE",
      reason: `"${matchedMenuItem.name}" is currently marked unavailable by Admin.`,
    };
  }

  const actor = input.actor?.trim() || "Reception Desk";
  const newItem = {
    id: makeId("item", now),
    name: itemName,
    qty: input.qty,
    price: input.price,
  };

  let existingOrderId: string | undefined;
  let floorId: FloorId;
  let tableLabel: string;
  let customerName = "Walk-In Guest";

  if (input.targetType === "group") {
    const group = state.combinedGroups.find((g) => g.id === input.targetId);
    if (!group) {
      return { ok: false, code: "NOT_FOUND", reason: "Group not found." };
    }
    if (group.status !== "occupied" && group.status !== "preparing") {
      return {
        ok: false,
        code: "INVALID_STATE",
        reason: `Seat guests at ${group.label} before adding items.`,
      };
    }
    existingOrderId = group.activeOrderId;
    floorId = group.floorId;
    tableLabel = group.label;
    customerName = group.guestName ?? group.label;
  } else {
    const table = state.tables.find((t) => t.id === input.targetId);
    if (!table) {
      return { ok: false, code: "NOT_FOUND", reason: "Table not found." };
    }
    if (table.status !== "occupied" && table.status !== "preparing") {
      return {
        ok: false,
        code: "INVALID_STATE",
        reason: `Seat guests at Table ${table.number} before adding items.`,
      };
    }
    existingOrderId = table.activeOrderId;
    floorId = table.floorId;
    tableLabel = table.number;
    customerName = table.guestName ?? `Table ${table.number}`;
  }

  let nextOrders: ReceptionOrder[];
  let resolvedOrderId = existingOrderId;

  if (existingOrderId) {
    nextOrders = state.orders.map((o) => {
      if (o.id !== existingOrderId) return o;
      const items = [...o.items, newItem];
      const totals = computeOrderTotals({ ...o, items });
      return {
        ...o,
        items,
        subtotalAmount: totals.subtotal,
        taxRate: totals.taxRate,
        discountAmount: totals.discountAmount,
        totalAmount: totals.finalTotal,
        status: "preparing",
        kitchenStatus: "queued",
      };
    });
  } else {
    resolvedOrderId = makeId("ord", now);
    const nextOrderNumber = `#${1040 + state.orders.length + 1}`;
    const subtotal = newItem.qty * newItem.price;
    const totalAmount = Number((subtotal * (1 + DEFAULT_TAX_RATE)).toFixed(2));
    const createdOrder: ReceptionOrder = {
      id: resolvedOrderId,
      orderNumber: nextOrderNumber,
      type: "dine-in",
      floorId,
      tableId: input.targetType === "table" ? input.targetId : undefined,
      combinedGroupId:
        input.targetType === "group" ? input.targetId : undefined,
      tableLabel,
      customerName,
      items: [newItem],
      status: "preparing",
      kitchenStatus: "queued",
      createdAt: now,
      subtotalAmount: subtotal,
      taxRate: DEFAULT_TAX_RATE,
      discountAmount: 0,
      totalAmount,
    };
    nextOrders = [createdOrder, ...state.orders];
  }

  const nextTables = state.tables.map((t) => {
    const matches =
      input.targetType === "group"
        ? t.combinedGroupId === input.targetId
        : t.id === input.targetId;
    if (!matches) return t;
    return appendHistory(
      { ...t, status: "preparing", activeOrderId: resolvedOrderId },
      {
        timestamp: now,
        action: "Order Updated",
        detail: `Added ${input.qty}× ${itemName}`,
        actor,
      },
    );
  });

  const nextGroups = state.combinedGroups.map((g) =>
    input.targetType === "group" && g.id === input.targetId
      ? { ...g, status: "preparing" as const, activeOrderId: resolvedOrderId }
      : g,
  );

  return {
    ok: true,
    state: {
      ...state,
      tables: nextTables,
      combinedGroups: nextGroups,
      orders: nextOrders,
      updatedAt: now,
    },
  };
}

/**
 * Returns an unpaid/pending bill blocking table or group release, or null if safe to release.
 * Only orders with `paid === true` are considered settled.
 */
export function getBlockingBillForRelease(
  state: ReceptionState,
  targetType: "table" | "group",
  targetId: string,
): ReceptionOrder | null {
  if (targetType === "group") {
    const group = state.combinedGroups.find((g) => g.id === targetId);
    if (!group) return null;

    if (group.activeOrderId) {
      const active = state.orders.find((o) => o.id === group.activeOrderId);
      if (active && active.paid !== true) {
        return active;
      }
    }

    const memberSet = new Set(group.tableIds);
    const unpaid = state.orders.find(
      (o) =>
        o.paid !== true &&
        o.items.length > 0 &&
        (o.combinedGroupId === group.id ||
          (o.tableId ? memberSet.has(o.tableId) : false)),
    );
    return unpaid ?? null;
  }

  const table = state.tables.find((t) => t.id === targetId);
  if (!table) return null;

  if (table.activeOrderId) {
    const active = state.orders.find((o) => o.id === table.activeOrderId);
    if (active && active.paid !== true) {
      return active;
    }
  }

  const unpaid = state.orders.find(
    (o) => o.paid !== true && o.items.length > 0 && o.tableId === table.id,
  );
  return unpaid ?? null;
}

/**
 * Transitions a table or combined group to "cleaning" or "available".
 */
export function setTableStatus(
  state: ReceptionState,
  input: {
    targetType: "table" | "group";
    targetId: string;
    nextStatus: "cleaning" | "available";
    actor?: string;
  },
  now: number = Date.now(),
): DomainResult<{ state: ReceptionState }> {
  const actor = input.actor?.trim() || "Reception Desk";

  const blockingBill = getBlockingBillForRelease(
    state,
    input.targetType,
    input.targetId,
  );
  if (blockingBill) {
    return {
      ok: false,
      code: "INVALID_STATE",
      reason: `Cannot release while bill ${blockingBill.orderNumber} is unpaid. Settle payment first.`,
    };
  }

  if (input.targetType === "group") {
    const group = state.combinedGroups.find((g) => g.id === input.targetId);
    if (!group) {
      return { ok: false, code: "NOT_FOUND", reason: "Group not found." };
    }
    const memberSet = new Set(group.tableIds);

    const nextOrders =
      input.nextStatus === "cleaning" || input.nextStatus === "available"
        ? state.orders.map((o) =>
            o.combinedGroupId === group.id
              ? { ...o, status: "served" as const }
              : o,
          )
        : state.orders;

    const nextReservations =
      group.reservationId && input.nextStatus === "available"
        ? state.reservations.map((r) =>
            r.id === group.reservationId
              ? { ...r, status: "cancelled" as const }
              : r,
          )
        : state.reservations;

    return {
      ok: true,
      state: {
        ...state,
        tables: state.tables.map((t) =>
          memberSet.has(t.id)
            ? appendHistory(
                {
                  ...t,
                  status: input.nextStatus,
                  seatedAt: undefined,
                  guestName: undefined,
                  partySize: undefined,
                  activeOrderId: undefined,
                  reservationId: undefined,
                },
                {
                  timestamp: now,
                  action:
                    input.nextStatus === "cleaning"
                      ? "Marked Cleaning"
                      : "Marked Available",
                  detail: `${group.label} status changed to ${input.nextStatus}`,
                  actor,
                },
              )
            : t,
        ),
        combinedGroups: state.combinedGroups.map((g) =>
          g.id === group.id
            ? {
                ...g,
                status: input.nextStatus,
                seatedAt: undefined,
                guestName: undefined,
                partySize: undefined,
                activeOrderId: undefined,
                reservationId: undefined,
              }
            : g,
        ),
        orders: nextOrders,
        reservations: nextReservations,
        updatedAt: now,
      },
    };
  }

  const table = state.tables.find((t) => t.id === input.targetId);
  if (!table) {
    return { ok: false, code: "NOT_FOUND", reason: "Table not found." };
  }

  const nextOrders = state.orders.map((o) =>
    o.tableId === table.id ? { ...o, status: "served" as const } : o,
  );
  const nextReservations =
    table.reservationId && input.nextStatus === "available"
      ? state.reservations.map((r) =>
          r.id === table.reservationId
            ? { ...r, status: "cancelled" as const }
            : r,
        )
      : state.reservations;

  return {
    ok: true,
    state: {
      ...state,
      tables: state.tables.map((t) =>
        t.id === table.id
          ? appendHistory(
              {
                ...t,
                status: input.nextStatus,
                seatedAt: undefined,
                guestName: undefined,
                partySize: undefined,
                activeOrderId: undefined,
                reservationId: undefined,
              },
              {
                timestamp: now,
                action:
                  input.nextStatus === "cleaning"
                    ? "Marked Cleaning"
                    : "Marked Available",
                detail: `Table ${table.number} marked ${input.nextStatus}`,
                actor,
              },
            )
          : t,
      ),
      orders: nextOrders,
      reservations: nextReservations,
      updatedAt: now,
    },
  };
}

/**
 * Advances an order's preparation status (preparing -> ready -> served).
 */
export function advanceOrderStatus(
  state: ReceptionState,
  orderId: string,
  now: number = Date.now(),
): DomainResult<{ state: ReceptionState }> {
  const order = state.orders.find((o) => o.id === orderId);
  if (!order) {
    return { ok: false, code: "NOT_FOUND", reason: "Order not found." };
  }

  const nextStatusMap: Record<OrderPrepStatus, OrderPrepStatus> = {
    preparing: "ready",
    ready: "served",
    served: "served",
  };
  const nextStatus = nextStatusMap[order.status];

  const nextOrders = state.orders.map((o) =>
    o.id === orderId ? { ...o, status: nextStatus } : o,
  );

  // When a dine-in order is served, transition preparing table back to occupied
  const nextTables =
    order.type === "dine-in" && nextStatus === "served"
      ? state.tables.map((t) => {
          const matches =
            (order.tableId && t.id === order.tableId) ||
            (order.combinedGroupId &&
              t.combinedGroupId === order.combinedGroupId);
          return matches && t.status === "preparing"
            ? { ...t, status: "occupied" as const }
            : t;
        })
      : state.tables;

  const nextGroups =
    order.type === "dine-in" && nextStatus === "served" && order.combinedGroupId
      ? state.combinedGroups.map((g) =>
          g.id === order.combinedGroupId && g.status === "preparing"
            ? { ...g, status: "occupied" as const }
            : g,
        )
      : state.combinedGroups;

  const nextNotifications =
    nextStatus === "ready"
      ? addNotification(state.notifications, {
          type: "warning",
          title: `Order ${order.orderNumber} Ready`,
          message: `${order.tableLabel} · ${order.customerName} is ready for pickup/pass.`,
          createdAt: now,
          targetTableId: order.tableId,
        })
      : state.notifications;

  return {
    ok: true,
    state: {
      ...state,
      orders: nextOrders,
      tables: nextTables,
      combinedGroups: nextGroups,
      notifications: nextNotifications,
      updatedAt: now,
    },
  };
}

/**
 * Creates a new takeaway order from reception.
 */
export function createTakeawayOrder(
  state: ReceptionState,
  input: { customerName: string; itemName: string; qty: number; price: number },
  now: number = Date.now(),
): DomainResult<{ state: ReceptionState }> {
  const customerName = input.customerName.trim();
  const itemName = input.itemName.trim();
  if (!customerName || !itemName || input.qty < 1 || input.price <= 0) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      reason: "Provide customer name, item, quantity, and price.",
    };
  }

  const order: ReceptionOrder = {
    id: makeId("ord", now),
    orderNumber: `#${1040 + state.orders.length + 1}`,
    type: "takeaway",
    tableLabel: "Takeaway",
    customerName,
    items: [
      {
        id: makeId("item", now),
        name: itemName,
        qty: input.qty,
        price: input.price,
      },
    ],
    status: "preparing",
    kitchenStatus: "queued",
    createdAt: now,
    totalAmount: input.qty * input.price,
  };

  return {
    ok: true,
    state: {
      ...state,
      orders: [order, ...state.orders],
      notifications: addNotification(state.notifications, {
        type: "info",
        title: `Takeaway ${order.orderNumber}`,
        message: `${customerName} · ${input.qty}× ${itemName}`,
        createdAt: now,
      }),
      updatedAt: now,
    },
  };
}

export const DEFAULT_TAX_RATE = 0.085;

export function computeOrderTotals(order: ReceptionOrder): {
  subtotal: number;
  taxRate: number;
  taxAmount: number;
  discountAmount: number;
  finalTotal: number;
} {
  const subtotal = order.items.reduce(
    (sum, item) => sum + item.qty * item.price,
    0,
  );
  const taxRate = order.taxRate ?? DEFAULT_TAX_RATE;
  const discountAmount = Math.min(
    subtotal,
    Math.max(0, order.discountAmount ?? 0),
  );
  const taxable = Math.max(0, subtotal - discountAmount);
  const taxAmount = Number((taxable * taxRate).toFixed(2));
  const finalTotal = Number((taxable + taxAmount).toFixed(2));
  return { subtotal, taxRate, taxAmount, discountAmount, finalTotal };
}

/**
 * Returns all unpaid orders belonging to the target table or combined group's
 * current active dining session, sorted chronologically.
 */
export function getTargetSessionOrders(
  state: ReceptionState,
  target: { type: "table" | "group"; id: string },
): ReceptionOrder[] {
  const isGroup = target.type === "group";
  const group = isGroup
    ? state.combinedGroups.find((g) => g.id === target.id)
    : undefined;
  const table = !isGroup
    ? state.tables.find((t) => t.id === target.id)
    : undefined;

  if (!group && !table) return [];

  const activeSessionId = group
    ? group.activeSessionId
    : table!.activeSessionId;
  const activeOrderId = group ? group.activeOrderId : table!.activeOrderId;

  let matched: ReceptionOrder[];
  if (activeSessionId) {
    matched = state.orders.filter(
      (o) => o.sessionId === activeSessionId && !o.paid,
    );
    if (matched.length === 0) {
      matched = state.orders.filter((o) => o.sessionId === activeSessionId);
    }
  } else {
    const memberIds = group ? new Set(group.tableIds) : null;
    matched = state.orders.filter((o) => {
      if (o.paid) return false;
      if (activeOrderId && o.id === activeOrderId) return true;
      if (isGroup) {
        return (
          o.combinedGroupId === group!.id ||
          (o.tableId !== undefined && memberIds!.has(o.tableId))
        );
      }
      return o.tableId === table!.id;
    });
  }

  return [...matched].sort((a, b) => a.createdAt - b.createdAt);
}

/**
 * Combines items across multiple session orders, merging quantities for
 * identical item names with the same unit rate.
 */
export function mergeSessionOrderItems(
  orders: ReceptionOrder[],
): ReceptionOrder["items"] {
  const merged = new Map<string, ReceptionOrder["items"][number]>();
  for (const order of orders) {
    for (const item of order.items) {
      const key = `${item.name}\u0000${item.price}`;
      const existing = merged.get(key);
      if (existing) {
        existing.qty += item.qty;
      } else {
        merged.set(key, { ...item });
      }
    }
  }
  return Array.from(merged.values());
}

/**
 * Removes an item from an unpaid order (where permitted).
 */
export function removeOrderItem(
  state: ReceptionState,
  input: { orderId: string; itemId: string },
  now: number = Date.now(),
): DomainResult<{ state: ReceptionState }> {
  const order = state.orders.find((o) => o.id === input.orderId);
  if (!order) {
    return { ok: false, code: "NOT_FOUND", reason: "Order not found." };
  }
  if (order.paid) {
    return {
      ok: false,
      code: "INVALID_STATE",
      reason: "Cannot remove items from a settled order.",
    };
  }

  const nextItems = order.items.filter((i) => i.id !== input.itemId);
  const nextSubtotal = nextItems.reduce((s, i) => s + i.qty * i.price, 0);
  const taxRate = order.taxRate ?? DEFAULT_TAX_RATE;
  const discountAmount = Math.min(nextSubtotal, order.discountAmount ?? 0);
  const taxable = Math.max(0, nextSubtotal - discountAmount);
  const totalAmount = Number((taxable * (1 + taxRate)).toFixed(2));

  return {
    ok: true,
    state: {
      ...state,
      orders: state.orders.map((o) =>
        o.id === order.id
          ? {
              ...o,
              items: nextItems,
              subtotalAmount: nextSubtotal,
              discountAmount,
              totalAmount,
            }
          : o,
      ),
      updatedAt: now,
    },
  };
}

/**
 * Applies a validated discount strictly less than the original bill subtotal.
 */
export function applyOrderDiscount(
  state: ReceptionState,
  input: { orderId: string; discountAmount: number },
  now: number = Date.now(),
): DomainResult<{ state: ReceptionState }> {
  const order = state.orders.find((o) => o.id === input.orderId);
  if (!order) {
    return { ok: false, code: "NOT_FOUND", reason: "Order not found." };
  }
  if (order.paid) {
    return {
      ok: false,
      code: "INVALID_STATE",
      reason: "Cannot modify discount on a settled order.",
    };
  }

  const rawDiscount = Number(input.discountAmount);
  if (!Number.isFinite(rawDiscount) || rawDiscount < 0) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      reason: "Discount must be ₹0 or greater.",
    };
  }

  const subtotal = order.items.reduce((s, i) => s + i.qty * i.price, 0);
  if (subtotal <= 0) {
    return {
      ok: false,
      code: "INVALID_STATE",
      reason: "Add items before applying a discount.",
    };
  }

  if (rawDiscount >= subtotal) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      reason: `Discount must be strictly less than the original bill amount (${formatINR(subtotal)}).`,
    };
  }

  const discountAmount = Number(rawDiscount.toFixed(2));
  const taxRate = order.taxRate ?? DEFAULT_TAX_RATE;
  const taxable = Math.max(0, subtotal - discountAmount);
  const totalAmount = Math.max(0, Number((taxable * (1 + taxRate)).toFixed(2)));

  return {
    ok: true,
    state: {
      ...state,
      orders: state.orders.map((o) =>
        o.id === order.id
          ? { ...o, subtotalAmount: subtotal, discountAmount, totalAmount }
          : o,
      ),
      updatedAt: now,
    },
  };
}

/**
 * Settles an order bill, ends the active table/group session, and restores
 * grouped tables back to individual tables when the session concludes.
 */
export function settleOrderBill(
  state: ReceptionState,
  input: {
    orderId: string;
    paymentMethod: "card" | "cash" | "upi";
    actor?: string;
  },
  now: number = Date.now(),
): DomainResult<{ state: ReceptionState }> {
  const order = state.orders.find((o) => o.id === input.orderId);
  if (!order) {
    return { ok: false, code: "NOT_FOUND", reason: "Order not found." };
  }
  if (order.paid) {
    return {
      ok: false,
      code: "INVALID_STATE",
      reason: "Order is already settled.",
    };
  }

  const actor = input.actor?.trim() || "Reception Desk";
  const totals = computeOrderTotals(order);

  const nextOrders = state.orders.map((o) =>
    o.id === order.id
      ? {
          ...o,
          status: "served" as const,
          paid: true,
          paymentMethod: input.paymentMethod,
          subtotalAmount: totals.subtotal,
          taxRate: totals.taxRate,
          discountAmount: totals.discountAmount,
          totalAmount: totals.finalTotal,
        }
      : o,
  );

  let nextGroups = state.combinedGroups;
  let nextTables = state.tables;

  if (order.combinedGroupId) {
    const group = state.combinedGroups.find(
      (g) => g.id === order.combinedGroupId,
    );
    const memberSet = new Set(group?.tableIds ?? []);
    nextGroups = state.combinedGroups.filter(
      (g) => g.id !== order.combinedGroupId,
    );
    nextTables = state.tables.map((t) =>
      memberSet.has(t.id)
        ? appendHistory(
            {
              ...t,
              status: "available",
              seatedAt: undefined,
              guestName: undefined,
              partySize: undefined,
              activeOrderId: undefined,
              combinedGroupId: undefined,
              waiterCallRequested: false,
              waiterCallAt: undefined,
              waiterStatus: undefined,
              waiterDispatchedAt: undefined,
            },
            {
              timestamp: now,
              action: "Bill Settled",
              detail: `Paid ${formatINR(totals.finalTotal)} (${input.paymentMethod}) · Session ended`,
              actor,
            },
          )
        : t,
    );
  } else if (order.tableId) {
    nextTables = state.tables.map((t) =>
      t.id === order.tableId
        ? appendHistory(
            {
              ...t,
              status: "available",
              seatedAt: undefined,
              guestName: undefined,
              partySize: undefined,
              activeOrderId: undefined,
              waiterCallRequested: false,
              waiterCallAt: undefined,
              waiterStatus: undefined,
              waiterDispatchedAt: undefined,
            },
            {
              timestamp: now,
              action: "Bill Settled",
              detail: `Paid ${formatINR(totals.finalTotal)} (${input.paymentMethod}) · Table available`,
              actor,
            },
          )
        : t,
    );
  }

  return {
    ok: true,
    state: {
      ...state,
      orders: nextOrders,
      tables: nextTables,
      combinedGroups: nextGroups,
      notifications: addNotification(state.notifications, {
        type: "success",
        title: `Bill Settled (${order.tableLabel})`,
        message: `${order.orderNumber} paid ${formatINR(totals.finalTotal)} via ${input.paymentMethod.toUpperCase()}.`,
        createdAt: now,
      }),
      updatedAt: now,
    },
  };
}

/**
 * Toggles or resolves a waiter assistance call on a table or combined group.
 */
export function setWaiterCallState(
  state: ReceptionState,
  input: {
    targetType: "table" | "group";
    targetId: string;
    requested: boolean;
    actor?: string;
  },
  now: number = Date.now(),
): DomainResult<{ state: ReceptionState }> {
  const actor = input.actor?.trim() || "Reception Desk";

  if (input.targetType === "group") {
    const group = state.combinedGroups.find((g) => g.id === input.targetId);
    if (!group) {
      return { ok: false, code: "NOT_FOUND", reason: "Group not found." };
    }
    const memberSet = new Set(group.tableIds);
    return {
      ok: true,
      state: {
        ...state,
        combinedGroups: state.combinedGroups.map((g) =>
          g.id === group.id
            ? {
                ...g,
                waiterCallRequested: input.requested,
                waiterCallAt: input.requested ? now : undefined,
                waiterStatus: input.requested
                  ? ("requested" as const)
                  : undefined,
                waiterDispatchedAt: undefined,
              }
            : g,
        ),
        tables: state.tables.map((t) =>
          memberSet.has(t.id)
            ? appendHistory(
                {
                  ...t,
                  waiterCallRequested: input.requested,
                  waiterCallAt: input.requested ? now : undefined,
                  waiterStatus: input.requested
                    ? ("requested" as const)
                    : undefined,
                  waiterDispatchedAt: undefined,
                },
                {
                  timestamp: now,
                  action: input.requested ? "Waiter Called" : "Waiter Resolved",
                  detail: input.requested
                    ? `${group.label} requested staff assistance`
                    : `Staff assistance request resolved for ${group.label}`,
                  actor,
                },
              )
            : t,
        ),
        updatedAt: now,
      },
    };
  }

  const table = state.tables.find((t) => t.id === input.targetId);
  if (!table) {
    return { ok: false, code: "NOT_FOUND", reason: "Table not found." };
  }

  return {
    ok: true,
    state: {
      ...state,
      tables: state.tables.map((t) =>
        t.id === table.id
          ? appendHistory(
              {
                ...t,
                waiterCallRequested: input.requested,
                waiterCallAt: input.requested ? now : undefined,
                waiterStatus: input.requested
                  ? ("requested" as const)
                  : undefined,
                waiterDispatchedAt: undefined,
              },
              {
                timestamp: now,
                action: input.requested ? "Waiter Called" : "Waiter Resolved",
                detail: input.requested
                  ? `${table.number} requested staff assistance`
                  : `Staff assistance request resolved for ${table.number}`,
                actor,
              },
            )
          : t,
      ),
      updatedAt: now,
    },
  };
}

/**
 * Allows Reception to dispatch a waiter ("send") or resolve an active customer waiter request.
 * Never creates a new request; requests must originate from the customer.
 */
export function handleReceptionWaiterAction(
  state: ReceptionState,
  input: {
    targetType: "table" | "group";
    targetId: string;
    mode: "send" | "resolve";
    actor?: string;
  },
  now: number = Date.now(),
): DomainResult<{ state: ReceptionState }> {
  const actor = input.actor?.trim() || "Reception Desk";

  if (input.targetType === "group") {
    const group = state.combinedGroups.find((g) => g.id === input.targetId);
    if (!group) {
      return { ok: false, code: "NOT_FOUND", reason: "Group not found." };
    }
    if (!group.waiterCallRequested) {
      return {
        ok: false,
        code: "INVALID_STATE",
        reason: `No active customer assistance request for ${group.label}.`,
      };
    }

    const memberSet = new Set(group.tableIds);
    const isSend = input.mode === "send";

    return {
      ok: true,
      state: {
        ...state,
        combinedGroups: state.combinedGroups.map((g) =>
          g.id === group.id
            ? {
                ...g,
                waiterCallRequested: isSend,
                waiterCallAt: isSend ? g.waiterCallAt : undefined,
                waiterStatus: isSend ? ("dispatched" as const) : undefined,
                waiterDispatchedAt: isSend ? now : undefined,
              }
            : g,
        ),
        tables: state.tables.map((t) =>
          memberSet.has(t.id)
            ? appendHistory(
                {
                  ...t,
                  waiterCallRequested: isSend,
                  waiterCallAt: isSend ? t.waiterCallAt : undefined,
                  waiterStatus: isSend ? ("dispatched" as const) : undefined,
                  waiterDispatchedAt: isSend ? now : undefined,
                },
                {
                  timestamp: now,
                  action: isSend ? "Waiter Sent" : "Waiter Resolved",
                  detail: isSend
                    ? `Staff assistance dispatched to ${group.label}`
                    : `Staff assistance request resolved for ${group.label}`,
                  actor,
                },
              )
            : t,
        ),
        updatedAt: now,
      },
    };
  }

  const table = state.tables.find((t) => t.id === input.targetId);
  if (!table) {
    return { ok: false, code: "NOT_FOUND", reason: "Table not found." };
  }
  if (!table.waiterCallRequested) {
    return {
      ok: false,
      code: "INVALID_STATE",
      reason: `No active customer assistance request for ${table.number}.`,
    };
  }

  const isSend = input.mode === "send";
  return {
    ok: true,
    state: {
      ...state,
      tables: state.tables.map((t) =>
        t.id === table.id
          ? appendHistory(
              {
                ...t,
                waiterCallRequested: isSend,
                waiterCallAt: isSend ? t.waiterCallAt : undefined,
                waiterStatus: isSend ? ("dispatched" as const) : undefined,
                waiterDispatchedAt: isSend ? now : undefined,
              },
              {
                timestamp: now,
                action: isSend ? "Waiter Sent" : "Waiter Resolved",
                detail: isSend
                  ? `Staff assistance dispatched to ${table.number}`
                  : `Staff assistance request resolved for ${table.number}`,
                actor,
              },
            )
          : t,
      ),
      updatedAt: now,
    },
  };
}
