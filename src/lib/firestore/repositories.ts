import { createHash, randomUUID } from "node:crypto";
import { getAdminDb } from "../firebase/admin.ts";
import {
  auditLogDocPath,
  billDocPath,
  billsCollectionPath,
  branchDocPath,
  combinedGroupDocPath,
  combinedGroupsCollectionPath,
  idempotencyDocPath,
  menuCategoriesCollectionPath,
  menuCategoryDocPath,
  menuItemDocPath,
  menuItemsCollectionPath,
  notificationDocPath,
  notificationsCollectionPath,
  orderDocPath,
  ordersCollectionPath,
  paymentDocPath,
  paymentsCollectionPath,
  staffCollectionPath,
  staffDocPath,
  tableDocPath,
  tablesCollectionPath,
  tableSessionDocPath,
  tableSessionsCollectionPath,
} from "./paths.ts";
import {
  auditLogDocSchema,
  billDocSchema,
  branchDocSchema,
  calculateFinalPayablePaise,
  calculateTaxPaise,
  combinedGroupDocSchema,
  idempotencyRecordSchema,
  menuCategoryDocSchema,
  menuItemDocSchema,
  notificationDocSchema,
  orderDocSchema,
  paymentDocSchema,
  staffDocSchema,
  tableDocSchema,
  tableSessionDocSchema,
  type AuditLogDoc,
  type BillDoc,
  type BranchDoc,
  type CombinedGroupDoc,
  type IdempotencyRecord,
  type MenuCategoryDoc,
  type MenuItemDoc,
  type NotificationDoc,
  type OrderDoc,
  type OrderItemSnapshot,
  type PaymentDoc,
  type StaffDoc,
  type TableDoc,
  type TableSessionDoc,
} from "./schemas.ts";

export interface TenantScope {
  restaurantId: string;
  branchId: string;
}

export class RepositoryError extends Error {
  public readonly statusCode: 400 | 401 | 403 | 404 | 409 | 502;
  public readonly code: string;

  constructor(
    statusCode: 400 | 401 | 403 | 404 | 409 | 502,
    code: string,
    message: string,
  ) {
    super(message);
    this.name = "RepositoryError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

/**
 * Independent server-side tenant & branch isolation guard.
 * Must be called on every server operation even when using Firebase Admin SDK.
 */
export function assertTenantScope(
  actorScope: TenantScope,
  targetScope: TenantScope,
): void {
  if (actorScope.restaurantId !== targetScope.restaurantId) {
    throw new RepositoryError(
      403,
      "CROSS_RESTAURANT_FORBIDDEN",
      "Cross-restaurant data access is prohibited.",
    );
  }
  if (actorScope.branchId !== targetScope.branchId) {
    throw new RepositoryError(
      403,
      "CROSS_BRANCH_FORBIDDEN",
      "Cross-branch data access is prohibited.",
    );
  }
}

export interface QueryFilter {
  field: string;
  op: "==" | "!=" | "in";
  value: unknown;
}

export interface QueryOptions {
  orderBy?: {
    field: string;
    direction?: "asc" | "desc";
  };
  limit?: number;
}

export interface AdminOverviewStats {
  totalTables: number;
  inactiveTables: number;
  occupiedTables: number;
  availableTables: number;
  totalMenuItems: number;
  availableMenuItems: number;
  activeStaffMembers: number;
  totalStaffAccounts: number;
}

export interface AdminOrderSummary {
  totalOrders: number;
  newOrders: number;
  preparingOrders: number;
  readyOrders: number;
  completedOrders: number;
  cancelledOrders: number;
}

export interface AdminOrderListItem {
  id: string;
  orderNumber: string;
  sessionId: string;
  tableId?: string;
  combinedGroupId?: string;
  tableLabel: string;
  customerName?: string;
  customerPhone?: string;
  items: OrderItemSnapshot[];
  itemCount: number;
  totalAmountPaise: number;
  paidAmountPaise: number;
  outstandingPaise: number;
  paymentStatus: "paid" | "unpaid" | "partially_paid" | "refunded";
  status: "queued" | "preparing" | "ready" | "served" | "cancelled";
  createdAt: number;
}

export interface AdminOrderDetail {
  order: AdminOrderListItem & {
    specialInstructions?: string;
    allergyWarning?: string;
    prepStartedAt?: number;
    readyAt?: number;
    servedAt?: number;
    cancelledAt?: number;
  };
  financials: {
    subtotalPaise: number;
    taxBps: number;
    taxPaise: number;
    discountPaise: number;
    finalPayablePaise: number;
    paidAmountPaise: number;
    outstandingPaise: number;
  };
  session: {
    id: string;
    status: "active" | "closed";
    openedAt: number;
    closedAt?: number;
    tableIds: string[];
    tableNumbers: string[];
    combinedGroupId?: string;
    combinedGroupLabel?: string;
  } | null;
  payments: Array<{
    id: string;
    billId: string;
    method: "card" | "cash" | "upi";
    status: "pending" | "succeeded" | "failed" | "expired";
    amountPaise: number;
    providerReference?: string;
    processedByStaffId: string;
    createdAt: number;
  }>;
  relatedBills: Array<{
    id: string;
    status: "unpaid" | "partially_paid" | "paid";
    originalSubtotalPaise: number;
    taxBps: number;
    taxPaise: number;
    discountPaise: number;
    finalPayablePaise: number;
    paidAmountPaise: number;
    createdAt: number;
    paidAt?: number;
  }>;
  sessionOrders: Array<{
    id: string;
    orderNumber: string;
    status: "queued" | "preparing" | "ready" | "served" | "cancelled";
    totalAmountPaise: number;
    paid: boolean;
    createdAt: number;
  }>;
  timeline: Array<{
    key: string;
    label: string;
    timestamp?: number;
    completed: boolean;
  }>;
}

export interface FirestoreReadWriteAdapter {
  getDoc<T>(docPath: string): Promise<T | null>;
  setDoc<T>(docPath: string, data: T): Promise<void>;
  deleteDoc(docPath: string): Promise<void>;
  queryCollection<T>(
    collectionPath: string,
    filters?: readonly QueryFilter[],
    options?: QueryOptions,
  ): Promise<T[]>;
  countCollection(
    collectionPath: string,
    filters?: readonly QueryFilter[],
  ): Promise<number>;
}

export interface FirestoreDataAdapter extends FirestoreReadWriteAdapter {
  runTransaction<T>(
    fn: (tx: FirestoreReadWriteAdapter) => Promise<T>,
  ): Promise<T>;
}

export function stripUndefinedFirestoreFields<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefinedFirestoreFields(item)) as T;
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) {
        out[k] = stripUndefinedFirestoreFields(v);
      }
    }
    return out as T;
  }
  return value;
}

export function createAdminFirestoreAdapter(): FirestoreDataAdapter {
  const db = getAdminDb();

  const makeTxAdapter = (
    tx?: FirebaseFirestore.Transaction,
  ): FirestoreReadWriteAdapter => ({
    async getDoc<T>(docPath: string): Promise<T | null> {
      const ref = db.doc(docPath);
      const snap = tx ? await tx.get(ref) : await ref.get();
      return snap.exists ? (snap.data() as T) : null;
    },
    async setDoc<T>(docPath: string, data: T): Promise<void> {
      const ref = db.doc(docPath);
      const sanitized = stripUndefinedFirestoreFields(
        data,
      ) as FirebaseFirestore.DocumentData;
      if (tx) {
        tx.set(ref, sanitized, { merge: false });
      } else {
        await ref.set(sanitized, { merge: false });
      }
    },
    async deleteDoc(docPath: string): Promise<void> {
      const ref = db.doc(docPath);
      if (tx) {
        tx.delete(ref);
      } else {
        await ref.delete();
      }
    },
    async queryCollection<T>(
      collectionPath: string,
      filters: readonly QueryFilter[] = [],
      options?: QueryOptions,
    ): Promise<T[]> {
      let q: FirebaseFirestore.Query = db.collection(collectionPath);
      for (const f of filters) {
        q = q.where(f.field, f.op, f.value);
      }
      if (options?.orderBy) {
        q = q.orderBy(
          options.orderBy.field,
          options.orderBy.direction ?? "asc",
        );
      }
      if (options?.limit !== undefined) {
        q = q.limit(options.limit);
      }
      const snap = tx ? await tx.get(q) : await q.get();
      return snap.docs.map((d) => d.data() as T);
    },
    async countCollection(
      collectionPath: string,
      filters: readonly QueryFilter[] = [],
    ): Promise<number> {
      let q: FirebaseFirestore.Query = db.collection(collectionPath);
      for (const f of filters) {
        q = q.where(f.field, f.op, f.value);
      }
      const aggSnap = await q.count().get();
      return aggSnap.data().count;
    },
  });

  const root = makeTxAdapter();
  return {
    ...root,
    async runTransaction<T>(
      fn: (tx: FirestoreReadWriteAdapter) => Promise<T>,
    ): Promise<T> {
      return db.runTransaction((tx) => fn(makeTxAdapter(tx)));
    },
  };
}

export class MiseRepositories {
  private readonly db: FirestoreDataAdapter;

  constructor(db: FirestoreDataAdapter = createAdminFirestoreAdapter()) {
    this.db = db;
  }

  /* ---- Admin Overview (Bounded Count Aggregations) ---- */
  async getAdminOverviewStats(scope: TenantScope): Promise<AdminOverviewStats> {
    const tablesPath = tablesCollectionPath(scope.restaurantId, scope.branchId);
    const menuPath = menuItemsCollectionPath(
      scope.restaurantId,
      scope.branchId,
    );
    const staffPath = staffCollectionPath(scope.restaurantId, scope.branchId);

    const [
      totalTables,
      inactiveTables,
      occupiedTables,
      availableTables,
      totalMenuItems,
      availableMenuItems,
      activeStaffMembers,
      totalStaffAccounts,
    ] = await Promise.all([
      this.db.countCollection(tablesPath, [
        { field: "isActive", op: "==", value: true },
      ]),
      this.db.countCollection(tablesPath, [
        { field: "isActive", op: "==", value: false },
      ]),
      this.db.countCollection(tablesPath, [
        { field: "isActive", op: "==", value: true },
        { field: "status", op: "==", value: "occupied" },
      ]),
      this.db.countCollection(tablesPath, [
        { field: "isActive", op: "==", value: true },
        { field: "status", op: "==", value: "available" },
      ]),
      this.db.countCollection(menuPath),
      this.db.countCollection(menuPath, [
        { field: "isAvailable", op: "==", value: true },
      ]),
      this.db.countCollection(staffPath, [
        { field: "status", op: "==", value: "active" },
      ]),
      this.db.countCollection(staffPath),
    ]);

    return {
      totalTables,
      inactiveTables,
      occupiedTables,
      availableTables,
      totalMenuItems,
      availableMenuItems,
      activeStaffMembers,
      totalStaffAccounts,
    };
  }

  /* ---- Branch ---- */
  async getBranch(scope: TenantScope): Promise<BranchDoc | null> {
    const raw = await this.db.getDoc<unknown>(
      branchDocPath(scope.restaurantId, scope.branchId),
    );
    return raw ? branchDocSchema.parse(raw) : null;
  }

  async saveBranch(scope: TenantScope, branch: BranchDoc): Promise<void> {
    assertTenantScope(scope, {
      restaurantId: branch.restaurantId,
      branchId: branch.id,
    });
    const validated = branchDocSchema.parse(branch);
    await this.db.setDoc(
      branchDocPath(scope.restaurantId, scope.branchId),
      validated,
    );
  }

  /* ---- Staff ---- */
  async getStaffById(
    scope: TenantScope,
    staffId: string,
  ): Promise<StaffDoc | null> {
    const raw = await this.db.getDoc<unknown>(
      staffDocPath(scope.restaurantId, scope.branchId, staffId),
    );
    return raw ? staffDocSchema.parse(raw) : null;
  }

  async listStaff(scope: TenantScope): Promise<StaffDoc[]> {
    const rows = await this.db.queryCollection<unknown>(
      staffCollectionPath(scope.restaurantId, scope.branchId),
    );
    return rows.map((r) => staffDocSchema.parse(r));
  }

  async saveStaff(scope: TenantScope, staff: StaffDoc): Promise<void> {
    assertTenantScope(scope, staff);
    const validated = staffDocSchema.parse(staff);
    await this.db.setDoc(
      staffDocPath(scope.restaurantId, scope.branchId, validated.staffId),
      validated,
    );
  }

