import { initializeApp, getApps, getApp } from "firebase/app";
import { getAuth } from "firebase/auth";
import { getFirebasePublicEnv } from "@/lib/env";

function getFirebaseApp() {
  const config = getFirebasePublicEnv();
  return getApps().length ? getApp() : initializeApp(config);
}

export function getFirebaseClientAuth() {
  return getAuth(getFirebaseApp());
}
