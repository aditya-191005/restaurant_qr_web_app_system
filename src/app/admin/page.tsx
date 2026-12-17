import { AdminOverview } from "@/components/admin/admin-overview";
import { AdminShell } from "@/components/admin/admin-shell";
import { ProtectedPageGate } from "@/components/auth/protected-page-gate";

export default function AdminOverviewPage() {
  return (
    <ProtectedPageGate allowedRoles={["admin"]}>
      <AdminShell title="Operations Overview" breadcrumb="Admin / Overview">
        <AdminOverview />
      </AdminShell>
    </ProtectedPageGate>
  );
}