  async queryStaffPaginated(
    scope: TenantScope,
    options: {
      role?: "admin" | "reception" | "kitchen";
      status?: "active" | "inactive";
      search?: string;
      limit?: number;
      cursorStaffId?: string;
    } = {},
  ): Promise<{
    staffMembers: StaffDoc[];
    nextCursor: string | null;
    nextStaffId: string;
  }> {
    const filters: QueryFilter[] = [];
    if (options.role) {
      filters.push({ field: "role", op: "==", value: options.role });
    }
    if (options.status) {
      filters.push({ field: "status", op: "==", value: options.status });
    }

    const allInScope = (
      await this.db.queryCollection<unknown>(
        staffCollectionPath(scope.restaurantId, scope.branchId),
      )
    ).map((r) => staffDocSchema.parse(r));

    const maxNum = allInScope.reduce((max, s) => {
      const m = /(\d+)$/.exec(s.staffId);
      const n = m ? Number.parseInt(m[1], 10) : 1000;
      return Number.isFinite(n) ? Math.max(max, n) : max;
    }, 1000);
    const nextStaffId = `STF-${maxNum + 1}`;

    const q = options.search?.trim().toLowerCase() ?? "";
    const filtered = allInScope
      .filter((m) => {
        if (options.role && m.role !== options.role) return false;
        if (options.status && m.status !== options.status) return false;
        if (
          q &&
          !m.staffId.toLowerCase().includes(q) &&
          !m.name.toLowerCase().includes(q) &&
          !m.email.toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => a.staffId.localeCompare(b.staffId));

    const pageSize = Math.min(100, Math.max(1, options.limit ?? 50));
    const startIdx = options.cursorStaffId
      ? filtered.findIndex((m) => m.staffId > options.cursorStaffId!)
      : 0;
    const sliceStart = startIdx === -1 ? filtered.length : startIdx;
    const page = filtered.slice(sliceStart, sliceStart + pageSize);
    const hasMore = sliceStart + pageSize < filtered.length;

    return {
      staffMembers: page,
      nextCursor: hasMore ? (page[page.length - 1]?.staffId ?? null) : null,
      nextStaffId,
    };
  }

  async createStaffTransaction(
    scope: TenantScope,
    input: {
      staffId: string;
      authUid: string;
      name: string;
      email: string;
      role: "admin" | "reception" | "kitchen";
      status: "active" | "inactive";
    },
    actor: { staffId: string; role: "admin" | "reception" | "kitchen" },
    now: number = Date.now(),
  ): Promise<StaffDoc> {
    const normalizedStaffId = input.staffId.trim().toUpperCase();
    const normalizedEmail = input.email.trim().toLowerCase();
    const normalizedName = input.name.trim();

    return this.db.runTransaction(async (tx) => {
      const sPath = staffDocPath(
        scope.restaurantId,
        scope.branchId,
        normalizedStaffId,
      );
      const existingById = await tx.getDoc<unknown>(sPath);
      if (existingById) {
        throw new RepositoryError(
          409,
          "DUPLICATE_STAFF_ID",
          `Staff ID "${normalizedStaffId}" is already assigned.`,
        );
      }

      const existingByEmail = await tx.queryCollection<unknown>(
        staffCollectionPath(scope.restaurantId, scope.branchId),
        [{ field: "email", op: "==", value: normalizedEmail }],
      );
      if (existingByEmail.length > 0) {
        throw new RepositoryError(
          409,
          "DUPLICATE_EMAIL",
          `Email "${normalizedEmail}" is already registered in this branch.`,
        );
      }

      const doc = staffDocSchema.parse({
        id: normalizedStaffId,
        staffId: normalizedStaffId,
        authUid: input.authUid,
        name: normalizedName,
        email: normalizedEmail,
        role: input.role,
        status: input.status,
        restaurantId: scope.restaurantId,
        branchId: scope.branchId,
        createdAt: now,
        updatedAt: now,
      });

      await tx.setDoc(sPath, doc);

      const log = auditLogDocSchema.parse({
        id: `log_${randomUUID().replace(/-/g, "").slice(0, 14)}`,
        restaurantId: scope.restaurantId,
        branchId: scope.branchId,
        actorStaffId: actor.staffId,
        actorRole: actor.role,
        action: "staff.create",
        targetCollection: "staff",
        targetId: doc.staffId,
        summary: `Created staff ${doc.staffId} (${doc.role}, ${doc.status})`,
        metadata: { staffId: doc.staffId, role: doc.role, status: doc.status },
        createdAt: now,
      });
      await tx.setDoc(
        auditLogDocPath(scope.restaurantId, scope.branchId, log.id),
        log,
      );

      return doc;
    });
  }

  async updateStaffTransaction(
    scope: TenantScope,
    input: {
      staffId: string;
      name?: string;
      email?: string;
      role?: "admin" | "reception" | "kitchen";
      status?: "active" | "inactive";
      passwordReset?: boolean;
    },
    actor: { staffId: string; role: "admin" | "reception" | "kitchen" },
    now: number = Date.now(),
  ): Promise<{
    previous: StaffDoc;
    updated: StaffDoc;
    roleChanged: boolean;
    statusChanged: boolean;
  }> {
    const normalizedId = input.staffId.trim().toUpperCase();

    return this.db.runTransaction(async (tx) => {
      const sPath = staffDocPath(
        scope.restaurantId,
        scope.branchId,
        normalizedId,
      );
      const raw = await tx.getDoc<unknown>(sPath);
      if (!raw) {
        throw new RepositoryError(
          404,
          "NOT_FOUND",
          `Staff member "${normalizedId}" not found.`,
        );
      }
      const existing = staffDocSchema.parse(raw);
      assertTenantScope(scope, existing);

      const nextName =
        input.name !== undefined ? input.name.trim() : existing.name;
      if (!nextName) {
        throw new RepositoryError(
          400,
          "INVALID_INPUT",
          "Staff name cannot be empty.",
        );
      }

      const nextEmail =
        input.email !== undefined
          ? input.email.trim().toLowerCase()
          : existing.email;
      const nextRole = input.role ?? existing.role;
      const nextStatus = input.status ?? existing.status;

      if (nextEmail !== existing.email) {
        const emailMatches = (
          await tx.queryCollection<unknown>(
            staffCollectionPath(scope.restaurantId, scope.branchId),
            [{ field: "email", op: "==", value: nextEmail }],
          )
        ).map((r) => staffDocSchema.parse(r));
        if (emailMatches.some((m) => m.staffId !== existing.staffId)) {
          throw new RepositoryError(
            409,
            "DUPLICATE_EMAIL",
            `Email "${nextEmail}" is already assigned to another staff member.`,
          );
        }
      }

      // Prevent deactivating or demoting the last active admin in this branch
      const isLosingAdminPrivilege =
        existing.role === "admin" &&
        existing.status === "active" &&
        (nextRole !== "admin" || nextStatus === "inactive");

      if (isLosingAdminPrivilege) {
        const activeAdmins = (
          await tx.queryCollection<unknown>(
            staffCollectionPath(scope.restaurantId, scope.branchId),
            [
              { field: "role", op: "==", value: "admin" },
              { field: "status", op: "==", value: "active" },
            ],
          )
        ).map((r) => staffDocSchema.parse(r));

        if (activeAdmins.length <= 1) {
          throw new RepositoryError(
            409,
            "LAST_ACTIVE_ADMIN",
            "Cannot deactivate or demote the last active admin in this branch.",
          );
        }
      }

      const updated = staffDocSchema.parse({
        ...existing,
        name: nextName,
        email: nextEmail,
        role: nextRole,
        status: nextStatus,
        updatedAt: now,
      });

      const roleChanged = nextRole !== existing.role;
      const statusChanged = nextStatus !== existing.status;
      const profileChanged =
        nextName !== existing.name ||
        nextEmail !== existing.email ||
        Boolean(input.passwordReset);

      const logs: AuditLogDoc[] = [];
      if (profileChanged) {
        logs.push(
          auditLogDocSchema.parse({
            id: `log_${randomUUID().replace(/-/g, "").slice(0, 14)}`,
            restaurantId: scope.restaurantId,
            branchId: scope.branchId,
            actorStaffId: actor.staffId,
            actorRole: actor.role,
            action: "staff.update",
            targetCollection: "staff",
            targetId: updated.staffId,
            summary: `Updated profile for ${updated.staffId}`,
            metadata: {
              nameChanged: nextName !== existing.name,
              emailChanged: nextEmail !== existing.email,
              passwordReset: Boolean(input.passwordReset),
            },
            createdAt: now,
          }),
        );
      }
      if (roleChanged) {
        logs.push(
          auditLogDocSchema.parse({
            id: `log_${randomUUID().replace(/-/g, "").slice(0, 14)}`,
            restaurantId: scope.restaurantId,
            branchId: scope.branchId,
            actorStaffId: actor.staffId,
            actorRole: actor.role,
            action: "staff.role_change",
            targetCollection: "staff",
            targetId: updated.staffId,
            summary: `Changed role for ${updated.staffId} from ${existing.role} to ${nextRole}`,
            metadata: { fromRole: existing.role, toRole: nextRole },
            createdAt: now,
          }),
        );
      }
      if (statusChanged) {
        logs.push(
          auditLogDocSchema.parse({
            id: `log_${randomUUID().replace(/-/g, "").slice(0, 14)}`,
            restaurantId: scope.restaurantId,
            branchId: scope.branchId,
            actorStaffId: actor.staffId,
            actorRole: actor.role,
            action:
              nextStatus === "active" ? "staff.activate" : "staff.deactivate",
            targetCollection: "staff",
            targetId: updated.staffId,
            summary: `${nextStatus === "active" ? "Activated" : "Deactivated"} staff ${updated.staffId}`,
            createdAt: now,
          }),
        );
      }

      await tx.setDoc(sPath, updated);
      for (const log of logs) {
        await tx.setDoc(
          auditLogDocPath(scope.restaurantId, scope.branchId, log.id),
          log,
        );
      }

      return {
        previous: existing,
        updated,
        roleChanged,
        statusChanged,
      };
    });
  }

  async rollbackStaffDocTransaction(
    scope: TenantScope,
    previous: StaffDoc,
    expectedUpdated: StaffDoc,
    actor: { staffId: string; role: "admin" | "reception" | "kitchen" },
    failedStage: string,
    now: number = Date.now(),
  ): Promise<{ rolledBack: boolean }> {
    assertTenantScope(scope, previous);
    const sPath = staffDocPath(
      scope.restaurantId,
      scope.branchId,
      previous.staffId,
    );
    return this.db.runTransaction(async (tx) => {
      const currentRaw = await tx.getDoc<unknown>(sPath);
      const current = currentRaw ? staffDocSchema.parse(currentRaw) : null;
      const matchesExpected =
        current !== null &&
        current.updatedAt === expectedUpdated.updatedAt &&
        current.name === expectedUpdated.name &&
        current.email === expectedUpdated.email &&
        current.role === expectedUpdated.role &&
        current.status === expectedUpdated.status;

      if (!matchesExpected) {
        const log = auditLogDocSchema.parse({
          id: `log_${randomUUID().replace(/-/g, "").slice(0, 14)}`,
          restaurantId: scope.restaurantId,
          branchId: scope.branchId,
          actorStaffId: actor.staffId,
          actorRole: actor.role,
          action: "staff.sync_inconsistency",
          targetCollection: "staff",
          targetId: previous.staffId,
          summary: `Skipped stale Firestore rollback for ${previous.staffId} because a newer update exists`,
          metadata: {
            reason: "stale_rollback_skipped",
            failedStage,
            expectedUpdatedAt: expectedUpdated.updatedAt,
            actualUpdatedAt: current?.updatedAt ?? null,
            recoveryAction: "reconcile_staff_auth_and_firestore",
          },
          createdAt: now,
        });
        await tx.setDoc(
          auditLogDocPath(scope.restaurantId, scope.branchId, log.id),
          log,
        );
        return { rolledBack: false };
      }

      await tx.setDoc(
        sPath,
        staffDocSchema.parse({ ...previous, updatedAt: now }),
      );
      const log = auditLogDocSchema.parse({
        id: `log_${randomUUID().replace(/-/g, "").slice(0, 14)}`,
        restaurantId: scope.restaurantId,
        branchId: scope.branchId,
        actorStaffId: actor.staffId,
        actorRole: actor.role,
        action: "staff.sync_rollback",
        targetCollection: "staff",
        targetId: previous.staffId,
        summary: `Rolled back Firestore staff profile for ${previous.staffId} after Auth sync failure`,
        metadata: { failedStage },
        createdAt: now,
      });
      await tx.setDoc(
        auditLogDocPath(scope.restaurantId, scope.branchId, log.id),
        log,
      );
      return { rolledBack: true };
    });
  }

  async recordStaffRecoveryAuditLog(
    scope: TenantScope,
    input: {
      staffId: string;
      action: string;
      summary: string;
      metadata?: Record<string, unknown>;
    },
    actor: { staffId: string; role: "admin" | "reception" | "kitchen" },
    now: number = Date.now(),
  ): Promise<void> {
    const log = auditLogDocSchema.parse({
      id: `log_${randomUUID().replace(/-/g, "").slice(0, 14)}`,
      restaurantId: scope.restaurantId,
      branchId: scope.branchId,
      actorStaffId: actor.staffId,
      actorRole: actor.role,
      action: input.action,
      targetCollection: "staff",
      targetId: input.staffId,
      summary: input.summary,
      metadata: input.metadata,
      createdAt: now,
    });
    await this.db.setDoc(
      auditLogDocPath(scope.restaurantId, scope.branchId, log.id),
      log,
    );
  }

  /* ---- Tables & Sessions ---- */
  async getTableById(
    scope: TenantScope,
    tableId: string,
  ): Promise<TableDoc | null> {
    const raw = await this.db.getDoc<unknown>(
      tableDocPath(scope.restaurantId, scope.branchId, tableId),
    );
    return raw ? tableDocSchema.parse(raw) : null;
  }

  async listActiveTables(scope: TenantScope): Promise<TableDoc[]> {
    const rows = await this.db.queryCollection<unknown>(
      tablesCollectionPath(scope.restaurantId, scope.branchId),
      [{ field: "isActive", op: "==", value: true }],
    );
    return rows.map((r) => tableDocSchema.parse(r));
  }

  async findTableByQrCode(
    scope: TenantScope,
    qrCodeId: string,
  ): Promise<TableDoc | null> {
    const rows = await this.db.queryCollection<unknown>(
      tablesCollectionPath(scope.restaurantId, scope.branchId),
      [{ field: "qrCodeId", op: "==", value: qrCodeId }],
    );
    return rows[0] ? tableDocSchema.parse(rows[0]) : null;
  }

  async saveTable(scope: TenantScope, table: TableDoc): Promise<void> {
    assertTenantScope(scope, table);
    const validated = tableDocSchema.parse(table);
    await this.db.setDoc(
      tableDocPath(scope.restaurantId, scope.branchId, validated.id),
      validated,
    );
  }

  async createTableTransaction(
    scope: TenantScope,
    input: {
      number: string;
      floorId: string;
      capacity: number;
      shape?: "round" | "square" | "rectangular";
    },
    actor: { staffId: string; role: "admin" | "reception" | "kitchen" },
    now: number = Date.now(),
  ): Promise<TableDoc> {
    const number = input.number.trim();
    if (!number) {
      throw new RepositoryError(
        400,
        "INVALID_INPUT",
        "Table name or number is required.",
      );
    }
    const rawFloor = input.floorId.trim();
    if (!rawFloor) {
      throw new RepositoryError(400, "INVALID_INPUT", "Floor is required.");
    }
    const capacity = Math.floor(input.capacity);
    if (!Number.isFinite(capacity) || capacity < 1 || capacity > 24) {
      throw new RepositoryError(
        400,
        "INVALID_INPUT",
        "Seating capacity must be between 1 and 24.",
      );
    }

    return this.db.runTransaction(async (tx) => {
      const colPath = tablesCollectionPath(scope.restaurantId, scope.branchId);
      const bPath = branchDocPath(scope.restaurantId, scope.branchId);
      const [existing, rawBranch] = await Promise.all([
        tx.queryCollection<unknown>(colPath),
        tx.getDoc<unknown>(bPath),
      ]);
      const parsedTables = existing.map((r) => tableDocSchema.parse(r));
      const branch = rawBranch ? branchDocSchema.parse(rawBranch) : null;

      let resolvedFloorId = rawFloor;
      let nextBranch: BranchDoc | null = null;
      if (branch) {
        const matched = branch.floors.find(
          (f) =>
            f.id.toLowerCase() === rawFloor.toLowerCase() ||
            f.name.toLowerCase() === rawFloor.toLowerCase(),
        );
        if (matched) {
          resolvedFloorId = matched.id;
        } else {
          const slug =
            rawFloor
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, "-")
              .replace(/^-|-$/g, "") ||
            `floor-${randomUUID().replace(/-/g, "").slice(0, 6)}`;
          resolvedFloorId = slug;
          nextBranch = branchDocSchema.parse({
            ...branch,
            floors: [
              ...branch.floors,
              {
                id: slug,
                name: rawFloor,
                shortLabel: rawFloor.slice(0, 12),
                description: "",
                width: 1000,
                height: 620,
              },
            ],
            updatedAt: now,
          });
        }
      }

      if (
        parsedTables.some(
          (t) => t.number.trim().toLowerCase() === number.toLowerCase(),
        )
      ) {
        throw new RepositoryError(
          409,
          "DUPLICATE_TABLE",
          `A table named "${number}" already exists in this branch.`,
        );
      }

      const existingQr = new Set(parsedTables.map((t) => t.qrCodeId));
      let qrCodeId = `qr_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
      while (existingQr.has(qrCodeId)) {
        qrCodeId = `qr_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
      }

      const floorCount = parsedTables.filter(
        (t) => t.floorId === resolvedFloorId,
      ).length;
      const col = floorCount % 4;
      const row = Math.floor(floorCount / 4);

      const tableId = `tbl_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
      const table = tableDocSchema.parse({
        id: tableId,
        restaurantId: scope.restaurantId,
        branchId: scope.branchId,
        number,
        floorId: resolvedFloorId,
        shape: input.shape ?? "rectangular",
        x: 70 + col * 180,
        y: 66 + row * 150,
        width: 112,
        height: 112,
        capacity,
        status: "available",
        isActive: true,
        qrCodeId,
        createdAt: now,
        updatedAt: now,
      });

      if (nextBranch) {
        await tx.setDoc(bPath, nextBranch);
      }

      await tx.setDoc(
        tableDocPath(scope.restaurantId, scope.branchId, table.id),
        table,
      );

      const log = auditLogDocSchema.parse({
        id: `log_${randomUUID().replace(/-/g, "").slice(0, 14)}`,
        restaurantId: scope.restaurantId,
        branchId: scope.branchId,
        actorStaffId: actor.staffId,
        actorRole: actor.role,
        action: "table.create",
        targetCollection: "tables",
        targetId: table.id,
        summary: `Created table ${table.number} (${table.capacity} seats, ${table.floorId})`,
        metadata: { number: table.number, floorId: table.floorId, capacity },
        createdAt: now,
      });
      await tx.setDoc(
        auditLogDocPath(scope.restaurantId, scope.branchId, log.id),
        log,
      );

      return table;
    });
  }

  async updateTableTransaction(
    scope: TenantScope,
    input: {
      tableId: string;
      number?: string;
      floorId?: string;
      capacity?: number;
    },
    actor: { staffId: string; role: "admin" | "reception" | "kitchen" },
    now: number = Date.now(),
  ): Promise<TableDoc> {
    return this.db.runTransaction(async (tx) => {
      const tPath = tableDocPath(
        scope.restaurantId,
        scope.branchId,
        input.tableId,
      );
      const raw = await tx.getDoc<unknown>(tPath);
      if (!raw) {
        throw new RepositoryError(404, "NOT_FOUND", "Table not found.");
      }
      const existing = tableDocSchema.parse(raw);
      assertTenantScope(scope, existing);

      const nextNumber =
        input.number !== undefined ? input.number.trim() : existing.number;
      if (!nextNumber) {
        throw new RepositoryError(
          400,
          "INVALID_INPUT",
          "Table name or number cannot be empty.",
        );
      }

      const nextCapacity =
        input.capacity !== undefined
          ? Math.floor(input.capacity)
          : existing.capacity;
      if (
        !Number.isFinite(nextCapacity) ||
        nextCapacity < 1 ||
        nextCapacity > 24
      ) {
        throw new RepositoryError(
          400,
          "INVALID_INPUT",
          "Seating capacity must be between 1 and 24.",
        );
      }

      const rawFloor =
        input.floorId !== undefined ? input.floorId.trim() : existing.floorId;
      if (!rawFloor) {
        throw new RepositoryError(
          400,
          "INVALID_INPUT",
          "Floor cannot be empty.",
        );
      }

      const bPath = branchDocPath(scope.restaurantId, scope.branchId);
      const rawBranch = await tx.getDoc<unknown>(bPath);
      const branch = rawBranch ? branchDocSchema.parse(rawBranch) : null;
      let nextFloorId = rawFloor;
      let nextBranch: BranchDoc | null = null;
      if (branch && input.floorId !== undefined) {
        const matched = branch.floors.find(
          (f) =>
            f.id.toLowerCase() === rawFloor.toLowerCase() ||
            f.name.toLowerCase() === rawFloor.toLowerCase(),
        );
        if (matched) {
          nextFloorId = matched.id;
        } else {
          const slug =
            rawFloor
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, "-")
              .replace(/^-|-$/g, "") ||
            `floor-${randomUUID().replace(/-/g, "").slice(0, 6)}`;
          nextFloorId = slug;
          nextBranch = branchDocSchema.parse({
            ...branch,
            floors: [
              ...branch.floors,
              {
                id: slug,
                name: rawFloor,
                shortLabel: rawFloor.slice(0, 12),
                description: "",
                width: 1000,
                height: 620,
              },
            ],
            updatedAt: now,
          });
        }
      }

      if (nextFloorId !== existing.floorId) {
        if (
          existing.status !== "available" ||
          existing.activeSessionId ||
          existing.combinedGroupId
        ) {
          throw new RepositoryError(
            409,
            "TABLE_IN_USE",
            `Cannot move ${existing.number} to another floor while occupied or grouped.`,
          );
        }
        const unpaidBills = await tx.queryCollection<unknown>(
          billsCollectionPath(scope.restaurantId, scope.branchId),
          [
            { field: "tableId", op: "==", value: existing.id },
            { field: "status", op: "!=", value: "paid" },
          ],
        );
        if (unpaidBills.length > 0) {
          throw new RepositoryError(
            409,
            "UNPAID_BILL_EXISTS",
            `Cannot move ${existing.number} while an unpaid bill exists.`,
          );
        }
      }

      const allTables = await tx.queryCollection<unknown>(
        tablesCollectionPath(scope.restaurantId, scope.branchId),
      );
      if (
        allTables
          .map((r) => tableDocSchema.parse(r))
          .some(
            (t) =>
              t.id !== existing.id &&
              t.number.trim().toLowerCase() === nextNumber.toLowerCase(),
          )
      ) {
        throw new RepositoryError(
          409,
          "DUPLICATE_TABLE",
          `A table named "${nextNumber}" already exists in this branch.`,
        );
      }

      // Preserve protected system fields (id, restaurantId, branchId, qrCodeId, status, activeSessionId, combinedGroupId, createdAt)
      const updated = tableDocSchema.parse({
        ...existing,
        number: nextNumber,
        floorId: nextFloorId,
        capacity: nextCapacity,
        updatedAt: now,
      });

      if (nextBranch) {
        await tx.setDoc(bPath, nextBranch);
      }

      await tx.setDoc(tPath, updated);

      const log = auditLogDocSchema.parse({
        id: `log_${randomUUID().replace(/-/g, "").slice(0, 14)}`,
        restaurantId: scope.restaurantId,
        branchId: scope.branchId,
        actorStaffId: actor.staffId,
        actorRole: actor.role,
        action: "table.update",
        targetCollection: "tables",
        targetId: updated.id,
        summary: `Updated table ${updated.number} (${updated.capacity} seats, ${updated.floorId})`,
        metadata: {
          before: {
            number: existing.number,
            floorId: existing.floorId,
            capacity: existing.capacity,
          },
          after: {
            number: updated.number,
            floorId: updated.floorId,
            capacity: updated.capacity,
          },
        },
        createdAt: now,
      });
      await tx.setDoc(
        auditLogDocPath(scope.restaurantId, scope.branchId, log.id),
        log,
      );

      return updated;
    });
  }

  async deleteTableIfEligible(
    scope: TenantScope,
    tableId: string,
    actor?: { staffId: string; role: "admin" | "reception" | "kitchen" },
    now: number = Date.now(),
  ): Promise<void> {
    await this.db.runTransaction(async (tx) => {
      const path = tableDocPath(scope.restaurantId, scope.branchId, tableId);
      const raw = await tx.getDoc<unknown>(path);
      if (!raw) {
        throw new RepositoryError(404, "NOT_FOUND", "Table not found.");
      }
      const table = tableDocSchema.parse(raw);
      assertTenantScope(scope, table);

      if (
        table.status !== "available" ||
        table.activeSessionId ||
        table.combinedGroupId
      ) {
        throw new RepositoryError(
          409,
          "TABLE_IN_USE",
          `Cannot delete ${table.number} while occupied, active, or grouped.`,
        );
      }

      const allSessions = (
        await tx.queryCollection<unknown>(
          tableSessionsCollectionPath(scope.restaurantId, scope.branchId),
        )
      )
        .map((r) => tableSessionDocSchema.parse(r))
        .filter((s) => s.tableIds.includes(tableId));

      if (allSessions.some((s) => s.status === "active")) {
        throw new RepositoryError(
          409,
          "ACTIVE_SESSION_EXISTS",
          `Cannot delete ${table.number} while it belongs to an active table session.`,
        );
      }
      const relatedSessionIds = new Set(allSessions.map((s) => s.id));

      const relatedGroups = (
        await tx.queryCollection<unknown>(
          combinedGroupsCollectionPath(scope.restaurantId, scope.branchId),
        )
      )
        .map((r) => combinedGroupDocSchema.parse(r))
        .filter((g) => g.tableIds.includes(tableId));

      if (
        relatedGroups.some(
          (g) =>
            g.status === "occupied" ||
            g.isTemporary ||
            Boolean(g.activeSessionId),
        )
      ) {
        throw new RepositoryError(
          409,
          "COMBINED_GROUP_ACTIVE",
          `Cannot delete ${table.number} while it belongs to an active combined group.`,
        );
      }
      const relatedGroupIds = new Set(relatedGroups.map((g) => g.id));

      const unpaidOrders = (
        await tx.queryCollection<unknown>(
          ordersCollectionPath(scope.restaurantId, scope.branchId),
          [{ field: "paid", op: "==", value: false }],
        )
      )
        .map((r) => orderDocSchema.parse(r))
        .filter(
          (o) =>
            o.tableId === tableId ||
            relatedSessionIds.has(o.sessionId) ||
            (o.combinedGroupId
              ? relatedGroupIds.has(o.combinedGroupId)
              : false),
        );

      if (unpaidOrders.length > 0) {
        throw new RepositoryError(
          409,
          "ACTIVE_ORDER_EXISTS",
          `Cannot delete ${table.number} while an active unpaid order exists.`,
        );
      }

      const unpaidBills = (
        await tx.queryCollection<unknown>(
          billsCollectionPath(scope.restaurantId, scope.branchId),
          [{ field: "status", op: "!=", value: "paid" }],
        )
      )
        .map((r) => billDocSchema.parse(r))
        .filter(
          (b) =>
            b.tableId === tableId ||
            relatedSessionIds.has(b.sessionId) ||
            (b.combinedGroupId
              ? relatedGroupIds.has(b.combinedGroupId)
              : false),
        );

      if (unpaidBills.length > 0) {
        throw new RepositoryError(
          409,
          "UNPAID_BILL_EXISTS",
          `Cannot delete ${table.number} while an unpaid or partially paid bill exists.`,
        );
      }

      await tx.deleteDoc(path);

      if (actor) {
        const log = auditLogDocSchema.parse({
          id: `log_${randomUUID().replace(/-/g, "").slice(0, 14)}`,
          restaurantId: scope.restaurantId,
          branchId: scope.branchId,
          actorStaffId: actor.staffId,
          actorRole: actor.role,
          action: "table.delete",
          targetCollection: "tables",
          targetId: table.id,
          summary: `Deleted table ${table.number} (historical orders/bills preserved)`,
          metadata: { number: table.number, floorId: table.floorId },
          createdAt: now,
        });
        await tx.setDoc(
          auditLogDocPath(scope.restaurantId, scope.branchId, log.id),
          log,
        );
      }
    });
  }

  async closeSessionAndInvalidateCustomer(
    scope: TenantScope,
    sessionId: string,
    now: number = Date.now(),
    actor?: { staffId: string; role: "admin" | "reception" | "kitchen" },
  ): Promise<TableSessionDoc> {
    return this.db.runTransaction(async (tx) => {
      const sessPath = tableSessionDocPath(
        scope.restaurantId,
        scope.branchId,
        sessionId,
      );
      const rawSess = await tx.getDoc<unknown>(sessPath);
      if (!rawSess) {
        throw new RepositoryError(
          404,
          "SESSION_NOT_FOUND",
          "Table session not found.",
        );
      }
      const session = tableSessionDocSchema.parse(rawSess);
      assertTenantScope(scope, session);

      if (session.status === "closed") {
        throw new RepositoryError(
          409,
          "SESSION_ALREADY_CLOSED",
          "Table session is already closed.",
        );
      }

      const unpaidBills = await tx.queryCollection<unknown>(
        billsCollectionPath(scope.restaurantId, scope.branchId),
        [
          { field: "sessionId", op: "==", value: sessionId },
          { field: "status", op: "!=", value: "paid" },
        ],
      );
      if (unpaidBills.length > 0) {
        throw new RepositoryError(
          409,
          "UNPAID_BILL_BLOCKS_RELEASE",
          "Cannot release table session while an unpaid or pending bill exists.",
        );
      }

      // Read all table documents before performing any transaction writes
      const tablesToRelease: { path: string; table: TableDoc }[] = [];
      for (const tid of session.tableIds) {
        const tPath = tableDocPath(scope.restaurantId, scope.branchId, tid);
        const rawTable = await tx.getDoc<unknown>(tPath);
        if (rawTable) {
          tablesToRelease.push({
            path: tPath,
            table: tableDocSchema.parse(rawTable),
          });
        }
      }

      const closedSession: TableSessionDoc = {
        ...session,
        status: "closed",
        customerAccessVersion: session.customerAccessVersion + 1,
        assistanceRequested: false,
        assistanceStatus: "resolved",
        closedAt: now,
      };
      await tx.setDoc(sessPath, closedSession);

      if (session.combinedGroupId) {
        await tx.deleteDoc(
          combinedGroupDocPath(
            scope.restaurantId,
            scope.branchId,
            session.combinedGroupId,
          ),
        );
      }

      for (const { path: tPath, table: t } of tablesToRelease) {
        const nextTable: TableDoc = {
          ...t,
          status: "available",
          activeSessionId: undefined,
          combinedGroupId: undefined,
          updatedAt: now,
        };
        await tx.setDoc(tPath, nextTable);
      }

      if (actor) {
        const log = auditLogDocSchema.parse({
          id: `log_${randomUUID().replace(/-/g, "").slice(0, 14)}`,
          restaurantId: scope.restaurantId,
          branchId: scope.branchId,
          actorStaffId: actor.staffId,
          actorRole: actor.role,
          action: "table.release",
          targetCollection: "tableSessions",
          targetId: session.id,
          summary: `Released session ${session.id} (${session.tableIds.join(", ")})`,
          metadata: {
            tableIds: session.tableIds,
            combinedGroupId: session.combinedGroupId ?? null,
          },
          createdAt: now,
        });
        await tx.setDoc(
          auditLogDocPath(scope.restaurantId, scope.branchId, log.id),
          log,
        );
      }

      return closedSession;
    });
  }

  /* ---- Menu ---- */
  async saveCategory(
    scope: TenantScope,
    category: MenuCategoryDoc,
  ): Promise<void> {
    assertTenantScope(scope, category);
    const validated = menuCategoryDocSchema.parse(category);
    await this.db.setDoc(
      menuCategoryDocPath(scope.restaurantId, scope.branchId, validated.id),
      validated,
    );
  }

  async listCategories(scope: TenantScope): Promise<MenuCategoryDoc[]> {
    const rows = await this.db.queryCollection<unknown>(
      menuCategoriesCollectionPath(scope.restaurantId, scope.branchId),
    );
    return rows.map((r) => menuCategoryDocSchema.parse(r));
  }

  async saveMenuItem(scope: TenantScope, item: MenuItemDoc): Promise<void> {
    assertTenantScope(scope, item);
    const validated = menuItemDocSchema.parse(item);
    await this.db.setDoc(
      menuItemDocPath(scope.restaurantId, scope.branchId, validated.id),
      validated,
    );
  }

  async listMenuItems(scope: TenantScope): Promise<MenuItemDoc[]> {
    const rows = await this.db.queryCollection<unknown>(
      menuItemsCollectionPath(scope.restaurantId, scope.branchId),
    );
    return rows.map((r) => menuItemDocSchema.parse(r));
  }

  async createCategoryTransaction(
    scope: TenantScope,
    input: { name: string; description?: string; sortOrder?: number },
    actor: { staffId: string; role: "admin" | "reception" | "kitchen" },
    now: number = Date.now(),
  ): Promise<MenuCategoryDoc> {
    const name = input.name.trim();
    if (!name) {
      throw new RepositoryError(
        400,
        "INVALID_INPUT",
        "Category name is required.",
      );
    }

    return this.db.runTransaction(async (tx) => {
      const colPath = menuCategoriesCollectionPath(
        scope.restaurantId,
        scope.branchId,
      );
      const existing = (await tx.queryCollection<unknown>(colPath)).map((r) =>
        menuCategoryDocSchema.parse(r),
      );

      if (
        existing.some((c) => c.name.trim().toLowerCase() === name.toLowerCase())
      ) {
        throw new RepositoryError(
          409,
          "DUPLICATE_CATEGORY",
          `Category "${name}" already exists.`,
        );
      }

      const maxSort = existing.reduce(
        (max, c) => Math.max(max, c.sortOrder),
        0,
      );
      const category = menuCategoryDocSchema.parse({
        id: `cat_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
        restaurantId: scope.restaurantId,
        branchId: scope.branchId,
        name,
        description: input.description?.trim() || undefined,
        sortOrder: input.sortOrder ?? maxSort + 1,
        createdAt: now,
        updatedAt: now,
      });

      await tx.setDoc(
        menuCategoryDocPath(scope.restaurantId, scope.branchId, category.id),
        category,
      );

      const log = auditLogDocSchema.parse({
        id: `log_${randomUUID().replace(/-/g, "").slice(0, 14)}`,
        restaurantId: scope.restaurantId,
        branchId: scope.branchId,
        actorStaffId: actor.staffId,
        actorRole: actor.role,
        action: "menu_category.create",
        targetCollection: "menuCategories",
        targetId: category.id,
        summary: `Created category ${category.name}`,
        createdAt: now,
      });
      await tx.setDoc(
        auditLogDocPath(scope.restaurantId, scope.branchId, log.id),
        log,
      );

      return category;
    });
  }

  async updateCategoryTransaction(
    scope: TenantScope,
    input: {
      categoryId: string;
      name: string;
      description?: string;
      sortOrder?: number;
    },
    actor: { staffId: string; role: "admin" | "reception" | "kitchen" },
    now: number = Date.now(),
  ): Promise<MenuCategoryDoc> {
    const name = input.name.trim();
    if (!name) {
      throw new RepositoryError(
        400,
        "INVALID_INPUT",
        "Category name is required.",
      );
    }

    return this.db.runTransaction(async (tx) => {
      const cPath = menuCategoryDocPath(
        scope.restaurantId,
        scope.branchId,
        input.categoryId,
      );
      const raw = await tx.getDoc<unknown>(cPath);
      if (!raw) {
        throw new RepositoryError(404, "NOT_FOUND", "Category not found.");
      }
      const existing = menuCategoryDocSchema.parse(raw);
      assertTenantScope(scope, existing);

      const allCats = (
        await tx.queryCollection<unknown>(
          menuCategoriesCollectionPath(scope.restaurantId, scope.branchId),
        )
      ).map((r) => menuCategoryDocSchema.parse(r));

      if (
        allCats.some(
          (c) =>
            c.id !== existing.id &&
            c.name.trim().toLowerCase() === name.toLowerCase(),
        )
      ) {
        throw new RepositoryError(
          409,
          "DUPLICATE_CATEGORY",
          `Category "${name}" already exists.`,
        );
      }

      const updated = menuCategoryDocSchema.parse({
        ...existing,
        name,
        description: input.description?.trim() || undefined,
        sortOrder: input.sortOrder ?? existing.sortOrder,
        updatedAt: now,
      });

      await tx.setDoc(cPath, updated);

      const log = auditLogDocSchema.parse({
        id: `log_${randomUUID().replace(/-/g, "").slice(0, 14)}`,
        restaurantId: scope.restaurantId,
        branchId: scope.branchId,
        actorStaffId: actor.staffId,
        actorRole: actor.role,
        action: "menu_category.update",
        targetCollection: "menuCategories",
        targetId: updated.id,
        summary: `Updated category ${updated.name}`,
        createdAt: now,
      });
      await tx.setDoc(
        auditLogDocPath(scope.restaurantId, scope.branchId, log.id),
        log,
      );

      return updated;
    });
  }

  async deleteCategoryTransaction(
    scope: TenantScope,
    categoryId: string,
    actor: { staffId: string; role: "admin" | "reception" | "kitchen" },
    now: number = Date.now(),
  ): Promise<void> {
    await this.db.runTransaction(async (tx) => {
      const cPath = menuCategoryDocPath(
        scope.restaurantId,
        scope.branchId,
        categoryId,
      );
      const raw = await tx.getDoc<unknown>(cPath);
      if (!raw) {
        throw new RepositoryError(404, "NOT_FOUND", "Category not found.");
      }
      const existing = menuCategoryDocSchema.parse(raw);
      assertTenantScope(scope, existing);

      const itemsInCategory = await tx.queryCollection<unknown>(
        menuItemsCollectionPath(scope.restaurantId, scope.branchId),
        [{ field: "categoryId", op: "==", value: categoryId }],
      );
      if (itemsInCategory.length > 0) {
        throw new RepositoryError(
          409,
          "CATEGORY_NOT_EMPTY",
          `Cannot delete "${existing.name}" while ${itemsInCategory.length} dish(es) belong to it. Reassign dishes first.`,
        );
      }

      await tx.deleteDoc(cPath);

      const log = auditLogDocSchema.parse({
        id: `log_${randomUUID().replace(/-/g, "").slice(0, 14)}`,
        restaurantId: scope.restaurantId,
        branchId: scope.branchId,
        actorStaffId: actor.staffId,
        actorRole: actor.role,
        action: "menu_category.delete",
        targetCollection: "menuCategories",
        targetId: existing.id,
        summary: `Deleted empty category ${existing.name}`,
        createdAt: now,
      });
      await tx.setDoc(
        auditLogDocPath(scope.restaurantId, scope.branchId, log.id),
        log,
      );
    });
  }

  async createMenuItemTransaction(
    scope: TenantScope,
    input: {
      categoryId: string;
      name: string;
      description?: string;
      pricePaise: number;
      imageUrl?: string;
      isAvailable?: boolean;
    },
    actor: { staffId: string; role: "admin" | "reception" | "kitchen" },
    now: number = Date.now(),
  ): Promise<MenuItemDoc> {
    const name = input.name.trim();
    if (!name) {
      throw new RepositoryError(400, "INVALID_INPUT", "Dish name is required.");
    }
    if (!Number.isInteger(input.pricePaise) || input.pricePaise <= 0) {
      throw new RepositoryError(
        400,
        "INVALID_PRICE",
        "Selling price must be a positive integer in paise.",
      );
    }

    return this.db.runTransaction(async (tx) => {
      const catRaw = await tx.getDoc<unknown>(
        menuCategoryDocPath(
          scope.restaurantId,
          scope.branchId,
          input.categoryId,
        ),
      );
      if (!catRaw) {
        throw new RepositoryError(
          404,
          "CATEGORY_NOT_FOUND",
          "Selected menu category does not exist.",
        );
      }
      const category = menuCategoryDocSchema.parse(catRaw);
      assertTenantScope(scope, category);

      const item = menuItemDocSchema.parse({
        id: `dish_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
        restaurantId: scope.restaurantId,
        branchId: scope.branchId,
        categoryId: category.id,
        name,
        description: input.description?.trim() ?? "",
        pricePaise: input.pricePaise,
        imageUrl: input.imageUrl?.trim() || undefined,
        isAvailable: input.isAvailable ?? true,
        createdAt: now,
        updatedAt: now,
      });

      await tx.setDoc(
        menuItemDocPath(scope.restaurantId, scope.branchId, item.id),
        item,
      );

      const log = auditLogDocSchema.parse({
        id: `log_${randomUUID().replace(/-/g, "").slice(0, 14)}`,
        restaurantId: scope.restaurantId,
        branchId: scope.branchId,
        actorStaffId: actor.staffId,
        actorRole: actor.role,
        action: "menu_item.create",
        targetCollection: "menuItems",
        targetId: item.id,
        summary: `Created dish ${item.name} (${item.pricePaise} paise)`,
        createdAt: now,
      });
      await tx.setDoc(
        auditLogDocPath(scope.restaurantId, scope.branchId, log.id),
        log,
      );

      return item;
    });
  }

  async updateMenuItemTransaction(
    scope: TenantScope,
    input: {
      itemId: string;
      categoryId?: string;
      name?: string;
      description?: string;
      pricePaise?: number;
      imageUrl?: string;
      isAvailable?: boolean;
    },
    actor: { staffId: string; role: "admin" | "reception" | "kitchen" },
    now: number = Date.now(),
  ): Promise<MenuItemDoc> {
    if (
      input.pricePaise !== undefined &&
      (!Number.isInteger(input.pricePaise) || input.pricePaise <= 0)
    ) {
      throw new RepositoryError(
        400,
        "INVALID_PRICE",
        "Selling price must be a positive integer in paise.",
      );
    }

    return this.db.runTransaction(async (tx) => {
      const mPath = menuItemDocPath(
        scope.restaurantId,
        scope.branchId,
        input.itemId,
      );
      const raw = await tx.getDoc<unknown>(mPath);
      if (!raw) {
        throw new RepositoryError(404, "NOT_FOUND", "Dish not found.");
      }
      const existing = menuItemDocSchema.parse(raw);
      assertTenantScope(scope, existing);

      const nextName =
        input.name !== undefined ? input.name.trim() : existing.name;
      if (!nextName) {
        throw new RepositoryError(
          400,
          "INVALID_INPUT",
          "Dish name cannot be empty.",
        );
      }

      const nextCategoryId = input.categoryId ?? existing.categoryId;
      if (nextCategoryId !== existing.categoryId) {
        const catRaw = await tx.getDoc<unknown>(
          menuCategoryDocPath(
            scope.restaurantId,
            scope.branchId,
            nextCategoryId,
          ),
        );
        if (!catRaw) {
          throw new RepositoryError(
            404,
            "CATEGORY_NOT_FOUND",
            "Target menu category does not exist.",
          );
        }
      }

      const updated = menuItemDocSchema.parse({
        ...existing,
        categoryId: nextCategoryId,
        name: nextName,
        description:
          input.description !== undefined
            ? input.description.trim()
            : existing.description,
        pricePaise: input.pricePaise ?? existing.pricePaise,
        imageUrl:
          input.imageUrl !== undefined
            ? input.imageUrl.trim() || undefined
            : existing.imageUrl,
        isAvailable: input.isAvailable ?? existing.isAvailable,
        updatedAt: now,
      });

      await tx.setDoc(mPath, updated);

      const log = auditLogDocSchema.parse({
        id: `log_${randomUUID().replace(/-/g, "").slice(0, 14)}`,
        restaurantId: scope.restaurantId,
        branchId: scope.branchId,
        actorStaffId: actor.staffId,
        actorRole: actor.role,
        action: "menu_item.update",
        targetCollection: "menuItems",
        targetId: updated.id,
        summary: `Updated dish ${updated.name} (pricePaise=${updated.pricePaise}, available=${updated.isAvailable})`,
        createdAt: now,
      });
      await tx.setDoc(
        auditLogDocPath(scope.restaurantId, scope.branchId, log.id),
        log,
      );

      return updated;
    });
  }

  async deleteMenuItemTransaction(
    scope: TenantScope,
    itemId: string,
    actor: { staffId: string; role: "admin" | "reception" | "kitchen" },
    now: number = Date.now(),
  ): Promise<void> {
    await this.db.runTransaction(async (tx) => {
      const mPath = menuItemDocPath(scope.restaurantId, scope.branchId, itemId);
      const raw = await tx.getDoc<unknown>(mPath);
      if (!raw) {
        throw new RepositoryError(404, "NOT_FOUND", "Dish not found.");
      }
      const existing = menuItemDocSchema.parse(raw);
      assertTenantScope(scope, existing);

      await tx.deleteDoc(mPath);

      const log = auditLogDocSchema.parse({
        id: `log_${randomUUID().replace(/-/g, "").slice(0, 14)}`,
        restaurantId: scope.restaurantId,
        branchId: scope.branchId,
        actorStaffId: actor.staffId,
        actorRole: actor.role,
        action: "menu_item.delete",
        targetCollection: "menuItems",
        targetId: existing.id,
        summary: `Deleted dish ${existing.name} (historical order snapshots preserved)`,
        metadata: { name: existing.name, categoryId: existing.categoryId },
        createdAt: now,
      });
      await tx.setDoc(
        auditLogDocPath(scope.restaurantId, scope.branchId, log.id),
        log,
      );
    });
  }

  /* ---- Orders (Catalog-Only Snapshots) ---- */
  async appendCatalogOrderItemTransaction(
    scope: TenantScope,
    input: {
      orderId: string;
      menuItemId: string;
      qty: number;
      itemSnapshotId: string;
      specialInstructions?: string;
      allergyWarning?: string;
    },
  ): Promise<OrderDoc> {
    if (!Number.isInteger(input.qty) || input.qty < 1) {
      throw new RepositoryError(
        400,
        "INVALID_QTY",
        "Quantity must be a positive integer.",
      );
    }

    return this.db.runTransaction(async (tx) => {
      const mPath = menuItemDocPath(
        scope.restaurantId,
        scope.branchId,
        input.menuItemId,
      );
      const rawMenu = await tx.getDoc<unknown>(mPath);
      if (!rawMenu) {
        throw new RepositoryError(
          404,
          "MENU_ITEM_NOT_FOUND",
          "Catalog dish not found.",
        );
      }
      const menuItem = menuItemDocSchema.parse(rawMenu);
      assertTenantScope(scope, menuItem);

      if (!menuItem.isAvailable) {
        throw new RepositoryError(
          400,
          "DISH_UNAVAILABLE",
          `${menuItem.name} is currently unavailable.`,
        );
      }

      const oPath = orderDocPath(
        scope.restaurantId,
        scope.branchId,
        input.orderId,
      );
      const rawOrder = await tx.getDoc<unknown>(oPath);
      if (!rawOrder) {
        throw new RepositoryError(404, "ORDER_NOT_FOUND", "Order not found.");
      }
      const order = orderDocSchema.parse(rawOrder);
      assertTenantScope(scope, order);

      if (order.paid) {
        throw new RepositoryError(
          409,
          "ORDER_ALREADY_PAID",
          "Cannot add items to a paid order.",
        );
      }

      const snapshot: OrderItemSnapshot = {
        id: input.itemSnapshotId,
        menuItemId: menuItem.id,
        name: menuItem.name,
        qty: input.qty,
        pricePaise: menuItem.pricePaise,
        specialInstructions: input.specialInstructions,
        allergyWarning: input.allergyWarning,
      };

      const nextOrder: OrderDoc = {
        ...order,
        items: [...order.items, snapshot],
        status: "preparing",
        kitchenStatus: "queued",
      };
      await tx.setDoc(oPath, nextOrder);
      return nextOrder;
    });
  }

  async listActiveKitchenOrders(scope: TenantScope): Promise<OrderDoc[]> {
    const rows = await this.db.queryCollection<unknown>(
      ordersCollectionPath(scope.restaurantId, scope.branchId),
      [{ field: "status", op: "in", value: ["queued", "preparing", "ready"] }],
      { orderBy: { field: "createdAt", direction: "asc" }, limit: 100 },
    );
    return rows
      .map((r) => orderDocSchema.parse(r))
      .filter((o) => o.status !== "served" && o.items.length > 0);
  }

  async transitionKitchenOrderTransaction(
    scope: TenantScope,
    input: {
      orderId: string;
      action: "start_preparing" | "mark_ready" | "recall" | "mark_served";
    },
    actor: { staffId: string; role: "admin" | "reception" | "kitchen" },
    now: number = Date.now(),
  ): Promise<OrderDoc> {
    return this.db.runTransaction(async (tx) => {
      const oPath = orderDocPath(
        scope.restaurantId,
        scope.branchId,
        input.orderId,
      );
      const rawOrder = await tx.getDoc<unknown>(oPath);
      if (!rawOrder) {
        throw new RepositoryError(
          404,
          "NOT_FOUND",
          "Kitchen ticket was not found.",
        );
      }
      const order = orderDocSchema.parse(rawOrder);
      assertTenantScope(scope, order);

      if (order.status === "served") {
        throw new RepositoryError(
          409,
          "INVALID_STATE",
          `Order ${order.orderNumber} is already served.`,
        );
      }

      let nextKitchenStatus: OrderDoc["kitchenStatus"] = order.kitchenStatus;
      let nextParentStatus: OrderDoc["status"] = order.status;
      let nextPrepStartedAt = order.prepStartedAt;
      let nextReadyAt = order.readyAt;

      switch (input.action) {
        case "start_preparing": {
          if (order.kitchenStatus !== "queued") {
            throw new RepositoryError(
              409,
              "INVALID_STATE",
              `Ticket ${order.orderNumber} is already ${order.kitchenStatus}.`,
            );
          }
          nextKitchenStatus = "preparing";
          nextParentStatus = "preparing";
          nextPrepStartedAt = order.prepStartedAt ?? now;
          nextReadyAt = undefined;
          break;
        }
        case "mark_ready": {
          if (order.kitchenStatus !== "preparing") {
            throw new RepositoryError(
              409,
              "INVALID_STATE",
              `Start preparing ${order.orderNumber} before marking it ready.`,
            );
          }
          nextKitchenStatus = "ready";
          nextParentStatus = "ready";
          nextPrepStartedAt = order.prepStartedAt ?? order.createdAt;
          nextReadyAt = now;
          break;
        }
        case "recall": {
          if (order.kitchenStatus !== "ready") {
            throw new RepositoryError(
              409,
              "INVALID_STATE",
              "Only ready tickets can be recalled to preparing.",
            );
          }
          nextKitchenStatus = "preparing";
          nextParentStatus = "preparing";
          nextPrepStartedAt = order.prepStartedAt ?? now;
          nextReadyAt = undefined;
          break;
        }
        case "mark_served": {
          if (order.kitchenStatus !== "ready") {
            throw new RepositoryError(
              409,
              "INVALID_STATE",
              "Only ready orders can be marked served.",
            );
          }
          nextParentStatus = "served";
          break;
        }
      }

      // Preserve order items and payment status independently
      const updatedOrder = orderDocSchema.parse({
        ...order,
        status: nextParentStatus,
        kitchenStatus: nextKitchenStatus,
        prepStartedAt: nextPrepStartedAt,
        readyAt: nextReadyAt,
      });
      await tx.setDoc(oPath, updatedOrder);

      if (input.action === "mark_ready") {
        const notif = notificationDocSchema.parse({
          id: `notif_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
          restaurantId: scope.restaurantId,
          branchId: scope.branchId,
          type: "warning",
          title: `Order ${order.orderNumber} Ready`,
          message: `${order.tableLabel} is ready at the kitchen pass.`,
          targetTableId: order.tableId,
          sessionId: order.sessionId,
          read: false,
          createdAt: now,
        });
        await tx.setDoc(
          notificationDocPath(scope.restaurantId, scope.branchId, notif.id),
          notif,
        );
      }

      const log = auditLogDocSchema.parse({
        id: `log_${randomUUID().replace(/-/g, "").slice(0, 14)}`,
        restaurantId: scope.restaurantId,
        branchId: scope.branchId,
        actorStaffId: actor.staffId,
        actorRole: actor.role,
        action: `kitchen.${input.action}`,
        targetCollection: "orders",
        targetId: order.id,
        summary: `Kitchen ${input.action} for ${order.orderNumber} (${order.tableLabel})`,
        metadata: {
          fromKitchenStatus: order.kitchenStatus,
          toKitchenStatus: nextKitchenStatus,
          fromStatus: order.status,
          toStatus: nextParentStatus,
        },
        createdAt: now,
      });
      await tx.setDoc(
        auditLogDocPath(scope.restaurantId, scope.branchId, log.id),
        log,
      );

      return updatedOrder;
    });
  }

  /* ---- Bills & Idempotent Payments ---- */
  async recordIdempotentPaymentTransaction(
    scope: TenantScope,
    input: {
      billId: string;
      paymentId: string;
      idempotencyKey: string;
      method: "card" | "cash" | "upi";
      processedByStaffId: string;
      amountPaise?: number;
      paymentStatus?: "succeeded" | "pending" | "failed" | "expired";
      providerReference?: string;
      paymentUrl?: string;
      upiUri?: string;
      expiresAt?: number;
      paymentAttemptId?: string;
      verification?:
        | {
            kind: "cashfree_webhook_verified";
            providerReference: string;
            signatureTimestampMs: number;
          }
        | {
            kind: "provider_api_verified";
            providerReference: string;
          };
    },
    now: number = Date.now(),
  ): Promise<{ bill: BillDoc; payment: PaymentDoc; deduplicated: boolean }> {
    const paymentStatus = input.paymentStatus ?? "succeeded";

    return this.db.runTransaction(async (tx) => {
      const idemPath = idempotencyDocPath(
        scope.restaurantId,
        scope.branchId,
        input.idempotencyKey,
      );
      const rawIdem = await tx.getDoc<unknown>(idemPath);
      const bPath = billDocPath(
        scope.restaurantId,
        scope.branchId,
        input.billId,
      );

      const rawBill = await tx.getDoc<unknown>(bPath);

      if (rawIdem) {
        const existingIdem = idempotencyRecordSchema.parse(rawIdem);
        if (existingIdem.billId && existingIdem.billId !== input.billId) {
          throw new RepositoryError(
            409,
            "IDEMPOTENCY_CONFLICT",
            "Idempotency key was already used for a different bill.",
          );
        }
        if (
          existingIdem.amountPaise !== undefined &&
          input.amountPaise !== undefined &&
          existingIdem.amountPaise !== input.amountPaise
        ) {
          throw new RepositoryError(
            409,
            "IDEMPOTENCY_CONFLICT",
            "Idempotency key was already used with a different payment amount.",
          );
        }
        if (existingIdem.method && existingIdem.method !== input.method) {
          throw new RepositoryError(
            409,
            "IDEMPOTENCY_CONFLICT",
            "Idempotency key was already used with a different payment method.",
          );
        }
        if (
          existingIdem.providerReference &&
          input.providerReference &&
          existingIdem.providerReference !== input.providerReference
        ) {
          throw new RepositoryError(
            409,
            "IDEMPOTENCY_CONFLICT",
            "Idempotency key was already bound to a different provider reference.",
          );
        }
        if (
          existingIdem.paymentAttemptId &&
          input.paymentAttemptId &&
          existingIdem.paymentAttemptId !== input.paymentAttemptId
        ) {
          throw new RepositoryError(
            409,
            "IDEMPOTENCY_CONFLICT",
            "Idempotency key was already bound to a different payment attempt.",
          );
        }
      }

      if (!rawBill) {
        throw new RepositoryError(404, "BILL_NOT_FOUND", "Bill not found.");
      }
      const bill = billDocSchema.parse(rawBill);
      assertTenantScope(scope, bill);

      const { taxPaise, finalPayablePaise } = calculateFinalPayablePaise({
        originalSubtotalPaise: bill.originalSubtotalPaise,
        taxBps: bill.taxBps,
        discountPaise: bill.discountPaise,
      });

      const alreadyPaidPaise = bill.paidAmountPaise ?? 0;
      const remainingPaise = Math.max(0, finalPayablePaise - alreadyPaidPaise);

      if (rawIdem) {
        const existingIdem = idempotencyRecordSchema.parse(rawIdem);
        if (existingIdem.resultId) {
          const existingPaymentPath = paymentDocPath(
            scope.restaurantId,
            scope.branchId,
            input.billId,
            existingIdem.resultId,
          );
          const rawPayment = await tx.getDoc<unknown>(existingPaymentPath);
          if (!rawPayment) {
            throw new RepositoryError(
              409,
              "IDEMPOTENCY_CONFLICT",
              "Idempotency key references a missing or different payment record.",
            );
          }
          const existingPayment = paymentDocSchema.parse(rawPayment);

          if (
            input.amountPaise !== undefined &&
            existingPayment.amountPaise !== input.amountPaise
          ) {
            throw new RepositoryError(
              409,
              "IDEMPOTENCY_CONFLICT",
              "Idempotency key was already used with a different payment amount.",
            );
          }

          // Duplicate callback for terminal or same status -> deduplicate cleanly
          if (existingPayment.status === paymentStatus) {
            return {
              bill,
              payment: existingPayment,
              deduplicated: true,
            };
          }

          // Terminal states (succeeded / failed) cannot transition to another status
          if (existingPayment.status !== "pending") {
            throw new RepositoryError(
              409,
              "INVALID_PAYMENT_TRANSITION",
              `Cannot transition payment from ${existingPayment.status} to ${paymentStatus}.`,
            );
          }

          // Pending -> succeeded requires trusted server-side or Cashfree webhook verification
          if (paymentStatus === "succeeded") {
            if (!input.verification) {
              throw new RepositoryError(
                403,
                "UNVERIFIED_PAYMENT_CONFIRMATION",
                "Pending payment cannot transition to succeeded without verified provider confirmation.",
              );
            }
            if (
              existingPayment.providerReference &&
              input.verification.providerReference !==
                existingPayment.providerReference
            ) {
              throw new RepositoryError(
                409,
                "IDEMPOTENCY_CONFLICT",
                "Confirmed provider reference does not match original pending payment.",
              );
            }
          }

          // Legitimate confirmation transition: pending -> succeeded | failed
          const updatedPayment = paymentDocSchema.parse({
            ...existingPayment,
            providerReference:
              existingPayment.providerReference ??
              input.verification?.providerReference ??
              input.providerReference,
            status: paymentStatus,
          });

          let nextPaidAmountPaise = alreadyPaidPaise;
          let nextBillStatus: "unpaid" | "partially_paid" | "paid" =
            bill.status;
          let paidAt = bill.paidAt;

          if (paymentStatus === "succeeded") {
            if (
              bill.status === "paid" ||
              existingPayment.amountPaise > remainingPaise
            ) {
              throw new RepositoryError(
                409,
                "PAYMENT_EXCEEDS_BALANCE",
                "Confirmed payment exceeds remaining bill balance.",
              );
            }
            nextPaidAmountPaise =
              alreadyPaidPaise + existingPayment.amountPaise;
            if (nextPaidAmountPaise >= finalPayablePaise) {
              nextBillStatus = "paid";
              paidAt = now;
            } else {
              nextBillStatus = "partially_paid";
            }
          }

          const nextBill = billDocSchema.parse({
            ...bill,
            taxPaise,
            finalPayablePaise,
            paidAmountPaise: nextPaidAmountPaise,
            status: nextBillStatus,
            updatedAt: now,
            paidAt,
          });

          const nextIdem = idempotencyRecordSchema.parse({
            ...existingIdem,
            status:
              paymentStatus === "failed" || paymentStatus === "expired"
                ? "failed"
                : "completed",
          });

          // Read associated orders before writes if fully settled
          const ordersToMarkPaid: OrderDoc[] = [];
          if (nextBillStatus === "paid") {
            const allOrderIds = Array.from(
              new Set([bill.orderId, ...(bill.orderIds ?? [])]),
            );
            for (const oid of allOrderIds) {
              const rawOrder = await tx.getDoc<unknown>(
                orderDocPath(scope.restaurantId, scope.branchId, oid),
              );
              if (rawOrder) {
                ordersToMarkPaid.push(orderDocSchema.parse(rawOrder));
              }
            }
          }

          await tx.setDoc(existingPaymentPath, updatedPayment);
          await tx.setDoc(bPath, nextBill);
          await tx.setDoc(idemPath, nextIdem);
          for (const ord of ordersToMarkPaid) {
            await tx.setDoc(
              orderDocPath(scope.restaurantId, scope.branchId, ord.id),
              { ...ord, paid: true },
            );
          }

          return {
            bill: nextBill,
            payment: updatedPayment,
            deduplicated: false,
          };
        }
      }

      if (bill.status === "paid") {
        throw new RepositoryError(
          409,
          "BILL_ALREADY_PAID",
          "This bill has already been settled.",
        );
      }

      const attemptAmountPaise =
        input.amountPaise !== undefined ? input.amountPaise : remainingPaise;

      if (!Number.isInteger(attemptAmountPaise) || attemptAmountPaise <= 0) {
        throw new RepositoryError(
          400,
          "INVALID_PAYMENT_AMOUNT",
          "Payment amount must be a positive integer in paise.",
        );
      }
      if (attemptAmountPaise > remainingPaise) {
        throw new RepositoryError(
          400,
          "PAYMENT_EXCEEDS_BALANCE",
          "Payment amount exceeds remaining payable balance.",
        );
      }

      const payment: PaymentDoc = paymentDocSchema.parse({
        id: input.paymentId,
        billId: bill.id,
        restaurantId: scope.restaurantId,
        branchId: scope.branchId,
        idempotencyKey: input.idempotencyKey,
        providerReference:
          input.providerReference ?? input.verification?.providerReference,
        paymentUrl: input.paymentUrl,
        upiUri: input.upiUri,
        expiresAt: input.expiresAt,
        amountPaise: attemptAmountPaise,
        method: input.method,
        status: paymentStatus,
        processedByStaffId: input.processedByStaffId,
        createdAt: now,
      });

      let nextPaidAmountPaise = alreadyPaidPaise;
      let nextBillStatus: "unpaid" | "partially_paid" | "paid" = bill.status;
      let paidAt = bill.paidAt;

      if (paymentStatus === "succeeded") {
        nextPaidAmountPaise = alreadyPaidPaise + attemptAmountPaise;
        if (nextPaidAmountPaise >= finalPayablePaise) {
          nextBillStatus = "paid";
          paidAt = now;
        } else {
          nextBillStatus = "partially_paid";
        }
      }

      const nextBill: BillDoc = billDocSchema.parse({
        ...bill,
        taxPaise,
        finalPayablePaise,
        paidAmountPaise: nextPaidAmountPaise,
        status: nextBillStatus,
        updatedAt: now,
        paidAt,
      });

      const idem: IdempotencyRecord = idempotencyRecordSchema.parse({
        key: input.idempotencyKey,
        restaurantId: scope.restaurantId,
        branchId: scope.branchId,
        operation: "settle_payment",
        billId: bill.id,
        amountPaise: attemptAmountPaise,
        method: input.method,
        providerReference:
          input.providerReference ?? input.verification?.providerReference,
        paymentAttemptId: input.paymentAttemptId,
        status:
          paymentStatus === "failed" || paymentStatus === "expired"
            ? "failed"
            : paymentStatus === "pending"
              ? "in_progress"
              : "completed",
        resultId: payment.id,
        createdAt: now,
        expiresAt: now + 86_400_000,
      });

      // Read associated orders before writes if fully settled
      const ordersToMarkPaid: OrderDoc[] = [];
      if (nextBillStatus === "paid") {
        const allOrderIds = Array.from(
          new Set([bill.orderId, ...(bill.orderIds ?? [])]),
        );
        for (const oid of allOrderIds) {
          const rawOrder = await tx.getDoc<unknown>(
            orderDocPath(scope.restaurantId, scope.branchId, oid),
          );
          if (rawOrder) {
            ordersToMarkPaid.push(orderDocSchema.parse(rawOrder));
          }
        }
      }

      await tx.setDoc(
        paymentDocPath(scope.restaurantId, scope.branchId, bill.id, payment.id),
        payment,
      );
      await tx.setDoc(bPath, nextBill);
      await tx.setDoc(idemPath, idem);

      // Only mark associated orders paid=true (never overwrite fulfilment status)
      for (const ord of ordersToMarkPaid) {
        await tx.setDoc(
          orderDocPath(scope.restaurantId, scope.branchId, ord.id),
          { ...ord, paid: true },
        );
      }

      return { bill: nextBill, payment, deduplicated: false };
    });
  }

  /* ---- Reception Operations ---- */
  async cleanupExpiredCombinedGroupsTransaction(
    scope: TenantScope,
    now: number = Date.now(),
  ): Promise<number> {
    const groups = (
      await this.db.queryCollection<unknown>(
        combinedGroupsCollectionPath(scope.restaurantId, scope.branchId),
      )
    ).map((r) => combinedGroupDocSchema.parse(r));

    const expiredIds = groups
      .filter(
        (g) =>
          g.isTemporary &&
          g.expiresAt !== undefined &&
          g.expiresAt <= now &&
          !g.activeSessionId &&
          g.status === "available",
      )
      .map((g) => g.id);

    if (expiredIds.length === 0) return 0;

    return this.db.runTransaction(async (tx) => {
      // Phase 1: Read all candidate groups before any writes
      const validGroups: Array<{ path: string; group: CombinedGroupDoc }> = [];
      for (const gid of expiredIds) {
        const gPath = combinedGroupDocPath(
          scope.restaurantId,
          scope.branchId,
          gid,
        );
        const rawGroup = await tx.getDoc<unknown>(gPath);
        if (!rawGroup) continue;
        const group = combinedGroupDocSchema.parse(rawGroup);
        if (
          !group.isTemporary ||
          group.expiresAt === undefined ||
          group.expiresAt > now ||
          group.activeSessionId ||
          group.status !== "available"
        ) {
          continue;
        }
        validGroups.push({ path: gPath, group });
      }

      if (validGroups.length === 0) return 0;

      // Phase 2: Read all member tables before any writes
      const tablesToRelease: Array<{
        path: string;
        table: TableDoc;
      }> = [];
      const seenTablePaths = new Set<string>();
      for (const { group } of validGroups) {
        for (const tid of group.tableIds) {
          const tPath = tableDocPath(scope.restaurantId, scope.branchId, tid);
          if (seenTablePaths.has(tPath)) continue;
          seenTablePaths.add(tPath);
          const rawTable = await tx.getDoc<unknown>(tPath);
          if (rawTable) {
            const t = tableDocSchema.parse(rawTable);
            if (t.combinedGroupId === group.id) {
              tablesToRelease.push({ path: tPath, table: t });
            }
          }
        }
      }

      // Phase 3: Execute all writes after all reads
      for (const { path: tPath, table: t } of tablesToRelease) {
        await tx.setDoc(tPath, {
          ...t,
          combinedGroupId: undefined,
          updatedAt: now,
        });
      }
      for (const { path: gPath } of validGroups) {
        await tx.deleteDoc(gPath);
      }

      return validGroups.length;
    });
  }

  async getBillPaymentById(
    scope: TenantScope,
    billId: string,
    paymentId: string,
  ): Promise<PaymentDoc | null> {
    const raw = await this.db.getDoc<unknown>(
      paymentDocPath(scope.restaurantId, scope.branchId, billId, paymentId),
    );
    if (!raw) return null;
    const payment = paymentDocSchema.parse(raw);
    assertTenantScope(scope, payment);
    return payment;
  }

  async getReceptionSnapshot(
    scope: TenantScope,
    _now: number = Date.now(),
  ): Promise<{
    branch: BranchDoc | null;
    tables: TableDoc[];
    combinedGroups: CombinedGroupDoc[];
    sessions: TableSessionDoc[];
    orders: OrderDoc[];
    bills: BillDoc[];
    pendingPayments: PaymentDoc[];
    menuItems: MenuItemDoc[];
    notifications: NotificationDoc[];
  }> {
    void _now;
    const [
      branch,
      tables,
      rawGroups,
      rawSessions,
      rawOrders,
      rawBills,
      menuItems,
      rawNotifications,
    ] = await Promise.all([
      this.getBranch(scope),
      this.listActiveTables(scope),
      this.db.queryCollection<unknown>(
        combinedGroupsCollectionPath(scope.restaurantId, scope.branchId),
      ),
      this.db.queryCollection<unknown>(
        tableSessionsCollectionPath(scope.restaurantId, scope.branchId),
        [{ field: "status", op: "==", value: "active" }],
      ),
      this.db.queryCollection<unknown>(
        ordersCollectionPath(scope.restaurantId, scope.branchId),
        [{ field: "paid", op: "==", value: false }],
        { limit: 150 },
      ),
      this.db.queryCollection<unknown>(
        billsCollectionPath(scope.restaurantId, scope.branchId),
        [{ field: "status", op: "!=", value: "paid" }],
        { limit: 150 },
      ),
      this.listMenuItems(scope),
      this.db.queryCollection<unknown>(
        notificationsCollectionPath(scope.restaurantId, scope.branchId),
        [],
        { orderBy: { field: "createdAt", direction: "desc" }, limit: 50 },
      ),
    ]);

    const sessions = rawSessions.map((r) => tableSessionDocSchema.parse(r));
    const activeSessionIds = new Set(sessions.map((s) => s.id));
    const orders = rawOrders
      .map((r) => orderDocSchema.parse(r))
      .filter((o) => activeSessionIds.has(o.sessionId) || !o.paid);
    const orderIds = new Set(orders.map((o) => o.id));
    const bills = rawBills
      .map((r) => billDocSchema.parse(r))
      .filter(
        (b) => activeSessionIds.has(b.sessionId) || orderIds.has(b.orderId),
      );
    const combinedGroups = rawGroups.map((r) =>
      combinedGroupDocSchema.parse(r),
    );
    const notifications = rawNotifications
      .map((r) => notificationDocSchema.parse(r))
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 50);

    const paymentLists = await Promise.all(
      bills.map((b) =>
        this.db.queryCollection<unknown>(
          paymentsCollectionPath(scope.restaurantId, scope.branchId, b.id),
          [{ field: "status", op: "==", value: "pending" }],
          { limit: 5 },
        ),
      ),
    );
    const pendingPayments = paymentLists
      .flat()
      .map((r) => paymentDocSchema.parse(r))
      .sort((a, b) => b.createdAt - a.createdAt);

    return {
      branch,
      tables,
      combinedGroups,
      sessions,
      orders,
      bills,
      pendingPayments,
      menuItems,
      notifications,
    };
  }

  async occupyTableOrGroupTransaction(
    scope: TenantScope,
    input: { targetType: "table" | "group"; targetId: string },
    actor: { staffId: string; role: "admin" | "reception" | "kitchen" },
    now: number = Date.now(),
  ): Promise<TableSessionDoc> {
    return this.db.runTransaction(async (tx) => {
      const sessionId = `ses_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
      if (input.targetType === "table") {
        const tPath = tableDocPath(
          scope.restaurantId,
          scope.branchId,
          input.targetId,
        );
        const rawTable = await tx.getDoc<unknown>(tPath);
        if (!rawTable) {
          throw new RepositoryError(404, "NOT_FOUND", "Table not found.");
        }
        const table = tableDocSchema.parse(rawTable);
        assertTenantScope(scope, table);
        if (!table.isActive) {
          throw new RepositoryError(
            409,
            "TABLE_INACTIVE",
            `Table ${table.number} is inactive.`,
          );
        }
        if (table.combinedGroupId) {
          throw new RepositoryError(
            409,
            "TABLE_IN_GROUP",
            `Table ${table.number} belongs to a combined group.`,
          );
        }
        if (table.status !== "available" || table.activeSessionId) {
          throw new RepositoryError(
            409,
            "TABLE_OCCUPIED",
            `Table ${table.number} is already occupied.`,
          );
        }

        const session = tableSessionDocSchema.parse({
          id: sessionId,
          restaurantId: scope.restaurantId,
          branchId: scope.branchId,
          tableIds: [table.id],
          status: "active",
          customerAccessVersion: 1,
          assistanceRequested: false,
          assistanceStatus: "none",
          openedAt: now,
        });
        await tx.setDoc(
          tableSessionDocPath(scope.restaurantId, scope.branchId, session.id),
          session,
        );
        await tx.setDoc(tPath, {
          ...table,
          status: "occupied",
          activeSessionId: session.id,
          updatedAt: now,
        });

        const log = auditLogDocSchema.parse({
          id: `log_${randomUUID().replace(/-/g, "").slice(0, 14)}`,
          restaurantId: scope.restaurantId,
          branchId: scope.branchId,
          actorStaffId: actor.staffId,
          actorRole: actor.role,
          action: "table.occupy",
          targetCollection: "tables",
          targetId: table.id,
          summary: `Occupied ${table.number} (session ${session.id})`,
          createdAt: now,
        });
        await tx.setDoc(
          auditLogDocPath(scope.restaurantId, scope.branchId, log.id),
          log,
        );
        return session;
      }

      const gPath = combinedGroupDocPath(
        scope.restaurantId,
        scope.branchId,
        input.targetId,
      );
      const rawGroup = await tx.getDoc<unknown>(gPath);
      if (!rawGroup) {
        throw new RepositoryError(
          404,
          "NOT_FOUND",
          "Combined group not found.",
        );
      }
      const group = combinedGroupDocSchema.parse(rawGroup);
      assertTenantScope(scope, group);
      if (group.status !== "available" || group.activeSessionId) {
        throw new RepositoryError(
          409,
          "GROUP_OCCUPIED",
          `${group.label} is already occupied.`,
        );
      }
      if (
        group.isTemporary &&
        group.expiresAt !== undefined &&
        group.expiresAt <= now
      ) {
        throw new RepositoryError(
          409,
          "GROUP_EXPIRED",
          `Temporary combination ${group.label} expired.`,
        );
      }

      const memberTables: TableDoc[] = [];
      for (const tid of group.tableIds) {
        const rawTable = await tx.getDoc<unknown>(
          tableDocPath(scope.restaurantId, scope.branchId, tid),
        );
        if (!rawTable) {
          throw new RepositoryError(
            409,
            "TABLE_MISSING",
            "A table in this combined group no longer exists.",
          );
        }
        const t = tableDocSchema.parse(rawTable);
        if (
          !t.isActive ||
          t.status !== "available" ||
          t.combinedGroupId !== group.id
        ) {
          throw new RepositoryError(
            409,
            "TABLE_UNAVAILABLE",
            `Table ${t.number} is not available for group assignment.`,
          );
        }
        memberTables.push(t);
      }

      const session = tableSessionDocSchema.parse({
        id: sessionId,
        restaurantId: scope.restaurantId,
        branchId: scope.branchId,
        tableIds: group.tableIds,
        combinedGroupId: group.id,
        status: "active",
        customerAccessVersion: 1,
        assistanceRequested: false,
        assistanceStatus: "none",
        openedAt: now,
      });
      await tx.setDoc(
        tableSessionDocPath(scope.restaurantId, scope.branchId, session.id),
        session,
      );
      await tx.setDoc(gPath, {
        ...group,
        status: "occupied",
        isTemporary: false,
        expiresAt: undefined,
        activeSessionId: session.id,
      });
      for (const t of memberTables) {
        await tx.setDoc(
          tableDocPath(scope.restaurantId, scope.branchId, t.id),
          {
            ...t,
            status: "occupied",
            activeSessionId: session.id,
            updatedAt: now,
          },
        );
      }

      const log = auditLogDocSchema.parse({
        id: `log_${randomUUID().replace(/-/g, "").slice(0, 14)}`,
        restaurantId: scope.restaurantId,
        branchId: scope.branchId,
        actorStaffId: actor.staffId,
        actorRole: actor.role,
        action: "group.occupy",
        targetCollection: "combinedGroups",
        targetId: group.id,
        summary: `Occupied ${group.label} (session ${session.id})`,
        createdAt: now,
      });
      await tx.setDoc(
        auditLogDocPath(scope.restaurantId, scope.branchId, log.id),
        log,
      );
      return session;
    });
  }

  async combineTablesTransaction(
    scope: TenantScope,
    input: {
      floorId: string;
      tableIds: string[];
    },
    actor: { staffId: string; role: "admin" | "reception" | "kitchen" },
    now: number = Date.now(),
  ): Promise<CombinedGroupDoc> {
    const uniqueIds = Array.from(
      new Set(input.tableIds.map((id) => id.trim())),
    );
    if (uniqueIds.length < 2) {
      throw new RepositoryError(
        400,
        "INVALID_INPUT",
        "Select at least 2 tables to combine.",
      );
    }

    return this.db.runTransaction(async (tx) => {
      const tables: TableDoc[] = [];
      for (const tid of uniqueIds) {
        const raw = await tx.getDoc<unknown>(
          tableDocPath(scope.restaurantId, scope.branchId, tid),
        );
        if (!raw) {
          throw new RepositoryError(
            404,
            "NOT_FOUND",
            `Table "${tid}" not found.`,
          );
        }
        const t = tableDocSchema.parse(raw);
        assertTenantScope(scope, t);
        if (!t.isActive) {
          throw new RepositoryError(
            409,
            "TABLE_INACTIVE",
            `Table ${t.number} is inactive.`,
          );
        }
        if (t.floorId !== input.floorId) {
          throw new RepositoryError(
            409,
            "CROSS_FLOOR_COMBINE",
            `Table ${t.number} is on a different floor.`,
          );
        }
        if (t.status !== "available" || t.activeSessionId) {
          throw new RepositoryError(
            409,
            "TABLE_OCCUPIED",
            `Table ${t.number} is currently occupied.`,
          );
        }
        if (t.combinedGroupId) {
          throw new RepositoryError(
            409,
            "ALREADY_COMBINED",
            `Table ${t.number} is already part of another group.`,
          );
        }
        tables.push(t);
      }

      const sortedTables = [...tables].sort((a, b) =>
        a.number.localeCompare(b.number, undefined, { numeric: true }),
      );
      const totalCapacity = sortedTables.reduce(
        (sum, t) => sum + t.capacity,
        0,
      );
      const label = sortedTables.map((t) => t.number).join(" + ");
      const group = combinedGroupDocSchema.parse({
        id: `grp_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
        restaurantId: scope.restaurantId,
        branchId: scope.branchId,
        label,
        floorId: input.floorId,
        tableIds: sortedTables.map((t) => t.id),
        totalCapacity,
        status: "available",
        isTemporary: true,
        expiresAt: now + 2 * 60_000,
        createdAt: now,
      });

      await tx.setDoc(
        combinedGroupDocPath(scope.restaurantId, scope.branchId, group.id),
        group,
      );
      for (const t of sortedTables) {
        await tx.setDoc(
          tableDocPath(scope.restaurantId, scope.branchId, t.id),
          {
            ...t,
            combinedGroupId: group.id,
            updatedAt: now,
          },
        );
      }

      const log = auditLogDocSchema.parse({
        id: `log_${randomUUID().replace(/-/g, "").slice(0, 14)}`,
        restaurantId: scope.restaurantId,
        branchId: scope.branchId,
        actorStaffId: actor.staffId,
        actorRole: actor.role,
        action: "table.combine",
        targetCollection: "combinedGroups",
        targetId: group.id,
        summary: `Combined ${label} (${totalCapacity} seats)`,
        metadata: { tableIds: group.tableIds, floorId: group.floorId },
        createdAt: now,
      });
      await tx.setDoc(
        auditLogDocPath(scope.restaurantId, scope.branchId, log.id),
        log,
      );

      return group;
    });
  }

  async splitCombinedGroupTransaction(
    scope: TenantScope,
    groupId: string,
    actor: { staffId: string; role: "admin" | "reception" | "kitchen" },
    now: number = Date.now(),
  ): Promise<string[]> {
    return this.db.runTransaction(async (tx) => {
      const gPath = combinedGroupDocPath(
        scope.restaurantId,
        scope.branchId,
        groupId,
      );
      const rawGroup = await tx.getDoc<unknown>(gPath);
      if (!rawGroup) {
        throw new RepositoryError(
          404,
          "NOT_FOUND",
          "Combined group not found.",
        );
      }
      const group = combinedGroupDocSchema.parse(rawGroup);
      assertTenantScope(scope, group);

      if (group.status !== "available" || group.activeSessionId) {
        throw new RepositoryError(
          409,
          "GROUP_OCCUPIED",
          "Cannot split an occupied combined group. Release the table session first.",
        );
      }

      const unpaidBills = await tx.queryCollection<unknown>(
        billsCollectionPath(scope.restaurantId, scope.branchId),
        [
          { field: "combinedGroupId", op: "==", value: group.id },
          { field: "status", op: "!=", value: "paid" },
        ],
      );
      if (unpaidBills.length > 0) {
        throw new RepositoryError(
          409,
          "UNPAID_BILL_BLOCKS_SPLIT",
          "Cannot split a combined group with an unpaid bill.",
        );
      }

      // Read all member tables before executing any transaction writes
      const tablesToRelease: Array<{ path: string; table: TableDoc }> = [];
      for (const tid of group.tableIds) {
        const tPath = tableDocPath(scope.restaurantId, scope.branchId, tid);
        const rawTable = await tx.getDoc<unknown>(tPath);
        if (rawTable) {
          tablesToRelease.push({
            path: tPath,
            table: tableDocSchema.parse(rawTable),
          });
        }
      }

      for (const { path: tPath, table: t } of tablesToRelease) {
        await tx.setDoc(tPath, {
          ...t,
          combinedGroupId: undefined,
          status: "available",
          activeSessionId: undefined,
          updatedAt: now,
        });
      }

      await tx.deleteDoc(gPath);

      const log = auditLogDocSchema.parse({
        id: `log_${randomUUID().replace(/-/g, "").slice(0, 14)}`,
        restaurantId: scope.restaurantId,
        branchId: scope.branchId,
        actorStaffId: actor.staffId,
        actorRole: actor.role,
        action: "table.split",
        targetCollection: "combinedGroups",
        targetId: group.id,
        summary: `Split ${group.label} back to individual tables`,
        metadata: { tableIds: group.tableIds },
        createdAt: now,
      });
      await tx.setDoc(
        auditLogDocPath(scope.restaurantId, scope.branchId, log.id),
        log,
      );

      return group.tableIds;
    });
  }

  async addCatalogItemToTargetTransaction(
    scope: TenantScope,
    input: {
      targetType: "table" | "group";
      targetId: string;
      menuItemId: string;
      qty: number;
      specialInstructions?: string;
      allergyWarning?: string;
    },
    actor: { staffId: string; role: "admin" | "reception" | "kitchen" },
    now: number = Date.now(),
  ): Promise<OrderDoc> {
    if (!Number.isInteger(input.qty) || input.qty < 1) {
      throw new RepositoryError(
        400,
        "INVALID_QTY",
        "Quantity must be a positive integer.",
      );
    }

    return this.db.runTransaction(async (tx) => {
      const rawMenu = await tx.getDoc<unknown>(
        menuItemDocPath(scope.restaurantId, scope.branchId, input.menuItemId),
      );
      if (!rawMenu) {
        throw new RepositoryError(
          404,
          "MENU_ITEM_NOT_FOUND",
          "Catalog dish not found.",
        );
      }
      const menuItem = menuItemDocSchema.parse(rawMenu);
      assertTenantScope(scope, menuItem);
      if (!menuItem.isAvailable) {
        throw new RepositoryError(
          400,
          "DISH_UNAVAILABLE",
          `${menuItem.name} is currently unavailable.`,
        );
      }

      let activeSessionId: string | undefined;
      let tableLabel = "";
      let tableId: string | undefined;
      let combinedGroupId: string | undefined;

      if (input.targetType === "table") {
        const rawTable = await tx.getDoc<unknown>(
          tableDocPath(scope.restaurantId, scope.branchId, input.targetId),
        );
        if (!rawTable) {
          throw new RepositoryError(404, "NOT_FOUND", "Table not found.");
        }
        const table = tableDocSchema.parse(rawTable);
        assertTenantScope(scope, table);
        activeSessionId = table.activeSessionId;
        tableLabel = table.number;
        tableId = table.id;
      } else {
        const rawGroup = await tx.getDoc<unknown>(
          combinedGroupDocPath(
            scope.restaurantId,
            scope.branchId,
            input.targetId,
          ),
        );
        if (!rawGroup) {
          throw new RepositoryError(
            404,
            "NOT_FOUND",
            "Combined group not found.",
          );
        }
        const group = combinedGroupDocSchema.parse(rawGroup);
        assertTenantScope(scope, group);
        activeSessionId = group.activeSessionId;
        tableLabel = group.label;
        combinedGroupId = group.id;
      }

      if (!activeSessionId) {
        throw new RepositoryError(
          409,
          "NO_ACTIVE_SESSION",
          "Table must be occupied before adding items.",
        );
      }

      const sessPath = tableSessionDocPath(
        scope.restaurantId,
        scope.branchId,
        activeSessionId,
      );
      const rawSess = await tx.getDoc<unknown>(sessPath);
      if (!rawSess) {
        throw new RepositoryError(
          404,
          "SESSION_NOT_FOUND",
          "Active session not found.",
        );
      }
      const session = tableSessionDocSchema.parse(rawSess);
      if (session.status !== "active") {
        throw new RepositoryError(
          409,
          "SESSION_CLOSED",
          "Table session is already closed.",
        );
      }

      const snapshot: OrderItemSnapshot = {
        id: `oi_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
        menuItemId: menuItem.id,
        name: menuItem.name,
        qty: input.qty,
        pricePaise: menuItem.pricePaise,
        specialInstructions: input.specialInstructions?.trim() || undefined,
        allergyWarning: input.allergyWarning?.trim() || undefined,
      };

      let nextOrder: OrderDoc;
      if (session.activeOrderId) {
        const oPath = orderDocPath(
          scope.restaurantId,
          scope.branchId,
          session.activeOrderId,
        );
        const rawOrder = await tx.getDoc<unknown>(oPath);
        if (!rawOrder) {
          throw new RepositoryError(404, "ORDER_NOT_FOUND", "Order not found.");
        }
        const existingOrder = orderDocSchema.parse(rawOrder);
        if (existingOrder.paid) {
          throw new RepositoryError(
            409,
            "ORDER_ALREADY_PAID",
            "Cannot add items to a paid order.",
          );
        }
        const [rawSessionOrders, rawExistingBills] = await Promise.all([
          tx.queryCollection<unknown>(
            ordersCollectionPath(scope.restaurantId, scope.branchId),
            [{ field: "sessionId", op: "==", value: session.id }],
          ),
          tx.queryCollection<unknown>(
            billsCollectionPath(scope.restaurantId, scope.branchId),
            [{ field: "sessionId", op: "==", value: session.id }],
          ),
        ]);

        nextOrder = orderDocSchema.parse({
          ...existingOrder,
          items: [...existingOrder.items, snapshot],
          status: "queued",
          kitchenStatus: "queued",
        });

        const unpaidSessionOrders = rawSessionOrders
          .map((r) => orderDocSchema.parse(r))
          .filter((o) => o.status !== "cancelled" && !o.paid)
          .map((o) => (o.id === nextOrder.id ? nextOrder : o))
          .sort((a, b) => a.createdAt - b.createdAt);
        const allOrderIds = unpaidSessionOrders.map((o) => o.id);
        const newSubtotal = unpaidSessionOrders.reduce(
          (sum, ord) =>
            sum +
            ord.items.reduce((s, it) => s + it.pricePaise * it.qty, 0),
          0,
        );

        await tx.setDoc(oPath, nextOrder);

        // Keep any existing unpaid bill synchronized with all unpaid session orders
        const existingBills = rawExistingBills.map((r) =>
          billDocSchema.parse(r),
        );
        for (const bill of existingBills) {
          if (bill.status !== "paid") {
            const nextDiscount =
              bill.discountPaise < newSubtotal ? bill.discountPaise : 0;
            const { taxPaise, finalPayablePaise } = calculateFinalPayablePaise({
              originalSubtotalPaise: newSubtotal,
              taxBps: bill.taxBps,
              discountPaise: nextDiscount,
            });
            await tx.setDoc(
              billDocPath(scope.restaurantId, scope.branchId, bill.id),
              billDocSchema.parse({
                ...bill,
                orderIds: allOrderIds,
                originalSubtotalPaise: newSubtotal,
                taxPaise,
                discountPaise: nextDiscount,
                finalPayablePaise,
                updatedAt: now,
              }),
            );
          }
        }
      } else {
        const orderId = `ord_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
        const orderNumber = `ORD-${String(now).slice(-5)}`;
        nextOrder = orderDocSchema.parse({
          id: orderId,
          restaurantId: scope.restaurantId,
          branchId: scope.branchId,
          orderNumber,
          sessionId: session.id,
          tableId,
          combinedGroupId,
          tableLabel,
          items: [snapshot],
          status: "queued",
          kitchenStatus: "queued",
          createdAt: now,
          paid: false,
        });
        await tx.setDoc(
          orderDocPath(scope.restaurantId, scope.branchId, nextOrder.id),
          nextOrder,
        );
        await tx.setDoc(sessPath, {
          ...session,
          activeOrderId: nextOrder.id,
        });

        const newOrderNotif = notificationDocSchema.parse({
          id: `notif_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
          restaurantId: scope.restaurantId,
          branchId: scope.branchId,
          type: "info",
          title: `New Kitchen Order ${nextOrder.orderNumber}`,
          message: `${tableLabel} submitted a new kitchen ticket.`,
          targetTableId: tableId,
          sessionId: session.id,
          read: false,
          createdAt: now,
        });
        await tx.setDoc(
          notificationDocPath(
            scope.restaurantId,
            scope.branchId,
            newOrderNotif.id,
          ),
          newOrderNotif,
        );
      }

      const log = auditLogDocSchema.parse({
        id: `log_${randomUUID().replace(/-/g, "").slice(0, 14)}`,
        restaurantId: scope.restaurantId,
        branchId: scope.branchId,
        actorStaffId: actor.staffId,
        actorRole: actor.role,
        action: "order.item_add",
        targetCollection: "orders",
        targetId: nextOrder.id,
        summary: `Added ${input.qty}x ${menuItem.name} to ${tableLabel}`,
        metadata: {
          menuItemId: menuItem.id,
          qty: input.qty,
          pricePaise: menuItem.pricePaise,
        },
        createdAt: now,
      });
      await tx.setDoc(
        auditLogDocPath(scope.restaurantId, scope.branchId, log.id),
        log,
      );

      return nextOrder;
    });
  }

  async updateOrderItemQtyTransaction(
    scope: TenantScope,
    input: { orderId: string; itemId: string; qty: number },
    actor: { staffId: string; role: "admin" | "reception" | "kitchen" },
    now: number = Date.now(),
  ): Promise<OrderDoc> {
    if (!Number.isInteger(input.qty) || input.qty < 1) {
      throw new RepositoryError(
        400,
        "INVALID_QTY",
        "Quantity must be at least 1.",
      );
    }

    return this.db.runTransaction(async (tx) => {
      const oPath = orderDocPath(
        scope.restaurantId,
        scope.branchId,
        input.orderId,
      );
      const rawOrder = await tx.getDoc<unknown>(oPath);
      if (!rawOrder) {
        throw new RepositoryError(404, "ORDER_NOT_FOUND", "Order not found.");
      }
      const order = orderDocSchema.parse(rawOrder);
      assertTenantScope(scope, order);
      if (order.paid) {
        throw new RepositoryError(
          409,
          "ORDER_ALREADY_PAID",
          "Cannot modify items on a paid order.",
        );
      }
      const idx = order.items.findIndex((it) => it.id === input.itemId);
      if (idx === -1) {
        throw new RepositoryError(
          404,
          "ORDER_ITEM_NOT_FOUND",
          "Order item not found.",
        );
      }

      const nextItems = order.items.map((it) =>
        it.id === input.itemId ? { ...it, qty: input.qty } : it,
      );
      const nextOrder = orderDocSchema.parse({ ...order, items: nextItems });
      await tx.setDoc(oPath, nextOrder);

      const existingBills = (
        await tx.queryCollection<unknown>(
          billsCollectionPath(scope.restaurantId, scope.branchId),
          [{ field: "orderId", op: "==", value: nextOrder.id }],
        )
      ).map((r) => billDocSchema.parse(r));
      for (const bill of existingBills) {
        if (bill.status !== "paid") {
          const newSubtotal = nextOrder.items.reduce(
            (sum, it) => sum + it.pricePaise * it.qty,
            0,
          );
          const nextDiscount =
            bill.discountPaise < newSubtotal ? bill.discountPaise : 0;
          const { taxPaise, finalPayablePaise } = calculateFinalPayablePaise({
            originalSubtotalPaise: newSubtotal,
            taxBps: bill.taxBps,
            discountPaise: nextDiscount,
          });
          await tx.setDoc(
            billDocPath(scope.restaurantId, scope.branchId, bill.id),
            billDocSchema.parse({
              ...bill,
              originalSubtotalPaise: newSubtotal,
              taxPaise,
              discountPaise: nextDiscount,
              finalPayablePaise,
              updatedAt: now,
            }),
          );
        }
      }

      const log = auditLogDocSchema.parse({
        id: `log_${randomUUID().replace(/-/g, "").slice(0, 14)}`,
        restaurantId: scope.restaurantId,
        branchId: scope.branchId,
        actorStaffId: actor.staffId,
        actorRole: actor.role,
        action: "order.item_update",
        targetCollection: "orders",
        targetId: nextOrder.id,
        summary: `Updated quantity for item ${input.itemId} to ${input.qty}`,
        createdAt: now,
      });
      await tx.setDoc(
        auditLogDocPath(scope.restaurantId, scope.branchId, log.id),
        log,
      );

      return nextOrder;
    });
  }

  async generateOrGetBillTransaction(
    scope: TenantScope,
    orderId: string,
    actor: { staffId: string; role: "admin" | "reception" | "kitchen" },
    now: number = Date.now(),
  ): Promise<BillDoc> {
    return this.db.runTransaction(async (tx) => {
      const rawOrder = await tx.getDoc<unknown>(
        orderDocPath(scope.restaurantId, scope.branchId, orderId),
      );
      if (!rawOrder) {
        throw new RepositoryError(404, "ORDER_NOT_FOUND", "Order not found.");
      }
      const order = orderDocSchema.parse(rawOrder);
      assertTenantScope(scope, order);

      const [rawSessionOrders, rawSessionBills, rawBranch] = await Promise.all([
        tx.queryCollection<unknown>(
          ordersCollectionPath(scope.restaurantId, scope.branchId),
          [{ field: "sessionId", op: "==", value: order.sessionId }],
        ),
        tx.queryCollection<unknown>(
          billsCollectionPath(scope.restaurantId, scope.branchId),
          [{ field: "sessionId", op: "==", value: order.sessionId }],
        ),
        tx.getDoc<unknown>(branchDocPath(scope.restaurantId, scope.branchId)),
      ]);

      const sessionOrders = rawSessionOrders
        .map((r) => orderDocSchema.parse(r))
        .filter((o) => o.status !== "cancelled" && !o.paid)
        .sort((a, b) => a.createdAt - b.createdAt);

      const billableOrders =
        sessionOrders.length > 0
          ? sessionOrders
          : order.status !== "cancelled" && !order.paid
            ? [order]
            : [];

      const existingBills = rawSessionBills.map((r) => billDocSchema.parse(r));
      const existingOpenBill = existingBills.find((b) => b.status !== "paid");
      const existingPaidForOrder = existingBills.find(
        (b) =>
          b.status === "paid" &&
          (b.orderId === order.id || (b.orderIds ?? []).includes(order.id)),
      );

      if (!existingOpenBill && existingPaidForOrder) {
        return existingPaidForOrder;
      }

      const targetOrders = billableOrders.length > 0 ? billableOrders : [order];
      const allOrderIds = targetOrders.map((o) => o.id);
      const originalSubtotalPaise = targetOrders.reduce(
        (sum, ord) =>
          sum +
          ord.items.reduce((itemSum, it) => itemSum + it.pricePaise * it.qty, 0),
        0,
      );

      if (existingOpenBill) {
        const prevOrderIds =
          existingOpenBill.orderIds ?? [existingOpenBill.orderId];
        const sameOrders =
          prevOrderIds.length === allOrderIds.length &&
          allOrderIds.every((id, idx) => prevOrderIds[idx] === id);
        if (
          sameOrders &&
          existingOpenBill.originalSubtotalPaise === originalSubtotalPaise
        ) {
          return existingOpenBill;
        }

        const nextDiscount =
          existingOpenBill.discountPaise < originalSubtotalPaise
            ? existingOpenBill.discountPaise
            : 0;
        const { taxPaise, finalPayablePaise } = calculateFinalPayablePaise({
          originalSubtotalPaise,
          taxBps: existingOpenBill.taxBps,
          discountPaise: nextDiscount,
        });
        const syncedBill = billDocSchema.parse({
          ...existingOpenBill,
          orderIds: allOrderIds,
          originalSubtotalPaise,
          taxPaise,
          discountPaise: nextDiscount,
          finalPayablePaise,
          updatedAt: now,
        });
        await tx.setDoc(
          billDocPath(scope.restaurantId, scope.branchId, syncedBill.id),
          syncedBill,
        );
        return syncedBill;
      }

      const primaryOrder = targetOrders[0];
      const taxBps = rawBranch
        ? branchDocSchema.parse(rawBranch).defaultTaxBps
        : 500;
      const taxPaise = calculateTaxPaise(originalSubtotalPaise, taxBps);
      const finalPayablePaise = originalSubtotalPaise + taxPaise;

      const bill = billDocSchema.parse({
        id: `bill_${primaryOrder.id}`,
        restaurantId: scope.restaurantId,
        branchId: scope.branchId,
        orderId: primaryOrder.id,
        orderIds: allOrderIds,
        sessionId: order.sessionId,
        tableId: primaryOrder.tableId,
        combinedGroupId: primaryOrder.combinedGroupId,
        originalSubtotalPaise,
        taxBps,
        taxPaise,
        discountPaise: 0,
        finalPayablePaise,
        paidAmountPaise: 0,
        status: "unpaid",
        createdAt: now,
        updatedAt: now,
      });

      await tx.setDoc(
        billDocPath(scope.restaurantId, scope.branchId, bill.id),
        bill,
      );

      const log = auditLogDocSchema.parse({
        id: `log_${randomUUID().replace(/-/g, "").slice(0, 14)}`,
        restaurantId: scope.restaurantId,
        branchId: scope.branchId,
        actorStaffId: actor.staffId,
        actorRole: actor.role,
        action: "bill.generate",
        targetCollection: "bills",
        targetId: bill.id,
        summary: `Generated bill ${bill.id} for session ${order.sessionId} (${allOrderIds.length} order(s))`,
        metadata: { finalPayablePaise, orderIds: allOrderIds },
        createdAt: now,
      });
      await tx.setDoc(
        auditLogDocPath(scope.restaurantId, scope.branchId, log.id),
        log,
      );

      return bill;
    });
  }

  async applyBillDiscountTransaction(
    scope: TenantScope,
    input: { orderId: string; discountPaise: number },
    actor: { staffId: string; role: "admin" | "reception" | "kitchen" },
    now: number = Date.now(),
  ): Promise<BillDoc> {
    if (!Number.isInteger(input.discountPaise) || input.discountPaise < 0) {
      throw new RepositoryError(
        400,
        "INVALID_DISCOUNT",
        "Discount must be a non-negative integer in paise.",
      );
    }

    const bill = await this.generateOrGetBillTransaction(
      scope,
      input.orderId,
      actor,
      now,
    );

    return this.db.runTransaction(async (tx) => {
      const bPath = billDocPath(scope.restaurantId, scope.branchId, bill.id);
      const rawBill = await tx.getDoc<unknown>(bPath);
      if (!rawBill) {
        throw new RepositoryError(404, "BILL_NOT_FOUND", "Bill not found.");
      }
      const current = billDocSchema.parse(rawBill);
      assertTenantScope(scope, current);

      if (current.status === "paid") {
        throw new RepositoryError(
          409,
          "BILL_ALREADY_PAID",
          "Cannot apply discount to a paid bill.",
        );
      }
      if (
        current.originalSubtotalPaise > 0 &&
        input.discountPaise >= current.originalSubtotalPaise
      ) {
        throw new RepositoryError(
          400,
          "DISCOUNT_EXCEEDS_SUBTOTAL",
          "Discount must be strictly less than the original bill subtotal.",
        );
      }
      if (current.originalSubtotalPaise === 0 && input.discountPaise > 0) {
        throw new RepositoryError(
          400,
          "DISCOUNT_EXCEEDS_SUBTOTAL",
          "Discount cannot be applied to a zero-subtotal bill.",
        );
      }

      const { taxPaise, finalPayablePaise } = calculateFinalPayablePaise({
        originalSubtotalPaise: current.originalSubtotalPaise,
        taxBps: current.taxBps,
        discountPaise: input.discountPaise,
      });

      const paidAmountPaise = current.paidAmountPaise ?? 0;
      if (finalPayablePaise < paidAmountPaise) {
        throw new RepositoryError(
          409,
          "DISCOUNT_BELOW_PAID_AMOUNT",
          "Discount would reduce payable total below the amount already paid.",
        );
      }

      const nextBill = billDocSchema.parse({
        ...current,
        taxPaise,
        discountPaise: input.discountPaise,
        finalPayablePaise,
        updatedAt: now,
      });
      await tx.setDoc(bPath, nextBill);

      const log = auditLogDocSchema.parse({
        id: `log_${randomUUID().replace(/-/g, "").slice(0, 14)}`,
        restaurantId: scope.restaurantId,
        branchId: scope.branchId,
        actorStaffId: actor.staffId,
        actorRole: actor.role,
        action: "bill.discount",
        targetCollection: "bills",
        targetId: nextBill.id,
        summary: `Applied discount of ${input.discountPaise} paise to ${nextBill.id}`,
        metadata: {
          discountPaise: input.discountPaise,
          finalPayablePaise,
        },
        createdAt: now,
      });
      await tx.setDoc(
        auditLogDocPath(scope.restaurantId, scope.branchId, log.id),
        log,
      );

      return nextBill;
    });
  }

  async handleAssistanceActionTransaction(
    scope: TenantScope,
    input: {
      targetType: "table" | "group";
      targetId: string;
      mode: "dispatch" | "resolve";
    },
    actor: { staffId: string; role: "admin" | "reception" | "kitchen" },
    now: number = Date.now(),
  ): Promise<TableSessionDoc> {
    return this.db.runTransaction(async (tx) => {
      let activeSessionId: string | undefined;
      if (input.targetType === "table") {
        const raw = await tx.getDoc<unknown>(
          tableDocPath(scope.restaurantId, scope.branchId, input.targetId),
        );
        if (!raw)
          throw new RepositoryError(404, "NOT_FOUND", "Table not found.");
        activeSessionId = tableDocSchema.parse(raw).activeSessionId;
      } else {
        const raw = await tx.getDoc<unknown>(
          combinedGroupDocPath(
            scope.restaurantId,
            scope.branchId,
            input.targetId,
          ),
        );
        if (!raw) {
          throw new RepositoryError(
            404,
            "NOT_FOUND",
            "Combined group not found.",
          );
        }
        activeSessionId = combinedGroupDocSchema.parse(raw).activeSessionId;
      }

      if (!activeSessionId) {
        throw new RepositoryError(
          409,
          "NO_ACTIVE_SESSION",
          "Table has no active session.",
        );
      }

      const sessPath = tableSessionDocPath(
        scope.restaurantId,
        scope.branchId,
        activeSessionId,
      );
      const rawSess = await tx.getDoc<unknown>(sessPath);
      if (!rawSess) {
        throw new RepositoryError(
          404,
          "SESSION_NOT_FOUND",
          "Table session not found.",
        );
      }
      const session = tableSessionDocSchema.parse(rawSess);
      assertTenantScope(scope, session);

      if (session.status === "closed") {
        throw new RepositoryError(
          409,
          "SESSION_ALREADY_CLOSED",
          "Table session is already closed.",
        );
      }

      if (!session.assistanceRequested) {
        throw new RepositoryError(
          409,
          "NO_ASSISTANCE_REQUEST",
          "No active customer assistance request exists for this table.",
        );
      }

      const relatedNotifs =
        input.mode === "resolve"
          ? (
              await tx.queryCollection<unknown>(
                notificationsCollectionPath(scope.restaurantId, scope.branchId),
                [{ field: "sessionId", op: "==", value: session.id }],
              )
            ).map((r) => notificationDocSchema.parse(r))
          : [];

      const nextSession = tableSessionDocSchema.parse(
        input.mode === "dispatch"
          ? {
              ...session,
              assistanceStatus: "dispatched",
              assistanceDispatchedAt: now,
            }
          : {
              ...session,
              assistanceRequested: false,
              assistanceStatus: "resolved",
            },
      );
      await tx.setDoc(sessPath, nextSession);

      for (const n of relatedNotifs) {
        if (!n.read) {
          await tx.setDoc(
            notificationDocPath(scope.restaurantId, scope.branchId, n.id),
            { ...n, read: true },
          );
        }
      }

      const log = auditLogDocSchema.parse({
        id: `log_${randomUUID().replace(/-/g, "").slice(0, 14)}`,
        restaurantId: scope.restaurantId,
        branchId: scope.branchId,
        actorStaffId: actor.staffId,
        actorRole: actor.role,
        action:
          input.mode === "dispatch"
            ? "assistance.dispatch"
            : "assistance.resolve",
        targetCollection: "tableSessions",
        targetId: session.id,
        summary:
          input.mode === "dispatch"
            ? `Dispatched staff assistance for session ${session.id}`
            : `Resolved staff assistance for session ${session.id}`,
        createdAt: now,
      });
      await tx.setDoc(
        auditLogDocPath(scope.restaurantId, scope.branchId, log.id),
        log,
      );

      return nextSession;
    });
  }

  async markNotificationsReadTransaction(
    scope: TenantScope,
    notificationId?: string,
  ): Promise<void> {
    await this.db.runTransaction(async (tx) => {
      if (notificationId) {
        const nPath = notificationDocPath(
          scope.restaurantId,
          scope.branchId,
          notificationId,
        );
        const raw = await tx.getDoc<unknown>(nPath);
        if (!raw) return;
        const n = notificationDocSchema.parse(raw);
        assertTenantScope(scope, n);
        if (!n.read) {
          await tx.setDoc(nPath, { ...n, read: true });
        }
        return;
      }

      const unread = (
        await tx.queryCollection<unknown>(
          notificationsCollectionPath(scope.restaurantId, scope.branchId),
          [{ field: "read", op: "==", value: false }],
        )
      ).map((r) => notificationDocSchema.parse(r));
      for (const n of unread) {
        await tx.setDoc(
          notificationDocPath(scope.restaurantId, scope.branchId, n.id),
          { ...n, read: true },
        );
      }
    });
  }

  /* ---- Customer QR Operations ---- */
  async getCustomerMenuAndSessionSnapshot(
    scope: TenantScope,
    input: { tableId: string; sessionId: string },
  ): Promise<{
    cartScopeKey: string;
    restaurantName: string;
    operatingStatus: "open" | "busy";
    tableLabel: string;
    assistanceStatus: "none" | "requested" | "dispatched" | "resolved";
    categories: Array<{
      id: string;
      name: string;
      description?: string;
      sortOrder: number;
    }>;
    items: Array<{
      id: string;
      categoryId: string;
      name: string;
      description: string;
      pricePaise: number;
      imageUrl?: string;
      isAvailable: boolean;
    }>;
    orders: Array<{
      id: string;
      orderNumber: string;
      status: "queued" | "preparing" | "ready" | "served";
      kitchenStatus: "queued" | "preparing" | "ready";
      createdAt: number;
      prepStartedAt?: number;
      readyAt?: number;
      specialInstructions?: string;
      items: Array<{
        id: string;
        name: string;
        qty: number;
        pricePaise: number;
        specialInstructions?: string;
      }>;
    }>;
    notifications: Array<{
      id: string;
      type: "info" | "warning" | "urgent" | "success";
      title: string;
      message: string;
      createdAt: number;
    }>;
  }> {
    const [
      branch,
      rawTable,
      rawSession,
      categories,
      menuItems,
      rawOrders,
      rawNotifs,
    ] = await Promise.all([
      this.getBranch(scope),
      this.db.getDoc<unknown>(
        tableDocPath(scope.restaurantId, scope.branchId, input.tableId),
      ),
      this.db.getDoc<unknown>(
        tableSessionDocPath(
          scope.restaurantId,
          scope.branchId,
          input.sessionId,
        ),
      ),
      this.listCategories(scope),
      this.listMenuItems(scope),
      this.db.queryCollection<unknown>(
        ordersCollectionPath(scope.restaurantId, scope.branchId),
        [{ field: "sessionId", op: "==", value: input.sessionId }],
        { orderBy: { field: "createdAt", direction: "desc" }, limit: 50 },
      ),
      this.db.queryCollection<unknown>(
        notificationsCollectionPath(scope.restaurantId, scope.branchId),
        [{ field: "sessionId", op: "==", value: input.sessionId }],
        { orderBy: { field: "createdAt", direction: "desc" }, limit: 25 },
      ),
    ]);

    if (!rawTable) {
      throw new RepositoryError(404, "TABLE_NOT_FOUND", "Table not found.");
    }
    const table = tableDocSchema.parse(rawTable);
    assertTenantScope(scope, table);

    if (!rawSession) {
      throw new RepositoryError(
        401,
        "SESSION_NOT_FOUND",
        "Table session not found.",
      );
    }
    const session = tableSessionDocSchema.parse(rawSession);
    assertTenantScope(scope, session);
    if (session.status !== "active" || !session.tableIds.includes(table.id)) {
      throw new RepositoryError(
        401,
        "SESSION_ENDED",
        "Your dining session has ended.",
      );
    }

    let tableLabel = table.number;
    if (session.combinedGroupId) {
      const rawGroup = await this.db.getDoc<unknown>(
        combinedGroupDocPath(
          scope.restaurantId,
          scope.branchId,
          session.combinedGroupId,
        ),
      );
      if (rawGroup) {
        tableLabel = combinedGroupDocSchema.parse(rawGroup).label;
      }
    }

    const availableItems = menuItems
      .filter((m) => m.isAvailable)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((m) => ({
        id: m.id,
        categoryId: m.categoryId,
        name: m.name,
        description: m.description,
        pricePaise: m.pricePaise,
        imageUrl: m.imageUrl,
        isAvailable: m.isAvailable,
      }));

    const orders = rawOrders
      .map((r) => orderDocSchema.parse(r))
      .filter(
        (
          o,
        ): o is typeof o & {
          status: "queued" | "preparing" | "ready" | "served";
        } => o.status !== "cancelled",
      )
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 50)
      .map((o) => ({
        id: o.id,
        orderNumber: o.orderNumber,
        status: o.status,
        kitchenStatus: o.kitchenStatus,
        createdAt: o.createdAt,
        prepStartedAt: o.prepStartedAt,
        readyAt: o.readyAt,
        specialInstructions: o.specialInstructions,
        items: o.items.map((it) => ({
          id: it.id,
          name: it.name,
          qty: it.qty,
          pricePaise: it.pricePaise,
          specialInstructions: it.specialInstructions,
        })),
      }));

    const notifications = rawNotifs
      .map((r) => notificationDocSchema.parse(r))
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 25)
      .map((n) => ({
        id: n.id,
        type: n.type,
        title: n.title,
        message: n.message,
        createdAt: n.createdAt,
      }));

    const cartScopeKey = createHash("sha256")
      .update(
        `${scope.restaurantId}:${scope.branchId}:${session.id}:${session.customerAccessVersion}`,
      )
      .digest("hex")
      .slice(0, 24);

    return {
      cartScopeKey,
      restaurantName: branch?.name ?? "Mise Restaurant",
      operatingStatus: branch?.operatingStatus ?? "open",
      tableLabel,
      assistanceStatus: session.assistanceStatus,
      categories: [...categories]
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((c) => ({
          id: c.id,
          name: c.name,
          description: c.description,
          sortOrder: c.sortOrder,
        })),
      items: availableItems,
      orders,
      notifications,
    };
  }

  async createCustomerOrderTransaction(
    scope: TenantScope,
    input: {
      tableId: string;
      sessionId: string;
      idempotencyKey: string;
      items: Array<{
        menuItemId: string;
        qty: number;
        specialInstructions?: string;
      }>;
      orderInstructions?: string;
    },
    now: number = Date.now(),
  ): Promise<{ order: OrderDoc; deduplicated: boolean }> {
    if (input.items.length === 0 || input.items.length > 30) {
      throw new RepositoryError(
        400,
        "INVALID_ORDER_ITEMS",
        "Order must contain between 1 and 30 items.",
      );
    }
    for (const item of input.items) {
      if (!Number.isInteger(item.qty) || item.qty < 1 || item.qty > 20) {
        throw new RepositoryError(
          400,
          "INVALID_QTY",
          "Each item quantity must be an integer between 1 and 20.",
        );
      }
    }

    const requestHash = createHash("sha256")
      .update(
        JSON.stringify({
          sessionId: input.sessionId,
          items: input.items.map((i) => ({
            menuItemId: i.menuItemId,
            qty: i.qty,
            specialInstructions: i.specialInstructions?.trim() ?? "",
          })),
          orderInstructions: input.orderInstructions?.trim() ?? "",
        }),
      )
      .digest("hex");

    return this.db.runTransaction(async (tx) => {
      const idemPath = idempotencyDocPath(
        scope.restaurantId,
        scope.branchId,
        input.idempotencyKey,
      );
      const rawIdem = await tx.getDoc<unknown>(idemPath);
      if (rawIdem) {
        const existingIdem = idempotencyRecordSchema.parse(rawIdem);
        if (
          existingIdem.operation !== "customer.order" ||
          existingIdem.sessionId !== input.sessionId ||
          existingIdem.requestHash !== requestHash
        ) {
          throw new RepositoryError(
            409,
            "IDEMPOTENCY_CONFLICT",
            "Idempotency key was already used for a different order.",
          );
        }
        if (existingIdem.resultId) {
          const existingOrderRaw = await tx.getDoc<unknown>(
            orderDocPath(
              scope.restaurantId,
              scope.branchId,
              existingIdem.resultId,
            ),
          );
          if (existingOrderRaw) {
            return {
              order: orderDocSchema.parse(existingOrderRaw),
              deduplicated: true,
            };
          }
        }
      }

      const sessPath = tableSessionDocPath(
        scope.restaurantId,
        scope.branchId,
        input.sessionId,
      );
      const rawSess = await tx.getDoc<unknown>(sessPath);
      if (!rawSess) {
        throw new RepositoryError(
          401,
          "SESSION_NOT_FOUND",
          "Table session not found.",
        );
      }
      const session = tableSessionDocSchema.parse(rawSess);
      assertTenantScope(scope, session);

      if (
        session.status !== "active" ||
        !session.tableIds.includes(input.tableId)
      ) {
        throw new RepositoryError(
          401,
          "SESSION_ENDED",
          "Your dining session has ended.",
        );
      }

      const rawTable = await tx.getDoc<unknown>(
        tableDocPath(scope.restaurantId, scope.branchId, input.tableId),
      );
      if (!rawTable) {
        throw new RepositoryError(404, "TABLE_NOT_FOUND", "Table not found.");
      }
      const table = tableDocSchema.parse(rawTable);
      assertTenantScope(scope, table);
      if (!table.isActive || table.activeSessionId !== session.id) {
        throw new RepositoryError(
          401,
          "SESSION_ENDED",
          "Table session is no longer active.",
        );
      }

      let tableLabel = table.number;
      if (session.combinedGroupId) {
        const rawGroup = await tx.getDoc<unknown>(
          combinedGroupDocPath(
            scope.restaurantId,
            scope.branchId,
            session.combinedGroupId,
          ),
        );
        if (rawGroup) {
          tableLabel = combinedGroupDocSchema.parse(rawGroup).label;
        }
      }

      const snapshots: OrderItemSnapshot[] = [];
      for (const reqItem of input.items) {
        const rawMenu = await tx.getDoc<unknown>(
          menuItemDocPath(
            scope.restaurantId,
            scope.branchId,
            reqItem.menuItemId,
          ),
        );
        if (!rawMenu) {
          throw new RepositoryError(
            404,
            "MENU_ITEM_NOT_FOUND",
            "Selected dish was not found.",
          );
        }
        const menuItem = menuItemDocSchema.parse(rawMenu);
        assertTenantScope(scope, menuItem);
        if (!menuItem.isAvailable) {
          throw new RepositoryError(
            400,
            "DISH_UNAVAILABLE",
            `${menuItem.name} is currently unavailable.`,
          );
        }
        snapshots.push({
          id: `oi_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
          menuItemId: menuItem.id,
          name: menuItem.name,
          qty: reqItem.qty,
          pricePaise: menuItem.pricePaise,
          specialInstructions: reqItem.specialInstructions?.trim() || undefined,
        });
      }

      const orderId = `ord_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
      const orderNumber = `ORD-${String(now).slice(-5)}-${randomUUID().slice(0, 2).toUpperCase()}`;
      const order = orderDocSchema.parse({
        id: orderId,
        restaurantId: scope.restaurantId,
        branchId: scope.branchId,
        orderNumber,
        sessionId: session.id,
        tableId: session.combinedGroupId ? undefined : table.id,
        combinedGroupId: session.combinedGroupId,
        tableLabel,
        items: snapshots,
        status: "queued",
        kitchenStatus: "queued",
        specialInstructions: input.orderInstructions?.trim() || undefined,
        createdAt: now,
        paid: false,
      });

      await tx.setDoc(
        orderDocPath(scope.restaurantId, scope.branchId, order.id),
        order,
      );

      if (!session.activeOrderId) {
        await tx.setDoc(sessPath, {
          ...session,
          activeOrderId: order.id,
        });
      }

      const idemRecord = idempotencyRecordSchema.parse({
        key: input.idempotencyKey,
        restaurantId: scope.restaurantId,
        branchId: scope.branchId,
        operation: "customer.order",
        sessionId: session.id,
        requestHash,
        status: "completed",
        resultId: order.id,
        createdAt: now,
        expiresAt: now + 24 * 60 * 60 * 1000,
      });
      await tx.setDoc(idemPath, idemRecord);

      const notif = notificationDocSchema.parse({
        id: `notif_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
        restaurantId: scope.restaurantId,
        branchId: scope.branchId,
        type: "info",
        title: `Order ${order.orderNumber} Submitted`,
        message: `${tableLabel} submitted ${snapshots.reduce((s, it) => s + it.qty, 0)} item(s) to the kitchen.`,
        targetTableId: table.id,
        sessionId: session.id,
        read: false,
        createdAt: now,
      });
      await tx.setDoc(
        notificationDocPath(scope.restaurantId, scope.branchId, notif.id),
        notif,
      );

      const log = auditLogDocSchema.parse({
        id: `log_${randomUUID().replace(/-/g, "").slice(0, 14)}`,
        restaurantId: scope.restaurantId,
        branchId: scope.branchId,
        actorStaffId: `CUSTOMER:${table.id}`,
        actorRole: "customer",
        action: "customer.order_create",
        targetCollection: "orders",
        targetId: order.id,
        summary: `Customer QR order ${order.orderNumber} created for ${tableLabel}`,
        metadata: {
          sessionId: session.id,
          itemCount: snapshots.length,
        },
        createdAt: now,
      });
      await tx.setDoc(
        auditLogDocPath(scope.restaurantId, scope.branchId, log.id),
        log,
      );

      return { order, deduplicated: false };
    });
  }

  async requestCustomerAssistanceTransaction(
    scope: TenantScope,
    input: { tableId: string; sessionId: string },
    now: number = Date.now(),
  ): Promise<TableSessionDoc> {
    return this.db.runTransaction(async (tx) => {
      const sessPath = tableSessionDocPath(
        scope.restaurantId,
        scope.branchId,
        input.sessionId,
      );
      const rawSess = await tx.getDoc<unknown>(sessPath);
      if (!rawSess) {
        throw new RepositoryError(
          401,
          "SESSION_NOT_FOUND",
          "Table session not found.",
        );
      }
      const session = tableSessionDocSchema.parse(rawSess);
      assertTenantScope(scope, session);

      if (
        session.status !== "active" ||
        !session.tableIds.includes(input.tableId)
      ) {
        throw new RepositoryError(
          401,
          "SESSION_ENDED",
          "Your dining session has ended.",
        );
      }

      const rawTable = await tx.getDoc<unknown>(
        tableDocPath(scope.restaurantId, scope.branchId, input.tableId),
      );
      const tableLabel = rawTable
        ? tableDocSchema.parse(rawTable).number
        : input.tableId;

      const nextSession = tableSessionDocSchema.parse({
        ...session,
        assistanceRequested: true,
        assistanceStatus: "requested",
        assistanceRequestedAt: session.assistanceRequestedAt ?? now,
      });
      await tx.setDoc(sessPath, nextSession);

      const notif = notificationDocSchema.parse({
        id: `notif_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
        restaurantId: scope.restaurantId,
        branchId: scope.branchId,
        type: "urgent",
        title: `Assistance Requested — ${tableLabel}`,
        message: `${tableLabel} requested staff assistance.`,
        targetTableId: input.tableId,
        sessionId: session.id,
        read: false,
        createdAt: now,
      });
      await tx.setDoc(
        notificationDocPath(scope.restaurantId, scope.branchId, notif.id),
        notif,
      );

      return nextSession;
    });
  }

  /* ---- Admin Order Management ---- */
  async listAdminOrders(
    scope: TenantScope,
    input: {
      page?: number;
      pageSize?: number;
      status?: "all" | "queued" | "preparing" | "ready" | "served" | "cancelled";
      paymentStatus?: "all" | "paid" | "unpaid" | "partially_paid";
      dateFrom?: number;
      dateTo?: number;
      search?: string;
      sort?: "newest" | "oldest" | "amount_desc" | "amount_asc";
    } = {},
  ): Promise<{
    summary: AdminOrderSummary;
    items: AdminOrderListItem[];
    pagination: {
      page: number;
      pageSize: number;
      totalItems: number;
      totalPages: number;
    };
  }> {
    const page = Math.max(1, input.page ?? 1);
    const pageSize = Math.min(50, Math.max(1, input.pageSize ?? 15));
    const statusFilter = input.status ?? "all";
    const paymentFilter = input.paymentStatus ?? "all";
    const searchLower = input.search?.trim().toLowerCase() ?? "";
    const sort = input.sort ?? "newest";

    const ordersPath = ordersCollectionPath(scope.restaurantId, scope.branchId);
    const filters: QueryFilter[] = [];
    if (statusFilter !== "all") {
      filters.push({ field: "status", op: "==", value: statusFilter });
    }
    if (paymentFilter === "paid") {
      filters.push({ field: "paid", op: "==", value: true });
    }

    const [branch, rawOrders] = await Promise.all([
      this.getBranch(scope),
      this.db.queryCollection<unknown>(ordersPath, filters, {
        orderBy: {
          field: "createdAt",
          direction: sort === "oldest" ? "asc" : "desc",
        },
        limit: 300,
      }),
    ]);

    const defaultTaxBps = branch?.defaultTaxBps ?? 500;
    const allFetchedOrders = rawOrders.map((r) => orderDocSchema.parse(r));

    // Batch-load bills for fetched orders' sessions/orders to get accurate amounts & partial payment statuses
    const billLookups = await Promise.all(
      allFetchedOrders.map((o) =>
        this.db.getDoc<unknown>(
          billDocPath(scope.restaurantId, scope.branchId, `bill_${o.id}`),
        ),
      ),
    );
    const billByOrderId = new Map<string, BillDoc>();
    for (const rawBill of billLookups) {
      if (rawBill) {
        const b = billDocSchema.parse(rawBill);
        billByOrderId.set(b.orderId, b);
      }
    }

    const enriched: AdminOrderListItem[] = allFetchedOrders.map((o) => {
      const bill = billByOrderId.get(o.id);
      const subtotalPaise = o.items.reduce(
        (sum, it) => sum + it.pricePaise * it.qty,
        0,
      );
      const totalAmountPaise =
        o.status === "cancelled"
          ? 0
          : bill
            ? bill.finalPayablePaise
            : subtotalPaise + calculateTaxPaise(subtotalPaise, defaultTaxBps);
      const paidAmountPaise = bill?.paidAmountPaise ?? (o.paid ? totalAmountPaise : 0);
      const outstandingPaise =
        o.status === "cancelled"
          ? 0
          : Math.max(0, totalAmountPaise - paidAmountPaise);
      const paymentStatus: AdminOrderListItem["paymentStatus"] =
        bill?.status === "paid" || o.paid
          ? "paid"
          : bill?.status === "partially_paid"
            ? "partially_paid"
            : "unpaid";

      return {
        id: o.id,
        orderNumber: o.orderNumber,
        sessionId: o.sessionId,
        tableId: o.tableId,
        combinedGroupId: o.combinedGroupId,
        tableLabel: o.tableLabel,
        customerName: o.customerName,
        customerPhone: o.customerPhone,
        items: o.items,
        itemCount: o.items.reduce((sum, it) => sum + it.qty, 0),
        totalAmountPaise,
        paidAmountPaise,
        outstandingPaise,
        paymentStatus,
        status: o.status,
        createdAt: o.createdAt,
      };
    });

    // Apply date, search, and paymentStatus filters
    const filteredBase = enriched.filter((item) => {
      if (input.dateFrom !== undefined && item.createdAt < input.dateFrom) {
        return false;
      }
      if (input.dateTo !== undefined && item.createdAt > input.dateTo) {
        return false;
      }
      if (paymentFilter !== "all" && item.paymentStatus !== paymentFilter) {
        return false;
      }
      if (searchLower) {
        const hay = [
          item.orderNumber,
          item.id,
          item.tableLabel,
          item.customerName ?? "",
          item.customerPhone ?? "",
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(searchLower)) return false;
      }
      return true;
    });

    // Compute overview summary from real DB counts when unfiltered, or from filtered records when filtered
    let summary: AdminOrderSummary;
    const hasCustomFilters =
      statusFilter !== "all" ||
      paymentFilter !== "all" ||
      input.dateFrom !== undefined ||
      input.dateTo !== undefined ||
      searchLower.length > 0;

    if (!hasCustomFilters) {
      const [totalOrders, newOrders, preparingOrders, readyOrders, completedOrders, cancelledOrders] =
        await Promise.all([
          this.db.countCollection(ordersPath),
          this.db.countCollection(ordersPath, [
            { field: "status", op: "==", value: "queued" },
          ]),
          this.db.countCollection(ordersPath, [
            { field: "status", op: "==", value: "preparing" },
          ]),
          this.db.countCollection(ordersPath, [
            { field: "status", op: "==", value: "ready" },
          ]),
          this.db.countCollection(ordersPath, [
            { field: "status", op: "==", value: "served" },
          ]),
          this.db.countCollection(ordersPath, [
            { field: "status", op: "==", value: "cancelled" },
          ]),
        ]);
      summary = {
        totalOrders,
        newOrders,
        preparingOrders,
        readyOrders,
        completedOrders,
        cancelledOrders,
      };
    } else {
      summary = {
        totalOrders: filteredBase.length,
        newOrders: filteredBase.filter((o) => o.status === "queued").length,
        preparingOrders: filteredBase.filter((o) => o.status === "preparing")
          .length,
        readyOrders: filteredBase.filter((o) => o.status === "ready").length,
        completedOrders: filteredBase.filter((o) => o.status === "served")
          .length,
        cancelledOrders: filteredBase.filter((o) => o.status === "cancelled")
          .length,
      };
    }

    const sorted = [...filteredBase].sort((a, b) => {
      if (sort === "oldest") return a.createdAt - b.createdAt;
      if (sort === "amount_desc") return b.totalAmountPaise - a.totalAmountPaise;
      if (sort === "amount_asc") return a.totalAmountPaise - b.totalAmountPaise;
      return b.createdAt - a.createdAt;
    });

    const totalItems = sorted.length;
    const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
    const safePage = Math.min(page, totalPages);
    const startIdx = (safePage - 1) * pageSize;
    const items = sorted.slice(startIdx, startIdx + pageSize);

    return {
      summary,
      items,
      pagination: {
        page: safePage,
        pageSize,
        totalItems,
        totalPages,
      },
    };
  }

  async getAdminOrderDetail(
    scope: TenantScope,
    orderId: string,
  ): Promise<AdminOrderDetail> {
    const rawOrder = await this.db.getDoc<unknown>(
      orderDocPath(scope.restaurantId, scope.branchId, orderId),
    );
    if (!rawOrder) {
      throw new RepositoryError(404, "ORDER_NOT_FOUND", "Order not found.");
    }
    const order = orderDocSchema.parse(rawOrder);
    assertTenantScope(scope, order);

    const [branch, rawSession, rawSessionOrders, rawSessionBills] =
      await Promise.all([
        this.getBranch(scope),
        this.db.getDoc<unknown>(
          tableSessionDocPath(
            scope.restaurantId,
            scope.branchId,
            order.sessionId,
          ),
        ),
        this.db.queryCollection<unknown>(
          ordersCollectionPath(scope.restaurantId, scope.branchId),
          [{ field: "sessionId", op: "==", value: order.sessionId }],
          { orderBy: { field: "createdAt", direction: "desc" }, limit: 50 },
        ),
        this.db.queryCollection<unknown>(
          billsCollectionPath(scope.restaurantId, scope.branchId),
          [{ field: "sessionId", op: "==", value: order.sessionId }],
        ),
      ]);

    const defaultTaxBps = branch?.defaultTaxBps ?? 500;
    const sessionDoc = rawSession
      ? tableSessionDocSchema.parse(rawSession)
      : null;

    const tableDocs = sessionDoc
      ? await Promise.all(
          sessionDoc.tableIds.map((tid) =>
            this.db.getDoc<unknown>(
              tableDocPath(scope.restaurantId, scope.branchId, tid),
            ),
          ),
        )
      : [];
    const tableNumbers = tableDocs
      .filter((t): t is Record<string, unknown> => Boolean(t))
      .map((t) => tableDocSchema.parse(t).number);

    const rawGroup = sessionDoc?.combinedGroupId
      ? await this.db.getDoc<unknown>(
          combinedGroupDocPath(
            scope.restaurantId,
            scope.branchId,
            sessionDoc.combinedGroupId,
          ),
        )
      : null;
    const groupDoc = rawGroup ? combinedGroupDocSchema.parse(rawGroup) : null;

    const sessionOrders = rawSessionOrders
      .map((r) => orderDocSchema.parse(r))
      .sort((a, b) => b.createdAt - a.createdAt);

    const relatedBills = rawSessionBills
      .map((r) => billDocSchema.parse(r))
      .sort((a, b) => b.createdAt - a.createdAt);

    const paymentArrays = await Promise.all(
      relatedBills.map((b) =>
        this.db.queryCollection<unknown>(
          paymentsCollectionPath(scope.restaurantId, scope.branchId, b.id),
        ),
      ),
    );
    const payments = paymentArrays
      .flat()
      .map((r) => paymentDocSchema.parse(r))
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((p) => ({
        id: p.id,
        billId: p.billId,
        method: p.method,
        status: p.status,
        amountPaise: p.amountPaise,
        providerReference: p.providerReference,
        processedByStaffId: p.processedByStaffId,
        createdAt: p.createdAt,
      }));

    const primaryBill =
      relatedBills.find(
        (b) => b.orderId === order.id || b.orderIds?.includes(order.id),
      ) ?? relatedBills[0];

    const subtotalPaise = order.items.reduce(
      (sum, it) => sum + it.pricePaise * it.qty,
      0,
    );
    const taxBps = primaryBill?.taxBps ?? defaultTaxBps;
    const taxPaise =
      order.status === "cancelled"
        ? 0
        : primaryBill
          ? primaryBill.taxPaise
          : calculateTaxPaise(subtotalPaise, taxBps);
    const discountPaise = primaryBill?.discountPaise ?? 0;
    const finalPayablePaise =
      order.status === "cancelled"
        ? 0
        : primaryBill
          ? primaryBill.finalPayablePaise
          : subtotalPaise + taxPaise;
    const paidAmountPaise =
      primaryBill?.paidAmountPaise ?? (order.paid ? finalPayablePaise : 0);
    const outstandingPaise =
      order.status === "cancelled"
        ? 0
        : Math.max(0, finalPayablePaise - paidAmountPaise);
    const paymentStatus: AdminOrderListItem["paymentStatus"] =
      primaryBill?.status === "paid" || order.paid
        ? "paid"
        : primaryBill?.status === "partially_paid"
          ? "partially_paid"
          : "unpaid";

    const timeline: AdminOrderDetail["timeline"] = [
      {
        key: "placed",
        label: "Order Placed",
        timestamp: order.createdAt,
        completed: true,
      },
      {
        key: "preparing",
        label: "Preparing in Kitchen",
        timestamp: order.prepStartedAt,
        completed:
          order.status === "preparing" ||
          order.status === "ready" ||
          order.status === "served" ||
          Boolean(order.prepStartedAt),
      },
      {
        key: "ready",
        label: "Ready to Serve",
        timestamp: order.readyAt,
        completed:
          order.status === "ready" ||
          order.status === "served" ||
          Boolean(order.readyAt),
      },
      order.status === "cancelled"
        ? {
            key: "cancelled",
            label: "Order Cancelled",
            timestamp: order.cancelledAt,
            completed: true,
          }
        : {
            key: "served",
            label: "Completed / Served",
            timestamp: order.servedAt,
            completed: order.status === "served",
          },
    ];

    return {
      order: {
        id: order.id,
        orderNumber: order.orderNumber,
        sessionId: order.sessionId,
        tableId: order.tableId,
        combinedGroupId: order.combinedGroupId,
        tableLabel: order.tableLabel,
        customerName: order.customerName,
        customerPhone: order.customerPhone,
        items: order.items,
        itemCount: order.items.reduce((sum, it) => sum + it.qty, 0),
        totalAmountPaise: finalPayablePaise,
        paidAmountPaise,
        outstandingPaise,
        paymentStatus,
        status: order.status,
        createdAt: order.createdAt,
        specialInstructions: order.specialInstructions,
        allergyWarning: order.allergyWarning,
        prepStartedAt: order.prepStartedAt,
        readyAt: order.readyAt,
        servedAt: order.servedAt,
        cancelledAt: order.cancelledAt,
      },
      financials: {
        subtotalPaise,
        taxBps,
        taxPaise,
        discountPaise,
        finalPayablePaise,
        paidAmountPaise,
        outstandingPaise,
      },
      session: sessionDoc
        ? {
            id: sessionDoc.id,
            status: sessionDoc.status,
            openedAt: sessionDoc.openedAt,
            closedAt: sessionDoc.closedAt,
            tableIds: sessionDoc.tableIds,
            tableNumbers,
            combinedGroupId: sessionDoc.combinedGroupId,
            combinedGroupLabel: groupDoc?.label,
          }
        : null,
      payments,
      relatedBills: relatedBills.map((b) => ({
        id: b.id,
        status: b.status,
        originalSubtotalPaise: b.originalSubtotalPaise,
        taxBps: b.taxBps,
        taxPaise: b.taxPaise,
        discountPaise: b.discountPaise,
        finalPayablePaise: b.finalPayablePaise,
        paidAmountPaise: b.paidAmountPaise ?? 0,
        createdAt: b.createdAt,
        paidAt: b.paidAt,
      })),
      sessionOrders: sessionOrders.map((so) => {
        const soSub = so.items.reduce(
          (sum, it) => sum + it.pricePaise * it.qty,
          0,
        );
        return {
          id: so.id,
          orderNumber: so.orderNumber,
          status: so.status,
          totalAmountPaise:
            so.status === "cancelled"
              ? 0
              : soSub + calculateTaxPaise(soSub, defaultTaxBps),
          paid: so.paid,
          createdAt: so.createdAt,
        };
      }),
      timeline,
    };
  }

  /* ---- Audit Logs ---- */
  async appendAuditLog(scope: TenantScope, log: AuditLogDoc): Promise<void> {
    assertTenantScope(scope, log);
    const validated = auditLogDocSchema.parse(log);
    await this.db.setDoc(
      auditLogDocPath(scope.restaurantId, scope.branchId, validated.id),
      validated,
    );
  }
}
