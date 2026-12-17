import { AdminShell } from "@/components/admin/admin-shell";
import { AdminStaffView } from "@/components/admin/admin-staff-view";
import { ProtectedPageGate } from "@/components/auth/protected-page-gate";

export default function AdminStaffPage() {
  return (
    <ProtectedPageGate allowedRoles={["admin"]}>
      <AdminShell title="Staff Management" breadcrumb="Admin / Staff">
        <AdminStaffView />
      </AdminShell>
    </ProtectedPageGate>
  );
}
