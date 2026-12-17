import assert from "node:assert/strict";
import test from "node:test";
import { assertStaffAuthorized, StaffAuthError } from "../auth/staff-auth.ts";
import { toKitchenTicketView } from "../kitchen/firestore-projection.ts";
import {
  auditLogsCollectionPath,
  branchDocPath,
  menuItemDocPath,
  notificationsCollectionPath,
  orderDocPath,
  tableDocPath,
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
  AuditLogDoc,
  BranchDoc,
  MenuItemDoc,
  NotificationDoc,
  OrderDoc,
  TableDoc,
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

async function seedKitchenFixture(adapter: FirestoreDataAdapter) {
  const now = 1_000_000;
  const branch: BranchDoc = {
    id: SCOPE_A.branchId,
    restaurantId: SCOPE_A.restaurantId,
    name: "Mise Kitchen Branch",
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

  const table: TableDoc = {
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
    qrCodeId: "qr_tbl_1_kitchen",
    createdAt: now,
    updatedAt: now,
  };
  await adapter.setDoc(
    tableDocPath(SCOPE_A.restaurantId, SCOPE_A.branchId, table.id),
    table,
  );

  const dish: MenuItemDoc = {
    id: "DISH-1",
    restaurantId: SCOPE_A.restaurantId,
    branchId: SCOPE_A.branchId,
    categoryId: "CAT-1",
    name: "Dal Makhani",
    description: "Slow-cooked black lentils",
    pricePaise: 32000,
    isAvailable: true,
    createdAt: now,
    updatedAt: now,
  };
  await adapter.setDoc(
    menuItemDocPath(SCOPE_A.restaurantId, SCOPE_A.branchId, dish.id),
    dish,
  );
}

test("Phase 5B: Reception order appears in Kitchen, strips prices, and transitions Queued -> Preparing -> Ready -> Recall -> Ready -> Served", async () => {
  const { adapter, store } = createInMemoryFirestoreAdapter();
  await seedKitchenFixture(adapter);
  const repos = new MiseRepositories(adapter);

  await repos.occupyTableOrGroupTransaction(
    SCOPE_A,
    { targetType: "table", targetId: "TBL-1" },
    RECEPTION_ACTOR,
    1_000_000,
  );
  const order = await repos.addCatalogItemToTargetTransaction(
    SCOPE_A,
    {
      targetType: "table",
      targetId: "TBL-1",
      menuItemId: "DISH-1",
      qty: 2,
      specialInstructions: "Extra butter",
      allergyWarning: "Dairy",
    },
    RECEPTION_ACTOR,
    1_005_000,
  );

  // Incoming order with status: "queued" appears in Kitchen immediately without a transition
  const activeOrders = await repos.listActiveKitchenOrders(SCOPE_A);
  assert.equal(activeOrders.length, 1);
  assert.equal(activeOrders[0].status, "queued");
  const ticket = toKitchenTicketView(activeOrders[0]);
  assert.equal(ticket.kitchenStatus, "queued");
  assert.equal(ticket.items[0].specialInstructions, "Extra butter");
  assert.equal(ticket.items[0].allergyWarning, "Dairy");
  assert.equal("pricePaise" in ticket.items[0], false);
  assert.equal("paid" in ticket, false);

  // Incoming notification created
  const notifsAfterCreate = await adapter.queryCollection<NotificationDoc>(
    notificationsCollectionPath(SCOPE_A.restaurantId, SCOPE_A.branchId),
  );
  assert.ok(
    notifsAfterCreate.some((n) => n.title.includes("New Kitchen Order")),
  );

  // Invalid transition: mark_ready from queued rejected
  await assert.rejects(
    () =>
      repos.transitionKitchenOrderTransaction(
        SCOPE_A,
        { orderId: order.id, action: "mark_ready" },
        KITCHEN_ACTOR,
      ),
    (err: unknown) =>
      err instanceof RepositoryError && err.code === "INVALID_STATE",
  );

  // Start Preparing
  const preparing = await repos.transitionKitchenOrderTransaction(
    SCOPE_A,
    { orderId: order.id, action: "start_preparing" },
    KITCHEN_ACTOR,
    1_010_000,
  );
  assert.equal(preparing.kitchenStatus, "preparing");
  assert.equal(preparing.prepStartedAt, 1_010_000);

  // Mark Ready -> creates ready notification
  const ready = await repos.transitionKitchenOrderTransaction(
    SCOPE_A,
    { orderId: order.id, action: "mark_ready" },
    KITCHEN_ACTOR,
    1_020_000,
  );
  assert.equal(ready.kitchenStatus, "ready");
  assert.equal(ready.status, "ready");
  assert.equal(ready.readyAt, 1_020_000);

  const notifsAfterReady = await adapter.queryCollection<NotificationDoc>(
    notificationsCollectionPath(SCOPE_A.restaurantId, SCOPE_A.branchId),
  );
  assert.ok(notifsAfterReady.some((n) => n.title.includes("Ready")));

  // Recall back to preparing, then mark ready again, then mark served
  const recalled = await repos.transitionKitchenOrderTransaction(
    SCOPE_A,
    { orderId: order.id, action: "recall" },
    KITCHEN_ACTOR,
    1_025_000,
  );
  assert.equal(recalled.kitchenStatus, "preparing");
  assert.equal(recalled.readyAt, undefined);

  await repos.transitionKitchenOrderTransaction(
    SCOPE_A,
    { orderId: order.id, action: "mark_ready" },
    KITCHEN_ACTOR,
    1_030_000,
  );

  const served = await repos.transitionKitchenOrderTransaction(
    SCOPE_A,
    { orderId: order.id, action: "mark_served" },
    KITCHEN_ACTOR,
    1_035_000,
  );
  assert.equal(served.status, "served");
  assert.equal((await repos.listActiveKitchenOrders(SCOPE_A)).length, 0);

  // Historical order-item snapshot and audit logs preserved
  const savedOrder = store.get(
    orderDocPath(SCOPE_A.restaurantId, SCOPE_A.branchId, order.id),
  ) as OrderDoc;
  assert.equal(savedOrder.items[0].pricePaise, 32000);
  const logs = await adapter.queryCollection<AuditLogDoc>(
    auditLogsCollectionPath(SCOPE_A.restaurantId, SCOPE_A.branchId),
  );
  assert.ok(logs.some((l) => l.action === "kitchen.start_preparing"));
  assert.ok(logs.some((l) => l.action === "kitchen.mark_ready"));
  assert.ok(logs.some((l) => l.action === "kitchen.recall"));
  assert.ok(logs.some((l) => l.action === "kitchen.mark_served"));
});

test("Phase 5B: payment settlement and food preparation remain independent, and concurrent transitions are serialized", async () => {
  const { adapter } = createInMemoryFirestoreAdapter();
  await seedKitchenFixture(adapter);
  const repos = new MiseRepositories(adapter);

  await repos.occupyTableOrGroupTransaction(
    SCOPE_A,
    { targetType: "table", targetId: "TBL-1" },
    RECEPTION_ACTOR,
  );
  const order = await repos.addCatalogItemToTargetTransaction(
    SCOPE_A,
    { targetType: "table", targetId: "TBL-1", menuItemId: "DISH-1", qty: 1 },
    RECEPTION_ACTOR,
  );
  const bill = await repos.generateOrGetBillTransaction(
    SCOPE_A,
    order.id,
    RECEPTION_ACTOR,
  );

  // Pay bill in full while food is still queued in Kitchen
  const settled = await repos.recordIdempotentPaymentTransaction(SCOPE_A, {
    billId: bill.id,
    paymentId: "pay_cash_1",
    idempotencyKey: "idem_kitchen_indep_1",
    method: "cash",
    processedByStaffId: RECEPTION_ACTOR.staffId,
    paymentStatus: "succeeded",
  });
  assert.equal(settled.bill.status, "paid");

  // Paid order MUST still appear in Kitchen as queued until Kitchen prepares & serves it
  const kitchenTickets = await repos.listActiveKitchenOrders(SCOPE_A);
  assert.equal(kitchenTickets.length, 1);
  assert.equal(kitchenTickets[0].paid, true);
  assert.equal(kitchenTickets[0].kitchenStatus, "queued");

  // Concurrent start_preparing attempts: exactly one succeeds, one fails with INVALID_STATE
  const race = await Promise.allSettled([
    repos.transitionKitchenOrderTransaction(
      SCOPE_A,
      { orderId: order.id, action: "start_preparing" },
      KITCHEN_ACTOR,
    ),
    repos.transitionKitchenOrderTransaction(
      SCOPE_A,
      { orderId: order.id, action: "start_preparing" },
      KITCHEN_ACTOR,
    ),
  ]);
  assert.equal(race.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(race.filter((r) => r.status === "rejected").length, 1);

  // Cross-branch isolation & RBAC
  assert.equal((await repos.listActiveKitchenOrders(SCOPE_B)).length, 0);
  await assert.rejects(
    () =>
      repos.transitionKitchenOrderTransaction(
        SCOPE_B,
        { orderId: order.id, action: "mark_ready" },
        KITCHEN_ACTOR,
      ),
    (err: unknown) => err instanceof RepositoryError && err.statusCode === 404,
  );

  assert.throws(
    () =>
      assertStaffAuthorized(
        {
          uid: "u-r",
          staffId: "STF-1002",
          name: "Reception",
          email: "rec@mise.local",
          role: "reception",
          status: "active",
          restaurantId: SCOPE_A.restaurantId,
          branchId: SCOPE_A.branchId,
        },
        { allowedRoles: ["kitchen", "admin"] },
      ),
    (err: unknown) => err instanceof StaffAuthError && err.statusCode === 403,
  );
});

test("Phase 5B: listActiveKitchenOrders returns queued/preparing/ready, excludes served, orders oldest first, and enforces 100-ticket limit", async () => {
  const { adapter } = createInMemoryFirestoreAdapter();
  await seedKitchenFixture(adapter);
  const repos = new MiseRepositories(adapter);

  // Seed 105 active orders across queued, preparing, and ready (out of order) + 5 served orders
  const statuses: Array<{
    status: OrderDoc["status"];
    kitchenStatus: OrderDoc["kitchenStatus"];
  }> = [
    { status: "queued", kitchenStatus: "queued" },
    { status: "preparing", kitchenStatus: "preparing" },
    { status: "ready", kitchenStatus: "ready" },
  ];

  for (let i = 104; i >= 0; i--) {
    const pick = statuses[i % 3];
    const order: OrderDoc = {
      id: `ord_${String(i).padStart(3, "0")}`,
      restaurantId: SCOPE_A.restaurantId,
      branchId: SCOPE_A.branchId,
      orderNumber: `ORD-${String(1000 + i)}`,
      sessionId: `ses_${i}`,
      tableId: "TBL-1",
      tableLabel: "Table 1",
      items: [
        {
          id: `item_${i}`,
          menuItemId: "DISH-1",
          name: "Dal Makhani",
          qty: 1,
          pricePaise: 32000,
        },
      ],
      status: pick.status,
      kitchenStatus: pick.kitchenStatus,
      createdAt: 1_000_000 + i * 1000,
      paid: false,
    };
    await adapter.setDoc(
      orderDocPath(SCOPE_A.restaurantId, SCOPE_A.branchId, order.id),
      order,
    );
  }

  for (let s = 0; s < 5; s++) {
    const servedOrder: OrderDoc = {
      id: `ord_served_${s}`,
      restaurantId: SCOPE_A.restaurantId,
      branchId: SCOPE_A.branchId,
      orderNumber: `ORD-S${s}`,
      sessionId: `ses_s_${s}`,
      tableId: "TBL-1",
      tableLabel: "Table 1",
      items: [
        {
          id: `item_s_${s}`,
          menuItemId: "DISH-1",
          name: "Dal Makhani",
          qty: 1,
          pricePaise: 32000,
        },
      ],
      status: "served",
      kitchenStatus: "ready",
      createdAt: 500_000 + s * 1000, // Even older than active orders, must still be excluded
      paid: true,
    };
    await adapter.setDoc(
      orderDocPath(SCOPE_A.restaurantId, SCOPE_A.branchId, servedOrder.id),
      servedOrder,
    );
  }

  const active = await repos.listActiveKitchenOrders(SCOPE_A);
  assert.equal(active.length, 100);
  assert.equal(
    active.some((o) => o.status === "served"),
    false,
  );
  assert.ok(
    active.some((o) => o.status === "queued" && o.kitchenStatus === "queued"),
  );
  assert.ok(
    active.some(
      (o) => o.status === "preparing" && o.kitchenStatus === "preparing",
    ),
  );
  assert.ok(
    active.some((o) => o.status === "ready" && o.kitchenStatus === "ready"),
  );

  // Oldest 100 active tickets (i = 0..99), strictly ascending createdAt
  assert.equal(active[0].id, "ord_000");
  assert.equal(active[99].id, "ord_099");
  for (let k = 1; k < active.length; k++) {
    assert.ok(active[k - 1].createdAt <= active[k].createdAt);
  }
});
