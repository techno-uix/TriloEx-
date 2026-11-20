import { NextResponse } from "next/server";
import { getCurrentUserProfile } from "@/lib/auth";
import { getFirebaseAdminDb } from "@/lib/firebase/admin";
import {
  calculateJobCardTotal,
  jobOrderSequence,
  normalizeJobStatus,
  transitionJobStatus,
} from "@/lib/job-cards/job-order";
import { buildJobVisitRecord } from "@/lib/job-cards/persistence";
import { normalizeJobVisitDocument, normalizeVehicleCardDocument, printableJobCard } from "@/lib/job-cards/records";
import { customerSnapshot, isActiveVisitStatus, kilometerWarning } from "@/lib/job-cards/visit-domain";
import { jobCardSchema, validSignatureDataUrl } from "@/lib/job-cards/validation";
import { normalizeVehicleRegistration } from "@/lib/transaction-config";
import { invalidateJobCardSuggestions, writeVisitSuggestionIndex } from "@/lib/job-cards/suggestion-index-writes";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: RouteContext) {
  const profile = await getCurrentUserProfile();
  if (!profile) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const db = getFirebaseAdminDb();
  const snapshot = await db.collection("jobCardVisits").doc(id).get();
  if (!snapshot.exists || snapshot.data()?.deleted_at) {
    return NextResponse.json({ error: "Visit not found." }, { status: 404 });
  }
  const raw = snapshot.data() ?? {};
  const vehicleSnapshot = await db.collection("vehicle_cards").doc(String(raw.job_card_id ?? "")).get();
  if (!vehicleSnapshot.exists) return NextResponse.json({ error: "Vehicle card not found." }, { status: 404 });
  const vehicle = normalizeVehicleCardDocument(vehicleSnapshot.id, vehicleSnapshot.data() ?? {});
  const visit = normalizeJobVisitDocument(id, raw);
  return NextResponse.json({ vehicle, visit, data: printableJobCard(vehicle, visit) });
}

