import { z } from "zod";
import {
  getAdminAuth,
  getAdminDb,
  staffCollectionPath,
} from "../firebase/admin.ts";
import type { StaffRole } from "../reception/types.ts";

export const STAFF_SESSION_COOKIE_NAME = "__session";
export const STAFF_SESSION_DURATION_MS = 1000 * 60 * 60 * 12; // 12 hours

export const staffRoleSchema = z.enum(["admin", "reception", "kitchen"]);

export interface AuthenticatedStaffSession {
  uid: string;
  staffId: string;
  name: string;
  email: string;
  role: StaffRole;
  status: "active";
  restaurantId: string;
  branchId: string;
}

export interface StaffFirestoreRecord {
  id: string;
  staffId: string;
  authUid: string;
  name: string;
  email: string;
  role: StaffRole;
  status: "active" | "inactive";
  restaurantId: string;
  branchId: string;
  createdAt: number;
  updatedAt: number;
}

export interface DecodedStaffToken {
  uid: string;
  email?: string;
  restaurantId?: unknown;
  branchId?: unknown;
  role?: unknown;
  staffId?: unknown;
}

export interface StaffAuthAdapter {
  verifyIdToken(
    idToken: string,
    checkRevoked: boolean,
  ): Promise<DecodedStaffToken>;
  createSessionCookie(
    idToken: string,
    options: { expiresIn: number },
  ): Promise<string>;
  verifySessionCookie(
    sessionCookie: string,
    checkRevoked: boolean,
  ): Promise<DecodedStaffToken>;
  revokeRefreshTokens(uid: string): Promise<void>;
}

export interface StaffProfileReader {
  getStaffProfile(
    restaurantId: string,
    branchId: string,
    staffId: string,
  ): Promise<StaffFirestoreRecord | null>;
}

export interface StaffAuthDeps {
  auth: StaffAuthAdapter;
  profiles: StaffProfileReader;
}

export class StaffAuthError extends Error {
  public readonly statusCode: 401 | 403;
  public readonly code: string;

