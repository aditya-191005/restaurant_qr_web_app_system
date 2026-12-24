import assert from "node:assert/strict";
import test from "node:test";
import { billDocPath, orderDocPath } from "../firestore/paths.ts";
import {
  MiseRepositories,
  RepositoryError,
  type FirestoreDataAdapter,
  type FirestoreReadWriteAdapter,
  type QueryFilter,
} from "../firestore/repositories.ts";
import type { BillDoc, OrderDoc } from "../firestore/schemas.ts";
import {
  CashfreeWebhookError,
  computeCashfreeSignature,
  processVerifiedCashfreeWebhook,
} from "./cashfree.ts";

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
const WEBHOOK_SECRET = "cf_test_webhook_secret_0123456789abcdef";

async function seedPendingBillAndOrder(adapter: FirestoreDataAdapter) {
  const order: OrderDoc = {
    id: "ord-cf-1",
    restaurantId: "restro",
    branchId: "main",
    orderNumber: "#5001",
    sessionId: "sess-cf-1",
    tableId: "t-1",
    tableLabel: "Table 1",
    items: [],
    status: "preparing",
    kitchenStatus: "preparing",
    createdAt: 1_700_000_000_000,
    paid: false,
  };
  await adapter.setDoc(orderDocPath("restro", "main", "ord-cf-1"), order);

  const bill: BillDoc = {
    id: "bill-cf-1",
    restaurantId: "restro",
    branchId: "main",
    orderId: "ord-cf-1",
    sessionId: "sess-cf-1",
    tableId: "t-1",
    originalSubtotalPaise: 50_000,
    taxBps: 500,
    taxPaise: 2_500,
    discountPaise: 0,
    finalPayablePaise: 52_500,
    paidAmountPaise: 0,
    status: "unpaid",
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
  };
  await adapter.setDoc(billDocPath("restro", "main", "bill-cf-1"), bill);
}

test("Conflicting providerReference or paymentAttemptId on same idempotencyKey rejected with 409 before mutating state", async () => {
  const adapter = createInMemoryFirestoreAdapter();
  await seedPendingBillAndOrder(adapter);
  const repos = new MiseRepositories(adapter);

  await repos.recordIdempotentPaymentTransaction(SCOPE, {
    billId: "bill-cf-1",
    paymentId: "pay-cf-1",
    idempotencyKey: "idem_cf_0001",
    providerReference: "cf_ref_original",
    paymentAttemptId: "attempt_1",
    method: "upi",
    processedByStaffId: "STF-1002",
    amountPaise: 52_500,
    paymentStatus: "pending",
  });

  // Conflicting providerReference -> 409
  await assert.rejects(
    () =>
      repos.recordIdempotentPaymentTransaction(SCOPE, {
        billId: "bill-cf-1",
        paymentId: "pay-cf-1",
        idempotencyKey: "idem_cf_0001",
        providerReference: "cf_ref_forged",
        paymentAttemptId: "attempt_1",
        method: "upi",
        processedByStaffId: "STF-1002",
        amountPaise: 52_500,
        paymentStatus: "succeeded",
        verification: {
          kind: "provider_api_verified",
          providerReference: "cf_ref_forged",
        },
      }),
    (err) =>
      err instanceof RepositoryError &&
      err.statusCode === 409 &&
      err.code === "IDEMPOTENCY_CONFLICT",
  );

  // Conflicting paymentAttemptId -> 409
  await assert.rejects(
    () =>
      repos.recordIdempotentPaymentTransaction(SCOPE, {
        billId: "bill-cf-1",
        paymentId: "pay-cf-1",
        idempotencyKey: "idem_cf_0001",
        providerReference: "cf_ref_original",
        paymentAttemptId: "attempt_2",
        method: "upi",
        processedByStaffId: "STF-1002",
        amountPaise: 52_500,
        paymentStatus: "pending",
      }),
    (err) =>
      err instanceof RepositoryError &&
      err.statusCode === 409 &&
      err.code === "IDEMPOTENCY_CONFLICT",
  );

  // Bill & order remain unpaid
  const bill = await adapter.getDoc<BillDoc>(
    billDocPath("restro", "main", "bill-cf-1"),
  );
  assert.equal(bill?.status, "unpaid");
  assert.equal(bill?.paidAmountPaise, 0);
});

