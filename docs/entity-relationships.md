# Mise — Entity Relationships (Finalized)

This document defines the relational boundaries and single-source-of-truth invariants across all Mise entities.

---

## 1. Entity-Relationship Diagram

```mermaid
erDiagram
    RESTAURANT ||--o{ BRANCH : "owns"
    BRANCH ||--o{ STAFF_MEMBER : "employs (admin|reception|kitchen)"
    BRANCH ||--o{ TABLE : "configures"
    BRANCH ||--o{ MENU_CATEGORY : "organizes"
    MENU_CATEGORY ||--o{ MENU_ITEM : "contains"

    TABLE ||--o{ TABLE_SESSION : "hosts"
    COMBINED_GROUP ||--o{ TABLE : "groups (2+ same floor)"
    COMBINED_GROUP ||--o| TABLE_SESSION : "hosts"

    TABLE_SESSION ||--o| ORDER : "generates"
    TABLE_SESSION ||--o{ NOTIFICATION : "triggers staff assistance"
    ORDER ||--o{ ORDER_ITEM : "embeds catalog snapshot"
    MENU_ITEM ||--o{ ORDER_ITEM : "authoritative price/name source"

    ORDER ||--o| BILL : "billed via"
    BILL ||--o{ PAYMENT : "settled by"
    BRANCH ||--o{ AUDIT_LOG : "records"
```

---

## 2. Relationship Rules & Invariants

### 2.1 Restaurant & Branch Isolation

- Every operational document resides under `restaurants/{restaurantId}/branches/{branchId}/...`.
- Staff Firebase Custom Claims (`restaurantId`, `branchId`, `role`, `staffId`, `status`) bind every authenticated staff member to one restaurant and branch.

### 2.2 Staff & Firebase Authentication Accounts

- **Roles**: Strictly `admin`, `reception`, and `kitchen`. There is **no waiter role**.
- **1:1 Link**: Firebase Auth manages credentials (`uid`, email/password); `staff/{staffId}` stores `authUid`, `staffId` (`STF-XXXX`), `role`, and `status` (`active | inactive`).
- Deactivating a staff account sets `staff/{staffId}.status = "inactive"` and revokes Firebase refresh tokens (`revokeRefreshTokens(authUid)`).

### 2.3 Tables, QR Identifiers, Combined Groups & Table Sessions

- **Table → QR Identifier**: Each `Table` has a stable, non-sensitive `qrCodeId` printed on the table tent. A QR code identifies `{ restaurantId, branchId, tableId }` and **never** acts as an active session credential.
- **Table / CombinedGroup → TableSession**:
  - Assigning an available table or permanent combined group opens one active `TableSession` (`status: "active"`, `customerAccessVersion: 1`).
  - Customer QR sign-in binds an `HttpOnly` customer session token to that exact `{ restaurantId, branchId, tableId, sessionId, customerAccessVersion }`. Closing/releasing the `TableSession` immediately revokes all customer tokens for that session.
- **Strict Combine Rule**: Only explicitly selected `tableIds` on the same `floorId` are grouped; adjacent tables between them are never auto-included.

### 2.4 Catalog-Only Ordering & Historical Snapshots

- **Catalog-Only Rule**: Reception creates/adds order items by supplying `menuItemId` and `qty` (never arbitrary dish names or client prices).
- **Snapshot Rule**: The server reads `menuItems/{menuItemId}`, verifies `isAvailable === true`, and writes an immutable `OrderItem` snapshot (`menuItemId`, `name`, `qty`, `pricePaise`, `specialInstructions?`, `allergyWarning?`) onto `Order.items[]`. (`100 paise = ₹1.00`.)
- Editing `MenuItem.pricePaise`, `name`, or `isAvailable` in Admin **never** modifies existing `Order` or `Bill` records.

### 2.5 Staff Assistance Requests (No Waiter Account)

- Customer QR sessions (or Reception) trigger **Staff Assistance Requests** on an active `TableSession`.
- Assistance requests create operational `Notification` records and update `TableSession.assistanceStatus` (`requested → dispatched → resolved`).
- Requests are **never** assigned to a waiter user account; Reception views, marks `"Request Staff Assistance"` (`dispatched`), and resolves them.

### 2.6 Orders, Bills & Payments

- **Order ↔ Bill (1:1)**: `Bill.originalSubtotalPaise` is computed server-side from `Order.items[]` (`sum(qty * pricePaise)`). `Bill.taxBps` stores GST in integer basis points (`500` = `5.00%`), `Bill.taxPaise = Math.round((originalSubtotalPaise * taxBps) / 10_000)`, `0 <= discountPaise < originalSubtotalPaise`, and `finalPayablePaise = max(0, originalSubtotalPaise + taxPaise - discountPaise)`.
- **Bill → Payments (1:N)**: `payments/{paymentId}` stores idempotent settlement attempts. Releasing a `TableSession` is blocked until no unpaid/pending `Bill` exists.

### 2.7 Deferred Entities (Post-Phase 3)

- `Reservation`, `WaitlistEntry`, and `Takeaway` order extensions remain architecturally compatible with `TableSession` and `Order`, but their collections will only be provisioned when their frontend workflows are built.
