import { NextResponse } from "next/server";
import { verifySameOrigin } from "@/lib/auth/csrf";
import { requireStaffRole } from "@/lib/auth/staff-guard";
import { MiseRepositories } from "@/lib/firestore/repositories";
import { loadFirestoreReceptionState } from "@/lib/reception/firestore-projection";

export async function GET() {
  const guard = await requireStaffRole(["reception", "admin"]);
  if (guard.error) return guard.error;

  const scope = {
    restaurantId: guard.session.restaurantId,
    branchId: guard.session.branchId,
  };
  const repos = new MiseRepositories();
  const state = await loadFirestoreReceptionState(repos, scope);
  return NextResponse.json({ orders: state.orders });
}

export async function POST(request: Request) {
  const csrfError = verifySameOrigin(request);
  if (csrfError) return csrfError;

  const guard = await requireStaffRole(["reception", "admin"]);
  if (guard.error) return guard.error;

  return NextResponse.json(
    {
      error:
        "Takeaway orders are deferred. Use /api/reception/tables/action for catalog dine-in ordering.",
    },
    { status: 400 },
  );
}

export async function PATCH(request: Request) {
  const csrfError = verifySameOrigin(request);
  if (csrfError) return csrfError;

  const guard = await requireStaffRole(["reception", "admin"]);
  if (guard.error) return guard.error;

  return NextResponse.json(
    { error: "Order fulfilment transitions are managed by Kitchen." },
    { status: 400 },
  );
}
