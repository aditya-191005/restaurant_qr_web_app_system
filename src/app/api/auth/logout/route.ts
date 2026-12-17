import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { verifySameOrigin } from "@/lib/auth/csrf";
import {
  STAFF_SESSION_COOKIE_NAME,
  verifyStaffSessionCookie,
} from "@/lib/auth/staff-auth";
import { getAdminAuth } from "@/lib/firebase/admin";
import { isFirebaseAdminConfigured } from "@/lib/firebase/env";

export async function POST(request: Request) {
  const csrfError = verifySameOrigin(request);
  if (csrfError) return csrfError;

  if (isFirebaseAdminConfigured()) {
    try {
      const cookieStore = await cookies();
      const sessionCookie = cookieStore.get(STAFF_SESSION_COOKIE_NAME)?.value;
      if (sessionCookie) {
        const session = await verifyStaffSessionCookie(sessionCookie);
        if (session) {
          await getAdminAuth().revokeRefreshTokens(session.uid);
        }
      }
    } catch {
      // Clear cookie even if token was already expired or revoked
    }
  }

  const response = NextResponse.json({ ok: true });
  response.cookies.set(STAFF_SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
  return response;
}
