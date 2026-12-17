import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  STAFF_SESSION_COOKIE_NAME,
  verifyStaffSessionCookie,
} from "@/lib/auth/staff-auth";
import { isFirebaseAdminConfigured } from "@/lib/firebase/env";

export async function GET() {
  const cookieStore = await cookies();
  if (!isFirebaseAdminConfigured()) {
    return NextResponse.json({ authenticated: false, user: null });
  }

  const sessionCookie = cookieStore.get(STAFF_SESSION_COOKIE_NAME)?.value;
  const user = await verifyStaffSessionCookie(sessionCookie);

  if (!user) {
    return NextResponse.json({ authenticated: false, user: null });
  }

  return NextResponse.json({
    authenticated: true,
    user,
  });
}
