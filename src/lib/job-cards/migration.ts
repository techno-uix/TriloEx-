import { normalizeJobStatus, jobOrderSequence } from "@/lib/job-cards/job-order";
import { normalizeVehicleRegistration } from "@/lib/transaction-config";
import type { ChecklistDetail, FuelLevel, JobCard, VehicleChecklistKey } from "@/lib/job-cards/types";
import { VEHICLE_CHECKLIST_ITEMS } from "@/lib/job-cards/types";

const checklistKeys = VEHICLE_CHECKLIST_ITEMS.map(([key]) => key);

const fuelAliases: Record<string, string> = {
  "¼": "1/4",
  "½": "1/2",
  "¾": "3/4",
};

function normalizedDate(value: unknown) {
  const raw = String(value ?? "");
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const parsed = new Date(raw);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString().slice(0, 10) : "";
}

function normalizeChecklist(value: unknown): Record<VehicleChecklistKey, boolean> {
  const raw = value && typeof value === "object" ? value as Record<string, unknown> : {};
  return Object.fromEntries(checklistKeys.map((key) => [key, raw[key] === true])) as Record<VehicleChecklistKey, boolean>;
}

function normalizeChecklistDetails(
  value: unknown,
  checks: Record<VehicleChecklistKey, boolean>,
): Record<VehicleChecklistKey, ChecklistDetail> {
  const raw = value && typeof value === "object" ? value as Record<string, unknown> : {};
  return Object.fromEntries(checklistKeys.map((key) => {
    const entry = raw[key] && typeof raw[key] === "object"
      ? raw[key] as Record<string, unknown>
      : {};
    return [key, {
      checked: typeof entry.checked === "boolean" ? entry.checked : checks[key],
      note: String(entry.note ?? ""),
      quantity: String(entry.quantity ?? ""),
    }];
  })) as Record<VehicleChecklistKey, ChecklistDetail>;
}

function normalizeFuelLevel(value: unknown): FuelLevel {
  const fuel = String(value ?? "E");
  const normalized = fuelAliases[fuel] ?? fuel;
  return ["E", "1/4", "1/2", "3/4", "F"].includes(normalized) ? normalized as FuelLevel : "E";
}

export function normalizeJobCardDocument(id: string, value: Record<string, unknown>): JobCard {
  const vehicleChecklist = normalizeChecklist(value.vehicle_checklist);
  const workRows = Array.isArray(value.work_done_items) ? value.work_done_items : [];
  const rawOrderNumber = Number(value.job_order_no);
  const customerTitle = String(value.customer_title ?? "");
  const jobNumber = String(value.job_number ?? value.job_order_no ?? "");
  return {
    ...value,
    id,
    job_number: jobNumber,
    date: normalizedDate(value.date),
    job_order_time: String(value.job_order_time ?? ""),
    customer_title: ["Mr.", "Mrs.", "Ms."].includes(customerTitle)
      ? customerTitle as JobCard["customer_title"]
      : "",
    customer_name: String(value.customer_name ?? ""),
    customer_address: String(value.customer_address ?? ""),
    phone_number: String(value.phone_number ?? value.mobile_number ?? ""),
    mobile_number: String(value.mobile_number ?? value.phone_number ?? ""),
    phone_office: String(value.phone_office ?? ""),
    phone_residence: String(value.phone_residence ?? ""),
    vehicle_number: normalizeVehicleRegistration(String(value.vehicle_number ?? "")),
    vehicle_model: String(value.vehicle_model ?? ""),
    vehicle_brand: String(value.vehicle_brand ?? ""),
    vehicle_type: String(value.vehicle_type ?? ""),
    chassis_number: String(value.chassis_number ?? ""),
    engine_number: String(value.engine_number ?? ""),
    kilometers: Number(value.kilometers ?? 0),
    demanded_repairs: Array.isArray(value.demanded_repairs)
      ? value.demanded_repairs.map((repair) => String(repair ?? ""))
      : value.complaint_description ? [String(value.complaint_description)] : [],
    complaint_description: String(value.complaint_description ?? ""),
    dealer_name: String(value.dealer_name ?? ""),
    dealer_date: String(value.dealer_date ?? value.delivery_date ?? ""),
    delivery_date: String(value.delivery_date ?? value.dealer_date ?? ""),
    fuel_level: normalizeFuelLevel(value.fuel_level),
    vehicle_checklist: vehicleChecklist,
    vehicle_checklist_details: normalizeChecklistDetails(value.vehicle_checklist_details, vehicleChecklist),
    shortage_damage_notes: String(value.shortage_damage_notes ?? ""),
    frontman_name: String(value.frontman_name ?? ""),
    promised_delivery_at: String(value.promised_delivery_at ?? ""),
    actual_delivery_at: String(value.actual_delivery_at ?? ""),
    authorization_accepted: value.authorization_accepted === true,
    customer_signature_data_url: String(value.customer_signature_data_url ?? ""),
    frontman_signature_data_url: String(value.frontman_signature_data_url ?? ""),
    work_done_items: workRows.map((entry) => {
      const row = entry && typeof entry === "object" ? entry as Record<string, unknown> : {};
      const amount = Number(row.amount ?? 0);
      return {
        work_done: String(row.work_done ?? ""),
        amount: Number.isFinite(amount) ? amount : 0,
      };
    }),
    estimated_cost: Number(value.estimated_cost ?? 0),
    status: normalizeJobStatus(value.status),
    assigned_mechanic_id: String(value.assigned_mechanic_id ?? ""),
    created_at: String(value.created_at ?? ""),
    deleted_at: String(value.deleted_at ?? ""),
    vehicle_card_archive_id: typeof value.vehicle_card_archive_id === "string"
      ? value.vehicle_card_archive_id
      : undefined,
    visit_count: Number.isSafeInteger(Number(value.visit_count)) && Number(value.visit_count) > 0
      ? Number(value.visit_count)
      : 1,
    job_order_no: Number.isSafeInteger(rawOrderNumber) && rawOrderNumber > 0
      ? rawOrderNumber
      : jobOrderSequence(jobNumber) || null,
  };
}

