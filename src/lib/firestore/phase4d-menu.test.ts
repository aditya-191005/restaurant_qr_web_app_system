import assert from "node:assert/strict";
import test from "node:test";
import { billDocPath, orderDocPath, tableSessionDocPath } from "./paths.ts";
import {
  MiseRepositories,
  RepositoryError,
  stripUndefinedFirestoreFields,
  type FirestoreDataAdapter,
  type FirestoreReadWriteAdapter,
  type QueryFilter,
} from "./repositories.ts";
import type { BillDoc, OrderDoc, TableSessionDoc } from "./schemas.ts";

function createInMemoryFirestoreAdapter(): {
  adapter: FirestoreDataAdapter;
  store: Map<string, unknown>;
} {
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

  return { adapter, store };
}

const SCOPE = { restaurantId: "restro", branchId: "main" };
const ACTOR = { staffId: "STF-1001", role: "admin" as const };

test("Payment & order consistency: pending/failed/partial payments never mark orders paid; multi-order bill marks all paid only on full settlement", async () => {
  const { adapter } = createInMemoryFirestoreAdapter();
  const repos = new MiseRepositories(adapter);

  const ord1: OrderDoc = {
    id: "ord-1",
    restaurantId: "restro",
    branchId: "main",
    orderNumber: "#1001",
    sessionId: "sess-1",
    tableId: "t-1",
    tableLabel: "Table 1",
    items: [],
    status: "ready",
    kitchenStatus: "ready",
    createdAt: 1000,
    paid: false,
  };
  const ord2: OrderDoc = {
    ...ord1,
    id: "ord-2",
    orderNumber: "#1002",
  };
  await adapter.setDoc(orderDocPath("restro", "main", "ord-1"), ord1);
  await adapter.setDoc(orderDocPath("restro", "main", "ord-2"), ord2);

  const bill: BillDoc = {
    id: "bill-multi",
    restaurantId: "restro",
    branchId: "main",
    orderId: "ord-1",
    orderIds: ["ord-1", "ord-2"],
    sessionId: "sess-1",
    tableId: "t-1",
    originalSubtotalPaise: 100_000, // ₹1,000.00
    taxBps: 500, // 5% = ₹50.00
    taxPaise: 5_000,
    discountPaise: 5_000, // ₹50.00 -> finalPayable = 100_000
    finalPayablePaise: 100_000,
    paidAmountPaise: 0,
    status: "unpaid",
    createdAt: 1000,
    updatedAt: 1000,
  };
  await adapter.setDoc(billDocPath("restro", "main", "bill-multi"), bill);

  // 1. Failed payment leaves bill unpaid and orders unpaid
  const failed = await repos.recordIdempotentPaymentTransaction(
    scopeOr(SCOPE),
    {
      billId: "bill-multi",
      paymentId: "pay-fail",
      idempotencyKey: "idem_fail_0001",
      method: "card",
      processedByStaffId: "STF-1002",
      amountPaise: 50_000,
      paymentStatus: "failed",
    },
  );
  assert.equal(failed.bill.status, "unpaid");
  assert.equal(
    (await adapter.getDoc<OrderDoc>(orderDocPath("restro", "main", "ord-1")))
      ?.paid,
    false,
  );

  // 2. Pending payment leaves bill unpaid
  const pending = await repos.recordIdempotentPaymentTransaction(SCOPE, {
    billId: "bill-multi",
    paymentId: "pay-pend",
    idempotencyKey: "idem_pend_0001",
    method: "upi",
    processedByStaffId: "STF-1002",
    amountPaise: 50_000,
    paymentStatus: "pending",
  });
  assert.equal(pending.bill.status, "unpaid");

  // 3. Partial payment (40,000 of 100,000) marks bill partially_paid, orders still unpaid
  const partial = await repos.recordIdempotentPaymentTransaction(SCOPE, {
    billId: "bill-multi",
    paymentId: "pay-part-1",
    idempotencyKey: "idem_part_0001",
    method: "cash",
    processedByStaffId: "STF-1002",
    amountPaise: 40_000,
  });
  assert.equal(partial.bill.status, "partially_paid");
  assert.equal(partial.bill.paidAmountPaise, 40_000);
  assert.equal(
    (await adapter.getDoc<OrderDoc>(orderDocPath("restro", "main", "ord-2")))
      ?.paid,
    false,
  );

  // 4. Duplicate retry of partial payment returns deduplicated=true without adding another 40,000
  const retryPartial = await repos.recordIdempotentPaymentTransaction(SCOPE, {
    billId: "bill-multi",
    paymentId: "pay-part-dup",
    idempotencyKey: "idem_part_0001",
    method: "cash",
    processedByStaffId: "STF-1002",
    amountPaise: 40_000,
  });
  assert.equal(retryPartial.deduplicated, true);
  assert.equal(retryPartial.bill.paidAmountPaise, 40_000);

  // 5. Final settlement (remaining 60,000) marks bill paid AND both orders paid
  const settled = await repos.recordIdempotentPaymentTransaction(SCOPE, {
    billId: "bill-multi",
    paymentId: "pay-final",
    idempotencyKey: "idem_final_0001",
    method: "upi",
    processedByStaffId: "STF-1002",
  });
  assert.equal(settled.bill.status, "paid");
  assert.equal(settled.bill.paidAmountPaise, 100_000);
  assert.equal(
    (await adapter.getDoc<OrderDoc>(orderDocPath("restro", "main", "ord-1")))
      ?.paid,
    true,
  );
  assert.equal(
    (await adapter.getDoc<OrderDoc>(orderDocPath("restro", "main", "ord-2")))
      ?.paid,
    true,
  );
});

