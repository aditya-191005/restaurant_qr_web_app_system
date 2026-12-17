import { AdminMenuView } from "@/components/admin/admin-menu-view";
import { AdminShell } from "@/components/admin/admin-shell";
import { ProtectedPageGate } from "@/components/auth/protected-page-gate";

export default function AdminMenuPage() {
  return (
    <ProtectedPageGate allowedRoles={["admin"]}>
      <AdminShell title="Menu Management" breadcrumb="Admin / Menu">
        <AdminMenuView />
      </AdminShell>
    </ProtectedPageGate>
  );
}
