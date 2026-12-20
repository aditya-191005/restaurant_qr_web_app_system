import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

/**
 * Static & policy-level verification of firestore.rules.
 * NOTE: Live JVM Firestore Emulator execution requires `firebase-tools` + Java JRE/JDK.
 */
const rulesSource = readFileSync(
  path.join(process.cwd(), "firestore.rules"),
  "utf8",
);

function extractMatchBlock(anchor: string): string {
  const start = rulesSource.indexOf(anchor);
  assert.notEqual(start, -1, `Missing rules block: ${anchor}`);
  const lineEnd = rulesSource.indexOf("\n", start);
  const openBrace = rulesSource.lastIndexOf(
    "{",
    lineEnd === -1 ? undefined : lineEnd,
  );
  let depth = 0;
  for (let i = openBrace; i < rulesSource.length; i++) {
    if (rulesSource[i] === "{") depth++;
    if (rulesSource[i] === "}") {
      depth--;
      if (depth === 0) {
        return rulesSource.slice(start, i + 1);
      }
    }
  }
  assert.fail(`Unclosed rules block for ${anchor}`);
}

test("Security Rules require active status, valid staff role (no waiter), and branch isolation", () => {
  assert.equal(
    rulesSource.includes("request.auth.token.status == 'active'"),
    true,
  );
  assert.equal(
    rulesSource.includes(
      "request.auth.token.role in ['admin', 'reception', 'kitchen']",
    ),
    true,
  );
  assert.equal(
    rulesSource.includes("request.auth.token.restaurantId == restaurantId"),
    true,
  );
  assert.equal(
    rulesSource.includes("request.auth.token.branchId == branchId"),
    true,
  );
  assert.equal(rulesSource.includes("waiter"), false);
});

test("Security Rules enforce role-scoped read permissions and block Kitchen from bills, payments, and tables", () => {
  const tablesBlock = extractMatchBlock("match /tables/{tableId}");
  assert.equal(tablesBlock.includes("hasRole(['admin', 'reception'])"), true);
  assert.equal(tablesBlock.includes("'kitchen'"), false);

  const billsBlock = extractMatchBlock("match /bills/{billId}");
  assert.equal(billsBlock.includes("hasRole(['admin', 'reception'])"), true);
  assert.equal(billsBlock.includes("'kitchen'"), false);

  const paymentsBlock = extractMatchBlock("match /payments/{paymentId}");
  assert.equal(paymentsBlock.includes("hasRole(['admin', 'reception'])"), true);
  assert.equal(paymentsBlock.includes("'kitchen'"), false);

  const ordersBlock = extractMatchBlock("match /orders/{orderId}");
  assert.equal(
    ordersBlock.includes("hasRole(['admin', 'reception', 'kitchen'])"),
    true,
  );

  const auditBlock = extractMatchBlock("match /auditLogs/{logId}");
  assert.equal(auditBlock.includes("hasRole(['admin'])"), true);
  assert.equal(auditBlock.includes("'reception'"), false);
  assert.equal(auditBlock.includes("'kitchen'"), false);
});

test("Security Rules deny all client SDK writes and block idempotency collection completely", () => {
  const idempotencyBlock = extractMatchBlock("match /idempotency/{key}");
  assert.equal(idempotencyBlock.includes("allow read, write: if false;"), true);

  // Every other match block denies client writes
  const writeAllows = rulesSource.match(/allow\s+write:\s*if\s*true/g);
  assert.equal(writeAllows, null);
});

test("Security Rules scope customer reads to active matching sessionId and customerAccessVersion", () => {
  assert.equal(rulesSource.includes("function hasActiveCustomerSession("), true);
  assert.equal(rulesSource.includes("exists(/databases/$(database)/documents/restaurants/$(restaurantId)/branches/$(branchId)/tableSessions/$(request.auth.token.sessionId))"), true);
  assert.equal(rulesSource.includes("data.status == 'active'"), true);
  assert.equal(
    rulesSource.includes(
      "data.customerAccessVersion == request.auth.token.customerAccessVersion",
    ),
    true,
  );

  const sessionsBlock = extractMatchBlock("match /tableSessions/{sessionId}");
  assert.equal(
    sessionsBlock.includes("request.auth.token.sessionId == sessionId"),
    true,
  );
  assert.equal(sessionsBlock.includes("resource.data.status == 'active'"), true);

  const notificationsBlock = extractMatchBlock(
    "match /notifications/{notificationId}",
  );
  assert.equal(
    notificationsBlock.includes("hasActiveCustomerSession(restaurantId, branchId)"),
    true,
  );
  assert.equal(
    notificationsBlock.includes(
      "resource.data.sessionId == request.auth.token.sessionId",
    ),
    true,
  );

  const ordersBlock = extractMatchBlock("match /orders/{orderId}");
  assert.equal(
    ordersBlock.includes("hasActiveCustomerSession(restaurantId, branchId)"),
    true,
  );
  assert.equal(
    ordersBlock.includes(
      "resource.data.sessionId == request.auth.token.sessionId",
    ),
    true,
  );

  for (const sensitive of [
    "match /bills/{billId}",
    "match /payments/{paymentId}",
    "match /staff/{staffId}",
    "match /auditLogs/{logId}",
  ]) {
    const block = extractMatchBlock(sensitive);
    assert.equal(block.includes("isActiveCustomer"), false);
    assert.equal(block.includes("hasActiveCustomerSession"), false);
  }
});
