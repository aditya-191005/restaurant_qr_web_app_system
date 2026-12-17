import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

const KEY_LENGTH = 64;

/**
 * Hashes a plaintext password using scrypt with a unique random 16-byte salt.
 */
export function hashPassword(password: string): {
  passwordHash: string;
  passwordSalt: string;
} {
  const passwordSalt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, passwordSalt, KEY_LENGTH).toString(
    "hex",
  );
  return { passwordHash: derived, passwordSalt };
}

/**
 * Verifies a plaintext password against a stored scrypt hash and salt in constant time.
 */
export function verifyPassword(
  password: string,
  storedHash: string,
  storedSalt: string,
): boolean {
  if (!password || !storedHash || !storedSalt) return false;
  try {
    const derived = scryptSync(password, storedSalt, KEY_LENGTH);
    const expected = Buffer.from(storedHash, "hex");
    if (derived.length !== expected.length) return false;
    return timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}
