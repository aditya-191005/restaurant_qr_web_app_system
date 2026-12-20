import { z } from "zod";

/**
 * Integer currency & percentage helpers:
 * - Money is stored strictly as non-negative integer paise (100 paise = ₹1.00).
 * - Percentages are stored strictly as integer basis points (500 bps = 5.00%).
 */
export const paiseSchema = z.number().int().nonnegative();
export const positivePaiseSchema = z.number().int().positive();
export const basisPointsSchema = z.number().int().min(0).max(10_000);

export function rupeesToPaise(rupees: number): number {
  if (!Number.isFinite(rupees) || rupees < 0) {
    throw new Error("Rupee amount must be a non-negative finite number.");
  }
  return Math.round(rupees * 100);
}

export function paiseToRupees(paise: number): number {
  return paise / 100;
}

export function calculateTaxPaise(
  subtotalPaise: number,
  taxBps: number,
): number {
  return Math.round((subtotalPaise * taxBps) / 10_000);
}

export function calculateFinalPayablePaise(input: {
  originalSubtotalPaise: number;
  taxBps: number;
  discountPaise: number;
}): { taxPaise: number; finalPayablePaise: number } {
  if (input.discountPaise < 0) {
    throw new Error("Discount cannot be negative.");
  }
  if (
    input.originalSubtotalPaise > 0 &&
    input.discountPaise >= input.originalSubtotalPaise
  ) {
    throw new Error(
      "Discount must be strictly less than the original subtotal.",
    );
  }
  const taxPaise = calculateTaxPaise(input.originalSubtotalPaise, input.taxBps);
  const finalPayablePaise = Math.max(
    0,
    input.originalSubtotalPaise + taxPaise - input.discountPaise,
  );
  return { taxPaise, finalPayablePaise };
}

export const floorIdSchema = z
  .string()
  .trim()
  .min(1, "Floor is required.")
  .max(40, "Floor name cannot exceed 40 characters.");

export const floorConfigSchema = z.object({
  id: floorIdSchema,
  name: z.string().min(1),
  shortLabel: z.string().min(1),
  description: z.string().default(""),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});

export const restaurantDocSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  currency: z.literal("INR"),
  timezone: z.string().min(1).default("Asia/Kolkata"),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});

export const branchDocSchema = z.object({
  id: z.string().min(1),
  restaurantId: z.string().min(1),
  name: z.string().min(1),
  defaultTaxBps: basisPointsSchema.default(500), // 5.00% GST
  operatingStatus: z.enum(["open", "busy"]).default("open"),
  floors: z.array(floorConfigSchema).default([]),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});

export const staffRoleSchema = z.enum(["admin", "reception", "kitchen"]);

export const staffDocSchema = z.object({
  id: z.string().min(1),
  staffId: z.string().regex(/^STF-\d{4,}$/, "Invalid Staff ID format"),
  authUid: z.string().min(1),
  name: z.string().min(1),
  email: z.string().email(),
  role: staffRoleSchema,
  status: z.enum(["active", "inactive"]),
  restaurantId: z.string().min(1),
  branchId: z.string().min(1),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});

export const tableDocSchema = z.object({
  id: z.string().min(1),
  restaurantId: z.string().min(1),
  branchId: z.string().min(1),
  number: z.string().min(1),
  floorId: floorIdSchema,
  shape: z.enum(["round", "square", "rectangular"]),
  x: z.number(),
  y: z.number(),
  width: z.number().positive(),
  height: z.number().positive(),
  capacity: z.number().int().min(1).max(24),
  status: z.enum(["available", "occupied"]),
  isActive: z.boolean().default(true),
  qrCodeId: z.string().min(8),
  activeSessionId: z.string().min(1).optional(),
  combinedGroupId: z.string().min(1).optional(),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});

