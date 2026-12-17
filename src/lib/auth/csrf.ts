function extractOrigin(rawUrl: string | null): string | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.origin.toLowerCase();
  } catch {
    return null;
  }
}

function getExpectedOrigin(request: Request): string | null {
  const host =
    request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (host) {
    const proto =
      request.headers.get("x-forwarded-proto") ??
      (host.startsWith("localhost") || host.startsWith("127.0.0.1")
        ? "http"
        : "https");
    return `${proto}://${host}`.toLowerCase();
  }
  return extractOrigin(request.url);
}

function rejectCsrf(reason: string): Response {
  return Response.json(
    {
      error: reason,
      code: "CSRF_ORIGIN_MISMATCH",
    },
    { status: 403 },
  );
}

/**
 * Strict same-origin + Fetch Metadata CSRF guard for cookie-authenticated mutations.
 * - Rejects missing Origin and Referer headers (no unauthenticated bypass).
 * - Rejects malformed or "null" Origin/Referer headers.
 * - Rejects any Sec-Fetch-Site value other than "same-origin".
 * - Never relies on User-Agent checks.
 */
export function verifySameOrigin(request: Request): Response | null {
  const method = request.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    return null;
  }

  const secFetchSite = request.headers.get("sec-fetch-site");
  if (secFetchSite !== null && secFetchSite !== "same-origin") {
    return rejectCsrf("Cross-site or non-same-origin Fetch Metadata rejected.");
  }

  const rawOrigin = request.headers.get("origin");
  if (rawOrigin !== null) {
    const parsedOrigin = extractOrigin(rawOrigin);
    if (!parsedOrigin) {
      return rejectCsrf("Invalid Origin header.");
    }
    const expected = getExpectedOrigin(request);
    if (!expected || parsedOrigin !== expected) {
      return rejectCsrf("Request Origin does not match application host.");
    }
    return null;
  }

  const rawReferer = request.headers.get("referer");
  if (rawReferer !== null) {
    const parsedReferer = extractOrigin(rawReferer);
    if (!parsedReferer) {
      return rejectCsrf("Invalid Referer header.");
    }
    const expected = getExpectedOrigin(request);
    if (!expected || parsedReferer !== expected) {
      return rejectCsrf("Request Referer does not match application host.");
    }
    return null;
  }

  return rejectCsrf(
    "Missing Origin or Referer header for cookie-authenticated mutation.",
  );
}