test("Forged or unverified pending -> succeeded transition is rejected with 403", async () => {
  const adapter = createInMemoryFirestoreAdapter();
  await seedPendingBillAndOrder(adapter);
  const repos = new MiseRepositories(adapter);

  await repos.recordIdempotentPaymentTransaction(SCOPE, {
    billId: "bill-cf-1",
    paymentId: "pay-cf-2",
    idempotencyKey: "idem_cf_0002",
    providerReference: "cf_ref_2",
    method: "upi",
    processedByStaffId: "STF-1002",
    amountPaise: 52_500,
    paymentStatus: "pending",
  });

  await assert.rejects(
    () =>
      repos.recordIdempotentPaymentTransaction(SCOPE, {
        billId: "bill-cf-1",
        paymentId: "pay-cf-2",
        idempotencyKey: "idem_cf_0002",
        providerReference: "cf_ref_2",
        method: "upi",
        processedByStaffId: "STF-1002",
        amountPaise: 52_500,
        paymentStatus: "succeeded",
        // No verification proof!
      }),
    (err) =>
      err instanceof RepositoryError &&
      err.statusCode === 403 &&
      err.code === "UNVERIFIED_PAYMENT_CONFIRMATION",
  );

  const bill = await adapter.getDoc<BillDoc>(
    billDocPath("restro", "main", "bill-cf-1"),
  );
  assert.equal(bill?.status, "unpaid");
});

test("Cashfree webhook rejects invalid signatures & stale timestamps, deduplicates replays, blocks late downgrade, and settles valid verified success", async () => {
  const adapter = createInMemoryFirestoreAdapter();
  await seedPendingBillAndOrder(adapter);
  const repos = new MiseRepositories(adapter);

  await repos.recordIdempotentPaymentTransaction(SCOPE, {
    billId: "bill-cf-1",
    paymentId: "pay-cf-3",
    idempotencyKey: "idem_cf_0003",
    providerReference: "cf_ref_3",
    method: "upi",
    processedByStaffId: "STF-1002",
    amountPaise: 52_500,
    paymentStatus: "pending",
  });

  const nowMs = 1_700_000_100_000;
  const rawSuccessBody = JSON.stringify({
    eventType: "PAYMENT_SUCCESS_WEBHOOK",
    billId: "bill-cf-1",
    paymentId: "pay-cf-3",
    idempotencyKey: "idem_cf_0003",
    providerReference: "cf_ref_3",
    amountPaise: 52_500,
    method: "upi",
  });

  // 1. Forged signature rejected (401)
  await assert.rejects(
    () =>
      processVerifiedCashfreeWebhook({
        scope: SCOPE,
        rawBody: rawSuccessBody,
        timestamp: String(nowMs),
        signature: "forged-signature",
        secret: WEBHOOK_SECRET,
        repos,
        nowMs,
      }),
    (err) =>
      err instanceof CashfreeWebhookError &&
      err.statusCode === 401 &&
      err.code === "INVALID_WEBHOOK_SIGNATURE",
  );

  // 2. Stale replay timestamp (> 5 mins) rejected (401)
  const staleTs = String(nowMs - 6 * 60 * 1000);
  const staleSig = computeCashfreeSignature(
    staleTs,
    rawSuccessBody,
    WEBHOOK_SECRET,
  );
  await assert.rejects(
    () =>
      processVerifiedCashfreeWebhook({
        scope: SCOPE,
        rawBody: rawSuccessBody,
        timestamp: staleTs,
        signature: staleSig,
        secret: WEBHOOK_SECRET,
        repos,
        nowMs,
      }),
    (err) =>
      err instanceof CashfreeWebhookError &&
      err.statusCode === 401 &&
      err.code === "STALE_WEBHOOK_TIMESTAMP",
  );

  // 3. Valid verified Cashfree webhook settles bill & marks order paid without altering fulfilment status
  const ts = String(nowMs);
  const validSig = computeCashfreeSignature(ts, rawSuccessBody, WEBHOOK_SECRET);
  const verified = await processVerifiedCashfreeWebhook({
    scope: SCOPE,
    rawBody: rawSuccessBody,
    timestamp: ts,
    signature: validSig,
    secret: WEBHOOK_SECRET,
    repos,
    nowMs,
  });
  assert.equal(verified.deduplicated, false);
  assert.equal(verified.bill.status, "paid");
  assert.equal(verified.bill.paidAmountPaise, 52_500);

  const ordAfter = await adapter.getDoc<OrderDoc>(
    orderDocPath("restro", "main", "ord-cf-1"),
  );
  assert.equal(ordAfter?.paid, true);
  assert.equal(ordAfter?.status, "preparing");

  // 4. Duplicate webhook replay is deduplicated cleanly
  const dup = await processVerifiedCashfreeWebhook({
    scope: SCOPE,
    rawBody: rawSuccessBody,
    timestamp: ts,
    signature: validSig,
    secret: WEBHOOK_SECRET,
    repos,
    nowMs: nowMs + 1000,
  });
  assert.equal(dup.deduplicated, true);
  assert.equal(dup.bill.paidAmountPaise, 52_500);

  // 5. Out-of-order late FAILED webhook cannot downgrade succeeded payment (409)
  const rawFailBody = JSON.stringify({
    eventType: "PAYMENT_FAILED_WEBHOOK",
    billId: "bill-cf-1",
    paymentId: "pay-cf-3",
    idempotencyKey: "idem_cf_0003",
    providerReference: "cf_ref_3",
    amountPaise: 52_500,
    method: "upi",
  });
  const failSig = computeCashfreeSignature(ts, rawFailBody, WEBHOOK_SECRET);
  await assert.rejects(
    () =>
      processVerifiedCashfreeWebhook({
        scope: SCOPE,
        rawBody: rawFailBody,
        timestamp: ts,
        signature: failSig,
        secret: WEBHOOK_SECRET,
        repos,
        nowMs: nowMs + 2000,
      }),
    (err) =>
      err instanceof RepositoryError &&
      err.statusCode === 409 &&
      err.code === "INVALID_PAYMENT_TRANSITION",
  );
});

