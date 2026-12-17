import { NextResponse } from "next/server";
import { z } from "zod";
import { verifySameOrigin } from "@/lib/auth/csrf";
import { requireAdmin } from "@/lib/auth/require-admin";
import {
  MiseRepositories,
  RepositoryError,
} from "@/lib/firestore/repositories";

const createCategorySchema = z.object({
  kind: z.literal("category"),
  name: z.string().trim().min(1, "Category name is required.").max(80),
  description: z.string().trim().max(240).optional(),
  sortOrder: z.number().int().nonnegative().optional(),
});

const createMenuItemSchema = z.object({
  kind: z.literal("item").optional(),
  categoryId: z.string().trim().min(1, "Category is required."),
  name: z.string().trim().min(1, "Dish name is required.").max(120),
  description: z.string().trim().max(400).optional(),
  pricePaise: z
    .number()
    .int("Price must be an integer in paise.")
    .positive("Price must be greater than ₹0."),
  imageUrl: z.string().trim().optional(),
  isAvailable: z.boolean().optional(),
});

const updateCategorySchema = z.object({
  kind: z.literal("category"),
  categoryId: z.string().trim().min(1, "categoryId is required."),
  name: z.string().trim().min(1, "Category name is required.").max(80),
  description: z.string().trim().max(240).optional(),
  sortOrder: z.number().int().nonnegative().optional(),
});

const updateMenuItemSchema = z.object({
  kind: z.literal("item").optional(),
  itemId: z.string().trim().min(1, "itemId is required."),
  categoryId: z.string().trim().min(1).optional(),
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(400).optional(),
  pricePaise: z
    .number()
    .int("Price must be an integer in paise.")
    .positive("Price must be greater than ₹0.")
    .optional(),
  imageUrl: z.string().trim().optional(),
  isAvailable: z.boolean().optional(),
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
    const [categories, items] = await Promise.all([
      repos.listCategories(scope),
      repos.listMenuItems(scope),
    ]);

    return NextResponse.json({
      categories: categories.sort((a, b) => a.sortOrder - b.sortOrder),
      items: items.sort((a, b) => a.name.localeCompare(b.name)),
      updatedAt: Date.now(),
    });
  } catch {
    return NextResponse.json(
      { error: "Unable to load menu from Firestore." },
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
    const rawBody = (await request.json()) as { kind?: string };
    const scope = {
      restaurantId: guard.session.restaurantId,
      branchId: guard.session.branchId,
    };
    const actor = {
      staffId: guard.session.staffId,
      role: guard.session.role,
    };
    const repos = new MiseRepositories();

    if (rawBody.kind === "category") {
      const parsed = createCategorySchema.safeParse(rawBody);
      if (!parsed.success) {
        return NextResponse.json(
          { error: parsed.error.issues[0]?.message ?? "Invalid category." },
          { status: 400 },
        );
      }
      const category = await repos.createCategoryTransaction(
        scope,
        parsed.data,
        actor,
      );
      return NextResponse.json({ category }, { status: 201 });
    }

    const parsed = createMenuItemSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid menu dish." },
        { status: 400 },
      );
    }
    const item = await repos.createMenuItemTransaction(
      scope,
      parsed.data,
      actor,
    );
    return NextResponse.json({ item }, { status: 201 });
  } catch (err) {
    if (err instanceof RepositoryError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.statusCode },
      );
    }
    console.error(
      "[api/admin/menu] POST failed:",
      err instanceof Error ? err.name : "UnknownError",
    );
    return NextResponse.json(
      { error: "Unable to create menu record." },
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
    const rawBody = (await request.json()) as { kind?: string };
    const scope = {
      restaurantId: guard.session.restaurantId,
      branchId: guard.session.branchId,
    };
    const actor = {
      staffId: guard.session.staffId,
      role: guard.session.role,
    };
    const repos = new MiseRepositories();

    if (rawBody.kind === "category") {
      const parsed = updateCategorySchema.safeParse(rawBody);
      if (!parsed.success) {
        return NextResponse.json(
          { error: parsed.error.issues[0]?.message ?? "Invalid category." },
          { status: 400 },
        );
      }
      const category = await repos.updateCategoryTransaction(
        scope,
        parsed.data,
        actor,
      );
      return NextResponse.json({ category });
    }

    const parsed = updateMenuItemSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid menu dish." },
        { status: 400 },
      );
    }
    const item = await repos.updateMenuItemTransaction(
      scope,
      parsed.data,
      actor,
    );
    return NextResponse.json({ item });
  } catch (err) {
    if (err instanceof RepositoryError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.statusCode },
      );
    }
    return NextResponse.json(
      { error: "Unable to update menu record." },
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
    const categoryId = url.searchParams.get("categoryId")?.trim() ?? "";
    const itemId = url.searchParams.get("itemId")?.trim() ?? "";

    if (!categoryId && !itemId) {
      return NextResponse.json(
        { error: "categoryId or itemId is required." },
        { status: 400 },
      );
    }

    const scope = {
      restaurantId: guard.session.restaurantId,
      branchId: guard.session.branchId,
    };
    const actor = {
      staffId: guard.session.staffId,
      role: guard.session.role,
    };
    const repos = new MiseRepositories();

    if (itemId) {
      await repos.deleteMenuItemTransaction(scope, itemId, actor);
      return NextResponse.json({ ok: true, deletedItemId: itemId });
    }

    await repos.deleteCategoryTransaction(scope, categoryId, actor);
    return NextResponse.json({ ok: true, deletedCategoryId: categoryId });
  } catch (err) {
    if (err instanceof RepositoryError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.statusCode },
      );
    }
    return NextResponse.json(
      { error: "Unable to delete category." },
      { status: 500 },
    );
  }
}
