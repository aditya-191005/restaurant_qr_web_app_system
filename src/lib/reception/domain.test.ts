import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatINR } from "../currency.ts";
import {
  TEMPORARY_COMBINE_TTL_MS,
  addOrderItem,
  applyOrderDiscount,
  assignReservation,
  calculateCombinedCapacity,
  combineTables,
  computeOrderTotals,
  getBlockingBillForRelease,
  handleReceptionWaiterAction,
  purgeExpiredTemporaryGroups,
  removeOrderItem,
  seatGuests,
  setTableStatus,
  setWaiterCallState,
  settleOrderBill,
  splitCombinedGroup,
  validateCombineTables,
  validateSplitGroup,
} from "./domain.ts";
import { createSeedReceptionState } from "./seed.ts";

describe("Reception Table Combination, Billing & Splitting Rules", () => {
  it("calculates combined capacity from actual table capacities", () => {
    const state = createSeedReceptionState(1_000_000);
    // Table 1 (2) + Table 4 (4) = 6
    const total = calculateCombinedCapacity(state.tables, ["t-m1", "t-m4"]);
    assert.equal(total, 6);
  });

  it("combines Table 1 and Table 4 without auto-including Table 2 or Table 3", () => {
    const state = createSeedReceptionState(1_000_000);
    const result = combineTables(
      state,
      { floorId: "main-dining", tableIds: ["t-m1", "t-m4"], note: "Family" },
      1_001_000,
    );

    assert.equal(result.ok, true);
    if (!result.ok) return;

    assert.equal(result.group.label, "Table 1 + Table 4");
    assert.equal(result.group.totalCapacity, 6);
    assert.deepEqual(result.group.tableIds, ["t-m1", "t-m4"]);
    assert.equal(result.group.floorId, "main-dining");

    const t1 = result.state.tables.find((t) => t.id === "t-m1");
    const t2 = result.state.tables.find((t) => t.id === "t-m2");
    const t3 = result.state.tables.find((t) => t.id === "t-m3");
    const t4 = result.state.tables.find((t) => t.id === "t-m4");
    assert.equal(t1?.combinedGroupId, result.group.id);
    assert.equal(t4?.combinedGroupId, result.group.id);
    assert.equal(t2?.combinedGroupId, undefined);
    assert.equal(t3?.combinedGroupId, undefined);
  });

  it("rejects combining tables across different floors", () => {
    const state = createSeedReceptionState(1_000_000);
    // t-m1 is main-dining, t-z1 is mezzanine
    const result = validateCombineTables(state, {
      floorId: "main-dining",
      tableIds: ["t-m1", "t-z1"],
    });

    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.code, "CROSS_FLOOR_FORBIDDEN");
  });

  it("rejects combining occupied, reserved, preparing, or cleaning tables", () => {
    const state = createSeedReceptionState(1_000_000);

    // t-m8 is occupied
    const occupied = validateCombineTables(state, {
      floorId: "main-dining",
      tableIds: ["t-m4", "t-m8"],
    });
    assert.equal(occupied.ok, false);
    if (!occupied.ok) assert.equal(occupied.code, "TABLE_UNAVAILABLE");

    // t-m6 is reserved
    const reserved = validateCombineTables(state, {
      floorId: "main-dining",
      tableIds: ["t-m4", "t-m6"],
    });
    assert.equal(reserved.ok, false);
    if (!reserved.ok) assert.equal(reserved.code, "TABLE_UNAVAILABLE");

    // t-m3 is preparing
    const preparing = validateCombineTables(state, {
      floorId: "main-dining",
      tableIds: ["t-m4", "t-m3"],
    });
    assert.equal(preparing.ok, false);
    if (!preparing.ok) assert.equal(preparing.code, "TABLE_UNAVAILABLE");

    // t-m9 is cleaning
    const cleaning = validateCombineTables(state, {
      floorId: "main-dining",
      tableIds: ["t-m4", "t-m9"],
    });
    assert.equal(cleaning.ok, false);
    if (!cleaning.ok) assert.equal(cleaning.code, "TABLE_UNAVAILABLE");
  });

  it("prevents duplicate or already-combined tables", () => {
    const state = createSeedReceptionState(1_000_000);
    const dupInput = validateCombineTables(state, {
      floorId: "main-dining",
      tableIds: ["t-m4", "t-m4"],
    });
    assert.equal(dupInput.ok, false);

    const combined = combineTables(state, {
      floorId: "main-dining",
      tableIds: ["t-m1", "t-m4"],
    });
    assert.equal(combined.ok, true);
    if (!combined.ok) return;

    const reuse = combineTables(combined.state, {
      floorId: "main-dining",
      tableIds: ["t-m4", "t-m5"],
    });
    assert.equal(reuse.ok, false);
    if (!reuse.ok) assert.equal(reuse.code, "ALREADY_COMBINED");
  });

  it("allows splitting an idle combined group back to individual tables", () => {
    const state = createSeedReceptionState(1_000_000);
    const combined = combineTables(state, {
      floorId: "main-dining",
      tableIds: ["t-m1", "t-m4"],
    });
    assert.equal(combined.ok, true);
    if (!combined.ok) return;

    const split = splitCombinedGroup(combined.state, combined.group.id);
    assert.equal(split.ok, true);
    if (!split.ok) return;

    assert.equal(split.state.combinedGroups.length, 0);
    const t1 = split.state.tables.find((t) => t.id === "t-m1");
    const t4 = split.state.tables.find((t) => t.id === "t-m4");
    assert.equal(t1?.combinedGroupId, undefined);
    assert.equal(t4?.combinedGroupId, undefined);
  });

  it("blocks splitting while guests are seated, order is active, or reservation is assigned", () => {
    const state = createSeedReceptionState(1_000_000);
    const combined = combineTables(state, {
      floorId: "main-dining",
      tableIds: ["t-m1", "t-m4"],
    });
    assert.equal(combined.ok, true);
    if (!combined.ok) return;

    const seated = seatGuests(combined.state, {
      targetType: "group",
      targetId: combined.group.id,
      guestName: "Hernandez Party",
      partySize: 6,
    });
    assert.equal(seated.ok, true);
    if (!seated.ok) return;

    const splitWhileSeated = validateSplitGroup(
      seated.state,
      combined.group.id,
    );
    assert.equal(splitWhileSeated.ok, false);
    if (!splitWhileSeated.ok) {
      assert.equal(splitWhileSeated.code, "UNSAFE_SPLIT");
    }

    const withOrder = addOrderItem(seated.state, {
      targetType: "group",
      targetId: combined.group.id,
      itemName: "Truffle Fries",
      qty: 2,
      price: 14,
    });
    assert.equal(withOrder.ok, true);
    if (!withOrder.ok) return;

    const splitWithOrder = validateSplitGroup(
      withOrder.state,
      combined.group.id,
    );
    assert.equal(splitWithOrder.ok, false);
    if (!splitWithOrder.ok) {
      assert.equal(splitWithOrder.code, "UNSAFE_SPLIT");
    }

    const reserved = assignReservation(combined.state, {
      targetType: "group",
      targetId: combined.group.id,
      guestName: "Park Family",
      partySize: 6,
      timeLabel: "20:30",
    });
    assert.equal(reserved.ok, true);
    if (!reserved.ok) return;

    const splitWhileReserved = validateSplitGroup(
      reserved.state,
      combined.group.id,
    );
    assert.equal(splitWhileReserved.ok, false);
    if (!splitWhileReserved.ok) {
      assert.equal(splitWhileReserved.code, "UNSAFE_SPLIT");
    }
  });

  it("handles grouped billing, discounts, item removal, settling, and waiter calls", () => {
    const state = createSeedReceptionState(1_000_000);
    const combined = combineTables(state, {
      floorId: "main-dining",
      tableIds: ["t-m1", "t-m4"],
    });
    assert.equal(combined.ok, true);
    if (!combined.ok) return;

    const seated = seatGuests(combined.state, {
      targetType: "group",
      targetId: combined.group.id,
      guestName: "Vance Family",
      partySize: 5,
    });
    assert.equal(seated.ok, true);
    if (!seated.ok) return;

    const withWaiter = setWaiterCallState(seated.state, {
      targetType: "group",
      targetId: combined.group.id,
      requested: true,
    });
    assert.equal(withWaiter.ok, true);
    if (!withWaiter.ok) return;
    assert.equal(withWaiter.state.combinedGroups[0]?.waiterCallRequested, true);

    const resolvedWaiter = setWaiterCallState(withWaiter.state, {
      targetType: "group",
      targetId: combined.group.id,
      requested: false,
    });
    assert.equal(resolvedWaiter.ok, true);
    if (!resolvedWaiter.ok) return;
    assert.equal(
      resolvedWaiter.state.combinedGroups[0]?.waiterCallRequested,
      false,
    );

    const ordered = addOrderItem(resolvedWaiter.state, {
      targetType: "group",
      targetId: combined.group.id,
      itemName: "Pasta",
      qty: 2,
      price: 25,
    });
    assert.equal(ordered.ok, true);
    if (!ordered.ok) return;

    const groupOrderId = ordered.state.combinedGroups[0]?.activeOrderId;
    assert.ok(groupOrderId);

    const discounted = applyOrderDiscount(ordered.state, {
      orderId: groupOrderId,
      discountAmount: 10,
    });
    assert.equal(discounted.ok, true);
    if (!discounted.ok) return;

    const orderObj = discounted.state.orders.find((o) => o.id === groupOrderId);
    assert.ok(orderObj);
    const totals = computeOrderTotals(orderObj);
    assert.equal(totals.subtotal, 50);
    assert.equal(totals.discountAmount, 10);
    assert.equal(totals.taxAmount, 3.4);
    assert.equal(totals.finalTotal, 43.4);

    // Settling bill ends session and restores Table 1 and Table 4 individually
    const settled = settleOrderBill(discounted.state, {
      orderId: groupOrderId,
      paymentMethod: "card",
    });
    assert.equal(settled.ok, true);
    if (!settled.ok) return;

    assert.equal(settled.state.combinedGroups.length, 0);
    const t1 = settled.state.tables.find((t) => t.id === "t-m1");
    const t4 = settled.state.tables.find((t) => t.id === "t-m4");
    assert.equal(t1?.combinedGroupId, undefined);
    assert.equal(t4?.combinedGroupId, undefined);
    assert.equal(t1?.status, "available");
    assert.equal(t4?.status, "available");

    // Verify removeOrderItem on an unpaid order
    const ord2 = state.orders.find((o) => o.id === "ord-2");
    assert.ok(ord2);
    const removed = removeOrderItem(state, {
      orderId: "ord-2",
      itemId: ord2.items[0].id,
    });
    assert.equal(removed.ok, true);
    if (!removed.ok) return;
    assert.equal(
      removed.state.orders.find((o) => o.id === "ord-2")?.items.length,
      1,
    );
  });

  it("assigns a table without party name or guest count using full capacity", () => {
    const state = createSeedReceptionState(1_000_000);
    // t-m4 has capacity 4
    const assigned = seatGuests(
      state,
      {
        targetType: "table",
        targetId: "t-m4",
      },
      1_005_000,
    );
    assert.equal(assigned.ok, true);
    if (!assigned.ok) return;

    const t4 = assigned.state.tables.find((t) => t.id === "t-m4");
    assert.equal(t4?.status, "occupied");
    assert.equal(t4?.partySize, 4);
  });

  it("handles customer assistance request, reception request-staff-assistance, and resolve-staff-assistance", () => {
    const state = createSeedReceptionState(1_000_000);
    const requested = setWaiterCallState(
      state,
      { targetType: "table", targetId: "t-m2", requested: true },
      1_010_000,
    );
    assert.equal(requested.ok, true);
    if (!requested.ok) return;
    assert.equal(
      requested.state.tables.find((t) => t.id === "t-m2")?.waiterStatus,
      "requested",
    );

    const sent = handleReceptionWaiterAction(
      requested.state,
      { targetType: "table", targetId: "t-m2", mode: "send" },
      1_020_000,
    );
    assert.equal(sent.ok, true);
    if (!sent.ok) return;
    assert.equal(
      sent.state.tables.find((t) => t.id === "t-m2")?.waiterStatus,
      "dispatched",
    );

    const resolved = handleReceptionWaiterAction(
      sent.state,
      { targetType: "table", targetId: "t-m2", mode: "resolve" },
      1_030_000,
    );
    assert.equal(resolved.ok, true);
    if (!resolved.ok) return;
    const t2 = resolved.state.tables.find((t) => t.id === "t-m2");
    assert.equal(t2?.waiterCallRequested, false);
    assert.equal(t2?.waiterStatus, undefined);
  });

  it("enforces strict discount validation (< original bill subtotal and >= 0)", () => {
    const state = createSeedReceptionState(1_000_000);
    const assigned = seatGuests(state, {
      targetType: "table",
      targetId: "t-m4",
    });
    assert.equal(assigned.ok, true);
    if (!assigned.ok) return;

    const ordered = addOrderItem(assigned.state, {
      targetType: "table",
      targetId: "t-m4",
      itemName: "Chef Tasting",
      qty: 1,
      price: 1000,
    });
    assert.equal(ordered.ok, true);
    if (!ordered.ok) return;

    const orderId = ordered.state.tables.find(
      (t) => t.id === "t-m4",
    )?.activeOrderId;
    if (!orderId) {
      assert.fail("Expected activeOrderId");
    }

    for (const validDiscount of [100, 500, 999]) {
      const okRes = applyOrderDiscount(ordered.state, {
        orderId,
        discountAmount: validDiscount,
      });
      assert.equal(okRes.ok, true);
      if (okRes.ok) {
        const idx = okRes.state.orders.findIndex((o) => o.id === orderId);
        assert.notEqual(idx, -1);
        assert.equal(okRes.state.orders[idx]?.discountAmount, validDiscount);
        assert.ok((okRes.state.orders[idx]?.totalAmount ?? 0) > 0);
      }
    }

    for (const invalidDiscount of [-10, 1000, 1200]) {
      const badRes = applyOrderDiscount(ordered.state, {
        orderId,
        discountAmount: invalidDiscount,
      });
      assert.equal(badRes.ok, false);
      if (!badRes.ok) {
        assert.equal(badRes.code, "INVALID_INPUT");
      }
    }
  });

  it("combines three capacity-4 tables into capacity 12 and expires unassigned groups after 2 minutes", () => {
    const t0 = 1_000_000;
    const state = createSeedReceptionState(t0);

    // M1 (t-z1, 4) + M2 (t-z2, 4) + M5 (t-z5, 4) = 12 seats on mezzanine
    const combined = combineTables(
      state,
      {
        floorId: "mezzanine",
        tableIds: ["t-z1", "t-z2", "t-z5"],
      },
      t0,
    );
    assert.equal(combined.ok, true);
    if (!combined.ok) return;

    assert.equal(combined.group.totalCapacity, 12);
    assert.equal(combined.group.isTemporary, true);
    assert.equal(combined.group.expiresAt, t0 + TEMPORARY_COMBINE_TTL_MS);

    // Before 2 minutes (e.g. +90s), group must remain active
    const beforeExpiry = purgeExpiredTemporaryGroups(
      combined.state,
      t0 + 90_000,
    );
    assert.equal(beforeExpiry.expiredLabels.length, 0);
    assert.equal(beforeExpiry.state.combinedGroups.length, 1);

    // At 2 minutes (+120s), unassigned temporary group auto-splits & unrelated occupied tables stay untouched
    const afterExpiry = purgeExpiredTemporaryGroups(
      combined.state,
      t0 + TEMPORARY_COMBINE_TTL_MS,
    );
    assert.equal(afterExpiry.expiredLabels.length, 1);
    assert.equal(afterExpiry.state.combinedGroups.length, 0);

    for (const id of ["t-z1", "t-z2", "t-z5"]) {
      const tbl = afterExpiry.state.tables.find((t) => t.id === id);
      assert.equal(tbl?.combinedGroupId, undefined);
      assert.equal(tbl?.status, "available");
    }

    // Unrelated occupied table (t-m2) and active order (ord-2) remain unaffected
    const t2 = afterExpiry.state.tables.find((t) => t.id === "t-m2");
    assert.equal(t2?.status, "occupied");
    assert.ok(afterExpiry.state.orders.some((o) => o.id === "ord-2"));
  });

  it("keeps combined group active after customer assignment even past 2 minutes", () => {
    const t0 = 1_000_000;
    const state = createSeedReceptionState(t0);

    const combined = combineTables(
      state,
      {
        floorId: "mezzanine",
        tableIds: ["t-z1", "t-z2", "t-z5"],
      },
      t0,
    );
    assert.equal(combined.ok, true);
    if (!combined.ok) return;

    // Assign customer at +45s
    const assigned = seatGuests(
      combined.state,
      {
        targetType: "group",
        targetId: combined.group.id,
        guestName: "Sharma Family",
      },
      t0 + 45_000,
    );
    assert.equal(assigned.ok, true);
    if (!assigned.ok) return;

    assert.equal(assigned.state.combinedGroups[0]?.isTemporary, false);
    assert.equal(assigned.state.combinedGroups[0]?.expiresAt, undefined);

    // Past 2 minutes (+5 minutes), assigned group is NOT expired
    const later = purgeExpiredTemporaryGroups(assigned.state, t0 + 300_000);
    assert.equal(later.expiredLabels.length, 0);
    assert.equal(later.state.combinedGroups.length, 1);
    assert.equal(later.state.combinedGroups[0]?.status, "occupied");
  });

  it("formats Indian Rupee amounts with Indian numbering grouping", () => {
    assert.equal(formatINR(125000), "₹1,25,000.00");
    assert.equal(formatINR(3200.75), "₹3,200.75");
  });

  it("blocks releasing standalone and combined tables while an unpaid bill exists, and allows release when no bill or paid", () => {
    const state = createSeedReceptionState(1_000_000);

    // 1. Table with no generated bill can be assigned and released normally
    const assignedNoBill = seatGuests(state, {
      targetType: "table",
      targetId: "t-m4",
    });
    assert.equal(assignedNoBill.ok, true);
    if (!assignedNoBill.ok) return;

    assert.equal(
      getBlockingBillForRelease(assignedNoBill.state, "table", "t-m4"),
      null,
    );
    const releasedNoBill = setTableStatus(assignedNoBill.state, {
      targetType: "table",
      targetId: "t-m4",
      nextStatus: "available",
    });
    assert.equal(releasedNoBill.ok, true);

    // 2. Standalone table with unpaid bill (t-m2 / ord-1) cannot be released
    assert.ok(getBlockingBillForRelease(state, "table", "t-m2"));
    const blockedStandalone = setTableStatus(state, {
      targetType: "table",
      targetId: "t-m2",
      nextStatus: "available",
    });
    assert.equal(blockedStandalone.ok, false);
    if (!blockedStandalone.ok) {
      assert.equal(blockedStandalone.code, "INVALID_STATE");
    }

    // 3. Settling payment allows release / marks table available
    const paidStandalone = settleOrderBill(state, {
      orderId: "ord-1",
      paymentMethod: "card",
    });
    assert.equal(paidStandalone.ok, true);
    if (!paidStandalone.ok) return;
    assert.equal(
      paidStandalone.state.tables.find((t) => t.id === "t-m2")?.status,
      "available",
    );

    // 4. Combined group with unpaid bill cannot be released until settled
    const combined = combineTables(state, {
      floorId: "main-dining",
      tableIds: ["t-m1", "t-m4"],
    });
    assert.equal(combined.ok, true);
    if (!combined.ok) return;

    const assignedGroup = seatGuests(combined.state, {
      targetType: "group",
      targetId: combined.group.id,
    });
    assert.equal(assignedGroup.ok, true);
    if (!assignedGroup.ok) return;

    const orderedGroup = addOrderItem(assignedGroup.state, {
      targetType: "group",
      targetId: combined.group.id,
      itemName: "Paneer Tikka",
      qty: 2,
      price: 250,
    });
    assert.equal(orderedGroup.ok, true);
    if (!orderedGroup.ok) return;

    assert.ok(
      getBlockingBillForRelease(orderedGroup.state, "group", combined.group.id),
    );
    const blockedGroup = setTableStatus(orderedGroup.state, {
      targetType: "group",
      targetId: combined.group.id,
      nextStatus: "available",
    });
    assert.equal(blockedGroup.ok, false);
    if (!blockedGroup.ok) {
      assert.equal(blockedGroup.code, "INVALID_STATE");
    }

    const groupOrderId = orderedGroup.state.combinedGroups[0]?.activeOrderId;
    if (!groupOrderId) assert.fail("Expected groupOrderId");
    const paidGroup = settleOrderBill(orderedGroup.state, {
      orderId: groupOrderId,
      paymentMethod: "upi",
    });
    assert.equal(paidGroup.ok, true);
    if (!paidGroup.ok) return;
    assert.equal(paidGroup.state.combinedGroups.length, 0);
    assert.equal(
      paidGroup.state.tables.find((t) => t.id === "t-m1")?.status,
      "available",
    );
    assert.equal(
      paidGroup.state.tables.find((t) => t.id === "t-m4")?.status,
      "available",
    );
  });
});
