import { NextResponse } from "next/server";
import { getCurrentUserProfile } from "@/lib/auth";
import { getFirebaseAdminDb } from "@/lib/firebase/admin";
import {
  jobOrderSequence,
  normalizeJobStatus,
  transitionJobStatus,
} from "@/lib/job-cards/job-order";
import { normalizeJobCardDocument } from "@/lib/job-cards/migration";
import { normalizeVehicleCardDocument } from "@/lib/job-cards/records";
import { jobCardSchema, validSignatureDataUrl } from "@/lib/job-cards/validation";
import {
  GET as getVisit,
  PUT as updateVisit,
} from "@/app/api/visits/[id]/route";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: RouteContext) {
  const profile = await getCurrentUserProfile();
  if (!profile) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const db = getFirebaseAdminDb();
  const vehicleSnapshot = await db.collection("vehicle_cards").doc(id).get();
  if (vehicleSnapshot.exists) {
    const vehicle = normalizeVehicleCardDocument(id, vehicleSnapshot.data() ?? {});
    if (!vehicle.is_active) return NextResponse.json({ error: "Job card not found." }, { status: 404 });
    if (vehicle.latest_visit_id) return getVisit(_request, { params: Promise.resolve({ id: vehicle.latest_visit_id }) });
    return NextResponse.json({ data: vehicle, vehicle, visit: null });
  }
  const snapshot = await db.collection("job_cards").doc(id).get();
  if (!snapshot.exists) return NextResponse.json({ error: "Job card not found." }, { status: 404 });
  const raw = snapshot.data() as Record<string, unknown>;
  const data = normalizeJobCardDocument(id, raw);
  if (data.deleted_at || data.vehicle_card_archive_id) return NextResponse.json({ error: "Job card not found." }, { status: 404 });
  return NextResponse.json({ data });
}

export async function PUT(request: Request, { params }: RouteContext) {
  const profile = await getCurrentUserProfile();
  if (!profile) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const v2Vehicle = await getFirebaseAdminDb().collection("vehicle_cards").doc(id).get();
  if (v2Vehicle.exists) {
    const latestVisitId = String(v2Vehicle.data()?.latest_visit_id ?? "");
    if (!latestVisitId) return NextResponse.json({ error: "Vehicle card has no visits." }, { status: 409 });
    return updateVisit(request, { params: Promise.resolve({ id: latestVisitId }) });
  }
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

  const db = getFirebaseAdminDb();
  const ref = db.collection("job_cards").doc(id);
  try {
    const updated = await db.runTransaction(async (transaction) => {
      const current = await transaction.get(ref);
      if (!current.exists || current.data()?.deleted_at || current.data()?.vehicle_card_archive_id) throw new Error("JOB_CARD_NOT_FOUND");
      const row = current.data() ?? {};
      const currentNumber = String(row.job_number ?? row.job_order_no ?? "");
      if (payload.job_number && payload.job_number !== currentNumber) {
        throw new Error("JOB_NUMBER_IMMUTABLE");
      }

      const status = transitionJobStatus(
        normalizeJobStatus(row.status),
        payload.status,
        String(row.actual_delivery_at ?? ""),
        new Date().toISOString(),
      );
      const now = new Date().toISOString();
      const updateData: Record<string, unknown> = {
        ...payload,
        job_number: currentNumber,
        job_order_no: row.job_order_no ?? (jobOrderSequence(currentNumber) || null),
        date: new Date(`${payload.date}T00:00:00.000Z`).toISOString(),
        status: status.status,
        actual_delivery_at: status.actual_delivery_at,
        schema_version: 3,
        updated_at: now,
      };
      const legacyStatus = row.legacy_status ?? (
        String(row.status ?? "").toUpperCase() !== normalizeJobStatus(row.status).toUpperCase()
          ? String(row.status ?? "")
          : ""
      );
      if (legacyStatus) updateData.legacy_status = legacyStatus;
      transaction.update(ref, updateData);
      return normalizeJobCardDocument(id, { ...row, ...updateData });
    });
    return NextResponse.json({ ok: true, data: updated });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message === "JOB_CARD_NOT_FOUND") return NextResponse.json({ error: "Job card not found." }, { status: 404 });
    if (message === "JOB_NUMBER_IMMUTABLE") return NextResponse.json({ error: "Job Order No. cannot be changed." }, { status: 422 });
    if (message.startsWith("Cannot change job status")) {
      return NextResponse.json({ error: message }, { status: 422 });
    }
    console.error("Unable to update job card:", profile.id, id, error);
    return NextResponse.json({ error: "Unable to update job card." }, { status: 500 });
  }
}

export async function DELETE(_request: Request, { params }: RouteContext) {
  const profile = await getCurrentUserProfile();
  if (!profile) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const db = getFirebaseAdminDb();
  const vehicleRef = db.collection("vehicle_cards").doc(id);
  const vehicleSnapshot = await vehicleRef.get();
  if (vehicleSnapshot.exists) {
    const registryRef = db.collection("vehicleCardRegistryV2")
      .doc(String(vehicleSnapshot.data()?.vehicle_number ?? "").replace(/[^A-Z0-9]/g, ""));
    try {
      await db.runTransaction(async (transaction) => {
        const current = await transaction.get(vehicleRef);
        if (!current.exists || current.data()?.is_active === false) throw new Error("JOB_CARD_NOT_FOUND");
        const now = new Date().toISOString();
        transaction.update(vehicleRef, {
          is_active: false,
          deleted_at: now,
          deleted_by: profile.id,
          updated_at: now,
        });
        transaction.set(registryRef, { is_active: false, updated_at: now }, { merge: true });
      });
      return NextResponse.json({ ok: true, retained: true });
    } catch (error) {
      if (error instanceof Error && error.message === "JOB_CARD_NOT_FOUND") {
        return NextResponse.json({ error: "Job card not found." }, { status: 404 });
      }
      console.error("Unable to soft-delete vehicle card:", profile.id, id, error);
      return NextResponse.json({ error: "Unable to delete vehicle card." }, { status: 500 });
    }
  }
  const ref = db.collection("job_cards").doc(id);
  try {
    await db.runTransaction(async (transaction) => {
      const current = await transaction.get(ref);
      if (!current.exists || current.data()?.deleted_at || current.data()?.vehicle_card_archive_id) throw new Error("JOB_CARD_NOT_FOUND");
      const now = new Date().toISOString();
      transaction.update(ref, {
        deleted_at: now,
        deleted_by: profile.id,
        updated_at: now,
      });
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof Error && error.message === "JOB_CARD_NOT_FOUND") {
      return NextResponse.json({ error: "Job card not found." }, { status: 404 });
    }
    console.error("Unable to delete job card:", profile.id, id, error);
    return NextResponse.json({ error: "Unable to delete job card." }, { status: 500 });
  }
}