export async function PUT(request: Request, { params }: RouteContext) {
  const profile = await getCurrentUserProfile();
  if (!profile) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }
  const parsed = jobCardSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Check the visit fields.", fields: parsed.error.flatten().fieldErrors }, { status: 422 });
  }
  const payload = parsed.data;
  if (!validSignatureDataUrl(payload.customer_signature_data_url) ||
      !validSignatureDataUrl(payload.frontman_signature_data_url)) {
    return NextResponse.json({ error: "Signatures must be PNG data URLs." }, { status: 422 });
  }
  const body = json as Record<string, unknown>;
  const updateOwner = body.update_vehicle_owner === true;
  const db = getFirebaseAdminDb();
  const visitRef = db.collection("jobCardVisits").doc(id);
  try {
    const result = await db.runTransaction(async (transaction) => {
      const current = await transaction.get(visitRef);
      if (!current.exists || current.data()?.deleted_at) throw new Error("VISIT_NOT_FOUND");
      const row = current.data() ?? {};
      const cardId = String(row.job_card_id ?? "");
      const vehicleRef = db.collection("vehicle_cards").doc(cardId);
      const vehicleSnapshot = await transaction.get(vehicleRef);
      if (!vehicleSnapshot.exists || vehicleSnapshot.data()?.merged_into) throw new Error("VEHICLE_CARD_NOT_FOUND");
      const vehicleRow = vehicleSnapshot.data() ?? {};
      if (normalizeVehicleRegistration(payload.vehicle_number) !==
          normalizeVehicleRegistration(String(vehicleRow.vehicle_number ?? ""))) {
        throw new Error("VEHICLE_REGISTRATION_IMMUTABLE");
      }

      const currentNumber = String(row.job_number ?? row.job_order_no ?? "");
      if (payload.job_number && payload.job_number !== currentNumber) throw new Error("JOB_NUMBER_IMMUTABLE");
      const status = transitionJobStatus(
        normalizeJobStatus(row.status),
        payload.status,
        String(row.actual_delivery_at ?? ""),
        new Date().toISOString(),
      );
      const now = new Date().toISOString();
      const visitData = {
        ...buildJobVisitRecord(
          id,
          cardId,
          payload,
          currentNumber,
          Number(row.job_order_no ?? (jobOrderSequence(currentNumber) || 0)),
          String(row.assigned_mechanic_id ?? profile.id),
          now,
        ),
        created_at: String(row.created_at ?? now),
        status: status.status,
        actual_delivery_at: status.actual_delivery_at,
        updated_at: now,
      };
      const nowActive = isActiveVisitStatus(status.status);
      const activeVisitIds = Array.isArray(vehicleRow.active_visit_ids)
        ? vehicleRow.active_visit_ids.map(String)
        : [];
      const nextActiveVisitIds = activeVisitIds.filter((activeId) => activeId !== id);
      if (nowActive) nextActiveVisitIds.push(id);
      const oldTotal = calculateJobCardTotal(
        normalizeJobVisitDocument(id, row).work_done_items,
      );
      const nextTotal = calculateJobCardTotal(payload.work_done_items);
      const oldOwner = row.customer_snapshot && typeof row.customer_snapshot === "object"
        ? row.customer_snapshot as ReturnType<typeof customerSnapshot>
        : customerSnapshot({
          ...payload,
          customer_title: row.customer_title === "Mr." || row.customer_title === "Mrs." || row.customer_title === "Ms."
            ? row.customer_title
            : "",
          customer_name: String(row.customer_name ?? ""),
          customer_address: String(row.customer_address ?? ""),
          phone_office: String(row.phone_office ?? ""),
          phone_residence: String(row.phone_residence ?? ""),
          mobile_number: String(row.mobile_number ?? row.phone_number ?? ""),
        });
      const nextOwner = customerSnapshot(payload);
      const ownerChanged = oldOwner.customer_name !== nextOwner.customer_name ||
        oldOwner.mobile_number !== nextOwner.mobile_number;
      const shouldUpdateOwner = updateOwner && ownerChanged;
      const ownerHistory = Array.isArray(vehicleRow.owner_history) ? [...vehicleRow.owner_history] : [];
      if (shouldUpdateOwner) ownerHistory.push(oldOwner);
      const parentUpdate: Record<string, unknown> = {
        active_visit_ids: nextActiveVisitIds,
        lifetime_billed: Math.max(0, Number(vehicleRow.lifetime_billed ?? 0) + nextTotal - oldTotal),
        updated_at: now,
      };
      if (vehicleRow.latest_visit_id === id) {
        parentUpdate.latest_job_number = currentNumber;
        parentUpdate.latest_visit_date = payload.date;
        parentUpdate.latest_status = status.status;
        parentUpdate.latest_visit_total = nextTotal;
        parentUpdate.latest_repair_summary = payload.demanded_repairs.filter(Boolean).slice(0, 4).join(" · ");
        parentUpdate.kilometers = payload.kilometers;
      }
      if (shouldUpdateOwner) {
        Object.assign(parentUpdate, nextOwner, { phone_number: nextOwner.mobile_number, owner_history: ownerHistory });
      }
      const currentVehicle = normalizeVehicleCardDocument(cardId, vehicleRow);
      const normalizedVisit = normalizeJobVisitDocument(id, visitData);
      const previousIndexIds = Array.isArray(row.suggestion_index_ids)
        ? row.suggestion_index_ids.map(String)
        : [];
      const suggestionIds = writeVisitSuggestionIndex(
        db,
        transaction,
        id,
        cardId,
        printableJobCard(currentVehicle, normalizedVisit),
        previousIndexIds,
      );
      transaction.update(visitRef, { ...visitData, suggestion_index_ids: suggestionIds });
      transaction.update(vehicleRef, parentUpdate);
      return {
        cardId,
        visitData: { ...visitData, suggestion_index_ids: suggestionIds },
        lowerKm: kilometerWarning(payload.kilometers, Number(vehicleRow.kilometers ?? 0)) && vehicleRow.latest_visit_id !== id,
      };
    });
    const [vehicleSnapshot, savedVisit] = await Promise.all([
      db.collection("vehicle_cards").doc(result.cardId).get(),
      visitRef.get(),
    ]);
    const vehicle = normalizeVehicleCardDocument(result.cardId, vehicleSnapshot.data() ?? {});
    const visit = normalizeJobVisitDocument(id, savedVisit.data() ?? result.visitData);
    invalidateJobCardSuggestions();
    return NextResponse.json({
      ok: true,
      vehicle,
      visit,
      data: printableJobCard(vehicle, visit),
      warning: result.lowerKm ? "Kilometers are lower than the previous visit; saved for odometer replacement review." : "",
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message === "VISIT_NOT_FOUND") return NextResponse.json({ error: "Visit not found." }, { status: 404 });
    if (message === "VEHICLE_CARD_NOT_FOUND") return NextResponse.json({ error: "Vehicle card not found." }, { status: 404 });
    if (message === "VEHICLE_REGISTRATION_IMMUTABLE") return NextResponse.json({ error: "Registration changes belong on the vehicle card." }, { status: 422 });
    if (message === "JOB_NUMBER_IMMUTABLE") return NextResponse.json({ error: "Job Order No. cannot be changed." }, { status: 422 });
    if (message.startsWith("Cannot change job status")) return NextResponse.json({ error: message }, { status: 422 });
    console.error("Unable to update job visit:", profile.id, id, error);
    return NextResponse.json({ error: "Unable to update visit." }, { status: 500 });
  }
}

