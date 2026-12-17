# Mise — Backend & Database Requirements Specification

**Phase 1 Frontend Behaviour Audit**  
This document defines the exact data, API, validation, authorization, and real-time synchronization requirements derived from auditing every frontend module of Mise after removing all mock and seed operational data.

---

## 1. Cross-Cutting Requirements

- **Currency & Formatting**: All monetary values are stored as numeric INR (`₹`) amounts and formatted on the client using Indian numbering (`en-IN`, e.g., `₹1,25,000.00`).
- **Supported Staff Roles**: `admin`, `reception`, `kitchen` (Waiter is **not** a staff role).
- **Security**:
  - Passwords must be hashed server-side (`scrypt` or Argon2/Firebase Auth) with unique per-user salts. Plaintext passwords, hashes, and salts must never be returned to any client.
  - Session tokens must be verified server-side (`HttpOnly` secure cookies or verified Auth ID tokens).
  - Role-based authorization must be enforced on every API/database mutation, not only in the frontend UI.
- **Real-Time Synchronization**: State changes in Admin, Reception, and Kitchen must propagate in real time (SSE/WebSocket/Firestore listeners) without manual page refreshes.

---

## 2. Module 1: Authentication & Session Management

**Routes / Components**: `/` (`StaffLoginCard`), `/admin` (`AdminShell` Sign-In & Access Restriction), `/api/auth/login`, `/api/auth/logout`, `/api/auth/session`.

### Data Requirements

- **Needed by Page**: Current authenticated staff session (`staffId`, `name`, `email`, `role`, `status`) or `authenticated: false`.
- **Source**: Auth session endpoint / token verifier + Staff directory record.

### User Actions & Input Fields

1. **Staff Sign In** (`/` and `/admin`):
   - Inputs: `email` (required, valid email format), `password` (required, non-empty).
   - Output: Authenticated `PublicStaffMember` + `HttpOnly` session cookie (or `401` / `403` / `423` error payload with optional `remainingAttempts`, `lockDurationSeconds`, `remainingLockSeconds`, `lockedUntilMs`).
2. **Session Check**:
   - Output: `{ authenticated: boolean, user: PublicStaffMember | null }`.
3. **Logout** (`/admin` sidebar bottom button):
   - Clears session cookie/token and redirects to `/`.

### Business Rules, Validation & Error Scenarios

- Inactive staff accounts (`status === "inactive"`) must be rejected on sign-in (`403`) and invalidated on subsequent session checks.
- Failed login attempt tracking, rate limiting, and temporary account lockout (`423`) must be enforced server-side.
- Non-admin roles (`reception`, `kitchen`) signing into `/admin` must be blocked from all `/api/admin/*` endpoints (`403 Forbidden`) and shown the Access Restricted screen.

---

## 3. Module 2: Admin — Operations Overview (`/admin`)

### Data Requirements

- **Needed by Page**:
  - `totalTables` (count of active tables)
  - `occupiedTables` (count of active tables where `status !== "available"`)
  - `availableTables` (count of active tables where `status === "available"`)
  - `totalMenuItems` (count of dishes + available count)
  - `activeStaffMembers` (count of staff where `status === "active"` + total accounts)
- **Source**: Real-time aggregated counts from `tables`, `menuItems`, and `staffMembers`.
- **Empty State**: All counters display `0` cleanly when no records exist.
- **Authorization**: `admin` role required.
- **Real-Time Sync**: Updates automatically when Reception opens/closes tables or Admin adds/removes tables, dishes, or staff.

---

## 4. Module 3: Admin — Table Management (`/admin/tables`)

### Data Requirements

- **Needed by Page**: List of `floors` (`id`, `name`, `shortLabel`) and `tables` (`id`, `number`, `floorId`, `shape`, `x`, `y`, `width`, `height`, `capacity`, `status`, `isActive`).
- **Empty State**: Displays `"No tables match the current search or filters."` with the **Add Table** action available.

### User Actions & Input Fields

1. **Create Table**:
   - Inputs: `number` (required, unique across restaurant, case-insensitive), `floorId` (must reference existing floor), `capacity` (integer `1..24`), `shape` (`"rectangular" | "square" | "round"`).
   - Saved Fields: Generated `id`, `number`, `floorId`, `shape`, grid coordinates (`x`, `y`, `width`, `height`), `capacity`, `status: "available"`, `isActive: true`, initial `history` entry.
2. **Edit Table**:
   - Inputs: `tableId`, `number` (unique), `floorId`, `capacity` (`1..24`).