export const tableSessionDocSchema = z.object({
  id: z.string().min(1),
  restaurantId: z.string().min(1),
  branchId: z.string().min(1),
  tableIds: z.array(z.string().min(1)).min(1),
  combinedGroupId: z.string().min(1).optional(),
  status: z.enum(["active", "closed"]),
  customerAccessVersion: z.number().int().positive(),
  activeOrderId: z.string().min(1).optional(),
  assistanceRequested: z.boolean().default(false),
  assistanceStatus: z
    .enum(["none", "requested", "dispatched", "resolved"])
    .default("none"),
  assistanceRequestedAt: z.number().int().nonnegative().optional(),
  assistanceDispatchedAt: z.number().int().nonnegative().optional(),
  openedAt: z.number().int().nonnegative(),
  closedAt: z.number().int().nonnegative().optional(),
});

export const combinedGroupDocSchema = z.object({
  id: z.string().min(1),
  restaurantId: z.string().min(1),
  branchId: z.string().min(1),
  label: z.string().min(1),
  floorId: floorIdSchema,
  tableIds: z.array(z.string().min(1)).min(2),
  totalCapacity: z.number().int().min(2),
  status: z.enum(["available", "occupied"]),
  isTemporary: z.boolean(),
  expiresAt: z.number().int().nonnegative().optional(),
  activeSessionId: z.string().min(1).optional(),
  createdAt: z.number().int().nonnegative(),
});

export const menuCategoryDocSchema = z.object({
  id: z.string().min(1),
  restaurantId: z.string().min(1),
  branchId: z.string().min(1),
  name: z.string().min(1),
  description: z.string().optional(),
  sortOrder: z.number().int().nonnegative(),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});

export const menuItemDocSchema = z.object({
  id: z.string().min(1),
  restaurantId: z.string().min(1),
  branchId: z.string().min(1),
  categoryId: z.string().min(1),
  name: z.string().min(1),
  description: z.string().default(""),
  pricePaise: positivePaiseSchema,
  imageUrl: z.string().optional(),
  isAvailable: z.boolean(),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});

export const orderItemSnapshotSchema = z.object({
  id: z.string().min(1),
  menuItemId: z.string().min(1),
  name: z.string().min(1),
  qty: z.number().int().positive(),
  pricePaise: positivePaiseSchema,
  specialInstructions: z.string().optional(),
  allergyWarning: z.string().optional(),
});

export const orderDocSchema = z.object({
  id: z.string().min(1),
  restaurantId: z.string().min(1),
  branchId: z.string().min(1),
  orderNumber: z.string().min(1),
  sessionId: z.string().min(1),
  tableId: z.string().min(1).optional(),
  combinedGroupId: z.string().min(1).optional(),
  tableLabel: z.string().min(1),
  customerName: z.string().optional(),
  customerPhone: z.string().optional(),
  items: z.array(orderItemSnapshotSchema),
  status: z.enum(["queued", "preparing", "ready", "served", "cancelled"]),
  kitchenStatus: z.enum(["queued", "preparing", "ready"]),
  specialInstructions: z.string().optional(),
  allergyWarning: z.string().optional(),
  createdAt: z.number().int().nonnegative(),
  prepStartedAt: z.number().int().nonnegative().optional(),
  readyAt: z.number().int().nonnegative().optional(),
  servedAt: z.number().int().nonnegative().optional(),
  cancelledAt: z.number().int().nonnegative().optional(),
  paid: z.boolean(),
});

export const billDocSchema = z
  .object({
    id: z.string().min(1),
    restaurantId: z.string().min(1),
    branchId: z.string().min(1),
    orderId: z.string().min(1),
    orderIds: z.array(z.string().min(1)).optional(),
    sessionId: z.string().min(1),
    tableId: z.string().min(1).optional(),
    combinedGroupId: z.string().min(1).optional(),
    originalSubtotalPaise: paiseSchema,
    taxBps: basisPointsSchema,
    taxPaise: paiseSchema,
    discountPaise: paiseSchema,
    finalPayablePaise: paiseSchema,
    paidAmountPaise: paiseSchema.default(0).optional(),
    status: z.enum(["unpaid", "partially_paid", "paid"]),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    paidAt: z.number().int().nonnegative().optional(),
  })
  .refine(
    (b) =>
      b.originalSubtotalPaise === 0 ||
      b.discountPaise < b.originalSubtotalPaise,
    {
      message: "Discount must be strictly less than originalSubtotalPaise.",
      path: ["discountPaise"],
    },
  );

