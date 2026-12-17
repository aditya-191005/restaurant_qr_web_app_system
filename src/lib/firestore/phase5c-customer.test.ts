import assert from "node:assert/strict";
import test from "node:test";
import {
  authenticateCustomerQr,
  CustomerAuthError,
  verifyActiveCustomerSession,
} from "../auth/customer-session.ts";
import {
  clearScopedCart,
  loadScopedCart,
  saveScopedCart,
  type CartStorageLike,
} from "../customer/cart-storage.ts";
import { loadFirestoreReceptionState } from "../reception/firestore-projection.ts";
import {
  branchDocPath,
  menuCategoryDocPath,
  menuItemDocPath,
  orderDocPath,
  tableDocPath,
  tableSessionDocPath,
} from "./paths.ts";
import {
  MiseRepositories,
  RepositoryError,
  type FirestoreDataAdapter,
  type FirestoreReadWriteAdapter,
  type QueryFilter,
  type QueryOptions,
  type TenantScope,
} from "./repositories.ts";
import type {
  BranchDoc,
  MenuCategoryDoc,
  MenuItemDoc,
  OrderDoc,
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
      options?: QueryOptions,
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
          if (f.op === "in" && Array.isArray(f.value)) {
            return f.value.includes(record[f.field]);
          }
          return false;
        });
        if (matches) {
          results.push(structuredClone(val) as T);
        }
      }
      if (options?.orderBy) {
        const { field, direction = "asc" } = options.orderBy;
        results.sort((a, b) => {
          const av = (a as Record<string, unknown>)[field];
          const bv = (b as Record<string, unknown>)[field];
          if (typeof av === "number" && typeof bv === "number") {
            return direction === "asc" ? av - bv : bv - av;
          }
          const cmp = String(av ?? "").localeCompare(String(bv ?? ""));
          return direction === "asc" ? cmp : -cmp;
        });
      }
      if (options?.limit !== undefined) {
        return results.slice(0, options.limit);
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
const KITCHEN_ACTOR = { staffId: "STF-1003", role: "kitchen" as const };
const TEST_SECRET = "test-customer-qr-signing-secret-1234567890";

async function seedCustomerFixture(adapter: FirestoreDataAdapter) {
  const now = 1_000_000;
  const branch: BranchDoc = {
    id: SCOPE_A.branchId,
    restaurantId: SCOPE_A.restaurantId,
    name: "Mise Bistro",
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
    ],
    createdAt: now,
    updatedAt: now,
  };
  await adapter.setDoc(
    branchDocPath(SCOPE_A.restaurantId, SCOPE_A.branchId),
    branch,
  );

  const tables: TableDoc[] = [
    {
      id: "TBL-1",
      restaurantId: SCOPE_A.restaurantId,
      branchId: SCOPE_A.branchId,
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
      qrCodeId: "qr_tbl_1_customer",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "TBL-2",
      restaurantId: SCOPE_A.restaurantId,
      branchId: SCOPE_A.branchId,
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
      qrCodeId: "qr_tbl_2_customer",
      createdAt: now,
      updatedAt: now,
    },
  ];
  for (const t of tables) {
    await adapter.setDoc(
      tableDocPath(SCOPE_A.restaurantId, SCOPE_A.branchId, t.id),
      t,
    );
  }

  const cat: MenuCategoryDoc = {
    id: "CAT-1",
    restaurantId: SCOPE_A.restaurantId,
    branchId: SCOPE_A.branchId,
    name: "Mains",
    sortOrder: 1,
    createdAt: now,
    updatedAt: now,
  };
  await adapter.setDoc(
    menuCategoryDocPath(SCOPE_A.restaurantId, SCOPE_A.branchId, cat.id),
    cat,
  );

  const dishes: MenuItemDoc[] = [
    {
      id: "DISH-1",
      restaurantId: SCOPE_A.restaurantId,
      branchId: SCOPE_A.branchId,
      categoryId: "CAT-1",
      name: "Butter Chicken",
      description: "Rich tomato gravy",
      pricePaise: 38000,
      isAvailable: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "DISH-2",
      restaurantId: SCOPE_A.restaurantId,
      branchId: SCOPE_A.branchId,
      categoryId: "CAT-1",
      name: "Sold Out Biryani",
      description: "Currently unavailable",
      pricePaise: 42000,
      isAvailable: false,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "DISH-B",
      restaurantId: SCOPE_B.restaurantId,
      branchId: SCOPE_B.branchId,
      categoryId: "CAT-B",
      name: "Branch B Dish",
      description: "Other branch dish",
      pricePaise: 20000,
      isAvailable: true,
      createdAt: now,
      updatedAt: now,
    },
  ];
  for (const d of dishes) {
    await adapter.setDoc(menuItemDocPath(d.restaurantId, d.branchId, d.id), d);
  }
}

