import { NextResponse } from "next/server";
import { getFirebaseAdminEnv } from "@/lib/firebase/env";
import { MiseRepositories, RepositoryError } from "@/lib/firestore/repositories";
import {
  CashfreeWebhookError,
  getCashfreeConfig,
  processVerifiedCashfreeWebhook,
} from "@/lib/payments/cashfree";

export async function POST(request: Request) {
  const { webhookSecret: secret } = getCashfreeConfig();

  if (!secret) {
    return NextResponse.json(
      { error: "Cashfree webhook secret is not configured." },
      { status: 503 },
    );
  }

  try {
    const rawBody = await request.text();
    const timestamp = request.headers.get("x-webhook-timestamp");
    const signature = request.headers.get("x-webhook-signature");

    const repos = new MiseRepositories();
    const adminEnv = getFirebaseAdminEnv();
    const scope = {
      restaurantId: adminEnv.defaultRestaurantId,
      branchId: adminEnv.defaultBranchId,
    };

    const { bill, payment } = await processVerifiedCashfreeWebhook({
      scope,
      rawBody,
      timestamp,
      signature,
      secret,
      repos,
    });

    if (bill.status === "paid" && bill.sessionId) {
      try {
        await repos.closeSessionAndInvalidateCustomer(
          scope,
          bill.sessionId,
          Date.now(),
          { staffId: "SYSTEM_WEBHOOK", role: "admin" },
        );
      } catch (err) {
        // Ignore if session is already closed
        if (
          !(
            err instanceof RepositoryError &&
            err.code === "SESSION_ALREADY_CLOSED"
          )
        ) {
          throw err;
        }
      }
    }

    return NextResponse.json({
      received: true,
      billId: bill.id,
      billStatus: bill.status,
      paymentId: payment.id,
      paymentStatus: payment.status,
    });
  } catch (err) {
    if (err instanceof CashfreeWebhookError) {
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
    console.error("[api/payments/cashfree/webhook] POST failed:", err);
    return NextResponse.json(
      { error: "Unable to process webhook." },
      { status: 500 },
    );
  }
}
