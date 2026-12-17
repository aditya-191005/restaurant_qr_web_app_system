import { AdminShell } from "@/components/admin/admin-shell";
import { AdminStaffDetail } from "@/components/admin/admin-staff-detail";
import { ProtectedPageGate } from "@/components/auth/protected-page-gate";

export default function AdminStaffDetailPage() {
  return (
    <ProtectedPageGate allowedRoles={["admin"]}>
      <AdminShell title="Staff Profile" breadcrumb="Admin / Staff / Profile">
        <AdminStaffDetail />
      </AdminShell>
    </ProtectedPageGate>
  );
}
