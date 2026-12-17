import { getAdminAuth } from "../firebase/admin.ts";
import {
  MiseRepositories,
  RepositoryError,
  type TenantScope,
} from "../firestore/repositories.ts";
import type { StaffDoc } from "../firestore/schemas.ts";
import type { StaffRole } from "../reception/types.ts";

export interface StaffProvisionAuthAdapter {
  createUser(input: {
    email: string;
    password: string;
    displayName: string;
    disabled: boolean;
  }): Promise<{ uid: string }>;
  deleteUser(uid: string): Promise<void>;
  updateUser(
    uid: string,
    input: {
      email?: string;
      displayName?: string;
      password?: string;
      disabled?: boolean;
    },
  ): Promise<void>;
  setCustomUserClaims(
    uid: string,
    claims: Record<string, unknown>,
  ): Promise<void>;
  revokeRefreshTokens(uid: string): Promise<void>;
}

export function createFirebaseStaffProvisionAuthAdapter(): StaffProvisionAuthAdapter {
  const auth = getAdminAuth();
  return {
    createUser: (input) => auth.createUser(input),
    deleteUser: (uid) => auth.deleteUser(uid),
    updateUser: async (uid, input) => {
      await auth.updateUser(uid, input);
    },
    setCustomUserClaims: (uid, claims) => auth.setCustomUserClaims(uid, claims),
    revokeRefreshTokens: (uid) => auth.revokeRefreshTokens(uid),
  };
}

export type PublicStaffView = Omit<StaffDoc, "authUid">;