  constructor(statusCode: 401 | 403, code: string, message: string) {
    super(message);
    this.name = "StaffAuthError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function createFirebaseStaffAuthDeps(): StaffAuthDeps {
  const adminAuth = getAdminAuth();
  const db = getAdminDb();

  return {
    auth: {
      verifyIdToken: (token, checkRevoked) =>
        adminAuth.verifyIdToken(token, checkRevoked),
      createSessionCookie: (token, options) =>
        adminAuth.createSessionCookie(token, options),
      verifySessionCookie: (cookie, checkRevoked) =>
        adminAuth.verifySessionCookie(cookie, checkRevoked),
      revokeRefreshTokens: (uid) => adminAuth.revokeRefreshTokens(uid),
    },
    profiles: {
      async getStaffProfile(restaurantId, branchId, staffId) {
        const snap = await db
          .collection(staffCollectionPath(restaurantId, branchId))
          .doc(staffId)
          .get();
        if (!snap.exists) return null;
        return snap.data() as StaffFirestoreRecord;
      },
    },
  };
}

async function validateDecodedTokenAgainstProfile(
  decoded: DecodedStaffToken,
  profiles: StaffProfileReader,
): Promise<AuthenticatedStaffSession> {
  const roleParsed = staffRoleSchema.safeParse(decoded.role);
  const restaurantId =
    typeof decoded.restaurantId === "string" ? decoded.restaurantId.trim() : "";
  const branchId =
    typeof decoded.branchId === "string" ? decoded.branchId.trim() : "";
  const staffId =
    typeof decoded.staffId === "string"
      ? decoded.staffId.trim().toUpperCase()
      : "";

  if (!roleParsed.success || !restaurantId || !branchId || !staffId) {
    throw new StaffAuthError(
      403,
      "MISSING_STAFF_CLAIMS",
      "Account is not provisioned with valid restaurant staff claims.",
    );
  }

  const profile = await profiles.getStaffProfile(
    restaurantId,
    branchId,
    staffId,
  );
  if (!profile) {
    throw new StaffAuthError(
      401,
      "STAFF_NOT_FOUND",
      "Staff profile was not found in this branch.",
    );
  }

  if (profile.status !== "active") {
    throw new StaffAuthError(
      403,
      "STAFF_INACTIVE",
      "This staff account is inactive. Contact an administrator.",
    );
  }

  if (profile.authUid !== decoded.uid) {
    throw new StaffAuthError(
      403,
      "UID_MISMATCH",
      "Authentication identity does not match the staff profile.",
    );
  }

  if (
    profile.role !== roleParsed.data ||
    profile.restaurantId !== restaurantId ||
    profile.branchId !== branchId
  ) {
    throw new StaffAuthError(
      403,
      "SCOPE_MISMATCH",
      "Staff role or branch assignment does not match session claims.",
    );
  }

  return {
    uid: decoded.uid,
    staffId: profile.staffId,
    name: profile.name,
    email: profile.email,
    role: profile.role,
    status: "active",
    restaurantId: profile.restaurantId,
    branchId: profile.branchId,
  };
}

export async function authenticateStaffWithIdToken(
  idToken: string,
  deps: StaffAuthDeps = createFirebaseStaffAuthDeps(),
): Promise<{ sessionCookie: string; user: AuthenticatedStaffSession }> {
  if (!idToken || typeof idToken !== "string") {
    throw new StaffAuthError(401, "INVALID_TOKEN", "ID token is required.");
  }

  let decoded: DecodedStaffToken;
  try {
    decoded = await deps.auth.verifyIdToken(idToken, true);
  } catch {
    throw new StaffAuthError(
      401,
      "INVALID_TOKEN",
      "Invalid or expired authentication token.",
    );
  }

  const user = await validateDecodedTokenAgainstProfile(decoded, deps.profiles);
  const sessionCookie = await deps.auth.createSessionCookie(idToken, {
    expiresIn: STAFF_SESSION_DURATION_MS,
  });

  return { sessionCookie, user };
}

export async function verifyStaffSessionCookie(
  sessionCookie: string | undefined,
  deps: StaffAuthDeps = createFirebaseStaffAuthDeps(),
): Promise<AuthenticatedStaffSession | null> {
  if (!sessionCookie) return null;

  try {
    const decoded = await deps.auth.verifySessionCookie(sessionCookie, true);
    return await validateDecodedTokenAgainstProfile(decoded, deps.profiles);
  } catch {
    return null;
  }
}

export function assertStaffAuthorized(
  session: AuthenticatedStaffSession,
  options: {
    allowedRoles: readonly StaffRole[];
    restaurantId?: string;
    branchId?: string;
  },
): void {
  if (!options.allowedRoles.includes(session.role)) {
    throw new StaffAuthError(
      403,
      "FORBIDDEN_ROLE",
      "Your staff role does not have permission for this resource.",
    );
  }

  if (options.restaurantId && session.restaurantId !== options.restaurantId) {
    throw new StaffAuthError(
      403,
      "CROSS_RESTAURANT_FORBIDDEN",
      "Cross-restaurant access is prohibited.",
    );
  }

  if (options.branchId && session.branchId !== options.branchId) {
    throw new StaffAuthError(
      403,
      "CROSS_BRANCH_FORBIDDEN",
      "Cross-branch access is prohibited.",
    );
  }
}

export async function exchangeEmailPasswordForIdToken(
  email: string,
  password: string,
  apiKey: string,
  authEmulatorHost?: string,
): Promise<string> {
  const endpoint = authEmulatorHost
    ? `http://${authEmulatorHost}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(apiKey)}`
    : `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(apiKey)}`;

  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: email.trim().toLowerCase(),
      password,
      returnSecureToken: true,
    }),
  });

  const data = (await res.json()) as {
    idToken?: string;
    error?: { message?: string };
  };

  if (!res.ok || !data.idToken) {
    const code = data.error?.message ?? "";
    if (code.includes("TOO_MANY_ATTEMPTS_TRY_LATER")) {
      throw new StaffAuthError(
        403,
        "TOO_MANY_ATTEMPTS",
        "Too many failed attempts. Please try again later.",
      );
    }
    if (code.includes("USER_DISABLED")) {
      throw new StaffAuthError(
        403,
        "USER_DISABLED",
        "This staff account has been disabled.",
      );
    }
    throw new StaffAuthError(
      401,
      "INVALID_CREDENTIALS",
      "Invalid email or password.",
    );
  }

  return data.idToken;
}
