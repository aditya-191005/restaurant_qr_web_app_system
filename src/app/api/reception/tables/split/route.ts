import { NextResponse } from "next/server";
import { z } from "zod";
import { verifySameOrigin } from "@/lib/auth/csrf";
import { requireStaffRole } from "@/lib/auth/staff-guard";
import {
  MiseRepositories,
  RepositoryError,
} from "@/lib/firestore/repositories";
import { loadFirestoreReceptionState } from "@/lib/reception/firestore-projection";

const splitSchema = z.object({
  groupId: z.string().trim().min(1, "groupId is required."),
});

export async function POST(request: Request) {
  const csrfError = verifySameOrigin(request);
  if (csrfError) return csrfError;

  const guard = await requireStaffRole(["reception", "admin"]);
  if (guard.error) return guard.error;

  try {
    const raw: unknown = await request.json();
    const parsed = splitSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "groupId is required." },
        { status: 400 },
      );
    }

    const scope = {
      restaurantId: guard.session.restaurantId,
      branchId: guard.session.branchId,
    };
    const repos = new MiseRepositories();
    const releasedTableIds = await repos.splitCombinedGroupTransaction(
      scope,
      parsed.data.groupId,
      { staffId: guard.session.staffId, role: guard.session.role },
    );
    const state = await loadFirestoreReceptionState(repos, scope);

    return NextResponse.json({ state, releasedTableIds });
  } catch (err) {
    if (err instanceof RepositoryError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.statusCode },
      );
    }
    console.error(
      "[api/reception/tables/split] POST failed:",
      err instanceof Error ? `${err.name}: ${err.message}` : "UnknownError",
    );
    return NextResponse.json(
      { error: "Unable to split combined group." },
      { status: 500 },
    );
  }
}
