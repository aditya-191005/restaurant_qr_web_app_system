import { NextResponse } from "next/server";
import { z } from "zod";
import { verifySameOrigin } from "@/lib/auth/csrf";
import {
  authenticateStaffWithIdToken,
  exchangeEmailPasswordForIdToken,
  STAFF_SESSION_COOKIE_NAME,
  STAFF_SESSION_DURATION_MS,
  StaffAuthError,
} from "@/lib/auth/staff-auth";
import {
  getFirebaseClientEnv,
  isFirebaseAdminConfigured,
  isFirebaseClientConfigured,
} from "@/lib/firebase/env";

const loginBodySchema = z.union([
  z.object({
    idToken: z.string().min(1),
  }),
  z.object({
    email: z.string().email("Please enter a valid email address."),
    password: z.string().min(1, "Password is required."),
  }),
]);

export async function POST(request: Request) {
  const csrfError = verifySameOrigin(request);
  if (csrfError) return csrfError;

  if (!isFirebaseAdminConfigured()) {
    return NextResponse.json(
      {
        error:
          "Firebase Authentication is not configured. Set environment variables and run npm run bootstrap:admin.",
      },
      { status: 503 },
    );
  }

  try {
    const rawBody: unknown = await request.json();
    const parsed = loginBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ??
            "Valid credentials or ID token are required.",
        },
        { status: 400 },
      );
    }

    let idToken: string;
    if ("idToken" in parsed.data) {
      idToken = parsed.data.idToken;
    } else {
      if (!isFirebaseClientConfigured()) {
        return NextResponse.json(
          {
            error:
              "Firebase client API key is not configured for password sign-in.",
          },
          { status: 503 },
        );
      }
      const clientEnv = getFirebaseClientEnv();
      idToken = await exchangeEmailPasswordForIdToken(
        parsed.data.email,
        parsed.data.password,
        clientEnv.apiKey,
        process.env.NODE_ENV !== "production"
          ? process.env.FIREBASE_AUTH_EMULATOR_HOST
          : undefined,
      );
    }

    const { sessionCookie, user } = await authenticateStaffWithIdToken(idToken);

    const response = NextResponse.json({
      authenticated: true,
      user,
    });

    response.cookies.set(STAFF_SESSION_COOKIE_NAME, sessionCookie, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: Math.floor(STAFF_SESSION_DURATION_MS / 1000),
    });

    return response;
  } catch (err) {
    if (err instanceof StaffAuthError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.statusCode },
      );
    }
    return NextResponse.json(
      { error: "Unable to process sign-in request." },
      { status: 500 },
    );
  }
}
