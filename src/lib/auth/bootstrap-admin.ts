import { z } from "zod";
import {
  branchDocPath,
  getAdminAuth,
  getAdminDb,
  restaurantDocPath,
  staffCollectionPath,
} from "../firebase/admin.ts";
import { getFirebaseAdminEnv } from "../firebase/env.ts";
import type { StaffFirestoreRecord } from "./staff-auth.ts";

export const ROOT_ADMIN_STAFF_ID = "STF-1001";

const bootstrapEnvSchema = z.object({
  email: z.string().email("MISE_BOOTSTRAP_ADMIN_EMAIL must be a valid email"),
  password: z
    .string()
    .min(8, "MISE_BOOTSTRAP_ADMIN_PASSWORD must be at least 8 characters"),
  name: z.string().min(1).default("System Administrator"),
  restaurantId: z.string().min(1).default("restro"),
  branchId: z.string().min(1).default("main"),
});

export type BootstrapAdminConfig = z.infer<typeof bootstrapEnvSchema>;

export class BootstrapConflictError extends Error {
  public readonly code = "BOOTSTRAP_CONFLICT";

  constructor(message: string) {
    super(message);
    this.name = "BootstrapConflictError";
  }
}

export interface BootstrapAuthUser {
  uid: string;
  email?: string;
}

export interface BootstrapDeps {
  getAuthUserByEmail(email: string): Promise<BootstrapAuthUser | null>;
  createAuthUser(input: {
    email: string;
    password: string;
    displayName: string;
  }): Promise<BootstrapAuthUser>;
  setCustomUserClaims(
    uid: string,
    claims: Record<string, unknown>,
  ): Promise<void>;
  ensureRestaurantAndBranch(
    restaurantId: string,
    branchId: string,
    now: number,
  ): Promise<void>;
  getStaffById(
    restaurantId: string,
    branchId: string,
    staffId: string,
  ): Promise<StaffFirestoreRecord | null>;
  getStaffByEmail(
    restaurantId: string,
    branchId: string,
    email: string,
  ): Promise<StaffFirestoreRecord | null>;
  upsertStaffProfile(
    restaurantId: string,
    branchId: string,
    record: StaffFirestoreRecord,
  ): Promise<void>;
}

export function getBootstrapAdminConfig(
  source: Record<string, string | undefined> = process.env,
): BootstrapAdminConfig {
  const adminEnv = getFirebaseAdminEnv(source);
  const parsed = bootstrapEnvSchema.safeParse({
    email: source.MISE_BOOTSTRAP_ADMIN_EMAIL,
    password: source.MISE_BOOTSTRAP_ADMIN_PASSWORD,
    name: source.MISE_BOOTSTRAP_ADMIN_NAME || "System Administrator",
    restaurantId: adminEnv.defaultRestaurantId,
    branchId: adminEnv.defaultBranchId,
  });

  if (!parsed.success) {
    throw new Error(
      `Invalid bootstrap configuration: ${parsed.error.issues
        .map((i) => i.message)
        .join("; ")}`,
    );
  }

  return {
    ...parsed.data,
    email: parsed.data.email.trim().toLowerCase(),
    name: parsed.data.name.trim(),
  };
}

