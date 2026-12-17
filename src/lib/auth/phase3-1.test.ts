import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { verifySameOrigin } from "./csrf.ts";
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

function createInMemoryAuthHarness() {
  const revokedUids = new Set<string>();
  const expiredTokens = new Set<string>();
  const profiles = new Map<string, StaffFirestoreRecord>([
    [
      "STF-1001",
      {
        id: "STF-1001",
        staffId: "STF-1001",
        authUid: "uid-admin",
        name: "Admin User",
        email: "admin@restro.com",
        role: "admin",
        status: "active",
        restaurantId: "restro",
        branchId: "main",
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_000_000,
      },
    ],
    [
      "STF-1002",
      {
        id: "STF-1002",
        staffId: "STF-1002",
        authUid: "uid-reception",
        name: "Reception User",
        email: "reception@restro.com",
        role: "reception",
        status: "active",
        restaurantId: "restro",
        branchId: "main",
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_000_000,
      },
    ],
    [
      "STF-1003",
      {
        id: "STF-1003",
        staffId: "STF-1003",
        authUid: "uid-kitchen",
        name: "Kitchen User",
        email: "kitchen@restro.com",
        role: "kitchen",
        status: "active",
        restaurantId: "restro",
        branchId: "main",
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_000_000,
      },
    ],
    [
      "STF-1004",
      {
        id: "STF-1004",
        staffId: "STF-1004",
        authUid: "uid-disabled",
        name: "Disabled User",
        email: "disabled@restro.com",
        role: "reception",
        status: "inactive",
        restaurantId: "restro",
        branchId: "main",
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_000_000,
      },
    ],
  ]);

  const tokenToStaffId: Record<string, string> = {
    "id-admin": "STF-1001",
    "id-reception": "STF-1002",
    "id-kitchen": "STF-1003",
    "id-disabled": "STF-1004",
  };

  const deps: StaffAuthDeps = {
    auth: {
      async verifyIdToken(idToken) {
        const sid = tokenToStaffId[idToken];
        const profile = sid ? profiles.get(sid) : undefined;
        if (!profile) {
          throw new Error("Invalid credentials");
        }
        return {
          uid: profile.authUid,
          email: profile.email,
          restaurantId: profile.restaurantId,
          branchId: profile.branchId,
          role: profile.role,
          staffId: profile.staffId,
        };
      },
      async createSessionCookie(idToken) {
        return `session:${idToken}`;
      },
      async verifySessionCookie(cookie, checkRevoked) {
        if (expiredTokens.has(cookie) || !cookie.startsWith("session:")) {
          throw new Error("Expired or invalid session");
        }
        const idToken = cookie.slice("session:".length);
        const sid = tokenToStaffId[idToken];
        const profile = sid ? profiles.get(sid) : undefined;
        if (!profile) {
          throw new Error("Invalid session");
        }
        if (checkRevoked && revokedUids.has(profile.authUid)) {
          throw new Error("Session revoked");
        }
        return {
          uid: profile.authUid,
          email: profile.email,
          restaurantId: profile.restaurantId,
          branchId: profile.branchId,
          role: profile.role,
          staffId: profile.staffId,
        };
      },
      async revokeRefreshTokens(uid) {
        revokedUids.add(uid);
      },
    },
    profiles: {
      async getStaffProfile(r, b, staffId) {
        const p = profiles.get(staffId);
        if (!p || p.restaurantId !== r || p.branchId !== b) return null;
        return p;
      },
    },
  };

  return { deps, revokedUids, expiredTokens };
}

test("E2E: Admin, Reception, and Kitchen login, role enforcement, branch isolation, and logout revocation", async () => {
  const { deps, expiredTokens } = createInMemoryAuthHarness();

  // 1. Admin login + role check + logout revocation
  const adminLogin = await authenticateStaffWithIdToken("id-admin", deps);
  assert.equal(adminLogin.user.role, "admin");
  assert.doesNotThrow(() =>
    assertStaffAuthorized(adminLogin.user, {
      allowedRoles: ["admin"],
      restaurantId: "restro",
      branchId: "main",
    }),
  );
  await deps.auth.revokeRefreshTokens(adminLogin.user.uid);
  assert.equal(
    await verifyStaffSessionCookie(adminLogin.sessionCookie, deps),
    null,
  );

  // 2. Reception login + wrong-role rejection for Admin & Kitchen
  const recLogin = await authenticateStaffWithIdToken("id-reception", deps);
  assert.equal(recLogin.user.role, "reception");
  assert.throws(
    () =>
      assertStaffAuthorized(recLogin.user, {
        allowedRoles: ["admin"],
      }),
    (err) => err instanceof StaffAuthError && err.statusCode === 403,
  );
  assert.throws(
    () =>
      assertStaffAuthorized(recLogin.user, {
        allowedRoles: ["kitchen"],
      }),
    (err) => err instanceof StaffAuthError && err.statusCode === 403,
  );

  // 3. Kitchen login + wrong-role rejection for Reception + expired session check
  const kitLogin = await authenticateStaffWithIdToken("id-kitchen", deps);
  assert.equal(kitLogin.user.role, "kitchen");
  assert.throws(
    () =>
      assertStaffAuthorized(kitLogin.user, {
        allowedRoles: ["reception", "admin"],
      }),
    (err) => err instanceof StaffAuthError && err.statusCode === 403,
  );
  expiredTokens.add(kitLogin.sessionCookie);
  assert.equal(
    await verifyStaffSessionCookie(kitLogin.sessionCookie, deps),
    null,
  );

  // 4. Invalid credentials & disabled staff account
  await assert.rejects(
    () => authenticateStaffWithIdToken("wrong-id-token", deps),
    (err) => err instanceof StaffAuthError && err.statusCode === 401,
  );
  await assert.rejects(
    () => authenticateStaffWithIdToken("id-disabled", deps),
    (err) =>
      err instanceof StaffAuthError &&
      err.statusCode === 403 &&
      err.code === "STAFF_INACTIVE",
  );

  // 5. Cross-restaurant & cross-branch isolation
  assert.throws(
    () =>
      assertStaffAuthorized(recLogin.user, {
        allowedRoles: ["reception", "admin"],
        restaurantId: "other-restro",
        branchId: "main",
      }),
    (err) => err instanceof StaffAuthError && err.statusCode === 403,
  );
  assert.throws(
    () =>
      assertStaffAuthorized(recLogin.user, {
        allowedRoles: ["reception", "admin"],
        restaurantId: "restro",
        branchId: "branch-2",
      }),
    (err) => err instanceof StaffAuthError && err.statusCode === 403,
  );
});