3. **Delete Table (2-Second Press-and-Hold)**:
   - Inputs: `tableId` (executed only after continuous 2s hold; simple clicks do not trigger deletion).
   - Output: `deletedTableId`.

### Business Rules & Dependencies

- **Deletion & Floor-Move Guard**: Never delete (or move across floors) a table that has an unpaid/blocking bill, an active order (`activeOrderId` or unpaid `ReceptionOrder`), is not `"available"`, or belongs to a `combinedGroupId`.
- **Historical Preservation**: Deleting a table removes it from active `tables` while preserving all historical `orders` and billing records.
- **Cross-Module Sync**: Creating, editing, or deleting a table immediately updates Reception (`/reception`) via real-time stream.
- **Authorization**: `admin` role required (`401`/`403` otherwise).

---

## 5. Module 4: Admin — Menu Management (`/admin/menu`)

### Data Requirements

- **Needed by Page**: `menuCategories` (`id`, `name`, `description`, `sortOrder`) and `menuItems` (`id`, `categoryId`, `name`, `description`, `price`, `imageUrl`, `isAvailable`, `createdAt`, `updatedAt`).
- **Empty State**: Displays `"No dishes match your current filter."` with **New Category** and **Add Dish** actions available.

### User Actions & Input Fields

1. **Create / Edit Category**:
   - Inputs: `name` (required, unique), `description` (optional).
2. **Delete Category**:
   - Inputs: `categoryId`.
   - Rule: Blocked (`400`) if any `menuItems` belong to that category.
3. **Create / Edit Dish**:
   - Inputs: `name` (required), `categoryId` (must exist), `description` (optional), `price` (numeric `> 0`), `imageUrl` (optional URL or uploaded image data/storage URL), `isAvailable` (boolean).
4. **Toggle Dish Availability**:
   - Inputs: `itemId`, `isAvailable`.

### Cross-Module Dependencies

- **Reception Order Entry**: When `isAvailable === false`, Reception must hide the dish from quick-pick selectors and reject adding that dish to any new or active order on the backend.
- **Existing Orders**: Updating dish price, name, or availability must **not** retroactively alter already-created order items or bills.
- **Authorization**: `admin` role required for all mutations.

---

## 6. Module 5: Admin — Staff Management (`/admin/staff` & `/admin/staff/[staffId]`)

### Data Requirements

- **Needed by Page**: Sanitized `staffMembers` (`id`, `staffId`, `name`, `email`, `role`, `status`, `createdAt`, `updatedAt`) and `nextStaffId`.
- **Empty State**: Displays `"No staff accounts match your search."` with **Add Staff** action available.

### User Actions & Input Fields

1. **Create Staff Account**:
   - Inputs: `staffId` (unique uppercase ID, auto-suggested as `STF-XXXX`), `name` (required), `email` (required, valid, unique), `role` (`"admin" | "reception" | "kitchen"`), `password` (required, min 6 chars, hashed server-side), `status` (`"active" | "inactive"`).
2. **Direct Staff ID Lookup / Navigation**:
   - Navigating to `/admin/staff/[staffId]` loads that specific member's profile directly (with not-found state if invalid).
3. **Edit Staff Profile / Reset Password / Toggle Status**:
   - Inputs: `staffId`, optional `name`, `email`, `role`, `status`, `newPassword` (min 6 chars if provided).
   - Rule: An admin cannot deactivate their own currently active account.

### Authorization & Error Scenarios

- `admin` role required (`401`/`403` otherwise).
- Duplicate `staffId` or `email` returns `409 Conflict`.
- Plaintext passwords, `passwordHash`, and `passwordSalt` are never returned in any API payload.

---

## 7. Module 6: Reception Dashboard (`/reception`)

### Data Requirements

- **Needed by Page**: `floors`, active `tables`, `combinedGroups`, `orders`, `reservations`, `notifications`, and `menuItems` (for available dish quick-pick).
- **Empty State**: Displays `0` table counts and empty floor/table area when no tables exist.

### User Actions & State Transitions

1. **Assign Table (Single or Combined)**:
   - Inputs: `tableId` (or `groupId`). No party name or guest count is required; the entire configured table/group capacity is assigned (`status: "occupied"`, `seatedAt: now`).
   - Deactivated tables (`isActive === false`) cannot be assigned.
