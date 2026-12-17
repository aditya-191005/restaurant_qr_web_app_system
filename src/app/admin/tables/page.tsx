import { AdminShell } from "@/components/admin/admin-shell";
import { AdminTablesView } from "@/components/admin/admin-tables-view";
import { ProtectedPageGate } from "@/components/auth/protected-page-gate";

export default function AdminTablesPage() {
  return (
    <ProtectedPageGate allowedRoles={["admin"]}>
      <AdminShell title="Table Management" breadcrumb="Admin / Tables">
        <AdminTablesView />
      </AdminShell>
    </ProtectedPageGate>
  );
}
