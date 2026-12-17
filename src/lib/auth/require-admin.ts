import { requireStaffRole, type StaffGuardResult } from "./staff-guard";

export type AdminGuardResult = StaffGuardResult;

export async function requireAdmin(): Promise<AdminGuardResult> {
  return requireStaffRole(["admin"]);
}
