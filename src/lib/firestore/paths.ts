const SAFE_SEGMENT_REGEX = /^[A-Za-z0-9_-]{1,128}$/;

export function assertSafeDocId(segment: string, label: string): string {
  const trimmed = segment.trim();
  if (!SAFE_SEGMENT_REGEX.test(trimmed)) {
    throw new Error(
      `Invalid ${label} identifier: must match ${SAFE_SEGMENT_REGEX.source}`,
    );
  }
  return trimmed;
}

export function restaurantDocPath(restaurantId: string): string {
  return `restaurants/${assertSafeDocId(restaurantId, "restaurantId")}`;
}

export function branchDocPath(restaurantId: string, branchId: string): string {
  return `${restaurantDocPath(restaurantId)}/branches/${assertSafeDocId(branchId, "branchId")}`;
}

export function staffCollectionPath(
  restaurantId: string,
  branchId: string,
): string {
  return `${branchDocPath(restaurantId, branchId)}/staff`;
}

export function staffDocPath(
  restaurantId: string,
  branchId: string,
  staffId: string,
): string {
  return `${staffCollectionPath(restaurantId, branchId)}/${assertSafeDocId(staffId, "staffId")}`;
}

export function tablesCollectionPath(
  restaurantId: string,
  branchId: string,
): string {
  return `${branchDocPath(restaurantId, branchId)}/tables`;
}

export function tableDocPath(
  restaurantId: string,
  branchId: string,
  tableId: string,
): string {
  return `${tablesCollectionPath(restaurantId, branchId)}/${assertSafeDocId(tableId, "tableId")}`;
}

export function tableSessionsCollectionPath(
  restaurantId: string,
  branchId: string,
): string {
  return `${branchDocPath(restaurantId, branchId)}/tableSessions`;
}

export function tableSessionDocPath(
  restaurantId: string,
  branchId: string,
  sessionId: string,
): string {
  return `${tableSessionsCollectionPath(restaurantId, branchId)}/${assertSafeDocId(sessionId, "sessionId")}`;
}

export function combinedGroupsCollectionPath(
  restaurantId: string,
  branchId: string,
): string {
  return `${branchDocPath(restaurantId, branchId)}/combinedGroups`;
}

export function combinedGroupDocPath(
  restaurantId: string,
  branchId: string,
  groupId: string,
): string {
  return `${combinedGroupsCollectionPath(restaurantId, branchId)}/${assertSafeDocId(groupId, "groupId")}`;
}

export function menuCategoriesCollectionPath(
  restaurantId: string,
  branchId: string,
): string {
  return `${branchDocPath(restaurantId, branchId)}/menuCategories`;
}

export function menuCategoryDocPath(
  restaurantId: string,
  branchId: string,
  categoryId: string,
): string {
  return `${menuCategoriesCollectionPath(restaurantId, branchId)}/${assertSafeDocId(categoryId, "categoryId")}`;
}

export function menuItemsCollectionPath(
  restaurantId: string,
  branchId: string,
): string {
  return `${branchDocPath(restaurantId, branchId)}/menuItems`;
}

export function menuItemDocPath(
  restaurantId: string,
  branchId: string,
  itemId: string,
): string {
  return `${menuItemsCollectionPath(restaurantId, branchId)}/${assertSafeDocId(itemId, "itemId")}`;
}

export function ordersCollectionPath(
  restaurantId: string,
  branchId: string,
): string {
  return `${branchDocPath(restaurantId, branchId)}/orders`;
}

export function orderDocPath(
  restaurantId: string,
  branchId: string,
  orderId: string,
): string {
  return `${ordersCollectionPath(restaurantId, branchId)}/${assertSafeDocId(orderId, "orderId")}`;
}

export function billsCollectionPath(
  restaurantId: string,
  branchId: string,
): string {
  return `${branchDocPath(restaurantId, branchId)}/bills`;
}

export function billDocPath(
  restaurantId: string,
  branchId: string,
  billId: string,
): string {
  return `${billsCollectionPath(restaurantId, branchId)}/${assertSafeDocId(billId, "billId")}`;
}

export function paymentsCollectionPath(
  restaurantId: string,
  branchId: string,
  billId: string,
): string {
  return `${billDocPath(restaurantId, branchId, billId)}/payments`;
}

export function paymentDocPath(
  restaurantId: string,
  branchId: string,
  billId: string,
  paymentId: string,
): string {
  return `${paymentsCollectionPath(restaurantId, branchId, billId)}/${assertSafeDocId(paymentId, "paymentId")}`;
}

export function notificationsCollectionPath(
  restaurantId: string,
  branchId: string,
): string {
  return `${branchDocPath(restaurantId, branchId)}/notifications`;
}

export function notificationDocPath(
  restaurantId: string,
  branchId: string,
  notificationId: string,
): string {
  return `${notificationsCollectionPath(restaurantId, branchId)}/${assertSafeDocId(notificationId, "notificationId")}`;
}

export function auditLogsCollectionPath(
  restaurantId: string,
  branchId: string,
): string {
  return `${branchDocPath(restaurantId, branchId)}/auditLogs`;
}

export function auditLogDocPath(
  restaurantId: string,
  branchId: string,
  logId: string,
): string {
  return `${auditLogsCollectionPath(restaurantId, branchId)}/${assertSafeDocId(logId, "logId")}`;
}

export function idempotencyCollectionPath(
  restaurantId: string,
  branchId: string,
): string {
  return `${branchDocPath(restaurantId, branchId)}/idempotency`;
}

export function idempotencyDocPath(
  restaurantId: string,
  branchId: string,
  key: string,
): string {
  return `${idempotencyCollectionPath(restaurantId, branchId)}/${assertSafeDocId(key, "idempotencyKey")}`;
}
