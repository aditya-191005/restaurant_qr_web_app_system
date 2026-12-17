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
