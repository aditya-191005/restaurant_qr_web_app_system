import type { DomainResult } from "../reception/domain.ts";
import type {
  KitchenTicketStatus,
  OrderType,
  ReceptionOrder,
  ReceptionState,
} from "../reception/types.ts";

export interface KitchenTicketItem {
  id: string;
  name: string;
  qty: number;
  specialInstructions?: string;
  allergyWarning?: string;
}

export interface KitchenTicket {
  id: string;
  orderNumber: string;
  type: OrderType;
  tableLabel: string;
  kitchenStatus: KitchenTicketStatus;
  createdAt: number;
  prepStartedAt?: number;
  readyAt?: number;
  items: KitchenTicketItem[];
  specialInstructions?: string;
  allergyWarning?: string;
}

export type KitchenTransitionAction =
  "start_preparing" | "mark_ready" | "recall" | "mark_served";

function resolveKitchenStatus(order: ReceptionOrder): KitchenTicketStatus {
  if (order.kitchenStatus) {
    return order.kitchenStatus;
  }
  return order.status === "ready" ? "ready" : "queued";
}

/**
 * Derives deduplicated, kitchen-scoped tickets from active persisted orders.
 * Excludes served/paid orders and omits billing or customer-PII fields.
 */
export function deriveKitchenTickets(
  orders: readonly ReceptionOrder[],
): KitchenTicket[] {
  const seen = new Set<string>();
  const tickets: KitchenTicket[] = [];

  for (const order of orders) {
    if (order.status === "served" || order.paid === true) {
      continue;
    }
    if (order.items.length === 0 || seen.has(order.id)) {
      continue;
    }
    seen.add(order.id);

    tickets.push({
      id: order.id,
      orderNumber: order.orderNumber,
      type: order.type,
      tableLabel: order.tableLabel,
      kitchenStatus: resolveKitchenStatus(order),
      createdAt: order.createdAt,
      prepStartedAt: order.prepStartedAt,
      readyAt: order.readyAt,
      specialInstructions: order.specialInstructions,
      allergyWarning: order.allergyWarning,
      items: order.items.map((item) => ({
        id: item.id,
        name: item.name,
        qty: item.qty,
        specialInstructions: item.specialInstructions,
        allergyWarning: item.allergyWarning,
      })),
    });
  }

  return tickets.sort((a, b) => a.createdAt - b.createdAt);
}

/**
 * Transitions a kitchen ticket along Queued -> Preparing -> Ready (with Recall -> Preparing)
 * and rolls up preparation status to the parent ReceptionOrder.
 */
export function transitionKitchenTicket(
  state: ReceptionState,
  input: { ticketId: string; action: KitchenTransitionAction },
  now: number = Date.now(),
): DomainResult<{ state: ReceptionState; ticket: KitchenTicket }> {
  const order = state.orders.find((o) => o.id === input.ticketId);
  if (!order) {
    return {
      ok: false,
      code: "NOT_FOUND",
      reason: "Kitchen ticket was not found.",
    };
  }

  if (order.status === "served" || order.paid === true) {
    return {
      ok: false,
      code: "INVALID_STATE",
      reason: `Order ${order.orderNumber} is already completed.`,
    };
  }

  const currentStatus = resolveKitchenStatus(order);
  let nextKitchenStatus: KitchenTicketStatus;
  let nextParentStatus: ReceptionOrder["status"];
  let nextPrepStartedAt = order.prepStartedAt;
  let nextReadyAt = order.readyAt;

  if (input.action === "start_preparing") {
    if (currentStatus !== "queued") {
      return {
        ok: false,
        code: "INVALID_STATE",
        reason: `Ticket ${order.orderNumber} is already ${currentStatus}.`,
      };
    }
    nextKitchenStatus = "preparing";
    nextParentStatus = "preparing";
    nextPrepStartedAt = order.prepStartedAt ?? now;
    nextReadyAt = undefined;
  } else if (input.action === "mark_ready") {
    if (currentStatus !== "preparing") {
      return {
        ok: false,
        code: "INVALID_STATE",
        reason: `Start preparing ${order.orderNumber} before marking it ready.`,
      };
    }
    nextKitchenStatus = "ready";
    nextParentStatus = "ready";
    nextPrepStartedAt = order.prepStartedAt ?? order.createdAt;
    nextReadyAt = now;
  } else {
    // recall
    if (currentStatus !== "ready") {
      return {
        ok: false,
        code: "INVALID_STATE",
        reason: `Only ready tickets can be recalled to preparing.`,
      };
    }
    nextKitchenStatus = "preparing";
    nextParentStatus = "preparing";
    nextPrepStartedAt = order.prepStartedAt ?? now;
    nextReadyAt = undefined;
  }

  const nextOrders = state.orders.map((o) =>
    o.id === order.id
      ? {
          ...o,
          kitchenStatus: nextKitchenStatus,
          status: nextParentStatus,
          prepStartedAt: nextPrepStartedAt,
          readyAt: nextReadyAt,
        }
      : o,
  );

  const nextNotifications =
    nextKitchenStatus === "ready"
      ? [
          {
            id: `notif-${now}-${Math.random().toString(36).slice(2, 7)}`,
            type: "warning" as const,
            title: `Order ${order.orderNumber} Ready`,
            message: `${order.tableLabel} is ready at the kitchen pass.`,
            createdAt: now,
            read: false,
            targetTableId: order.tableId,
          },
          ...state.notifications,
        ].slice(0, 24)
      : state.notifications;

  const nextState: ReceptionState = {
    ...state,
    orders: nextOrders,
    notifications: nextNotifications,
    updatedAt: now,
  };

  const updatedTicket = deriveKitchenTickets(nextOrders).find(
    (t) => t.id === order.id,
  );
  if (!updatedTicket) {
    return {
      ok: false,
      code: "NOT_FOUND",
      reason: "Updated ticket could not be resolved.",
    };
  }

  return {
    ok: true,
    ticket: updatedTicket,
    state: nextState,
  };
}
