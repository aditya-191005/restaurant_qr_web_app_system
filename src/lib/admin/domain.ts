import { hashPassword } from "../auth/password.ts";
import {
  getBlockingBillForRelease,
  type DomainResult,
} from "../reception/domain.ts";
import type {
  FloorId,
  MenuCategory,
  MenuItem,
  PublicStaffMember,
  ReceptionState,
  RestaurantTable,
  StaffMember,
  StaffRole,
  TableShape,
} from "../reception/types.ts";

function makeId(prefix: string, now: number): string {
  return `${prefix}-${now}-${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Strips password hash and salt before returning staff records to any client.
 */
export function sanitizeStaffMember(member: StaffMember): PublicStaffMember {
  return {
    id: member.id,
    staffId: member.staffId,
    name: member.name,
    email: member.email,
    role: member.role,
    status: member.status,
    createdAt: member.createdAt,
    updatedAt: member.updatedAt,
  };
}

export function getPublicStaffList(
  members: readonly StaffMember[],
): PublicStaffMember[] {
  return members.map(sanitizeStaffMember);
}

/**
 * Generates the next sequential unique Staff ID (e.g. STF-1005).
 */
export function generateNextStaffId(members: readonly StaffMember[]): string {
  const maxNum = members.reduce((max, m) => {
    const match = /(\d+)$/.exec(m.staffId);
    const num = match ? Number.parseInt(match[1], 10) : 1000;
    return Number.isFinite(num) ? Math.max(max, num) : max;
  }, 1000);
  return `STF-${maxNum + 1}`;
}

export interface AdminOverviewStats {
  totalTables: number;
  occupiedTables: number;
  availableTables: number;
  totalMenuItems: number;
  activeStaffMembers: number;
}

export function computeAdminOverview(
  state: ReceptionState,
): AdminOverviewStats {
  const activeTables = state.tables.filter((t) => t.isActive !== false);
  const occupiedTables = activeTables.filter(
    (t) => t.status !== "available",
  ).length;
  const availableTables = activeTables.filter(
    (t) => t.status === "available",
  ).length;

  return {
    totalTables: activeTables.length,
    occupiedTables,
    availableTables,
    totalMenuItems: state.menuItems.length,
    activeStaffMembers: state.staffMembers.filter((s) => s.status === "active")
      .length,
  };
}

/* ==========================================================================
   Table Management
   ========================================================================== */

export function createAdminTable(
  state: ReceptionState,
  input: {
    number: string;
    floorId: FloorId;
    capacity: number;
    shape?: TableShape;
  },
  now: number = Date.now(),
): DomainResult<{ state: ReceptionState; table: RestaurantTable }> {
  const number = input.number.trim();
  if (!number) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      reason: "Table name or number is required.",
    };
  }

  if (
    !Number.isFinite(input.capacity) ||
    input.capacity < 1 ||
    input.capacity > 24
  ) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      reason: "Seating capacity must be between 1 and 24.",
    };
  }

  if (!state.floors.some((f) => f.id === input.floorId)) {
    return {
      ok: false,
      code: "NOT_FOUND",
      reason: "Selected floor does not exist.",
    };
  }

  const duplicate = state.tables.some(
    (t) => t.number.trim().toLowerCase() === number.toLowerCase(),
  );
  if (duplicate) {
    return {
      ok: false,
      code: "DUPLICATE_GROUP",
      reason: `A table named "${number}" already exists.`,
    };
  }

  const floorCount = state.tables.filter(
    (t) => t.floorId === input.floorId,
  ).length;
  const col = floorCount % 4;
  const row = Math.floor(floorCount / 4);

  const table: RestaurantTable = {
    id: makeId("t", now),
    number,
    floorId: input.floorId,
    shape: input.shape ?? "rectangular",
    x: 70 + col * 180,
    y: 66 + row * 150,
    width: 112,
    height: 112,
    capacity: Math.floor(input.capacity),
    status: "available",
    isActive: true,
    history: [
      {
        id: makeId("hist", now),
        timestamp: now,
        action: "Created",
        detail: `Table ${number} (${Math.floor(input.capacity)} seats) added`,
        actor: "Admin",
      },
    ],
  };

  return {
    ok: true,
    table,
    state: {
      ...state,
      tables: [...state.tables, table],
      updatedAt: now,
    },
  };
}

export function updateAdminTable(
  state: ReceptionState,
  input: {
    tableId: string;
    number?: string;
    floorId?: FloorId;
    capacity?: number;
    isActive?: boolean;
  },
  now: number = Date.now(),
): DomainResult<{ state: ReceptionState; table: RestaurantTable }> {
  const table = state.tables.find((t) => t.id === input.tableId);
  if (!table) {
    return { ok: false, code: "NOT_FOUND", reason: "Table not found." };
  }

  const blockingBill = getBlockingBillForRelease(state, "table", table.id);
  const isOccupiedOrCombined =
    table.status !== "available" || Boolean(table.combinedGroupId);

  if (input.isActive === false && (blockingBill || isOccupiedOrCombined)) {
    return {
      ok: false,
      code: "INVALID_STATE",
      reason: blockingBill
        ? `Cannot deactivate ${table.number} while bill ${blockingBill.orderNumber} is unpaid.`
        : `Cannot deactivate ${table.number} while it is occupied or part of a combined group.`,
    };
  }

  if (
    input.floorId &&
    input.floorId !== table.floorId &&
    (blockingBill || isOccupiedOrCombined)
  ) {
    return {
      ok: false,
      code: "INVALID_STATE",
      reason: `Cannot move ${table.number} to another floor while active.`,
    };
  }

  const nextNumber =
    input.number !== undefined ? input.number.trim() : table.number;
  if (!nextNumber) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      reason: "Table name or number cannot be empty.",
    };
  }

  const duplicate = state.tables.some(
    (t) =>
      t.id !== table.id &&
      t.number.trim().toLowerCase() === nextNumber.toLowerCase(),
  );
  if (duplicate) {
    return {
      ok: false,
      code: "DUPLICATE_GROUP",
      reason: `A table named "${nextNumber}" already exists.`,
    };
  }

  const nextCapacity =
    input.capacity !== undefined ? Math.floor(input.capacity) : table.capacity;
  if (!Number.isFinite(nextCapacity) || nextCapacity < 1 || nextCapacity > 24) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      reason: "Seating capacity must be between 1 and 24.",
    };
  }

  const nextFloorId = input.floorId ?? table.floorId;
  if (!state.floors.some((f) => f.id === nextFloorId)) {
    return { ok: false, code: "NOT_FOUND", reason: "Floor not found." };
  }

  const updatedTable: RestaurantTable = {
    ...table,
    number: nextNumber,
    floorId: nextFloorId,
    capacity: nextCapacity,
    isActive:
      input.isActive !== undefined ? input.isActive : (table.isActive ?? true),
  };

  return {
    ok: true,
    table: updatedTable,
    state: {
      ...state,
      tables: state.tables.map((t) => (t.id === table.id ? updatedTable : t)),
      updatedAt: now,
    },
  };
}

export function deleteAdminTable(
  state: ReceptionState,
  tableId: string,
  now: number = Date.now(),
): DomainResult<{ state: ReceptionState; deletedTableId: string }> {
  const table = state.tables.find((t) => t.id === tableId);
  if (!table) {
    return { ok: false, code: "NOT_FOUND", reason: "Table not found." };
  }

  const blockingBill = getBlockingBillForRelease(state, "table", table.id);
  if (blockingBill) {
    return {
      ok: false,
      code: "INVALID_STATE",
      reason: `Cannot delete ${table.number} while bill ${blockingBill.orderNumber} is unpaid.`,
    };
  }

  const hasActiveOrder =
    Boolean(table.activeOrderId) ||
    state.orders.some((o) => !o.paid && o.tableId === table.id);
  const isOccupiedOrCombined =
    table.status !== "available" || Boolean(table.combinedGroupId);

  if (hasActiveOrder || isOccupiedOrCombined) {
    return {
      ok: false,
      code: "INVALID_STATE",
      reason: `Cannot delete ${table.number} while it has an active order, guests seated, or belongs to a combined group.`,
    };
  }

  return {
    ok: true,
    deletedTableId: table.id,
    state: {
      ...state,
      tables: state.tables.filter((t) => t.id !== table.id),
      updatedAt: now,
    },
  };
}

/* ==========================================================================
   Menu Management
   ========================================================================== */

export function createMenuCategory(
  state: ReceptionState,
  input: { name: string; description?: string },
  now: number = Date.now(),
): DomainResult<{ state: ReceptionState; category: MenuCategory }> {
  const name = input.name.trim();
  if (!name) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      reason: "Category name is required.",
    };
  }

  if (
    state.menuCategories.some(
      (c) => c.name.trim().toLowerCase() === name.toLowerCase(),
    )
  ) {
    return {
      ok: false,
      code: "DUPLICATE_GROUP",
      reason: `Category "${name}" already exists.`,
    };
  }

  const category: MenuCategory = {
    id: makeId("cat", now),
    name,
    description: input.description?.trim() || undefined,
    sortOrder: state.menuCategories.length + 1,
  };

  return {
    ok: true,
    category,
    state: {
      ...state,
      menuCategories: [...state.menuCategories, category],
      updatedAt: now,
    },
  };
}

export function updateMenuCategory(
  state: ReceptionState,
  input: { categoryId: string; name: string; description?: string },
  now: number = Date.now(),
): DomainResult<{ state: ReceptionState; category: MenuCategory }> {
  const existing = state.menuCategories.find((c) => c.id === input.categoryId);
  if (!existing) {
    return { ok: false, code: "NOT_FOUND", reason: "Category not found." };
  }
  const name = input.name.trim();
  if (!name) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      reason: "Category name is required.",
    };
  }

  const updated: MenuCategory = {
    ...existing,
    name,
    description: input.description?.trim() || undefined,
  };

  return {
    ok: true,
    category: updated,
    state: {
      ...state,
      menuCategories: state.menuCategories.map((c) =>
        c.id === existing.id ? updated : c,
      ),
      updatedAt: now,
    },
  };
}

export function deleteMenuCategory(
  state: ReceptionState,
  categoryId: string,
  now: number = Date.now(),
): DomainResult<{ state: ReceptionState }> {
  const existing = state.menuCategories.find((c) => c.id === categoryId);
  if (!existing) {
    return { ok: false, code: "NOT_FOUND", reason: "Category not found." };
  }

  const hasDishes = state.menuItems.some((m) => m.categoryId === categoryId);
  if (hasDishes) {
    return {
      ok: false,
      code: "INVALID_STATE",
      reason: `Cannot delete "${existing.name}" while dishes are assigned to it.`,
    };
  }

  return {
    ok: true,
    state: {
      ...state,
      menuCategories: state.menuCategories.filter((c) => c.id !== categoryId),
      updatedAt: now,
    },
  };
}

export function createMenuItem(
  state: ReceptionState,
  input: {
    categoryId: string;
    name: string;
    description?: string;
    price: number;
    imageUrl?: string;
    isAvailable?: boolean;
  },
  now: number = Date.now(),
): DomainResult<{ state: ReceptionState; item: MenuItem }> {
  const name = input.name.trim();
  if (!name) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      reason: "Dish name is required.",
    };
  }
  if (!state.menuCategories.some((c) => c.id === input.categoryId)) {
    return { ok: false, code: "NOT_FOUND", reason: "Category not found." };
  }
  if (!Number.isFinite(input.price) || input.price <= 0) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      reason: "Selling price must be greater than ₹0.",
    };
  }

  const item: MenuItem = {
    id: makeId("menu", now),
    categoryId: input.categoryId,
    name,
    description: input.description?.trim() || "",
    price: Number(input.price.toFixed(2)),
    imageUrl: input.imageUrl?.trim() || undefined,
    isAvailable: input.isAvailable ?? true,
    createdAt: now,
    updatedAt: now,
  };

  return {
    ok: true,
    item,
    state: {
      ...state,
      menuItems: [item, ...state.menuItems],
      updatedAt: now,
    },
  };
}

export function updateMenuItem(
  state: ReceptionState,
  input: {
    itemId: string;
    categoryId?: string;
    name?: string;
    description?: string;
    price?: number;
    imageUrl?: string;
    isAvailable?: boolean;
  },
  now: number = Date.now(),
): DomainResult<{ state: ReceptionState; item: MenuItem }> {
  const existing = state.menuItems.find((m) => m.id === input.itemId);
  if (!existing) {
    return { ok: false, code: "NOT_FOUND", reason: "Dish not found." };
  }

  const nextName = input.name !== undefined ? input.name.trim() : existing.name;
  if (!nextName) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      reason: "Dish name cannot be empty.",
    };
  }

  const nextCategoryId = input.categoryId ?? existing.categoryId;
  if (!state.menuCategories.some((c) => c.id === nextCategoryId)) {
    return { ok: false, code: "NOT_FOUND", reason: "Category not found." };
  }

  const nextPrice =
    input.price !== undefined ? Number(input.price.toFixed(2)) : existing.price;
  if (!Number.isFinite(nextPrice) || nextPrice <= 0) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      reason: "Selling price must be greater than ₹0.",
    };
  }

  const updated: MenuItem = {
    ...existing,
    categoryId: nextCategoryId,
    name: nextName,
    description:
      input.description !== undefined
        ? input.description.trim()
        : existing.description,
    price: nextPrice,
    imageUrl:
      input.imageUrl !== undefined
        ? input.imageUrl.trim() || undefined
        : existing.imageUrl,
    isAvailable:
      input.isAvailable !== undefined
        ? input.isAvailable
        : existing.isAvailable,
    updatedAt: now,
  };

  return {
    ok: true,
    item: updated,
    state: {
      ...state,
      menuItems: state.menuItems.map((m) =>
        m.id === existing.id ? updated : m,
      ),
      updatedAt: now,
    },
  };
}

/* ==========================================================================
   Staff Management (Hashed Passwords Only)
   ========================================================================== */

export function createStaffMember(
  state: ReceptionState,
  input: {
    staffId?: string;
    name: string;
    email: string;
    role: StaffRole;
    password: string;
    status?: "active" | "inactive";
  },
  now: number = Date.now(),
): DomainResult<{ state: ReceptionState; member: PublicStaffMember }> {
  const name = input.name.trim();
  const email = input.email.trim().toLowerCase();
  const staffId = (
    input.staffId?.trim() || generateNextStaffId(state.staffMembers)
  ).toUpperCase();

  if (!name || !email || !email.includes("@")) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      reason: "Valid staff name and email are required.",
    };
  }

  if (!input.password || input.password.length < 6) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      reason: "Password must be at least 6 characters.",
    };
  }

  if (
    state.staffMembers.some(
      (s) => s.staffId.toUpperCase() === staffId.toUpperCase(),
    )
  ) {
    return {
      ok: false,
      code: "DUPLICATE_GROUP",
      reason: `Staff ID "${staffId}" is already assigned.`,
    };
  }

  if (state.staffMembers.some((s) => s.email.toLowerCase() === email)) {
    return {
      ok: false,
      code: "DUPLICATE_GROUP",
      reason: `Email "${email}" is already registered.`,
    };
  }

  const { passwordHash, passwordSalt } = hashPassword(input.password);
  const member: StaffMember = {
    id: makeId("usr", now),
    staffId,
    name,
    email,
    role: input.role,
    status: input.status ?? "active",
    passwordHash,
    passwordSalt,
    createdAt: now,
    updatedAt: now,
  };

  return {
    ok: true,
    member: sanitizeStaffMember(member),
    state: {
      ...state,
      staffMembers: [member, ...state.staffMembers],
      updatedAt: now,
    },
  };
}

export function updateStaffMember(
  state: ReceptionState,
  input: {
    staffId: string;
    name?: string;
    email?: string;
    role?: StaffRole;
    status?: "active" | "inactive";
    newPassword?: string;
  },
  now: number = Date.now(),
): DomainResult<{ state: ReceptionState; member: PublicStaffMember }> {
  const existing = state.staffMembers.find(
    (s) => s.staffId.toLowerCase() === input.staffId.toLowerCase(),
  );
  if (!existing) {
    return { ok: false, code: "NOT_FOUND", reason: "Staff member not found." };
  }

  const nextName = input.name !== undefined ? input.name.trim() : existing.name;
  const nextEmail =
    input.email !== undefined
      ? input.email.trim().toLowerCase()
      : existing.email;
  const nextRole = input.role ?? existing.role;
  const nextStatus = input.status ?? existing.status;

  if (!nextName || !nextEmail || !nextEmail.includes("@")) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      reason: "Valid staff name and email are required.",
    };
  }

  if (
    state.staffMembers.some(
      (s) => s.id !== existing.id && s.email.toLowerCase() === nextEmail,
    )
  ) {
    return {
      ok: false,
      code: "DUPLICATE_GROUP",
      reason: `Email "${nextEmail}" is already in use.`,
    };
  }

  // Prevent deactivating or demoting the last active Admin
  if (
    existing.role === "admin" &&
    existing.status === "active" &&
    (nextRole !== "admin" || nextStatus !== "active")
  ) {
    const otherActiveAdmins = state.staffMembers.some(
      (s) =>
        s.id !== existing.id && s.role === "admin" && s.status === "active",
    );
    if (!otherActiveAdmins) {
      return {
        ok: false,
        code: "INVALID_STATE",
        reason: "At least one active Admin account must remain.",
      };
    }
  }

  let passwordHash = existing.passwordHash;
  let passwordSalt = existing.passwordSalt;
  if (input.newPassword !== undefined && input.newPassword.length > 0) {
    if (input.newPassword.length < 6) {
      return {
        ok: false,
        code: "INVALID_INPUT",
        reason: "New password must be at least 6 characters.",
      };
    }
    const hashed = hashPassword(input.newPassword);
    passwordHash = hashed.passwordHash;
    passwordSalt = hashed.passwordSalt;
  }

  const updated: StaffMember = {
    ...existing,
    name: nextName,
    email: nextEmail,
    role: nextRole,
    status: nextStatus,
    passwordHash,
    passwordSalt,
    updatedAt: now,
  };

  return {
    ok: true,
    member: sanitizeStaffMember(updated),
    state: {
      ...state,
      staffMembers: state.staffMembers.map((s) =>
        s.id === existing.id ? updated : s,
      ),
      updatedAt: now,
    },
  };
}
