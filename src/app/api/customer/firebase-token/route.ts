import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  CUSTOMER_SESSION_COOKIE_NAME,
  CustomerAuthError,
  verifyActiveCustomerSession,
} from "@/lib/auth/customer-session";
import { getAdminAuth } from "@/lib/firebase/admin";
import { isFirebaseAdminConfigured } from "@/lib/firebase/env";

export async function GET() {
  if (!isFirebaseAdminConfigured()) {
    return NextResponse.json(
      { error: "Firebase Admin is not configured." },
      { status: 503 },
    );
  }

  const cookieStore = await cookies();
  const sessionCookie = cookieStore.get(CUSTOMER_SESSION_COOKIE_NAME)?.value;

  try {
    const session = await verifyActiveCustomerSession(sessionCookie);
    const token = await getAdminAuth().createCustomToken(
      `customer:${session.sessionId}`,
      {
        role: "customer",
        restaurantId: session.restaurantId,
        branchId: session.branchId,
        sessionId: session.sessionId,
        tableId: session.tableId,
        customerAccessVersion: session.customerAccessVersion,
      },
    );

    return NextResponse.json({
      token,
      restaurantId: session.restaurantId,
      branchId: session.branchId,
      sessionId: session.sessionId,
      tableId: session.tableId,
      customerAccessVersion: session.customerAccessVersion,
    });
  } catch (err) {
    if (err instanceof CustomerAuthError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.statusCode },
      );
    }
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
}
