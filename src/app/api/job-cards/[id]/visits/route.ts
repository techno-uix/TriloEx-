import { NextResponse } from "next/server";
import { getCurrentUserProfile } from "@/lib/auth";
import { getFirebaseAdminDb } from "@/lib/firebase/admin";
import {
  calculateJobCardTotal,
  jobCardNumber,
  nextJobCardSequence,
} from "@/lib/job-cards/job-order";
import { normalizeJobCardDocument } from "@/lib/job-cards/migration";
import { buildJobVisitRecord } from "@/lib/job-cards/persistence";
import { normalizeJobVisitDocument, normalizeVehicleCardDocument, printableJobCard } from "@/lib/job-cards/records";
import { canStartVisit, customerSnapshot, isActiveVisitStatus, kilometerWarning } from "@/lib/job-cards/visit-domain";
import { jobCardSchema, validSignatureDataUrl } from "@/lib/job-cards/validation";
import { normalizeVehicleRegistration } from "@/lib/transaction-config";
import { normalizeVehicleNumber } from "@/lib/vehicle-number";
import { invalidateJobCardSuggestions, writeVisitSuggestionIndex } from "@/lib/job-cards/suggestion-index-writes";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: RouteContext) {
  const profile = await getCurrentUserProfile();
  if (!profile) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const db = getFirebaseAdminDb();
  const vehicleSnapshot = await db.collection("vehicle_cards").doc(id).get();
  if (!vehicleSnapshot.exists) {
    const legacy = await db.collection("job_cards").doc(id).get();
    if (!legacy.exists) return NextResponse.json({ error: "Vehicle card not found." }, { status: 404 });
    const parent = db.collection("job_cards").doc(id);
    const archived = await parent.collection("visits").orderBy("archived_at", "desc").limit(500).get();
    const previous = archived.docs.map((document) =>
      normalizeJobCardDocument(id, document.data() as Record<string, unknown>),
    );
    const latest = normalizeJobCardDocument(id, legacy.data() as Record<string, unknown>);
    const legacyRegistration = normalizeVehicleRegistration(String(legacy.data()?.vehicle_number ?? ""));
    const legacyKey = normalizeVehicleNumber(legacyRegistration);
    const transactionSnapshot = await db.collection("expenses").limit(1000).get();
    const transactions = transactionSnapshot.docs
      .map((document) => ({ id: document.id, ...document.data() }) as Record<string, unknown> & { id: string })
      .filter((row) =>
        !row.deletedAt && !row.deleted_at &&
        normalizeVehicleNumber(String(row.vehicle_number_key ?? row.vehicle_number ?? "")) === legacyKey,
      );
    return NextResponse.json({
      legacy: true,
      visits: [latest, ...previous].sort((left, right) => right.date.localeCompare(left.date)),
      transactions,
      lifetime: {
        visit_count: previous.length + 1,
        total_billed: [latest, ...previous].reduce((total, visit) => total + calculateJobCardTotal(visit.work_done_items), 0),
      },
    });
  }

  const search = new URL(request.url).searchParams;
  const from = search.get("from") ?? "";
  const to = search.get("to") ?? "";
  const status = search.get("status") ?? "";
  const vehicle = normalizeVehicleCardDocument(id, vehicleSnapshot.data() ?? {});
  const snapshot = await db.collection("jobCardVisits")
    .where("job_card_id", "==", id)
    .orderBy("date", "desc")
    .limit(1000)
    .get();
  const allVisits = snapshot.docs.flatMap((document) => {
    const data = document.data();
    return data.deleted_at ? [] : [normalizeJobVisitDocument(document.id, data)];
  });
  const visits = allVisits.filter((visit) => {
    const date = visit.date.slice(0, 10);
    return (!from || date >= from) && (!to || date <= to) && (!status || visit.status === status);
  });
  const transactionSnapshot = await db.collection("expenses").limit(1000).get();
  const vehicleKey = normalizeVehicleNumber(String(vehicle.vehicle_number ?? ""));
  const transactions = transactionSnapshot.docs
    .map((document) => ({ id: document.id, ...document.data() }) as Record<string, unknown> & { id: string })
    .filter((row) =>
      !row.deletedAt && !row.deleted_at &&
      normalizeVehicleNumber(String(row.vehicle_number_key ?? row.vehicle_number ?? "")) === vehicleKey,
    );
  return NextResponse.json({
    vehicle,
    visits: visits.map((visit) => printableJobCard(vehicle, visit)),
    transactions,
    lifetime: {
      visit_count: vehicle.visit_count,
      total_billed: Number(vehicleSnapshot.data()?.lifetime_billed ?? 0),
    },
  });
}

