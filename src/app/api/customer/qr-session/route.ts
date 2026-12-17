import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";
import { verifySameOrigin } from "@/lib/auth/csrf";
import {
  authenticateCustomerQr,
  CUSTOMER_SESSION_COOKIE_NAME,
  CUSTOMER_SESSION_TTL_SECONDS,
  CustomerAuthError,
  verifyActiveCustomerSession,
} from "@/lib/auth/customer-session";
import { isFirebaseAdminConfigured } from "@/lib/firebase/env";

const qrSessionRequestSchema = z.object({
  qrCodeId: z.string().min(1, "qrCodeId is required"),
  restaurantId: z.string().min(1).optional(),
  branchId: z.string().min(1).optional(),
});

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
    const rawBody: unknown = await request.json();
    const parsed = qrSessionRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid QR payload." },
        { status: 400 },
      );
    }

    const result = await authenticateCustomerQr(parsed.data);
    const response = NextResponse.json({
      authenticated: true,
      tableNumber: result.tableNumber,
      sessionId: result.session.sessionId,
      tableId: result.session.tableId,
    });

    response.cookies.set(CUSTOMER_SESSION_COOKIE_NAME, result.token, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: CUSTOMER_SESSION_TTL_SECONDS,
    });

    return response;
  } catch (err) {
    if (err instanceof CustomerAuthError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.statusCode },
      );
    }
    return NextResponse.json(
      { error: "Unable to validate table QR session." },
      { status: 500 },
    );
  }
}

export async function GET() {
  if (!isFirebaseAdminConfigured()) {
    return NextResponse.json({ authenticated: false, session: null });
  }

  try {
    const cookieStore = await cookies();
    const token = cookieStore.get(CUSTOMER_SESSION_COOKIE_NAME)?.value;
    const session = await verifyActiveCustomerSession(token);
    return NextResponse.json({
      authenticated: true,
      session: {
        tableId: session.tableId,
        sessionId: session.sessionId,
        restaurantId: session.restaurantId,
        branchId: session.branchId,
      },
    });
  } catch {
    return NextResponse.json({ authenticated: false, session: null });
  }
}

export async function DELETE(request: Request) {
  const csrfError = verifySameOrigin(request);
  if (csrfError) return csrfError;

  const response = NextResponse.json({ ok: true });
  response.cookies.set(CUSTOMER_SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
  return response;
}
