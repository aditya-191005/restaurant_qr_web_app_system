import { NextResponse } from "next/server";
import { z } from "zod";
import { verifySameOrigin } from "@/lib/auth/csrf";
import { requireStaffRole } from "@/lib/auth/staff-guard";
import {
  MiseRepositories,
  RepositoryError,
} from "@/lib/firestore/repositories";
import { floorIdSchema } from "@/lib/firestore/schemas";
import { loadFirestoreReceptionState } from "@/lib/reception/firestore-projection";

const combineSchema = z.object({
  floorId: floorIdSchema,
  tableIds: z.array(z.string().trim().min(1)).min(2),
});

export async function POST(request: Request) {
  const csrfError = verifySameOrigin(request);
  if (csrfError) return csrfError;

  const guard = await requireStaffRole(["reception", "admin"]);
  if (guard.error) return guard.error;

  try {
    const raw: unknown = await request.json();
    const parsed = combineSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ??
            "floorId and at least 2 tableIds are required.",
        },
        { status: 400 },
      );
    }

    const scope = {
      restaurantId: guard.session.restaurantId,
      branchId: guard.session.branchId,
    };
    const repos = new MiseRepositories();
    const group = await repos.combineTablesTransaction(scope, parsed.data, {
      staffId: guard.session.staffId,
      role: guard.session.role,
    });
    const state = await loadFirestoreReceptionState(repos, scope);

    return NextResponse.json({ state, group });
  } catch (err) {
    if (err instanceof RepositoryError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.statusCode },
      );
    }
    return NextResponse.json(
      { error: "Unable to combine tables." },
      { status: 500 },
    );
  }
}
