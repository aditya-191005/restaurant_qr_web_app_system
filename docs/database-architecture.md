# Mise — Database Architecture (Finalized)

This document defines the approved Cloud Firestore data model for Mise using **Firebase Authentication**, **Cloud Firestore**, and **Firebase Admin SDK**.

> **Design Principle**: Model entities as **collections**, **subcollections**, **embedded objects**, or **derived views** based on transaction boundaries, security isolation, and real-time listener efficiency.

---

## 1. Collection Hierarchy Overview

### Phase 3 Core Collections

```text
restaurants/{restaurantId}                          # Restaurant tenant config
  └── branches/{branchId}                           # Branch config (floors[], defaultTaxRate, operatingStatus)
        ├── staff/{staffId}                         # Staff profiles (keyed by unique STF-XXXX; roles: admin|reception|kitchen)
        ├── tables/{tableId}                        # Physical floor tables + non-sensitive qrCodeId
        ├── tableSessions/{sessionId}               # Active & closed table occupancy sessions + staff assistance state
        ├── combinedGroups/{groupId}                # Temporary (2m) & active combined table groups
        ├── menuCategories/{categoryId}             # Menu sections
        ├── menuItems/{itemId}                      # Catalog dishes, trusted prices, and availability
        ├── orders/{orderId}                        # Dine-in orders (with immutable OrderItem snapshots)
        ├── bills/{billId}                          # Generated bills (1:1 with order/session)
        │     └── payments/{paymentId}              # Payment attempts & settlements (idempotent)
        ├── notifications/{notificationId}          # Reception operational & staff-assistance alerts
        └── auditLogs/{logId}                       # Append-only compliance & action log
```

### Deferred Collections (Post-Phase 3 — Do Not Create Yet)

Preserved in architecture for future frontend workflows, not provisioned in Phase 3:

- `reservations/{reservationId}`
- `waitlist/{entryId}`
- Takeaway order support (`orders` with `type: "takeaway"` when frontend takeaway workflow is added)

---

## 2. Entity Placement & Rationale

| Entity              | Placement                                                                     | Rationale                                                                                                                                                                                                                                                    |
| ------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Restaurant**      | `restaurants/{restaurantId}`                                                  | Top-level tenant isolation (`name`, `currency: "INR"`, `timezone`).                                                                                                                                                                                          |
| **Branch**          | `restaurants/{r}/branches/{branchId}`                                         | Isolates all operational data per location; embeds `floors[]`, `defaultTaxBps` (`500` bps = `5.00%`), and `operatingStatus`.                                                                                                                                 |
| **Floors**          | Embedded array on `Branch`                                                    | Small static list (2–5 zones) always loaded with floor maps.                                                                                                                                                                                                 |
| **Staff**           | `.../branches/{b}/staff/{staffId}`                                            | Document ID = uppercase `staffId` (`STF-XXXX`) for O(1) `/admin/staff/[staffId]` lookup. Links `authUid` to Firebase Auth; `role` is strictly `"admin" \| "reception" \| "kitchen"` (**no waiter role**).                                                    |
| **Tables**          | `.../branches/{b}/tables/{tableId}`                                           | Bounded per branch; stores `qrCodeId` (stable, non-sensitive printed QR identifier), `floorId`, `capacity`, `shape`, `status`, `activeSessionId`, `combinedGroupId`.                                                                                         |
| **Table Sessions**  | `.../branches/{b}/tableSessions/{sessionId}`                                  | Tracks occupancy (`openedAt`, `closedAt`, `tableIds`, `combinedGroupId`, `activeOrderId`), revocable `customerAccessVersion`, and **Staff Assistance** state (`assistanceRequested`, `assistanceStatus`, `assistanceRequestedAt`, `assistanceDispatchedAt`). |
| **Combined Tables** | `.../branches/{b}/combinedGroups/{groupId}`                                   | Tracks temporary (2-minute `expiresAt`) and assigned same-floor groups.                                                                                                                                                                                      |
| **Menu Categories** | `.../branches/{b}/menuCategories/{categoryId}`                                | Small collection (4–20 docs).                                                                                                                                                                                                                                |
| **Menu Items**      | `.../branches/{b}/menuItems/{itemId}`                                         | Trusted server-side `pricePaise` (integer paise; `100 paise = ₹1.00`) and `isAvailable`. Source of truth for catalog-only ordering.                                                                                                                          |
| **Modifiers**       | Embedded array on `MenuItem` (future) + `OrderItem.specialInstructions`       | Tightly coupled to dishes; avoids subcollection fan-out.                                                                                                                                                                                                     |
| **Orders**          | `.../branches/{b}/orders/{orderId}`                                           | Embeds `items[]` as immutable snapshots (`menuItemId`, `name`, `qty`, `pricePaise`) populated exclusively from server-side `menuItems` lookup.                                                                                                               |
| **Kitchen Tickets** | **Derived View** from active `orders` (`paid == false && status != "served"`) | Keeps `kitchenStatus`, `prepStartedAt`, `readyAt` on `Order` so Reception and Kitchen never drift.                                                                                                                                                           |
| **Bills**           | `.../branches/{b}/bills/{billId}`                                             | Separates financial settlement (`originalSubtotalPaise`, `taxBps`, `taxPaise`, `discountPaise`, `finalPayablePaise`, `status`) from Kitchen preparation using integer-safe arithmetic.                                                                       |
| **Payments**        | `.../branches/{b}/bills/{billId}/payments/{paymentId}`                        | Keyed by `idempotencyKey` to prevent duplicate charges.                                                                                                                                                                                                      |
| **Notifications**   | `.../branches/{b}/notifications/{notificationId}`                             | Operational alerts for Reception, including customer QR **Staff Assistance Requests** (no waiter account association).                                                                                                                                       |
| **Audit Logs**      | `.../branches/{b}/auditLogs/{logId}`                                          | Append-only server-written log for table deletions, discounts, settlements, and staff changes.                                                                                                                                                               |

---

## 3. Recommended Firestore Composite Indexes

1. `tables`: `(isActive ASC, floorId ASC, number ASC)` — Floor map & Admin filtering.
2. `tables`: `(qrCodeId ASC)` — Server-side validation of printed customer QR codes.
3. `orders`: `(paid ASC, status ASC, createdAt ASC)` — Kitchen active ticket stream.
4. `bills`: `(sessionId ASC, status ASC)` — Table release guard checking for unpaid/pending bills.
5. `combinedGroups`: `(isTemporary ASC, expiresAt ASC)` — 2-minute temporary combination expiry sweep.
6. `menuItems`: `(categoryId ASC, isAvailable ASC, name ASC)` — Menu management & Reception catalog picker.
7. `staff`: `(role ASC, status ASC)` — Admin staff directory filters.
