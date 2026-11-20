import { getFirebaseAdminDb } from "@/lib/firebase/admin";
import type { Transaction } from "firebase-admin/firestore";

const WINDOW_MS = 60_000;
const MAX_WRITES_PER_WINDOW = 12;

function writeLimitReference(uid: string, operation: string) {
  return getFirebaseAdminDb().collection("apiWriteLimits").doc(`${uid}_${operation}`);
}

function nextWriteLimit(
  snapshot: FirebaseFirestore.DocumentSnapshot,
  now: number,
  maximum: number,
) {
  const windowStartedAt = Number(snapshot.data()?.windowStartedAt ?? 0);
  const count = Number(snapshot.data()?.count ?? 0);
  if (now - windowStartedAt >= WINDOW_MS || windowStartedAt > now) {
    return { windowStartedAt: now, count: 1 };
  }
  if (count >= maximum) return null;
  return { windowStartedAt, count: count + 1 };
}

export async function runRateLimitedWrite<T>(
  uid: string,
  operation: string,
  write: (transaction: Transaction) => Promise<T> | T,
  maximum = MAX_WRITES_PER_WINDOW,
): Promise<{ allowed: true; value: T } | { allowed: false }> {
  const db = getFirebaseAdminDb();
  const ref = db.collection("apiWriteLimits").doc(`${uid}_${operation}`);
  const now = Date.now();

  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const limit = nextWriteLimit(snapshot, now, maximum);
    if (!limit) return { allowed: false } as const;
    transaction.set(ref, limit);
    const value = await write(transaction);
    return { allowed: true, value } as const;
  });
}

export async function allowWrite(
  uid: string,
  operation: string,
  maximum = MAX_WRITES_PER_WINDOW,
) {
  const db = getFirebaseAdminDb();
  const ref = writeLimitReference(uid, operation);
  const now = Date.now();

  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const limit = nextWriteLimit(snapshot, now, maximum);
    if (!limit) return false;
    transaction.set(ref, limit);
    return true;
  });
}
