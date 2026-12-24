import type {
  BillDoc,
  BranchDoc,
  CombinedGroupDoc,
  MenuItemDoc,
  NotificationDoc,
  OrderDoc,
  PaymentDoc,
  TableDoc,
  TableSessionDoc,
} from "../firestore/schemas.ts";
import { paiseToRupees } from "../firestore/schemas.ts";
import type {
  CombinedTableGroup,
  Floor,
  MenuItem,
  ReceptionNotification,
  ReceptionOrder,
  ReceptionState,
  RestaurantTable,
} from "./types.ts";

export interface ReceptionProjectionInput {
  branch: Pick<
    BranchDoc,
    "name" | "defaultTaxBps" | "operatingStatus" | "floors"
  > | null;
  tables: TableDoc[];
  combinedGroups: CombinedGroupDoc[];
  sessions: TableSessionDoc[];
  orders: OrderDoc[];
  bills: BillDoc[];
  pendingPayments?: PaymentDoc[];
  menuItems: MenuItemDoc[];
  notifications: NotificationDoc[];
}

export function projectReceptionStateFromSnapshot(
  snapshot: ReceptionProjectionInput,
  now: number = Date.now(),
): ReceptionState {
  const sessionsById = new Map(snapshot.sessions.map((s) => [s.id, s]));
  const billsByOrderId = new Map<string, BillDoc>();
  const billsBySessionId = new Map<string, BillDoc>();
  for (const b of snapshot.bills) {
    billsByOrderId.set(b.orderId, b);
    for (const oid of b.orderIds ?? []) {
      billsByOrderId.set(oid, b);
    }
    if (b.status !== "paid" || !billsBySessionId.has(b.sessionId)) {
      billsBySessionId.set(b.sessionId, b);
    }
  }
  const pendingPaymentByBillId = new Map<string, PaymentDoc>();
  for (const p of snapshot.pendingPayments ?? []) {
    if (!pendingPaymentByBillId.has(p.billId)) {
      pendingPaymentByBillId.set(p.billId, p);
    }
  }
  const defaultTaxBps = snapshot.branch?.defaultTaxBps ?? 500;

  const tables: RestaurantTable[] = snapshot.tables.map((t) => {
    const sess = t.activeSessionId
      ? sessionsById.get(t.activeSessionId)
      : undefined;
    const waiterCallRequested = Boolean(sess?.assistanceRequested);
    const waiterStatus =
      sess?.assistanceStatus === "dispatched"
        ? "dispatched"
        : sess?.assistanceStatus === "requested"
          ? "requested"
          : undefined;

    return {
      id: t.id,
      number: t.number,
      qrCodeId: t.qrCodeId,
      floorId: t.floorId,
      shape: t.shape,
      x: t.x,
      y: t.y,
      width: t.width,
      height: t.height,
      capacity: t.capacity,
      status: t.status,
      seatedAt: sess?.openedAt,
      activeSessionId: t.activeSessionId,
      activeOrderId: sess?.activeOrderId,
      combinedGroupId: t.combinedGroupId,
      isActive: t.isActive,
      waiterCallRequested,
      waiterCallAt: sess?.assistanceRequestedAt,
      waiterStatus,
      waiterDispatchedAt: sess?.assistanceDispatchedAt,
      history: [],
    };
  });

  const combinedGroups: CombinedTableGroup[] = snapshot.combinedGroups.map(
    (g) => {
      const sess = g.activeSessionId
        ? sessionsById.get(g.activeSessionId)
        : undefined;
      const waiterCallRequested = Boolean(sess?.assistanceRequested);
      const waiterStatus =
        sess?.assistanceStatus === "dispatched"
          ? "dispatched"
          : sess?.assistanceStatus === "requested"
            ? "requested"
            : undefined;

      return {
        id: g.id,
        label: g.label,
        floorId: g.floorId,
        tableIds: g.tableIds,
        totalCapacity: g.totalCapacity,
        status: g.status,
        createdAt: g.createdAt,
        isTemporary: g.isTemporary,
        expiresAt: g.expiresAt,
        seatedAt: sess?.openedAt,
        activeSessionId: g.activeSessionId,
        activeOrderId: sess?.activeOrderId,
        waiterCallRequested,
        waiterCallAt: sess?.assistanceRequestedAt,
        waiterStatus,
        waiterDispatchedAt: sess?.assistanceDispatchedAt,
      };
    },
  );

  const tableFloorMap = new Map(tables.map((t) => [t.id, t.floorId]));
  const groupFloorMap = new Map(combinedGroups.map((g) => [g.id, g.floorId]));

  const orders: ReceptionOrder[] = snapshot.orders.map((o) => {
    const bill = billsByOrderId.get(o.id) ?? billsBySessionId.get(o.sessionId);
    const pending = bill ? pendingPaymentByBillId.get(bill.id) : undefined;
    const subtotalPaise = o.items.reduce(
      (sum, it) => sum + it.pricePaise * it.qty,
      0,
    );
    const taxRate = (bill?.taxBps ?? defaultTaxBps) / 10_000;
    const totalPaise = bill
      ? bill.finalPayablePaise
      : subtotalPaise + Math.round((subtotalPaise * defaultTaxBps) / 10_000);
    const paidAmountPaise = bill?.paidAmountPaise ?? 0;
    const remainingPaise = Math.max(0, totalPaise - paidAmountPaise);

    return {
      id: o.id,
      orderNumber: o.orderNumber,
      sessionId: o.sessionId,
      type: "dine-in",
      floorId: o.tableId
        ? tableFloorMap.get(o.tableId)
        : o.combinedGroupId
          ? groupFloorMap.get(o.combinedGroupId)
          : undefined,
      tableId: o.tableId,
      combinedGroupId: o.combinedGroupId,
      tableLabel: o.tableLabel,
      customerName: o.customerName ?? o.tableLabel,
      items: o.items.map((it) => ({
        id: it.id,
        name: it.name,
        qty: it.qty,
        price: paiseToRupees(it.pricePaise),
        specialInstructions: it.specialInstructions,
        allergyWarning: it.allergyWarning,
      })),
      status:
        o.status === "queued"
          ? "preparing"
          : o.status === "cancelled"
            ? "served"
            : o.status,
      kitchenStatus: o.kitchenStatus,
      createdAt: o.createdAt,
      prepStartedAt: o.prepStartedAt,
      readyAt: o.readyAt,
      specialInstructions: o.specialInstructions,
      allergyWarning: o.allergyWarning,
      subtotalAmount: paiseToRupees(subtotalPaise),
      taxRate,
      discountAmount: bill ? paiseToRupees(bill.discountPaise) : 0,
      totalAmount: paiseToRupees(totalPaise),
      paid: o.paid || bill?.status === "paid",
      paidAmount: paiseToRupees(paidAmountPaise),
      remainingAmount: paiseToRupees(remainingPaise),
      billId: bill?.id,
      billStatus: bill?.status,
      pendingPayment: pending
        ? {
            billId: pending.billId,
            paymentId: pending.id,
            amountPaise: pending.amountPaise,
            paymentUrl: pending.paymentUrl,
            upiUri: pending.upiUri,
            expiresAt: pending.expiresAt,
          }
        : undefined,
    };
  });

  const menuItems: MenuItem[] = snapshot.menuItems.map((m) => ({
    id: m.id,
    categoryId: m.categoryId,
    name: m.name,
    description: m.description,
    price: paiseToRupees(m.pricePaise),
    imageUrl: m.imageUrl,
    isAvailable: m.isAvailable,
    createdAt: m.createdAt,
    updatedAt: m.updatedAt,
  }));

  const notifications: ReceptionNotification[] = snapshot.notifications.map(
    (n) => ({
      id: n.id,
      type: n.type,
      title: n.title,
      message: n.message,
      createdAt: n.createdAt,
      read: n.read,
      targetTableId: n.targetTableId,
    }),
  );

  const branchFloorMap = new Map(
    (snapshot.branch?.floors ?? []).map((f) => [f.id, f]),
  );
  const activeFloors: Floor[] = [];
  const seenFloorIds = new Set<string>();
  for (const t of tables) {
    if (!seenFloorIds.has(t.floorId)) {
      seenFloorIds.add(t.floorId);
      const matched = branchFloorMap.get(t.floorId);
      activeFloors.push(
        matched ?? {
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

  return {
    operatingStatus: snapshot.branch?.operatingStatus ?? "open",
    restaurantName: snapshot.branch?.name ?? "Mise Restaurant",
    floors: activeFloors,
    tables,
    combinedGroups,
    orders,
    reservations: [],
    waitlist: [],
    notifications,
    menuCategories: [],
    menuItems,
    staffMembers: [],
    updatedAt: now,
  };
}
