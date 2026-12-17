import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { isFirebaseAdminConfigured } from "../firebase/env";
import type { StaffRole } from "../reception/types";
import {
  assertStaffAuthorized,
  STAFF_SESSION_COOKIE_NAME,
  StaffAuthError,
  verifyStaffSessionCookie,
  type AuthenticatedStaffSession,
} from "./staff-auth";

export type StaffGuardResult =
  | { session: AuthenticatedStaffSession; error?: never }
  | { error: NextResponse; session?: never };

export async function requireStaffRole(
  allowedRoles: readonly StaffRole[],
  branchScope?: { restaurantId?: string; branchId?: string },
): Promise<StaffGuardResult> {
  if (!isFirebaseAdminConfigured()) {
    return {
      error: NextResponse.json(
        {
          error:
            "Firebase Authentication is not configured on this server. Set required environment variables.",
        },
        { status: 503 },
      ),
    };
  }

  const cookieStore = await cookies();
  const sessionCookie = cookieStore.get(STAFF_SESSION_COOKIE_NAME)?.value;

  if (!sessionCookie) {
    return {
      error: NextResponse.json(
        { error: "Authentication required." },
        { status: 401 },
      ),
    };
  }

  const session = await verifyStaffSessionCookie(sessionCookie);
  if (!session) {
    return {
      error: NextResponse.json(
        { error: "Session is invalid, expired, or revoked." },
        { status: 401 },
      ),
    };
  }

  try {
    assertStaffAuthorized(session, {
      allowedRoles,
      restaurantId: branchScope?.restaurantId,
      branchId: branchScope?.branchId,
    });
  } catch (err) {
    if (err instanceof StaffAuthError) {
      return {
        error: NextResponse.json(
          { error: err.message, code: err.code },
          { status: err.statusCode },
        ),
      };
    }
    return {
      error: NextResponse.json({ error: "Access denied." }, { status: 403 }),
    };
  }

  return { session };
}
