import { z } from "zod";

export class FirebaseConfigError extends Error {
  public readonly code = "FIREBASE_CONFIG_ERROR";
  public readonly missingKeys: string[];

  constructor(message: string, missingKeys: string[] = []) {
    super(message);
    this.name = "FirebaseConfigError";
    this.missingKeys = missingKeys;
  }
}

const firebaseClientEnvSchema = z.object({
  apiKey: z.string().min(1, "NEXT_PUBLIC_FIREBASE_API_KEY is required"),
  authDomain: z.string().min(1, "NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN is required"),
  projectId: z.string().min(1, "NEXT_PUBLIC_FIREBASE_PROJECT_ID is required"),
  storageBucket: z.string().optional(),
  messagingSenderId: z.string().optional(),
  appId: z.string().min(1, "NEXT_PUBLIC_FIREBASE_APP_ID is required"),
  useEmulator: z.boolean().default(false),
});

const firebaseAdminEnvSchema = z.object({
  projectId: z.string().min(1, "FIREBASE_PROJECT_ID is required"),
  clientEmail: z
    .string()
    .email("FIREBASE_CLIENT_EMAIL must be a valid service account email"),
  privateKey: z.string().min(1, "FIREBASE_PRIVATE_KEY is required"),
  defaultRestaurantId: z.string().min(1).default("restro"),
  defaultBranchId: z.string().min(1).default("main"),
  customerSessionSecret: z
    .string()
    .min(32, "MISE_CUSTOMER_SESSION_SECRET must be at least 32 characters"),
  isProduction: z.boolean(),
  useEmulator: z.boolean(),
});

export type FirebaseClientEnv = z.infer<typeof firebaseClientEnvSchema>;
export type FirebaseAdminEnv = z.infer<typeof firebaseAdminEnvSchema>;

function normalizePrivateKey(raw: string | undefined): string {
  if (!raw) return "";
  return raw.replace(/\\n/g, "\n").trim();
}

export function getFirebaseClientEnv(
  source?: Record<string, string | undefined>,
): FirebaseClientEnv {
  // Static process.env accesses are required so Next.js/Turbopack inlines
  // NEXT_PUBLIC_* variables into browser bundles.
  const raw =
    source === undefined
      ? {
          apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
          authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
          projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
          storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
          messagingSenderId:
            process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
          appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
          useEmulator:
            process.env.NODE_ENV !== "production" &&
            process.env.NEXT_PUBLIC_FIREBASE_USE_EMULATOR === "true",
        }
      : {
          apiKey: source.NEXT_PUBLIC_FIREBASE_API_KEY,
          authDomain: source.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
          projectId: source.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
          storageBucket: source.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
          messagingSenderId: source.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
          appId: source.NEXT_PUBLIC_FIREBASE_APP_ID,
          useEmulator:
            source.NODE_ENV !== "production" &&
            source.NEXT_PUBLIC_FIREBASE_USE_EMULATOR === "true",
        };

  const parsed = firebaseClientEnvSchema.safeParse(raw);

  if (!parsed.success) {
    const missing = parsed.error.issues.map((i) => i.path.join("."));
    throw new FirebaseConfigError(
      `Invalid or missing Firebase client configuration: ${parsed.error.issues
        .map((i) => i.message)
        .join("; ")}`,
      missing,
    );
  }

  return parsed.data;
}

export function getFirebaseAdminEnv(
  source: Record<string, string | undefined> = process.env,
): FirebaseAdminEnv {
  if (typeof window !== "undefined") {
    throw new FirebaseConfigError(
      "Firebase Admin environment configuration must never be accessed in client code.",
    );
  }

  const isProduction = source.NODE_ENV === "production";
  const parsed = firebaseAdminEnvSchema.safeParse({
    projectId:
      source.FIREBASE_PROJECT_ID ?? source.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
    clientEmail: source.FIREBASE_CLIENT_EMAIL,
    privateKey: normalizePrivateKey(source.FIREBASE_PRIVATE_KEY),
    defaultRestaurantId: source.MISE_DEFAULT_RESTAURANT_ID || "restro",
    defaultBranchId: source.MISE_DEFAULT_BRANCH_ID || "main",
    customerSessionSecret: source.MISE_CUSTOMER_SESSION_SECRET,
    isProduction,
    useEmulator:
      !isProduction &&
      Boolean(
        source.FIREBASE_AUTH_EMULATOR_HOST || source.FIRESTORE_EMULATOR_HOST,
      ),
  });

  if (!parsed.success) {
    const missing = parsed.error.issues.map((i) => i.path.join("."));
    throw new FirebaseConfigError(
      `Invalid or missing Firebase Admin configuration: ${parsed.error.issues
        .map((i) => i.message)
        .join("; ")}`,
      missing,
    );
  }

  return parsed.data;
}

export function isFirebaseClientConfigured(
  source: Record<string, string | undefined> = process.env,
): boolean {
  try {
    getFirebaseClientEnv(source);
    return true;
  } catch {
    return false;
  }
}

export function isFirebaseAdminConfigured(
  source: Record<string, string | undefined> = process.env,
): boolean {
  try {
    getFirebaseAdminEnv(source);
    return true;
  } catch {
    return false;
  }
}
