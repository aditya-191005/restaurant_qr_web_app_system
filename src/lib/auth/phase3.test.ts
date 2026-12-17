import assert from "node:assert/strict";
import test from "node:test";
import {
  FirebaseConfigError,
  getFirebaseAdminEnv,
  getFirebaseClientEnv,
} from "../firebase/env.ts";
import {
  BootstrapConflictError,
  bootstrapRootAdmin,
  getBootstrapAdminConfig,
  ROOT_ADMIN_STAFF_ID,
  type BootstrapDeps,
} from "./bootstrap-admin.ts";
import {
  assertCustomerResourceAccess,
  authenticateCustomerQr,
  CustomerAuthError,
  verifyActiveCustomerSession,
  type ActiveTableSessionRecord,
  type CustomerSessionStoreDeps,
  type QrTableLookupRecord,
} from "./customer-session.ts";
import {
  assertStaffAuthorized,
  authenticateStaffWithIdToken,
  StaffAuthError,
  verifyStaffSessionCookie,
  type StaffAuthDeps,
  type StaffFirestoreRecord,
} from "./staff-auth.ts";

const TEST_SECRET = "0123456789abcdef0123456789abcdef";

function makeStaffRecord(
  overrides: Partial<StaffFirestoreRecord> = {},
): StaffFirestoreRecord {
  return {
    id: "STF-1001",
    staffId: "STF-1001",
    authUid: "uid-admin-1",
    name: "Root Admin",
    email: "admin@example.com",
    role: "admin",
    status: "active",
    restaurantId: "restro",
    branchId: "main",
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    ...overrides,
  };
}

test("Firebase environment validation rejects missing or invalid config", () => {
  assert.throws(
    () => getFirebaseClientEnv({}),
    (err) => err instanceof FirebaseConfigError && err.missingKeys.length > 0,
  );

  assert.throws(
    () =>
      getFirebaseAdminEnv({
        FIREBASE_PROJECT_ID: "proj-1",
        FIREBASE_CLIENT_EMAIL: "not-an-email",
        FIREBASE_PRIVATE_KEY: "key",
        MISE_CUSTOMER_SESSION_SECRET: "short",
      }),
    (err) => err instanceof FirebaseConfigError,
  );

  const valid = getFirebaseAdminEnv({
    FIREBASE_PROJECT_ID: "proj-1",
    FIREBASE_CLIENT_EMAIL: "sa@proj-1.iam.gserviceaccount.com",
    FIREBASE_PRIVATE_KEY: "line1\\nline2",
    MISE_CUSTOMER_SESSION_SECRET: TEST_SECRET,
    NODE_ENV: "production",
  });
  assert.equal(valid.privateKey, "line1\nline2");
  assert.equal(valid.isProduction, true);
  assert.equal(valid.useEmulator, false);
});

test("Staff authentication verifies ID token, creates __session cookie, and rejects invalid/inactive accounts", async () => {
  const profile = makeStaffRecord();
  const deps: StaffAuthDeps = {
    auth: {
      async verifyIdToken(token) {
        if (token !== "valid-id-token") {
          throw new Error("invalid");
        }
        return {
          uid: "uid-admin-1",
          email: "admin@example.com",
          restaurantId: "restro",
          branchId: "main",
          role: "admin",
          staffId: "STF-1001",
        };
      },
      async createSessionCookie(token) {
        return `cookie-for-${token}`;
      },
      async verifySessionCookie(cookie) {
        if (cookie !== "cookie-for-valid-id-token") {
          throw new Error("expired");
        }
        return {
          uid: "uid-admin-1",
          restaurantId: "restro",
          branchId: "main",
          role: "admin",
          staffId: "STF-1001",
        };
      },
      async revokeRefreshTokens() {},
    },
    profiles: {
      async getStaffProfile(r, b, id) {
        if (r === "restro" && b === "main" && id === "STF-1001") {
          return profile;
        }
        return null;
      },
    },
  };

  const loginResult = await authenticateStaffWithIdToken(
    "valid-id-token",
    deps,
  );
  assert.equal(loginResult.sessionCookie, "cookie-for-valid-id-token");
  assert.equal(loginResult.user.role, "admin");
  assert.equal(loginResult.user.staffId, "STF-1001");

  const verified = await verifyStaffSessionCookie(
    loginResult.sessionCookie,
    deps,
  );
  assert.ok(verified);
  assert.equal(verified.restaurantId, "restro");

  const expired = await verifyStaffSessionCookie("expired-cookie", deps);
  assert.equal(expired, null);

  await assert.rejects(
    () => authenticateStaffWithIdToken("bad-token", deps),
    (err) => err instanceof StaffAuthError && err.statusCode === 401,
  );

  // Deactivated profile must fail verification
  profile.status = "inactive";
  assert.equal(
    await verifyStaffSessionCookie(loginResult.sessionCookie, deps),
    null,
  );
});

