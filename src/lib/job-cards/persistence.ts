import { calculateJobCardTotal } from "@/lib/job-cards/job-order";
import { customerSnapshot, vehicleSnapshot } from "@/lib/job-cards/visit-domain";
import { normalizeVehicleRegistration } from "@/lib/transaction-config";
import { normalizeVehicleNumber } from "@/lib/vehicle-number";
import type { JobCardInput } from "@/lib/job-cards/validation";

export function buildJobVisitRecord(
  id: string,
  vehicleId: string,
  payload: JobCardInput,
  jobNumber: string,
  sequence: number,
  assignedMechanicId: string,
  now: string,
) {
  const vehicleFields = new Set([
    "customer_title",
    "customer_name",
    "customer_address",
    "phone_number",
    "phone_office",
    "phone_residence",
    "mobile_number",
    "vehicle_model",
    "vehicle_number",
    "vehicle_brand",
    "vehicle_type",
    "chassis_number",
    "engine_number",
    "job_number",
  ]);
  const visitFields = Object.fromEntries(
    Object.entries(payload).filter(([key]) => !vehicleFields.has(key)),
  );
  return {
    ...visitFields,
    id,
    job_card_id: vehicleId,
    job_number: jobNumber,
    job_order_no: sequence,
    date: new Date(`${payload.date}T00:00:00.000Z`).toISOString(),
    customer_snapshot: customerSnapshot(payload),
    vehicle_snapshot: vehicleSnapshot({
      ...payload,
      vehicle_number: normalizeVehicleRegistration(payload.vehicle_number),
    }),
    vehicle_number_key: normalizeVehicleNumber(payload.vehicle_number),
    assigned_mechanic_id: assignedMechanicId,
    created_at: now,
    updated_at: now,
  };
}

export function buildVehicleCardRecord(
  payload: JobCardInput,
  vehicleNumber: string,
  visitId: string,
  jobNumber: string,
  now: string,
) {
  return {
    vehicle_number: vehicleNumber,
    vehicle_number_key: normalizeVehicleNumber(vehicleNumber),
    vehicle_model: payload.vehicle_model,
    vehicle_brand: payload.vehicle_brand,
    vehicle_type: payload.vehicle_type,
    chassis_number: payload.chassis_number,
    engine_number: payload.engine_number,
    ...customerSnapshot(payload),
    phone_number: payload.mobile_number,
    kilometers: payload.kilometers,
    latest_visit_id: visitId,
    latest_job_number: jobNumber,
    latest_visit_date: payload.date,
    latest_status: payload.status,
    latest_visit_total: calculateJobCardTotal(payload.work_done_items),
    lifetime_billed: calculateJobCardTotal(payload.work_done_items),
    latest_repair_summary: payload.demanded_repairs.filter(Boolean).slice(0, 4).join(" · "),
    active_visit_ids: [visitId],
    visit_count: 1,
    owner_history: [],
    created_at: now,
    updated_at: now,
    is_active: true,
  };
}

export function vehicleSummaryUpdate(
  payload: JobCardInput,
  vehicleNumber: string,
  visitId: string,
  jobNumber: string,
  activeVisitIds: string[],
  visitCount: number,
  now: string,
) {
  return {
    vehicle_number: vehicleNumber,
    vehicle_number_key: normalizeVehicleNumber(vehicleNumber),
    vehicle_model: payload.vehicle_model,
    vehicle_brand: payload.vehicle_brand,
    vehicle_type: payload.vehicle_type,
    chassis_number: payload.chassis_number,
    engine_number: payload.engine_number,
    ...customerSnapshot(payload),
    phone_number: payload.mobile_number,
    kilometers: payload.kilometers,
    latest_visit_id: visitId,
    latest_job_number: jobNumber,
    latest_visit_date: payload.date,
    latest_status: payload.status,
    latest_visit_total: calculateJobCardTotal(payload.work_done_items),
    latest_repair_summary: payload.demanded_repairs.filter(Boolean).slice(0, 4).join(" · "),
    active_visit_ids: activeVisitIds,
    visit_count: visitCount,
    updated_at: now,
  };
}
