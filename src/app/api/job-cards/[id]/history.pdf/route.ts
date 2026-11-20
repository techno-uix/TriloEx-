import { NextResponse } from "next/server";
import { getCurrentUserProfile } from "@/lib/auth";
import { getFirebaseAdminDb } from "@/lib/firebase/admin";
import { normalizeJobCardDocument } from "@/lib/job-cards/migration";
import { normalizeJobVisitDocument, normalizeVehicleCardDocument, printableJobCard } from "@/lib/job-cards/records";
import { generateVehicleHistoryPdf, vehicleHistoryPdfFilename } from "@/lib/job-cards/pdf";
import type { JobCard, VehicleCard } from "@/lib/job-cards/types";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: RouteContext) {
  const profile = await getCurrentUserProfile();
  if (!profile) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const db = getFirebaseAdminDb();
  const snapshot = await db.collection("vehicle_cards").doc(id).get();
  try {
    const url = new URL(request.url);
    const size = url.searchParams.get("size") === "LETTER" ? "LETTER" : "A4";
    let vehicle: VehicleCard;
    let visits: JobCard[];
    if (snapshot.exists) {
      vehicle = normalizeVehicleCardDocument(id, snapshot.data() ?? {});
      const visitsSnapshot = await db.collection("jobCardVisits")
        .where("job_card_id", "==", id)
        .orderBy("date", "desc")
        .limit(5000)
        .get();
      visits = visitsSnapshot.docs
        .filter((document) => !document.data().deleted_at)
        .map((document) => printableJobCard(
          vehicle,
          normalizeJobVisitDocument(document.id, document.data()),
        ));
    } else {
      const legacy = await db.collection("job_cards").doc(id).get();
      if (!legacy.exists) return NextResponse.json({ error: "Vehicle card not found." }, { status: 404 });
      const raw = legacy.data() ?? {};
      vehicle = normalizeVehicleCardDocument(id, raw);
      const archived = await db.collection("job_cards").doc(id).collection("visits")
        .orderBy("archived_at", "desc")
        .limit(5000)
        .get();
      visits = [
        normalizeJobCardDocument(id, raw),
        ...archived.docs.map((document) => normalizeJobCardDocument(document.id, document.data())),
      ].sort((left, right) => right.date.localeCompare(left.date));
    }
    const bytes = await generateVehicleHistoryPdf(vehicle, visits, {
      paperSize: size,
      appendVisitForms: url.searchParams.get("includeForms") === "1",
    });
    const disposition = url.searchParams.get("download") === "1" ? "attachment" : "inline";
    return new Response(Buffer.from(bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `${disposition}; filename="${vehicleHistoryPdfFilename(vehicle.vehicle_number)}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    console.error("Unable to generate vehicle history PDF:", profile.id, id, error);
    return NextResponse.json({ error: "Unable to generate vehicle history PDF." }, { status: 500 });
  }
}