export const paymentDocSchema = z.object({
  id: z.string().min(1),
  billId: z.string().min(1),
  restaurantId: z.string().min(1),
  branchId: z.string().min(1),
  idempotencyKey: z.string().min(8),
  providerReference: z.string().min(1).optional(),
  paymentUrl: z.string().min(1).optional(),
  upiUri: z.string().min(1).optional(),
  expiresAt: z.number().int().nonnegative().optional(),
  amountPaise: positivePaiseSchema,
  method: z.enum(["card", "cash", "upi"]),
  status: z.enum(["pending", "succeeded", "failed", "expired"]),
  processedByStaffId: z.string().min(1),
  createdAt: z.number().int().nonnegative(),
});

export const notificationDocSchema = z.object({
  id: z.string().min(1),
  restaurantId: z.string().min(1),
  branchId: z.string().min(1),
  type: z.enum(["info", "warning", "urgent", "success"]),
  title: z.string().min(1),
  message: z.string().min(1),
  targetTableId: z.string().min(1).optional(),
  sessionId: z.string().min(1).optional(),
  read: z.boolean(),
  createdAt: z.number().int().nonnegative(),
});

export const auditLogDocSchema = z.object({
  id: z.string().min(1),
  restaurantId: z.string().min(1),
  branchId: z.string().min(1),
  actorStaffId: z.string().min(1),
  actorRole: z.enum(["admin", "reception", "kitchen", "customer"]),
  action: z.string().min(1),
  targetCollection: z.string().min(1),
  targetId: z.string().min(1),
  summary: z.string().min(1),
  metadata: z.record(z.string(), z.unknown()).optional(),
  createdAt: z.number().int().nonnegative(),
});

export const idempotencyRecordSchema = z.object({
  key: z.string().min(8),
  restaurantId: z.string().min(1),
  branchId: z.string().min(1),
  operation: z.string().min(1),
  billId: z.string().min(1).optional(),
  amountPaise: positivePaiseSchema.optional(),
  method: z.enum(["card", "cash", "upi"]).optional(),
  providerReference: z.string().min(1).optional(),
  paymentAttemptId: z.string().min(1).optional(),
  sessionId: z.string().min(1).optional(),
  requestHash: z.string().min(1).optional(),
  status: z.enum(["in_progress", "completed", "failed"]),
  resultId: z.string().min(1).optional(),
  createdAt: z.number().int().nonnegative(),
  expiresAt: z.number().int().nonnegative(),
});

export type RestaurantDoc = z.infer<typeof restaurantDocSchema>;
export type BranchDoc = z.infer<typeof branchDocSchema>;
export type StaffDoc = z.infer<typeof staffDocSchema>;
export type TableDoc = z.infer<typeof tableDocSchema>;
export type TableSessionDoc = z.infer<typeof tableSessionDocSchema>;
export type CombinedGroupDoc = z.infer<typeof combinedGroupDocSchema>;
export type MenuCategoryDoc = z.infer<typeof menuCategoryDocSchema>;
export type MenuItemDoc = z.infer<typeof menuItemDocSchema>;
export type OrderItemSnapshot = z.infer<typeof orderItemSnapshotSchema>;
export type OrderDoc = z.infer<typeof orderDocSchema>;
export type BillDoc = z.infer<typeof billDocSchema>;
export type PaymentDoc = z.infer<typeof paymentDocSchema>;
export type NotificationDoc = z.infer<typeof notificationDocSchema>;
export type AuditLogDoc = z.infer<typeof auditLogDocSchema>;
export type IdempotencyRecord = z.infer<typeof idempotencyRecordSchema>;
