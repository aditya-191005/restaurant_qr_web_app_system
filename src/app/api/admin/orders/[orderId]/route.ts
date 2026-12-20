import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/require-admin";
import {
  MiseRepositories,
  RepositoryError,
} from "@/lib/firestore/repositories";

export async function GET(
  _request: Request,
  context: { params: Promise<{ orderId: string }> },
) {
  const guard = await requireAdmin();
  if (guard.error) return guard.error;

  try {
    const { orderId } = await context.params;
    const cleanOrderId = orderId?.trim();
    if (!cleanOrderId) {
      return NextResponse.json(
        { error: "Order ID is required." },
        { status: 400 },
      );
    }

    const scope = {
      restaurantId: guard.session.restaurantId,
      branchId: guard.session.branchId,
    };
    const repos = new MiseRepositories();
    const detail = await repos.getAdminOrderDetail(scope, cleanOrderId);

    return NextResponse.json(detail);
  } catch (err) {
    if (err instanceof RepositoryError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.statusCode },
      );
    }
    console.error(
      "[api/admin/orders/[orderId]] GET failed:",
      err instanceof Error ? `${err.name}: ${err.message}` : "UnknownError",
    );
    return NextResponse.json(
      { error: "Unable to load order details." },
      { status: 500 },
    );
  }
}