function scopeOr(s: typeof SCOPE) {
  return s;
}

test("Table deletion checks multiple sessions and partially paid session bills", async () => {
  const { adapter } = createInMemoryFirestoreAdapter();
  const repos = new MiseRepositories(adapter);

  const tbl = await repos.createTableTransaction(
    SCOPE,
    { number: "Table 7", floorId: "main-dining", capacity: 4 },
    ACTOR,
    1000,
  );

  // Two closed sessions + one bill linked only via sessionId (not tableId) that is partially_paid
  const s1: TableSessionDoc = {
    id: "sess-old-1",
    restaurantId: "restro",
    branchId: "main",
    tableIds: [tbl.id],
    status: "closed",
    customerAccessVersion: 1,
    assistanceRequested: false,
    assistanceStatus: "none",
    openedAt: 1100,
    closedAt: 1200,
  };
  const s2: TableSessionDoc = {
    ...s1,
    id: "sess-old-2",
    openedAt: 1300,
    closedAt: 1400,
  };
  await adapter.setDoc(tableSessionDocPath("restro", "main", "sess-old-1"), s1);
  await adapter.setDoc(tableSessionDocPath("restro", "main", "sess-old-2"), s2);

  const sessionOnlyBill: BillDoc = {
    id: "bill-sess-only",
    restaurantId: "restro",
    branchId: "main",
    orderId: "ord-sess-only",
    sessionId: "sess-old-2",
    // intentionally omit tableId to verify sessionId lookup catches it
    originalSubtotalPaise: 30_000,
    taxBps: 500,
    taxPaise: 1_500,
    discountPaise: 0,
    finalPayablePaise: 31_500,
    paidAmountPaise: 10_000,
    status: "partially_paid",
    createdAt: 1300,
    updatedAt: 1350,
  };
  await adapter.setDoc(
    billDocPath("restro", "main", "bill-sess-only"),
    sessionOnlyBill,
  );

  await assert.rejects(
    () => repos.deleteTableIfEligible(SCOPE, tbl.id, ACTOR, 2000),
    (err) =>
      err instanceof RepositoryError && err.code === "UNPAID_BILL_EXISTS",
  );
});