test("Cashfree PAYMENT_LINK_EVENT settles PAID, marks EXPIRED without releasing, and blocks old link on already-paid bill", async () => {
  const adapter = createInMemoryFirestoreAdapter();
  await seedPendingBillAndOrder(adapter);
  const repos = new MiseRepositories(adapter);

  // Create two pending online payment links on the same unpaid bill
  await repos.recordIdempotentPaymentTransaction(SCOPE, {
    billId: "bill-cf-1",
    paymentId: "pay-link-old",
    idempotencyKey: "idem_link_old_01",
    providerReference: "cf_link_old",
    method: "upi",
    processedByStaffId: "STF-1002",
    amountPaise: 52_500,
    paymentStatus: "pending",
    paymentUrl: "https://payments.cashfree.com/links/old",
  });

  await repos.recordIdempotentPaymentTransaction(SCOPE, {
    billId: "bill-cf-1",
    paymentId: "pay-link-exp",
    idempotencyKey: "idem_link_exp_01",
    providerReference: "cf_link_exp",
    method: "upi",
    processedByStaffId: "STF-1002",
    amountPaise: 52_500,
    paymentStatus: "pending",
    paymentUrl: "https://payments.cashfree.com/links/exp",
  });

  const nowMs = 1_700_000_200_000;
  const ts = String(nowMs);

  // 1. Expired payment link notification marks payment expired without settling bill
  const expiredBody = JSON.stringify({
    type: "PAYMENT_LINK_EVENT",
    data: {
      link_id: "pay-link-exp",
      cf_link_id: "cf_link_exp",
      link_status: "EXPIRED",
      link_amount: 525.0,
      link_notes: {
        billId: "bill-cf-1",
        paymentId: "pay-link-exp",
        idempotencyKey: "idem_link_exp_01",
      },
    },
  });
  const expSig = computeCashfreeSignature(ts, expiredBody, WEBHOOK_SECRET);
  const expRes = await processVerifiedCashfreeWebhook({
    scope: SCOPE,
    rawBody: expiredBody,
    timestamp: ts,
    signature: expSig,
    secret: WEBHOOK_SECRET,
    repos,
    nowMs,
  });
  assert.equal(expRes.payment.status, "expired");
  assert.equal(expRes.bill.status, "unpaid");

  // 2. Cash payment settles the bill
  const cashRes = await repos.recordIdempotentPaymentTransaction(SCOPE, {
    billId: "bill-cf-1",
    paymentId: "pay-cash-1",
    idempotencyKey: "idem_cash_01",
    method: "cash",
    processedByStaffId: "STF-1002",
    paymentStatus: "succeeded",
  });
  assert.equal(cashRes.bill.status, "paid");

  // 3. Old pending link cannot settle an already-paid bill
  const latePaidBody = JSON.stringify({
    type: "PAYMENT_LINK_EVENT",
    data: {
      link_id: "pay-link-old",
      cf_link_id: "cf_link_old",
      link_status: "PAID",
      link_amount: 525.0,
      link_amount_paid: 525.0,
      link_notes: {
        billId: "bill-cf-1",
        paymentId: "pay-link-old",
        idempotencyKey: "idem_link_old_01",
      },
    },
  });
  const lateSig = computeCashfreeSignature(ts, latePaidBody, WEBHOOK_SECRET);
  await assert.rejects(
    () =>
      processVerifiedCashfreeWebhook({
        scope: SCOPE,
        rawBody: latePaidBody,
        timestamp: ts,
        signature: lateSig,
        secret: WEBHOOK_SECRET,
        repos,
        nowMs: nowMs + 1000,
      }),
    (err) =>
      err instanceof RepositoryError &&
      err.statusCode === 409 &&
      err.code === "PAYMENT_EXCEEDS_BALANCE",
  );
});

