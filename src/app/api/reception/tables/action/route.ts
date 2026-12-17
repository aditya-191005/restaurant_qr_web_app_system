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
        const amountPaise =
          body.amountPaise !== undefined
            ? body.amountPaise
            : body.amountRupees !== undefined
              ? rupeesToPaise(body.amountRupees)
              : undefined;

        // Cash/manual payments may be recorded as succeeded by authorized staff;
        // online methods (card/upi) require verified provider confirmation and start as pending.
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
            amountPaise,
            paymentStatus: initialPaymentStatus,
            providerReference: body.providerReference,
            paymentAttemptId: body.paymentAttemptId,
          });

        if (updatedBill.status === "paid" && updatedBill.sessionId) {
          await repos.closeSessionAndInvalidateCustomer(
            scope,
            updatedBill.sessionId,
            Date.now(),
            actor,
          );
        }

        const state = await loadFirestoreReceptionState(repos, scope);
        return NextResponse.json({ state, paymentStatus: payment.status });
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
    if (err instanceof RepositoryError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.statusCode },
      );
    }
    console.error(
      "[api/reception/tables/action] POST failed:",
      err instanceof Error ? err.name : "UnknownError",
    );
    return NextResponse.json(
      { error: "Unable to process reception action." },
      { status: 500 },
    );
  }
}
