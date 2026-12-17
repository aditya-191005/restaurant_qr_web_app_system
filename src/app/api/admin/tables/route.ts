import { NextResponse } from "next/server";
import { z } from "zod";
import { verifySameOrigin } from "@/lib/auth/csrf";
import { requireAdmin } from "@/lib/auth/require-admin";
import {
  MiseRepositories,
  RepositoryError,
} from "@/lib/firestore/repositories";
import { floorIdSchema } from "@/lib/firestore/schemas";

const createTableSchema = z.object({
  number: z.string().trim().min(1, "Table name or number is required.").max(40),
  floorId: floorIdSchema,
  capacity: z.coerce
    .number()
    .int()
    .min(1, "Capacity must be at least 1.")
    .max(24, "Capacity cannot exceed 24."),
  shape: z.enum(["round", "square", "rectangular"]).optional(),
});

const updateTableSchema = z.object({
  tableId: z.string().trim().min(1, "tableId is required."),
  number: z.string().trim().min(1).max(40).optional(),
  floorId: floorIdSchema.optional(),
  capacity: z.coerce.number().int().min(1).max(24).optional(),
});

export async function GET() {
  const guard = await requireAdmin();
  if (guard.error) return guard.error;

  try {
    const scope = {
      restaurantId: guard.session.restaurantId,
      branchId: guard.session.branchId,
    };
    const repos = new MiseRepositories();
    const [tables, branch] = await Promise.all([
      repos.listActiveTables(scope),
      repos.getBranch(scope),
    ]);

    const branchFloorMap = new Map(
      (branch?.floors ?? []).map((f) => [f.id, f]),
    );
    const activeFloors = [];
    const seenFloorIds = new Set<string>();
    for (const t of tables) {
      if (!seenFloorIds.has(t.floorId)) {
        seenFloorIds.add(t.floorId);
        activeFloors.push(
          branchFloorMap.get(t.floorId) ?? {
            id: t.floorId,
            name: t.floorId,
            shortLabel: t.floorId.slice(0, 12),
            description: "",
            width: 1000,
            height: 620,
          },
        );
      }
    }

    return NextResponse.json({
      tables: tables.sort((a, b) => a.number.localeCompare(b.number)),
      floors: activeFloors,
      updatedAt: Date.now(),
    });
  } catch (err) {
    if (err instanceof RepositoryError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.statusCode },
      );
    }
    console.error(
      "[api/admin/tables] GET failed:",
      err instanceof Error ? err.name : "UnknownError",
    );
    return NextResponse.json(
      { error: "Unable to load tables from Firestore." },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  const csrfError = verifySameOrigin(request);
  if (csrfError) return csrfError;

  const guard = await requireAdmin();
  if (guard.error) return guard.error;

  try {
    const rawBody: unknown = await request.json();
    const parsed = createTableSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ?? "Invalid table creation data.",
        },
        { status: 400 },
      );
    }

    const scope = {
      restaurantId: guard.session.restaurantId,
      branchId: guard.session.branchId,
    };
    const repos = new MiseRepositories();
    const table = await repos.createTableTransaction(scope, parsed.data, {
      staffId: guard.session.staffId,
      role: guard.session.role,
    });

    return NextResponse.json({ table }, { status: 201 });
  } catch (err) {
    if (err instanceof RepositoryError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.statusCode },
      );
    }
    return NextResponse.json(
      { error: "Unable to create table." },
      { status: 500 },
    );
  }
}

export async function PATCH(request: Request) {
  const csrfError = verifySameOrigin(request);
  if (csrfError) return csrfError;

  const guard = await requireAdmin();
  if (guard.error) return guard.error;

  try {
    const rawBody: unknown = await request.json();
    const parsed = updateTableSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ?? "Invalid table update data.",
        },
        { status: 400 },
      );
    }

    const scope = {
      restaurantId: guard.session.restaurantId,
      branchId: guard.session.branchId,
    };
    const repos = new MiseRepositories();
    const table = await repos.updateTableTransaction(scope, parsed.data, {
      staffId: guard.session.staffId,
      role: guard.session.role,
    });

    return NextResponse.json({ table });
  } catch (err) {
    if (err instanceof RepositoryError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.statusCode },
      );
    }
    return NextResponse.json(
      { error: "Unable to update table." },
      { status: 500 },
    );
  }
}

export async function DELETE(request: Request) {
  const csrfError = verifySameOrigin(request);
  if (csrfError) return csrfError;

  const guard = await requireAdmin();
  if (guard.error) return guard.error;

  try {
    const url = new URL(request.url);
    const tableId = url.searchParams.get("tableId")?.trim() ?? "";

    if (!tableId) {
      return NextResponse.json(
        { error: "tableId is required." },
        { status: 400 },
      );
    }

    const scope = {
      restaurantId: guard.session.restaurantId,
      branchId: guard.session.branchId,
    };
    const repos = new MiseRepositories();
    await repos.deleteTableIfEligible(scope, tableId, {
      staffId: guard.session.staffId,
      role: guard.session.role,
    });

    return NextResponse.json({ deletedTableId: tableId });
  } catch (err) {
    if (err instanceof RepositoryError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.statusCode },
      );
    }
    return NextResponse.json(
      { error: "Unable to delete table." },
      { status: 500 },
    );
  }
}