test("Admin listAdminOrders & getAdminOrderDetail: accurate summary counts, pagination, cancelled zero-payable, and sanitized payment details", async () => {
  const adapter = createInMemoryFirestoreAdapter();
  await seedPendingBillAndOrder(adapter);
  const repos = new MiseRepositories(adapter);

  // Add a cancelled order and a served+paid order
  await adapter.setDoc(orderDocPath("restro", "main", "ord-cf-2"), {
    id: "ord-cf-2",
    restaurantId: "restro",
    branchId: "main",
    orderNumber: "ORD-CF-2",
    sessionId: "sess-cf-1",
    tableId: "TBL-1",
    tableLabel: "T-01",
    customerName: "Aarav Sharma",
    customerPhone: "+91 9876543210",
    items: [
      {
        id: "oi-2",
        menuItemId: "DISH-2",
        name: "Paneer Tikka",
        qty: 1,
        pricePaise: 30_000,
      },
    ],
    status: "cancelled",
    kitchenStatus: "queued",
    createdAt: 1_700_000_050_000,
    cancelledAt: 1_700_000_060_000,
    paid: false,
  });

  // Record a sensitive-looking pending payment on bill-cf-1
  await repos.recordIdempotentPaymentTransaction(SCOPE, {
    billId: "bill-cf-1",
    paymentId: "pay-admin-1",
    idempotencyKey: "idem_admin_secret_key",
    providerReference: "cf_ref_admin_1",
    method: "upi",
    processedByStaffId: "STF-1002",
    amountPaise: 52_500,
    paymentStatus: "pending",
    paymentUrl: "https://payments.cashfree.com/links/secret",
    upiUri: "upi://pay?pa=secret@upi",
  });

  const listRes = await repos.listAdminOrders(SCOPE, {
    page: 1,
    pageSize: 1,
    sort: "newest",
  });

  assert.equal(listRes.summary.totalOrders, 2);
  assert.equal(listRes.summary.preparingOrders, 1);
  assert.equal(listRes.summary.cancelledOrders, 1);
  assert.equal(listRes.pagination.totalItems, 2);
  assert.equal(listRes.pagination.totalPages, 2);
  assert.equal(listRes.items.length, 1);
  // Newest is ord-cf-2 (cancelled) -> 0 outstanding & 0 totalAmountPaise
  assert.equal(listRes.items[0].id, "ord-cf-2");
  assert.equal(listRes.items[0].totalAmountPaise, 0);
  assert.equal(listRes.items[0].outstandingPaise, 0);

  // Search by customer name
  const searchRes = await repos.listAdminOrders(SCOPE, {
    search: "Aarav",
  });
  assert.equal(searchRes.items.length, 1);
  assert.equal(searchRes.items[0].id, "ord-cf-2");

  // Detail view for ord-cf-1 strips sensitive payment fields
  const detail = await repos.getAdminOrderDetail(SCOPE, "ord-cf-1");
  assert.equal(detail.order.orderNumber, "#5001");
  assert.equal(detail.financials.finalPayablePaise, 52_500);
  assert.equal(detail.payments.length, 1);
  assert.equal("idempotencyKey" in detail.payments[0], false);
  assert.equal("paymentUrl" in detail.payments[0], false);
  assert.equal("upiUri" in detail.payments[0], false);
  assert.equal(detail.sessionOrders.length, 2);
});

