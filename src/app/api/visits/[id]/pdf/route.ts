import { getCurrentUserProfile } from "@/lib/auth";
import { getFirebaseAdminDb } from "@/lib/firebase/admin";
import { normalizeJobVisitDocument, normalizeVehicleCardDocument, printableJobCard } from "@/lib/job-cards/records";
import { generateJobCardPdf, jobCardPdfFilename } from "@/lib/job-cards/pdf";
import { NextResponse } from "next/server";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: RouteContext) {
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

  try {
    const visit = normalizeJobVisitDocument(id, raw);
    const vehicle = normalizeVehicleCardDocument(vehicleSnapshot.id, vehicleSnapshot.data() ?? {});
    const printable = printableJobCard(vehicle, visit);
    const size = new URL(request.url).searchParams.get("size") === "LETTER" ? "LETTER" : "A4";
    const bytes = await generateJobCardPdf(printable, { paperSize: size });
    const disposition = new URL(request.url).searchParams.get("download") === "1" ? "attachment" : "inline";
    return new Response(Buffer.from(bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `${disposition}; filename="${jobCardPdfFilename(printable)}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    console.error("Unable to generate visit PDF:", profile.id, id, error);
    return NextResponse.json({ error: "Unable to generate visit PDF." }, { status: 500 });
  }
}
