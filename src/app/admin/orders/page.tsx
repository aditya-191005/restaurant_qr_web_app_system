import { AdminOrdersView } from "@/components/admin/admin-orders-view";
import { AdminShell } from "@/components/admin/admin-shell";
import { ProtectedPageGate } from "@/components/auth/protected-page-gate";

export default function AdminOrdersPage() {
  return (
    <ProtectedPageGate allowedRoles={["admin"]}>
      <AdminShell title="Order Management" breadcrumb="Admin / Orders">
        <AdminOrdersView />
      </AdminShell>
    </ProtectedPageGate>
  );
}