export function toPublicStaffView(doc: StaffDoc): PublicStaffView {
  return {
    id: doc.id,
    staffId: doc.staffId,
    name: doc.name,
    email: doc.email,
    role: doc.role,
    status: doc.status,
    restaurantId: doc.restaurantId,
    branchId: doc.branchId,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

/**
 * Provisions a Firebase Auth user + Firestore StaffDoc with compensating Auth rollback on partial failure.
 */
export async function provisionStaffMember(
  scope: TenantScope,
  input: {
    staffId?: string;
    name: string;
    email: string;
    role: StaffRole;
    password: string;
    status?: "active" | "inactive";
  },
  actor: { staffId: string; role: StaffRole },
  deps: {
    repos: MiseRepositories;
    auth: StaffProvisionAuthAdapter;
  } = {
    repos: new MiseRepositories(),
    auth: createFirebaseStaffProvisionAuthAdapter(),
  },
  now: number = Date.now(),
): Promise<PublicStaffView> {
  const list = await deps.repos.queryStaffPaginated(scope, { limit: 1 });
  const targetStaffId = (
    input.staffId?.trim() || list.nextStaffId
  ).toUpperCase();
  const normalizedEmail = input.email.trim().toLowerCase();
  const status = input.status ?? "active";

  // Pre-check obvious conflicts before creating Auth account
  const existingById = await deps.repos.getStaffById(scope, targetStaffId);
  if (existingById) {
    throw new RepositoryError(
      409,
      "DUPLICATE_STAFF_ID",
      `Staff ID "${targetStaffId}" is already assigned.`,
    );
  }

  let createdUid: string | null = null;
  try {
    const authUser = await deps.auth.createUser({
      email: normalizedEmail,
      password: input.password,
      displayName: input.name.trim(),
      disabled: status === "inactive",
    });
    createdUid = authUser.uid;

    await deps.auth.setCustomUserClaims(createdUid, {
      restaurantId: scope.restaurantId,
      branchId: scope.branchId,
      role: input.role,
      staffId: targetStaffId,
      status,
    });

    const doc = await deps.repos.createStaffTransaction(
      scope,
      {
        staffId: targetStaffId,
        authUid: createdUid,
        name: input.name,
        email: normalizedEmail,
        role: input.role,
        status,
      },
      actor,
      now,
    );

    return toPublicStaffView(doc);
  } catch (err) {
    // Compensating rollback: never leave an orphaned Firebase Auth user if Firestore write fails
    if (createdUid) {
      let deleted = false;
      try {
        await deps.auth.deleteUser(createdUid);
        deleted = true;
      } catch {
        // Fallback containment: disable orphaned Auth user and strip claims
        await deps.auth
          .updateUser(createdUid, { disabled: true })
          .catch(() => {});
        await deps.auth.setCustomUserClaims(createdUid, {}).catch(() => {});
      }

      if (!deleted) {
        await deps.repos
          .recordStaffRecoveryAuditLog(
            scope,
            {
              staffId: targetStaffId,
              action: "staff.orphan_auth_cleanup_required",
              summary: `Compensating Auth deletion failed for ${targetStaffId}; manual Auth cleanup required.`,
              metadata: {
                orphanUid: createdUid,
                recoveryAction: "delete_orphaned_auth_user",
              },
            },
            actor,
            now,
          )
          .catch(() => {});
      }
    }
    if (err instanceof RepositoryError) {
      throw err;
    }
    const authCode = (err as { code?: string }).code ?? "";
    if (authCode === "auth/email-already-exists") {
      throw new RepositoryError(
        409,
        "DUPLICATE_EMAIL",
        `Email "${normalizedEmail}" is already registered in Firebase Auth.`,
      );
    }
    throw new RepositoryError(
      400,
      "STAFF_PROVISION_FAILED",
      "Unable to provision staff authentication account.",
    );
  }
}

/**
 * Updates Firestore StaffDoc transactionally (with last-active-admin guard) and syncs Firebase Auth claims/status.
 */
export async function updateStaffMemberWithAuth(
  scope: TenantScope,
  input: {
    staffId: string;
    name?: string;
    email?: string;
    role?: StaffRole;
    status?: "active" | "inactive";
    newPassword?: string;
  },
  actor: { staffId: string; role: StaffRole },
  deps: {
    repos: MiseRepositories;
    auth: StaffProvisionAuthAdapter;
  } = {
    repos: new MiseRepositories(),
    auth: createFirebaseStaffProvisionAuthAdapter(),
  },
  now: number = Date.now(),
): Promise<PublicStaffView> {
  if (
    input.staffId.trim().toUpperCase() === actor.staffId.toUpperCase() &&
    input.status === "inactive"
  ) {
    throw new RepositoryError(
      400,
      "SELF_DEACTIVATION_FORBIDDEN",
      "You cannot deactivate your own active admin account.",
    );
  }

  const { previous, updated, roleChanged, statusChanged } =
    await deps.repos.updateStaffTransaction(
      scope,
      {
        staffId: input.staffId,
        name: input.name,
        email: input.email,
        role: input.role,
        status: input.status,
        passwordReset: Boolean(input.newPassword?.trim()),
      },
      actor,
      now,
    );

  let failedStage:
    | "auth_update_user"
    | "auth_set_custom_claims"
    | "auth_revoke_refresh_tokens" = "auth_update_user";
  let authUserUpdated = false;
  let claimsUpdated = false;

  try {
    await deps.auth.updateUser(updated.authUid, {
      email: updated.email,
      displayName: updated.name,
      disabled: updated.status === "inactive",
      ...(input.newPassword?.trim() ? { password: input.newPassword } : {}),
    });
    authUserUpdated = true;

    failedStage = "auth_set_custom_claims";
    await deps.auth.setCustomUserClaims(updated.authUid, {
      restaurantId: updated.restaurantId,
      branchId: updated.branchId,
      role: updated.role,
      staffId: updated.staffId,
      status: updated.status,
    });
    claimsUpdated = true;

    // Immediately revoke refresh tokens on deactivation, role change, or password reset
    if (statusChanged || roleChanged || input.newPassword?.trim()) {
      failedStage = "auth_revoke_refresh_tokens";
      await deps.auth.revokeRefreshTokens(updated.authUid);
    }
  } catch (err) {
    let authCompensationFailed = false;
    if (authUserUpdated) {
      try {
        await deps.auth.updateUser(updated.authUid, {
          email: previous.email,
          displayName: previous.name,
          disabled: previous.status === "inactive",
        });
      } catch {
        authCompensationFailed = true;
      }
    }
    if (claimsUpdated) {
      try {
        await deps.auth.setCustomUserClaims(updated.authUid, {
          restaurantId: previous.restaurantId,
          branchId: previous.branchId,
          role: previous.role,
          staffId: previous.staffId,
          status: previous.status,
        });
      } catch {
        authCompensationFailed = true;
      }
    }

    const authCode = (err as { code?: string }).code ?? "auth_sync_error";
    let rolledBackFirestore = false;
    let rollbackAlreadyLoggedInconsistency = false;
    try {
      const rollbackResult = await deps.repos.rollbackStaffDocTransaction(
        scope,
        previous,
        updated,
        actor,
        failedStage,
        now,
      );
      rolledBackFirestore = rollbackResult.rolledBack;
      rollbackAlreadyLoggedInconsistency = !rollbackResult.rolledBack;
    } catch {
      rolledBackFirestore = false;
    }

    if (
      authCompensationFailed ||
      (!rolledBackFirestore && !rollbackAlreadyLoggedInconsistency)
    ) {
      const recoveryAction = authCompensationFailed
        ? claimsUpdated
          ? "restore_auth_user_claims_and_reconcile"
          : "restore_auth_user_and_reconcile"
        : "reconcile_staff_auth_and_firestore";
      await deps.repos
        .recordStaffRecoveryAuditLog(
          scope,
          {
            staffId: updated.staffId,
            action: "staff.sync_inconsistency",
            summary: `Staff sync inconsistency for ${updated.staffId} at stage ${failedStage}.`,
            metadata: {
              failedStage,
              reason: authCode,
              authCompensationFailed,
              firestoreRolledBack: rolledBackFirestore,
              recoveryAction,
            },
          },
          actor,
          now,
        )
        .catch(() => {});
    }

    if (
      authCode === "auth/email-already-exists" &&
      rolledBackFirestore &&
      !authCompensationFailed
    ) {
      throw new RepositoryError(
        409,
        "DUPLICATE_EMAIL",
        `Email "${updated.email}" is already registered in Firebase Auth.`,
      );
    }

    if (!rolledBackFirestore || authCompensationFailed) {
      throw new RepositoryError(
        502,
        "AUTH_SYNC_INCONSISTENT",
        "Staff profile sync failed and automatic compensation could not guarantee consistency. Recovery audit entry recorded.",
      );
    }

    throw new RepositoryError(
      502,
      "AUTH_SYNC_FAILED",
      "Unable to synchronize staff update with Firebase Auth. Changes were rolled back.",
    );
  }

  return toPublicStaffView(updated);
}
