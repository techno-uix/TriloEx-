export type UserRole = "MASTER" | "USER";

export type PaymentMethod = "CASH" | "UPI" | "CARD" | "BANK_TRANSFER";

export type JobStatus =
  | "Draft"
  | "Open"
  | "In Progress"
  | "Ready"
  | "Delivered"
  | "Cancelled";

export const USER_ROLES: UserRole[] = ["MASTER", "USER"];

export const JOB_STATUS_OPTIONS: JobStatus[] = [
  "Draft",
  "Open",
  "In Progress",
  "Ready",
  "Delivered",
  "Cancelled",
];

export const PAYMENT_METHODS: PaymentMethod[] = [
  "CASH",
  "UPI",
  "CARD",
  "BANK_TRANSFER",
];
