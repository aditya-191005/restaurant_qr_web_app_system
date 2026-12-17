import assert from "node:assert/strict";
import test from "node:test";
import { auditLogsCollectionPath, billDocPath, orderDocPath } from "./paths.ts";
import {
  MiseRepositories,
  RepositoryError,
  type FirestoreDataAdapter,
  type FirestoreReadWriteAdapter,
  type QueryFilter,
} from "./repositories.ts";
import type { AuditLogDoc, BillDoc, OrderDoc } from "./schemas.ts";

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

const SCOPE = { restaurantId: "restro", branchId: "main" };
const ACTOR = { staffId: "STF-1001", role: "admin" as const };

test("Payment transitions: pending -> succeeded, pending -> failed, idempotency conflicts, and fulfilment status preservation", async () => {
  const adapter = createInMemoryFirestoreAdapter();
  const repos = new MiseRepositories(adapter);

  const ordPreparing: OrderDoc = {
    id: "ord-prep",
    restaurantId: "restro",
    branchId: "main",
    orderNumber: "#3001",
    sessionId: "sess-1",
    tableId: "t-1",
    tableLabel: "Table 1",
    items: [],
    status: "preparing",
    kitchenStatus: "preparing",
    createdAt: 1000,
    paid: false,
  };
  const ordReady: OrderDoc = {
    ...ordPreparing,
    id: "ord-ready",
    orderNumber: "#3002",
    status: "ready",
    kitchenStatus: "ready",
  };
  await adapter.setDoc(
    orderDocPath("restro", "main", "ord-prep"),
    ordPreparing,
  );
  await adapter.setDoc(orderDocPath("restro", "main", "ord-ready"), ordReady);

  const bill: BillDoc = {
    id: "bill-1",
    restaurantId: "restro",
    branchId: "main",
    orderId: "ord-prep",
    orderIds: ["ord-prep", "ord-ready"],
    sessionId: "sess-1",
    tableId: "t-1",
    originalSubtotalPaise: 100_000,
    taxBps: 500,
    taxPaise: 5_000,
    discountPaise: 5_000,
    finalPayablePaise: 100_000,
    paidAmountPaise: 0,
    status: "unpaid",
    createdAt: 1000,
    updatedAt: 1000,
  };
  await adapter.setDoc(billDocPath("restro", "main", "bill-1"), bill);

  // 1. Pending payment -> failed confirmation does not increase settled amount
  await repos.recordIdempotentPaymentTransaction(SCOPE, {
    billId: "bill-1",
    paymentId: "pay-pend-fail",
    idempotencyKey: "idem_pf_12345",
    method: "upi",
    processedByStaffId: "STF-1002",
    amountPaise: 40_000,
    paymentStatus: "pending",
  });
  const failedConfirm = await repos.recordIdempotentPaymentTransaction(SCOPE, {
    billId: "bill-1",
    paymentId: "pay-pend-fail",
    idempotencyKey: "idem_pf_12345",
    method: "upi",
    processedByStaffId: "STF-1002",
    amountPaise: 40_000,
    paymentStatus: "failed",
  });
  assert.equal(failedConfirm.payment.status, "failed");
  assert.equal(failedConfirm.bill.paidAmountPaise, 0);
  assert.equal(failedConfirm.bill.status, "unpaid");

  // 2. Pending partial payment -> succeeded confirmation accumulates settled amount
  await repos.recordIdempotentPaymentTransaction(SCOPE, {
    billId: "bill-1",
    paymentId: "pay-pend-ok",
    idempotencyKey: "idem_ps_12345",
    providerReference: "cf_ref_ps_1",
    method: "card",
    processedByStaffId: "STF-1002",
    amountPaise: 40_000,
    paymentStatus: "pending",
  });
  const confirmedPartial = await repos.recordIdempotentPaymentTransaction(
    SCOPE,
    {
      billId: "bill-1",
      paymentId: "pay-pend-ok",
      idempotencyKey: "idem_ps_12345",
      providerReference: "cf_ref_ps_1",
      method: "card",
      processedByStaffId: "STF-1002",
      amountPaise: 40_000,
      paymentStatus: "succeeded",
      verification: {
        kind: "provider_api_verified",
        providerReference: "cf_ref_ps_1",
      },
    },
  );
  assert.equal(confirmedPartial.deduplicated, false);
  assert.equal(confirmedPartial.payment.status, "succeeded");
  assert.equal(confirmedPartial.bill.paidAmountPaise, 40_000);
  assert.equal(confirmedPartial.bill.status, "partially_paid");

  // 3. Duplicate success callback never increases settled amount twice
  const dupSuccess = await repos.recordIdempotentPaymentTransaction(SCOPE, {
    billId: "bill-1",
    paymentId: "pay-pend-ok",
    idempotencyKey: "idem_ps_12345",
    method: "card",
    processedByStaffId: "STF-1002",
    amountPaise: 40_000,
    paymentStatus: "succeeded",
  });
  assert.equal(dupSuccess.deduplicated, true);
  assert.equal(dupSuccess.bill.paidAmountPaise, 40_000);

  // 4. Reusing idempotency key with different amount or different bill rejected as 409 conflict
  await assert.rejects(
    () =>
      repos.recordIdempotentPaymentTransaction(SCOPE, {
        billId: "bill-1",
        paymentId: "pay-pend-ok",
        idempotencyKey: "idem_ps_12345",
        method: "card",
        processedByStaffId: "STF-1002",
        amountPaise: 50_000,
        paymentStatus: "succeeded",
      }),
    (err) =>
      err instanceof RepositoryError && err.code === "IDEMPOTENCY_CONFLICT",
  );
  await assert.rejects(
    () =>
      repos.recordIdempotentPaymentTransaction(SCOPE, {
        billId: "bill-other",
        paymentId: "pay-pend-ok",
        idempotencyKey: "idem_ps_12345",
        method: "card",
        processedByStaffId: "STF-1002",
        amountPaise: 40_000,
        paymentStatus: "succeeded",
      }),
    (err) =>
      err instanceof RepositoryError && err.code === "IDEMPOTENCY_CONFLICT",
  );

  // 5. Final payment settles bill and marks all orders paid=true WITHOUT overwriting fulfilment status
  const finalPay = await repos.recordIdempotentPaymentTransaction(SCOPE, {
    billId: "bill-1",
    paymentId: "pay-final",
    idempotencyKey: "idem_final_999",
    method: "cash",
    processedByStaffId: "STF-1002",
    amountPaise: 60_000,
    paymentStatus: "succeeded",
  });
  assert.equal(finalPay.bill.status, "paid");
  assert.equal(finalPay.bill.paidAmountPaise, 100_000);

  const prepAfter = await adapter.getDoc<OrderDoc>(
    orderDocPath("restro", "main", "ord-prep"),
  );
  const readyAfter = await adapter.getDoc<OrderDoc>(
    orderDocPath("restro", "main", "ord-ready"),
  );
  assert.equal(prepAfter?.paid, true);
  assert.equal(prepAfter?.status, "preparing");
  assert.equal(readyAfter?.paid, true);
  assert.equal(readyAfter?.status, "ready");
});

