import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import {
  MiseRepositories,
  type TenantScope,
} from "../firestore/repositories.ts";

export const WEBHOOK_MAX_AGE_MS = 5 * 60 * 1000; // 5 minutes replay window

export class CashfreeWebhookError extends Error {
  public readonly statusCode: 400 | 401;
  public readonly code: string;

  constructor(statusCode: 400 | 401, code: string, message: string) {
    super(message);
    this.name = "CashfreeWebhookError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function computeCashfreeSignature(
  timestamp: string,
  rawBody: string,
  secret: string,
): string {
  return createHmac("sha256", secret)
    .update(`${timestamp}${rawBody}`, "utf8")
    .digest("base64");
}

export function verifyCashfreeWebhookSignature(input: {
  rawBody: string;
  timestamp: string | null | undefined;
  signature: string | null | undefined;
  secret: string;
  nowMs?: number;
}): { timestampMs: number } {
  const { rawBody, timestamp, signature, secret } = input;
  const nowMs = input.nowMs ?? Date.now();

  if (!timestamp || !signature || !secret) {
    throw new CashfreeWebhookError(
      401,
      "INVALID_WEBHOOK_SIGNATURE",
      "Missing Cashfree webhook signature headers.",
    );
  }

  const parsedTs = Number(timestamp);
  if (!Number.isFinite(parsedTs) || parsedTs <= 0) {
    throw new CashfreeWebhookError(
      401,
      "INVALID_WEBHOOK_TIMESTAMP",
      "Invalid Cashfree webhook timestamp.",
    );
  }

  // Cashfree sends ms (or seconds if < 1e12); normalize to ms
  const timestampMs = parsedTs < 1e12 ? parsedTs * 1000 : parsedTs;
  if (Math.abs(nowMs - timestampMs) > WEBHOOK_MAX_AGE_MS) {
    throw new CashfreeWebhookError(
      401,
      "STALE_WEBHOOK_TIMESTAMP",
      "Cashfree webhook timestamp outside allowed replay window.",
    );
  }

  const expected = computeCashfreeSignature(timestamp, rawBody, secret);
  const sigBuf = Buffer.from(signature, "utf8");
  const expBuf = Buffer.from(expected, "utf8");

  if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
    throw new CashfreeWebhookError(
      401,
      "INVALID_WEBHOOK_SIGNATURE",
      "Cashfree webhook signature verification failed.",
    );
  }

  return { timestampMs };
}

export const cashfreeWebhookPayloadSchema = z.object({
  eventType: z.enum(["PAYMENT_SUCCESS_WEBHOOK", "PAYMENT_FAILED_WEBHOOK"]),
  billId: z.string().min(1),
  paymentId: z.string().min(1),
  idempotencyKey: z.string().min(8),
  providerReference: z.string().min(1),
  amountPaise: z.number().int().positive(),
  method: z.enum(["card", "cash", "upi"]),
});

export async function processVerifiedCashfreeWebhook(input: {
  scope: TenantScope;
  rawBody: string;
  timestamp: string | null | undefined;
  signature: string | null | undefined;
  secret: string;
  repos: MiseRepositories;
  nowMs?: number;
}) {
  const nowMs = input.nowMs ?? Date.now();
  const { timestampMs } = verifyCashfreeWebhookSignature({
    rawBody: input.rawBody,
    timestamp: input.timestamp,
    signature: input.signature,
    secret: input.secret,
    nowMs,
  });

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(input.rawBody);
  } catch {
    throw new CashfreeWebhookError(
      400,
      "INVALID_WEBHOOK_JSON",
      "Malformed webhook JSON payload.",
    );
  }

  const event = cashfreeWebhookPayloadSchema.safeParse(parsedJson);
  if (!event.success) {
    throw new CashfreeWebhookError(
      400,
      "INVALID_WEBHOOK_PAYLOAD",
      event.error.issues[0]?.message ?? "Invalid Cashfree webhook payload.",
    );
  }

  const paymentStatus =
    event.data.eventType === "PAYMENT_SUCCESS_WEBHOOK" ? "succeeded" : "failed";

  return input.repos.recordIdempotentPaymentTransaction(
    input.scope,
    {
      billId: event.data.billId,
      paymentId: event.data.paymentId,
      idempotencyKey: event.data.idempotencyKey,
      providerReference: event.data.providerReference,
      method: event.data.method,
      processedByStaffId: "SYSTEM_WEBHOOK",
      amountPaise: event.data.amountPaise,
      paymentStatus,
      verification: {
        kind: "cashfree_webhook_verified",
        providerReference: event.data.providerReference,
        signatureTimestampMs: timestampMs,
      },
    },
    nowMs,
  );
}