test("Menu category & item CRUD, integer paise validation, safe category delete, and order snapshot preservation", async () => {
  const { adapter } = createInMemoryFirestoreAdapter();
  const repos = new MiseRepositories(adapter);

  const cat1 = await repos.createCategoryTransaction(
    SCOPE,
    { name: "Starters", description: "Small plates" },
    ACTOR,
    1000,
  );

  // Duplicate category rejected
  await assert.rejects(
    () =>
      repos.createCategoryTransaction(SCOPE, { name: "starters" }, ACTOR, 1001),
    (err) =>
      err instanceof RepositoryError && err.code === "DUPLICATE_CATEGORY",
  );

  // Invalid price / invalid category rejected
  await assert.rejects(
    () =>
      repos.createMenuItemTransaction(
        SCOPE,
        { categoryId: cat1.id, name: "Bad Dish", pricePaise: 10.5 },
        ACTOR,
      ),
    (err) => err instanceof RepositoryError && err.code === "INVALID_PRICE",
  );
  await assert.rejects(
    () =>
      repos.createMenuItemTransaction(
        SCOPE,
        { categoryId: "missing-cat", name: "Orphan", pricePaise: 10_000 },
        ACTOR,
      ),
    (err) =>
      err instanceof RepositoryError && err.code === "CATEGORY_NOT_FOUND",
  );

  const dish = await repos.createMenuItemTransaction(
    SCOPE,
    {
      categoryId: cat1.id,
      name: "Paneer Tikka",
      description: "Tandoor roasted",
      pricePaise: 25_000, // ₹250.00
      isAvailable: true,
    },
    ACTOR,
    1002,
  );

  // Category with existing dish cannot be deleted
  await assert.rejects(
    () => repos.deleteCategoryTransaction(SCOPE, cat1.id, ACTOR, 1003),
    (err) =>
      err instanceof RepositoryError && err.code === "CATEGORY_NOT_EMPTY",
  );

  // Create order & snapshot dish at 25,000 paise
  const ord: OrderDoc = {
    id: "ord-snap",
    restaurantId: "restro",
    branchId: "main",
    orderNumber: "#2001",
    sessionId: "sess-1",
    tableId: "t-1",
    tableLabel: "Table 1",
    items: [],
    status: "preparing",
    kitchenStatus: "queued",
    createdAt: 1004,
    paid: false,
  };
  await adapter.setDoc(orderDocPath("restro", "main", "ord-snap"), ord);
  await repos.appendCatalogOrderItemTransaction(SCOPE, {
    orderId: "ord-snap",
    menuItemId: dish.id,
    qty: 2,
    itemSnapshotId: "snap-1",
  });

  // Update dish price & availability in Admin -> historical order snapshot must NOT change
  const updatedDish = await repos.updateMenuItemTransaction(
    SCOPE,
    {
      itemId: dish.id,
      name: "Royal Paneer Tikka",
      pricePaise: 35_000,
      isAvailable: false,
    },
    ACTOR,
    1005,
  );
  assert.equal(updatedDish.pricePaise, 35_000);
  assert.equal(updatedDish.isAvailable, false);

  const orderAfter = await adapter.getDoc<OrderDoc>(
    orderDocPath("restro", "main", "ord-snap"),
  );
  assert.equal(orderAfter?.items[0].name, "Paneer Tikka");
  assert.equal(orderAfter?.items[0].pricePaise, 25_000);

  // Wrong-branch update rejected
  await assert.rejects(
    () =>
      repos.updateMenuItemTransaction(
        { restaurantId: "restro", branchId: "branch-2" },
        { itemId: dish.id, pricePaise: 10_000 },
        ACTOR,
      ),
    (err) => err instanceof RepositoryError && err.statusCode === 404,
  );

  // Reassign dish to new category -> now original empty category can be deleted
  const cat2 = await repos.createCategoryTransaction(
    SCOPE,
    { name: "Tandoor" },
    ACTOR,
    1006,
  );
  await repos.updateMenuItemTransaction(
    SCOPE,
    { itemId: dish.id, categoryId: cat2.id },
    ACTOR,
    1007,
  );
  await repos.deleteCategoryTransaction(SCOPE, cat1.id, ACTOR, 1008);
  assert.equal(
    (await repos.listCategories(SCOPE)).some((c) => c.id === cat1.id),
    false,
  );
});

test("stripUndefinedFirestoreFields removes undefined optional fields for Firestore writes", () => {
  const rawCategory = {
    id: "cat_1",
    name: "Beverages",
    description: undefined,
    nested: { imageUrl: undefined, qty: 2 },
  };
  const sanitized = stripUndefinedFirestoreFields(rawCategory);
  assert.equal("description" in sanitized, false);
  assert.equal("imageUrl" in sanitized.nested, false);
  assert.equal(sanitized.nested.qty, 2);
});