test("Phase 5C: QR session authentication, revocation on table release, and cross-table rejection", async () => {
  const { adapter } = createInMemoryFirestoreAdapter();
  await seedCustomerFixture(adapter);
  const repos = new MiseRepositories(adapter);

  const storeDeps = {
    async findTableByQrCode(
      restaurantId: string,
      branchId: string,
      qrCodeId: string,
    ) {
      const t = await repos.findTableByQrCode(
        { restaurantId, branchId },
        qrCodeId,
      );
      return t
        ? {
            id: t.id,
            number: t.number,
            floorId: t.floorId,
            qrCodeId: t.qrCodeId,
            isActive: t.isActive,
            activeSessionId: t.activeSessionId,
          }
        : null;
    },
    async getTableSession(
      restaurantId: string,
      branchId: string,
      sessionId: string,
    ) {
      const s = await adapter.getDoc<TableSessionDoc>(
        tableSessionDocPath(restaurantId, branchId, sessionId),
      );
      return s
        ? {
            id: s.id,
            restaurantId: s.restaurantId,
            branchId: s.branchId,
            tableIds: s.tableIds,
            status: s.status,
            customerAccessVersion: s.customerAccessVersion,
          }
        : null;
    },
  };

  // Invalid QR rejected
  await assert.rejects(
    () =>
      authenticateCustomerQr(
        {
          qrCodeId: "qr_invalid",
          restaurantId: SCOPE_A.restaurantId,
          branchId: SCOPE_A.branchId,
        },
        storeDeps,
        TEST_SECRET,
      ),
    (err: unknown) =>
      err instanceof CustomerAuthError && err.code === "QR_NOT_FOUND",
  );

  // Table with no active session rejected
  await assert.rejects(
    () =>
      authenticateCustomerQr(
        {
          qrCodeId: "qr_tbl_1_customer",
          restaurantId: SCOPE_A.restaurantId,
          branchId: SCOPE_A.branchId,
        },
        storeDeps,
        TEST_SECRET,
      ),
    (err: unknown) =>
      err instanceof CustomerAuthError && err.code === "NO_ACTIVE_SESSION",
  );

  // Occupy Table 1 -> valid QR issues session cookie
  const session = await repos.occupyTableOrGroupTransaction(
    SCOPE_A,
    { targetType: "table", targetId: "TBL-1" },
    RECEPTION_ACTOR,
  );
  const authResult = await authenticateCustomerQr(
    {
      qrCodeId: "qr_tbl_1_customer",
      restaurantId: SCOPE_A.restaurantId,
      branchId: SCOPE_A.branchId,
    },
    storeDeps,
    TEST_SECRET,
  );
  const verified = await verifyActiveCustomerSession(
    authResult.token,
    storeDeps,
    TEST_SECRET,
  );
  assert.equal(verified.tableId, "TBL-1");
  assert.equal(verified.sessionId, session.id);

  // Customer cannot access Table 2 using their Table 1 session
  await assert.rejects(
    () =>
      repos.createCustomerOrderTransaction(SCOPE_A, {
        tableId: "TBL-2",
        sessionId: session.id,
        idempotencyKey: "cust_wrong_table_1",
        items: [{ menuItemId: "DISH-1", qty: 1 }],
      }),
    (err: unknown) => err instanceof RepositoryError && err.statusCode === 401,
  );

  // Release table -> old customer session is immediately revoked
  await repos.closeSessionAndInvalidateCustomer(SCOPE_A, session.id);
  await assert.rejects(
    () => verifyActiveCustomerSession(authResult.token, storeDeps, TEST_SECRET),
    (err: unknown) =>
      err instanceof CustomerAuthError &&
      err.code === "REVOKED_CUSTOMER_SESSION",
  );
  await assert.rejects(
    () =>
      repos.createCustomerOrderTransaction(SCOPE_A, {
        tableId: "TBL-1",
        sessionId: session.id,
        idempotencyKey: "cust_closed_session_1",
        items: [{ menuItemId: "DISH-1", qty: 1 }],
      }),
    (err: unknown) => err instanceof RepositoryError && err.statusCode === 401,
  );
});

