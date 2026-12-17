import { NextResponse } from "next/server";
import { z } from "zod";
import { verifySameOrigin } from "@/lib/auth/csrf";
import { requireStaffRole } from "@/lib/auth/staff-guard";
import { MiseRepositories } from "@/lib/firestore/repositories";
import { loadFirestoreReceptionState } from "@/lib/reception/firestore-projection";

const notifSchema = z.object({
  notificationId: z.string().trim().min(1).optional(),
});

export async function PATCH(request: Request) {
  const csrfError = verifySameOrigin(request);
  if (csrfError) return csrfError;

  const guard = await requireStaffRole(["reception", "admin"]);
  if (guard.error) return guard.error;

  let body: { notificationId?: string } = {};
  try {
    const raw: unknown = await request.json();
    const parsed = notifSchema.safeParse(raw);
    if (parsed.success) {
      body = parsed.data;
    }
  } catch {
    body = {};
  }

  const scope = {
    restaurantId: guard.session.restaurantId,
    branchId: guard.session.branchId,
  };
  const repos = new MiseRepositories();
  await repos.markNotificationsReadTransaction(scope, body.notificationId);
  const state = await loadFirestoreReceptionState(repos, scope);

  return NextResponse.json({ state });
}
