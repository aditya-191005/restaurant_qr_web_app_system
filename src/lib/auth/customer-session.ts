import { createHmac, timingSafeEqual } from "node:crypto";
import {
  getAdminDb,
  tablesCollectionPath,
  tableSessionsCollectionPath,
} from "../firebase/admin.ts";
import { getFirebaseAdminEnv } from "../firebase/env.ts";

export const CUSTOMER_SESSION_COOKIE_NAME = "mise_customer_session";
export const CUSTOMER_SESSION_TTL_SECONDS = 60 * 60 * 4; // 4 hours

export interface CustomerSessionPayload {
  restaurantId: string;
  branchId: string;
  tableId: string;
  sessionId: string;
  customerAccessVersion: number;
  exp: number;
}

export interface QrTableLookupRecord {
  id: string;
  number: string;
  floorId: string;
  qrCodeId: string;
  isActive: boolean;
  activeSessionId?: string;
}

export interface ActiveTableSessionRecord {
  id: string;
  restaurantId: string;
  branchId: string;
  tableIds: string[];
  status: "active" | "closed";
  customerAccessVersion: number;
}

export interface CustomerSessionStoreDeps {
  findTableByQrCode(
    restaurantId: string,
    branchId: string,
    qrCodeId: string,
  ): Promise<QrTableLookupRecord | null>;
  getTableSession(
    restaurantId: string,
    branchId: string,
    sessionId: string,
  ): Promise<ActiveTableSessionRecord | null>;
}

export class CustomerAuthError extends Error {
  public readonly statusCode: 400 | 401 | 403 | 404 | 409;
  public readonly code: string;

