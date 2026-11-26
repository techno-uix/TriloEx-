import type { JobStatus } from "@/lib/types";
import { indiaTimeInputValue } from "@/lib/transactions/time";

export type JobCardTotalLine = {
  amount: number;
  deleted?: boolean;
};

export function calculateJobCardTotal(rows: JobCardTotalLine[]) {
  const totalCents = rows.reduce((total, row) => {
    if (row.deleted || !Number.isFinite(row.amount)) return total;
    return total + Math.round((row.amount + Number.EPSILON) * 100);
  }, 0);
  return totalCents / 100;
}

export function jobOrderSequence(value: string) {
  const match = value.trim().match(/^(?:JC-\d{4}-)?(\d+)$/i);
  if (!match) return 0;
  const sequence = Number(match[1]);
  return Number.isSafeInteger(sequence) ? sequence : 0;
}

export function nextJobCardSequence(jobNumbers: string[], initial = 174) {
  const maximum = jobNumbers.reduce((current, value) => {
    return Math.max(current, jobOrderSequence(value));
  }, initial);
  if (!Number.isSafeInteger(maximum) || maximum >= Number.MAX_SAFE_INTEGER) {
    throw new RangeError("Job order sequence is outside the safe integer range.");
  }
  return maximum + 1;
}

export function jobCardNumber(sequence: number) {
  if (!Number.isSafeInteger(sequence) || sequence < 1) {
    throw new RangeError("Job order number must be a positive safe integer.");
  }
  return String(sequence);
}

export function vehicleCardRegistryId(vehicleNumber: string) {
  const id = vehicleNumber.replace(/[^A-Z0-9]/g, "");
  if (!id) throw new RangeError("Vehicle registration is required to identify its card.");
  return id;
}

export function normalizeJobStatus(value: unknown): JobStatus {
  switch (String(value ?? "").trim().toUpperCase()) {
    case "DRAFT": return "Draft";
    case "OPEN":
    case "PENDING": return "Open";
    case "IN PROGRESS":
    case "IN_PROGRESS":
    case "INSPECTION":
    case "WAITING_PARTS": return "In Progress";
    case "READY": return "Ready";
    case "DELIVERED":
    case "COMPLETED": return "Delivered";
    case "CANCELLED":
    case "CANCELED": return "Cancelled";
    default: return "Open";
  }
}

const nextStatuses: Record<JobStatus, readonly JobStatus[]> = {
  Draft: ["Open", "Cancelled"],
  Open: ["In Progress", "Cancelled"],
  "In Progress": ["Ready", "Cancelled"],
  Ready: ["In Progress", "Delivered", "Cancelled"],
  Delivered: [],
  Cancelled: [],
};

export function isAllowedJobStatusTransition(current: JobStatus, next: JobStatus) {
  return current === next || nextStatuses[current].includes(next);
}

export function transitionJobStatus(
  current: JobStatus,
  next: JobStatus,
  actualDeliveryAt: string,
  now: string,
) {
  if (!isAllowedJobStatusTransition(current, next)) {
    throw new Error(`Cannot change job status from ${current} to ${next}.`);
  }
  return {
    status: next,
    actual_delivery_at: next === "Delivered" ? actualDeliveryAt || now : actualDeliveryAt,
  };
}

export function formatJobDateTime(value: string) {
  if (!value) return "";
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return value.replace("T", " ");
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return value.slice(0, 16).replace("T", " ");
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")} ${part("hour")}:${part("minute")}`;
}

export function jobDateTimeInputValue(value: string) {
  if (!value) return "";
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return value;
  return formatJobDateTime(value).replace(" ", "T");
}

export function buildJobPayment({
  jobNumber,
  customer,
  vehicleNumber,
  amount,
  date,
}: {
  jobNumber: string;
  customer: string;
  vehicleNumber?: string;
  amount: number;
  date: string;
}) {
  return {
    type: "INCOME" as const,
    income_type: "Service payment" as const,
    customer: customer.trim().replace(/^(Mr\.|Mrs\.|Ms\.)\s*/i, ""),
    description: `Job #${jobNumber} - ${customer}`,
    amount,
    expense_date: date,
    transaction_time: indiaTimeInputValue(),
    payment_method: "CASH" as const,
    vehicle_number: vehicleNumber ?? "",
  };
}