test("Menu item deletion writes audit log and preserves historical order snapshots", async () => {
  const adapter = createInMemoryFirestoreAdapter();
  const repos = new MiseRepositories(adapter);

  const cat = await repos.createCategoryTransaction(
    SCOPE,
    { name: "Mains" },
    ACTOR,
    1000,
  );
  const dish = await repos.createMenuItemTransaction(
    SCOPE,
    {
      categoryId: cat.id,
      name: "Dal Makhani",
      pricePaise: 32_000,
      isAvailable: true,
    },
    ACTOR,
    1001,
  );

  const ord: OrderDoc = {
    id: "ord-hist",
    restaurantId: "restro",
    branchId: "main",
    orderNumber: "#4001",
    sessionId: "sess-hist",
    tableId: "t-2",
    tableLabel: "Table 2",
    items: [],
    status: "preparing",
    kitchenStatus: "queued",
    createdAt: 1002,
    paid: false,
  };
  await adapter.setDoc(orderDocPath("restro", "main", "ord-hist"), ord);
  await repos.appendCatalogOrderItemTransaction(SCOPE, {
    orderId: "ord-hist",
    menuItemId: dish.id,
    qty: 1,
    itemSnapshotId: "snap-hist",
  });

  // Delete menu item -> dish removed, audit log written, historical order snapshot preserved
  await repos.deleteMenuItemTransaction(SCOPE, dish.id, ACTOR, 1003);
  assert.equal((await repos.listMenuItems(SCOPE)).length, 0);

  const histOrder = await adapter.getDoc<OrderDoc>(
    orderDocPath("restro", "main", "ord-hist"),
  );
  assert.equal(histOrder?.items[0].name, "Dal Makhani");
  assert.equal(histOrder?.items[0].pricePaise, 32_000);

  const logs = await adapter.queryCollection<AuditLogDoc>(
    auditLogsCollectionPath("restro", "main"),
  );
  assert.equal(
    logs.some((l) => l.action === "menu_item.delete"),
    true,
  );
});
