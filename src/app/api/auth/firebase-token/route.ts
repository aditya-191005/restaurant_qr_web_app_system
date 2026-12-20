import { NextResponse } from "next/server";
import { requireStaffRole } from "@/lib/auth/staff-guard";
import { getAdminAuth } from "@/lib/firebase/admin";
import { isFirebaseAdminConfigured } from "@/lib/firebase/env";

export async function GET() {
  if (!isFirebaseAdminConfigured()) {
    return NextResponse.json(
      { error: "Firebase Admin is not configured." },
      { status: 503 },
    );
  }

  const guard = await requireStaffRole(["admin", "reception", "kitchen"]);
  if (guard.error) return guard.error;
  const session = guard.session;

  try {
    const token = await getAdminAuth().createCustomToken(session.uid, {
      status: "active",
      role: session.role,
      restaurantId: session.restaurantId,
      branchId: session.branchId,
      staffId: session.staffId,
    });

    return NextResponse.json({
      token,
      restaurantId: session.restaurantId,
      branchId: session.branchId,
      role: session.role,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to mint Firebase token.",
      },
      { status: 500 },
    );
  }
}
