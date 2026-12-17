import assert from "node:assert/strict";
import test from "node:test";
import { assertStaffAuthorized, StaffAuthError } from "../auth/staff-auth.ts";
import { loadFirestoreReceptionState } from "../reception/firestore-projection.ts";
import {
  auditLogsCollectionPath,
  billDocPath,
  branchDocPath,
  menuItemDocPath,
  notificationDocPath,
  orderDocPath,
  paymentDocPath,
  tableDocPath,
  tableSessionDocPath,
} from "./paths.ts";
import {
  MiseRepositories,
  RepositoryError,
  type FirestoreDataAdapter,
  type FirestoreReadWriteAdapter,
  type QueryFilter,
  type TenantScope,
} from "./repositories.ts";
import type {
  AuditLogDoc,
  BillDoc,
  BranchDoc,
  MenuItemDoc,
  NotificationDoc,
  OrderDoc,
  PaymentDoc,
  TableDoc,
  TableSessionDoc,
} from "./schemas.ts";

function createInMemoryFirestoreAdapter(): {
  adapter: FirestoreDataAdapter;
  store: Map<string, unknown>;
} {
  const store = new Map<string, unknown>();
  let txQueue = Promise.resolve();

  const makeAdapter = (
    backing: Map<string, unknown>,
  ): FirestoreReadWriteAdapter => ({
    async getDoc<T>(docPath: string): Promise<T | null> {
      const val = backing.get(docPath);
      return val !== undefined ? (structuredClone(val) as T) : null;
    },
    async setDoc<T>(docPath: string, data: T): Promise<void> {
      backing.set(docPath, structuredClone(data));
    },
    async deleteDoc(docPath: string): Promise<void> {
      backing.delete(docPath);
    },
    async queryCollection<T>(
      collectionPath: string,
      filters: readonly QueryFilter[] = [],
    ): Promise<T[]> {
      const prefix = `${collectionPath}/`;
      const results: T[] = [];
      for (const [key, val] of backing.entries()) {
        if (!key.startsWith(prefix)) continue;
        const remainder = key.slice(prefix.length);
        if (remainder.includes("/")) continue;
        const record = val as Record<string, unknown>;
        const matches = filters.every((f) => {
          if (f.op === "==") return record[f.field] === f.value;
          if (f.op === "!=") return record[f.field] !== f.value;
          return false;
        });
        if (matches) {
          results.push(structuredClone(val) as T);
        }
      }
      return results;
    },
    async countCollection(
      collectionPath: string,
      filters: readonly QueryFilter[] = [],
    ): Promise<number> {
      const items = await this.queryCollection<unknown>(
        collectionPath,
        filters,
      );
      return items.length;
    },
  });

  const root = makeAdapter(store);
  const adapter: FirestoreDataAdapter = {
    ...root,
    async runTransaction<T>(
      fn: (tx: FirestoreReadWriteAdapter) => Promise<T>,
    ): Promise<T> {
      const next = txQueue.then(async () => {
        const snapshot = new Map<string, unknown>(
          Array.from(store.entries()).map(([k, v]) => [k, structuredClone(v)]),
        );
        const txAdapter = makeAdapter(snapshot);
        const result = await fn(txAdapter);
        store.clear();
        for (const [k, v] of snapshot.entries()) {
          store.set(k, v);
        }
        return result;
      });
      txQueue = next.then(
        () => undefined,
        () => undefined,
      );
      return next;
    },
  };

  return { adapter, store };
}

const SCOPE_A: TenantScope = { restaurantId: "rest-1", branchId: "branch-a" };
const SCOPE_B: TenantScope = { restaurantId: "rest-1", branchId: "branch-b" };
const RECEPTION_ACTOR = { staffId: "STF-1002", role: "reception" as const };
const ADMIN_ACTOR = { staffId: "STF-1001", role: "admin" as const };

