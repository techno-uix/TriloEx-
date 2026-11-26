import { formatVehicleNumber } from "@/lib/vehicle-number";

export const EXPENSE_CATEGORY_GROUPS = {
  "Spare Parts": [
    "Engine Parts",
    "Brake Parts",
    "Electrical Parts",
    "Spare Parts",
    "Spare Parts Purchase",
    "Paint Purchase",
    "Lathe Work",
  ],
  Workshop: ["Equipment", "Tools", "Maintenance", "Car Washing", "Bike Washing"],
  Operations: ["Salaries", "Salary Advance", "Utilities", "Fuel", "Food", "Milk", "Recovery Van", "JK", "Donation"],
} as const;

export type ExpenseType = keyof typeof EXPENSE_CATEGORY_GROUPS;
export type ExpenseCategory =
  (typeof EXPENSE_CATEGORY_GROUPS)[ExpenseType][number];

export const EXPENSE_TYPES = Object.keys(
  EXPENSE_CATEGORY_GROUPS,
) as ExpenseType[];

export const EXPENSE_CATEGORIES = Object.values(
  EXPENSE_CATEGORY_GROUPS,
).flat() as ExpenseCategory[];

export const INCOME_TYPES = [
  "Service payment",
  "Parts sale",
  "Advance payment",
  "Insurance claim",
  "Other income",
] as const;

export type IncomeType = (typeof INCOME_TYPES)[number];
export type TransactionType = "EXPENSE" | "INCOME";

export const CATEGORY_EMOJIS: Readonly<Record<string, string>> = {
  "Car Washing": "🚗",
  "Bike Washing": "🏍️",
  "Spare Parts": "🛠️",
  "Spare Parts Purchase": "🛒",
  "Paint Purchase": "🎨",
  "Lathe Work": "⚙️",
  "Salary Advance": "💰",
  Food: "🍲",
  Milk: "🥛",
  "Recovery Van": "🚚",
  JK: "🏷️",
  Donation: "🎁",
};

export function formatCategory(category: string): string {
  const emoji = CATEGORY_EMOJIS[category];
  return emoji ? `${emoji} ${category}` : category;
}

export const VEHICLE_REGISTRATION_PATTERN =
  /^[A-Z]{2}-\d{2}-[A-Z]{1,3}-\d{1,4}$/;

export function normalizeVehicleRegistration(value: string) {
  return formatVehicleNumber(value);
}

export function stripHtml(value: string) {
  return value.replace(/<[^>]*>/g, "").trim();
}

export function isValidCustomerName(value: string) {
  return /^[\p{L}\p{M} .'-]+$/u.test(value);
}

export function isValidTransactionDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    return false;
  }
  const dateParts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const today = `${dateParts.find((part) => part.type === "year")?.value}-${dateParts.find((part) => part.type === "month")?.value}-${dateParts.find((part) => part.type === "day")?.value}`;
  return value <= today;
}

export function hasValidMoneyPrecision(value: number) {
  return (
    Number.isFinite(value) &&
    Math.abs(value * 100 - Math.round(value * 100)) < 1e-8
  );
}
