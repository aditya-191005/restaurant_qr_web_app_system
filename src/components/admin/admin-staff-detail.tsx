"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  ExternalLink,
  KeyRound,
  RefreshCw,
  Save,
  Shield,
} from "lucide-react";
import { useAdminContext } from "@/components/admin/admin-shell";
import type { PublicStaffMember, StaffRole } from "@/lib/reception/types";
import { cn } from "@/lib/cn";

function getRoleWorkspaceHref(role: StaffRole): string | null {
  if (role === "admin") return "/admin";
  if (role === "reception") return "/reception";
  if (role === "kitchen") return "/kitchen";
  return null;
}

export function AdminStaffDetail() {
  const params = useParams<{ staffId: string }>();
  const targetId = decodeURIComponent(params.staffId ?? "");
  const [member, setMember] = useState<PublicStaffMember | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;
    const cleaned = targetId.trim().toUpperCase();
    if (!cleaned) {
      Promise.resolve().then(() => {
        if (!active) return;
        setNotFound(true);
        setLoading(false);
      });
      return () => {
        active = false;
      };
    }

    fetch(`/api/admin/staff?staffId=${encodeURIComponent(cleaned)}`)
      .then(async (res) => {
        const body = (await res.json()) as {
          member?: PublicStaffMember;
          error?: string;
        };
        if (res.status === 404) {
          if (!active) return;
          setMember(null);
          setNotFound(true);
          setLoadError(null);
          return;
        }
        if (!res.ok) {
          throw new Error(body.error ?? "Unable to load staff profile.");
        }
        if (!active) return;
        setMember(body.member ?? null);
        setNotFound(!body.member);
        setLoadError(null);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setLoadError(
          err instanceof Error ? err.message : "Unable to load staff profile.",
        );
      })
      .finally(() => {
        if (!active) return;
        setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [targetId, reloadKey]);

  const handleRetry = () => {
    setLoading(true);
    setLoadError(null);
    setNotFound(false);
    setReloadKey((k) => k + 1);
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-3xl space-y-5">
        <div className="h-9 w-32 animate-pulse rounded-xl bg-card" />
        <div className="h-28 w-full animate-pulse rounded-2xl border border-border bg-card" />
        <div className="h-72 w-full animate-pulse rounded-2xl border border-border bg-card" />
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="mx-auto max-w-2xl rounded-2xl border border-border bg-card p-8 text-center">
        <AlertCircle className="mx-auto h-7 w-7 text-red-500" />
        <p className="mt-3 font-heading text-lg font-bold text-ink">
          Unable to load staff profile
        </p>
        <p className="mt-1.5 text-xs text-muted">{loadError}</p>
        <div className="mt-5 flex items-center justify-center gap-3">
          <button
            type="button"
            onClick={handleRetry}
            className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-primary px-4 text-xs font-semibold text-white"
          >
            <RefreshCw className="h-4 w-4" />
            Retry
          </button>
          <Link
            href="/admin/staff"
            className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-border bg-section px-4 text-xs font-semibold text-ink"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Staff Directory
          </Link>
        </div>
      </div>
    );
  }

  if (notFound || !member) {
    return (
      <div className="mx-auto max-w-2xl rounded-2xl border border-border bg-card p-8 text-center">
        <p className="font-heading text-lg font-bold text-ink">
          Staff ID &ldquo;{targetId}&rdquo; not found
        </p>
        <p className="mt-2 text-xs text-muted">
          Verify the Staff ID or return to the Staff Directory.
        </p>
        <Link
          href="/admin/staff"
          className="mt-5 inline-flex h-10 items-center gap-2 rounded-xl bg-primary px-4 text-xs font-semibold text-white"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Staff Directory
        </Link>
      </div>
    );
  }

  return (
    <StaffDetailEditor
      key={member.staffId}
      member={member}
      onUpdated={setMember}
    />
  );
}