  constructor(
    statusCode: 400 | 401 | 403 | 404 | 409,
    code: string,
    message: string,
  ) {
    super(message);
    this.name = "CustomerAuthError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

function signPayload(encoded: string, secret: string): string {
  return createHmac("sha256", secret).update(encoded).digest("base64url");
}

export function createCustomerSessionToken(
  input: Omit<CustomerSessionPayload, "exp">,
  secret: string,
  nowMs: number = Date.now(),
): string {
  const payload: CustomerSessionPayload = {
    ...input,
    exp: Math.floor(nowMs / 1000) + CUSTOMER_SESSION_TTL_SECONDS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url",
  );
  const sig = signPayload(encoded, secret);
  return `${encoded}.${sig}`;
}

export function verifyCustomerSessionToken(
  token: string | undefined,
  secret: string,
  nowMs: number = Date.now(),
): CustomerSessionPayload | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = signPayload(encoded, secret);
  const sigBuf = Buffer.from(sig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!timingSafeEqual(sigBuf, expectedBuf)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8"),
    ) as CustomerSessionPayload;
    if (
      !parsed.restaurantId ||
      !parsed.branchId ||
      !parsed.tableId ||
      !parsed.sessionId ||
      typeof parsed.customerAccessVersion !== "number" ||
      !parsed.exp
    ) {
      return null;
    }
    if (Math.floor(nowMs / 1000) >= parsed.exp) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function createFirebaseCustomerSessionDeps(): CustomerSessionStoreDeps {
  const db = getAdminDb();

  return {
    async findTableByQrCode(restaurantId, branchId, qrCodeId) {
      const snap = await db
        .collection(tablesCollectionPath(restaurantId, branchId))
        .where("qrCodeId", "==", qrCodeId)
        .limit(1)
        .get();
      if (snap.empty) return null;
      return snap.docs[0].data() as QrTableLookupRecord;
    },
    async getTableSession(restaurantId, branchId, sessionId) {
      const snap = await db
        .collection(tableSessionsCollectionPath(restaurantId, branchId))
        .doc(sessionId)
        .get();
      if (!snap.exists) return null;
      return snap.data() as ActiveTableSessionRecord;
    },
  };
}

export async function authenticateCustomerQr(
  input: {
    qrCodeId: string;
    restaurantId?: string;
    branchId?: string;
  },
  deps: CustomerSessionStoreDeps = createFirebaseCustomerSessionDeps(),
  secret: string = getFirebaseAdminEnv().customerSessionSecret,
  nowMs: number = Date.now(),
): Promise<{
  token: string;
  session: CustomerSessionPayload;
  tableNumber: string;
}> {
  const qrCodeId = input.qrCodeId.trim();
  if (!qrCodeId) {
    throw new CustomerAuthError(400, "INVALID_QR", "qrCodeId is required.");
  }

  const env =
    input.restaurantId && input.branchId
      ? { restaurantId: input.restaurantId, branchId: input.branchId }
      : {
          restaurantId: getFirebaseAdminEnv().defaultRestaurantId,
          branchId: getFirebaseAdminEnv().defaultBranchId,
        };

  const table = await deps.findTableByQrCode(
    env.restaurantId,
    env.branchId,
    qrCodeId,
  );
  if (!table || table.isActive === false) {
    throw new CustomerAuthError(
      404,
      "QR_NOT_FOUND",
      "Invalid or inactive table QR code.",
    );
  }

  if (!table.activeSessionId) {
    throw new CustomerAuthError(
      409,
      "NO_ACTIVE_SESSION",
      "This table does not have an active dining session yet.",
    );
  }

  const activeSession = await deps.getTableSession(
    env.restaurantId,
    env.branchId,
    table.activeSessionId,
  );
  if (
    !activeSession ||
    activeSession.status !== "active" ||
    !activeSession.tableIds.includes(table.id)
  ) {
    throw new CustomerAuthError(
      409,
      "SESSION_INACTIVE",
      "This table session is no longer active.",
    );
  }

  const sessionPayload: Omit<CustomerSessionPayload, "exp"> = {
    restaurantId: env.restaurantId,
    branchId: env.branchId,
    tableId: table.id,
    sessionId: activeSession.id,
    customerAccessVersion: activeSession.customerAccessVersion,
  };

  const token = createCustomerSessionToken(sessionPayload, secret, nowMs);
  return {
    token,
    tableNumber: table.number,
    session: {
      ...sessionPayload,
      exp: Math.floor(nowMs / 1000) + CUSTOMER_SESSION_TTL_SECONDS,
    },
  };
}

export async function verifyActiveCustomerSession(
  token: string | undefined,
  deps: CustomerSessionStoreDeps = createFirebaseCustomerSessionDeps(),
  secret: string = getFirebaseAdminEnv().customerSessionSecret,
  nowMs: number = Date.now(),
): Promise<CustomerSessionPayload> {
  const payload = verifyCustomerSessionToken(token, secret, nowMs);
  if (!payload) {
    throw new CustomerAuthError(
      401,
      "INVALID_CUSTOMER_SESSION",
      "Customer table session is missing or expired.",
    );
  }

  const liveSession = await deps.getTableSession(
    payload.restaurantId,
    payload.branchId,
    payload.sessionId,
  );

  if (
    !liveSession ||
    liveSession.status !== "active" ||
    liveSession.customerAccessVersion !== payload.customerAccessVersion ||
    !liveSession.tableIds.includes(payload.tableId)
  ) {
    throw new CustomerAuthError(
      401,
      "REVOKED_CUSTOMER_SESSION",
      "This table session has ended or been revoked.",
    );
  }

  return payload;
}

export function assertCustomerResourceAccess(
  session: CustomerSessionPayload,
  target: { restaurantId: string; branchId: string; sessionId: string },
): void {
  if (
    session.restaurantId !== target.restaurantId ||
    session.branchId !== target.branchId ||
    session.sessionId !== target.sessionId
  ) {
    throw new CustomerAuthError(
      403,
      "FORBIDDEN_TABLE_ACCESS",
      "Access to another table's session, order, or bill is prohibited.",
    );
  }
}
