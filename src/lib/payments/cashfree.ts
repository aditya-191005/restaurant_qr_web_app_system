import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import {
  MiseRepositories,
  type TenantScope,
} from "../firestore/repositories.ts";

export const WEBHOOK_MAX_AGE_MS = 5 * 60 * 1000; // 5 minutes replay window
const CASHFREE_API_VERSION = "2023-08-01";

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

export class CashfreeGatewayError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = "CashfreeGatewayError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function getCashfreeConfig() {
  const appId = process.env.CASHFREE_APP_ID?.trim() || "";
  const secretKey = process.env.CASHFREE_SECRET_KEY?.trim() || "";
  const webhookSecret =
    process.env.CASHFREE_WEBHOOK_SECRET?.trim() || secretKey;
  const env =
    process.env.CASHFREE_ENV?.trim().toLowerCase() === "production"
      ? "production"
      : "sandbox";
  const baseUrl =
    env === "production"
      ? "https://api.cashfree.com/pg"
      : "https://sandbox.cashfree.com/pg";

  return {
    appId,
    secretKey,
    webhookSecret,
    env,
    baseUrl,
    isConfigured: Boolean(appId && secretKey),
  };
}

export async function createCashfreePaymentLink(input: {
  paymentId: string;
  billId: string;
  sessionId: string;
  amountPaise: number;
  idempotencyKey: string;
  customerPhone: string;
  notifyUrl?: string;
  expiresAtMs: number;
}): Promise<{
  cfLinkId: string;
  linkUrl: string;
  linkQrcode?: string;
  linkStatus: string;
}> {
  const cfg = getCashfreeConfig();
  if (!cfg.isConfigured) {
    throw new CashfreeGatewayError(
      503,
      "CASHFREE_NOT_CONFIGURED",
      "Cashfree payment gateway is not configured on this server.",
    );
  }

  const amountRupees = Number((input.amountPaise / 100).toFixed(2));
  const payload: Record<string, unknown> = {
    link_id: input.paymentId,
    link_amount: amountRupees,
    link_currency: "INR",
    link_purpose: `Restaurant Bill ${input.billId}`,
    link_expiry_time: new Date(input.expiresAtMs).toISOString(),
    link_notify: {
      send_sms: false,
      send_email: false,
    },
    customer_details: {
      customer_phone: input.customerPhone,
    },
    link_notes: {
      billId: input.billId,
      paymentId: input.paymentId,
      idempotencyKey: input.idempotencyKey,
      sessionId: input.sessionId,
    },
  };

  if (input.notifyUrl) {
    payload.link_meta = { notify_url: input.notifyUrl };
  }

  let res: Response;
  try {
    res = await fetch(`${cfg.baseUrl}/links`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-client-id": cfg.appId,
        "x-client-secret": cfg.secretKey,
        "x-api-version": CASHFREE_API_VERSION,
        "x-idempotency-key": input.idempotencyKey,
      },
      body: JSON.stringify(payload),
    });
  } catch (err) {
    throw new CashfreeGatewayError(
      502,
      "CASHFREE_UNREACHABLE",
      err instanceof Error ? err.message : "Unable to reach Cashfree gateway.",
    );
  }

  const data = (await res.json().catch(() => ({}))) as {
    cf_link_id?: string | number;
    link_url?: string;
    link_qrcode?: string;
    link_status?: string;
    message?: string;
  };

  if (!res.ok || !data.link_url) {
    throw new CashfreeGatewayError(
      res.status >= 400 && res.status < 500 ? 400 : 502,
      "CASHFREE_LINK_FAILED",
      data.message || "Cashfree refused to create payment link.",
    );
  }

  return {
    cfLinkId: String(data.cf_link_id ?? input.paymentId),
    linkUrl: data.link_url,
    linkQrcode: data.link_qrcode,
    linkStatus: data.link_status ?? "ACTIVE",
  };
}

