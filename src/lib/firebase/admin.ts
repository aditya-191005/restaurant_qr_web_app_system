import {
  cert,
  getApp,
  getApps,
  initializeApp,
  type App,
} from "firebase-admin/app";
import { getAuth, type Auth } from "firebase-admin/auth";
import { getFirestore, type Firestore } from "firebase-admin/firestore";
import {
  branchDocPath,
  restaurantDocPath,
  staffCollectionPath,
  tableSessionsCollectionPath,
  tablesCollectionPath,
} from "../firestore/paths.ts";
import { FirebaseConfigError, getFirebaseAdminEnv } from "./env.ts";

function assertServerOnly(): void {
  if (typeof window !== "undefined") {
    throw new FirebaseConfigError(
      "Firebase Admin SDK cannot be imported or executed in client-side code.",
    );
  }
}

export function getFirebaseAdminApp(): App {
  assertServerOnly();
  if (getApps().length > 0) {
    return getApp();
  }
  const env = getFirebaseAdminEnv();
  return initializeApp({
    credential: cert({
      projectId: env.projectId,
      clientEmail: env.clientEmail,
      privateKey: env.privateKey,
    }),
    projectId: env.projectId,
  });
}

export function getAdminAuth(): Auth {
  assertServerOnly();
  return getAuth(getFirebaseAdminApp());
}

export function getAdminDb(): Firestore {
  assertServerOnly();
  return getFirestore(getFirebaseAdminApp());
}

export {
  branchDocPath,
  restaurantDocPath,
  staffCollectionPath,
  tableSessionsCollectionPath,
  tablesCollectionPath,
};
