import { normalizeJobCardDocument } from "@/lib/job-cards/migration";
import type { CustomerSnapshot, JobCard, JobVisit, VehicleCard, VehicleSnapshot } from "@/lib/job-cards/types";

export function normalizeVehicleCardDocument(id: string, value: Record<string, unknown>): VehicleCard {
  const owner = customerFromRecord(value);
  return {
    id,
    vehicle_number: String(value.vehicle_number ?? ""),
    vehicle_model: String(value.vehicle_model ?? ""),
    vehicle_brand: String(value.vehicle_brand ?? ""),
    vehicle_type: String(value.vehicle_type ?? ""),
    chassis_number: String(value.chassis_number ?? ""),
    engine_number: String(value.engine_number ?? ""),
    ...owner,
    phone_number: owner.mobile_number,
    kilometers: Math.max(0, Number(value.kilometers ?? value.latest_kilometers ?? 0)),
    created_at: String(value.created_at ?? ""),
    updated_at: String(value.updated_at ?? ""),
    is_active: value.is_active !== false && !value.deleted_at && !value.merged_into,
    latest_visit_id: String(value.latest_visit_id ?? ""),
    active_visit_ids: Array.isArray(value.active_visit_ids)
      ? value.active_visit_ids.map(String)
      : [],
    visit_count: Math.max(0, Number(value.visit_count ?? 0)),
    owner_history: Array.isArray(value.owner_history)
      ? value.owner_history as CustomerSnapshot[]
      : [],
    ...(typeof value.merged_into === "string" ? { merged_into: value.merged_into } : {}),
  };
}

export function normalizeJobVisitDocument(
  id: string,
  value: Record<string, unknown>,
): JobVisit {
  const customer = value.customer_snapshot && typeof value.customer_snapshot === "object"
    ? value.customer_snapshot as Record<string, unknown>
    : value;
  const vehicle = value.vehicle_snapshot && typeof value.vehicle_snapshot === "object"
    ? value.vehicle_snapshot as Record<string, unknown>
    : value;
  const normalized = normalizeJobCardDocument(id, { ...value, ...customer, ...vehicle });
  return {
    ...normalized,
    job_card_id: String(value.job_card_id ?? ""),
    job_number: String(value.job_number ?? value.job_order_no ?? ""),
    customer_snapshot: customerFromRecord(customer),
    vehicle_snapshot: vehicleFromRecord(vehicle),
    ...(value.legacy_job_number_duplicate === true ? { legacy_job_number_duplicate: true } : {}),
    ...(typeof value.source_job_card_id === "string" ? { source_job_card_id: value.source_job_card_id } : {}),
    ...(typeof value.migrated_at === "string" ? { migrated_at: value.migrated_at } : {}),
  };
}

export function printableJobCard(vehicle: VehicleCard, visit: JobVisit): JobCard {
  const vehicleSnapshot = visit.vehicle_snapshot;
  const customer = visit.customer_snapshot;
  return {
    ...visit,
    id: vehicle.id,
    visit_id: visit.id,
    customer_title: customer.customer_title,
    customer_name: customer.customer_name,
    customer_address: customer.customer_address,
    phone_number: customer.mobile_number,
    phone_office: customer.phone_office,
    phone_residence: customer.phone_residence,
    mobile_number: customer.mobile_number,
    vehicle_model: vehicleSnapshot.vehicle_model || vehicle.vehicle_model,
    vehicle_number: vehicle.vehicle_number,
    vehicle_brand: vehicleSnapshot.vehicle_brand || vehicle.vehicle_brand,
    vehicle_type: vehicleSnapshot.vehicle_type || vehicle.vehicle_type,
    chassis_number: vehicleSnapshot.chassis_number || vehicle.chassis_number,
    engine_number: vehicleSnapshot.engine_number || vehicle.engine_number,
    kilometers: visit.kilometers,
  };
}

function customerFromRecord(value: Record<string, unknown>): CustomerSnapshot {
  const title = String(value.customer_title ?? "");
  return {
    customer_title: ["Mr.", "Mrs.", "Ms."].includes(title) ? title as CustomerSnapshot["customer_title"] : "",
    customer_name: String(value.customer_name ?? ""),
    customer_address: String(value.customer_address ?? ""),
    phone_office: String(value.phone_office ?? ""),
    phone_residence: String(value.phone_residence ?? ""),
    mobile_number: String(value.mobile_number ?? value.phone_number ?? ""),
  };
}

function vehicleFromRecord(value: Record<string, unknown>): VehicleSnapshot {
  return {
    vehicle_model: String(value.vehicle_model ?? ""),
    vehicle_number: String(value.vehicle_number ?? ""),
    vehicle_brand: String(value.vehicle_brand ?? ""),
    vehicle_type: String(value.vehicle_type ?? ""),
    chassis_number: String(value.chassis_number ?? ""),
    engine_number: String(value.engine_number ?? ""),
  };
}
