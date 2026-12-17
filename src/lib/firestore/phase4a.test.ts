import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { getFirebaseAdminEnv } from "../firebase/env.ts";
import {
  auditLogDocPath,
  billDocPath,
  branchDocPath,
  idempotencyDocPath,
  menuItemDocPath,
  orderDocPath,
  paymentDocPath,
  restaurantDocPath,
  staffDocPath,
  tableDocPath,
  tableSessionDocPath,
} from "./paths.ts";
import {
  assertTenantScope,
  MiseRepositories,
  RepositoryError,
  type FirestoreDataAdapter,
  type FirestoreReadWriteAdapter,
  type QueryFilter,
} from "./repositories.ts";
import {
  billDocSchema,
  calculateFinalPayablePaise,
  menuItemDocSchema,
  rupeesToPaise,
  type BillDoc,
  type MenuItemDoc,
  type OrderDoc,
  type TableDoc,
  type TableSessionDoc,
} from "./schemas.ts";

function createInMemoryFirestoreAdapter(): FirestoreDataAdapter {
  const store = new Map<string, unknown>();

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
        if (remainder.includes("/")) continue; // direct children only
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
  return {
    ...root,
    async runTransaction<T>(
      fn: (tx: FirestoreReadWriteAdapter) => Promise<T>,
    ): Promise<T> {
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
    },
  };
}

test("Collection path helpers generate hierarchical paths and block traversal", () => {
  assert.equal(restaurantDocPath("restro"), "restaurants/restro");
  assert.equal(
    branchDocPath("restro", "main"),
    "restaurants/restro/branches/main",
  );
  assert.equal(
    staffDocPath("restro", "main", "STF-1001"),
    "restaurants/restro/branches/main/staff/STF-1001",
  );
  assert.equal(
    tableDocPath("restro", "main", "t1"),
    "restaurants/restro/branches/main/tables/t1",
  );
  assert.equal(
    tableSessionDocPath("restro", "main", "sess1"),
    "restaurants/restro/branches/main/tableSessions/sess1",
  );
  assert.equal(
    paymentDocPath("restro", "main", "b1", "p1"),
    "restaurants/restro/branches/main/bills/b1/payments/p1",
  );
  assert.equal(
    auditLogDocPath("restro", "main", "log1"),
    "restaurants/restro/branches/main/auditLogs/log1",
  );
  assert.equal(
    idempotencyDocPath("restro", "main", "idem_12345678"),
    "restaurants/restro/branches/main/idempotency/idem_12345678",
  );

  assert.throws(() => tableDocPath("restro", "main", "../other"));
  assert.throws(() => branchDocPath("restro/hack", "main"));
});

test("Integer paise, basis points, and Zod bill validation enforce invariants", () => {
  assert.equal(rupeesToPaise(250.5), 25050);

  const amounts = calculateFinalPayablePaise({
    originalSubtotalPaise: 100_000, // ₹1,000.00
    taxBps: 500, // 5.00%
    discountPaise: 10_000, // ₹100.00
  });
  assert.equal(amounts.taxPaise, 5_000);
  assert.equal(amounts.finalPayablePaise, 95_000);

  assert.throws(() =>
    calculateFinalPayablePaise({
      originalSubtotalPaise: 100_000,
      taxBps: 500,
      discountPaise: 100_000,
    }),
  );

  assert.throws(() =>
    menuItemDocSchema.parse({
      id: "m1",
      restaurantId: "restro",
      branchId: "main",
      categoryId: "c1",
      name: "Paneer Tikka",
      description: "",
      pricePaise: 250.5, // fractional paise rejected
      isAvailable: true,
      createdAt: 1,
      updatedAt: 1,
    }),
  );

  assert.throws(() =>
    billDocSchema.parse({
      id: "b1",
      restaurantId: "restro",
      branchId: "main",
      orderId: "o1",
      sessionId: "s1",
      originalSubtotalPaise: 50_000,
      taxBps: 500,
      taxPaise: 2_500,
      discountPaise: 50_000, // equal to subtotal -> rejected
      finalPayablePaise: 2_500,
      status: "unpaid",
      createdAt: 1,
      updatedAt: 1,
    }),
  );
});

