import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";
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

const customerOrderItemSchema = z
  .object({
    menuItemId: z.string().trim().min(1),
    qty: z.number().int().min(1).max(20),
    specialInstructions: z.string().trim().max(200).optional(),
  })
  .strict();

const createCustomerOrderSchema = z
  .object({
    idempotencyKey: z.string().trim().min(8).max(128),
    items: z.array(customerOrderItemSchema).min(1).max(30),
    orderInstructions: z.string().trim().max(240).optional(),
  })
  .strict();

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

    return NextResponse.json({
      orders: snapshot.orders,
      notifications: snapshot.notifications,
      assistanceStatus: snapshot.assistanceStatus,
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
      { error: "Unable to load customer orders." },
      { status: 500 },
    );
  }
}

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
    const session = await verifyActiveCustomerSession(token);

    const rawBody: unknown = await request.json();
    const parsed = createCustomerOrderSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ??
            "Invalid customer order payload.",
        },
        { status: 400 },
      );
    }

    const repos = new MiseRepositories();
    const { order, deduplicated } = await repos.createCustomerOrderTransaction(
      { restaurantId: session.restaurantId, branchId: session.branchId },
      {
        tableId: session.tableId,
        sessionId: session.sessionId,
        idempotencyKey: parsed.data.idempotencyKey,
        items: parsed.data.items,
        orderInstructions: parsed.data.orderInstructions,
      },
    );

    return NextResponse.json(
      {
        order: {
          id: order.id,
          orderNumber: order.orderNumber,
          status: order.status,
          kitchenStatus: order.kitchenStatus,
          createdAt: order.createdAt,
          specialInstructions: order.specialInstructions,
          items: order.items.map((it) => ({
            id: it.id,
            name: it.name,
            qty: it.qty,
            pricePaise: it.pricePaise,
            specialInstructions: it.specialInstructions,
          })),
        },
        deduplicated,
      },
      { status: deduplicated ? 200 : 201 },
    );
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
      { error: "Unable to submit order." },
      { status: 500 },
    );
  }
}
