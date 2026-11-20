import { NextResponse } from "next/server";
import { getCurrentUserProfile } from "@/lib/auth";
import { getFirebaseAdminDb } from "@/lib/firebase/admin";
import { can } from "@/lib/permissions";

export async function GET() {
  const profile = await getCurrentUserProfile();
  if (!profile) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!can(profile, "viewOwnTransactions")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const snapshot = await getFirebaseAdminDb()
    .collection("operations")
    .doc("transactionsRevision_shared")
    .get();
  return NextResponse.json({ revision: Number(snapshot.data()?.revision ?? 0) });
}
