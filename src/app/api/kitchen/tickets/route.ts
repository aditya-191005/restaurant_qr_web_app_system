import { NextResponse } from "next/server";
import { z } from "zod";
import { verifySameOrigin } from "@/lib/auth/csrf";
import { requireStaffRole } from "@/lib/auth/staff-guard";
import {
  MiseRepositories,
  RepositoryError,
} from "@/lib/firestore/repositories";
import { toKitchenTicketView } from "@/lib/kitchen/firestore-projection";

const transitionSchema = z.object({
  ticketId: z.string().trim().min(1, "ticketId is required."),
  action: z.enum(["start_preparing", "mark_ready", "recall", "mark_served"]),
});

export async function GET() {
  const guard = await requireStaffRole(["kitchen", "admin"]);
  if (guard.error) return guard.error;

  try {
    const scope = {
      restaurantId: guard.session.restaurantId,
      branchId: guard.session.branchId,
    };
    const repos = new MiseRepositories();
    const orders = await repos.listActiveKitchenOrders(scope);
    return NextResponse.json({
      tickets: orders.map(toKitchenTicketView),
      updatedAt: Date.now(),
    });
  } catch {
    return NextResponse.json(
      { error: "Unable to load kitchen tickets from Firestore." },
      { status: 500 },
    );
  }
}

export async function PATCH(request: Request) {
  const csrfError = verifySameOrigin(request);
  if (csrfError) return csrfError;

  const guard = await requireStaffRole(["kitchen", "admin"]);
  if (guard.error) return guard.error;

  try {
    const raw: unknown = await request.json();
    const parsed = transitionSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ??
            "Valid ticketId and action are required.",
        },
        { status: 400 },
      );
    }

    const scope = {
      restaurantId: guard.session.restaurantId,
      branchId: guard.session.branchId,
    };
    const repos = new MiseRepositories();
    const updatedOrder = await repos.transitionKitchenOrderTransaction(
      scope,
      { orderId: parsed.data.ticketId, action: parsed.data.action },
      { staffId: guard.session.staffId, role: guard.session.role },
    );
    const orders = await repos.listActiveKitchenOrders(scope);

    return NextResponse.json({
      ticket: toKitchenTicketView(updatedOrder),
      tickets: orders.map(toKitchenTicketView),
      updatedAt: Date.now(),
    });
  } catch (err) {
    if (err instanceof RepositoryError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.statusCode },
      );
    }
    return NextResponse.json(
      { error: "Unable to update kitchen ticket status." },
      { status: 500 },
    );
  }
}
