import { NextResponse } from "next/server";
import { getCurrentUserProfile } from "@/lib/auth";
import { getFirebaseAdminDb } from "@/lib/firebase/admin";
import { normalizeJobCardDocument } from "@/lib/job-cards/migration";
import { generateJobCardPdf, jobCardPdfFilename } from "@/lib/job-cards/pdf";
import { normalizeJobVisitDocument, normalizeVehicleCardDocument, printableJobCard } from "@/lib/job-cards/records";

type RouteContext = { params: Promise<{ id: string }> };

function paperSize(value: string | null) {
  return value === "LETTER" ? "LETTER" : "A4";
}

export async function GET(request: Request, { params }: RouteContext) {
  const profile = await getCurrentUserProfile();
  if (!profile) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const db = getFirebaseAdminDb();
  const vehicleSnapshot = await db.collection("vehicle_cards").doc(id).get();
  if (vehicleSnapshot.exists) {
    const vehicle = normalizeVehicleCardDocument(id, vehicleSnapshot.data() ?? {});
    if (!vehicle.latest_visit_id) return NextResponse.json({ error: "Vehicle card has no visits." }, { status: 404 });
    const visitSnapshot = await db.collection("jobCardVisits").doc(vehicle.latest_visit_id).get();
    if (!visitSnapshot.exists) return NextResponse.json({ error: "Latest visit not found." }, { status: 404 });
    try {
      const job = printableJobCard(
        vehicle,
        normalizeJobVisitDocument(visitSnapshot.id, visitSnapshot.data() ?? {}),
      );
      const url = new URL(request.url);
      const pdf = await generateJobCardPdf(job, { paperSize: paperSize(url.searchParams.get("size")) });
      const disposition = url.searchParams.get("download") === "1" ? "attachment" : "inline";
      return new Response(Buffer.from(pdf), {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `${disposition}; filename="${jobCardPdfFilename(job)}"`,
          "Cache-Control": "private, no-store",
        },
      });
    } catch (error) {
      console.error("Unable to generate latest visit PDF:", profile.id, id, error);
      return NextResponse.json({ error: "Unable to generate job card PDF." }, { status: 500 });
    }
  }
  const snapshot = await db.collection("job_cards").doc(id).get();
  if (!snapshot.exists) return NextResponse.json({ error: "Job card not found." }, { status: 404 });
  const job = normalizeJobCardDocument(id, snapshot.data() as Record<string, unknown>);
  if (job.deleted_at || job.vehicle_card_archive_id) return NextResponse.json({ error: "Job card not found." }, { status: 404 });
  try {
    const url = new URL(request.url);
    const pdf = await generateJobCardPdf(job, { paperSize: paperSize(url.searchParams.get("size")) });
    const disposition = url.searchParams.get("download") === "1" ? "attachment" : "inline";
    return new Response(Buffer.from(pdf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `${disposition}; filename="${jobCardPdfFilename(job)}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    console.error("Unable to generate job card PDF:", profile.id, id, error);
    return NextResponse.json({ error: "Unable to generate job card PDF." }, { status: 500 });
  }
}
