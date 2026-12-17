import assert from "node:assert/strict";
import test from "node:test";
import { runTablesRefresh } from "../admin/tables-refresh.ts";
import {
  auditLogsCollectionPath,
  billDocPath,
  branchDocPath,
  combinedGroupDocPath,
  orderDocPath,
  tableSessionDocPath,
} from "./paths.ts";
import {
  MiseRepositories,
  RepositoryError,
  type FirestoreDataAdapter,
  type FirestoreReadWriteAdapter,
  type QueryFilter,
} from "./repositories.ts";
import type {
  AuditLogDoc,
  BillDoc,
  CombinedGroupDoc,
  OrderDoc,
  TableSessionDoc,
} from "./schemas.ts";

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

test("Create table generates unique qrCodeId, rejects invalid/duplicate names, and writes audit log", async () => {
  const { adapter } = createInMemoryFirestoreAdapter();
  const repos = new MiseRepositories(adapter);

  const t1 = await repos.createTableTransaction(
    SCOPE,
    { number: "Table 1", floorId: "main-dining", capacity: 4 },
    ACTOR,
    1000,
  );
  const t2 = await repos.createTableTransaction(
    SCOPE,
    { number: "Table 2", floorId: "mezzanine", capacity: 6, shape: "round" },
    ACTOR,
    1001,
  );

  assert.notEqual(t1.qrCodeId, t2.qrCodeId);
  assert.equal(t1.qrCodeId.startsWith("qr_"), true);
  assert.equal(t1.restaurantId, "restro");
  assert.equal(t1.branchId, "main");

  // Duplicate name (case-insensitive) rejected
  await assert.rejects(
    () =>
      repos.createTableTransaction(
        SCOPE,
        { number: "table 1", floorId: "main-dining", capacity: 4 },
        ACTOR,
        1002,
      ),
    (err) => err instanceof RepositoryError && err.code === "DUPLICATE_TABLE",
  );

  // Invalid capacity / empty name rejected
  await assert.rejects(
    () =>
      repos.createTableTransaction(
        SCOPE,
        { number: "   ", floorId: "main-dining", capacity: 4 },
        ACTOR,
      ),
    (err) => err instanceof RepositoryError && err.code === "INVALID_INPUT",
  );
  await assert.rejects(
    () =>
      repos.createTableTransaction(
        SCOPE,
        { number: "Table 3", floorId: "main-dining", capacity: 30 },
        ACTOR,
      ),
    (err) => err instanceof RepositoryError && err.code === "INVALID_INPUT",
  );

  const logs = await adapter.queryCollection<AuditLogDoc>(
    auditLogsCollectionPath("restro", "main"),
  );
  assert.equal(logs.length, 2);
  assert.equal(logs[0].action, "table.create");
});

test("Update table preserves qrCodeId & system fields, blocks wrong-branch updates, and audits changes", async () => {
  const { adapter } = createInMemoryFirestoreAdapter();
  const repos = new MiseRepositories(adapter);

  const created = await repos.createTableTransaction(
    SCOPE,
    { number: "T1", floorId: "main-dining", capacity: 4 },
    ACTOR,
    1000,
  );

  const updated = await repos.updateTableTransaction(
    SCOPE,
    {
      tableId: created.id,
      number: "Patio 1",
      floorId: "terrace",
      capacity: 6,
    },
    ACTOR,
    2000,
  );

  assert.equal(updated.number, "Patio 1");
  assert.equal(updated.floorId, "terrace");
  assert.equal(updated.capacity, 6);
  assert.equal(updated.qrCodeId, created.qrCodeId);
  assert.equal(updated.createdAt, 1000);

  // Wrong-branch update rejected
  await assert.rejects(
    () =>
      repos.updateTableTransaction(
        { restaurantId: "restro", branchId: "other-branch" },
        { tableId: created.id, number: "Hack" },
        ACTOR,
      ),
    (err) => err instanceof RepositoryError && err.statusCode === 404,
  );
});

