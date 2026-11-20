import { NextResponse } from "next/server";
import { getCurrentUserProfile } from "@/lib/auth";
import { getFirebaseAdminDb } from "@/lib/firebase/admin";
import { clearJobCardSuggestionCache } from "@/lib/job-cards/suggestion-cache";

type RouteContext = { params: Promise<{ id: string }> };

export async function DELETE(_request: Request, { params }: RouteContext) {
  const profile = await getCurrentUserProfile();
  if (!profile) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const ref = getFirebaseAdminDb().collection("jobCardSuggestionExclusions").doc(id);
  const snapshot = await ref.get();
  if (!snapshot.exists || snapshot.data()?.user_id !== profile.id) {
    return NextResponse.json({ error: "Suggestion exclusion not found." }, { status: 404 });
  }
  await ref.delete();
  clearJobCardSuggestionCache();
  return NextResponse.json({ ok: true });
}