export function createFirebaseBootstrapDeps(): BootstrapDeps {
  const auth = getAdminAuth();
  const db = getAdminDb();

  return {
    async getAuthUserByEmail(email) {
      try {
        const user = await auth.getUserByEmail(email);
        return { uid: user.uid, email: user.email };
      } catch (err) {
        const code = (err as { code?: string }).code;
        if (code === "auth/user-not-found") return null;
        throw err;
      }
    },
    async createAuthUser(input) {
      const user = await auth.createUser({
        email: input.email,
        password: input.password,
        displayName: input.displayName,
        disabled: false,
      });
      return { uid: user.uid, email: user.email };
    },
    async setCustomUserClaims(uid, claims) {
      await auth.setCustomUserClaims(uid, claims);
    },
    async ensureRestaurantAndBranch(restaurantId, branchId, now) {
      const rRef = db.doc(restaurantDocPath(restaurantId));
      const rSnap = await rRef.get();
      if (!rSnap.exists) {
        await rRef.set({
          id: restaurantId,
          name: "Restro",
          currency: "INR",
          createdAt: now,
          updatedAt: now,
        });
      }

      const bRef = db.doc(branchDocPath(restaurantId, branchId));
      const bSnap = await bRef.get();
      if (!bSnap.exists) {
        await bRef.set({
          id: branchId,
          restaurantId,
          name: "Main Branch",
          defaultTaxBps: 500,
          operatingStatus: "open",
          floors: [],
          createdAt: now,
          updatedAt: now,
        });
      }
    },
    async getStaffById(restaurantId, branchId, staffId) {
      const snap = await db
        .collection(staffCollectionPath(restaurantId, branchId))
        .doc(staffId)
        .get();
      return snap.exists ? (snap.data() as StaffFirestoreRecord) : null;
    },
    async getStaffByEmail(restaurantId, branchId, email) {
      const query = await db
        .collection(staffCollectionPath(restaurantId, branchId))
        .where("email", "==", email)
        .limit(1)
        .get();
      if (query.empty) return null;
      return query.docs[0].data() as StaffFirestoreRecord;
    },
    async upsertStaffProfile(restaurantId, branchId, record) {
      await db
        .collection(staffCollectionPath(restaurantId, branchId))
        .doc(record.staffId)
        .set(record, { merge: false });
    },
  };
}

export async function bootstrapRootAdmin(
  config: BootstrapAdminConfig,
  deps: BootstrapDeps = createFirebaseBootstrapDeps(),
  now: number = Date.now(),
): Promise<{
  status: "created" | "verified";
  staffId: string;
  restaurantId: string;
  branchId: string;
}> {
  const normalizedEmail = config.email.trim().toLowerCase();

  // Check for conflicts BEFORE creating/modifying any record
  const existingById = await deps.getStaffById(
    config.restaurantId,
    config.branchId,
    ROOT_ADMIN_STAFF_ID,
  );
  if (existingById) {
    if (
      existingById.email.toLowerCase() !== normalizedEmail ||
      existingById.role !== "admin"
    ) {
      throw new BootstrapConflictError(
        `${ROOT_ADMIN_STAFF_ID} already exists with a conflicting email or role. Aborting without overwriting.`,
      );
    }
  }

  const existingByEmail = await deps.getStaffByEmail(
    config.restaurantId,
    config.branchId,
    normalizedEmail,
  );
  if (existingByEmail && existingByEmail.staffId !== ROOT_ADMIN_STAFF_ID) {
    throw new BootstrapConflictError(
      `Email ${normalizedEmail} is already assigned to staff ID ${existingByEmail.staffId}. Aborting without overwriting.`,
    );
  }

  let authUser = await deps.getAuthUserByEmail(normalizedEmail);
  if (existingById && authUser && existingById.authUid !== authUser.uid) {
    throw new BootstrapConflictError(
      `${ROOT_ADMIN_STAFF_ID} is linked to a different Firebase Auth UID. Aborting without overwriting.`,
    );
  }

  let created = false;
  if (!authUser) {
    if (existingById) {
      throw new BootstrapConflictError(
        `${ROOT_ADMIN_STAFF_ID} exists in Firestore but its Firebase Auth user is missing. Resolve manually before retrying.`,
      );
    }
    authUser = await deps.createAuthUser({
      email: normalizedEmail,
      password: config.password,
      displayName: config.name,
    });
    created = true;
  }

  await deps.ensureRestaurantAndBranch(
    config.restaurantId,
    config.branchId,
    now,
  );

  await deps.setCustomUserClaims(authUser.uid, {
    restaurantId: config.restaurantId,
    branchId: config.branchId,
    role: "admin",
    staffId: ROOT_ADMIN_STAFF_ID,
    status: "active",
  });

  if (!existingById) {
    await deps.upsertStaffProfile(config.restaurantId, config.branchId, {
      id: ROOT_ADMIN_STAFF_ID,
      staffId: ROOT_ADMIN_STAFF_ID,
      authUid: authUser.uid,
      name: config.name,
      email: normalizedEmail,
      role: "admin",
      status: "active",
      restaurantId: config.restaurantId,
      branchId: config.branchId,
      createdAt: now,
      updatedAt: now,
    });
    created = true;
  }

  return {
    status: created ? "created" : "verified",
    staffId: ROOT_ADMIN_STAFF_ID,
    restaurantId: config.restaurantId,
    branchId: config.branchId,
  };
}