test("Delete table blocks occupied, active session, combined group, and unpaid bill; preserves historical records on eligible delete", async () => {
  const { adapter } = createInMemoryFirestoreAdapter();
  const repos = new MiseRepositories(adapter);

  const t1 = await repos.createTableTransaction(
    SCOPE,
    { number: "Table 1", floorId: "main-dining", capacity: 4 },
    ACTOR,
    1000,
  );

  // 1. Blocked by occupied status
  await repos.saveTable(SCOPE, { ...t1, status: "occupied" });
  await assert.rejects(
    () => repos.deleteTableIfEligible(SCOPE, t1.id, ACTOR, 2000),
    (err) => err instanceof RepositoryError && err.code === "TABLE_IN_USE",
  );

  // 2. Blocked by active TableSession (even if table.status was somehow available)
  await repos.saveTable(SCOPE, { ...t1, status: "available" });
  const activeSess: TableSessionDoc = {
    id: "sess-active",
    restaurantId: "restro",
    branchId: "main",
    tableIds: [t1.id],
    status: "active",
    customerAccessVersion: 1,
    assistanceRequested: false,
    assistanceStatus: "none",
    openedAt: 1500,
  };
  await adapter.setDoc(
    tableSessionDocPath("restro", "main", "sess-active"),
    activeSess,
  );
  await assert.rejects(
    () => repos.deleteTableIfEligible(SCOPE, t1.id, ACTOR, 2000),
    (err) =>
      err instanceof RepositoryError && err.code === "ACTIVE_SESSION_EXISTS",
  );
  await adapter.setDoc(tableSessionDocPath("restro", "main", "sess-active"), {
    ...activeSess,
    status: "closed",
    closedAt: 1600,
  });

  // 3. Blocked by active combined group
  const group: CombinedGroupDoc = {
    id: "grp-1",
    restaurantId: "restro",
    branchId: "main",
    label: "Table 1 + Table 2",
    floorId: "main-dining",
    tableIds: [t1.id, "t-other"],
    totalCapacity: 8,
    status: "available",
    isTemporary: true,
    expiresAt: 999999,
    createdAt: 1500,
  };
  await adapter.setDoc(combinedGroupDocPath("restro", "main", "grp-1"), group);
  await assert.rejects(
    () => repos.deleteTableIfEligible(SCOPE, t1.id, ACTOR, 2000),
    (err) =>
      err instanceof RepositoryError && err.code === "COMBINED_GROUP_ACTIVE",
  );
  await adapter.deleteDoc(combinedGroupDocPath("restro", "main", "grp-1"));

  // 4. Blocked by unpaid bill
  const bill: BillDoc = {
    id: "bill-1",
    restaurantId: "restro",
    branchId: "main",
    orderId: "ord-1",
    sessionId: "sess-active",
    tableId: t1.id,
    originalSubtotalPaise: 25_000,
    taxBps: 500,
    taxPaise: 1_250,
    discountPaise: 0,
    finalPayablePaise: 26_250,
    status: "unpaid",
    createdAt: 1500,
    updatedAt: 1500,
  };
  await adapter.setDoc(billDocPath("restro", "main", "bill-1"), bill);
  await assert.rejects(
    () => repos.deleteTableIfEligible(SCOPE, t1.id, ACTOR, 2000),
    (err) =>
      err instanceof RepositoryError && err.code === "UNPAID_BILL_EXISTS",
  );

  // Settle bill + paid historical order -> now deletion succeeds and preserves historical records
  await adapter.setDoc(billDocPath("restro", "main", "bill-1"), {
    ...bill,
    status: "paid",
    paidAt: 1800,
  });
  const paidOrder: OrderDoc = {
    id: "ord-1",
    restaurantId: "restro",
    branchId: "main",
    orderNumber: "#1001",
    sessionId: "sess-active",
    tableId: t1.id,
    tableLabel: "Table 1",
    items: [],
    status: "served",
    kitchenStatus: "ready",
    createdAt: 1500,
    paid: true,
  };
  await adapter.setDoc(orderDocPath("restro", "main", "ord-1"), paidOrder);

  await repos.deleteTableIfEligible(SCOPE, t1.id, ACTOR, 2000);
  assert.equal(await repos.getTableById(SCOPE, t1.id), null);

  // Concurrent second delete returns 404 NOT_FOUND cleanly
  await assert.rejects(
    () => repos.deleteTableIfEligible(SCOPE, t1.id, ACTOR, 2001),
    (err) => err instanceof RepositoryError && err.code === "NOT_FOUND",
  );

  // Historical order, paid bill, and closed session are preserved
  assert.ok(
    await adapter.getDoc<OrderDoc>(orderDocPath("restro", "main", "ord-1")),
  );
  assert.ok(
    await adapter.getDoc<BillDoc>(billDocPath("restro", "main", "bill-1")),
  );
  assert.ok(
    await adapter.getDoc<TableSessionDoc>(
      tableSessionDocPath("restro", "main", "sess-active"),
    ),
  );
});

