# Mise — API Contracts (Finalized)

All endpoints run over Next.js Route Handlers backed by **Firebase Admin SDK** + **Cloud Firestore**, validate inputs with **Zod**, and enforce **Firebase `HttpOnly` session cookies** (staff) or **scoped revocable session cookies** (customer QR).

---

## 1. Staff Authentication & Session

### `POST /api/auth/login`

- **Auth**: Public
- **Request**: `{ idToken: string }` (or `{ email, password }` exchanged via Firebase Auth)
- **Server Action**: Verifies credentials/ID token, checks `staff/{staffId}.status === "active"` and `role in ["admin", "reception", "kitchen"]`, sets `HttpOnly` Firebase session cookie (`__session`).
- **Response (`200`)**: `{ authenticated: true, user: PublicStaffMember }`
- **Errors**: `401` invalid credentials, `403` inactive account, `423` rate-limited/locked.

### `POST /api/auth/logout`

- **Auth**: Authenticated Staff
- **Response (`200`)**: `{ ok: true }` (clears session cookie and revokes refresh tokens if needed).

### `GET /api/auth/session`

- **Auth**: Public
- **Response (`200`)**: `{ authenticated: boolean, user: PublicStaffMember | null }`.

---

## 2. Customer QR Authentication & Assistance

### `POST /api/customer/qr-session`

- **Auth**: Public (validates printed static QR code)
- **Request**: `{ qrCodeId: string }` (non-sensitive identifier printed on table QR)
- **Server Validation**:
  1. Looks up `tables` where `qrCodeId == input.qrCodeId` and `isActive === true`.
  2. Verifies the table (or its `combinedGroupId`) has an **active** `TableSession` (`status === "active"`).
  3. Issues a scoped, revocable `HttpOnly` cookie (`mise_customer_session`) signed with `{ restaurantId, branchId, tableId, sessionId, customerAccessVersion, exp }`.
- **Response (`200`)**: `{ tableNumber: string, floorName: string, sessionId: string }`
- **Errors**: `404` invalid QR, `409` table has no active session.

### `POST /api/customer/assistance-request` (replaces legacy `/api/customer/waiter-request`)

- **Auth**: Valid `mise_customer_session` cookie required (never trusts browser-supplied `tableId`!).
- **Request**: `{ note?: string }`
- **Server Validation**: Verifies `sessionId` is still `"active"` and `customerAccessVersion` matches `TableSession`. Sets `assistanceRequested: true`, `assistanceStatus: "requested"`, creates Reception `Notification`.
- **Response (`200`)**: `{ ok: true, assistanceStatus: "requested" }`.
- **Errors**: `401` missing/revoked session, `403` session mismatch.

### `GET /api/customer/session-summary` (Future Customer Menu / Bill View)

- **Auth**: Valid `mise_customer_session` cookie required.
- **Response (`200`)**: Scoped **only** to `sessionId` (never returns other tables' sessions, orders, or bills).

---

## 3. Admin Endpoints (Role: `admin` Required)

> **Errors**: `401` Unauthenticated, `403` Non-admin role.

- **`GET /api/admin/overview`**: Returns `overview` counts, `floors`, `tables`, `combinedGroups`, `orders`, `menuCategories`, `menuItems`, `staffMembers` (sanitized).
- **`POST /api/admin/tables`**: `{ number, floorId, capacity (1..24), shape? }` → `201 { table }`.
- **`PATCH /api/admin/tables`**: `{ tableId, number?, floorId?, capacity? }` → `200 { table }` (blocks floor move if occupied/unpaid bill).
- **`DELETE /api/admin/tables?tableId={id}`**: Transactionally blocks if occupied, combined, active order, or unpaid bill; preserves historical orders/bills.
- **`POST / PATCH / DELETE /api/admin/menu`**: Categories CRUD (safe-delete if dishes exist) & Dishes CRUD (`pricePaise > 0` integer paise where `100 paise = ₹1.00`, `isAvailable`).
- **`GET / POST / PATCH /api/admin/staff`**:
  - `role` strictly `"admin" | "reception" | "kitchen"` (no `"waiter"`).
  - Creates Firebase Auth user + `staff/{staffId}` doc with custom claims; never returns password hashes/salts.
  - Self-deactivation blocked (`400`).

---

## 4. Reception Endpoints (Role: `reception` or `admin` Required)

- **`GET /api/reception/state` & `GET /api/reception/stream`**: Returns/streams branch `tables`, `combinedGroups`, active `orders`, `bills`, `notifications`, and `menuItems` (for catalog ordering).
- **`POST /api/reception/tables/combine`**: `{ tableIds: string[] (min 2), temporary?: boolean }` → `200 { group }`.
- **`POST /api/reception/tables/split`**: `{ groupId: string }` → `200`.
- **`POST /api/reception/tables/action`**:
  - `seat_guests`: `{ targetType, targetId }` (full capacity, no guest count/name).
  - `add_order_item`: `{ targetType, targetId, menuItemId: string, qty: number (>= 1), specialInstructions?: string, allergyWarning?: string }` — **catalog-only**: server reads `menuItems/{menuItemId}`, verifies `isAvailable === true`, and snapshots `name` & `pricePaise` onto `Order.items[]`. Arbitrary names/prices rejected (`400`).
  - `apply_discount`: `{ orderId, discountPaise }` (`0 <= discountPaise < originalSubtotalPaise`, integer paise).
  - `settle_payment`: `{ orderId, paymentMethod: "card" | "cash" | "upi", idempotencyKey: string }` (computes `taxPaise` from `taxBps` and `finalPayablePaise` server-side).
  - `release_table`: `{ targetType, targetId }` (blocked if any bill for `sessionId` has `status !== "paid"`).
  - `request_staff_assistance` (formerly `send_waiter`) / `resolve_assistance`: `{ targetType, targetId }`.

---

## 5. Kitchen Endpoints (Role: `kitchen` or `admin` Required)

- **`GET /api/kitchen/tickets` & `GET /api/kitchen/stream`**: Returns active derived tickets (`paid == false && status != "served"`), excluding billing & customer PII.
- **`POST /api/kitchen/tickets`**: `{ ticketId: string, action: "start_preparing" | "mark_ready" | "recall" }` → `200 { ticket }`.
