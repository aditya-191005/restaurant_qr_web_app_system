import type { Floor, ReceptionState } from "./types.ts";

/**
 * Default floor layout configuration (structural zones, not operational records).
 */
export const DEFAULT_FLOORS: Floor[] = [];

/**
 * Clean empty operational state with zero fabricated business records.
 */
export function createEmptyReceptionState(
  now: number = Date.now(),
): ReceptionState {
  return {
    restaurantName: "Restro",
    operatingStatus: "open",
    floors: DEFAULT_FLOORS,
    tables: [],
    combinedGroups: [],
    orders: [],
    reservations: [],
    waitlist: [],
    notifications: [],
    menuCategories: [],
    menuItems: [],
    staffMembers: [],
    updatedAt: now,
  };
}
