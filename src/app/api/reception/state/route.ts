import { NextResponse } from "next/server";
import { requireStaffRole } from "@/lib/auth/staff-guard";
import { MiseRepositories } from "@/lib/firestore/repositories";
import { loadFirestoreReceptionState } from "@/lib/reception/firestore-projection";

export async function GET() {
  const guard = await requireStaffRole(["reception", "admin"]);
  if (guard.error) return guard.error;

  try {
    const scope = {
      restaurantId: guard.session.restaurantId,
      branchId: guard.session.branchId,
    };
    const repos = new MiseRepositories();
    await repos.cleanupExpiredCombinedGroupsTransaction(scope);
    const state = await loadFirestoreReceptionState(repos, scope);
    return NextResponse.json({ state });
  } catch (err) {
    console.error(
      "[api/reception/state] GET failed:",
      err instanceof Error ? `${err.name}: ${err.message}` : "UnknownError",
    );
    return NextResponse.json(
      { error: "Unable to load reception state from Firestore." },
      { status: 500 },
    );
  }
}