2. **Combine Tables (During Assignment)**:
   - Inputs: 2+ `tableIds` on the **same floor**, all `"available"`, active, and ungrouped.
   - Rules: Never auto-include tables physically between selected tables. Combined capacity = sum of selected table capacities.
   - **2-Minute Temporary Expiry**: Unassigned temporary combinations start a server-persisted 2-minute countdown (`expiresAt`); if not assigned before expiry, the backend automatically splits them back to individual `"available"` tables. Assigning guests converts the group to permanent for that session.
3. **Split Combined Group**:
   - Blocked if guests are seated, an active order exists, or a reservation is linked.
4. **Add Order Items**:
   - Inputs: `targetType` (`"table" | "group"`), `targetId`, `itemName`, `qty`, `price`, optional `specialInstructions`, `allergyWarning`.
   - Rule: Rejected if a matching menu item is marked `isAvailable === false`. No item deletion is permitted from Reception billing.
   - Creates/updates `ReceptionOrder` with `kitchenStatus: "queued"` so Kitchen receives it immediately.
5. **Apply Discount & Settle Payment**:
   - Inputs: `orderId`, `discountAmount` (`0 <= discountAmount < subtotalAmount`), `paymentMethod` (`"card" | "cash" | "upi"`).
   - Rule: Final payable amount (`subtotal + tax - discount`) can never be negative. Both frontend and backend enforce `discountAmount < originalSubtotal`.
6. **Release Table / Group**:
   - Rule: Blocked on both frontend and backend while any unpaid, partially paid, or pending bill exists for that table/group. Allowed when no bill exists or after full payment confirmation.
7. **Waiter Requests**:
   - Originate from customer endpoint (`/api/customer/waiter-request`). Reception can trigger **Send Waiter** (`waiterStatus: "dispatched"`) and **Resolve Request** (clears indicator).

---

## 8. Module 7: Kitchen Display System (`/kitchen`)

### Data Requirements

- **Needed by Page**: Derived active `kitchenTickets` from `orders` where `!order.paid` and `order.status !== "served"`, grouped into `queued`, `preparing`, and `ready`.
- **Empty State**: Displays `0` counters and clean empty column messages when no tickets exist.

### User Actions & State Transitions

- **Start Preparing**: `queued` -> `preparing` (records `prepStartedAt`, updates parent `ReceptionOrder.kitchenStatus` and `status: "preparing"`).
- **Mark Ready**: `preparing` -> `ready` (records `readyAt`, rolls up `ReceptionOrder.status: "ready"`).
- **Recall**: `ready` -> `preparing` (restores ticket to `preparing` for accidental completion).
- **Real-Time Sync**: Subscribes to `/api/kitchen/stream` (SSE) and synchronizes immediately with Reception.

---

## 9. Core Backend Entity & Relationship Summary

| Entity               | Key Fields                                                                                                                                                                             | Relationships                                                                           |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `Floor`              | `id`, `name`, `shortLabel`, `width`, `height`                                                                                                                                          | Parent of `Table`                                                                       |
| `Table`              | `id`, `number`, `floorId`, `shape`, `capacity`, `status`, `isActive`, `combinedGroupId`, `activeOrderId`                                                                               | Belongs to `Floor`; optionally linked to `CombinedTableGroup` and `ReceptionOrder`      |
| `CombinedTableGroup` | `id`, `label`, `floorId`, `tableIds[]`, `totalCapacity`, `status`, `isTemporary`, `expiresAt`, `activeOrderId`                                                                         | Links 2+ `Table` records on same `Floor`                                                |
| `MenuCategory`       | `id`, `name`, `description`, `sortOrder`                                                                                                                                               | Parent of `MenuItem`                                                                    |
| `MenuItem`           | `id`, `categoryId`, `name`, `description`, `price`, `imageUrl`, `isAvailable`                                                                                                          | Belongs to `MenuCategory`                                                               |
| `ReceptionOrder`     | `id`, `orderNumber`, `type`, `tableId`, `combinedGroupId`, `items[]`, `status`, `kitchenStatus`, `subtotalAmount`, `taxRate`, `discountAmount`, `totalAmount`, `paid`, `paymentMethod` | Linked to `Table` or `CombinedTableGroup`; drives Kitchen tickets and Reception billing |
| `StaffMember`        | `id`, `staffId`, `name`, `email`, `role`, `status`, `passwordHash`, `passwordSalt`                                                                                                     | Roles: `admin \| reception \| kitchen`; `staffId` is unique URL key                     |
| `Notification`       | `id`, `title`, `detail`, `severity`, `createdAt`, `read`                                                                                                                               | Operational alerts for Reception                                                        |