async function seedBranchAndTables(
  adapter: FirestoreDataAdapter,
  scope: TenantScope,
) {
  const now = 1_000_000;
  const branch: BranchDoc = {
    id: scope.branchId,
    restaurantId: scope.restaurantId,
    name: "Mise Test Branch",
    defaultTaxBps: 500,
    operatingStatus: "open",
    floors: [
      {
        id: "main-dining",
        name: "Main Dining",
        shortLabel: "Main",
        description: "",
        width: 1000,
        height: 620,
      },
      {
        id: "terrace",
        name: "Terrace",
        shortLabel: "Terrace",
        description: "",
        width: 1000,
        height: 620,
      },
    ],
    createdAt: now,
    updatedAt: now,
  };
  await adapter.setDoc(
    branchDocPath(scope.restaurantId, scope.branchId),
    branch,
  );

  const tables: TableDoc[] = [
    {
      id: "TBL-1",
      restaurantId: scope.restaurantId,
      branchId: scope.branchId,
      number: "Table 1",
      floorId: "main-dining",
      shape: "square",
      x: 100,
      y: 100,
      width: 110,
      height: 110,
      capacity: 4,
      status: "available",
      isActive: true,
      qrCodeId: "qr_tbl_1_abcdef",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "TBL-2",
      restaurantId: scope.restaurantId,
      branchId: scope.branchId,
      number: "Table 2",
      floorId: "main-dining",
      shape: "square",
      x: 240,
      y: 100,
      width: 110,
      height: 110,
      capacity: 4,
      status: "available",
      isActive: true,
      qrCodeId: "qr_tbl_2_abcdef",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "TBL-3",
      restaurantId: scope.restaurantId,
      branchId: scope.branchId,
      number: "Table 3",
      floorId: "terrace",
      shape: "round",
      x: 100,
      y: 100,
      width: 110,
      height: 110,
      capacity: 2,
      status: "available",
      isActive: true,
      qrCodeId: "qr_tbl_3_abcdef",
      createdAt: now,
      updatedAt: now,
    },
  ];
  for (const t of tables) {
    await adapter.setDoc(
      tableDocPath(scope.restaurantId, scope.branchId, t.id),
      t,
    );
  }

  const dishes: MenuItemDoc[] = [
    {
      id: "DISH-1",
      restaurantId: scope.restaurantId,
      branchId: scope.branchId,
      categoryId: "CAT-1",
      name: "Paneer Tikka",
      description: "Chargrilled cottage cheese",
      pricePaise: 25000, // ₹250.00
      isAvailable: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "DISH-2",
      restaurantId: scope.restaurantId,
      branchId: scope.branchId,
      categoryId: "CAT-1",
      name: "Sold Out Soup",
      description: "Unavailable item",
      pricePaise: 15000,
      isAvailable: false,
      createdAt: now,
      updatedAt: now,
    },
  ];
  for (const d of dishes) {
    await adapter.setDoc(
      menuItemDocPath(scope.restaurantId, scope.branchId, d.id),
      d,
    );
  }
}

