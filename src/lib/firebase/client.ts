import { getApp, getApps, initializeApp, type FirebaseApp } from "firebase/app";
import { connectAuthEmulator, getAuth, type Auth } from "firebase/auth";
import {
  connectFirestoreEmulator,
  getFirestore,
  type Firestore,
} from "firebase/firestore";
import { getFirebaseClientEnv } from "./env";

let authEmulatorConnected = false;
let firestoreEmulatorConnected = false;

export function getFirebaseClientApp(): FirebaseApp {
  if (getApps().length > 0) {
    return getApp();
  }
  const env = getFirebaseClientEnv();
  return initializeApp({
    apiKey: env.apiKey,
    authDomain: env.authDomain,
    projectId: env.projectId,
    storageBucket: env.storageBucket,
    messagingSenderId: env.messagingSenderId,
    appId: env.appId,
  });
}

export function getFirebaseClientAuth(): Auth {
  const app = getFirebaseClientApp();
  const auth = getAuth(app);
  const env = getFirebaseClientEnv();
  if (
    env.useEmulator &&
    !authEmulatorConnected &&
    typeof window !== "undefined"
  ) {
    connectAuthEmulator(auth, "http://127.0.0.1:9099", {
      disableWarnings: true,
    });
    authEmulatorConnected = true;
  }
  return auth;
}

export function getFirebaseClientFirestore(): Firestore {
  const app = getFirebaseClientApp();
  const db = getFirestore(app);
  const env = getFirebaseClientEnv();
  if (
    env.useEmulator &&
    !firestoreEmulatorConnected &&
    typeof window !== "undefined"
  ) {
    connectFirestoreEmulator(db, "127.0.0.1", 8080);
    firestoreEmulatorConnected = true;
  }
  return db;
}
