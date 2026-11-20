import { z } from "zod";
import { JOB_STATUS_OPTIONS } from "@/lib/types";
import { normalizeVehicleRegistration } from "@/lib/transaction-config";

const dateOnlySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}, "Enter a valid date.");

function indiaNowTime() {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date());
}

const timeSchema = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, "Enter a valid time.");
const jobOrderNumberSchema = z.string().trim().regex(/^(?:\d{1,16}|JC-\d{4}-\d{1,16})$/i);
const checklistKeySchema = z.enum([
  "service_booklet",
  "spare_wheel",
  "jack_handle",
  "toolkit",
  "mats",
  "mud_flaps",
  "stereo",
  "clock",
]);

export const LEGACY_JOB_STATUSES = [
  "PENDING",
  "INSPECTION",
  "WAITING_PARTS",
  "IN_PROGRESS",
  "READY",
  "DELIVERED",
  "CANCELLED",
] as const;

const statusSchema = z.union([
  z.enum(JOB_STATUS_OPTIONS),
  z.enum(LEGACY_JOB_STATUSES),
]).transform((value) => {
  switch (value) {
    case "PENDING": return "Open";
    case "INSPECTION":
    case "WAITING_PARTS":
    case "IN_PROGRESS": return "In Progress";
    case "READY": return "Ready";
    case "DELIVERED": return "Delivered";
    case "CANCELLED": return "Cancelled";
    default: return value;
  }
});

export function normalizeIndianMobile(value: string) {
  const compact = value.trim().replace(/[\s()-]/g, "");
  if (!/^(?:\+?91|0)?[6-9]\d{9}$/.test(compact)) return "";
  const digits = compact.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) return digits.slice(1);
  return digits;
}

export function isValidIndianMobile(value: string) {
  return /^[6-9]\d{9}$/.test(normalizeIndianMobile(value));
}

const moneyAmountSchema = z.union([z.number(), z.string()])
  .transform((value) => String(value).trim())
  .refine((value) => /^\d+(?:\.\d{1,2})?$/.test(value), "Enter an amount with up to 2 decimal places.")
  .transform(Number)
  .pipe(z.number().finite().min(0).max(1_000_000));

export const jobCardSchema = z.object({
  date: dateOnlySchema,
  job_order_time: timeSchema.optional().default(indiaNowTime),
  customer_title: z.enum(["Mr.", "Mrs.", "Ms."]).optional(),
  customer_name: z.string().trim().min(2, "Enter the customer's name.").max(100),
  customer_address: z.string().trim().max(2000).optional().default(""),
  phone_number: z.string().trim().max(30).optional().default(""),
  phone_office: z.string().trim().max(30).optional().default(""),
  phone_residence: z.string().trim().max(30).optional().default(""),
  mobile_number: z.string().trim().max(30).optional(),
  vehicle_model: z.string().trim().min(1, "Enter the vehicle model.").max(80),
  vehicle_number: z.string().transform(normalizeVehicleRegistration).pipe(
    z.string().max(120),
  ),
  vehicle_brand: z.string().trim().max(80).optional().default(""),
  vehicle_type: z.string().trim().max(80).optional().default(""),
  chassis_number: z.string().trim().max(60).optional().default(""),
  engine_number: z.string().trim().max(60).optional().default(""),
  kilometers: z.coerce.number().int("Kilometers must be a whole number.").min(0).max(10_000_000).default(0),
  demanded_repairs: z.array(z.string().trim().max(1000)).default([]),
  complaint_description: z.string().trim().max(1000).optional().default(""),
  dealer_name: z.string().trim().max(100).optional().default(""),
  dealer_date: dateOnlySchema.optional().or(z.literal("")),
  delivery_date: dateOnlySchema.optional().or(z.literal("")),
  fuel_level: z.enum(["E", "1/4", "1/2", "3/4", "F"]).default("E"),
  vehicle_checklist: z.partialRecord(checklistKeySchema, z.boolean()).default({}),
  vehicle_checklist_details: z.partialRecord(checklistKeySchema, z.object({
    note: z.string().trim().max(120).optional().default(""),
    quantity: z.string().trim().max(30).optional().default(""),
  })).default({}),
  shortage_damage_notes: z.string().trim().max(2000).optional().default(""),
  frontman_name: z.string().trim().max(100).optional().default(""),
  promised_delivery_at: z.string().max(40).refine((value) => !value || Number.isFinite(Date.parse(value))).optional().default(""),
  actual_delivery_at: z.string().max(40).refine((value) => !value || Number.isFinite(Date.parse(value))).optional().default(""),
  authorization_accepted: z.boolean().default(false),
  customer_signature_data_url: z.string().max(200_000).optional().default(""),
  frontman_signature_data_url: z.string().max(200_000).optional().default(""),
  work_done_items: z.array(z.object({
    work_done: z.string().trim().max(500),
    amount: moneyAmountSchema,
  })).default([]),
  estimated_cost: z.coerce.number().finite().min(0).max(1_000_000).optional().default(0),
  status: statusSchema.default("Draft"),
  job_number: jobOrderNumberSchema.optional(),
}).superRefine((data, context) => {
  const mobile = data.mobile_number || data.phone_number;
  if (!mobile || !isValidIndianMobile(mobile)) {
    context.addIssue({
      code: "custom",
      path: ["mobile_number"],
      message: "Enter a valid 10-digit Indian mobile number.",
    });
  }
}).transform((data) => {
  const mobile = normalizeIndianMobile(data.mobile_number || data.phone_number);
  return {
    ...data,
    mobile_number: mobile,
    phone_number: mobile,
    vehicle_number: normalizeVehicleRegistration(data.vehicle_number),
    dealer_date: data.dealer_date || data.delivery_date || "",
  };
});

export type JobCardInput = z.output<typeof jobCardSchema>;

export function validSignatureDataUrl(value: string | undefined) {
  return !value || /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(value);
}
