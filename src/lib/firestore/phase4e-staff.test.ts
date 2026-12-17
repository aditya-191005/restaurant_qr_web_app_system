import assert from "node:assert/strict";
import test from "node:test";
import { verifyStaffSessionCookie } from "../auth/staff-auth.ts";
import {
  provisionStaffMember,
  updateStaffMemberWithAuth,
  type StaffProvisionAuthAdapter,
} from "../auth/staff-provisioning.ts";
import {
  auditLogsCollectionPath,
  orderDocPath,
  staffDocPath,
} from "./paths.ts";
import {
  MiseRepositories,
  RepositoryError,
  type FirestoreDataAdapter,
  type FirestoreReadWriteAdapter,
  type QueryFilter,
  type TenantScope,
} from "./repositories.ts";
import {
  staffDocSchema,
  staffRoleSchema,
  type AuditLogDoc,
  type OrderDoc,
  type StaffDoc,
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

interface MockAuthUser {
  uid: string;
  email: string;
  displayName: string;
  password: string;
  disabled: boolean;
  claims: Record<string, unknown>;
  tokensValidAfterMs: number;
}

function createInMemoryAuthAdapter(): {
  auth: StaffProvisionAuthAdapter;
  users: Map<string, MockAuthUser>;
  revokedUids: string[];
} {
  const users = new Map<string, MockAuthUser>();
  const revokedUids: string[] = [];
  let seq = 1;

  const auth: StaffProvisionAuthAdapter = {
    async createUser(input) {
      for (const u of users.values()) {
        if (u.email.toLowerCase() === input.email.toLowerCase()) {
          const err = new Error("Email already exists") as Error & {
            code?: string;
          };
          err.code = "auth/email-already-exists";
          throw err;
        }
      }
      const uid = `uid-${seq++}`;
      users.set(uid, {
        uid,
        email: input.email,
        displayName: input.displayName,
        password: input.password,
        disabled: input.disabled,
        claims: {},
        tokensValidAfterMs: Date.now(),
      });
      return { uid };
    },
    async deleteUser(uid) {
      users.delete(uid);
    },
    async updateUser(uid, input) {
      const existing = users.get(uid);
      if (!existing) throw new Error(`Auth user ${uid} not found`);
      if (input.email !== undefined) existing.email = input.email;
      if (input.displayName !== undefined)
        existing.displayName = input.displayName;
      if (input.password !== undefined) existing.password = input.password;
      if (input.disabled !== undefined) existing.disabled = input.disabled;
    },
    async setCustomUserClaims(uid, claims) {
      const existing = users.get(uid);
      if (!existing) throw new Error(`Auth user ${uid} not found`);
      existing.claims = { ...claims };
    },
    async revokeRefreshTokens(uid) {
      const existing = users.get(uid);
      if (!existing) throw new Error(`Auth user ${uid} not found`);
      existing.tokensValidAfterMs = Date.now() + 1000;
      revokedUids.push(uid);
    },
  };

  return { auth, users, revokedUids };
}

const BRANCH_A: TenantScope = { restaurantId: "rest-1", branchId: "branch-a" };
const BRANCH_B: TenantScope = { restaurantId: "rest-1", branchId: "branch-b" };
const ACTOR_A = { staffId: "STF-1001", role: "admin" as const };
const ACTOR_B = { staffId: "STF-2001", role: "admin" as const };

test("Phase 4E: supports admin, reception, kitchen roles and rejects waiter/invalid roles", () => {
  assert.equal(staffRoleSchema.parse("admin"), "admin");
  assert.equal(staffRoleSchema.parse("reception"), "reception");
  assert.equal(staffRoleSchema.parse("kitchen"), "kitchen");
  assert.throws(() => staffRoleSchema.parse("waiter"));
  assert.throws(() => staffRoleSchema.parse("manager"));
});

test("Phase 4E: provisions staff member, sets custom claims, strips authUid, and logs staff.create without secrets", async () => {
  const { adapter, store } = createInMemoryFirestoreAdapter();
  const { auth, users } = createInMemoryAuthAdapter();
  const repos = new MiseRepositories(adapter);

  const created = await provisionStaffMember(
    BRANCH_A,
    {
      staffId: "STF-1001",
      name: "Aarav Mehta",
      email: "aarav@mise.local",
      role: "admin",
      password: "SecretPassword123!",
      status: "active",
    },
    ACTOR_A,
    { repos, auth },
  );

  assert.equal(created.staffId, "STF-1001");
  assert.equal("authUid" in created, false);

  const stored = store.get(
    staffDocPath(BRANCH_A.restaurantId, BRANCH_A.branchId, "STF-1001"),
  ) as StaffDoc;
  assert.ok(stored.authUid);

  const authUser = users.get(stored.authUid);
  assert.ok(authUser);
  assert.equal(authUser.claims.role, "admin");
  assert.equal(authUser.claims.branchId, BRANCH_A.branchId);
  assert.equal(authUser.disabled, false);

  const logs = await adapter.queryCollection<AuditLogDoc>(
    auditLogsCollectionPath(BRANCH_A.restaurantId, BRANCH_A.branchId),
  );
  assert.equal(logs.length, 1);
  assert.equal(logs[0].action, "staff.create");
  const serializedLogs = JSON.stringify(logs);
  assert.equal(serializedLogs.includes("SecretPassword123!"), false);
  assert.equal(serializedLogs.includes("authUid"), false);
});

test("Phase 4E: rejects duplicate staffId/email with 409 and rolls back Auth user on Firestore failure", async () => {
  const { adapter } = createInMemoryFirestoreAdapter();
  const { auth, users } = createInMemoryAuthAdapter();
  const repos = new MiseRepositories(adapter);

  await provisionStaffMember(
    BRANCH_A,
    {
      staffId: "STF-1001",
      name: "Admin One",
      email: "admin1@mise.local",
      role: "admin",
      password: "Password123!",
      status: "active",
    },
    ACTOR_A,
    { repos, auth },
  );

  await assert.rejects(
    () =>
      provisionStaffMember(
        BRANCH_A,
        {
          staffId: "STF-1001",
          name: "Duplicate ID",
          email: "other@mise.local",
          role: "reception",
          password: "Password123!",
          status: "active",
        },
        ACTOR_A,
        { repos, auth },
      ),
    (err: unknown) =>
      err instanceof RepositoryError &&
      err.statusCode === 409 &&
      err.code === "DUPLICATE_STAFF_ID",
  );

  // Only the first Auth user must remain
  assert.equal(users.size, 1);

  await assert.rejects(
    () =>
      provisionStaffMember(
        BRANCH_A,
        {
          staffId: "STF-1002",
          name: "Duplicate Email",
          email: "admin1@mise.local",
          role: "kitchen",
          password: "Password123!",
          status: "active",
        },
        ACTOR_A,
        { repos, auth },
      ),
    (err: unknown) =>
      err instanceof RepositoryError &&
      err.statusCode === 409 &&
      err.code === "DUPLICATE_EMAIL",
  );
  assert.equal(users.size, 1);

  // Simulate Firestore transaction failure after Auth createUser succeeds -> Auth user rolled back
  const failingAdapter: FirestoreDataAdapter = {
    ...adapter,
    async runTransaction() {
      throw new Error("Simulated Firestore write failure");
    },
  };
  const failingRepos = new MiseRepositories(failingAdapter);
  await assert.rejects(() =>
    provisionStaffMember(
      BRANCH_A,
      {
        staffId: "STF-1003",
        name: "Rollback Test",
        email: "rollback@mise.local",
        role: "kitchen",
        password: "Password123!",
        status: "active",
      },
      ACTOR_A,
      { repos: failingRepos, auth },
    ),
  );
  assert.equal(users.size, 1);
});

test("Phase 4E: enforces cross-branch isolation and bounded pagination", async () => {
  const { adapter } = createInMemoryFirestoreAdapter();
  const { auth } = createInMemoryAuthAdapter();
  const repos = new MiseRepositories(adapter);

  await provisionStaffMember(
    BRANCH_A,
    {
      staffId: "STF-1001",
      name: "Branch A Admin",
      email: "a1@mise.local",
      role: "admin",
      password: "Password123!",
    },
    ACTOR_A,
    { repos, auth },
  );
  await provisionStaffMember(
    BRANCH_A,
    {
      staffId: "STF-1002",
      name: "Branch A Reception",
      email: "a2@mise.local",
      role: "reception",
      password: "Password123!",
    },
    ACTOR_A,
    { repos, auth },
  );
  await provisionStaffMember(
    BRANCH_A,
    {
      staffId: "STF-1003",
      name: "Branch A Kitchen",
      email: "a3@mise.local",
      role: "kitchen",
      password: "Password123!",
    },
    ACTOR_A,
    { repos, auth },
  );
  await provisionStaffMember(
    BRANCH_B,
    {
      staffId: "STF-2001",
      name: "Branch B Admin",
      email: "b1@mise.local",
      role: "admin",
      password: "Password123!",
    },
    ACTOR_B,
    { repos, auth },
  );

  // Branch B cannot see Branch A staff
  const branchBList = await repos.queryStaffPaginated(BRANCH_B);
  assert.equal(branchBList.staffMembers.length, 1);
  assert.equal(branchBList.staffMembers[0].staffId, "STF-2001");

  await assert.rejects(
    () =>
      updateStaffMemberWithAuth(
        BRANCH_B,
        { staffId: "STF-1002", name: "Cross Branch Hack" },
        ACTOR_B,
        { repos, auth },
      ),
    (err: unknown) => err instanceof RepositoryError && err.statusCode === 404,
  );

  // Bounded pagination on Branch A
  const page1 = await repos.queryStaffPaginated(BRANCH_A, { limit: 2 });
  assert.equal(page1.staffMembers.length, 2);
  assert.equal(page1.nextCursor, "STF-1002");
  assert.equal(page1.nextStaffId, "STF-1004");

  const page2 = await repos.queryStaffPaginated(BRANCH_A, {
    limit: 2,
    cursorStaffId: page1.nextCursor!,
  });
  assert.equal(page2.staffMembers.length, 1);
  assert.equal(page2.staffMembers[0].staffId, "STF-1003");
  assert.equal(page2.nextCursor, null);
});

test("Phase 4E: protects last active admin from deactivation or demotion, including concurrent deactivation attempts", async () => {
  const { adapter } = createInMemoryFirestoreAdapter();
  const { auth, users, revokedUids } = createInMemoryAuthAdapter();
  const repos = new MiseRepositories(adapter);

  await provisionStaffMember(
    BRANCH_A,
    {
      staffId: "STF-1001",
      name: "Primary Admin",
      email: "admin1@mise.local",
      role: "admin",
      password: "Password123!",
    },
    ACTOR_A,
    { repos, auth },
  );

  // Cannot demote last active admin
  await assert.rejects(
    () =>
      updateStaffMemberWithAuth(
        BRANCH_A,
        { staffId: "STF-1001", role: "reception" },
        { staffId: "STF-1002", role: "admin" },
        { repos, auth },
      ),
    (err: unknown) =>
      err instanceof RepositoryError &&
      err.statusCode === 409 &&
      err.code === "LAST_ACTIVE_ADMIN",
  );

  // Cannot deactivate last active admin
  await assert.rejects(
    () =>
      updateStaffMemberWithAuth(
        BRANCH_A,
        { staffId: "STF-1001", status: "inactive" },
        { staffId: "STF-1002", role: "admin" },
        { repos, auth },
      ),
    (err: unknown) =>
      err instanceof RepositoryError &&
      err.statusCode === 409 &&
      err.code === "LAST_ACTIVE_ADMIN",
  );

  // Add second active admin
  const second = await provisionStaffMember(
    BRANCH_A,
    {
      staffId: "STF-1002",
      name: "Secondary Admin",
      email: "admin2@mise.local",
      role: "admin",
      password: "Password123!",
    },
    ACTOR_A,
    { repos, auth },
  );

  // Concurrent attempts to deactivate both admins: exactly one succeeds, one fails with LAST_ACTIVE_ADMIN
  const results = await Promise.allSettled([
    updateStaffMemberWithAuth(
      BRANCH_A,
      { staffId: "STF-1001", status: "inactive" },
      { staffId: "STF-1002", role: "admin" },
      { repos, auth },
    ),
    updateStaffMemberWithAuth(
      BRANCH_A,
      { staffId: "STF-1002", status: "inactive" },
      ACTOR_A,
      { repos, auth },
    ),
  ]);

  const fulfilled = results.filter((r) => r.status === "fulfilled");
  const rejected = results.filter((r) => r.status === "rejected");
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  const rejErr = (rejected[0] as PromiseRejectedResult).reason;
  assert.ok(rejErr instanceof RepositoryError);
  assert.equal(rejErr.code, "LAST_ACTIVE_ADMIN");

  // Verify the deactivated admin had Auth disabled & refresh tokens revoked
  const remaining = await repos.queryStaffPaginated(BRANCH_A);
  const inactiveMember = remaining.staffMembers.find(
    (m) => m.status === "inactive",
  );
  assert.ok(inactiveMember);
  const authRecord = users.get(inactiveMember.authUid);
  assert.ok(authRecord);
  assert.equal(authRecord.disabled, true);
  assert.equal(revokedUids.includes(inactiveMember.authUid), true);
  assert.equal(second.staffId, "STF-1002");
});

test("Phase 4E: audit logs record update, role_change, deactivate, activate and historical orders remain intact", async () => {
  const { adapter, store } = createInMemoryFirestoreAdapter();
  const { auth } = createInMemoryAuthAdapter();
  const repos = new MiseRepositories(adapter);

  await provisionStaffMember(
    BRANCH_A,
    {
      staffId: "STF-1001",
      name: "Admin",
      email: "admin@mise.local",
      role: "admin",
      password: "Password123!",
    },
    ACTOR_A,
    { repos, auth },
  );
  await provisionStaffMember(
    BRANCH_A,
    {
      staffId: "STF-1002",
      name: "Karan",
      email: "karan@mise.local",
      role: "reception",
      password: "Password123!",
    },
    ACTOR_A,
    { repos, auth },
  );

  // Seed historical order created while STF-1002 was active
  const histOrder: OrderDoc = {
    id: "ORD-1",
    restaurantId: BRANCH_A.restaurantId,
    branchId: BRANCH_A.branchId,
    orderNumber: "ORD-001",
    sessionId: "SES-1",
    tableId: "TBL-1",
    tableLabel: "Table 1",
    status: "served",
    kitchenStatus: "ready",
    paid: true,
    items: [
      {
        id: "ITEM-1",
        menuItemId: "MENU-1",
        name: "Paneer Tikka",
        pricePaise: 25000,
        qty: 1,
      },
    ],
    createdAt: Date.now() - 10000,
  };
  await adapter.setDoc(
    orderDocPath(BRANCH_A.restaurantId, BRANCH_A.branchId, histOrder.id),
    histOrder,
  );

  // Update name + role
  await updateStaffMemberWithAuth(
    BRANCH_A,
    { staffId: "STF-1002", name: "Karan Verma", role: "kitchen" },
    ACTOR_A,
    { repos, auth },
  );

  // Deactivate then reactivate
  await updateStaffMemberWithAuth(
    BRANCH_A,
    { staffId: "STF-1002", status: "inactive" },
    ACTOR_A,
    { repos, auth },
  );
  const reactivated = await updateStaffMemberWithAuth(
    BRANCH_A,
    { staffId: "STF-1002", status: "active" },
    ACTOR_A,
    { repos, auth },
  );
  assert.equal(reactivated.status, "active");

  // Historical order still intact
  const savedOrder = store.get(
    orderDocPath(BRANCH_A.restaurantId, BRANCH_A.branchId, histOrder.id),
  ) as OrderDoc;
  assert.equal(savedOrder.orderNumber, "ORD-001");
  assert.equal(savedOrder.items[0].pricePaise, 25000);

  const logs = await adapter.queryCollection<AuditLogDoc>(
    auditLogsCollectionPath(BRANCH_A.restaurantId, BRANCH_A.branchId),
  );
  const actions = logs.map((l) => l.action);
  assert.ok(actions.includes("staff.create"));
  assert.ok(actions.includes("staff.update"));
  assert.ok(actions.includes("staff.role_change"));
  assert.ok(actions.includes("staff.deactivate"));
  assert.ok(actions.includes("staff.activate"));
});

test("Phase 4E: staffDocSchema rejects invalid fields", () => {
  assert.throws(() =>
    staffDocSchema.parse({
      id: "BAD",
      staffId: "BAD",
      authUid: "u1",
      name: "A",
      email: "not-an-email",
      role: "waiter",
      status: "active",
      restaurantId: "r1",
      branchId: "b1",
      createdAt: 1,
      updatedAt: 1,
    }),
  );
});

test("Phase 4E.1: rolls back Firestore & Auth when setCustomUserClaims or updateUser fails, keeping email synchronized", async () => {
  const { adapter } = createInMemoryFirestoreAdapter();
  const { auth, users } = createInMemoryAuthAdapter();
  const repos = new MiseRepositories(adapter);

  await provisionStaffMember(
    BRANCH_A,
    {
      staffId: "STF-1001",
      name: "Admin",
      email: "admin@mise.local",
      role: "admin",
      password: "Password123!",
    },
    ACTOR_A,
    { repos, auth },
  );
  await provisionStaffMember(
    BRANCH_A,
    {
      staffId: "STF-1002",
      name: "Riya",
      email: "riya@mise.local",
      role: "reception",
      password: "Password123!",
    },
    ACTOR_A,
    { repos, auth },
  );

  // 1) Simulate setCustomUserClaims failure after updateUser succeeds
  const failingClaimsAuth: StaffProvisionAuthAdapter = {
    ...auth,
    async setCustomUserClaims() {
      throw new Error("Simulated claims network timeout");
    },
  };

  await assert.rejects(
    () =>
      updateStaffMemberWithAuth(
        BRANCH_A,
        {
          staffId: "STF-1002",
          name: "Riya Updated",
          email: "RIYA.NEW@MISE.LOCAL",
          role: "kitchen",
        },
        ACTOR_A,
        { repos, auth: failingClaimsAuth },
      ),
    (err: unknown) =>
      err instanceof RepositoryError &&
      err.statusCode === 502 &&
      err.code === "AUTH_SYNC_FAILED",
  );

  const afterClaimsFail = await repos.getStaffById(BRANCH_A, "STF-1002");
  assert.ok(afterClaimsFail);
  assert.equal(afterClaimsFail.name, "Riya");
  assert.equal(afterClaimsFail.email, "riya@mise.local");
  assert.equal(afterClaimsFail.role, "reception");
  assert.equal(users.get(afterClaimsFail.authUid)?.email, "riya@mise.local");

  // 2) Simulate Auth updateUser failing with auth/email-already-exists (e.g. another branch)
  const conflictEmailAuth: StaffProvisionAuthAdapter = {
    ...auth,
    async updateUser() {
      const err = new Error("Email exists in Auth") as Error & {
        code?: string;
      };
      err.code = "auth/email-already-exists";
      throw err;
    },
  };

  await assert.rejects(
    () =>
      updateStaffMemberWithAuth(
        BRANCH_A,
        { staffId: "STF-1002", email: "taken.elsewhere@mise.local" },
        ACTOR_A,
        { repos, auth: conflictEmailAuth },
      ),
    (err: unknown) =>
      err instanceof RepositoryError &&
      err.statusCode === 409 &&
      err.code === "DUPLICATE_EMAIL",
  );

  const afterEmailConflict = await repos.getStaffById(BRANCH_A, "STF-1002");
  assert.equal(afterEmailConflict?.email, "riya@mise.local");
  assert.equal(
    users.get(afterEmailConflict!.authUid)?.email,
    "riya@mise.local",
  );

  const logs = await adapter.queryCollection<AuditLogDoc>(
    auditLogsCollectionPath(BRANCH_A.restaurantId, BRANCH_A.branchId),
  );
  assert.equal(
    logs.filter((l) => l.action === "staff.sync_rollback").length,
    2,
  );
});

test("Phase 4E.1: contains orphan Auth account and logs recovery metadata when compensating deleteUser fails", async () => {
  const { adapter } = createInMemoryFirestoreAdapter();
  const { auth, users } = createInMemoryAuthAdapter();

  const failingTxAdapter: FirestoreDataAdapter = {
    ...adapter,
    async runTransaction() {
      throw new Error("Simulated Firestore outage");
    },
  };
  const repos = new MiseRepositories(failingTxAdapter);

  const failingDeleteAuth: StaffProvisionAuthAdapter = {
    ...auth,
    async deleteUser() {
      throw new Error("Simulated Auth deleteUser timeout");
    },
  };

  await assert.rejects(() =>
    provisionStaffMember(
      BRANCH_A,
      {
        staffId: "STF-1009",
        name: "Orphan Candidate",
        email: "orphan@mise.local",
        role: "kitchen",
        password: "SuperSecretPassword!",
      },
      ACTOR_A,
      { repos, auth: failingDeleteAuth },
    ),
  );

  // Orphaned Auth user must be disabled with empty claims
  assert.equal(users.size, 1);
  const orphanUser = Array.from(users.values())[0];
  assert.equal(orphanUser.disabled, true);
  assert.deepEqual(orphanUser.claims, {});

  // Recovery audit log must be recorded without secrets
  const logs = await adapter.queryCollection<AuditLogDoc>(
    auditLogsCollectionPath(BRANCH_A.restaurantId, BRANCH_A.branchId),
  );
  const recoveryLog = logs.find(
    (l) => l.action === "staff.orphan_auth_cleanup_required",
  );
  assert.ok(recoveryLog);
  assert.equal(recoveryLog.targetId, "STF-1009");
  assert.equal(recoveryLog.metadata?.orphanUid, orphanUser.uid);
  assert.equal(
    recoveryLog.metadata?.recoveryAction,
    "delete_orphaned_auth_user",
  );
  assert.equal(
    JSON.stringify(recoveryLog).includes("SuperSecretPassword!"),
    false,
  );

  // Orphaned Auth user fails closed during session verification (no Firestore profile)
  const session = await verifyStaffSessionCookie("orphan-cookie", {
    auth: {
      async verifyIdToken() {
        throw new Error("unused");
      },
      async createSessionCookie() {
        return "unused";
      },
      async verifySessionCookie() {
        return {
          uid: orphanUser.uid,
          email: orphanUser.email,
          restaurantId: BRANCH_A.restaurantId,
          branchId: BRANCH_A.branchId,
          role: "kitchen",
          staffId: "STF-1009",
        };
      },
      async revokeRefreshTokens() {},
    },
    profiles: {
      async getStaffProfile(restaurantId, branchId, staffId) {
        return repos.getStaffById({ restaurantId, branchId }, staffId);
      },
    },
  });
  assert.equal(session, null);
});

test("Phase 4E.1: normalizes emails, prevents concurrent duplicate email updates, and invalidates sessions on role change or deactivation", async () => {
  const { adapter } = createInMemoryFirestoreAdapter();
  const { auth, revokedUids } = createInMemoryAuthAdapter();
  const repos = new MiseRepositories(adapter);

  await provisionStaffMember(
    BRANCH_A,
    {
      staffId: "STF-1001",
      name: "Admin",
      email: "admin@mise.local",
      role: "admin",
      password: "Password123!",
    },
    ACTOR_A,
    { repos, auth },
  );
  await provisionStaffMember(
    BRANCH_A,
    {
      staffId: "STF-1002",
      name: "Staff Two",
      email: "two@mise.local",
      role: "reception",
      password: "Password123!",
    },
    ACTOR_A,
    { repos, auth },
  );
  await provisionStaffMember(
    BRANCH_A,
    {
      staffId: "STF-1003",
      name: "Staff Three",
      email: "three@mise.local",
      role: "kitchen",
      password: "Password123!",
    },
    ACTOR_A,
    { repos, auth },
  );

  // Concurrent email updates to the same normalized email: one succeeds, one fails with 409 DUPLICATE_EMAIL
  const emailRace = await Promise.allSettled([
    updateStaffMemberWithAuth(
      BRANCH_A,
      { staffId: "STF-1002", email: "  SHARED@MISE.LOCAL " },
      ACTOR_A,
      { repos, auth },
    ),
    updateStaffMemberWithAuth(
      BRANCH_A,
      { staffId: "STF-1003", email: "shared@mise.local" },
      ACTOR_A,
      { repos, auth },
    ),
  ]);
  assert.equal(emailRace.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(emailRace.filter((r) => r.status === "rejected").length, 1);

  // Role change revokes refresh tokens and invalidates old session cookie (both revocation & role mismatch)
  await updateStaffMemberWithAuth(
    BRANCH_A,
    { staffId: "STF-1002", role: "kitchen" },
    ACTOR_A,
    { repos, auth },
  );
  const updatedTwo = await repos.getStaffById(BRANCH_A, "STF-1002");
  assert.ok(updatedTwo);
  assert.equal(revokedUids.includes(updatedTwo.authUid), true);

  const staleRoleSession = await verifyStaffSessionCookie("stale-cookie", {
    auth: {
      async verifyIdToken() {
        throw new Error("unused");
      },
      async createSessionCookie() {
        return "unused";
      },
      async verifySessionCookie(_cookie, checkRevoked) {
        if (checkRevoked && revokedUids.includes(updatedTwo.authUid)) {
          throw new Error("auth/session-cookie-revoked");
        }
        return {
          uid: updatedTwo.authUid,
          email: updatedTwo.email,
          restaurantId: BRANCH_A.restaurantId,
          branchId: BRANCH_A.branchId,
          role: "reception",
          staffId: "STF-1002",
        };
      },
      async revokeRefreshTokens() {},
    },
    profiles: {
      async getStaffProfile(restaurantId, branchId, staffId) {
        return repos.getStaffById({ restaurantId, branchId }, staffId);
      },
    },
  });
  assert.equal(staleRoleSession, null);
});

test("Phase 4E.1: concurrent role demotion and deactivation on two active admins preserves at least one active admin", async () => {
  const { adapter } = createInMemoryFirestoreAdapter();
  const { auth } = createInMemoryAuthAdapter();
  const repos = new MiseRepositories(adapter);

  await provisionStaffMember(
    BRANCH_A,
    {
      staffId: "STF-1001",
      name: "Admin 1",
      email: "a1@mise.local",
      role: "admin",
      password: "Password123!",
    },
    ACTOR_A,
    { repos, auth },
  );
  await provisionStaffMember(
    BRANCH_A,
    {
      staffId: "STF-1002",
      name: "Admin 2",
      email: "a2@mise.local",
      role: "admin",
      password: "Password123!",
    },
    ACTOR_A,
    { repos, auth },
  );

  const race = await Promise.allSettled([
    updateStaffMemberWithAuth(
      BRANCH_A,
      { staffId: "STF-1001", role: "reception" },
      { staffId: "STF-1002", role: "admin" },
      { repos, auth },
    ),
    updateStaffMemberWithAuth(
      BRANCH_A,
      { staffId: "STF-1002", status: "inactive" },
      ACTOR_A,
      { repos, auth },
    ),
  ]);

  assert.equal(race.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(race.filter((r) => r.status === "rejected").length, 1);

  const activeAdmins = (
    await repos.queryStaffPaginated(BRANCH_A)
  ).staffMembers.filter((m) => m.role === "admin" && m.status === "active");
  assert.equal(activeAdmins.length, 1);
});

test("Phase 4E.1: rolls back Firestore & Auth when setCustomUserClaims or updateUser fails, keeping email synchronized", async () => {
  const { adapter } = createInMemoryFirestoreAdapter();
  const { auth, users } = createInMemoryAuthAdapter();
  const repos = new MiseRepositories(adapter);

  await provisionStaffMember(
    BRANCH_A,
    {
      staffId: "STF-1001",
      name: "Admin",
      email: "admin@mise.local",
      role: "admin",
      password: "Password123!",
    },
    ACTOR_A,
    { repos, auth },
  );
  await provisionStaffMember(
    BRANCH_A,
    {
      staffId: "STF-1002",
      name: "Riya",
      email: "riya@mise.local",
      role: "reception",
      password: "Password123!",
    },
    ACTOR_A,
    { repos, auth },
  );

  // 1) Simulate setCustomUserClaims failure after updateUser succeeds
  const failingClaimsAuth: StaffProvisionAuthAdapter = {
    ...auth,
    async setCustomUserClaims() {
      throw new Error("Simulated claims network timeout");
    },
  };

  await assert.rejects(
    () =>
      updateStaffMemberWithAuth(
        BRANCH_A,
        {
          staffId: "STF-1002",
          name: "Riya Updated",
          email: "RIYA.NEW@MISE.LOCAL",
          role: "kitchen",
        },
        ACTOR_A,
        { repos, auth: failingClaimsAuth },
      ),
    (err: unknown) =>
      err instanceof RepositoryError &&
      err.statusCode === 502 &&
      err.code === "AUTH_SYNC_FAILED",
  );

  const afterClaimsFail = await repos.getStaffById(BRANCH_A, "STF-1002");
  assert.ok(afterClaimsFail);
  assert.equal(afterClaimsFail.name, "Riya");
  assert.equal(afterClaimsFail.email, "riya@mise.local");
  assert.equal(afterClaimsFail.role, "reception");
  assert.equal(users.get(afterClaimsFail.authUid)?.email, "riya@mise.local");

  // 2) Simulate Auth updateUser failing with auth/email-already-exists (e.g. another branch)
  const conflictEmailAuth: StaffProvisionAuthAdapter = {
    ...auth,
    async updateUser() {
      const err = new Error("Email exists in Auth") as Error & {
        code?: string;
      };
      err.code = "auth/email-already-exists";
      throw err;
    },
  };

  await assert.rejects(
    () =>
      updateStaffMemberWithAuth(
        BRANCH_A,
        { staffId: "STF-1002", email: "taken.elsewhere@mise.local" },
        ACTOR_A,
        { repos, auth: conflictEmailAuth },
      ),
    (err: unknown) =>
      err instanceof RepositoryError &&
      err.statusCode === 409 &&
      err.code === "DUPLICATE_EMAIL",
  );

  const afterEmailConflict = await repos.getStaffById(BRANCH_A, "STF-1002");
  assert.equal(afterEmailConflict?.email, "riya@mise.local");
  assert.equal(
    users.get(afterEmailConflict!.authUid)?.email,
    "riya@mise.local",
  );

  const logs = await adapter.queryCollection<AuditLogDoc>(
    auditLogsCollectionPath(BRANCH_A.restaurantId, BRANCH_A.branchId),
  );
  assert.equal(
    logs.filter((l) => l.action === "staff.sync_rollback").length,
    2,
  );
});

test("Phase 4E.1: contains orphan Auth account and logs recovery metadata when compensating deleteUser fails", async () => {
  const { adapter } = createInMemoryFirestoreAdapter();
  const { auth, users } = createInMemoryAuthAdapter();

  const failingTxAdapter: FirestoreDataAdapter = {
    ...adapter,
    async runTransaction() {
      throw new Error("Simulated Firestore outage");
    },
  };
  const repos = new MiseRepositories(failingTxAdapter);

  const failingDeleteAuth: StaffProvisionAuthAdapter = {
    ...auth,
    async deleteUser() {
      throw new Error("Simulated Auth deleteUser timeout");
    },
  };

  await assert.rejects(() =>
    provisionStaffMember(
      BRANCH_A,
      {
        staffId: "STF-1009",
        name: "Orphan Candidate",
        email: "orphan@mise.local",
        role: "kitchen",
        password: "SuperSecretPassword!",
      },
      ACTOR_A,
      { repos, auth: failingDeleteAuth },
    ),
  );

  // Orphaned Auth user must be disabled with empty claims
  assert.equal(users.size, 1);
  const orphanUser = Array.from(users.values())[0];
  assert.equal(orphanUser.disabled, true);
  assert.deepEqual(orphanUser.claims, {});

  // Recovery audit log must be recorded without secrets
  const logs = await adapter.queryCollection<AuditLogDoc>(
    auditLogsCollectionPath(BRANCH_A.restaurantId, BRANCH_A.branchId),
  );
  const recoveryLog = logs.find(
    (l) => l.action === "staff.orphan_auth_cleanup_required",
  );
  assert.ok(recoveryLog);
  assert.equal(recoveryLog.targetId, "STF-1009");
  assert.equal(recoveryLog.metadata?.orphanUid, orphanUser.uid);
  assert.equal(
    recoveryLog.metadata?.recoveryAction,
    "delete_orphaned_auth_user",
  );
  assert.equal(
    JSON.stringify(recoveryLog).includes("SuperSecretPassword!"),
    false,
  );

  // Orphaned Auth user fails closed during session verification (no Firestore profile)
  const session = await verifyStaffSessionCookie("orphan-cookie", {
    auth: {
      async verifyIdToken() {
        throw new Error("unused");
      },
      async createSessionCookie() {
        return "unused";
      },
      async verifySessionCookie() {
        return {
          uid: orphanUser.uid,
          email: orphanUser.email,
          restaurantId: BRANCH_A.restaurantId,
          branchId: BRANCH_A.branchId,
          role: "kitchen",
          staffId: "STF-1009",
        };
      },
      async revokeRefreshTokens() {},
    },
    profiles: {
      async getStaffProfile(restaurantId, branchId, staffId) {
        return repos.getStaffById({ restaurantId, branchId }, staffId);
      },
    },
  });
  assert.equal(session, null);
});

test("Phase 4E.1: normalizes emails, prevents concurrent duplicate email updates, and invalidates sessions on role change or deactivation", async () => {
  const { adapter } = createInMemoryFirestoreAdapter();
  const { auth, revokedUids } = createInMemoryAuthAdapter();
  const repos = new MiseRepositories(adapter);

  await provisionStaffMember(
    BRANCH_A,
    {
      staffId: "STF-1001",
      name: "Admin",
      email: "admin@mise.local",
      role: "admin",
      password: "Password123!",
    },
    ACTOR_A,
    { repos, auth },
  );
  await provisionStaffMember(
    BRANCH_A,
    {
      staffId: "STF-1002",
      name: "Staff Two",
      email: "two@mise.local",
      role: "reception",
      password: "Password123!",
    },
    ACTOR_A,
    { repos, auth },
  );
  await provisionStaffMember(
    BRANCH_A,
    {
      staffId: "STF-1003",
      name: "Staff Three",
      email: "three@mise.local",
      role: "kitchen",
      password: "Password123!",
    },
    ACTOR_A,
    { repos, auth },
  );

  // Concurrent email updates to the same normalized email: one succeeds, one fails with 409 DUPLICATE_EMAIL
  const emailRace = await Promise.allSettled([
    updateStaffMemberWithAuth(
      BRANCH_A,
      { staffId: "STF-1002", email: "  SHARED@MISE.LOCAL " },
      ACTOR_A,
      { repos, auth },
    ),
    updateStaffMemberWithAuth(
      BRANCH_A,
      { staffId: "STF-1003", email: "shared@mise.local" },
      ACTOR_A,
      { repos, auth },
    ),
  ]);
  assert.equal(emailRace.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(emailRace.filter((r) => r.status === "rejected").length, 1);

  // Role change revokes refresh tokens and invalidates old session cookie (both revocation & role mismatch)
  await updateStaffMemberWithAuth(
    BRANCH_A,
    { staffId: "STF-1002", role: "kitchen" },
    ACTOR_A,
    { repos, auth },
  );
  const updatedTwo = await repos.getStaffById(BRANCH_A, "STF-1002");
  assert.ok(updatedTwo);
  assert.equal(revokedUids.includes(updatedTwo.authUid), true);

  const staleRoleSession = await verifyStaffSessionCookie("stale-cookie", {
    auth: {
      async verifyIdToken() {
        throw new Error("unused");
      },
      async createSessionCookie() {
        return "unused";
      },
      async verifySessionCookie(_cookie, checkRevoked) {
        if (checkRevoked && revokedUids.includes(updatedTwo.authUid)) {
          throw new Error("auth/session-cookie-revoked");
        }
        return {
          uid: updatedTwo.authUid,
          email: updatedTwo.email,
          restaurantId: BRANCH_A.restaurantId,
          branchId: BRANCH_A.branchId,
          role: "reception",
          staffId: "STF-1002",
        };
      },
      async revokeRefreshTokens() {},
    },
    profiles: {
      async getStaffProfile(restaurantId, branchId, staffId) {
        return repos.getStaffById({ restaurantId, branchId }, staffId);
      },
    },
  });
  assert.equal(staleRoleSession, null);
});

test("Phase 4E.1: concurrent role demotion and deactivation on two active admins preserves at least one active admin", async () => {
  const { adapter } = createInMemoryFirestoreAdapter();
  const { auth } = createInMemoryAuthAdapter();
  const repos = new MiseRepositories(adapter);

  await provisionStaffMember(
    BRANCH_A,
    {
      staffId: "STF-1001",
      name: "Admin 1",
      email: "a1@mise.local",
      role: "admin",
      password: "Password123!",
    },
    ACTOR_A,
    { repos, auth },
  );
  await provisionStaffMember(
    BRANCH_A,
    {
      staffId: "STF-1002",
      name: "Admin 2",
      email: "a2@mise.local",
      role: "admin",
      password: "Password123!",
    },
    ACTOR_A,
    { repos, auth },
  );

  const race = await Promise.allSettled([
    updateStaffMemberWithAuth(
      BRANCH_A,
      { staffId: "STF-1001", role: "reception" },
      { staffId: "STF-1002", role: "admin" },
      { repos, auth },
    ),
    updateStaffMemberWithAuth(
      BRANCH_A,
      { staffId: "STF-1002", status: "inactive" },
      ACTOR_A,
      { repos, auth },
    ),
  ]);

  assert.equal(race.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(race.filter((r) => r.status === "rejected").length, 1);

  const activeAdmins = (
    await repos.queryStaffPaginated(BRANCH_A)
  ).staffMembers.filter((m) => m.role === "admin" && m.status === "active");
  assert.equal(activeAdmins.length, 1);
});

test("Phase 4E.2: CAS rollback skips stale overwrite when a concurrent admin update succeeds while Auth sync fails", async () => {
  const { adapter } = createInMemoryFirestoreAdapter();
  const { auth } = createInMemoryAuthAdapter();
  const repos = new MiseRepositories(adapter);

  await provisionStaffMember(
    BRANCH_A,
    {
      staffId: "STF-1001",
      name: "Admin",
      email: "admin@mise.local",
      role: "admin",
      password: "Password123!",
    },
    ACTOR_A,
    { repos, auth },
    100,
  );
  await provisionStaffMember(
    BRANCH_A,
    {
      staffId: "STF-1002",
      name: "Riya",
      email: "riya@mise.local",
      role: "reception",
      password: "Password123!",
    },
    ACTOR_A,
    { repos, auth },
    200,
  );

  let releasePausedAuth!: () => void;
  const pausedAuthGate = new Promise<void>((resolve) => {
    releasePausedAuth = resolve;
  });

  const slowFailingAuth: StaffProvisionAuthAdapter = {
    ...auth,
    async updateUser() {
      await pausedAuthGate;
      throw new Error("Simulated Auth updateUser timeout");
    },
  };

  // Admin 1 starts update (commits Firestore at t=1000, pauses in Auth)
  const admin1Promise = updateStaffMemberWithAuth(
    BRANCH_A,
    { staffId: "STF-1002", name: "Riya Stale" },
    ACTOR_A,
    { repos, auth: slowFailingAuth },
    1000,
  );

  // Yield so Admin 1 commits Firestore and reaches slowFailingAuth.updateUser
  await new Promise((r) => setTimeout(r, 15));

  // Admin 2 performs a legitimate concurrent update at t=2000
  const admin2Result = await updateStaffMemberWithAuth(
    BRANCH_A,
    { staffId: "STF-1002", name: "Riya Legitimate" },
    ACTOR_A,
    { repos, auth },
    2000,
  );
  assert.equal(admin2Result.name, "Riya Legitimate");

  // Unblock Admin 1's failing Auth call -> CAS rollback must NOT overwrite Admin 2's update
  releasePausedAuth();
  await assert.rejects(
    () => admin1Promise,
    (err: unknown) =>
      err instanceof RepositoryError &&
      err.statusCode === 502 &&
      err.code === "AUTH_SYNC_INCONSISTENT",
  );

  const current = await repos.getStaffById(BRANCH_A, "STF-1002");
  assert.equal(current?.name, "Riya Legitimate");
  assert.equal(current?.updatedAt, 2000);

  const logs = await adapter.queryCollection<AuditLogDoc>(
    auditLogsCollectionPath(BRANCH_A.restaurantId, BRANCH_A.branchId),
  );
  const inconsistency = logs.find(
    (l) => l.action === "staff.sync_inconsistency",
  );
  assert.ok(inconsistency);
  assert.equal(inconsistency.metadata?.reason, "stale_rollback_skipped");
  assert.equal(inconsistency.metadata?.failedStage, "auth_update_user");
  assert.equal(
    inconsistency.metadata?.recoveryAction,
    "reconcile_staff_auth_and_firestore",
  );
});

test("Phase 4E.2: compensates Auth user, custom claims, and Firestore when auth.revokeRefreshTokens fails", async () => {
  const { adapter } = createInMemoryFirestoreAdapter();
  const { auth, users } = createInMemoryAuthAdapter();
  const repos = new MiseRepositories(adapter);

  await provisionStaffMember(
    BRANCH_A,
    {
      staffId: "STF-1001",
      name: "Admin",
      email: "admin@mise.local",
      role: "admin",
      password: "Password123!",
    },
    ACTOR_A,
    { repos, auth },
  );
  await provisionStaffMember(
    BRANCH_A,
    {
      staffId: "STF-1002",
      name: "Karan",
      email: "karan@mise.local",
      role: "reception",
      password: "Password123!",
    },
    ACTOR_A,
    { repos, auth },
  );

  const failingRevokeAuth: StaffProvisionAuthAdapter = {
    ...auth,
    async revokeRefreshTokens() {
      throw new Error("Simulated revokeRefreshTokens failure");
    },
  };

  await assert.rejects(
    () =>
      updateStaffMemberWithAuth(
        BRANCH_A,
        { staffId: "STF-1002", role: "kitchen" },
        ACTOR_A,
        { repos, auth: failingRevokeAuth },
      ),
    (err: unknown) =>
      err instanceof RepositoryError &&
      err.statusCode === 502 &&
      err.code === "AUTH_SYNC_FAILED",
  );

  const restored = await repos.getStaffById(BRANCH_A, "STF-1002");
  assert.equal(restored?.role, "reception");
  assert.equal(users.get(restored!.authUid)?.claims.role, "reception");

  const logs = await adapter.queryCollection<AuditLogDoc>(
    auditLogsCollectionPath(BRANCH_A.restaurantId, BRANCH_A.branchId),
  );
  const rollbackLog = logs.find((l) => l.action === "staff.sync_rollback");
  assert.ok(rollbackLog);
  assert.equal(rollbackLog.metadata?.failedStage, "auth_revoke_refresh_tokens");
});

test("Phase 4E.2: records stage and recoveryAction without secrets when Auth compensation itself fails", async () => {
  const { adapter } = createInMemoryFirestoreAdapter();
  const { auth } = createInMemoryAuthAdapter();
  const repos = new MiseRepositories(adapter);

  await provisionStaffMember(
    BRANCH_A,
    {
      staffId: "STF-1001",
      name: "Admin",
      email: "admin@mise.local",
      role: "admin",
      password: "Password123!",
    },
    ACTOR_A,
    { repos, auth },
  );
  await provisionStaffMember(
    BRANCH_A,
    {
      staffId: "STF-1002",
      name: "Meera",
      email: "meera@mise.local",
      role: "reception",
      password: "Password123!",
    },
    ACTOR_A,
    { repos, auth },
  );

  let updateCalls = 0;
  const failingCompensationAuth: StaffProvisionAuthAdapter = {
    ...auth,
    async updateUser(uid, input) {
      updateCalls += 1;
      if (updateCalls === 1) {
        return auth.updateUser(uid, input);
      }
      throw new Error("Simulated Auth compensation failure");
    },
    async setCustomUserClaims() {
      throw new Error("Simulated claims failure");
    },
  };

  await assert.rejects(
    () =>
      updateStaffMemberWithAuth(
        BRANCH_A,
        {
          staffId: "STF-1002",
          email: "meera.new@mise.local",
          newPassword: "NewSecretPassword!",
        },
        ACTOR_A,
        { repos, auth: failingCompensationAuth },
      ),
    (err: unknown) =>
      err instanceof RepositoryError &&
      err.statusCode === 502 &&
      err.code === "AUTH_SYNC_INCONSISTENT",
  );

  const logs = await adapter.queryCollection<AuditLogDoc>(
    auditLogsCollectionPath(BRANCH_A.restaurantId, BRANCH_A.branchId),
  );
  const inconsistency = logs.find(
    (l) => l.action === "staff.sync_inconsistency",
  );
  assert.ok(inconsistency);
  assert.equal(inconsistency.metadata?.failedStage, "auth_set_custom_claims");
  assert.equal(inconsistency.metadata?.authCompensationFailed, true);
  assert.equal(
    inconsistency.metadata?.recoveryAction,
    "restore_auth_user_and_reconcile",
  );
  assert.equal(
    JSON.stringify(inconsistency).includes("NewSecretPassword!"),
    false,
  );
});

test("Phase 4E.2: CAS rollback skips stale overwrite when a concurrent admin update succeeds while Auth sync fails", async () => {
  const { adapter } = createInMemoryFirestoreAdapter();
  const { auth } = createInMemoryAuthAdapter();
  const repos = new MiseRepositories(adapter);

  await provisionStaffMember(
    BRANCH_A,
    {
      staffId: "STF-1001",
      name: "Admin",
      email: "admin@mise.local",
      role: "admin",
      password: "Password123!",
    },
    ACTOR_A,
    { repos, auth },
    100,
  );
  await provisionStaffMember(
    BRANCH_A,
    {
      staffId: "STF-1002",
      name: "Riya",
      email: "riya@mise.local",
      role: "reception",
      password: "Password123!",
    },
    ACTOR_A,
    { repos, auth },
    200,
  );

  let releasePausedAuth!: () => void;
  const pausedAuthGate = new Promise<void>((resolve) => {
    releasePausedAuth = resolve;
  });

  const slowFailingAuth: StaffProvisionAuthAdapter = {
    ...auth,
    async updateUser() {
      await pausedAuthGate;
      throw new Error("Simulated Auth updateUser timeout");
    },
  };

  // Admin 1 starts update (commits Firestore at t=1000, pauses in Auth)
  const admin1Promise = updateStaffMemberWithAuth(
    BRANCH_A,
    { staffId: "STF-1002", name: "Riya Stale" },
    ACTOR_A,
    { repos, auth: slowFailingAuth },
    1000,
  );

  // Yield so Admin 1 commits Firestore and reaches slowFailingAuth.updateUser
  await new Promise((r) => setTimeout(r, 15));

  // Admin 2 performs a legitimate concurrent update at t=2000
  const admin2Result = await updateStaffMemberWithAuth(
    BRANCH_A,
    { staffId: "STF-1002", name: "Riya Legitimate" },
    ACTOR_A,
    { repos, auth },
    2000,
  );
  assert.equal(admin2Result.name, "Riya Legitimate");

  // Unblock Admin 1's failing Auth call -> CAS rollback must NOT overwrite Admin 2's update
  releasePausedAuth();
  await assert.rejects(
    () => admin1Promise,
    (err: unknown) =>
      err instanceof RepositoryError &&
      err.statusCode === 502 &&
      err.code === "AUTH_SYNC_INCONSISTENT",
  );

  const current = await repos.getStaffById(BRANCH_A, "STF-1002");
  assert.equal(current?.name, "Riya Legitimate");
  assert.equal(current?.updatedAt, 2000);

  const logs = await adapter.queryCollection<AuditLogDoc>(
    auditLogsCollectionPath(BRANCH_A.restaurantId, BRANCH_A.branchId),
  );
  const inconsistency = logs.find(
    (l) => l.action === "staff.sync_inconsistency",
  );
  assert.ok(inconsistency);
  assert.equal(inconsistency.metadata?.reason, "stale_rollback_skipped");
  assert.equal(inconsistency.metadata?.failedStage, "auth_update_user");
  assert.equal(
    inconsistency.metadata?.recoveryAction,
    "reconcile_staff_auth_and_firestore",
  );
});

test("Phase 4E.2: compensates Auth user, custom claims, and Firestore when auth.revokeRefreshTokens fails", async () => {
  const { adapter } = createInMemoryFirestoreAdapter();
  const { auth, users } = createInMemoryAuthAdapter();
  const repos = new MiseRepositories(adapter);

  await provisionStaffMember(
    BRANCH_A,
    {
      staffId: "STF-1001",
      name: "Admin",
      email: "admin@mise.local",
      role: "admin",
      password: "Password123!",
    },
    ACTOR_A,
    { repos, auth },
  );
  await provisionStaffMember(
    BRANCH_A,
    {
      staffId: "STF-1002",
      name: "Karan",
      email: "karan@mise.local",
      role: "reception",
      password: "Password123!",
    },
    ACTOR_A,
    { repos, auth },
  );

  const failingRevokeAuth: StaffProvisionAuthAdapter = {
    ...auth,
    async revokeRefreshTokens() {
      throw new Error("Simulated revokeRefreshTokens failure");
    },
  };

  await assert.rejects(
    () =>
      updateStaffMemberWithAuth(
        BRANCH_A,
        { staffId: "STF-1002", role: "kitchen" },
        ACTOR_A,
        { repos, auth: failingRevokeAuth },
      ),
    (err: unknown) =>
      err instanceof RepositoryError &&
      err.statusCode === 502 &&
      err.code === "AUTH_SYNC_FAILED",
  );

  const restored = await repos.getStaffById(BRANCH_A, "STF-1002");
  assert.equal(restored?.role, "reception");
  assert.equal(users.get(restored!.authUid)?.claims.role, "reception");

  const logs = await adapter.queryCollection<AuditLogDoc>(
    auditLogsCollectionPath(BRANCH_A.restaurantId, BRANCH_A.branchId),
  );
  const rollbackLog = logs.find((l) => l.action === "staff.sync_rollback");
  assert.ok(rollbackLog);
  assert.equal(
    rollbackLog.metadata?.failedStage,
    "auth_revoke_refresh_tokens",
  );
});

test("Phase 4E.2: records stage and recoveryAction without secrets when Auth compensation itself fails", async () => {
  const { adapter } = createInMemoryFirestoreAdapter();
  const { auth } = createInMemoryAuthAdapter();
  const repos = new MiseRepositories(adapter);

  await provisionStaffMember(
    BRANCH_A,
    {
      staffId: "STF-1001",
      name: "Admin",
      email: "admin@mise.local",
      role: "admin",
      password: "Password123!",
    },
    ACTOR_A,
    { repos, auth },
  );
  await provisionStaffMember(
    BRANCH_A,
    {
      staffId: "STF-1002",
      name: "Meera",
      email: "meera@mise.local",
      role: "reception",
      password: "Password123!",
    },
    ACTOR_A,
    { repos, auth },
  );

  let updateCalls = 0;
  const failingCompensationAuth: StaffProvisionAuthAdapter = {
    ...auth,
    async updateUser(uid, input) {
      updateCalls += 1;
      if (updateCalls === 1) {
        return auth.updateUser(uid, input);
      }
      throw new Error("Simulated Auth compensation failure");
    },
    async setCustomUserClaims() {
      throw new Error("Simulated claims failure");
    },
  };

  await assert.rejects(
    () =>
      updateStaffMemberWithAuth(
        BRANCH_A,
        {
          staffId: "STF-1002",
          email: "meera.new@mise.local",
          newPassword: "NewSecretPassword!",
        },
        ACTOR_A,
        { repos, auth: failingCompensationAuth },
      ),
    (err: unknown) =>
      err instanceof RepositoryError &&
      err.statusCode === 502 &&
      err.code === "AUTH_SYNC_INCONSISTENT",
  );

  const logs = await adapter.queryCollection<AuditLogDoc>(
    auditLogsCollectionPath(BRANCH_A.restaurantId, BRANCH_A.branchId),
  );
  const inconsistency = logs.find(
    (l) => l.action === "staff.sync_inconsistency",
  );
  assert.ok(inconsistency);
  assert.equal(inconsistency.metadata?.failedStage, "auth_set_custom_claims");
  assert.equal(inconsistency.metadata?.authCompensationFailed, true);
  assert.equal(
    inconsistency.metadata?.recoveryAction,
    "restore_auth_user_and_reconcile",
  );
  assert.equal(
    JSON.stringify(inconsistency).includes("NewSecretPassword!"),
    false,
  );
});
