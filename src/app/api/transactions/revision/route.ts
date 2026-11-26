import { NextResponse } from "next/server";
import { getCurrentUserProfile } from "@/lib/auth";
import { getFirebaseAdminDb } from "@/lib/firebase/admin";
import { isFirestoreQuotaError } from "@/lib/firebase/errors";
import { can } from "@/lib/permissions";

export async function GET() {
  const profile = await getCurrentUserProfile();
  if (!profile) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!can(profile, "viewOwnTransactions")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  try {
    const snapshot = await getFirebaseAdminDb()
      .collection("operations")
      .doc("transactionsRevision_shared")
      .get();
    return NextResponse.json({ revision: Number(snapshot.data()?.revision ?? 0) });
  } catch (error) {
    const quotaExceeded = isFirestoreQuotaError(error);
    console.error("Unable to read transaction revision.", { userId: profile.id, quotaExceeded });
    return NextResponse.json(
      { error: "Live transaction updates are temporarily unavailable." },
      quotaExceeded
        ? { status: 503, headers: { "Retry-After": "60", "X-Firestore-Quota": "exhausted" } }
        : { status: 500 },
    );
  }
}