test("CSRF origin guard rejects cross-site mutations and allows same-origin requests", () => {
  const crossOriginReq = new Request("http://localhost:3000/api/admin/tables", {
    method: "POST",
    headers: {
      host: "localhost:3000",
      origin: "https://evil.example",
    },
  });
  const blocked = verifySameOrigin(crossOriginReq);
  assert.ok(blocked);
  assert.equal(blocked.status, 403);

  const secFetchCrossSite = new Request(
    "http://localhost:3000/api/auth/logout",
    {
      method: "POST",
      headers: {
        host: "localhost:3000",
        "sec-fetch-site": "cross-site",
      },
    },
  );
  const blockedFetch = verifySameOrigin(secFetchCrossSite);
  assert.ok(blockedFetch);
  assert.equal(blockedFetch.status, 403);

  const sameOriginReq = new Request("http://localhost:3000/api/auth/login", {
    method: "POST",
    headers: {
      host: "localhost:3000",
      origin: "http://localhost:3000",
      "sec-fetch-site": "same-origin",
    },
  });
  assert.equal(verifySameOrigin(sameOriginReq), null);
});

test("Customer QR session issuance, reuse, isolation, and customerAccessVersion rotation revocation", async () => {
  const table: QrTableLookupRecord = {
    id: "t-5",
    number: "Table 5",
    floorId: "main-dining",
    qrCodeId: "qr-public-t5",
    isActive: true,
    activeSessionId: "sess-5",
  };
  const session: ActiveTableSessionRecord = {
    id: "sess-5",
    restaurantId: "restro",
    branchId: "main",
    tableIds: ["t-5"],
    status: "active",
    customerAccessVersion: 1,
  };

  const deps: CustomerSessionStoreDeps = {
    async findTableByQrCode(_r, _b, qr) {
      return qr === "qr-public-t5" ? table : null;
    },
    async getTableSession(_r, _b, id) {
      return id === "sess-5" ? session : null;
    },
  };

  const issued = await authenticateCustomerQr(
    { qrCodeId: "qr-public-t5", restaurantId: "restro", branchId: "main" },
    deps,
    TEST_SECRET,
    1_700_000_000_000,
  );

  // Reuse within active session succeeds
  const verified1 = await verifyActiveCustomerSession(
    issued.token,
    deps,
    TEST_SECRET,
    1_700_000_010_000,
  );
  assert.equal(verified1.tableId, "t-5");

  // Cannot access another table's session
  assert.throws(
    () =>
      assertCustomerResourceAccess(verified1, {
        restaurantId: "restro",
        branchId: "main",
        sessionId: "sess-other",
      }),
    (err) => err instanceof CustomerAuthError && err.statusCode === 403,
  );

  // Rotating customerAccessVersion immediately revokes existing cookie
  session.customerAccessVersion = 2;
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

test("Protected staff pages defer session verification to request time via connection() and ProtectedPageGate", () => {
  const guardSource = readFileSync(
    path.join(process.cwd(), "src/lib/auth/server-page-guard.ts"),
    "utf8",
  );
  assert.ok(guardSource.includes('from "next/server"'));
  const connIdx = guardSource.indexOf("await connection()");
  const cookiesIdx = guardSource.indexOf("await cookies()");
  assert.ok(
    connIdx !== -1,
    "Expected await connection() in server-page-guard.ts",
  );
  assert.ok(
    connIdx < cookiesIdx,
    "Expected await connection() before await cookies()",
  );

  const gateSource = readFileSync(
    path.join(process.cwd(), "src/components/auth/protected-page-gate.tsx"),
    "utf8",
  );
  assert.ok(gateSource.includes("<Suspense"));
  assert.ok(gateSource.includes("requirePageRole"));

  const protectedPages = [
    "src/app/admin/page.tsx",
    "src/app/admin/tables/page.tsx",
    "src/app/admin/menu/page.tsx",
    "src/app/admin/staff/page.tsx",
    "src/app/admin/staff/[staffId]/page.tsx",
    "src/app/reception/page.tsx",
    "src/app/kitchen/page.tsx",
  ];
  for (const rel of protectedPages) {
    const src = readFileSync(path.join(process.cwd(), rel), "utf8");
    assert.ok(
      src.includes("ProtectedPageGate"),
      `Expected ${rel} to wrap content in ProtectedPageGate`,
    );
  }
});
