import "server-only";
import { requireEnv } from "@/lib/env";

export function getFirebaseAdminEnv() {
  return {
    projectId: requireEnv(process.env.FIREBASE_PROJECT_ID, "FIREBASE_PROJECT_ID"),
    clientEmail: requireEnv(process.env.FIREBASE_CLIENT_EMAIL, "FIREBASE_CLIENT_EMAIL"),
    privateKey: requireEnv(process.env.FIREBASE_PRIVATE_KEY, "FIREBASE_PRIVATE_KEY").replace(/\\n/g, "\n"),
  };
}
