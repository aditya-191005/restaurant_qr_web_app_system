import type { Metadata } from "next";
import { ProtectedPageGate } from "@/components/auth/protected-page-gate";
import { KitchenWorkspace } from "@/components/kitchen/kitchen-workspace";

export const metadata: Metadata = {
  title: "Restro — Kitchen Display System",
  description: "Live kitchen order display and preparation status control.",
};

export default function KitchenPage() {
  return (
    <ProtectedPageGate allowedRoles={["kitchen", "admin"]}>
      <KitchenWorkspace />
    </ProtectedPageGate>
  );
}
