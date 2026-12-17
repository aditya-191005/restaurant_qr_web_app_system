# Mise — Firebase Emulator & Local Development Guide

This guide explains how to run Mise against the **Firebase Emulator Suite** safely in development without ever touching production data.

---

## 1. Environment Separation

- **Emulator Mode** (Development only, `NODE_ENV !== "production"`):
  - Set in `.env.local`:
    ```env
    NEXT_PUBLIC_FIREBASE_USE_EMULATOR="true"
    FIREBASE_AUTH_EMULATOR_HOST="127.0.0.1:9099"
    FIRESTORE_EMULATOR_HOST="127.0.0.1:8080"
    ```
  - `getFirebaseAdminEnv()` in `src/lib/firebase/env.ts` automatically disables emulator flags when `NODE_ENV === "production"`.
- **Production Mode**:
  - Never set `FIREBASE_AUTH_EMULATOR_HOST` or `FIRESTORE_EMULATOR_HOST`.
  - Use dedicated production service account credentials in `.env.production` / hosting secrets.

---

## 2. Starting the Firebase Emulator Suite

Ensure Firebase CLI is installed (`npm i -g firebase-tools`), then run from `c:\Users\adity\restaurant`:

```powershell
firebase emulators:start --only auth,firestore
```

- Auth Emulator: `127.0.0.1:9099`
- Firestore Emulator: `127.0.0.1:8080`
- Emulator UI: `http://127.0.0.1:4000`

---

## 3. Bootstrapping the Local Root Admin (`STF-1001`)

With the emulators running and `.env.local` configured:

```powershell
npm run bootstrap:admin
```

---

## 4. Testing Firestore Security Rules

`firestore.rules` enforces:

- Active staff-only reads scoped to `{restaurantId}` and `{branchId}` (`admin`, `reception`, `kitchen`; no `waiter` role).
- `bills`, `payments`, `tables`, `tableSessions`, `combinedGroups`, and `notifications` are hidden from `kitchen`.
- `auditLogs` are readable only by `admin`.
- `idempotency` is completely inaccessible to client SDKs.
- All client SDK writes are denied (`allow write: if false;`) — mutations execute strictly through Next.js Route Handlers using `firebase-admin`.
