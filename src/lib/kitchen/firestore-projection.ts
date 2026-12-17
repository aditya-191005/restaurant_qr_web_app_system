import type { OrderDoc } from "../firestore/schemas.ts";
import type { KitchenTicket } from "./domain.ts";

export function toKitchenTicketView(order: OrderDoc): KitchenTicket {
  return {
    id: order.id,
    orderNumber: order.orderNumber,
    type: "dine-in",
    tableLabel: order.tableLabel,
    kitchenStatus: order.kitchenStatus,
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
  };
}