export async function DELETE(_request: Request, { params }: RouteContext) {
  const profile = await getCurrentUserProfile();
  if (!profile) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const db = getFirebaseAdminDb();
  const visitRef = db.collection("jobCardVisits").doc(id);
  try {
    await db.runTransaction(async (transaction) => {
      const current = await transaction.get(visitRef);
      if (!current.exists || current.data()?.deleted_at) throw new Error("VISIT_NOT_FOUND");
      const row = current.data() ?? {};
      const vehicleRef = db.collection("vehicle_cards").doc(String(row.job_card_id ?? ""));
      const vehicle = await transaction.get(vehicleRef);
      if (!vehicle.exists) throw new Error("VEHICLE_CARD_NOT_FOUND");
      const vehicleData = vehicle.data() ?? {};
      const history = vehicleData.latest_visit_id === id
        ? await transaction.get(db.collection("jobCardVisits").where("job_card_id", "==", String(row.job_card_id ?? "")))
        : null;
      const latest = history?.docs
        .filter((document) => document.id !== id && !document.data().deleted_at)
        .map((document) => normalizeJobVisitDocument(document.id, document.data()))
        .sort((left, right) => right.date.localeCompare(left.date))[0];
      const activeVisitIds = Array.isArray(vehicleData.active_visit_ids)
        ? vehicleData.active_visit_ids.map(String).filter((activeId) => activeId !== id)
        : [];
      const total = calculateJobCardTotal(normalizeJobVisitDocument(id, row).work_done_items);
      const now = new Date().toISOString();
      if (Array.isArray(row.suggestion_index_ids)) {
        row.suggestion_index_ids.forEach((suggestionId) =>
          transaction.delete(db.collection("jobCardSuggestions").doc(String(suggestionId))),
        );
      }
      transaction.update(visitRef, { deleted_at: now, deleted_by: profile.id, updated_at: now });
      const vehicleUpdate: Record<string, unknown> = {
        active_visit_ids: activeVisitIds,
        lifetime_billed: Math.max(0, Number(vehicleData.lifetime_billed ?? 0) - total),
        visit_count: Math.max(0, Number(vehicleData.visit_count ?? 0) - 1),
        updated_at: now,
      };
      if (vehicleData.latest_visit_id === id) {
        Object.assign(vehicleUpdate, latest ? {
          latest_visit_id: latest.id,
          latest_job_number: latest.job_number,
          latest_visit_date: latest.date,
          latest_status: latest.status,
          latest_visit_total: calculateJobCardTotal(latest.work_done_items),
          latest_repair_summary: latest.demanded_repairs.filter(Boolean).slice(0, 4).join(" · "),
          kilometers: latest.kilometers,
        } : {
          latest_visit_id: "",
          latest_job_number: "",
          latest_visit_date: "",
          latest_status: "",
          latest_visit_total: 0,
          latest_repair_summary: "",
          kilometers: 0,
        });
      }
      transaction.update(vehicleRef, vehicleUpdate);
    });
    invalidateJobCardSuggestions();
    return NextResponse.json({ ok: true, retained: true });
  } catch (error) {
    if (error instanceof Error && error.message === "VISIT_NOT_FOUND") {
      return NextResponse.json({ error: "Visit not found." }, { status: 404 });
    }
    console.error("Unable to soft-delete job visit:", profile.id, id, error);
    return NextResponse.json({ error: "Unable to delete visit." }, { status: 500 });
  }
}