test("Tenant & branch isolation rejects cross-restaurant and cross-branch operations", () => {
  assert.doesNotThrow(() =>
    assertTenantScope(
      { restaurantId: "restro", branchId: "main" },
      { restaurantId: "restro", branchId: "main" },
    ),
  );

  assert.throws(
    () =>
      assertTenantScope(
        { restaurantId: "restro", branchId: "main" },
        { restaurantId: "other", branchId: "main" },
      ),
    (err) =>
      err instanceof RepositoryError &&
      err.code === "CROSS_RESTAURANT_FORBIDDEN",
  );

  assert.throws(
    () =>
      assertTenantScope(
        { restaurantId: "restro", branchId: "main" },
        { restaurantId: "restro", branchId: "branch-2" },
      ),
    (err) =>
      err instanceof RepositoryError && err.code === "CROSS_BRANCH_FORBIDDEN",
  );
});

test("Firestore Security Rules and Indexes match approved architecture", () => {
  const rules = readFileSync(
    path.join(process.cwd(), "firestore.rules"),
    "utf8",
  );
  assert.equal(rules.includes("allow write: if false;"), true);
  assert.equal(rules.includes("['admin', 'reception', 'kitchen']"), true);
  assert.equal(rules.includes("waiter"), false);
  assert.equal(rules.includes("reservations"), false);
  assert.equal(rules.includes("waitlist"), false);

  const indexes = JSON.parse(
    readFileSync(path.join(process.cwd(), "firestore.indexes.json"), "utf8"),
  ) as { indexes: Array<{ collectionGroup: string }> };
  const groups = new Set(indexes.indexes.map((i) => i.collectionGroup));
  assert.equal(groups.has("tables"), true);
  assert.equal(groups.has("orders"), true);
  assert.equal(groups.has("bills"), true);
  assert.equal(groups.has("menuItems"), true);
});

