import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { verifySameOrigin } from "@/lib/auth/csrf";
import { requireStaffRole } from "@/lib/auth/staff-guard";
import {
  MiseRepositories,
  RepositoryError,
} from "@/lib/firestore/repositories";
import { rupeesToPaise } from "@/lib/firestore/schemas";
import {
  CashfreeGatewayError,
  createCashfreePaymentLink,
  fetchCashfreePaymentLinkStatus,
  getCashfreeConfig,
} from "@/lib/payments/cashfree";
import { loadFirestoreReceptionState } from "@/lib/reception/firestore-projection";

const actionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("seat"),
    targetType: z.enum(["table", "group"]),
    targetId: z.string().trim().min(1),
  }),
  z.object({
    action: z.literal("add-item"),
    targetType: z.enum(["table", "group"]),
    targetId: z.string().trim().min(1),
    menuItemId: z.string().trim().min(1),
    qty: z.number().int().min(1).max(50),
    specialInstructions: z.string().trim().max(240).optional(),
    allergyWarning: z.string().trim().max(240).optional(),
  }),
  z.object({
    action: z.literal("update-item-qty"),
    orderId: z.string().trim().min(1),
    itemId: z.string().trim().min(1),
    qty: z.number().int().min(1).max(50),
  }),
  z.object({
    action: z.literal("generate-bill"),
    orderId: z.string().trim().min(1),
  }),
  z.object({
    action: z.literal("apply-discount"),
    orderId: z.string().trim().min(1),
    discountPaise: z.number().int().nonnegative().optional(),
    discountAmount: z.number().nonnegative().optional(),
  }),
  z.object({
    action: z.literal("settle-bill"),
    orderId: z.string().trim().min(1),
    paymentMethod: z.enum(["card", "cash", "upi"]),
    amountPaise: z.number().int().positive().optional(),
    amountRupees: z.number().positive().optional(),
    idempotencyKey: z.string().trim().min(8).optional(),
    providerReference: z.string().trim().min(1).optional(),
    paymentAttemptId: z.string().trim().min(1).optional(),
  }),
  z.object({
    action: z.literal("initiate-online-payment"),
    orderId: z.string().trim().min(1),
    delivery: z.enum(["whatsapp", "print"]),
    whatsappNumber: z.string().trim().max(20).optional(),
    idempotencyKey: z.string().trim().min(8).optional(),
  }),
  z.object({
    action: z.literal("verify-online-payment"),
    billId: z.string().trim().min(1),
    paymentId: z.string().trim().min(1),
  }),
  z.object({
    action: z.enum(["request-staff-assistance", "resolve-staff-assistance"]),
    targetType: z.enum(["table", "group"]),
    targetId: z.string().trim().min(1),
  }),
  z.object({
    action: z.literal("set-status"),
    targetType: z.enum(["table", "group"]),
    targetId: z.string().trim().min(1),
    nextStatus: z.literal("available"),
  }),
]);

