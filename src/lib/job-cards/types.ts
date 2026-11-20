import type { JobStatus } from "@/lib/types";

export const VEHICLE_CHECKLIST_ITEMS = [
  ["service_booklet", "Service Booklet"],
  ["spare_wheel", "Spare Wheel"],
  ["jack_handle", "Jack & Handle"],
  ["toolkit", "Toolkit"],
  ["mats", "Mats"],
  ["mud_flaps", "Mud Flaps"],
  ["stereo", "Stereo"],
  ["clock", "Clock"],
] as const;

export type VehicleChecklistKey = (typeof VEHICLE_CHECKLIST_ITEMS)[number][0];
export type FuelLevel = "E" | "1/4" | "1/2" | "3/4" | "F";
export type ChecklistDetail = { checked: boolean; note: string; quantity: string };
export type WorkDoneItem = { work_done: string; amount: number };

export type JobCardVisit = JobCard & {
  archived_at: string;
  archived_by: string;
  source_job_card_id?: string;
};

export type CustomerSnapshot = Pick<
  JobCard,
  | "customer_title"
  | "customer_name"
  | "customer_address"
  | "phone_office"
  | "phone_residence"
  | "mobile_number"
>;

export type VehicleSnapshot = Pick<
  JobCard,
  | "vehicle_model"
  | "vehicle_number"
  | "vehicle_brand"
  | "vehicle_type"
  | "chassis_number"
  | "engine_number"
>;

export interface VehicleCard {
  id: string;
  vehicle_number: string;
  vehicle_model: string;
  vehicle_brand: string;
  vehicle_type: string;
  chassis_number: string;
  engine_number: string;
  customer_title: JobCard["customer_title"];
  customer_name: string;
  customer_address: string;
  phone_number: string;
  phone_office: string;
  phone_residence: string;
  mobile_number: string;
  kilometers: number;
  created_at: string;
  updated_at: string;
  is_active: boolean;
  latest_visit_id: string;
  active_visit_ids: string[];
  visit_count: number;
  owner_history: CustomerSnapshot[];
  merged_into?: string;
}

export type JobVisit = Omit<
  JobCard,
  | "id"
  | "job_number"
  | "vehicle_model"
  | "vehicle_number"
  | "vehicle_brand"
  | "vehicle_type"
  | "chassis_number"
  | "engine_number"
  | "customer_title"
  | "customer_name"
  | "customer_address"
  | "phone_number"
  | "phone_office"
  | "phone_residence"
  | "mobile_number"
> & {
  id: string;
  job_card_id: string;
  job_number: string;
  customer_snapshot: CustomerSnapshot;
  vehicle_snapshot: VehicleSnapshot;
  legacy_job_number_duplicate?: boolean;
  source_job_card_id?: string;
  migrated_at?: string;
};

export interface JobCard {
  id: string;
  visit_id?: string;
  job_number: string;
  job_order_no: number | null;
  date: string;
  job_order_time: string;
  customer_title: "" | "Mr." | "Mrs." | "Ms.";
  customer_name: string;
  customer_address: string;
  phone_number: string;
  phone_office: string;
  phone_residence: string;
  mobile_number: string;
  vehicle_model: string;
  vehicle_number: string;
  vehicle_brand: string;
  vehicle_type: string;
  chassis_number: string;
  engine_number: string;
  kilometers: number;
  demanded_repairs: string[];
  complaint_description: string;
  dealer_name: string;
  dealer_date: string;
  delivery_date: string;
  fuel_level: FuelLevel;
  vehicle_checklist: Record<VehicleChecklistKey, boolean>;
  vehicle_checklist_details: Record<VehicleChecklistKey, ChecklistDetail>;
  shortage_damage_notes: string;
  frontman_name: string;
  promised_delivery_at: string;
  actual_delivery_at: string;
  authorization_accepted: boolean;
  customer_signature_data_url: string;
  frontman_signature_data_url: string;
  work_done_items: WorkDoneItem[];
  estimated_cost: number;
  status: JobStatus;
  assigned_mechanic_id: string;
  created_at: string;
  updated_at?: string;
  deleted_at: string;
  vehicle_card_archive_id?: string;
  visit_count?: number;
  active_visit_ids?: string[];
  active_visit_count?: number;
  latest_visit_id?: string;
  latest_visit_total?: number;
  lifetime_billed?: number;
  legacy_job_number_duplicate?: boolean;
}

export type JobCardFormValues = Omit<
  JobCard,
  | "id"
  | "job_number"
  | "job_order_no"
  | "assigned_mechanic_id"
  | "created_at"
  | "updated_at"
  | "deleted_at"
  | "vehicle_card_archive_id"
  | "visit_count"
> & { job_number?: string };
