import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { getCurrentUserProfile } from "@/lib/auth";
import { getFirebaseAdminDb } from "@/lib/firebase/admin";
import { JOB_CARD_SUGGESTION_FIELDS, type JobCardSuggestionField } from "@/lib/job-cards/suggestion-config";
import { clearJobCardSuggestionCache } from "@/lib/job-cards/suggestion-cache";
import { normalizeSuggestionText } from "@/lib/job-cards/suggestions";

export async function POST(request: Request) {
  const profile = await getCurrentUserProfile();
  if (!profile) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }
  const body = json && typeof json === "object" ? json as Record<string, unknown> : {};
  const field = body.field;
  const value = typeof body.value === "string" ? body.value.trim() : "";
  if (typeof field !== "string" ||
      !JOB_CARD_SUGGESTION_FIELDS.includes(field as JobCardSuggestionField) ||
      !value) {
    return NextResponse.json({ error: "Provide a supported field and suggestion value." }, { status: 422 });
  }
  const normalized = normalizeSuggestionText(value);
  const id = createHash("sha256")
    .update(`${profile.id}\u0000${field}\u0000${normalized}`)
    .digest("hex");
  await getFirebaseAdminDb().collection("jobCardSuggestionExclusions").doc(id).set({
    user_id: profile.id,
    field,
    value,
    normalized,
    created_at: new Date().toISOString(),
  }, { merge: true });
  clearJobCardSuggestionCache();
  return NextResponse.json({ ok: true, id });
}
