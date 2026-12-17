import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/require-admin";
import { MiseRepositories } from "@/lib/firestore/repositories";

export async function GET() {
  const guard = await requireAdmin();
  if (guard.error) {
    return guard.error;
  }

  try {
    const scope = {
      restaurantId: guard.session.restaurantId,
      branchId: guard.session.branchId,
    };
    const repos = new MiseRepositories();
    const overview = await repos.getAdminOverviewStats(scope);

    return NextResponse.json({
      overview,
      scope,
      floors: [],
      tables: [],
      combinedGroups: [],
      orders: [],
      menuCategories: [],
      menuItems: [],
      staffMembers: [],
      updatedAt: Date.now(),
    });
  } catch {
    return NextResponse.json(
      { error: "Unable to load Admin overview statistics from Firestore." },
      { status: 500 },
    );
  }
}
