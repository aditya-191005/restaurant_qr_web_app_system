"use client";

import { signInWithCustomToken, signOut } from "firebase/auth";
import { getFirebaseClientAuth } from "./client";

export interface StaffFirebaseScope {
  restaurantId: string;
  branchId: string;
  role: "admin" | "reception" | "kitchen";
}

export interface CustomerFirebaseScope {
  restaurantId: string;
  branchId: string;
  sessionId: string;
  tableId: string;
}

let inFlightStaffSignIn: Promise<StaffFirebaseScope> | null = null;
let inFlightCustomerSignIn: Promise<CustomerFirebaseScope> | null = null;

/**
 * Development-only real-time listener diagnostics.
 * Never pass tokens, credentials, or sensitive customer/payment fields.
 */
export function logRealtimeDiag(
  scope: string,
  event: string,
  details?: Record<string, string | number | boolean | undefined>,
): void {
  if (process.env.NODE_ENV === "production") return;
  if (details) {
    console.debug(`[realtime:${scope}] ${event}`, details);
  } else {
    console.debug(`[realtime:${scope}] ${event}`);
  }
}

export async function signInStaffClient(): Promise<StaffFirebaseScope> {
  if (inFlightStaffSignIn) {
    return inFlightStaffSignIn;
  }
  inFlightStaffSignIn = (async () => {
    const res = await fetch("/api/auth/firebase-token", {
      cache: "no-store",
    });
    if (!res.ok) {
      throw new Error(`Failed to obtain staff Firebase token (${res.status}).`);
    }
    const data = (await res.json()) as {
      token: string;
      restaurantId: string;
      branchId: string;
      role: "admin" | "reception" | "kitchen";
    };
    const auth = getFirebaseClientAuth();
    const cred = await signInWithCustomToken(auth, data.token);
    const idTokenResult = await cred.user.getIdTokenResult(true);
    logRealtimeDiag("auth:staff", "signed-in", {
      uid: cred.user.uid,
      role: String(idTokenResult.claims.role ?? ""),
      restaurantId: String(idTokenResult.claims.restaurantId ?? ""),
      branchId: String(idTokenResult.claims.branchId ?? ""),
      status: String(idTokenResult.claims.status ?? ""),
    });
    return {
      restaurantId: data.restaurantId,
      branchId: data.branchId,
      role: data.role,
    };
  })().finally(() => {
    inFlightStaffSignIn = null;
  });
  return inFlightStaffSignIn;
}

export async function signInCustomerClient(): Promise<CustomerFirebaseScope> {
  if (inFlightCustomerSignIn) {
    return inFlightCustomerSignIn;
  }
  inFlightCustomerSignIn = (async () => {
    const res = await fetch("/api/customer/firebase-token", {
      cache: "no-store",
    });
    if (!res.ok) {
      throw new Error(
        `Failed to obtain customer Firebase token (${res.status}).`,
      );
    }
    const data = (await res.json()) as {
      token: string;
      restaurantId: string;
      branchId: string;
      sessionId: string;
      tableId: string;
      customerAccessVersion?: number;
    };
    const auth = getFirebaseClientAuth();
    const cred = await signInWithCustomToken(auth, data.token);
    const idTokenResult = await cred.user.getIdTokenResult(true);
    logRealtimeDiag("auth:customer", "signed-in", {
      uid: cred.user.uid,
      role: String(idTokenResult.claims.role ?? ""),
      restaurantId: String(idTokenResult.claims.restaurantId ?? ""),
      branchId: String(idTokenResult.claims.branchId ?? ""),
      sessionId: String(idTokenResult.claims.sessionId ?? ""),
      tableId: String(idTokenResult.claims.tableId ?? ""),
      customerAccessVersion:
        typeof idTokenResult.claims.customerAccessVersion === "number"
          ? idTokenResult.claims.customerAccessVersion
          : undefined,
    });
    return {
      restaurantId: data.restaurantId,
      branchId: data.branchId,
      sessionId: data.sessionId,
      tableId: data.tableId,
    };
  })().finally(() => {
    inFlightCustomerSignIn = null;
  });
  return inFlightCustomerSignIn;
}

export async function signOutFirebaseClient(): Promise<void> {
  try {
    await signOut(getFirebaseClientAuth());
  } catch {
    // Ignore client signOut errors
  }
}