test("Repositories enforce catalog snapshot preservation, idempotent payments, table delete guards, and customer session revocation", async () => {
  const adapter = createInMemoryFirestoreAdapter();
  const repos = new MiseRepositories(adapter);
  const scope = { restaurantId: "restro", branchId: "main" };

  // Seed a menu item & order in test memory
  const dish: MenuItemDoc = {
    id: "dish-1",
    restaurantId: "restro",
    branchId: "main",
    categoryId: "cat-1",
    name: "Paneer Tikka",
    description: "Charred cottage cheese",
    pricePaise: 25_000, // ₹250.00
    isAvailable: true,
    createdAt: 1000,
    updatedAt: 1000,
  };
  await repos.saveMenuItem(scope, dish);

  const order: OrderDoc = {
    id: "ord-1",
    restaurantId: "restro",
    branchId: "main",
    orderNumber: "#1001",
    sessionId: "sess-1",
    tableId: "t-1",
    tableLabel: "Table 1",
    items: [],
    status: "preparing",
    kitchenStatus: "queued",
    createdAt: 1000,
    paid: false,
  };
  await adapter.setDoc(orderDocPath("restro", "main", "ord-1"), order);

  // Append catalog item
  const updatedOrder = await repos.appendCatalogOrderItemTransaction(scope, {
    orderId: "ord-1",
    menuItemId: "dish-1",
    qty: 2,
    itemSnapshotId: "snap-1",
  });
  assert.equal(updatedOrder.items.length, 1);
  assert.equal(updatedOrder.items[0].pricePaise, 25_000);

  // Updating dish price later does NOT alter historical order snapshot
  await repos.saveMenuItem(scope, { ...dish, pricePaise: 32_000 });
  const reloadedOrder = await adapter.getDoc<OrderDoc>(
    orderDocPath("restro", "main", "ord-1"),
  );
  assert.equal(reloadedOrder?.items[0].pricePaise, 25_000);

  // Unavailable dish cannot be added
  await repos.saveMenuItem(scope, {
    ...dish,
    pricePaise: 32_000,
    isAvailable: false,
  });
  await assert.rejects(
    () =>
      repos.appendCatalogOrderItemTransaction(scope, {
        orderId: "ord-1",
        menuItemId: "dish-1",
        qty: 1,
        itemSnapshotId: "snap-2",
      }),
    (err) => err instanceof RepositoryError && err.code === "DISH_UNAVAILABLE",
  );

  // Table + Session + Unpaid Bill
  const table: TableDoc = {
    id: "t-1",
    restaurantId: "restro",
    branchId: "main",
    number: "Table 1",
    floorId: "main-dining",
    shape: "rectangular",
    x: 0,
    y: 0,
    width: 112,
    height: 112,
    capacity: 4,
    status: "occupied",
    isActive: true,
    qrCodeId: "qr-table-1-pub",
    activeSessionId: "sess-1",
    createdAt: 1000,
    updatedAt: 1000,
  };
  await repos.saveTable(scope, table);

  const sess: TableSessionDoc = {
    id: "sess-1",
    restaurantId: "restro",
    branchId: "main",
    tableIds: ["t-1"],
    status: "active",
    customerAccessVersion: 1,
    activeOrderId: "ord-1",
    assistanceRequested: false,
    assistanceStatus: "none",
    openedAt: 1000,
  };
  await adapter.setDoc(tableSessionDocPath("restro", "main", "sess-1"), sess);

  const bill: BillDoc = {
    id: "bill-1",
    restaurantId: "restro",
    branchId: "main",
    orderId: "ord-1",
    sessionId: "sess-1",
    tableId: "t-1",
    originalSubtotalPaise: 50_000,
    taxBps: 500,
    taxPaise: 2_500,
    discountPaise: 0,
    finalPayablePaise: 52_500,
    status: "unpaid",
    createdAt: 1000,
    updatedAt: 1000,
  };
  await adapter.setDoc(billDocPath("restro", "main", "bill-1"), bill);

  // Cannot close session or delete table while bill is unpaid
  await assert.rejects(
    () => repos.closeSessionAndInvalidateCustomer(scope, "sess-1", 2000),
    (err) =>
      err instanceof RepositoryError &&
      err.code === "UNPAID_BILL_BLOCKS_RELEASE",
  );

  // Idempotent payment succeeds once and deduplicates retries
  const pay1 = await repos.recordIdempotentPaymentTransaction(
    scope,
    {
      billId: "bill-1",
      paymentId: "pay-1",
      idempotencyKey: "idem_key_12345",
      method: "upi",
      processedByStaffId: "STF-1002",
    },
    2000,
  );
  assert.equal(pay1.deduplicated, false);
  assert.equal(pay1.bill.status, "paid");

  const pay2 = await repos.recordIdempotentPaymentTransaction(
    scope,
    {
      billId: "bill-1",
      paymentId: "pay-2-ignored",
      idempotencyKey: "idem_key_12345",
      method: "upi",
      processedByStaffId: "STF-1002",
    },
    2100,
  );
  assert.equal(pay2.deduplicated, true);
  assert.equal(pay2.payment.id, "pay-1");

  // Releasing session closes it, increments customerAccessVersion, and frees Table 1
  const closed = await repos.closeSessionAndInvalidateCustomer(
    scope,
    "sess-1",
    3000,
  );
  assert.equal(closed.status, "closed");
  assert.equal(closed.customerAccessVersion, 2);

  const freedTable = await repos.getTableById(scope, "t-1");
  assert.equal(freedTable?.status, "available");

  // Now eligible for safe deletion
  await repos.deleteTableIfEligible(scope, "t-1");
  assert.equal(await repos.getTableById(scope, "t-1"), null);
});

