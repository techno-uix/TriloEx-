import { NextResponse } from "next/server";
import { getCurrentUserProfile } from "@/lib/auth";
import { getFirebaseAdminDb } from "@/lib/firebase/admin";
import { jobCardNumber, nextJobCardSequence } from "@/lib/job-cards/job-order";
import { normalizeJobCardDocument } from "@/lib/job-cards/migration";
import { buildJobVisitRecord, buildVehicleCardRecord } from "@/lib/job-cards/persistence";
import { normalizeJobVisitDocument, normalizeVehicleCardDocument, printableJobCard } from "@/lib/job-cards/records";
import { jobCardSchema, validSignatureDataUrl } from "@/lib/job-cards/validation";
import { invalidateJobCardSuggestions, writeVisitSuggestionIndex } from "@/lib/job-cards/suggestion-index-writes";

function listRow(id: string, value: Record<string, unknown>) {
  const card = normalizeVehicleCardDocument(id, value);
  return normalizeJobCardDocument(id, {
    ...value,
    id,
    job_number: String(value.latest_job_number ?? ""),
    job_order_no: value.latest_job_number ?? null,
    date: String(value.latest_visit_date ?? ""),
    status: String(value.latest_status ?? "Open"),
    kilometers: card.kilometers,
    demanded_repairs: String(value.latest_repair_summary ?? "")
      .split(" · ")
      .filter(Boolean),
    work_done_items: [],
    estimated_cost: Number(value.latest_visit_total ?? 0),
    visit_count: card.visit_count,
  });
}

export async function GET(request: Request) {
  const profile = await getCurrentUserProfile();
  if (!profile) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { searchParams } = new URL(request.url);
  const query = (searchParams.get("search") ?? "").trim().toLocaleLowerCase("en-IN");
  const status = searchParams.get("status") ?? "";
  const db = getFirebaseAdminDb();
  const current = await db.collection("vehicle_cards").orderBy("updated_at", "desc").limit(100).get();
  if (!current.empty) {
    let data = current.docs
      .filter((document) => document.data().is_active !== false && !document.data().merged_into)
      .map((document) => listRow(document.id, document.data()));
    if (status) data = data.filter((row) => row.status === status);
    if (query) {
      data = data.filter((row) => [
        row.job_number,
        row.customer_name,
        row.mobile_number,
        row.vehicle_number,
        row.vehicle_model,
      ].some((value) => String(value ?? "").toLocaleLowerCase("en-IN").includes(query)));
    }
    return NextResponse.json({ data });
  }

  const legacy = await db.collection("job_cards").orderBy("date", "desc").limit(100).get();
  let data = legacy.docs
    .map((document) => normalizeJobCardDocument(document.id, document.data()))
    .filter((row) => !row.deleted_at && !row.vehicle_card_archive_id);
  if (status) data = data.filter((row) => row.status === status);
  if (query) {
    data = data.filter((row) => [
      row.customer_name,
      row.vehicle_number,
      row.job_number,
      row.mobile_number,
    ].some((value) => String(value ?? "").toLocaleLowerCase("en-IN").includes(query)));
  }
  return NextResponse.json({ data });
}