export async function fetchCashfreePaymentLinkStatus(linkId: string): Promise<{
  cfLinkId: string;
  linkStatus: "ACTIVE" | "PAID" | "EXPIRED" | "CANCELLED" | "PARTIALLY_PAID";
  mappedStatus: "pending" | "succeeded" | "expired";
  linkAmountPaidPaise: number;
}> {
  const cfg = getCashfreeConfig();
  if (!cfg.isConfigured) {
    throw new CashfreeGatewayError(
      503,
      "CASHFREE_NOT_CONFIGURED",
      "Cashfree payment gateway is not configured on this server.",
    );
  }

  let res: Response;
  try {
    res = await fetch(
      `${cfg.baseUrl}/links/${encodeURIComponent(linkId)}`,
      {
        method: "GET",
        headers: {
          "x-client-id": cfg.appId,
          "x-client-secret": cfg.secretKey,
          "x-api-version": CASHFREE_API_VERSION,
        },
        cache: "no-store",
      },
    );
  } catch (err) {
    throw new CashfreeGatewayError(
      502,
      "CASHFREE_UNREACHABLE",
      err instanceof Error ? err.message : "Unable to verify payment with Cashfree.",
    );
  }

  const data = (await res.json().catch(() => ({}))) as {
    cf_link_id?: string | number;
    link_status?: string;
    link_amount_paid?: number;
    message?: string;
  };

  if (!res.ok || !data.link_status) {
    throw new CashfreeGatewayError(
      res.status >= 400 && res.status < 500 ? res.status : 502,
      "CASHFREE_VERIFY_FAILED",
      data.message || "Unable to fetch payment link status from Cashfree.",
    );
  }

  const statusUpper = data.link_status.toUpperCase();
  const mappedStatus: "pending" | "succeeded" | "expired" =
    statusUpper === "PAID"
      ? "succeeded"
      : statusUpper === "EXPIRED" || statusUpper === "CANCELLED"
        ? "expired"
        : "pending";

  return {
    cfLinkId: String(data.cf_link_id ?? linkId),
    linkStatus: statusUpper as
      | "ACTIVE"
      | "PAID"
      | "EXPIRED"
      | "CANCELLED"
      | "PARTIALLY_PAID",
    mappedStatus,
    linkAmountPaidPaise: Math.round((Number(data.link_amount_paid) || 0) * 100),
  };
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

const cashfreeLiveLinkWebhookSchema = z.object({
  type: z.literal("PAYMENT_LINK_EVENT"),
  data: z.object({
    link_id: z.string().min(1),
    cf_link_id: z.union([z.string(), z.number()]).optional(),
    link_status: z.string().min(1),
    link_amount: z.number().positive(),
    link_amount_paid: z.number().nonnegative().optional(),
    link_notes: z
      .object({
        billId: z.string().min(1),
        paymentId: z.string().min(1).optional(),
        idempotencyKey: z.string().min(8),
      })
      .optional(),
  }),
});

const cashfreeLiveOrderWebhookSchema = z.object({
  type: z.enum([
    "PAYMENT_SUCCESS_WEBHOOK",
    "PAYMENT_FAILED_WEBHOOK",
    "PAYMENT_USER_DROPPED_WEBHOOK",
  ]),
  data: z.object({
    order: z.object({
      order_id: z.string().min(1),
      order_amount: z.number().positive(),
      order_tags: z
        .object({
          billId: z.string().min(1),
          paymentId: z.string().min(1).optional(),
          idempotencyKey: z.string().min(8),
        })
        .optional(),
    }),
    payment: z.object({
      cf_payment_id: z.union([z.string(), z.number()]),
      payment_status: z.string().min(1),
      payment_amount: z.number().positive(),
      payment_group: z.string().optional(),
    }),
  }),
});

function normalizeWebhookEvent(parsedJson: unknown): {
  billId: string;
  paymentId: string;
  idempotencyKey: string;
  providerReference: string;
  amountPaise: number;
  method: "card" | "cash" | "upi";
  paymentStatus: "succeeded" | "failed" | "expired" | "pending";
} {
  const legacy = cashfreeWebhookPayloadSchema.safeParse(parsedJson);
  if (legacy.success) {
    return {
      billId: legacy.data.billId,
      paymentId: legacy.data.paymentId,
      idempotencyKey: legacy.data.idempotencyKey,
      providerReference: legacy.data.providerReference,
      amountPaise: legacy.data.amountPaise,
      method: legacy.data.method,
      paymentStatus:
        legacy.data.eventType === "PAYMENT_SUCCESS_WEBHOOK"
          ? "succeeded"
          : "failed",
    };
  }

  const linkEvent = cashfreeLiveLinkWebhookSchema.safeParse(parsedJson);
  if (linkEvent.success) {
    const d = linkEvent.data.data;
    const notes = d.link_notes;
    if (!notes) {
      throw new CashfreeWebhookError(
        400,
        "INVALID_WEBHOOK_PAYLOAD",
        "Missing link_notes metadata on Cashfree payment link webhook.",
      );
    }
    const statusUpper = d.link_status.toUpperCase();
    const paymentStatus: "succeeded" | "failed" | "expired" | "pending" =
      statusUpper === "PAID"
        ? "succeeded"
        : statusUpper === "EXPIRED" || statusUpper === "CANCELLED"
          ? "expired"
          : statusUpper === "FAILED"
            ? "failed"
            : "pending";
    const paidRupees =
      paymentStatus === "succeeded" && d.link_amount_paid
        ? d.link_amount_paid
        : d.link_amount;
    return {
      billId: notes.billId,
      paymentId: notes.paymentId ?? d.link_id,
      idempotencyKey: notes.idempotencyKey,
      providerReference: String(d.cf_link_id ?? d.link_id),
      amountPaise: Math.round(paidRupees * 100),
      method: "upi",
      paymentStatus,
    };
  }

  const orderEvent = cashfreeLiveOrderWebhookSchema.safeParse(parsedJson);
  if (orderEvent.success) {
    const d = orderEvent.data.data;
    const tags = d.order.order_tags;
    if (!tags) {
      throw new CashfreeWebhookError(
        400,
        "INVALID_WEBHOOK_PAYLOAD",
        "Missing order_tags metadata on Cashfree order webhook.",
      );
    }
    const group = (d.payment.payment_group ?? "").toLowerCase();
    const method: "card" | "cash" | "upi" = group.includes("card")
      ? "card"
      : "upi";
    const paymentStatus: "succeeded" | "failed" =
      orderEvent.data.type === "PAYMENT_SUCCESS_WEBHOOK" &&
      d.payment.payment_status.toUpperCase() === "SUCCESS"
        ? "succeeded"
        : "failed";
    return {
      billId: tags.billId,
      paymentId: tags.paymentId ?? d.order.order_id,
      idempotencyKey: tags.idempotencyKey,
      providerReference: String(d.payment.cf_payment_id),
      amountPaise: Math.round(d.payment.payment_amount * 100),
      method,
      paymentStatus,
    };
  }

  throw new CashfreeWebhookError(
    400,
    "INVALID_WEBHOOK_PAYLOAD",
    legacy.error.issues[0]?.message ?? "Invalid Cashfree webhook payload.",
  );
}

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

  const normalized = normalizeWebhookEvent(parsedJson);

  return input.repos.recordIdempotentPaymentTransaction(
    input.scope,
    {
      billId: normalized.billId,
      paymentId: normalized.paymentId,
      idempotencyKey: normalized.idempotencyKey,
      providerReference: normalized.providerReference,
      method: normalized.method,
      processedByStaffId: "SYSTEM_WEBHOOK",
      amountPaise: normalized.amountPaise,
      paymentStatus: normalized.paymentStatus,
      verification: {
        kind: "cashfree_webhook_verified",
        providerReference: normalized.providerReference,
        signatureTimestampMs: timestampMs,
      },
    },
    nowMs,
  );
}