test("RBAC and cross-restaurant / cross-branch access prevention", async () => {
  const receptionSession = {
    uid: "uid-rec-1",
    staffId: "STF-1002",
    name: "Reception Staff",
    email: "rec@example.com",
    role: "reception" as const,
    status: "active" as const,
    restaurantId: "restro",
    branchId: "main",
  };

  // Allowed role & branch
  assert.doesNotThrow(() =>
    assertStaffAuthorized(receptionSession, {
      allowedRoles: ["reception", "admin"],
      restaurantId: "restro",
      branchId: "main",
    }),
  );

  // Forbidden role (admin-only)
  assert.throws(
    () =>
      assertStaffAuthorized(receptionSession, {
        allowedRoles: ["admin"],
      }),
    (err) =>
      err instanceof StaffAuthError &&
      err.statusCode === 403 &&
      err.code === "FORBIDDEN_ROLE",
  );

  // Cross-restaurant access blocked
  assert.throws(
    () =>
      assertStaffAuthorized(receptionSession, {
        allowedRoles: ["reception", "admin"],
        restaurantId: "other-restaurant",
        branchId: "main",
      }),
    (err) =>
      err instanceof StaffAuthError &&
      err.statusCode === 403 &&
      err.code === "CROSS_RESTAURANT_FORBIDDEN",
  );

  // Cross-branch access blocked
  assert.throws(
    () =>
      assertStaffAuthorized(receptionSession, {
        allowedRoles: ["reception", "admin"],
        restaurantId: "restro",
        branchId: "branch-2",
      }),
    (err) =>
      err instanceof StaffAuthError &&
      err.statusCode === 403 &&
      err.code === "CROSS_BRANCH_FORBIDDEN",
  );
});

test("Root Admin bootstrap is idempotent and fails safely on conflicts", async () => {
  const authUsers = new Map<string, { uid: string; email: string }>();
  const staffDocs = new Map<string, StaffFirestoreRecord>();

  const deps: BootstrapDeps = {
    async getAuthUserByEmail(email) {
      return authUsers.get(email) ?? null;
    },
    async createAuthUser(input) {
      const user = { uid: "uid-root-1", email: input.email };
      authUsers.set(input.email, user);
      return user;
    },
    async setCustomUserClaims() {},
    async ensureRestaurantAndBranch() {},
    async getStaffById(_r, _b, staffId) {
      return staffDocs.get(staffId) ?? null;
    },
    async getStaffByEmail(_r, _b, email) {
      for (const doc of staffDocs.values()) {
        if (doc.email === email) return doc;
      }
      return null;
    },
    async upsertStaffProfile(_r, _b, record) {
      staffDocs.set(record.staffId, record);
    },
  };

  const cfg = getBootstrapAdminConfig({
    FIREBASE_PROJECT_ID: "proj-1",
    FIREBASE_CLIENT_EMAIL: "sa@proj-1.iam.gserviceaccount.com",
    FIREBASE_PRIVATE_KEY: "pk",
    MISE_CUSTOMER_SESSION_SECRET: TEST_SECRET,
    MISE_BOOTSTRAP_ADMIN_EMAIL: "admin@example.com",
    MISE_BOOTSTRAP_ADMIN_PASSWORD: "StrongPassword123!",
    MISE_BOOTSTRAP_ADMIN_NAME: "Root Admin",
  });

  // First run creates STF-1001
  const first = await bootstrapRootAdmin(cfg, deps, 1_700_000_000_000);
  assert.equal(first.status, "created");
  assert.equal(first.staffId, ROOT_ADMIN_STAFF_ID);

  // Second run is idempotent
  const second = await bootstrapRootAdmin(cfg, deps, 1_700_000_001_000);
  assert.equal(second.status, "verified");

  // Conflicting email for STF-1001 fails safely without overwriting
  await assert.rejects(
    () =>
      bootstrapRootAdmin(
        { ...cfg, email: "other-admin@example.com" },
        deps,
        1_700_000_002_000,
      ),
    (err) => err instanceof BootstrapConflictError,
  );
  assert.equal(staffDocs.get(ROOT_ADMIN_STAFF_ID)?.email, "admin@example.com");
});

