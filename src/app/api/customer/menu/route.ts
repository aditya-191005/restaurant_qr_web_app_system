import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  CUSTOMER_SESSION_COOKIE_NAME,
  CustomerAuthError,
  verifyActiveCustomerSession,
} from "@/lib/auth/customer-session";
import { isFirebaseAdminConfigured } from "@/lib/firebase/env";
import {
  MiseRepositories,
  RepositoryError,
} from "@/lib/firestore/repositories";

export async function GET() {
  if (!isFirebaseAdminConfigured()) {
    return NextResponse.json(
      { error: "Firebase backend is not configured on this server." },
      { status: 503 },
    );
  }

  try {
    const cookieStore = await cookies();
    const token = cookieStore.get(CUSTOMER_SESSION_COOKIE_NAME)?.value;
    const session = await verifyActiveCustomerSession(token);

    const repos = new MiseRepositories();
    const snapshot = await repos.getCustomerMenuAndSessionSnapshot(
      { restaurantId: session.restaurantId, branchId: session.branchId },
      { tableId: session.tableId, sessionId: session.sessionId },
    );

    return NextResponse.json(snapshot);
  } catch (err) {
    if (err instanceof CustomerAuthError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.statusCode },
      );
    }
    if (err instanceof RepositoryError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.statusCode },
      );
    }
    return NextResponse.json(
      { error: "Unable to load customer menu." },
      { status: 500 },
    );
  }
}
