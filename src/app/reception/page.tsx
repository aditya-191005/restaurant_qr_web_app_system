import type { Metadata } from "next";
import { ProtectedPageGate } from "@/components/auth/protected-page-gate";
import { ReceptionWorkspace } from "@/components/reception/reception-workspace";

export const metadata: Metadata = {
  title: "Restro — Reception Floor Command",
  description:
    "Live restaurant floor management, table combination, orders, and guest seating.",
};

export default function ReceptionPage() {
  return (
    <ProtectedPageGate allowedRoles={["reception", "admin"]}>
      <ReceptionWorkspace />
    </ProtectedPageGate>
  );
}
