# Mise — State Machines & Transaction Boundaries (Finalized)

---

## 1. Table Occupancy & Table Session

```mermaid
stateDiagram-v2
    [*] --> available : Created by Admin
    available --> occupied : Assign Table / Combined Group (Transaction)
    occupied --> available : Release Table / Group (Only if no unpaid bill)
    available --> [*] : Delete Table (2s Hold, no active order/bill)
```

- **Transactional Invariants**:
  - `assignTable`: Verifies `table.isActive !== false`, `table.status === "available"`, `!table.combinedGroupId`; opens `TableSession` (`status: "active"`, `customerAccessVersion: 1`) and sets `table.status = "occupied"`.
  - `releaseTable`: Verifies no `Bill` with `status !== "paid"` exists for the session; closes `TableSession` (`status: "closed"`, invalidating all customer QR sessions for that `sessionId`); restores table(s) to `"available"`.
  - `deleteTable`: Verifies `table.status === "available"`, `!table.combinedGroupId`, `!table.activeOrderId`, and no unpaid/pending bill exists before removing the table while preserving historical orders/bills.

---

## 2. Combined Table Group Lifecycle

```mermaid
stateDiagram-v2
    [*] --> temporary : Combine 2+ available same-floor tables (expiresAt = now + 2m)
    temporary --> active_occupied : Assign Guests before expiresAt
    temporary --> expired_split : 2m timer expires OR lazy cleanup on read/write
    active_occupied --> split_released : Release Group (Requires paid bill or no bill)
```

- Manual `splitGroup` is **rejected** while `status === "occupied"` or `activeOrderId` exists.

---

## 3. Staff Assistance Request Lifecycle (Operational Notification)

```mermaid
stateDiagram-v2
    [*] --> none
    none --> requested : Customer QR triggers assistance on active session
    requested --> dispatched : Reception clicks "Request Staff Assistance"
    requested --> resolved : Reception resolves directly
    dispatched --> resolved : Reception clicks "Resolve Request"
    resolved --> none : Cleared on TableSession
```

- Tied strictly to `TableSession` and operational `Notification`s—no waiter user account is involved.

---

## 4. Orders & Catalog-Only Order Items

- **Order (`Order.status`)**: `preparing ↔ ready → served`.
- **Order Items (`Order.items[]`)**:
  - Append-only via `menuItemId` + `qty` (server validates `MenuItem.isAvailable === true` and copies `name` and `pricePaise`).
  - Arbitrary dish names/prices and item deletion from Reception Billing are **rejected**.

---

## 5. Kitchen Tickets (`Order.kitchenStatus`)

```mermaid
stateDiagram-v2
    [*] --> queued : Order created / new catalog item added
    queued --> preparing : Start Preparing (sets prepStartedAt)
    preparing --> ready : Mark Ready (sets readyAt)
    ready --> preparing : Recall (clears readyAt)
    ready --> [*] : Parent Order served / paid
```

- Direct `queued → ready` and `recall` from non-`ready` states are **rejected**.

---

## 6. Bills & Payments

- **Bill (`Bill.status`)**: `unpaid → partially_paid (future) → paid`.
- **Discount & Arithmetic Rule**: All money uses integer paise (`100 paise = ₹1.00`) and percentages use integer basis points (`100 bps = 1%`). `0 <= discountPaise < originalSubtotalPaise`; `taxPaise = Math.round((originalSubtotalPaise * taxBps) / 10_000)`; `finalPayablePaise = max(0, originalSubtotalPaise + taxPaise - discountPaise)`.
- **Payment (`Payment.status`)**: `pending → succeeded | failed`, keyed by `idempotencyKey`.

---

## 7. Deferred State Machines (Post-Phase 3)

- `Reservation` (`confirmed → seated | cancelled`) and `Waitlist` lifecycles are reserved for future phases.
