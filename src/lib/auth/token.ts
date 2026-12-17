import { createHmac, timingSafeEqual } from "node:crypto";
import type { StaffRole } from "../reception/types.ts";

export const SESSION_COOKIE_NAME = "mise_session";
const SESSION_TTL_SECONDS = 60 * 60 * 12;

export interface SessionPayload {
  staffId: string;
  name: string;
  email: string;
  role: StaffRole;
  exp: number;
}

function getSessionSecret(): string {
  return (
    process.env.MISE_SESSION_SECRET ??
    "mise-local-dev-session-secret-change-in-production"
  );
}

function signPayload(encodedPayload: string): string {
  return createHmac("sha256", getSessionSecret())
    .update(encodedPayload)
    .digest("base64url");
}

export function createSessionToken(
  user: Omit<SessionPayload, "exp">,
  nowMs: number = Date.now(),
): string {
  const payload: SessionPayload = {
    ...user,
    exp: Math.floor(nowMs / 1000) + SESSION_TTL_SECONDS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url",
  );
  const sig = signPayload(encoded);
  return `${encoded}.${sig}`;
}

export function verifySessionToken(
  token: string | undefined,
  nowMs: number = Date.now(),
): SessionPayload | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = signPayload(encoded);
  const sigBuf = Buffer.from(sig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!timingSafeEqual(sigBuf, expectedBuf)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8"),
    ) as SessionPayload;
    if (!parsed.staffId || !parsed.role || !parsed.exp) return null;
    if (Math.floor(nowMs / 1000) >= parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}
