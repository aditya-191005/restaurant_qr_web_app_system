import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { isFirebaseAdminConfigured } from "../firebase/env";
import type { StaffRole } from "../reception/types";
import {
  STAFF_SESSION_COOKIE_NAME,
  verifyStaffSessionCookie,
  type AuthenticatedStaffSession,
} from "./staff-auth";

export function getDefaultDashboardForRole(role: StaffRole): string {
  switch (role) {
    case "admin":
      return "/admin";
    case "reception":
      return "/reception";
    case "kitchen":
      return "/kitchen";
  }
}

export async function getOptionalPageSession(): Promise<AuthenticatedStaffSession | null> {
  await connection();
  const cookieStore = await cookies();
  if (!isFirebaseAdminConfigured()) {
    return null;
  }
  const sessionCookie = cookieStore.get(STAFF_SESSION_COOKIE_NAME)?.value;
  return verifyStaffSessionCookie(sessionCookie);
}

/**
 * Server-side route protection for App Router pages.
 * Redirects unauthenticated/expired sessions to `/` and wrong-role users to their own dashboard.
 */
export async function requirePageRole(
  allowedRoles: readonly StaffRole[],
): Promise<AuthenticatedStaffSession> {
  const session = await getOptionalPageSession();
  if (!session) {
    redirect("/");
  }

  if (!allowedRoles.includes(session.role)) {
    redirect(getDefaultDashboardForRole(session.role));
  }

  return session;
}
