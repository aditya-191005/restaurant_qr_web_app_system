import { Suspense, type ReactNode } from "react";
import { requirePageRole } from "@/lib/auth/server-page-guard";
import type { StaffRole } from "@/lib/reception/types";

async function ServerRoleGate({
  allowedRoles,
  children,
}: {
  allowedRoles: readonly StaffRole[];
  children: ReactNode;
}) {
  await requirePageRole(allowedRoles);
  return <>{children}</>;
}

export function ProtectedPageGate({
  allowedRoles,
  children,
}: {
  allowedRoles: readonly StaffRole[];
  children: ReactNode;
}) {
  return (
    <Suspense fallback={<div className="min-h-screen bg-bg" />}>
      <ServerRoleGate allowedRoles={allowedRoles}>{children}</ServerRoleGate>
    </Suspense>
  );
}