test("Phase 5C: menu filtering, authoritative pricing, idempotency, concurrent multi-customer orders, and Kitchen/Reception/Notification isolation", async () => {
  const { adapter } = createInMemoryFirestoreAdapter();
  await seedCustomerFixture(adapter);
  const repos = new MiseRepositories(adapter);

  const session1 = await repos.occupyTableOrGroupTransaction(
    SCOPE_A,
    { targetType: "table", targetId: "TBL-1" },
    RECEPTION_ACTOR,
    1_000_000,
  );
  const session2 = await repos.occupyTableOrGroupTransaction(
    SCOPE_A,
    { targetType: "table", targetId: "TBL-2" },
    RECEPTION_ACTOR,
    1_000_000,
  );

  // Customer menu only exposes available items in Scope A
  const menuSnap = await repos.getCustomerMenuAndSessionSnapshot(SCOPE_A, {
    tableId: "TBL-1",
    sessionId: session1.id,
  });
  assert.equal(menuSnap.items.length, 1);
  assert.equal(menuSnap.items[0].id, "DISH-1");
  assert.equal(menuSnap.items[0].pricePaise, 38000);

  // Unavailable dish & cross-branch dish rejected
  await assert.rejects(
    () =>
      repos.createCustomerOrderTransaction(SCOPE_A, {
        tableId: "TBL-1",
        sessionId: session1.id,
        idempotencyKey: "cust_unavail_1234",
        items: [{ menuItemId: "DISH-2", qty: 1 }],
      }),
    (err: unknown) =>
      err instanceof RepositoryError && err.code === "DISH_UNAVAILABLE",
  );
  await assert.rejects(
    () =>
      repos.createCustomerOrderTransaction(SCOPE_A, {
        tableId: "TBL-1",
        sessionId: session1.id,
        idempotencyKey: "cust_crossbranch_1",
        items: [{ menuItemId: "DISH-B", qty: 1 }],
      }),
    (err: unknown) => err instanceof RepositoryError && err.statusCode === 404,
  );

  // Invalid quantity rejected
  await assert.rejects(
    () =>
      repos.createCustomerOrderTransaction(SCOPE_A, {
        tableId: "TBL-1",
        sessionId: session1.id,
        idempotencyKey: "cust_bad_qty_1234",
        items: [{ menuItemId: "DISH-1", qty: 0 }],
      }),
    (err: unknown) =>
      err instanceof RepositoryError && err.code === "INVALID_QTY",
  );

  // Concurrent orders from two guests at Table 1 both succeed without overwriting each other
  const [c1, c2] = await Promise.all([
    repos.createCustomerOrderTransaction(
      SCOPE_A,
      {
        tableId: "TBL-1",
        sessionId: session1.id,
        idempotencyKey: "cust_guest1_order_1",
        items: [{ menuItemId: "DISH-1", qty: 2 }],
      },
      1_010_000,
    ),
    repos.createCustomerOrderTransaction(
      SCOPE_A,
      {
        tableId: "TBL-1",
        sessionId: session1.id,
        idempotencyKey: "cust_guest2_order_1",
        items: [{ menuItemId: "DISH-1", qty: 1 }],
      },
      1_011_000,
    ),
  ]);
  assert.notEqual(c1.order.id, c2.order.id);
  assert.equal(c1.order.status, "queued");
  assert.equal(c1.order.kitchenStatus, "queued");
  assert.equal(c1.order.items[0].pricePaise, 38000);

  // Idempotent retry returns same order without duplicating; conflicting reuse returns 409
  const retry = await repos.createCustomerOrderTransaction(SCOPE_A, {
    tableId: "TBL-1",
    sessionId: session1.id,
    idempotencyKey: "cust_guest1_order_1",
    items: [{ menuItemId: "DISH-1", qty: 2 }],
  });
  assert.equal(retry.deduplicated, true);
  assert.equal(retry.order.id, c1.order.id);

  await assert.rejects(
    () =>
      repos.createCustomerOrderTransaction(SCOPE_A, {
        tableId: "TBL-1",
        sessionId: session1.id,
        idempotencyKey: "cust_guest1_order_1",
        items: [{ menuItemId: "DISH-1", qty: 5 }],
      }),
    (err: unknown) =>
      err instanceof RepositoryError && err.code === "IDEMPOTENCY_CONFLICT",
  );

  // Admin updates dish price -> existing order snapshot preserves 38000 paise
  await adapter.setDoc(
    menuItemDocPath(SCOPE_A.restaurantId, SCOPE_A.branchId, "DISH-1"),
    {
      id: "DISH-1",
      restaurantId: SCOPE_A.restaurantId,
      branchId: SCOPE_A.branchId,
      categoryId: "CAT-1",
      name: "Butter Chicken",
      description: "Rich tomato gravy",
      pricePaise: 45000,
      isAvailable: true,
      createdAt: 1_000_000,
      updatedAt: 1_020_000,
    },
  );
  const storedOrder = await adapter.getDoc<OrderDoc>(
    orderDocPath(SCOPE_A.restaurantId, SCOPE_A.branchId, c1.order.id),
  );
  assert.equal(storedOrder?.items[0].pricePaise, 38000);

  // Both orders appear in Kitchen & Reception
  const kitchenOrders = await repos.listActiveKitchenOrders(SCOPE_A);
  assert.equal(kitchenOrders.length, 2);
  const receptionState = await loadFirestoreReceptionState(repos, SCOPE_A);
  assert.equal(receptionState.orders.length, 2);

  // Kitchen transitions order 1 -> Preparing -> Ready -> Served
  await repos.transitionKitchenOrderTransaction(
    SCOPE_A,
    { orderId: c1.order.id, action: "start_preparing" },
    KITCHEN_ACTOR,
    1_030_000,
  );
  await repos.transitionKitchenOrderTransaction(
    SCOPE_A,
    { orderId: c1.order.id, action: "mark_ready" },
    KITCHEN_ACTOR,
    1_040_000,
  );

  // Ready notification appears in Table 1's session, NEVER in Table 2's session
  const snap1 = await repos.getCustomerMenuAndSessionSnapshot(SCOPE_A, {
    tableId: "TBL-1",
    sessionId: session1.id,
  });
  const snap2 = await repos.getCustomerMenuAndSessionSnapshot(SCOPE_A, {
    tableId: "TBL-2",
    sessionId: session2.id,
  });
  assert.ok(snap1.notifications.some((n) => n.title.includes("Ready")));
  assert.equal(snap2.orders.length, 0);
  assert.equal(snap2.notifications.length, 0);

  // Served status appears in customer tracking while paid remains false
  await repos.transitionKitchenOrderTransaction(
    SCOPE_A,
    { orderId: c1.order.id, action: "mark_served" },
    KITCHEN_ACTOR,
    1_050_000,
  );
  const snapAfterServed = await repos.getCustomerMenuAndSessionSnapshot(
    SCOPE_A,
    { tableId: "TBL-1", sessionId: session1.id },
  );
  const tracked = snapAfterServed.orders.find((o) => o.id === c1.order.id);
  assert.equal(tracked?.status, "served");
});

