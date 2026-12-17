export interface BuildCustomerTableQrUrlOptions {
  origin?: string | null;
  publicBaseUrl?: string | null;
}

/**
 * Normalizes a non-sensitive persisted `qrCodeId` into a trimmed string or `null`.
 */
export function normalizeQrCodeId(
  qrCodeId: string | null | undefined,
): string | null {
  if (typeof qrCodeId !== "string") return null;
  const trimmed = qrCodeId.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Resolves the canonical public origin for customer QR URLs.
 * Prefers explicit `publicBaseUrl` / `NEXT_PUBLIC_APP_URL`, then runtime `origin`
 * or `window.location.origin`. Never falls back to a hardcoded host.
 */
export function resolvePublicOrigin(
  options: BuildCustomerTableQrUrlOptions = {},
): string {
  const configuredBase =
    options.publicBaseUrl ??
    (typeof process !== "undefined" ? process.env.NEXT_PUBLIC_APP_URL : undefined);

  if (typeof configuredBase === "string" && configuredBase.trim().length > 0) {
    return configuredBase.trim().replace(/\/+$/, "");
  }

  if (typeof options.origin === "string" && options.origin.trim().length > 0) {
    return options.origin.trim().replace(/\/+$/, "");
  }

  if (typeof window !== "undefined" && window.location?.origin) {
    return window.location.origin.replace(/\/+$/, "");
  }

  return "";
}

/**
 * Builds the customer table entry URL (`/table/[qrCodeId]`) using only the
 * persisted non-sensitive `qrCodeId`. Returns `null` when `qrCodeId` is missing.
 */
export function buildCustomerTableQrUrl(
  qrCodeId: string | null | undefined,
  options: BuildCustomerTableQrUrlOptions = {},
): string | null {
  const normalizedId = normalizeQrCodeId(qrCodeId);
  if (!normalizedId) return null;

  const path = `/table/${encodeURIComponent(normalizedId)}`;
  const origin = resolvePublicOrigin(options);
  return origin ? `${origin}${path}` : path;
}

export interface ClipboardDependencies {
  clipboardWriteText?: (text: string) => Promise<void>;
  fallbackCopy?: (text: string) => boolean;
}

function browserFallbackCopy(text: string): boolean {
  if (typeof document === "undefined" || !document.body) {
    return false;
  }

  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.top = "-9999px";
  textarea.style.left = "-9999px";
  textarea.style.opacity = "0";

  document.body.appendChild(textarea);
  try {
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    return typeof document.execCommand === "function"
      ? document.execCommand("copy")
      : false;
  } finally {
    document.body.removeChild(textarea);
  }
}

/**
 * Copies text using the Clipboard API with an execCommand textarea fallback.
 * Returns `true` if copy succeeded, `false` otherwise.
 */
export async function copyTextToClipboard(
  text: string,
  deps: ClipboardDependencies = {},
): Promise<boolean> {
  if (!text) return false;

  const writeText =
    deps.clipboardWriteText ??
    (typeof navigator !== "undefined" &&
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === "function"
      ? (value: string) => navigator.clipboard.writeText(value)
      : undefined);

  if (writeText) {
    try {
      await writeText(text);
      return true;
    } catch {
      // Fall through to legacy fallback if Clipboard API is blocked or fails
    }
  }

  const fallback = deps.fallbackCopy ?? browserFallbackCopy;
  try {
    return fallback(text);
  } catch {
    return false;
  }
}
