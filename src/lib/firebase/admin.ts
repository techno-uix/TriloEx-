import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";
import { getFirebaseAdminEnv, getFirebasePublicEnv } from "@/lib/env";

function getFirebaseAdminApp() {
  const existing = getApps();

  if (existing.length > 0) {
    return existing[0];
  }

  const { projectId, clientEmail, privateKey } = getFirebaseAdminEnv();

  return initializeApp({
    credential: cert({
      projectId,
      clientEmail,
      privateKey,
    }),
  });
}

export function getFirebaseAdminAuth() {
  return getAuth(getFirebaseAdminApp());
}

export function getLegacyFirestoreDb() {
  return getFirestore(getFirebaseAdminApp());
}

export function getFirebaseAdminStorageBucket() {
  return getStorage(getFirebaseAdminApp()).bucket(
    getFirebasePublicEnv().storageBucket,
  );
}
