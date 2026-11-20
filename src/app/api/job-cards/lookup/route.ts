import { NextResponse } from "next/server";
import { getCurrentUserProfile } from "@/lib/auth";
import { getFirebaseAdminDb } from "@/lib/firebase/admin";
import { normalizeJobCardDocument } from "@/lib/job-cards/migration";
import { normalizeJobVisitDocument, normalizeVehicleCardDocument, printableJobCard } from "@/lib/job-cards/records";
import { normalizeRegistrationKey } from "@/lib/job-cards/visit-domain";
import { normalizeVehicleRegistration } from "@/lib/transaction-config";

export async function GET(request: Request) {
  const profile = await getCurrentUserProfile();
  if (!profile) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const raw = new URL(request.url).searchParams.get("regn") ?? "";
  const registration = normalizeVehicleRegistration(raw);
  if (!registration) return NextResponse.json({ error: "Enter a vehicle registration." }, { status: 422 });

  const db = getFirebaseAdminDb();
  const registry = await db.collection("vehicleCardRegistryV2")
    .doc(normalizeRegistrationKey(registration))
    .get();
  const cardId = registry.data()?.vehicle_card_id;
  const indexed = typeof cardId === "string"
    ? await db.collection("vehicle_cards").doc(cardId).get()
    : null;
  const foundCard = indexed?.exists
    ? indexed
    : (await db.collection("vehicle_cards").where("vehicle_number", "==", registration).limit(1).get()).docs[0] ?? null;

  if (foundCard) {
    const vehicle = normalizeVehicleCardDocument(foundCard.id, foundCard.data() ?? {});
    if (vehicle.is_active) {
    const latestRef = vehicle.latest_visit_id
      ? db.collection("jobCardVisits").doc(vehicle.latest_visit_id)
      : null;
    const latestSnapshot = latestRef ? await latestRef.get() : null;
    const latestVisit = latestSnapshot?.exists
      ? normalizeJobVisitDocument(latestSnapshot.id, latestSnapshot.data() ?? {})
      : null;
    return NextResponse.json({
      existing: true,
      vehicle,
      latestVisit: latestVisit ? printableJobCard(vehicle, latestVisit) : null,
    });
    }
  }

  const legacy = await db.collection("job_cards").where("vehicle_number", "==", registration).limit(1).get();
  const legacyDoc = legacy.docs.find((document) =>
    !document.data().deleted_at && !document.data().vehicle_card_archive_id,
  );
  if (legacyDoc) {
    return NextResponse.json({
      existing: true,
      legacy: true,
      vehicle: normalizeVehicleCardDocument(legacyDoc.id, legacyDoc.data()),
      latestVisit: normalizeJobCardDocument(legacyDoc.id, legacyDoc.data()),
    });
  }
  return NextResponse.json({ existing: false, vehicle_number: registration });
}