test("generateOrGetBillTransaction aggregates ALL unpaid orders in a session and syncs newly added orders", async () => {
  const adapter = createInMemoryFirestoreAdapter();
  await seedPendingBillAndOrder(adapter);
  const repos = new MiseRepositories(adapter);

  // Give ord-cf-1 actual items matching its 50_000 subtotal
  await adapter.setDoc(orderDocPath("restro", "main", "ord-cf-1"), {
    id: "ord-cf-1",
    restaurantId: "restro",
    branchId: "main",
    orderNumber: "#5001",
    sessionId: "sess-cf-1",
    tableId: "t-1",
    tableLabel: "Table 1",
    items: [
      {
        id: "oi-1",
        menuItemId: "DISH-0",
        name: "Paneer Lababdar",
        qty: 2,
        pricePaise: 25_000,
      },
    ],
    status: "preparing",
    kitchenStatus: "preparing",
    createdAt: 1_700_000_000_000,
    paid: false,
  });

  // Add a second order in the same session (sess-cf-1)
  await adapter.setDoc(orderDocPath("restro", "main", "ord-cf-second"), {
    id: "ord-cf-second",
    restaurantId: "restro",
    branchId: "main",
    orderNumber: "#5002",
    sessionId: "sess-cf-1",
    tableId: "TBL-1",
    tableLabel: "T-01",
    items: [
      {
        id: "oi-2",
        menuItemId: "DISH-1",
        name: "Butter Chicken",
        qty: 1,
        pricePaise: 25_000,
      },
      {
        id: "oi-3",
        menuItemId: "DISH-2",
        name: "Garlic Naan",
        qty: 2,
        pricePaise: 5_000,
      },
    ],
    status: "queued",
    kitchenStatus: "queued",
    createdAt: 1_700_000_010_000,
    paid: false,
  });

  // Generating bill from first order includes BOTH orders (50_000 + 35_000 = 85_000 + 5% tax = 89_250)
  const syncedBill = await repos.generateOrGetBillTransaction(
    SCOPE,
    "ord-cf-1",
    { staffId: "STF-1002", role: "reception" },
  );
  assert.deepEqual(syncedBill.orderIds, ["ord-cf-1", "ord-cf-second"]);
  assert.equal(syncedBill.originalSubtotalPaise, 85_000);
  assert.equal(syncedBill.finalPayablePaise, 89_250);

  // Settling marks all orders in the session as paid
  const settled = await repos.recordIdempotentPaymentTransaction(SCOPE, {
    billId: syncedBill.id,
    paymentId: "pay-multi-1",
    idempotencyKey: "idem_multi_0001",
    method: "cash",
    processedByStaffId: "STF-1002",
    paymentStatus: "succeeded",
  });
  assert.equal(settled.bill.status, "paid");

  const ord1 = await adapter.getDoc<OrderDoc>(
    orderDocPath("restro", "main", "ord-cf-1"),
  );
  const ord2 = await adapter.getDoc<OrderDoc>(
    orderDocPath("restro", "main", "ord-cf-second"),
  );
  assert.equal(ord1?.paid, true);
  assert.equal(ord2?.paid, true);
});