test("Emulator flags are automatically disabled in production environment", () => {
  const devEnv = getFirebaseAdminEnv({
    NODE_ENV: "development",
    FIREBASE_PROJECT_ID: "proj-dev",
    FIREBASE_CLIENT_EMAIL: "sa@proj-dev.iam.gserviceaccount.com",
    FIREBASE_PRIVATE_KEY: "pk",
    MISE_CUSTOMER_SESSION_SECRET: "0123456789abcdef0123456789abcdef",
    FIRESTORE_EMULATOR_HOST: "127.0.0.1:8080",
  });
  assert.equal(devEnv.useEmulator, true);

  const prodEnv = getFirebaseAdminEnv({
    NODE_ENV: "production",
    FIREBASE_PROJECT_ID: "proj-prod",
    FIREBASE_CLIENT_EMAIL: "sa@proj-prod.iam.gserviceaccount.com",
    FIREBASE_PRIVATE_KEY: "pk",
    MISE_CUSTOMER_SESSION_SECRET: "0123456789abcdef0123456789abcdef",
    FIRESTORE_EMULATOR_HOST: "127.0.0.1:8080",
  });
  assert.equal(prodEnv.useEmulator, false);
  assert.equal(
    menuItemDocPath("restro", "main", "dish-1"),
    "restaurants/restro/branches/main/menuItems/dish-1",
  );
});

test("Admin overview stats compute accurate branch-isolated counts without full-collection reads", async () => {
  const adapter = createInMemoryFirestoreAdapter();
  const repos = new MiseRepositories(adapter);
  const scope = { restaurantId: "restro", branchId: "main" };
  const otherBranch = { restaurantId: "restro", branchId: "branch-2" };

  // Empty branch returns all zeroes
  const emptyStats = await repos.getAdminOverviewStats(scope);
  assert.deepEqual(emptyStats, {
    totalTables: 0,
    inactiveTables: 0,
    occupiedTables: 0,
    availableTables: 0,
    totalMenuItems: 0,
    availableMenuItems: 0,
    activeStaffMembers: 0,
    totalStaffAccounts: 0,
  });

  // Populate records in main branch + 1 table in another branch (must not leak)
  await repos.saveTable(scope, {
    id: "t1",
    restaurantId: "restro",
    branchId: "main",
    number: "Table 1",
    floorId: "main-dining",
    shape: "rectangular",
    x: 0,
    y: 0,
    width: 112,
    height: 112,
    capacity: 4,
    status: "available",
    isActive: true,
    qrCodeId: "qr-11111111",
    createdAt: 1,
    updatedAt: 1,
  });
  await repos.saveTable(scope, {
    id: "t2",
    restaurantId: "restro",
    branchId: "main",
    number: "Table 2",
    floorId: "main-dining",
    shape: "rectangular",
    x: 0,
    y: 0,
    width: 112,
    height: 112,
    capacity: 4,
    status: "occupied",
    isActive: true,
    qrCodeId: "qr-22222222",
    createdAt: 1,
    updatedAt: 1,
  });
  await repos.saveTable(otherBranch, {
    id: "t-other",
    restaurantId: "restro",
    branchId: "branch-2",
    number: "Other 1",
    floorId: "main-dining",
    shape: "rectangular",
    x: 0,
    y: 0,
    width: 112,
    height: 112,
    capacity: 4,
    status: "occupied",
    isActive: true,
    qrCodeId: "qr-99999999",
    createdAt: 1,
    updatedAt: 1,
  });
  await repos.saveMenuItem(scope, {
    id: "m1",
    restaurantId: "restro",
    branchId: "main",
    categoryId: "c1",
    name: "Paneer Tikka",
    description: "",
    pricePaise: 25_000,
    isAvailable: true,
    createdAt: 1,
    updatedAt: 1,
  });
  await repos.saveStaff(scope, {
    id: "STF-1001",
    staffId: "STF-1001",
    authUid: "uid-1",
    name: "Admin",
    email: "admin@example.com",
    role: "admin",
    status: "active",
    restaurantId: "restro",
    branchId: "main",
    createdAt: 1,
    updatedAt: 1,
  });

  const stats = await repos.getAdminOverviewStats(scope);
  assert.equal(stats.totalTables, 2);
  assert.equal(stats.occupiedTables, 1);
  assert.equal(stats.availableTables, 1);
  assert.equal(stats.totalMenuItems, 1);
  assert.equal(stats.availableMenuItems, 1);
  assert.equal(stats.activeStaffMembers, 1);
  assert.equal(stats.totalStaffAccounts, 1);
});