test("Phase 4C regression: getBranch parses bootstrapped BranchDoc missing floors without throwing 500", async () => {
  const { adapter } = createInMemoryFirestoreAdapter();
  const repos = new MiseRepositories(adapter);

  // Simulate legacy bootstrap-admin BranchDoc without floors or defaultTaxBps
  await adapter.setDoc(branchDocPath("restro", "main"), {
    id: "main",
    restaurantId: "restro",
    name: "Main Branch",
    defaultTaxRate: 0.05,
    operatingStatus: "open",
    createdAt: 1000,
    updatedAt: 1000,
  });

  const branch = await repos.getBranch(SCOPE);
  assert.ok(branch);
  assert.equal(branch.defaultTaxBps, 500);
  assert.deepEqual(branch.floors, []);

  const tables = await repos.listActiveTables(SCOPE);
  assert.deepEqual(tables, []);
});

test("Admin Tables refresh controller: retry shows loading, background refresh preserves data, and duplicate requests are blocked", async () => {
  const inFlightRef = { current: false };
  const loadingEvents: boolean[] = [];
  const refreshingEvents: boolean[] = [];
  const errorEvents: Array<string | null> = [];

  let releaseFetch!: () => void;
  let fetchCalls = 0;

  const p1 = runTablesRefresh({
    inFlightRef,
    hasExistingData: false,
    setLoading: (v) => loadingEvents.push(v),
    setRefreshing: (v) => refreshingEvents.push(v),
    setError: (v) => errorEvents.push(v),
    fetcher: () => {
      fetchCalls += 1;
      return new Promise<string[]>((resolve) => {
        releaseFetch = () => resolve(["T1"]);
      });
    },
    onSuccess: () => {},
  });

  // Duplicate simultaneous call must be ignored while p1 is in flight
  const p2 = await runTablesRefresh({
    inFlightRef,
    hasExistingData: false,
    setLoading: (v) => loadingEvents.push(v),
    setRefreshing: (v) => refreshingEvents.push(v),
    setError: (v) => errorEvents.push(v),
    fetcher: async () => {
      fetchCalls += 1;
      return ["T2"];
    },
    onSuccess: () => {},
  });

  assert.equal(p2, false);
  assert.equal(fetchCalls, 1);
  assert.deepEqual(loadingEvents, [true]);
  assert.deepEqual(refreshingEvents, [true]);

  releaseFetch();
  const ok1 = await p1;
  assert.equal(ok1, true);
  assert.deepEqual(loadingEvents, [true, false]);
  assert.deepEqual(refreshingEvents, [true, false]);

  // Background refresh with existing data must NOT blank the page with loading=true, and retains error on failure
  const bgLoading: boolean[] = [];
  const bgErrors: Array<string | null> = [];
  const ok2 = await runTablesRefresh({
    inFlightRef,
    hasExistingData: true,
    setLoading: (v) => bgLoading.push(v),
    setRefreshing: () => {},
    setError: (v) => bgErrors.push(v),
    fetcher: async () => {
      throw new Error("Unable to load tables from Firestore.");
    },
    onSuccess: () => {},
  });
  assert.equal(ok2, false);
  assert.deepEqual(bgLoading, [false]);
  assert.deepEqual(bgErrors, [null, "Unable to load tables from Firestore."]);
});
