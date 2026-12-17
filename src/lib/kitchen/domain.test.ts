import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createSeedReceptionState } from "../reception/seed.ts";
import { deriveKitchenTickets, transitionKitchenTicket } from "./domain.ts";

describe("Kitchen Display System (KDS) Ticket Workflow", () => {
  it("derives deduplicated active tickets and excludes served/paid orders", () => {
    const state = createSeedReceptionState(1_000_000);
    // ord-1 is served; ord-2 (queued), ord-4 (preparing), ord-3 (ready), ord-5 (ready) are active
    const duplicatedOrders = [...state.orders, state.orders[1]];
    const tickets = deriveKitchenTickets(duplicatedOrders);

    assert.equal(tickets.length, 4);
    assert.equal(
      tickets.some((t) => t.id === "ord-1"),
      false,
    );
    assert.equal(
      tickets.find((t) => t.id === "ord-2")?.kitchenStatus,
      "queued",
    );
    assert.equal(
      tickets.find((t) => t.id === "ord-4")?.kitchenStatus,
      "preparing",
    );
    assert.equal(tickets.find((t) => t.id === "ord-3")?.kitchenStatus, "ready");
  });

  it("transitions Queued -> Preparing -> Ready and rolls up to parent ReceptionOrder", () => {
    const t0 = 1_000_000;
    const state = createSeedReceptionState(t0);

    // 1. Start Preparing on ord-2 (queued)
    const started = transitionKitchenTicket(
      state,
      { ticketId: "ord-2", action: "start_preparing" },
      t0 + 10_000,
    );
    assert.equal(started.ok, true);
    if (!started.ok) return;

    assert.equal(started.ticket.kitchenStatus, "preparing");
    assert.equal(started.ticket.prepStartedAt, t0 + 10_000);
    const parentAfterStart = started.state.orders.find((o) => o.id === "ord-2");
    assert.equal(parentAfterStart?.status, "preparing");

    // 2. Mark Ready on ord-2 (preparing)
    const readied = transitionKitchenTicket(
      started.state,
      { ticketId: "ord-2", action: "mark_ready" },
      t0 + 60_000,
    );
    assert.equal(readied.ok, true);
    if (!readied.ok) return;

    assert.equal(readied.ticket.kitchenStatus, "ready");
    assert.equal(readied.ticket.readyAt, t0 + 60_000);
    const parentAfterReady = readied.state.orders.find((o) => o.id === "ord-2");
    assert.equal(parentAfterReady?.status, "ready");
  });

  it("recalls a Ready ticket back to Preparing and updates parent order status", () => {
    const t0 = 1_000_000;
    const state = createSeedReceptionState(t0);

    // ord-3 starts as ready
    const recalled = transitionKitchenTicket(
      state,
      { ticketId: "ord-3", action: "recall" },
      t0 + 30_000,
    );
    assert.equal(recalled.ok, true);
    if (!recalled.ok) return;

    assert.equal(recalled.ticket.kitchenStatus, "preparing");
    assert.equal(recalled.ticket.readyAt, undefined);
    const parentAfterRecall = recalled.state.orders.find(
      (o) => o.id === "ord-3",
    );
    assert.equal(parentAfterRecall?.status, "preparing");
  });

  it("rejects invalid state transitions", () => {
    const state = createSeedReceptionState(1_000_000);

    // Cannot mark queued ticket (ord-2) ready directly without starting preparation
    const invalidReady = transitionKitchenTicket(state, {
      ticketId: "ord-2",
      action: "mark_ready",
    });
    assert.equal(invalidReady.ok, false);
    if (!invalidReady.ok) assert.equal(invalidReady.code, "INVALID_STATE");

    // Cannot recall a queued ticket
    const invalidRecall = transitionKitchenTicket(state, {
      ticketId: "ord-2",
      action: "recall",
    });
    assert.equal(invalidRecall.ok, false);
    if (!invalidRecall.ok) assert.equal(invalidRecall.code, "INVALID_STATE");
  });
});
