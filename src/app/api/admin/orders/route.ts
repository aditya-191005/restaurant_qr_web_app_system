import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth/require-admin";
import {
  MiseRepositories,
  RepositoryError,
} from "@/lib/firestore/repositories";

const querySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(15),
  status: z
    .enum(["all", "queued", "preparing", "ready", "served", "cancelled"])
    .default("all"),
  paymentStatus: z
    .enum(["all", "paid", "unpaid", "partially_paid"])
    .default("all"),
  dateFrom: z.coerce.number().int().nonnegative().optional(),
  dateTo: z.coerce.number().int().nonnegative().optional(),
  search: z.string().trim().max(120).optional(),
  sort: z
    .enum(["newest", "oldest", "amount_desc", "amount_asc"])
    .default("newest"),
});

export async function GET(request: Request) {
  const guard = await requireAdmin();
  if (guard.error) return guard.error;

  try {
    const url = new URL(request.url);
    const parsed = querySchema.safeParse({
      page: url.searchParams.get("page") ?? undefined,
      pageSize: url.searchParams.get("pageSize") ?? undefined,
      status: url.searchParams.get("status") ?? undefined,
      paymentStatus: url.searchParams.get("paymentStatus") ?? undefined,
      dateFrom: url.searchParams.get("dateFrom") || undefined,
      dateTo: url.searchParams.get("dateTo") || undefined,
      search: url.searchParams.get("search") ?? undefined,
      sort: url.searchParams.get("sort") ?? undefined,
    });

    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ?? "Invalid order query parameters.",
        },
        { status: 400 },
      );
    }

    const scope = {
      restaurantId: guard.session.restaurantId,
      branchId: guard.session.branchId,
    };
    const repos = new MiseRepositories();
    const result = await repos.listAdminOrders(scope, parsed.data);

    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof RepositoryError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.statusCode },
      );
    }
    console.error(
      "[api/admin/orders] GET failed:",
      err instanceof Error ? `${err.name}: ${err.message}` : "UnknownError",
    );
    return NextResponse.json(
      { error: "Unable to load orders from Firestore." },
      { status: 500 },
    );
  }
}
