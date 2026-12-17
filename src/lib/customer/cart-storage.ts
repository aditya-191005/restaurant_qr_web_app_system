export interface ScopedCartEntry {
  menuItemId: string;
  name: string;
  pricePaise: number;
  qty: number;
}

export interface CartStorageLike {
  length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const LEGACY_CART_KEY = "mise_customer_cart_v1";
const CART_KEY_PREFIX = "mise_customer_cart_v2:";

export function getScopedCartStorageKey(cartScopeKey: string): string {
  return `${CART_KEY_PREFIX}${cartScopeKey}`;
}

function purgeOtherCartKeys(storage: CartStorageLike, keepKey?: string): void {
  const toRemove: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (!k) continue;
    if (
      k === LEGACY_CART_KEY ||
      (k.startsWith(CART_KEY_PREFIX) && k !== keepKey)
    ) {
      toRemove.push(k);
    }
  }
  for (const k of toRemove) {
    storage.removeItem(k);
  }
}

export function loadScopedCart(
  storage: CartStorageLike,
  cartScopeKey: string,
): ScopedCartEntry[] {
  const activeKey = getScopedCartStorageKey(cartScopeKey);
  purgeOtherCartKeys(storage, activeKey);

  try {
    const raw = storage.getItem(activeKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is ScopedCartEntry =>
        typeof item === "object" &&
        item !== null &&
        typeof (item as ScopedCartEntry).menuItemId === "string" &&
        typeof (item as ScopedCartEntry).name === "string" &&
        typeof (item as ScopedCartEntry).pricePaise === "number" &&
        typeof (item as ScopedCartEntry).qty === "number" &&
        (item as ScopedCartEntry).qty > 0,
    );
  } catch {
    return [];
  }
}

export function saveScopedCart(
  storage: CartStorageLike,
  cartScopeKey: string,
  items: readonly ScopedCartEntry[],
): void {
  const activeKey = getScopedCartStorageKey(cartScopeKey);
  purgeOtherCartKeys(storage, activeKey);
  storage.setItem(activeKey, JSON.stringify(items));
}

export function clearScopedCart(
  storage: CartStorageLike,
  cartScopeKey?: string,
): void {
  if (cartScopeKey) {
    storage.removeItem(getScopedCartStorageKey(cartScopeKey));
  }
  purgeOtherCartKeys(storage);
}
