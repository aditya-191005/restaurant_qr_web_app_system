import assert from "node:assert/strict";
import test from "node:test";
import { verifyPassword } from "../auth/password.ts";
import { createSessionToken, verifySessionToken } from "../auth/token.ts";
import { addOrderItem } from "../reception/domain.ts";
import { createSeedReceptionState } from "../reception/seed.ts";
import {
  computeAdminOverview,
  createAdminTable,
  createMenuCategory,
  createMenuItem,
  createStaffMember,
  deleteAdminTable,
  deleteMenuCategory,
  getPublicStaffList,
  updateMenuItem,
} from "./domain.ts";

test("Admin overview counts active tables, menu items, and active staff", () => {
  const state = createSeedReceptionState();
  const stats = computeAdminOverview(state);

  assert.equal(stats.totalTables, state.tables.length);
  assert.equal(stats.totalMenuItems, state.menuItems.length);
  assert.equal(
    stats.activeStaffMembers,
    state.staffMembers.filter((s) => s.status === "active").length,
  );
});

test("Admin table creation, safe deletion, and unpaid-bill / occupied protection", () => {
  const state = createSeedReceptionState();
  const created = createAdminTable(
    state,
    { number: "T9", floorId: "main-dining", capacity: 6 },
    1_700_000_000_000,
  );
  assert.equal(created.ok, true);
  if (!created.ok) return;

  assert.equal(created.table.number, "T9");
  assert.equal(created.table.isActive, true);

  // Deleting an available newly created table succeeds and preserves historical orders
  const deleted = deleteAdminTable(
    created.state,
    created.table.id,
    1_700_000_001_000,
  );
  assert.equal(deleted.ok, true);
  if (!deleted.ok) return;
  assert.equal(
    deleted.state.tables.some((t) => t.id === created.table.id),
    false,
  );
  assert.equal(deleted.state.orders.length, created.state.orders.length);

  // Deleting an occupied table with an unpaid bill (T2) is blocked
  const blocked = deleteAdminTable(created.state, "t2", 1_700_000_002_000);
  assert.equal(blocked.ok, false);
});

test("Menu category safe-delete blocks categories with dishes and allows empty ones", () => {
  const state = createSeedReceptionState();
  const firstCat = state.menuCategories[0];
  assert.ok(firstCat);

  const blockedDelete = deleteMenuCategory(state, firstCat.id);
  assert.equal(blockedDelete.ok, false);

  const createdCat = createMenuCategory(
    state,
    { name: "Seasonal Specials", description: "Chef specials" },
    1_700_000_000_000,
  );
  assert.equal(createdCat.ok, true);
  if (!createdCat.ok) return;

  const allowedDelete = deleteMenuCategory(
    createdCat.state,
    createdCat.category.id,
  );
  assert.equal(allowedDelete.ok, true);
});

test("Unavailable dish blocks adding new items in Reception without altering existing orders", () => {
  const state = createSeedReceptionState();
  const cat = state.menuCategories[0];
  assert.ok(cat);

  const addedDish = createMenuItem(
    state,
    {
      categoryId: cat.id,
      name: "Truffle Mushroom Risotto",
      description: "Creamy arborio rice",
      price: 490,
      isAvailable: true,
    },
    1_700_000_000_000,
  );
  assert.equal(addedDish.ok, true);
  if (!addedDish.ok) return;

  const disabledDish = updateMenuItem(
    addedDish.state,
    { itemId: addedDish.item.id, isAvailable: false },
    1_700_000_001_000,
  );
  assert.equal(disabledDish.ok, true);
  if (!disabledDish.ok) return;

  const existingOrderCount = disabledDish.state.orders.length;

  const blockedOrderAdd = addOrderItem(disabledDish.state, {
    targetType: "table",
    targetId: "t2",
    itemName: "Truffle Mushroom Risotto",
    qty: 1,
    price: 490,
  });
  assert.equal(blockedOrderAdd.ok, false);
  assert.equal(disabledDish.state.orders.length, existingOrderCount);
});

test("Staff creation hashes password with scrypt, sanitizes public output, and session preserves role", () => {
  const state = createSeedReceptionState();
  const created = createStaffMember(
    state,
    {
      name: "Meera Nair",
      email: "meera@restro.com",
      role: "reception",
      password: "StrongPassword123!",
    },
    1_700_000_000_000,
  );
  assert.equal(created.ok, true);
  if (!created.ok) return;

  assert.equal(created.member.staffId, "STF-1004");
  assert.equal("passwordHash" in created.member, false);
  assert.equal("passwordSalt" in created.member, false);

  const stored = created.state.staffMembers.find(
    (s) => s.staffId === "STF-1004",
  );
  if (!stored) {
    assert.fail("Expected stored staff member STF-1004");
  }
  assert.equal(
    verifyPassword(
      "StrongPassword123!",
      stored.passwordHash,
      stored.passwordSalt,
    ),
    true,
  );
  assert.equal(
    verifyPassword("WrongPassword", stored.passwordHash, stored.passwordSalt),
    false,
  );

  const publicList = getPublicStaffList(created.state.staffMembers);
  for (const item of publicList) {
    assert.equal("passwordHash" in item, false);
    assert.equal("passwordSalt" in item, false);
  }

  const token = createSessionToken(
    {
      staffId: stored.staffId,
      name: stored.name,
      email: stored.email,
      role: stored.role,
    },
    1_700_000_000_000,
  );
  const parsed = verifySessionToken(token, 1_700_000_010_000);
  if (!parsed) {
    assert.fail("Expected valid session token");
  }
  assert.equal(parsed.role, "reception");
  assert.equal(parsed.staffId, "STF-1004");
});
