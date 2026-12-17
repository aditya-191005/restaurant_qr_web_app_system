import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { verifySameOrigin } from "./csrf.ts";

const PROTECTED_MUTATION_ROUTES = [
  "src/app/api/auth/login/route.ts",
  "src/app/api/auth/logout/route.ts",
  "src/app/api/admin/tables/route.ts",
  "src/app/api/admin/menu/route.ts",
  "src/app/api/admin/staff/route.ts",
  "src/app/api/reception/tables/action/route.ts",
  "src/app/api/reception/tables/combine/route.ts",
  "src/app/api/reception/tables/split/route.ts",
  "src/app/api/reception/orders/route.ts",
  "src/app/api/reception/notifications/route.ts",
  "src/app/api/kitchen/tickets/route.ts",
  "src/app/api/customer/qr-session/route.ts",
  "src/app/api/customer/orders/route.ts",
  "src/app/api/customer/waiter-request/route.ts",
] as const;

test("CSRF rejects missing Origin and Referer (including server-to-server without Origin)", async () => {
  const req = new Request("http://localhost:3000/api/admin/tables", {
    method: "POST",
    headers: {
      host: "localhost:3000",
    },
  });
  const res = verifySameOrigin(req);
  assert.ok(res);
  assert.equal(res.status, 403);
  const body = (await res.json()) as { code: string };
  assert.equal(body.code, "CSRF_ORIGIN_MISMATCH");
});

test("CSRF rejects missing Fetch Metadata when Origin and Referer are also missing", () => {
  const req = new Request("http://localhost:3000/api/reception/orders", {
    method: "POST",
    headers: {
      host: "localhost:3000",
      "user-agent": "Mozilla/5.0",
    },
  });
  const res = verifySameOrigin(req);
  assert.ok(res);
  assert.equal(res.status, 403);
});

test("CSRF rejects non-same-origin Fetch Metadata (cross-site, same-site, none)", () => {
  for (const fetchSite of ["cross-site", "same-site", "none"]) {
    const req = new Request("http://localhost:3000/api/kitchen/tickets", {
      method: "PATCH",
      headers: {
        host: "localhost:3000",
        origin: "http://localhost:3000",
        "sec-fetch-site": fetchSite,
      },
    });
    const res = verifySameOrigin(req);
    assert.ok(res, `Expected 403 for sec-fetch-site=${fetchSite}`);
    assert.equal(res.status, 403);
  }
});

test("CSRF rejects invalid Origin ('null' or malformed) and cross-origin mutations", () => {
  for (const invalidOrigin of ["null", "not-a-url", "ftp://localhost:3000"]) {
    const req = new Request("http://localhost:3000/api/admin/menu", {
      method: "DELETE",
      headers: {
        host: "localhost:3000",
        origin: invalidOrigin,
      },
    });
    const res = verifySameOrigin(req);
    assert.ok(res, `Expected 403 for origin=${invalidOrigin}`);
    assert.equal(res.status, 403);
  }

  const crossOrigin = new Request("http://localhost:3000/api/admin/staff", {
    method: "PATCH",
    headers: {
      host: "localhost:3000",
      origin: "https://evil.example",
      "sec-fetch-site": "cross-site",
    },
  });
  const blocked = verifySameOrigin(crossOrigin);
  assert.ok(blocked);
  assert.equal(blocked.status, 403);
});

test("CSRF allows legitimate same-origin browser mutations (with or without Sec-Fetch-Site)", () => {
  const withFetchMeta = new Request("http://localhost:3000/api/auth/login", {
    method: "POST",
    headers: {
      host: "localhost:3000",
      origin: "http://localhost:3000",
      "sec-fetch-site": "same-origin",
    },
  });
  assert.equal(verifySameOrigin(withFetchMeta), null);

  const withOriginOnly = new Request("http://localhost:3000/api/auth/logout", {
    method: "POST",
    headers: {
      host: "localhost:3000",
      origin: "http://localhost:3000",
    },
  });
  assert.equal(verifySameOrigin(withOriginOnly), null);

  const withRefererOnly = new Request(
    "https://mise.example.com/api/reception/tables/action",
    {
      method: "POST",
      headers: {
        "x-forwarded-host": "mise.example.com",
        "x-forwarded-proto": "https",
        referer: "https://mise.example.com/reception",
        "sec-fetch-site": "same-origin",
      },
    },
  );
  assert.equal(verifySameOrigin(withRefererOnly), null);
});

test("Every cookie-authenticated mutation route enforces verifySameOrigin", () => {
  for (const relPath of PROTECTED_MUTATION_ROUTES) {
    const absPath = path.join(process.cwd(), relPath);
    const source = readFileSync(absPath, "utf8");
    assert.equal(
      source.includes("verifySameOrigin"),
      true,
      `Expected ${relPath} to enforce verifySameOrigin`,
    );
  }
});