export async function POST(request: Request) {
  const csrfError = verifySameOrigin(request);
  if (csrfError) return csrfError;

  const guard = await requireStaffRole(["reception", "admin"]);
  if (guard.error) return guard.error;

  try {
    const raw: unknown = await request.json();
    const parsed = actionSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: parsed.error.issues[0]?.message ?? "Invalid reception action.",
        },
        { status: 400 },
      );
    }

    const scope = {
      restaurantId: guard.session.restaurantId,
      branchId: guard.session.branchId,
    };
    const actor = {
      staffId: guard.session.staffId,
      role: guard.session.role,
    };
    const repos = new MiseRepositories();
    const body = parsed.data;

    switch (body.action) {
      case "seat": {
        await repos.occupyTableOrGroupTransaction(
          scope,
          { targetType: body.targetType, targetId: body.targetId },
          actor,
        );
        break;
      }
      case "add-item": {
        await repos.addCatalogItemToTargetTransaction(scope, body, actor);
        break;
      }
      case "update-item-qty": {
        await repos.updateOrderItemQtyTransaction(scope, body, actor);
        break;
      }
      case "generate-bill": {
        await repos.generateOrGetBillTransaction(scope, body.orderId, actor);
        break;
      }
      case "apply-discount": {
        const discountPaise =
          body.discountPaise !== undefined
            ? body.discountPaise
            : body.discountAmount !== undefined
              ? rupeesToPaise(body.discountAmount)
              : 0;
        await repos.applyBillDiscountTransaction(
          scope,
          { orderId: body.orderId, discountPaise },
          actor,
        );
        break;
      }
      case "settle-bill": {
        const bill = await repos.generateOrGetBillTransaction(
          scope,
          body.orderId,
          actor,
        );

        // Cash/manual payments may be recorded as succeeded by authorized staff;
        // online methods (card/upi) require verified provider confirmation and start as pending.
        // Always use server-calculated outstanding balance rather than browser-submitted amounts.
        const initialPaymentStatus =
          body.paymentMethod === "cash" ? "succeeded" : "pending";

        const { bill: updatedBill, payment } =
          await repos.recordIdempotentPaymentTransaction(scope, {
            billId: bill.id,
            paymentId: `pay_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
            idempotencyKey:
              body.idempotencyKey ??
              `idem_${randomUUID().replace(/-/g, "").slice(0, 16)}`,
            method: body.paymentMethod,
            processedByStaffId: guard.session.staffId,
            amountPaise: undefined,
            paymentStatus: initialPaymentStatus,
            providerReference: body.providerReference,
            paymentAttemptId: body.paymentAttemptId,
          });

        if (updatedBill.status === "paid" && updatedBill.sessionId) {
          try {
            await repos.closeSessionAndInvalidateCustomer(
              scope,
              updatedBill.sessionId,
              Date.now(),
              actor,
            );
          } catch (err) {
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

        const state = await loadFirestoreReceptionState(repos, scope);
        return NextResponse.json({ state, paymentStatus: payment.status });
      }
      case "initiate-online-payment": {
        const bill = await repos.generateOrGetBillTransaction(
          scope,
          body.orderId,
          actor,
        );
        if (bill.status === "paid") {
          return NextResponse.json(
            {
              error: "This bill has already been paid.",
              code: "BILL_ALREADY_PAID",
            },
            { status: 409 },
          );
        }

        const outstandingPaise = Math.max(
          0,
          bill.finalPayablePaise - (bill.paidAmountPaise ?? 0),
        );
        if (outstandingPaise <= 0) {
          return NextResponse.json(
            {
              error: "No outstanding balance remains on this bill.",
              code: "NO_BALANCE_DUE",
            },
            { status: 409 },
          );
        }

        const cleanDigits = (body.whatsappNumber ?? "").replace(/\D/g, "");
        if (body.delivery === "whatsapp" && cleanDigits.length !== 10) {
          return NextResponse.json(
            {
              error: "Enter a valid 10-digit WhatsApp number (+91).",
              code: "INVALID_WHATSAPP_NUMBER",
            },
            { status: 400 },
          );
        }

        if (!getCashfreeConfig().isConfigured) {
          return NextResponse.json(
            {
              error:
                "Cashfree payment gateway is not configured on this server.",
              code: "CASHFREE_NOT_CONFIGURED",
            },
            { status: 503 },
          );
        }

        const nowMs = Date.now();
        const expiresAtMs = nowMs + 30 * 60 * 1000;
        const paymentId = `pay_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
        const idempotencyKey =
          body.idempotencyKey ??
          `idem_online_${bill.id}_${randomUUID().replace(/-/g, "").slice(0, 10)}`;

        const origin = new URL(request.url).origin;
        const notifyUrl = origin.startsWith("https://")
          ? `${origin}/api/payments/cashfree/webhook`
          : undefined;

        const cfLink = await createCashfreePaymentLink({
          paymentId,
          billId: bill.id,
          sessionId: bill.sessionId,
          amountPaise: outstandingPaise,
          idempotencyKey,
          customerPhone:
            cleanDigits.length === 10 ? `91${cleanDigits}` : "9999999999",
          notifyUrl,
          expiresAtMs,
        });

        const upiUri = cfLink.linkQrcode || cfLink.linkUrl;
        const { bill: updatedBill, payment } =
          await repos.recordIdempotentPaymentTransaction(
            scope,
            {
              billId: bill.id,
              paymentId,
              idempotencyKey,
              method: "upi",
              processedByStaffId: guard.session.staffId,
              amountPaise: outstandingPaise,
              paymentStatus: "pending",
              providerReference: cfLink.cfLinkId,
              paymentUrl: cfLink.linkUrl,
              upiUri,
              expiresAt: expiresAtMs,
            },
            nowMs,
          );

        const state = await loadFirestoreReceptionState(repos, scope);
        return NextResponse.json({
          state,
          billId: updatedBill.id,
          paymentId: payment.id,
          paymentStatus: payment.status,
          amountPaise: payment.amountPaise,
          upiUri: payment.upiUri ?? upiUri,
          paymentUrl: payment.paymentUrl ?? cfLink.linkUrl,
          expiresAt: payment.expiresAt ?? expiresAtMs,
        });
      }
      case "verify-online-payment": {
        const payment = await repos.getBillPaymentById(
          scope,
          body.billId,
          body.paymentId,
        );
        if (!payment) {
          return NextResponse.json(
            { error: "Payment record not found.", code: "PAYMENT_NOT_FOUND" },
            { status: 404 },
          );
        }

        if (payment.status === "pending") {
          const cfStatus = await fetchCashfreePaymentLinkStatus(payment.id);
          if (cfStatus.mappedStatus !== "pending") {
            const { bill: updatedBill, payment: updatedPayment } =
              await repos.recordIdempotentPaymentTransaction(scope, {
                billId: payment.billId,
                paymentId: payment.id,
                idempotencyKey: payment.idempotencyKey,
                providerReference: cfStatus.cfLinkId,
                method: payment.method,
                processedByStaffId: guard.session.staffId,
                amountPaise: payment.amountPaise,
                paymentStatus: cfStatus.mappedStatus,
                verification:
                  cfStatus.mappedStatus === "succeeded"
                    ? {
                        kind: "provider_api_verified",
                        providerReference: cfStatus.cfLinkId,
                      }
                    : undefined,
              });

            if (updatedBill.status === "paid" && updatedBill.sessionId) {
              try {
                await repos.closeSessionAndInvalidateCustomer(
                  scope,
                  updatedBill.sessionId,
                  Date.now(),
                  actor,
                );
              } catch (err) {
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

            const state = await loadFirestoreReceptionState(repos, scope);
            return NextResponse.json({
              state,
              paymentStatus: updatedPayment.status,
              billStatus: updatedBill.status,
            });
          }
        }

        const state = await loadFirestoreReceptionState(repos, scope);
        return NextResponse.json({
          state,
          paymentStatus: payment.status,
        });
      }
      case "request-staff-assistance":
      case "resolve-staff-assistance": {
        await repos.handleAssistanceActionTransaction(
          scope,
          {
            targetType: body.targetType,
            targetId: body.targetId,
            mode:
              body.action === "request-staff-assistance"
                ? "dispatch"
                : "resolve",
          },
          actor,
        );
        break;
      }
      case "set-status": {
        const snapshot = await repos.getReceptionSnapshot(scope);
        const sessionId =
          body.targetType === "table"
            ? snapshot.tables.find((t) => t.id === body.targetId)
                ?.activeSessionId
            : snapshot.combinedGroups.find((g) => g.id === body.targetId)
                ?.activeSessionId;
        if (!sessionId) {
          throw new RepositoryError(
            409,
            "NO_ACTIVE_SESSION",
            "Table is not currently occupied.",
          );
        }
        await repos.closeSessionAndInvalidateCustomer(
          scope,
          sessionId,
          Date.now(),
          actor,
        );
        break;
      }
    }

    const state = await loadFirestoreReceptionState(repos, scope);
    return NextResponse.json({ state });
  } catch (err) {
    if (err instanceof CashfreeGatewayError) {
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
    console.error(
      "[api/reception/tables/action] POST failed:",
      err instanceof Error ? `${err.name}: ${err.message}` : "UnknownError",
    );
    return NextResponse.json(
      { error: "Unable to process reception action." },
      { status: 500 },
    );
  }
}
