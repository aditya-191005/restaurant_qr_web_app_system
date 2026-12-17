"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  ExternalLink,
  Plus,
  Power,
  RefreshCw,
  Search,
  UserPlus,
  X,
} from "lucide-react";
import { useAdminContext } from "@/components/admin/admin-shell";
import type { PublicStaffMember, StaffRole } from "@/lib/reception/types";
import { cn } from "@/lib/cn";

const ROLE_LABELS: Record<StaffRole, string> = {
  admin: "Admin",
  reception: "Reception",
  kitchen: "Kitchen",
};

export function AdminStaffView() {
  const router = useRouter();
  const { user, refresh, notify } = useAdminContext();
  const [staffMembers, setStaffMembers] = useState<PublicStaffMember[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [serverNextStaffId, setServerNextStaffId] = useState("STF-1001");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState<"all" | StaffRole>("all");
  const [statusFilter, setStatusFilter] = useState<
    "all" | "active" | "inactive"
  >("all");
  const [directId, setDirectId] = useState("");

  // Create Staff Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [staffId, setStaffId] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<StaffRole>("reception");
  const [password, setPassword] = useState("");
  const [status, setStatus] = useState<"active" | "inactive">("active");
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    fetch("/api/admin/staff?limit=50")
      .then(async (res) => {
        const body = (await res.json()) as {
          staffMembers?: PublicStaffMember[];
          nextCursor?: string | null;
          nextStaffId?: string;
          error?: string;
        };
        if (!res.ok) {
          throw new Error(body.error ?? "Unable to load staff directory.");
        }
        if (!active) return;
        setStaffMembers(body.staffMembers ?? []);
        setNextCursor(body.nextCursor ?? null);
        if (body.nextStaffId) {
          setServerNextStaffId(body.nextStaffId);
        }
        setLoadError(null);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setLoadError(
          err instanceof Error
            ? err.message
            : "Unable to load staff directory.",
        );
      })
      .finally(() => {
        if (!active) return;
        setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [reloadKey]);

  const handleRetry = () => {
    setLoading(true);
    setLoadError(null);
    setReloadKey((k) => k + 1);
  };

  const handleLoadMore = async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await fetch(
        `/api/admin/staff?limit=50&cursor=${encodeURIComponent(nextCursor)}`,
      );
      const body = (await res.json()) as {
        staffMembers?: PublicStaffMember[];
        nextCursor?: string | null;
        error?: string;
      };
      if (!res.ok) {
        notify("error", body.error ?? "Unable to load more staff.");
        return;
      }
      setStaffMembers((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        const incoming = (body.staffMembers ?? []).filter(
          (m) => !seen.has(m.id),
        );
        return [...prev, ...incoming];
      });
      setNextCursor(body.nextCursor ?? null);
    } finally {
      setLoadingMore(false);
    }
  };

  const suggestedNextId = useMemo(() => {
    if (staffMembers.length === 0) return serverNextStaffId;
    const maxNum = staffMembers.reduce((max, s) => {
      const match = /(\d+)$/.exec(s.staffId);
      const num = match ? Number.parseInt(match[1], 10) : 1000;
      return Number.isFinite(num) ? Math.max(max, num) : max;
    }, 1000);
    return `STF-${maxNum + 1}`;
  }, [staffMembers, serverNextStaffId]);

  const filteredStaff = useMemo(() => {
    const q = search.trim().toLowerCase();
    return staffMembers.filter((m) => {
      if (roleFilter !== "all" && m.role !== roleFilter) return false;
      if (statusFilter !== "all" && m.status !== statusFilter) return false;
      if (
        q &&
        !m.staffId.toLowerCase().includes(q) &&
        !m.name.toLowerCase().includes(q) &&
        !m.email.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [staffMembers, search, roleFilter, statusFilter]);

  const openCreateModal = () => {
    setStaffId(suggestedNextId);
    setName("");
    setEmail("");
    setRole("reception");
    setPassword("");
    setStatus("active");
    setFormError(null);
    setModalOpen(true);
  };

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setFormError(null);
    if (name.trim().length < 2) {
      setFormError("Full name must be at least 2 characters.");
      return;
    }
    if (password.length < 6) {
      setFormError("Temporary password must be at least 6 characters.");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/admin/staff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          staffId,
          name,
          email,
          role,
          password,
          status,
        }),
      });
      const body = (await res.json()) as {
        error?: string;
        member?: PublicStaffMember;
      };
      if (!res.ok) {
        const msg = body.error ?? "Unable to create staff account.";
        setFormError(msg);
        notify("error", msg);
        return;
      }
      if (body.member) {
        setStaffMembers((prev) => [...prev, body.member!]);
      } else {
        setReloadKey((k) => k + 1);
      }
      await refresh();
      setModalOpen(false);
      notify(
        "success",
        `Staff account ${(body.member?.staffId ?? staffId).toUpperCase()} created.`,
      );
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStatus = async (member: PublicStaffMember) => {
    if (togglingId) return;
    const nextStatus = member.status === "active" ? "inactive" : "active";
    setTogglingId(member.id);
    try {
      const res = await fetch("/api/admin/staff", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          staffId: member.staffId,
          status: nextStatus,
        }),
      });
      const body = (await res.json()) as {
        error?: string;
        member?: PublicStaffMember;
      };
      if (!res.ok) {
        notify("error", body.error ?? "Unable to update staff status.");
        return;
      }
      if (body.member) {
        setStaffMembers((prev) =>
          prev.map((m) => (m.id === body.member!.id ? body.member! : m)),
        );
      } else {
        setReloadKey((k) => k + 1);
      }
      await refresh();
      notify(
        "success",
        `${member.staffId} marked ${nextStatus === "active" ? "Active" : "Inactive"}.`,
      );
    } finally {
      setTogglingId(null);
    }
  };

  const handleDirectLookup = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = directId.trim().toUpperCase();
    if (!cleaned) return;
    router.push(`/admin/staff/${encodeURIComponent(cleaned)}`);
  };

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      {/* Direct Staff ID Jump + Create */}
      <div className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-1 flex-wrap items-center gap-2.5">
          <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search Staff ID, name or email..."
              className="h-10 w-full rounded-xl border border-border bg-bg pr-3 pl-9 text-xs text-ink placeholder:text-muted/60 focus:border-primary focus:outline-none"
            />
          </div>

          <select
            aria-label="Filter by role"
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value as "all" | StaffRole)}
            className="h-10 rounded-xl border border-border bg-bg px-3 text-xs text-ink focus:border-primary focus:outline-none"
          >
            <option value="all">All Roles</option>
            <option value="admin">Admin</option>
            <option value="reception">Reception</option>
            <option value="kitchen">Kitchen</option>
          </select>

          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(e.target.value as "all" | "active" | "inactive")
            }
            className="h-10 rounded-xl border border-border bg-bg px-3 text-xs text-ink focus:border-primary focus:outline-none"
          >
            <option value="all">All Statuses</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <form
            onSubmit={handleDirectLookup}
            className="flex items-center gap-1.5"
          >
            <input
              type="text"
              value={directId}
              onChange={(e) => setDirectId(e.target.value)}
              placeholder="Open ID (e.g. STF-1002)"
              aria-label="Direct Staff ID lookup"
              className="h-10 w-44 rounded-xl border border-border bg-bg px-3 font-mono text-xs text-ink uppercase placeholder:normal-case placeholder:text-muted/60 focus:border-primary focus:outline-none"
            />
            <button
              type="submit"
              aria-label="Go to Staff ID"
              className="inline-flex h-10 items-center justify-center rounded-xl border border-border bg-section px-3 text-xs font-semibold text-ink transition hover:border-primary/50"
            >
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>

          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-primary px-4 text-xs font-semibold text-white shadow-xs transition hover:bg-primary/90"
          >
            <UserPlus className="h-4 w-4" />
            Add Staff
          </button>
        </div>
      </div>

      {/* Staff Directory Table */}
      <div className="overflow-hidden rounded-2xl border border-border bg-card">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border bg-section/70 text-[11px] font-semibold tracking-wider uppercase text-muted">
              <tr>
                <th className="px-4 py-3">Staff ID</th>
                <th className="px-4 py-3">Name</th>
                <th className="px-4 py-3">Email</th>
                <th className="px-4 py-3">Role</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {loading ? (
                Array.from({ length: 4 }).map((_, idx) => (
                  <tr key={`skeleton-${idx}`}>
                    <td className="px-4 py-3.5" colSpan={6}>
                      <div className="h-5 w-full animate-pulse rounded-lg bg-section" />
                    </td>
                  </tr>
                ))
              ) : loadError ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center">
                    <div className="inline-flex flex-col items-center gap-3">
                      <AlertCircle className="h-6 w-6 text-red-500" />
                      <p className="text-xs font-medium text-ink">
                        {loadError}
                      </p>
                      <button
                        type="button"
                        onClick={handleRetry}
                        className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-border bg-section px-3.5 text-xs font-semibold text-ink transition hover:border-primary/50"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        Retry
                      </button>
                    </div>
                  </td>
                </tr>
              ) : staffMembers.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="px-4 py-10 text-center text-xs text-muted"
                  >
                    <p>No staff accounts found in this branch yet.</p>
                    <button
                      type="button"
                      onClick={openCreateModal}
                      className="mt-3 inline-flex h-9 items-center gap-1.5 rounded-xl bg-primary px-3.5 text-xs font-semibold text-white transition hover:bg-primary/90"
                    >
                      <UserPlus className="h-3.5 w-3.5" />
                      Add First Staff Member
                    </button>
                  </td>
                </tr>
              ) : filteredStaff.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="px-4 py-10 text-center text-xs text-muted"
                  >
                    No staff accounts match your search.
                  </td>
                </tr>
              ) : (
                filteredStaff.map((member) => {
                  const isSelf =
                    member.staffId.toUpperCase() === user.staffId.toUpperCase();
                  return (
                    <tr
                      key={member.id}
                      className="transition-colors hover:bg-section/40"
                    >
                      <td className="px-4 py-3">
                        <Link
                          href={`/admin/staff/${encodeURIComponent(member.staffId)}`}
                          className="inline-flex items-center gap-1 rounded-lg border border-primary/30 bg-primary/10 px-2.5 py-1 font-mono text-xs font-semibold text-primary transition hover:bg-primary/20"
                        >
                          {member.staffId}
                          <ExternalLink className="h-3 w-3" />
                        </Link>
                      </td>
                      <td className="px-4 py-3 font-semibold text-ink">
                        {member.name}
                        {isSelf ? (
                          <span className="ml-2 rounded-md bg-secondary/15 px-1.5 py-0.5 text-[10px] font-semibold text-secondary">
                            You
                          </span>
                        ) : null}
                      </td>
                      <td className="px-4 py-3 text-muted">{member.email}</td>
                      <td className="px-4 py-3">
                        <span className="rounded-lg border border-border bg-section px-2.5 py-1 text-[11px] font-semibold text-ink">
                          {ROLE_LABELS[member.role]}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={cn(
                            "inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold",
                            member.status === "active"
                              ? "bg-emerald-500/15 text-emerald-500"
                              : "bg-red-500/15 text-red-500",
                          )}
                        >
                          {member.status === "active" ? "Active" : "Inactive"}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-2">
                          <Link
                            href={`/admin/staff/${encodeURIComponent(member.staffId)}`}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-section px-2.5 text-[11px] font-medium text-ink transition hover:border-primary/50"
                          >
                            Manage
                          </Link>
                          <button
                            type="button"
                            disabled={
                              togglingId === member.id ||
                              (isSelf && member.status === "active")
                            }
                            onClick={() => handleToggleStatus(member)}
                            className={cn(
                              "inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-medium transition disabled:cursor-not-allowed disabled:opacity-45",
                              member.status === "active"
                                ? "border-border bg-section text-muted hover:border-red-500/40 hover:text-red-500"
                                : "border-emerald-500/35 bg-emerald-500/10 text-emerald-500 hover:bg-emerald-500/20",
                            )}
                          >
                            <Power className="h-3 w-3" />
                            {togglingId === member.id
                              ? "Updating..."
                              : member.status === "active"
                                ? "Deactivate"
                                : "Activate"}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {nextCursor ? (
          <div className="flex items-center justify-center border-t border-border bg-section/40 px-4 py-3">
            <button
              type="button"
              disabled={loadingMore}
              onClick={handleLoadMore}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-border bg-card px-4 text-xs font-semibold text-ink transition hover:border-primary/50 disabled:opacity-60"
            >
              {loadingMore ? "Loading..." : "Load More Staff"}
            </button>
          </div>
        ) : null}
      </div>

      {/* Create Staff Modal */}
      {modalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-heading text-lg font-bold text-ink">
                Create Staff Account
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Close staff modal"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-border text-muted hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleCreate} className="space-y-4">
              {formError ? (
                <div className="flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2.5 text-xs text-red-500">
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{formError}</span>
                </div>
              ) : null}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-muted">
                    Staff ID
                  </label>
                  <input
                    type="text"
                    required
                    value={staffId}
                    onChange={(e) => setStaffId(e.target.value)}
                    placeholder="STF-1005"
                    className="h-10 w-full rounded-xl border border-border bg-bg px-3 font-mono text-sm text-ink uppercase focus:border-primary focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-muted">
                    Role
                  </label>
                  <select
                    value={role}
                    onChange={(e) => setRole(e.target.value as StaffRole)}
                    className="h-10 w-full rounded-xl border border-border bg-bg px-3 text-sm text-ink focus:border-primary focus:outline-none"
                  >
                    <option value="reception">Reception</option>
                    <option value="kitchen">Kitchen</option>
                    <option value="admin">Admin</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-muted">
                  Full Name
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Rohan Sharma"
                  className="h-10 w-full rounded-xl border border-border bg-bg px-3 text-sm text-ink focus:border-primary focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-muted">
                  Work Email
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="rohan@restro.com"
                  className="h-10 w-full rounded-xl border border-border bg-bg px-3 text-sm text-ink focus:border-primary focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-muted">
                    Initial Password
                  </label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Min 6 characters"
                    className="h-10 w-full rounded-xl border border-border bg-bg px-3 text-sm text-ink focus:border-primary focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-muted">
                    Account Status
                  </label>
                  <select
                    value={status}
                    onChange={(e) =>
                      setStatus(e.target.value as "active" | "inactive")
                    }
                    className="h-10 w-full rounded-xl border border-border bg-bg px-3 text-sm text-ink focus:border-primary focus:outline-none"
                  >
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </select>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="h-10 rounded-xl border border-border bg-section px-4 text-xs font-semibold text-muted hover:text-ink"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-primary px-4 text-xs font-semibold text-white hover:bg-primary/90 disabled:opacity-60"
                >
                  <Plus className="h-4 w-4" />
                  {saving ? "Creating..." : "Create Account"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
