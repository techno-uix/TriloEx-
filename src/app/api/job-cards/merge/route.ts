import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUserProfile } from "@/lib/auth";
import { getAppDb } from "@/lib/db/document-store";
import type { DocumentWriteBatch } from "@/lib/db/document-store";
import { calculateJobCardTotal, normalizeJobStatus } from "@/lib/job-cards/job-order";
import { normalizeJobVisitDocument } from "@/lib/job-cards/records";
import { isActiveVisitStatus, normalizeRegistrationKey } from "@/lib/job-cards/visit-domain";
import { invalidateJobCardSuggestions } from "@/lib/job-cards/suggestion-index-writes";

const requestSchema = z.object({
  source_id: z.string().min(1),
  target_id: z.string().min(1),
}).refine((value) => value.source_id !== value.target_id, {
  message: "Choose two different vehicle cards.",
});

export async function POST(request: Request) {
  const profile = await getCurrentUserProfile();
  if (!profile) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }
  const parsed = requestSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Choose two vehicle cards." }, { status: 422 });
  }

  const { source_id: sourceId, target_id: targetId } = parsed.data;
  const db = getAppDb();
  const vehicles = db.collection("vehicle_cards");
  const sourceRef = vehicles.doc(sourceId);
  const targetRef = vehicles.doc(targetId);
  try {
    const [sourceSnapshot, targetSnapshot] = await Promise.all([sourceRef.get(), targetRef.get()]);
    if (!sourceSnapshot.exists || !targetSnapshot.exists) {
      return NextResponse.json({ error: "Both vehicle cards must exist." }, { status: 404 });
    }
    const source = sourceSnapshot.data() ?? {};
    const target = targetSnapshot.data() ?? {};
    if (source.merged_into === targetId) {
      return NextResponse.json({ ok: true, source_id: sourceId, target_id: targetId, already_merged: true });
    }
    const sourceRegistration = normalizeRegistrationKey(String(source.vehicle_number ?? ""));
    if (!sourceRegistration || sourceRegistration !== normalizeRegistrationKey(String(target.vehicle_number ?? ""))) {
      return NextResponse.json({ error: "Only cards with the same normalized registration can be merged." }, { status: 422 });
    }

    const [sourceVisits, targetVisits] = await Promise.all([
      db.collection("jobCardVisits").where("job_card_id", "==", sourceId).get(),
      db.collection("jobCardVisits").where("job_card_id", "==", targetId).get(),
    ]);
    const movedVisits = sourceVisits.docs;
    const allVisits = [
      ...targetVisits.docs.filter((document) => !document.data().deleted_at),
      ...movedVisits,
    ];
    const writes: Array<(batch: DocumentWriteBatch) => void> = [];
    for (const document of movedVisits) {
      const data = document.data();
      writes.push((batch) => batch.update(document.ref, { job_card_id: targetId }));
      if (Array.isArray(data.suggestion_index_ids)) {
        data.suggestion_index_ids.map(String).forEach((suggestionId) => {
          writes.push((batch) => batch.set(db.collection("jobCardSuggestions").doc(suggestionId), {
            vehicle_id: targetId,
          }, { merge: true }));
        });
      }
    }
    for (let offset = 0; offset < writes.length; offset += 400) {
      const batch = db.batch();
      writes.slice(offset, offset + 400).forEach((write) => write(batch));
      await batch.commit();
    }

    const normalized = allVisits.map((document) => ({
      id: document.id,
      visit: normalizeJobVisitDocument(document.id, document.data()),
    })).filter(({ visit }) => !visit.deleted_at).sort((left, right) => right.visit.date.localeCompare(left.visit.date));
    const latest = normalized[0];
    const activeVisitIds = normalized
      .filter(({ visit }) => isActiveVisitStatus(normalizeJobStatus(visit.status)))
      .map(({ id }) => id);
    const lifetimeBilled = normalized.reduce((total, { visit }) => total + calculateJobCardTotal(visit.work_done_items), 0);
    const now = new Date().toISOString();
    const mergeId = createHash("sha256").update(`${sourceId}:${targetId}`).digest("hex");
    const finalBatch = db.batch();
    finalBatch.update(targetRef, {
      active_visit_ids: activeVisitIds,
      visit_count: normalized.length,
      lifetime_billed: lifetimeBilled,
      ...(latest ? {
        latest_visit_id: latest.id,
        latest_job_number: latest.visit.job_number,
        latest_visit_date: latest.visit.date,
        latest_status: latest.visit.status,
        latest_visit_total: calculateJobCardTotal(latest.visit.work_done_items),
        latest_repair_summary: latest.visit.demanded_repairs.filter(Boolean).slice(0, 4).join(" · "),
        kilometers: latest.visit.kilometers,
      } : {}),
      updated_at: now,
    });
    finalBatch.update(sourceRef, {
      is_active: false,
      deleted_at: now,
      merged_into: targetId,
      active_visit_ids: [],
      visit_count: 0,
      lifetime_billed: 0,
      updated_at: now,
    });
    finalBatch.set(db.collection("vehicleCardRegistryV2").doc(sourceRegistration), {
      vehicle_number: String(target.vehicle_number ?? ""),
      vehicle_card_id: targetId,
      is_active: true,
      updated_at: now,
    }, { merge: true });
    finalBatch.set(db.collection("auditLogs").doc(`vehicle-merge-${mergeId}`), {
      action: "merge_vehicle_cards",
      actor_uid: profile.id,
      source_vehicle_id: sourceId,
      target_vehicle_id: targetId,
      moved_visit_count: movedVisits.length,
      created_at: now,
    }, { merge: true });
    await finalBatch.commit();
    invalidateJobCardSuggestions();
    return NextResponse.json({ ok: true, source_id: sourceId, target_id: targetId, moved_visit_count: movedVisits.length });
  } catch (error) {
    console.error("Unable to merge duplicate vehicle cards:", profile.id, sourceId, targetId, error);
    return NextResponse.json({ error: "Unable to merge vehicle cards." }, { status: 500 });
  }
}