function StaffDetailEditor({
  member,
  onUpdated,
}: {
  member: PublicStaffMember;
  onUpdated: (updated: PublicStaffMember) => void;
}) {
  const { user, refresh, notify } = useAdminContext();
  const [name, setName] = useState(member.name);
  const [email, setEmail] = useState(member.email);
  const [role, setRole] = useState<StaffRole>(member.role);
  const [status, setStatus] = useState<"active" | "inactive">(member.status);
  const [newPassword, setNewPassword] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const isSelf = member.staffId.toUpperCase() === user.staffId.toUpperCase();
  const workspaceHref = getRoleWorkspaceHref(member.role);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setFormError(null);
    if (name.trim().length < 2) {
      setFormError("Full name must be at least 2 characters.");
      return;
    }
    if (newPassword.trim() && newPassword.trim().length < 6) {
      setFormError("New password must be at least 6 characters.");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/admin/staff", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          staffId: member.staffId,
          name,
          email,
          role,
          status,
          newPassword: newPassword.trim() ? newPassword : undefined,
        }),
      });
      const body = (await res.json()) as {
        error?: string;
        member?: PublicStaffMember;
      };
      if (!res.ok) {
        const msg = body.error ?? "Unable to update staff profile.";
        setFormError(msg);
        notify("error", msg);
        return;
      }
      setNewPassword("");
      if (body.member) {
        onUpdated(body.member);
      }
      await refresh();
      notify("success", `${member.staffId} profile updated.`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href="/admin/staff"
          className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-border bg-card px-3 text-xs font-semibold text-muted transition hover:text-ink"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          All Staff
        </Link>

        {workspaceHref ? (
          <Link
            href={workspaceHref}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-primary/35 bg-primary/10 px-3.5 text-xs font-semibold text-primary transition hover:bg-primary/20"
          >
            Open {member.role} workspace
            <ExternalLink className="h-3.5 w-3.5" />
          </Link>
        ) : null}
      </div>

      {/* Summary Card */}
      <div className="flex flex-col justify-between gap-4 rounded-2xl border border-border bg-card p-6 sm:flex-row sm:items-center">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="rounded-lg border border-primary/35 bg-primary/12 px-2.5 py-1 font-mono text-xs font-bold text-primary">
              {member.staffId}
            </span>
            <span
              className={cn(
                "rounded-full px-2.5 py-0.5 text-[11px] font-semibold",
                member.status === "active"
                  ? "bg-emerald-500/15 text-emerald-500"
                  : "bg-red-500/15 text-red-500",
              )}
            >
              {member.status === "active" ? "Active" : "Inactive"}
            </span>
          </div>
          <h2 className="mt-2 font-heading text-xl font-bold text-ink">
            {member.name}
          </h2>
          <p className="text-xs text-muted">{member.email}</p>
        </div>

        <div className="flex items-center gap-2 rounded-xl border border-border bg-section px-3.5 py-2.5 text-xs">
          <Shield className="h-4 w-4 text-primary" />
          <span className="font-semibold uppercase text-ink">
            {member.role}
          </span>
        </div>
      </div>

      {/* Edit Profile Form */}
      <form
        onSubmit={handleSave}
        className="space-y-4 rounded-2xl border border-border bg-card p-6"
      >
        <h3 className="font-heading text-base font-bold text-ink">
          Account & Role Settings
        </h3>

        {formError ? (
          <div className="flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2.5 text-xs text-red-500">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{formError}</span>
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-muted">
              Full Name
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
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
              className="h-10 w-full rounded-xl border border-border bg-bg px-3 text-sm text-ink focus:border-primary focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-muted">
              Role / Designation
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

          <div>
            <label className="mb-1.5 block text-xs font-medium text-muted">
              Account Status
            </label>
            <select
              disabled={isSelf}
              value={status}
              onChange={(e) =>
                setStatus(e.target.value as "active" | "inactive")
              }
              className="h-10 w-full rounded-xl border border-border bg-bg px-3 text-sm text-ink focus:border-primary focus:outline-none disabled:opacity-60"
            >
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </div>
        </div>

        <div className="border-t border-border pt-4">
          <label className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-muted">
            <KeyRound className="h-3.5 w-3.5" />
            Reset Password (leave blank to keep current password)
          </label>
          <input
            type="password"
            minLength={6}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="Enter new password (min 6 characters)"
            className="h-10 w-full rounded-xl border border-border bg-bg px-3 text-sm text-ink focus:border-primary focus:outline-none sm:max-w-sm"
          />
        </div>

        <div className="flex justify-end pt-2">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-primary px-5 text-xs font-semibold text-white shadow-xs transition hover:bg-primary/90 disabled:opacity-60"
          >
            <Save className="h-4 w-4" />
            {saving ? "Saving..." : "Save Profile"}
          </button>
        </div>
      </form>
    </div>
  );
}
