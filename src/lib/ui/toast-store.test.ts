import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { createToastStore, TOAST_CONFIG } from "./toast-store.ts";

test("Global toast config enforces top-center positioning, safe-area offset, and high z-index", () => {
  assert.equal(TOAST_CONFIG.position, "top-center");
  assert.ok(TOAST_CONFIG.topOffsetClass.includes("safe-area-inset-top"));
  assert.equal(TOAST_CONFIG.zIndexClass, "z-[100]");
});

test("AppProviders mounts MiseToaster globally", () => {
  const src = readFileSync(
    path.join(process.cwd(), "src/components/providers/app-providers.tsx"),
    "utf8",
  );
  assert.ok(src.includes("MiseToaster"));
});

test("Toast store supports success, error, loading -> resolved transition, deduplication, stacking limit, and manual dismiss", () => {
  const store = createToastStore();

  // Loading -> Success in-place replacement
  const loadingId = store.loading("Saving table...", { id: "save-1" }, 1000);
  assert.equal(store.getSnapshot().length, 1);
  assert.equal(store.getSnapshot()[0].kind, "loading");

  store.success("Table saved.", { id: loadingId }, 1200);
  assert.equal(store.getSnapshot().length, 1);
  assert.equal(store.getSnapshot()[0].kind, "success");
  assert.equal(store.getSnapshot()[0].message, "Table saved.");

  // Duplicate prevention within dedupe window
  const d1 = store.error("Network error", {}, 2000);
  const d2 = store.error("Network error", {}, 2500);
  assert.equal(d1, d2);
  assert.equal(store.getSnapshot().length, 2);

  // Max visible stacking limit (4)
  store.success("Toast 3", {}, 3000);
  store.success("Toast 4", {}, 3100);
  store.success("Toast 5", {}, 3200);
  assert.equal(store.getSnapshot().length, TOAST_CONFIG.maxVisible);
  assert.equal(
    store.getSnapshot()[TOAST_CONFIG.maxVisible - 1].message,
    "Toast 5",
  );

  // Manual dismiss
  const targetId = store.getSnapshot()[0].id;
  store.dismiss(targetId);
  assert.equal(store.getSnapshot().length, TOAST_CONFIG.maxVisible - 1);

  store.clearAll();
  assert.equal(store.getSnapshot().length, 0);
});