test("Customer QR validation, session isolation, and table release revocation", async () => {
  const table: QrTableLookupRecord = {
    id: "t-1",
    number: "Table 1",
    floorId: "main-dining",
    qrCodeId: "qr-table-1-public",
    isActive: true,
    activeSessionId: "sess-1",
  };
  const sessionRecord: ActiveTableSessionRecord = {
    id: "sess-1",
    restaurantId: "restro",
    branchId: "main",
    tableIds: ["t-1"],
    status: "active",
    customerAccessVersion: 1,
  };

  const deps: CustomerSessionStoreDeps = {
    async findTableByQrCode(r, b, qr) {
      if (r === "restro" && b === "main" && qr === "qr-table-1-public") {
        return table;
      }
      return null;
    },
    async getTableSession(r, b, id) {
      if (r === "restro" && b === "main" && id === "sess-1") {
        return sessionRecord;
      }
      return null;
    },
  };

  // Invalid QR rejected
  await assert.rejects(
    () =>
      authenticateCustomerQr(
        { qrCodeId: "unknown-qr", restaurantId: "restro", branchId: "main" },
        deps,
        TEST_SECRET,
      ),
    (err) => err instanceof CustomerAuthError && err.statusCode === 404,
  );

  // Unoccupied table (no activeSessionId) rejected
  table.activeSessionId = undefined;
  await assert.rejects(
    () =>
      authenticateCustomerQr(
        {
          qrCodeId: "qr-table-1-public",
          restaurantId: "restro",
          branchId: "main",
        },
        deps,
        TEST_SECRET,
      ),
    (err) => err instanceof CustomerAuthError && err.statusCode === 409,
  );

  // Active session issues scoped cookie token
  table.activeSessionId = "sess-1";
  const issued = await authenticateCustomerQr(
    {
      qrCodeId: "qr-table-1-public",
      restaurantId: "restro",
      branchId: "main",
    },
    deps,
    TEST_SECRET,
    1_700_000_000_000,
  );
  const verified = await verifyActiveCustomerSession(
    issued.token,
    deps,
    TEST_SECRET,
    1_700_000_010_000,
  );
  assert.equal(verified.tableId, "t-1");
  assert.equal(verified.sessionId, "sess-1");

  // Isolation: prevents accessing another table's session
  assert.throws(
    () =>
      assertCustomerResourceAccess(verified, {
        restaurantId: "restro",
        branchId: "main",
        sessionId: "sess-2",
      }),
    (err) => err instanceof CustomerAuthError && err.statusCode === 403,
  );

  // Revocation: closing table session immediately invalidates customer token
  sessionRecord.status = "closed";
  await assert.rejects(
    () =>
      verifyActiveCustomerSession(
        issued.token,
        deps,
        TEST_SECRET,
        1_700_000_020_000,
      ),
    (err) =>
      err instanceof CustomerAuthError &&
      err.statusCode === 401 &&
      err.code === "REVOKED_CUSTOMER_SESSION",
  );
});