export function migrationFieldsForJobCard(value: Record<string, unknown>) {
  const number = String(value.job_number ?? "");
  const status = String(value.status ?? "PENDING");
  const checks = normalizeChecklist(value.vehicle_checklist);
  const fuel = String(value.fuel_level ?? "E");
  const fields: Record<string, unknown> = {
    schema_version: 3,
    status: normalizeJobStatus(status),
    job_order_no: value.job_order_no ?? (jobOrderSequence(number) || null),
    customer_address: value.customer_address ?? "",
    phone_number: value.phone_number ?? value.mobile_number ?? "",
    mobile_number: value.mobile_number ?? value.phone_number ?? "",
    vehicle_number: normalizeVehicleRegistration(String(value.vehicle_number ?? "")),
    phone_office: value.phone_office ?? "",
    phone_residence: value.phone_residence ?? "",
    job_order_time: value.job_order_time ?? "",
    vehicle_brand: value.vehicle_brand ?? "",
    vehicle_type: value.vehicle_type ?? "",
    chassis_number: value.chassis_number ?? "",
    engine_number: value.engine_number ?? "",
    kilometers: value.kilometers ?? 0,
    demanded_repairs: Array.isArray(value.demanded_repairs)
      ? value.demanded_repairs
      : value.complaint_description ? [String(value.complaint_description)] : [],
    complaint_description: value.complaint_description ?? "",
    dealer_name: value.dealer_name ?? "",
    dealer_date: value.dealer_date ?? value.delivery_date ?? "",
    fuel_level: fuelAliases[fuel] ?? fuel,
    vehicle_checklist: checks,
    vehicle_checklist_details: normalizeChecklistDetails(value.vehicle_checklist_details, checks),
    shortage_damage_notes: value.shortage_damage_notes ?? "",
    frontman_name: value.frontman_name ?? "",
    promised_delivery_at: value.promised_delivery_at ?? "",
    actual_delivery_at: value.actual_delivery_at ?? "",
    authorization_accepted: value.authorization_accepted ?? false,
    customer_signature_data_url: value.customer_signature_data_url ?? "",
    frontman_signature_data_url: value.frontman_signature_data_url ?? "",
    work_done_items: Array.isArray(value.work_done_items) ? value.work_done_items : [],
    estimated_cost: value.estimated_cost ?? 0,
    deleted_at: value.deleted_at ?? "",
    visit_count: value.visit_count ?? 1,
  };
  const isLegacyStatus = !["DRAFT", "OPEN", "IN PROGRESS", "READY", "DELIVERED", "CANCELLED"]
    .includes(status.trim().toUpperCase());
  if (value.legacy_status !== undefined) fields.legacy_status = value.legacy_status;
  else if (isLegacyStatus) fields.legacy_status = status;
  return fields;
}
