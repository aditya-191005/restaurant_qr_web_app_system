import { NextResponse } from "next/server";
import { z } from "zod";
import { verifySameOrigin } from "@/lib/auth/csrf";
import { requireAdmin } from "@/lib/auth/require-admin";
import {
  provisionStaffMember,
  toPublicStaffView,
  updateStaffMemberWithAuth,
} from "@/lib/auth/staff-provisioning";
import {
  MiseRepositories,
  RepositoryError,
} from "@/lib/firestore/repositories";
import { staffRoleSchema } from "@/lib/firestore/schemas";

const createStaffSchema = z.object({
  staffId: z
    .string()
    .trim()
    .regex(/^STF-\d{4,}$/i, "Staff ID must follow format STF-XXXX.")
    .optional(),
  name: z.string().trim().min(1, "Staff name is required.").max(100),
  email: z.string().trim().email("Valid email address is required."),
  role: staffRoleSchema,
  password: z
    .string()
    .min(6, "Initial password must be at least 6 characters.")
    .max(128),
  status: z.enum(["active", "inactive"]).optional(),
});

const updateStaffSchema = z.object({
  staffId: z.string().trim().min(1, "staffId is required."),
  name: z.string().trim().min(1).max(100).optional(),
  email: z.string().trim().email().optional(),
  role: staffRoleSchema.optional(),
  status: z.enum(["active", "inactive"]).optional(),
  newPassword: z.string().min(6).max(128).optional(),
});

export async function GET(request: Request) {
  const guard = await requireAdmin();
  if (guard.error) return guard.error;

  try {
    const scope = {
      restaurantId: guard.session.restaurantId,
      branchId: guard.session.branchId,
    };
    const repos = new MiseRepositories();
    const url = new URL(request.url);
    const staffId = url.searchParams.get("staffId")?.trim().toUpperCase();

    if (staffId) {
      const member = await repos.getStaffById(scope, staffId);
      if (!member) {
        return NextResponse.json(
          { error: `Staff member "${staffId}" not found.` },
          { status: 404 },
        );
      }
      return NextResponse.json({ member: toPublicStaffView(member) });
    }

    const roleParam = url.searchParams.get("role");
    const statusParam = url.searchParams.get("status");
    const search = url.searchParams.get("search") ?? undefined;
    const cursorStaffId = url.searchParams.get("cursor") ?? undefined;
    const limitParam = Number(url.searchParams.get("limit") ?? "50");

    const result = await repos.queryStaffPaginated(scope, {
      role:
        roleParam && staffRoleSchema.safeParse(roleParam).success
          ? (roleParam as "admin" | "reception" | "kitchen")
          : undefined,
      status:
        statusParam === "active" || statusParam === "inactive"
          ? statusParam
          : undefined,
      search,
      limit: Number.isFinite(limitParam) ? limitParam : 50,
      cursorStaffId,
    });

    return NextResponse.json({
      staffMembers: result.staffMembers.map(toPublicStaffView),
      nextCursor: result.nextCursor,
      nextStaffId: result.nextStaffId,
    });
  } catch {
    return NextResponse.json(
      { error: "Unable to load staff directory from Firestore." },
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
    const parsed = createStaffSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ?? "Invalid staff account payload.",
        },
        { status: 400 },
      );
    }

    const scope = {
      restaurantId: guard.session.restaurantId,
      branchId: guard.session.branchId,
    };
    const member = await provisionStaffMember(scope, parsed.data, {
      staffId: guard.session.staffId,
      role: guard.session.role,
    });

    return NextResponse.json({ member }, { status: 201 });
  } catch (err) {
    if (err instanceof RepositoryError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.statusCode },
      );
    }
    return NextResponse.json(
      { error: "Unable to create staff account." },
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
    const parsed = updateStaffSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ?? "Invalid staff update payload.",
        },
        { status: 400 },
      );
    }

    const scope = {
      restaurantId: guard.session.restaurantId,
      branchId: guard.session.branchId,
    };
    const member = await updateStaffMemberWithAuth(scope, parsed.data, {
      staffId: guard.session.staffId,
      role: guard.session.role,
    });

    return NextResponse.json({ member });
  } catch (err) {
    if (err instanceof RepositoryError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.statusCode },
      );
    }
    return NextResponse.json(
      { error: "Unable to update staff account." },
      { status: 500 },
    );
  }
}