test("Phase 5A: occupies and releases a table, preventing concurrent double-occupy and rotating customerAccessVersion", async () => {
  const { adapter } = createInMemoryFirestoreAdapter();
  await seedBranchAndTables(adapter, SCOPE_A);
  const repos = new MiseRepositories(adapter);

  const race = await Promise.allSettled([
    repos.occupyTableOrGroupTransaction(
      SCOPE_A,
      { targetType: "table", targetId: "TBL-1" },
      RECEPTION_ACTOR,
    ),
    repos.occupyTableOrGroupTransaction(
      SCOPE_A,
      { targetType: "table", targetId: "TBL-1" },
      RECEPTION_ACTOR,
    ),
  ]);

  assert.equal(race.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(race.filter((r) => r.status === "rejected").length, 1);

  const occupiedTable = await repos.getTableById(SCOPE_A, "TBL-1");
  assert.equal(occupiedTable?.status, "occupied");
  assert.ok(occupiedTable?.activeSessionId);

  const closedSession = await repos.closeSessionAndInvalidateCustomer(
    SCOPE_A,
    occupiedTable!.activeSessionId!,
    Date.now(),
    RECEPTION_ACTOR,
  );
  assert.equal(closedSession.status, "closed");
  assert.equal(closedSession.customerAccessVersion, 2);

  const releasedTable = await repos.getTableById(SCOPE_A, "TBL-1");
  assert.equal(releasedTable?.status, "available");
  assert.equal(releasedTable?.activeSessionId, undefined);
});

test("Phase 5A: combined table lifecycle (same-floor validation, 2-min expiry, occupy, split, release)", async () => {
  const { adapter } = createInMemoryFirestoreAdapter();
  await seedBranchAndTables(adapter, SCOPE_A);
  const repos = new MiseRepositories(adapter);

  // Cross-floor combine rejected
  await assert.rejects(
    () =>
      repos.combineTablesTransaction(
        SCOPE_A,
        { floorId: "main-dining", tableIds: ["TBL-1", "TBL-3"] },
        RECEPTION_ACTOR,
        1_000_000,
      ),
    (err: unknown) =>
      err instanceof RepositoryError && err.code === "CROSS_FLOOR_COMBINE",
  );

  // Combine TBL-1 + TBL-2 and verify 2-minute expiry cleanup
  const tempGroup = await repos.combineTablesTransaction(
    SCOPE_A,
    { floorId: "main-dining", tableIds: ["TBL-1", "TBL-2"] },
    RECEPTION_ACTOR,
    1_000_000,
  );
  assert.equal(tempGroup.label, "Table 1 + Table 2");
  assert.equal(tempGroup.totalCapacity, 8);
  assert.equal(tempGroup.isTemporary, true);

  const cleaned = await repos.cleanupExpiredCombinedGroupsTransaction(
    SCOPE_A,
    1_000_000 + 2 * 60_000 + 1,
  );
  assert.equal(cleaned, 1);
  assert.equal(
    (await repos.getTableById(SCOPE_A, "TBL-1"))?.combinedGroupId,
    undefined,
  );

  // Re-combine, occupy, verify split blocked while occupied, then release
  const group = await repos.combineTablesTransaction(
    SCOPE_A,
    { floorId: "main-dining", tableIds: ["TBL-1", "TBL-2"] },
    RECEPTION_ACTOR,
    2_000_000,
  );
  const session = await repos.occupyTableOrGroupTransaction(
    SCOPE_A,
    { targetType: "group", targetId: group.id },
    RECEPTION_ACTOR,
    2_001_000,
  );
  assert.equal(session.combinedGroupId, group.id);

  await assert.rejects(
    () =>
      repos.splitCombinedGroupTransaction(SCOPE_A, group.id, RECEPTION_ACTOR),
    (err: unknown) =>
      err instanceof RepositoryError && err.code === "GROUP_OCCUPIED",
  );

  await repos.closeSessionAndInvalidateCustomer(
    SCOPE_A,
    session.id,
    2_005_000,
    RECEPTION_ACTOR,
  );
  const stateAfterRelease = await loadFirestoreReceptionState(repos, SCOPE_A);
  assert.equal(stateAfterRelease.combinedGroups.length, 0);
  assert.equal(
    stateAfterRelease.tables.every((t) => t.status === "available"),
    true,
  );
});

test("Phase 5A: catalog ordering, quantity update, bill generation, discount validation, partial & full payments, and release blocking", async () => {
  const { adapter, store } = createInMemoryFirestoreAdapter();
  await seedBranchAndTables(adapter, SCOPE_A);
  const repos = new MiseRepositories(adapter);

  const session = await repos.occupyTableOrGroupTransaction(
    SCOPE_A,
    { targetType: "table", targetId: "TBL-1" },
    RECEPTION_ACTOR,
  );

  // Unavailable dish rejected
  await assert.rejects(
    () =>
      repos.addCatalogItemToTargetTransaction(
        SCOPE_A,
        {
          targetType: "table",
          targetId: "TBL-1",
          menuItemId: "DISH-2",
          qty: 1,
        },
        RECEPTION_ACTOR,
      ),
    (err: unknown) =>
      err instanceof RepositoryError && err.code === "DISH_UNAVAILABLE",
  );

  // Add 2x Paneer Tikka (25000 paise each = 50000 paise = ₹500.00)
  const order = await repos.addCatalogItemToTargetTransaction(
    SCOPE_A,
    { targetType: "table", targetId: "TBL-1", menuItemId: "DISH-1", qty: 2 },
    RECEPTION_ACTOR,
  );
  assert.equal(order.kitchenStatus, "queued");
  assert.equal(order.items[0].pricePaise, 25000);

  // Update quantity to 4 (subtotal = 100000 paise = ₹1000.00)
  const updatedOrder = await repos.updateOrderItemQtyTransaction(
    SCOPE_A,
    { orderId: order.id, itemId: order.items[0].id, qty: 4 },
    RECEPTION_ACTOR,
  );
  assert.equal(updatedOrder.items[0].qty, 4);

  // Admin changes menu price to 30000 paise -> existing order snapshot must NOT change
  await adapter.setDoc(
    menuItemDocPath(SCOPE_A.restaurantId, SCOPE_A.branchId, "DISH-1"),
    {
      id: "DISH-1",
      restaurantId: SCOPE_A.restaurantId,
      branchId: SCOPE_A.branchId,
      categoryId: "CAT-1",
      name: "Paneer Tikka",
      description: "Chargrilled cottage cheese",
      pricePaise: 30000,
      isAvailable: true,
      createdAt: 1_000_000,
      updatedAt: 2_000_000,
    },
  );
  const reloadedOrder = (await adapter.getDoc<OrderDoc>(
    orderDocPath(SCOPE_A.restaurantId, SCOPE_A.branchId, order.id),
  ))!;
  assert.equal(reloadedOrder.items[0].pricePaise, 25000);

  // Generate bill (100000 + 5% GST 5000 = 105000 paise)
  const bill = await repos.generateOrGetBillTransaction(
    SCOPE_A,
    order.id,
    RECEPTION_ACTOR,
  );
  assert.equal(bill.originalSubtotalPaise, 100000);
  assert.equal(bill.taxPaise, 5000);
  assert.equal(bill.finalPayablePaise, 105000);

  // Discount >= originalSubtotalPaise rejected
  await assert.rejects(
    () =>
      repos.applyBillDiscountTransaction(
        SCOPE_A,
        { orderId: order.id, discountPaise: 100000 },
        RECEPTION_ACTOR,
      ),
    (err: unknown) =>
      err instanceof RepositoryError &&
      err.code === "DISCOUNT_EXCEEDS_SUBTOTAL",
  );

  // Valid discount ₹100 (10000 paise) -> finalPayablePaise = 95000
  const discounted = await repos.applyBillDiscountTransaction(
    SCOPE_A,
    { orderId: order.id, discountPaise: 10000 },
    RECEPTION_ACTOR,
  );
  assert.equal(discounted.finalPayablePaise, 95000);

  // Partial payment 50000 paise -> bill partially_paid, release blocked
  const p1 = await repos.recordIdempotentPaymentTransaction(SCOPE_A, {
    billId: bill.id,
    paymentId: "pay_1",
    idempotencyKey: "idem_part_1_12345",
    method: "upi",
    processedByStaffId: RECEPTION_ACTOR.staffId,
    amountPaise: 50000,
    paymentStatus: "succeeded",
  });
  assert.equal(p1.bill.status, "partially_paid");

  // Duplicate retry of same idempotencyKey must deduplicate without double-charging
  const p1Dup = await repos.recordIdempotentPaymentTransaction(SCOPE_A, {
    billId: bill.id,
    paymentId: "pay_1_dup",
    idempotencyKey: "idem_part_1_12345",
    method: "upi",
    processedByStaffId: RECEPTION_ACTOR.staffId,
    amountPaise: 50000,
    paymentStatus: "succeeded",
  });
  assert.equal(p1Dup.deduplicated, true);
  assert.equal(p1Dup.bill.paidAmountPaise, 50000);

  // Release blocked while partially paid
  await assert.rejects(
    () => repos.closeSessionAndInvalidateCustomer(SCOPE_A, session.id),
    (err: unknown) =>
      err instanceof RepositoryError &&
      err.code === "UNPAID_BILL_BLOCKS_RELEASE",
  );

  // Final payment 45000 paise settles bill -> release succeeds, historical records preserved
  const p2 = await repos.recordIdempotentPaymentTransaction(SCOPE_A, {
    billId: bill.id,
    paymentId: "pay_2",
    idempotencyKey: "idem_part_2_12345",
    method: "card",
    processedByStaffId: RECEPTION_ACTOR.staffId,
    amountPaise: 45000,
    paymentStatus: "succeeded",
  });
  assert.equal(p2.bill.status, "paid");

  await repos.closeSessionAndInvalidateCustomer(
    SCOPE_A,
    session.id,
    Date.now(),
    RECEPTION_ACTOR,
  );

  // Historical bill, payments, session, order, and audit logs are preserved
  assert.ok(
    store.get(
      billDocPath(SCOPE_A.restaurantId, SCOPE_A.branchId, bill.id),
    ) as BillDoc,
  );
  assert.ok(
    store.get(
      paymentDocPath(SCOPE_A.restaurantId, SCOPE_A.branchId, bill.id, "pay_1"),
    ) as PaymentDoc,
  );
  assert.ok(
    store.get(
      paymentDocPath(SCOPE_A.restaurantId, SCOPE_A.branchId, bill.id, "pay_2"),
    ) as PaymentDoc,
  );
  assert.ok(
    store.get(
      tableSessionDocPath(SCOPE_A.restaurantId, SCOPE_A.branchId, session.id),
    ) as TableSessionDoc,
  );

  const logs = await adapter.queryCollection<AuditLogDoc>(
    auditLogsCollectionPath(SCOPE_A.restaurantId, SCOPE_A.branchId),
  );
  assert.ok(logs.some((l) => l.action === "table.occupy"));
  assert.ok(logs.some((l) => l.action === "order.item_add"));
  assert.ok(logs.some((l) => l.action === "bill.generate"));
  assert.ok(logs.some((l) => l.action === "bill.discount"));
  assert.ok(logs.some((l) => l.action === "table.release"));
});

test("Phase 5A: staff assistance requests, notification resolution, RBAC, and cross-branch isolation", async () => {
  const { adapter } = createInMemoryFirestoreAdapter();
  await seedBranchAndTables(adapter, SCOPE_A);
  const repos = new MiseRepositories(adapter);

  const session = await repos.occupyTableOrGroupTransaction(
    SCOPE_A,
    { targetType: "table", targetId: "TBL-1" },
    RECEPTION_ACTOR,
  );

  // Cannot dispatch assistance if customer never requested it
  await assert.rejects(
    () =>
      repos.handleAssistanceActionTransaction(
        SCOPE_A,
        { targetType: "table", targetId: "TBL-1", mode: "dispatch" },
        RECEPTION_ACTOR,
      ),
    (err: unknown) =>
      err instanceof RepositoryError && err.code === "NO_ASSISTANCE_REQUEST",
  );

  // Simulate customer QR assistance request + notification
  await adapter.setDoc(
    tableSessionDocPath(SCOPE_A.restaurantId, SCOPE_A.branchId, session.id),
    {
      ...session,
      assistanceRequested: true,
      assistanceStatus: "requested",
      assistanceRequestedAt: 2_000_000,
    },
  );
  const notif: NotificationDoc = {
    id: "notif_1",
    restaurantId: SCOPE_A.restaurantId,
    branchId: SCOPE_A.branchId,
    type: "urgent",
    title: "Assistance requested at Table 1",
    message: "Guest requested assistance",
    targetTableId: "TBL-1",
    sessionId: session.id,
    read: false,
    createdAt: 2_000_000,
  };
  await adapter.setDoc(
    notificationDocPath(SCOPE_A.restaurantId, SCOPE_A.branchId, notif.id),
    notif,
  );

  const dispatched = await repos.handleAssistanceActionTransaction(
    SCOPE_A,
    { targetType: "table", targetId: "TBL-1", mode: "dispatch" },
    RECEPTION_ACTOR,
  );
  assert.equal(dispatched.assistanceStatus, "dispatched");

  const strictAdapter: typeof adapter = {
    ...adapter,
    async runTransaction(fn) {
      return adapter.runTransaction(async (tx) => {
        let wrote = false;
        const strictTx: typeof tx = {
          async getDoc(path) {
            if (wrote) {
              throw new Error("Firestore transactions require all reads before writes.");
            }
            return tx.getDoc(path);
          },
          async queryCollection(path, filters) {
            if (wrote) {
              throw new Error("Firestore transactions require all reads before writes.");
            }
            return tx.queryCollection(path, filters);
          },
          async countCollection(path, filters) {
            if (wrote) {
              throw new Error("Firestore transactions require all reads before writes.");
            }
            return tx.countCollection(path, filters);
          },
          async setDoc(path, data) {
            wrote = true;
            return tx.setDoc(path, data);
          },
          async deleteDoc(path) {
            wrote = true;
            return tx.deleteDoc(path);
          },
        };
        return fn(strictTx);
      });
    },
  };
  const strictRepos = new MiseRepositories(strictAdapter);

  const resolved = await strictRepos.handleAssistanceActionTransaction(
    SCOPE_A,
    { targetType: "table", targetId: "TBL-1", mode: "resolve" },
    RECEPTION_ACTOR,
  );
  assert.equal(resolved.assistanceRequested, false);
  assert.equal(resolved.assistanceStatus, "resolved");
  const notifAfter = await adapter.getDoc<NotificationDoc>(
    notificationDocPath(SCOPE_A.restaurantId, SCOPE_A.branchId, notif.id),
  );
  assert.equal(notifAfter?.read, true);

  // Cross-branch isolation: branch B cannot touch branch A's table
  await assert.rejects(
    () =>
      repos.occupyTableOrGroupTransaction(
        SCOPE_B,
        { targetType: "table", targetId: "TBL-1" },
        ADMIN_ACTOR,
      ),
    (err: unknown) => err instanceof RepositoryError && err.statusCode === 404,
  );

  // RBAC: kitchen role is rejected for reception operations
  assert.throws(
    () =>
      assertStaffAuthorized(
        {
          uid: "u-k",
          staffId: "STF-1003",
          name: "Chef",
          email: "chef@mise.local",
          role: "kitchen",
          status: "active",
          restaurantId: SCOPE_A.restaurantId,
          branchId: SCOPE_A.branchId,
        },
        { allowedRoles: ["reception", "admin"] },
      ),
    (err: unknown) => err instanceof StaffAuthError && err.statusCode === 403,
  );
});

test("Phase 5A cleanup: online payments start pending and require provider verification while cash can be recorded by staff", async () => {
  const { adapter } = createInMemoryFirestoreAdapter();
  await seedBranchAndTables(adapter, SCOPE_A);
  const repos = new MiseRepositories(adapter);

  await repos.occupyTableOrGroupTransaction(
    SCOPE_A,
    { targetType: "table", targetId: "TBL-1" },
    RECEPTION_ACTOR,
  );
  const order = await repos.addCatalogItemToTargetTransaction(
    SCOPE_A,
    { targetType: "table", targetId: "TBL-1", menuItemId: "DISH-1", qty: 2 },
    RECEPTION_ACTOR,
  );
  const bill = await repos.generateOrGetBillTransaction(
    SCOPE_A,
    order.id,
    RECEPTION_ACTOR,
  );

  const pendingUpi = await repos.recordIdempotentPaymentTransaction(SCOPE_A, {
    billId: bill.id,
    paymentId: "pay_upi_1",
    idempotencyKey: "idem_upi_stable_1",
    method: "upi",
    processedByStaffId: RECEPTION_ACTOR.staffId,
    amountPaise: 20_000,
    paymentStatus: "pending",
  });
  assert.equal(pendingUpi.payment.status, "pending");
  assert.equal(pendingUpi.bill.paidAmountPaise, 0);

  await assert.rejects(
    () =>
      repos.recordIdempotentPaymentTransaction(SCOPE_A, {
        billId: bill.id,
        paymentId: "pay_upi_1",
        idempotencyKey: "idem_upi_stable_1",
        method: "upi",
        processedByStaffId: RECEPTION_ACTOR.staffId,
        amountPaise: 20_000,
        paymentStatus: "succeeded",
      }),
    (err: unknown) =>
      err instanceof RepositoryError &&
      err.statusCode === 403 &&
      err.code === "UNVERIFIED_PAYMENT_CONFIRMATION",
  );

  const verifiedUpi = await repos.recordIdempotentPaymentTransaction(SCOPE_A, {
    billId: bill.id,
    paymentId: "pay_upi_1",
    idempotencyKey: "idem_upi_stable_1",
    method: "upi",
    processedByStaffId: RECEPTION_ACTOR.staffId,
    amountPaise: 20_000,
    paymentStatus: "succeeded",
    providerReference: "cf_ref_upi_1",
    verification: {
      kind: "provider_api_verified",
      providerReference: "cf_ref_upi_1",
    },
  });
  assert.equal(verifiedUpi.payment.status, "succeeded");
  assert.equal(verifiedUpi.bill.paidAmountPaise, 20_000);
});
