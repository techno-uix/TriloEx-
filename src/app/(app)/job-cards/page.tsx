import { requireRole } from "@/lib/auth";
import { JobCardsPanel } from "@/components/job-cards/job-cards-panel";
import { getFirebaseAdminDb } from "@/lib/firebase/admin";
import { normalizeJobCardDocument } from "@/lib/job-cards/migration";
import { normalizeVehicleCardDocument } from "@/lib/job-cards/records";

export default async function JobCardsPage({
  searchParams,
}: {
  searchParams: Promise<{ search?: string }>;
}) {
  const profile = await requireRole(["MASTER", "USER"]);
  const params = await searchParams;
  const db = getFirebaseAdminDb();
  const vehicleSnapshot = await db.collection("vehicle_cards").orderBy("updated_at", "desc").limit(100).get();
  const data = vehicleSnapshot.empty
    ? (await db.collection("job_cards").orderBy("date", "desc").limit(100).get()).docs
      .map((doc) => normalizeJobCardDocument(doc.id, doc.data() as Record<string, unknown>))
      .filter((row) => !row.deleted_at && !row.vehicle_card_archive_id)
    : vehicleSnapshot.docs
      .filter((doc) => doc.data().is_active !== false && !doc.data().merged_into)
      .map((doc) => {
        const value = doc.data();
        const vehicle = normalizeVehicleCardDocument(doc.id, value);
        return normalizeJobCardDocument(doc.id, {
          ...value,
          id: doc.id,
          job_number: String(value.latest_job_number ?? ""),
          job_order_no: value.latest_job_number ?? null,
          date: String(value.latest_visit_date ?? ""),
          status: String(value.latest_status ?? "Open"),
          kilometers: vehicle.kilometers,
          demanded_repairs: String(value.latest_repair_summary ?? "").split(" · ").filter(Boolean),
          work_done_items: [],
          estimated_cost: Number(value.latest_visit_total ?? 0),
          visit_count: vehicle.visit_count,
        });
      });

  return <JobCardsPanel initialData={data} initialSearch={params.search ?? ""} initialFrontman={profile.full_name ?? ""} />;
}