export async function POST(request: Request) {
  const profile = await getCurrentUserProfile();
  if (!profile) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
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
    return NextResponse.json({ error: "A new vehicle visit must start as Draft or Open." }, { status: 422 });
  }

  const db = getFirebaseAdminDb();
  const vehicleRef = db.collection("vehicle_cards").doc();
  const vehicleNumber = payload.vehicle_number || `TEMP-${vehicleRef.id}`;
  const normalizedPayload = { ...payload, vehicle_number: vehicleNumber };
  const registryId = vehicleNumber.replace(/[^A-Z0-9]/g, "");
  const registryRef = db.collection("vehicleCardRegistryV2").doc(registryId);
  const sequenceRef = db.collection("operations").doc("jobCardNumberSequence");
  const visitRef = db.collection("jobCardVisits").doc();

  try {
    const result = await db.runTransaction(async (transaction) => {
      const [sequenceSnapshot, registrySnapshot] = await Promise.all([
        transaction.get(sequenceRef),
        transaction.get(registryRef),
      ]);
      const indexedId = registrySnapshot.data()?.vehicle_card_id;
      const indexedCard = typeof indexedId === "string"
        ? await transaction.get(db.collection("vehicle_cards").doc(indexedId))
        : null;
      if (indexedCard?.exists) {
        return {
          existingId: indexedCard.id,
          existingData: indexedCard.data() ?? {},
          legacyId: "",
          inactive: indexedCard.data()?.is_active === false,
        };
      }

      const matching = await transaction.get(
        db.collection("vehicle_cards").where("vehicle_number", "==", vehicleNumber).limit(1),
      );
      const found = matching.docs[0];
      if (found) {
        if (found.data().is_active !== false) {
          transaction.set(registryRef, { vehicle_number: vehicleNumber, vehicle_card_id: found.id });
        }
        return {
          existingId: found.id,
          existingData: found.data(),
          legacyId: "",
          inactive: found.data().is_active === false,
        };
      }

      if (!vehicleNumber.startsWith("TEMP-")) {
        const legacyMatching = await transaction.get(
          db.collection("job_cards").where("vehicle_number", "==", vehicleNumber).limit(50),
        );
        const legacy = legacyMatching.docs.find((document) =>
          !document.data().deleted_at && !document.data().vehicle_card_archive_id,
        );
        if (legacy) {
          return {
            existingId: legacy.id,
            existingData: legacy.data(),
            legacyId: legacy.id,
            inactive: false,
          };
        }
      }

      const allLegacy = sequenceSnapshot.exists ? null : await transaction.get(db.collection("job_cards"));
      const existingNumbers = allLegacy?.docs.flatMap((document) => {
        const data = document.data();
        return [String(data.job_number ?? ""), String(data.job_order_no ?? "")];
      }) ?? [];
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
        vehicleRef.id,
        normalizedPayload,
        jobNumber,
        sequence,
        profile.id,
        now,
      );
      const vehicleData = buildVehicleCardRecord(
        normalizedPayload,
        vehicleNumber,
        visitRef.id,
        jobNumber,
        now,
      );
      const vehicle = normalizeVehicleCardDocument(vehicleRef.id, vehicleData);
      const visit = normalizeJobVisitDocument(visitRef.id, visitData);
      const suggestionIds = writeVisitSuggestionIndex(
        db,
        transaction,
        visitRef.id,
        vehicleRef.id,
        printableJobCard(vehicle, visit),
      );
      transaction.create(vehicleRef, vehicleData);
      transaction.create(visitRef, { ...visitData, suggestion_index_ids: suggestionIds });
      transaction.set(sequenceRef, { lastNumber: sequence }, { merge: true });
      transaction.create(registryRef, {
        vehicle_number: vehicleNumber,
        vehicle_card_id: vehicleRef.id,
        updated_at: now,
      });
      return {
        existingId: "",
        existingData: {},
        legacyId: "",
        inactive: false,
        vehicleData,
        visitData: { ...visitData, suggestion_index_ids: suggestionIds },
        jobNumber,
      };
    });

    if (result.existingId) {
      if (result.inactive) {
        return NextResponse.json({
          error: "This vehicle card is soft-deleted. Restore it before creating another visit.",
          vehicle: normalizeVehicleCardDocument(result.existingId, result.existingData),
        }, { status: 409 });
      }
      if (result.legacyId) {
        const legacy = normalizeJobCardDocument(result.legacyId, result.existingData);
        return NextResponse.json({
          existing: true,
          legacy: true,
          vehicle: normalizeVehicleCardDocument(result.legacyId, result.existingData),
          latestVisit: legacy,
          error: "This vehicle exists in legacy data. Apply the vehicle-visit migration before adding a visit.",
        }, { status: 200 });
      }
      const existingVehicle = normalizeVehicleCardDocument(result.existingId, result.existingData);
      const latestSnapshot = existingVehicle.latest_visit_id
        ? await db.collection("jobCardVisits").doc(existingVehicle.latest_visit_id).get()
        : null;
      const latestVisit = latestSnapshot?.exists
        ? normalizeJobVisitDocument(latestSnapshot.id, latestSnapshot.data() ?? {})
        : null;
      return NextResponse.json({
        existing: true,
        vehicle: existingVehicle,
        latestVisit: latestVisit ? printableJobCard(existingVehicle, latestVisit) : null,
      }, { status: 200 });
    }

    invalidateJobCardSuggestions();
    const vehicle = normalizeVehicleCardDocument(vehicleRef.id, result.vehicleData ?? {});
    const visit = normalizeJobVisitDocument(visitRef.id, result.visitData ?? {});
    return NextResponse.json({
      ok: true,
      existing: false,
      id: vehicleRef.id,
      job_number: result.jobNumber,
      job_order_no: visit.job_order_no,
      vehicle,
      visit,
      data: printableJobCard(vehicle, visit),
    }, { status: 201 });
  } catch (error) {
    if (error instanceof Error && error.message === "JOB_NUMBER_SEQUENCE_INVALID") {
      return NextResponse.json({ error: "Job order number sequence is exhausted." }, { status: 409 });
    }
    console.error("Unable to create vehicle job card:", profile.id, error);
    return NextResponse.json({ error: "Unable to create job card." }, { status: 500 });
  }
}
