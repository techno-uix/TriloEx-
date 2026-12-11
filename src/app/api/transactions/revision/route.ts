import { NextResponse } from "next/server";
import { getCurrentUserProfile } from "@/lib/auth";
import { getAppDb } from "@/lib/db/document-store";
import { isNeonUnavailableError } from "@/lib/db/errors";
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
    const snapshot = await getAppDb()
      .collection("operations")
      .doc("transactionsRevision_shared")
      .get();
    return NextResponse.json({ revision: Number(snapshot.data()?.revision ?? 0) });
  } catch (error) {
    const databaseUnavailable = isNeonUnavailableError(error);
    console.error("Unable to read transaction revision.", { userId: profile.id, databaseUnavailable });
    return NextResponse.json(
      { error: "Live transaction updates are temporarily unavailable." },
      databaseUnavailable
        ? { status: 503, headers: { "Retry-After": "30", "X-Database-Unavailable": "true" } }
        : { status: 500 },
    );
  }
}
