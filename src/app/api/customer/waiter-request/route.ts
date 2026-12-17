import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { verifySameOrigin } from "@/lib/auth/csrf";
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

/**
 * Customer-originated staff assistance request endpoint.
 * Requires a verified, active mise_customer_session cookie; never trusts browser-supplied tableId.
 */
export async function POST(request: Request) {
  const csrfError = verifySameOrigin(request);
  if (csrfError) return csrfError;

  if (!isFirebaseAdminConfigured()) {
    return NextResponse.json(
      { error: "Firebase backend is not configured on this server." },
      { status: 503 },
    );
  }

  try {
    const cookieStore = await cookies();
    const token = cookieStore.get(CUSTOMER_SESSION_COOKIE_NAME)?.value;
    const customerSession = await verifyActiveCustomerSession(token);

    const repos = new MiseRepositories();
    const session = await repos.requestCustomerAssistanceTransaction(
      {
        restaurantId: customerSession.restaurantId,
        branchId: customerSession.branchId,
      },
      {
        tableId: customerSession.tableId,
        sessionId: customerSession.sessionId,
      },
    );

    return NextResponse.json({
      ok: true,
      assistanceStatus: session.assistanceStatus,
    });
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
      { error: "Unable to submit assistance request." },
      { status: 500 },
    );
  }
}
