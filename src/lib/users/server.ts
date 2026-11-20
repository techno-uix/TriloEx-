import { NextResponse } from "next/server";
import { getCurrentUserProfile } from "@/lib/auth";
import { getFirebaseAdminDb } from "@/lib/firebase/admin";

export async function requireAuthenticatedUserApi() {
  const profile = await getCurrentUserProfile();

  if (!profile) {
    return {
      profile: null,
      response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    };
  }

  return { profile, response: null };
}

export async function writeAuditLog(
  request: Request,
  actorUid: string,
  action: string,
  targetUid: string,
) {
  const forwardedFor = request.headers.get("x-forwarded-for");
  const ip =
    forwardedFor?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip")?.trim() ||
    null;

  const entry = {
    actorUid,
    action,
    targetUid,
    timestamp: new Date().toISOString(),
    ip,
  };
  const ref = getFirebaseAdminDb().collection("auditLogs").doc();
  await ref.set(entry);
  return { id: ref.id, ...entry };
}

export async function acquirePasswordResetCooldown(targetUid: string) {
  const db = getFirebaseAdminDb();
  const cooldownRef = db
    .collection("passwordResetCooldowns")
    .doc(targetUid);
  const cooldownMs = 5 * 60 * 1000;

  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(cooldownRef);
    const lastSentAt = Number(snapshot.data()?.lastSentAt ?? 0);

    if (Date.now() - lastSentAt < cooldownMs) {
      return false;
    }

    transaction.set(cooldownRef, { lastSentAt: Date.now() });
    return true;
  });
}
