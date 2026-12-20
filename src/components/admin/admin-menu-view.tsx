"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import { collection, limit, onSnapshot, query } from "firebase/firestore";
import { getFirebaseClientFirestore } from "@/lib/firebase/client";
import { signInStaffClient } from "@/lib/firebase/client-listeners";
import {
  CheckCircle2,
  FolderPlus,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import { useAdminContext } from "@/components/admin/admin-shell";
import { DishImage } from "@/components/ui/dish-image";
import { cn } from "@/lib/cn";
import { formatINR } from "@/lib/currency";
import {
  paiseToRupees,
  rupeesToPaise,
  type MenuCategoryDoc,
  type MenuItemDoc,
} from "@/lib/firestore/schemas";

export function AdminMenuView() {
  const { refresh: refreshOverview, notify } = useAdminContext();
  const [categories, setCategories] = useState<MenuCategoryDoc[]>([]);
  const [items, setItems] = useState<MenuItemDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [availabilityFilter, setAvailabilityFilter] = useState<
    "all" | "available" | "unavailable"
  >("all");

  // Category modal state
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [editingCat, setEditingCat] = useState<MenuCategoryDoc | null>(null);
  const [catName, setCatName] = useState("");
  const [catDesc, setCatDesc] = useState("");

  // Dish modal state
  const [dishModalOpen, setDishModalOpen] = useState(false);
  const [editingDish, setEditingDish] = useState<MenuItemDoc | null>(null);
  const [dishName, setDishName] = useState("");
  const [dishCategoryId, setDishCategoryId] = useState("");
  const [dishDesc, setDishDesc] = useState("");
  const [dishPrice, setDishPrice] = useState("");
  const [dishImageUrl, setDishImageUrl] = useState("");
  const [dishAvailable, setDishAvailable] = useState(true);
  const [saving, setSaving] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [deletingItemId, setDeletingItemId] = useState<string | null>(null);

  const loadMenu = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/menu", { cache: "no-store" });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        setError(body.error ?? "Unable to load menu.");
        return;
      }
      const payload = (await res.json()) as {
        categories: MenuCategoryDoc[];
        items: MenuItemDoc[];
      };
      setCategories(payload.categories);
      setItems(payload.items);
      setError(null);
    } catch {
      setError("Unable to reach menu management service.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/api/admin/menu", { cache: "no-store" })
      .then(async (res) => {
        if (!active) return;
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as {
            error?: string;
          };
          setError(body.error ?? "Unable to load menu.");
          return;
        }
        const payload = (await res.json()) as {
          categories: MenuCategoryDoc[];
          items: MenuItemDoc[];
        };
        setCategories(payload.categories);
        setItems(payload.items);
        setError(null);
      })
      .catch(() => {
        if (active) setError("Unable to reach menu management service.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let closed = false;
    const unsubs: Array<() => void> = [];

    const start = async () => {
      try {
        const scope = await signInStaffClient();
        if (closed) return;
        const db = getFirebaseClientFirestore();
        const branchBase = [
          "restaurants",
          scope.restaurantId,
          "branches",
          scope.branchId,
        ] as const;

        let isInitialItems = true;
        unsubs.push(
          onSnapshot(
            query(collection(db, ...branchBase, "menuItems"), limit(200)),
            (snap) => {
              if (closed) return;
              if (isInitialItems) {
                isInitialItems = false;
                return;
              }
              const nextItems = snap.docs
                .map((d) => {
                  const m = d.data() as {
                    id?: string;
                    restaurantId?: string;
                    branchId?: string;
                    categoryId: string;
                    name: string;
                    description?: string;
                    pricePaise: number;
                    imageUrl?: string;
                    isAvailable: boolean;
                    createdAt: number;
                    updatedAt: number;
                  };
                  return {
                    id: m.id ?? d.id,
                    restaurantId: m.restaurantId ?? scope.restaurantId,
                    branchId: m.branchId ?? scope.branchId,
                    categoryId: m.categoryId,
                    name: m.name,
                    description: m.description ?? "",
                    pricePaise: m.pricePaise,
                    imageUrl: m.imageUrl,
                    isAvailable: m.isAvailable,
                    createdAt: m.createdAt,
                    updatedAt: m.updatedAt,
                  };
                })
                .sort((a, b) => a.name.localeCompare(b.name));
              setItems(nextItems);
            },
            (err) => {
              console.error("[realtime:admin-menu] menuItems listener failed:", err.code, err.message);
            },
          ),
        );

        let isInitialCats = true;
        unsubs.push(
          onSnapshot(
            query(collection(db, ...branchBase, "menuCategories"), limit(50)),
            (snap) => {
              if (closed) return;
              if (isInitialCats) {
                isInitialCats = false;
                return;
              }
              const nextCats = snap.docs
                .map((d) => {
                  const c = d.data() as {
                    id?: string;
                    restaurantId?: string;
                    branchId?: string;
                    name: string;
                    description?: string;
                    sortOrder?: number;
                    createdAt?: number;
                    updatedAt?: number;
                  };
                  return {
                    id: c.id ?? d.id,
                    restaurantId: c.restaurantId ?? scope.restaurantId,
                    branchId: c.branchId ?? scope.branchId,
                    name: c.name,
                    description: c.description,
                    sortOrder: c.sortOrder ?? 0,
                    createdAt: c.createdAt ?? 0,
                    updatedAt: c.updatedAt ?? 0,
                  };
                })
                .sort((a, b) => a.sortOrder - b.sortOrder);
              setCategories(nextCats);
            },
            (err) => {
              console.error("[realtime:admin-menu] menuCategories listener failed:", err.code, err.message);
            },
          ),
        );
      } catch (err) {
        console.error("[realtime:admin-menu] Failed to start listeners:", err);
      }
    };
    void start();
    return () => {
      closed = true;
      for (const unsub of unsubs) {
        unsub();
      }
    };
  }, [loadMenu]);

  const categoryMap = useMemo(
    () => new Map(categories.map((c) => [c.id, c.name])),
    [categories],
  );

  const filteredDishes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (categoryFilter !== "all" && item.categoryId !== categoryFilter)
        return false;
      if (availabilityFilter === "available" && !item.isAvailable) return false;
      if (availabilityFilter === "unavailable" && item.isAvailable)
        return false;
      if (
        q &&
        !item.name.toLowerCase().includes(q) &&
        !item.description.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [items, search, categoryFilter, availabilityFilter]);

  const openCreateCat = () => {
    setEditingCat(null);
    setCatName("");
    setCatDesc("");
    setCatModalOpen(true);
  };

  const openEditCat = (cat: MenuCategoryDoc) => {
    setEditingCat(cat);
    setCatName(cat.name);
    setCatDesc(cat.description ?? "");
    setCatModalOpen(true);
  };

  const saveCategory = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const res = await fetch("/api/admin/menu", {
        method: editingCat ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          editingCat
            ? {
                kind: "category",
                categoryId: editingCat.id,
                name: catName,
                description: catDesc,
              }
            : {
                kind: "category",
                name: catName,
                description: catDesc,
              },
        ),
      });
      const body = (await res.json()) as { error?: string };
      if (!res.ok) {
        notify("error", body.error ?? "Failed to save category.");
        return;
      }
      await Promise.all([loadMenu(), refreshOverview()]);
      setCatModalOpen(false);
      notify("success", editingCat ? "Category updated." : "Category added.");
    } finally {
      setSaving(false);
    }
  };

  const removeCategory = async (cat: MenuCategoryDoc) => {
    const res = await fetch(
      `/api/admin/menu?categoryId=${encodeURIComponent(cat.id)}`,
      { method: "DELETE" },
    );
    const body = (await res.json()) as { error?: string };
    if (!res.ok) {
      notify("error", body.error ?? "Unable to delete category.");
      return;
    }
    if (categoryFilter === cat.id) setCategoryFilter("all");
    await Promise.all([loadMenu(), refreshOverview()]);
    notify("success", `Category "${cat.name}" deleted.`);
  };

  const openCreateDish = () => {
    if (categories.length === 0) {
      notify("error", "Create a menu category before adding a dish.");
      return;
    }
    setEditingDish(null);
    setDishName("");
    setDishCategoryId(categories[0]?.id ?? "");
    setDishDesc("");
    setDishPrice("");
    setDishImageUrl("");
    setDishAvailable(true);
    setDishModalOpen(true);
  };

  const openEditDish = (dish: MenuItemDoc) => {
    setEditingDish(dish);
    setDishName(dish.name);
    setDishCategoryId(dish.categoryId);
    setDishDesc(dish.description);
    setDishPrice(String(paiseToRupees(dish.pricePaise)));
    setDishImageUrl(dish.imageUrl ?? "");
    setDishAvailable(dish.isAvailable);
    setDishModalOpen(true);
  };

  const handleImageUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 512 * 1024) {
      notify("error", "Please choose an image smaller than 512 KB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setDishImageUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const saveDish = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;

    let pricePaise: number;
    try {
      pricePaise = rupeesToPaise(Number(dishPrice));
      if (!Number.isInteger(pricePaise) || pricePaise <= 0) {
        notify("error", "Selling price must be greater than ₹0.");
        return;
      }
    } catch {
      notify("error", "Please enter a valid positive price.");
      return;
    }

    setSaving(true);
    try {
      const res = await fetch("/api/admin/menu", {
        method: editingDish ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          editingDish
            ? {
                kind: "item",
                itemId: editingDish.id,
                categoryId: dishCategoryId,
                name: dishName,
                description: dishDesc,
                pricePaise,
                imageUrl: dishImageUrl,
                isAvailable: dishAvailable,
              }
            : {
                kind: "item",
                categoryId: dishCategoryId,
                name: dishName,
                description: dishDesc,
                pricePaise,
                imageUrl: dishImageUrl,
                isAvailable: dishAvailable,
              },
        ),
      });
      const body = (await res.json()) as { error?: string };
      if (!res.ok) {
        notify("error", body.error ?? "Failed to save dish.");
        return;
      }
      await Promise.all([loadMenu(), refreshOverview()]);
      setDishModalOpen(false);
      notify("success", editingDish ? "Dish updated." : "New dish added.");
    } finally {
      setSaving(false);
    }
  };

  const toggleDishAvailability = async (dish: MenuItemDoc) => {
    if (togglingId) return;
    setTogglingId(dish.id);
    try {
      const res = await fetch("/api/admin/menu", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "item",
          itemId: dish.id,
          isAvailable: !dish.isAvailable,
        }),
      });
      const body = (await res.json()) as { error?: string };
      if (!res.ok) {
        notify("error", body.error ?? "Unable to update dish availability.");
        return;
      }
      await Promise.all([loadMenu(), refreshOverview()]);
      notify(
        "success",
        !dish.isAvailable
          ? `${dish.name} marked Available.`
          : `${dish.name} marked Unavailable.`,
      );
    } finally {
      setTogglingId(null);
    }
  };

  const removeDish = async (dish: MenuItemDoc) => {
    if (deletingItemId) return;
    setDeletingItemId(dish.id);
    try {
      const res = await fetch(
        `/api/admin/menu?itemId=${encodeURIComponent(dish.id)}`,
        { method: "DELETE" },
      );
      const body = (await res.json()) as { error?: string };
      if (!res.ok) {
        notify("error", body.error ?? "Unable to delete dish.");
        return;
      }
      await Promise.all([loadMenu(), refreshOverview()]);
      notify("success", `${dish.name} deleted.`);
    } finally {
      setDeletingItemId(null);
    }
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl space-y-4">
        <div className="h-24 animate-pulse rounded-2xl border border-border bg-card" />
        <div className="h-16 animate-pulse rounded-2xl border border-border bg-card" />
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div
              key={i}
              className="h-44 animate-pulse rounded-2xl border border-border bg-card"
            />
          ))}
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="mx-auto max-w-xl rounded-2xl border border-red-500/30 bg-card p-6 text-center">
        <p className="text-sm font-semibold text-red-500">{error}</p>
        <button
          type="button"
          onClick={() => void loadMenu()}
          className="mt-4 inline-flex h-9 items-center justify-center rounded-xl bg-primary px-4 text-xs font-semibold text-white transition hover:bg-primary/90"
        >
          Retry
        </button>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      {/* Category Chips */}
      <section className="rounded-2xl border border-border bg-card p-4">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="font-heading text-sm font-bold text-ink">
            Categories
          </h2>
          <button
            type="button"
            onClick={openCreateCat}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-section px-3 text-xs font-semibold text-ink transition hover:border-primary/50"
          >
            <FolderPlus className="h-3.5 w-3.5 text-primary" />
            New Category
          </button>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setCategoryFilter("all")}
            className={cn(
              "rounded-xl border px-3 py-1.5 text-xs font-semibold transition",
              categoryFilter === "all"
                ? "border-primary bg-primary text-white"
                : "border-border bg-section text-muted hover:text-ink",
            )}
          >
            All ({items.length})
          </button>

          {categories.map((cat) => {
            const count = items.filter((m) => m.categoryId === cat.id).length;
            const selected = categoryFilter === cat.id;
            return (
              <div
                key={cat.id}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition",
                  selected
                    ? "border-primary bg-primary/12 text-primary"
                    : "border-border bg-section text-ink",
                )}
              >
                <button
                  type="button"
                  onClick={() => setCategoryFilter(cat.id)}
                  className="hover:underline"
                >
                  {cat.name} ({count})
                </button>
                <button
                  type="button"
                  onClick={() => openEditCat(cat)}
                  aria-label={`Edit ${cat.name}`}
                  className="text-muted hover:text-ink"
                >
                  <Pencil className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={() => removeCategory(cat)}
                  aria-label={`Delete ${cat.name}`}
                  className="text-muted hover:text-red-500"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* Dish Search & Add Toolbar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-1 flex-wrap items-center gap-2.5">
          <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search dishes..."
              className="h-10 w-full rounded-xl border border-border bg-bg pr-3 pl-9 text-xs text-ink placeholder:text-muted/60 focus:border-primary focus:outline-none"
            />
          </div>

          <select
            aria-label="Filter by availability"
            value={availabilityFilter}
            onChange={(e) =>
              setAvailabilityFilter(
                e.target.value as "all" | "available" | "unavailable",
              )
            }
            className="h-10 rounded-xl border border-border bg-bg px-3 text-xs text-ink focus:border-primary focus:outline-none"
          >
            <option value="all">All Dishes</option>
            <option value="available">Available Only</option>
            <option value="unavailable">Unavailable Only</option>
          </select>
        </div>

        <button
          type="button"
          onClick={openCreateDish}
          className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-primary px-4 text-xs font-semibold text-white shadow-xs transition hover:bg-primary/90"
        >
          <Plus className="h-4 w-4" />
          Add Dish
        </button>
      </div>

      {/* Dishes Grid */}
      {filteredDishes.length === 0 ? (
        <div className="rounded-2xl border border-border bg-card p-10 text-center text-xs text-muted">
          {items.length === 0
            ? "No dishes configured yet. Create a category and use Add Dish to build your menu."
            : "No dishes match your current filter."}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {filteredDishes.map((dish) => (
            <div
              key={dish.id}
              className="flex flex-col justify-between rounded-2xl border border-border bg-card p-4 shadow-xs transition hover:border-primary/40"
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <span className="text-[11px] font-medium text-muted">
                      {categoryMap.get(dish.categoryId) ?? "Uncategorized"}
                    </span>
                    <h3 className="mt-0.5 font-heading text-base font-bold text-ink">
                      {dish.name}
                    </h3>
                  </div>
                  <span className="font-mono text-sm font-bold text-primary">
                    {formatINR(paiseToRupees(dish.pricePaise))}
                  </span>
                </div>

                <DishImage
                  src={dish.imageUrl}
                  alt={dish.name}
                  fit="contain"
                  className="mt-3 rounded-xl border border-border"
                />

                <p className="mt-2.5 line-clamp-2 text-xs leading-relaxed text-muted">
                  {dish.description || "No description provided."}
                </p>
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-border pt-3">
                <button
                  type="button"
                  disabled={togglingId === dish.id}
                  onClick={() => toggleDishAvailability(dish)}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold transition disabled:opacity-60",
                    dish.isAvailable
                      ? "bg-emerald-500/15 text-emerald-500 hover:bg-emerald-500/25"
                      : "bg-red-500/15 text-red-500 hover:bg-red-500/25",
                  )}
                >
                  {dish.isAvailable ? (
                    <>
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Available
                    </>
                  ) : (
                    <>
                      <XCircle className="h-3.5 w-3.5" />
                      Unavailable
                    </>
                  )}
                </button>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => openEditDish(dish)}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-section px-2.5 text-[11px] font-medium text-ink transition hover:border-primary/50"
                  >
                    <Pencil className="h-3 w-3" />
                    Edit
                  </button>
                  <button
                    type="button"
                    disabled={deletingItemId === dish.id}
                    onClick={() => removeDish(dish)}
                    aria-label={`Delete ${dish.name}`}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-section px-2.5 text-[11px] font-medium text-muted transition hover:border-red-500/40 hover:text-red-500 disabled:opacity-60"
                  >
                    <Trash2 className="h-3 w-3" />
                    Delete
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Category Modal */}
      {catModalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-heading text-lg font-bold text-ink">
                {editingCat ? "Edit Category" : "New Category"}
              </h2>
              <button
                type="button"
                onClick={() => setCatModalOpen(false)}
                aria-label="Close category modal"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-border text-muted hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={saveCategory} className="space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-muted">
                  Category Name
                </label>
                <input
                  type="text"
                  required
                  value={catName}
                  onChange={(e) => setCatName(e.target.value)}
                  placeholder="e.g. Tandoor & Kebabs"
                  className="h-10 w-full rounded-xl border border-border bg-bg px-3 text-sm text-ink focus:border-primary focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-muted">
                  Description (optional)
                </label>
                <input
                  type="text"
                  value={catDesc}
                  onChange={(e) => setCatDesc(e.target.value)}
                  placeholder="Short section summary"
                  className="h-10 w-full rounded-xl border border-border bg-bg px-3 text-sm text-ink focus:border-primary focus:outline-none"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCatModalOpen(false)}
                  className="h-10 rounded-xl border border-border bg-section px-4 text-xs font-semibold text-muted hover:text-ink"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="h-10 rounded-xl bg-primary px-4 text-xs font-semibold text-white hover:bg-primary/90 disabled:opacity-60"
                >
                  {saving ? "Saving..." : "Save Category"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Dish Modal */}
      {dishModalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs">
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-border bg-card p-6 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-heading text-lg font-bold text-ink">
                {editingDish ? `Edit ${editingDish.name}` : "Add New Dish"}
              </h2>
              <button
                type="button"
                onClick={() => setDishModalOpen(false)}
                aria-label="Close dish modal"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-border text-muted hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={saveDish} className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-muted">
                    Dish Name
                  </label>
                  <input
                    type="text"
                    required
                    value={dishName}
                    onChange={(e) => setDishName(e.target.value)}
                    placeholder="e.g. Paneer Tikka"
                    className="h-10 w-full rounded-xl border border-border bg-bg px-3 text-sm text-ink focus:border-primary focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-muted">
                    Category
                  </label>
                  <select
                    required
                    value={dishCategoryId}
                    onChange={(e) => setDishCategoryId(e.target.value)}
                    className="h-10 w-full rounded-xl border border-border bg-bg px-3 text-sm text-ink focus:border-primary focus:outline-none"
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-muted">
                  Description
                </label>
                <textarea
                  rows={2}
                  value={dishDesc}
                  onChange={(e) => setDishDesc(e.target.value)}
                  placeholder="Key ingredients or preparation style"
                  className="w-full rounded-xl border border-border bg-bg p-3 text-sm text-ink focus:border-primary focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-muted">
                    Selling Price (₹ INR)
                  </label>
                  <input
                    type="number"
                    min={1}
                    step="0.01"
                    required
                    value={dishPrice}
                    onChange={(e) => setDishPrice(e.target.value)}
                    placeholder="250"
                    className="h-10 w-full rounded-xl border border-border bg-bg px-3 text-sm text-ink focus:border-primary focus:outline-none"
                  />
                </div>
                <div className="flex items-end pb-1">
                  <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-ink">
                    <input
                      type="checkbox"
                      checked={dishAvailable}
                      onChange={(e) => setDishAvailable(e.target.checked)}
                      className="h-4 w-4 accent-primary"
                    />
                    Available for ordering
                  </label>
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-muted">
                  Dish Image URL or Upload (optional)
                </label>
                <input
                  type="text"
                  value={dishImageUrl}
                  onChange={(e) => setDishImageUrl(e.target.value)}
                  placeholder="https://... or upload below"
                  className="h-10 w-full rounded-xl border border-border bg-bg px-3 text-xs text-ink focus:border-primary focus:outline-none"
                />
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleImageUpload}
                  className="mt-2 block w-full text-xs text-muted file:mr-3 file:rounded-lg file:border-0 file:bg-section file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-ink"
                />
                <DishImage
                  src={dishImageUrl}
                  alt={dishName.trim() || "Dish preview"}
                  fit="contain"
                  className="mt-2.5 rounded-xl border border-border bg-bg"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setDishModalOpen(false)}
                  className="h-10 rounded-xl border border-border bg-section px-4 text-xs font-semibold text-muted hover:text-ink"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="h-10 rounded-xl bg-primary px-4 text-xs font-semibold text-white hover:bg-primary/90 disabled:opacity-60"
                >
                  {saving
                    ? "Saving..."
                    : editingDish
                      ? "Save Changes"
                      : "Add Dish"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