export async function POST(request: Request, { params }: RouteContext) {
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
    return NextResponse.json({ error: "Check the job card fields.", fields: parsed.error.flatten().fieldErrors }, { status: 422 });
  }
  const payload = parsed.data;
  if (!validSignatureDataUrl(payload.customer_signature_data_url) ||
      !validSignatureDataUrl(payload.frontman_signature_data_url)) {
    return NextResponse.json({ error: "Signatures must be PNG data URLs." }, { status: 422 });
  }
  if (payload.status !== "Draft" && payload.status !== "Open") {
    return NextResponse.json({ error: "A new visit must start as Draft or Open." }, { status: 422 });
  }

  const body = json as Record<string, unknown>;
  const overrideOpenVisit = body.override_open_visit === true;
  const updateOwner = body.update_vehicle_owner === true;
  const db = getFirebaseAdminDb();
  const vehicleRef = db.collection("vehicle_cards").doc(id);
  const visitRef = db.collection("jobCardVisits").doc();
  try {
    const result = await db.runTransaction(async (transaction) => {
      const [current, sequenceSnapshot] = await Promise.all([
        transaction.get(vehicleRef),
        transaction.get(db.collection("operations").doc("jobCardNumberSequence")),
      ]);
      if (!current.exists || current.data()?.merged_into) throw new Error("VEHICLE_CARD_NOT_FOUND");
      const row = current.data() ?? {};
      if (row.is_active === false) throw new Error("VEHICLE_CARD_DELETED");
      const currentRegistration = normalizeVehicleRegistration(String(row.vehicle_number ?? ""));
      if (normalizeVehicleRegistration(payload.vehicle_number) !== currentRegistration) {
        throw new Error("VEHICLE_REGISTRATION_IMMUTABLE");
      }
      const previousKilometers = Number(row.kilometers ?? 0);
      if (payload.kilometers < previousKilometers && body.confirm_lower_km !== true) {
        throw new Error(`KILOMETERS_LOWER:${previousKilometers}`);
      }

      const activeVisitIds = Array.isArray(row.active_visit_ids)
        ? row.active_visit_ids.map(String)
        : [];
      if (!canStartVisit(activeVisitIds, overrideOpenVisit)) {
        throw new Error(`ACTIVE_VISIT:${activeVisitIds[0]}`);
      }

      const legacyDocs = sequenceSnapshot.exists ? null : await transaction.get(db.collection("job_cards"));
      const visitDocs = sequenceSnapshot.exists ? null : await transaction.get(db.collection("jobCardVisits"));
      const existingNumbers = [
        ...(legacyDocs?.docs.flatMap((document) => {
          const value = document.data();
          return [String(value.job_number ?? ""), String(value.job_order_no ?? "")];
        }) ?? []),
        ...(visitDocs?.docs.map((document) => String(document.data().job_number ?? "")) ?? []),
      ];
      const currentNumber = Math.max(
        Number(sequenceSnapshot.data()?.lastNumber ?? 174),
        nextJobCardSequence(existingNumbers, 174) - 1,
        174,
      );
      const sequence = currentNumber + 1;
      if (!Number.isSafeInteger(sequence)) throw new Error("JOB_NUMBER_SEQUENCE_INVALID");
      const jobNumber = jobCardNumber(sequence);
      const now = new Date().toISOString();
      const visitData = buildJobVisitRecord(
        visitRef.id,
        id,
        { ...payload, vehicle_number: currentRegistration },
        jobNumber,
        sequence,
        profile.id,
        now,
      );
      const wasLowerKm = kilometerWarning(payload.kilometers, Number(row.kilometers ?? 0));
      const oldOwner = customerSnapshot({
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
      const newOwner = customerSnapshot(payload);
      const ownerChanged = oldOwner.customer_name !== newOwner.customer_name ||
        oldOwner.mobile_number !== newOwner.mobile_number;
      const nextOwner = updateOwner ? newOwner : oldOwner;
      const active = isActiveVisitStatus(payload.status);
      const nextActiveIds = active ? [...activeVisitIds, visitRef.id] : activeVisitIds;
      const newVisitTotal = calculateJobCardTotal(payload.work_done_items);
      const customerHistory = Array.isArray(row.owner_history) ? [...row.owner_history] : [];
      if (updateOwner && ownerChanged) customerHistory.push(oldOwner);
      const currentVehicle = normalizeVehicleCardDocument(id, row);
      const normalizedVisit = normalizeJobVisitDocument(visitRef.id, visitData);
      const suggestionIds = writeVisitSuggestionIndex(
        db,
        transaction,
        visitRef.id,
        id,
        printableJobCard(currentVehicle, normalizedVisit),
      );
      transaction.create(visitRef, { ...visitData, suggestion_index_ids: suggestionIds });
      transaction.update(vehicleRef, {
        ...nextOwner,
        customer_title: nextOwner.customer_title,
        phone_number: nextOwner.mobile_number,
        active_visit_ids: nextActiveIds,
        latest_visit_id: visitRef.id,
        latest_job_number: jobNumber,
        latest_visit_date: payload.date,
        latest_status: payload.status,
        latest_visit_total: newVisitTotal,
        latest_repair_summary: payload.demanded_repairs.filter(Boolean).slice(0, 4).join(" · "),
        kilometers: payload.kilometers,
        visit_count: Number(row.visit_count ?? 0) + 1,
        lifetime_billed: Number(row.lifetime_billed ?? 0) + newVisitTotal,
        owner_history: customerHistory,
        updated_at: now,
      });
      transaction.set(db.collection("operations").doc("jobCardNumberSequence"), {
        lastNumber: sequence,
      }, { merge: true });
      return {
        visitData: { ...visitData, suggestion_index_ids: suggestionIds },
        jobNumber,
        sequence,
        wasLowerKm,
      };
    });

    const vehicleSnapshot = await vehicleRef.get();
    const vehicle = normalizeVehicleCardDocument(id, vehicleSnapshot.data() ?? {});
    const visit = normalizeJobVisitDocument(visitRef.id, result.visitData);
    invalidateJobCardSuggestions();
    return NextResponse.json({
      ok: true,
      data: printableJobCard(vehicle, visit),
      vehicle,
      visit,
      warning: result.wasLowerKm ? "Kilometers are lower than the previous visit; saved for odometer replacement review." : "",
    }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.startsWith("KILOMETERS_LOWER:")) {
      return NextResponse.json({
        error: "Kilometers are lower than the previous visit. Confirm to save for odometer replacement review.",
        code: "KILOMETERS_LOWER",
        previousKilometers: Number(message.slice("KILOMETERS_LOWER:".length)),
        submittedKilometers: payload.kilometers,
      }, { status: 409 });
    }
    if (message.startsWith("ACTIVE_VISIT:")) {
      return NextResponse.json({
        error: "This vehicle has an active visit. Complete or cancel it first, or continue with the override.",
        activeVisitId: message.slice("ACTIVE_VISIT:".length),
        activeVisitUrl: `/job-cards?job=${encodeURIComponent(id)}&editVisit=${encodeURIComponent(message.slice("ACTIVE_VISIT:".length))}`,
      }, { status: 409 });
    }
    if (message === "VEHICLE_CARD_NOT_FOUND" || message === "VEHICLE_CARD_DELETED") {
      return NextResponse.json({ error: "Vehicle card not found or inactive." }, { status: 404 });
    }
    if (message === "VEHICLE_REGISTRATION_IMMUTABLE") {
      return NextResponse.json({ error: "Change vehicle registration from Edit vehicle details, not from a visit." }, { status: 422 });
    }
    if (message === "JOB_NUMBER_SEQUENCE_INVALID") {
      return NextResponse.json({ error: "Job order number sequence is exhausted." }, { status: 409 });
    }
    console.error("Unable to create vehicle visit:", profile.id, id, error);
    return NextResponse.json({ error: "Unable to create visit." }, { status: 500 });
  }
}
