# Mise — Security, Real-Time & Customer Session Architecture (Finalized)

---

## 1. Approved Technology Stack

- **Authentication**: Firebase Authentication (Email/Password for staff) + Custom Claims (`restaurantId`, `branchId`, `role`, `staffId`, `status`).
- **Database**: Cloud Firestore (`restaurants/{restaurantId}/branches/{branchId}/...`).
- **Backend SDK**: Firebase Admin SDK (`firebase-admin`) inside Next.js Route Handlers.
- **Sessions**:
  - **Staff**: Secure `HttpOnly`, `SameSite=Lax`, `Secure` Firebase session cookies (`__session`).
  - **Customers**: Scoped, revocable `HttpOnly` QR session cookies (`mise_customer_session`)—no user accounts required.

---

## 2. Role-Based Access Control (RBAC)

Supported staff roles: **`admin`**, **`reception`**, **`kitchen`** (no `waiter` role).

| Endpoint / Surface                 | `admin`      | `reception`  | `kitchen`    | Customer QR Session         | Unauthenticated               |
| ---------------------------------- | ------------ | ------------ | ------------ | --------------------------- | ----------------------------- |
| `/api/admin/*`                     | Read & Write | **403**      | **403**      | **403**                     | **401**                       |
| `/api/reception/*`                 | Read & Write | Read & Write | **403**      | **403**                     | **401**                       |
| `/api/kitchen/*`                   | Read & Write | **403**      | Read & Write | **403**                     | **401**                       |
| `/api/customer/qr-session`         | Allowed      | Allowed      | Allowed      | Allowed                     | Allowed (validates static QR) |
| `/api/customer/assistance-request` | **403**      | **403**      | **403**      | Own active `sessionId` only | **401**                       |

- Every privileged Route Handler checks both the verified Firebase session cookie **and** live `staff/{staffId}.status === "active"` in Firestore.

---

## 3. Customer QR Authentication & Isolation Design

```mermaid
sequenceDiagram
    participant C as Customer Browser
    participant API as Next.js Route Handler
    participant DB as Cloud Firestore

    C->>API: POST /api/customer/qr-session { qrCodeId }
    API->>DB: Lookup table by qrCodeId & verify active TableSession
    alt No active session or invalid QR
        API-->>C: 404 / 409 Rejected
    else Active TableSession exists
        API-->>C: 200 + Set HttpOnly cookie (restaurantId, branchId, tableId, sessionId, customerAccessVersion)
    end
    C->>API: POST /api/customer/assistance-request { note }
    API->>API: Verify HttpOnly cookie -> extract sessionId (ignore any body tableId)
    API->>DB: Verify session.status == "active" & customerAccessVersion matches
    API->>DB: Update assistanceStatus = "requested" + create Notification
```

**Security Guarantees**:

1. Printed QR codes contain only a non-sensitive `qrCodeId`—never a session secret.
2. Customers cannot scan a QR code for an unoccupied table to hijack or create a session.
3. Browser-supplied `tableId` or `tableNumber` is **never** trusted; all customer actions derive `tableId` and `sessionId` from the signed `HttpOnly` cookie.
4. Releasing a table closes the `TableSession` (and increments/invalidates `customerAccessVersion`), immediately revoking all customer QR cookies for that table.

---

## 4. Target Firestore Security Rules

```javascript
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    function isActiveStaff() {
      return request.auth != null && request.auth.token.status == 'active';
    }
    function inBranch(r, b) {
      return isActiveStaff()
        && request.auth.token.restaurantId == r
        && request.auth.token.branchId == b;
    }
    function hasRole(roles) {
      return request.auth.token.role in roles;
    }

    match /restaurants/{r}/branches/{b} {
      allow read: if inBranch(r, b);

      match /staff/{staffId} {
        allow read: if inBranch(r, b) && (hasRole(['admin']) || request.auth.token.staffId == staffId);
        allow write: if false; // Server-only via Firebase Admin SDK
      }
      match /tables/{tableId} {
        allow read: if inBranch(r, b) && hasRole(['admin', 'reception']);
        allow write: if false;
      }
      match /tableSessions/{sessionId} {
        allow read: if inBranch(r, b) && hasRole(['admin', 'reception']);
        allow write: if false;
      }
      match /combinedGroups/{groupId} {
        allow read: if inBranch(r, b) && hasRole(['admin', 'reception']);
        allow write: if false;
      }
      match /menuCategories/{catId} {
        allow read: if inBranch(r, b);
        allow write: if false;
      }
      match /menuItems/{itemId} {
        allow read: if inBranch(r, b);
        allow write: if false;
      }
      match /orders/{orderId} {
        allow read: if inBranch(r, b) && hasRole(['admin', 'reception', 'kitchen']);
        allow write: if false;
      }
      match /bills/{billId} {
        allow read: if inBranch(r, b) && hasRole(['admin', 'reception']); // Never exposed to kitchen
        allow write: if false;
      }
      match /notifications/{notifId} {
        allow read: if inBranch(r, b) && hasRole(['admin', 'reception']);
        allow write: if false;
      }
      match /auditLogs/{logId} {
        allow read: if inBranch(r, b) && hasRole(['admin']);
        allow write: if false;
      }
    }
  }
}
```

> **Note**: All writes are denied from client SDKs (`allow write: if false`) and executed exclusively through Next.js Route Handlers using `firebase-admin` transactions, guaranteeing server-side Zod validation, catalog-only integer `pricePaise` snapshots, integer `taxBps`/`discountPaise` bounds, payment idempotency, and audit logging.

---

## 5. Real-Time Synchronization

- **Admin ↔ Reception**: Table creations/edits/deletions and menu availability/price changes propagate to Reception immediately.
- **Reception ↔ Kitchen**: Catalog-only order additions set `kitchenStatus: "queued"`; Kitchen transitions (`queued → preparing → ready → recall`) update `Order` and reflect in Reception.
- **Customer QR → Reception**: Staff Assistance Requests update `TableSession.assistanceStatus` and append a Reception `Notification` (no waiter account).

---

## 6. Remaining Open Questions (For Phase 3 Kickoff)

All Phase 2 architectural conflicts are resolved. Only two operational setup details remain for Phase 3 implementation:

1. **Initial Root Admin Bootstrap**: Confirm whether the first Admin account (`STF-1001`) should be provisioned via a one-time CLI bootstrap script (`npm run bootstrap:admin`) using environment variables.
2. **Custom Charges (Future)**: Catalog-only ordering is enforced for Phase 3; confirm whether a separate `admin`-permissioned miscellaneous charge/fee feature is needed later or not at all.