function createMockCartStorage(): CartStorageLike {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
    removeItem(key: string) {
      map.delete(key);
    },
  };
}

test("Phase 5C: cart persistence is scoped to verified session, discards previous session cart on switch, clears on expiry, and scopes idempotency keys per session", async () => {
  const { adapter } = createInMemoryFirestoreAdapter();
  await seedCustomerFixture(adapter);
  const repos = new MiseRepositories(adapter);

  const session1 = await repos.occupyTableOrGroupTransaction(
    SCOPE_A,
    { targetType: "table", targetId: "TBL-1" },
    RECEPTION_ACTOR,
    1_000_000,
  );
  const session2 = await repos.occupyTableOrGroupTransaction(
    SCOPE_A,
    { targetType: "table", targetId: "TBL-2" },
    RECEPTION_ACTOR,
    1_001_000,
  );

  const snap1 = await repos.getCustomerMenuAndSessionSnapshot(SCOPE_A, {
    tableId: "TBL-1",
    sessionId: session1.id,
  });
  const snap2 = await repos.getCustomerMenuAndSessionSnapshot(SCOPE_A, {
    tableId: "TBL-2",
    sessionId: session2.id,
  });

  // cartScopeKey must be non-sensitive (not raw sessionId/tableId) and distinct per session
  assert.ok(snap1.cartScopeKey.length >= 16);
  assert.equal(snap1.cartScopeKey.includes(session1.id), false);
  assert.equal(snap1.cartScopeKey.includes("TBL-1"), false);
  assert.notEqual(snap1.cartScopeKey, snap2.cartScopeKey);

  // Same browser storage: guest at Table 1 adds items to cart
  const storage = createMockCartStorage();
  saveScopedCart(storage, snap1.cartScopeKey, [
    {
      menuItemId: "DISH-1",
      name: "Butter Chicken",
      pricePaise: 38000,
      qty: 2,
    },
  ]);

  // Normal refresh in Session 1 preserves cart contents
  const refreshedSession1Cart = loadScopedCart(storage, snap1.cartScopeKey);
  assert.equal(refreshedSession1Cart.length, 1);
  assert.equal(refreshedSession1Cart[0].qty, 2);

  // Switching to Table 2 (Session 2) in the same browser discards Session 1's cart and starts fresh
  const session2Cart = loadScopedCart(storage, snap2.cartScopeKey);
  assert.deepEqual(session2Cart, []);
  assert.equal(storage.length, 0);

  // Guest at Table 2 adds an item, then session ends/expires -> cart is cleared
  saveScopedCart(storage, snap2.cartScopeKey, [
    {
      menuItemId: "DISH-1",
      name: "Butter Chicken",
      pricePaise: 38000,
      qty: 1,
    },
  ]);
  assert.equal(storage.length, 1);
  clearScopedCart(storage, snap2.cartScopeKey);
  assert.equal(storage.length, 0);

  // Idempotency key used in Session 1 cannot be reused in Session 2
  await repos.createCustomerOrderTransaction(SCOPE_A, {
    tableId: "TBL-1",
    sessionId: session1.id,
    idempotencyKey: "cust_shared_key_12345",
    items: [{ menuItemId: "DISH-1", qty: 1 }],
  });
  await assert.rejects(
    () =>
      repos.createCustomerOrderTransaction(SCOPE_A, {
        tableId: "TBL-2",
        sessionId: session2.id,
        idempotencyKey: "cust_shared_key_12345",
        items: [{ menuItemId: "DISH-1", qty: 1 }],
      }),
    (err: unknown) =>
      err instanceof RepositoryError && err.code === "IDEMPOTENCY_CONFLICT",
  );
});
