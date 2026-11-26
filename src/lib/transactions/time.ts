export const IST_TIME_ZONE = "Asia/Kolkata";

export function indiaTimeInputValue(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: IST_TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const hour = parts.find((part) => part.type === "hour")?.value ?? "09";
  const minute = parts.find((part) => part.type === "minute")?.value ?? "00";
  return `${hour}:${minute}`;
}

export function istDateTimeIso(date: string, time: string) {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const timeMatch = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  if (!dateMatch || !timeMatch) return "";

  const [, year, month, day] = dateMatch;
  const [, hour, minute] = timeMatch;
  const utcMillis = Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
  ) - (5 * 60 + 30) * 60 * 1000;
  return new Date(utcMillis).toISOString();
}

export function formatIstTime(transactionTime: string | undefined, expenseDate: string) {
  if (transactionTime && /^([01]\d|2[0-3]):([0-5]\d)$/.test(transactionTime)) {
    const [hour, minute] = transactionTime.split(":").map(Number);
    const suffix = hour >= 12 ? "PM" : "AM";
    const displayHour = hour % 12 || 12;
    return `${String(displayHour).padStart(2, "0")}:${String(minute).padStart(2, "0")} ${suffix}`;
  }

  if (!expenseDate) return "—";
  const date = new Date(expenseDate);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: IST_TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(date);
}

export function istTimeFromIso(expenseDate: string) {
  const date = new Date(expenseDate);
  if (Number.isNaN(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: IST_TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const hour = parts.find((part) => part.type === "hour")?.value ?? "";
  const minute = parts.find((part) => part.type === "minute")?.value ?? "";
  return hour && minute ? `${hour}:${minute}` : "";
}

export function resolveTransactionTime(
  transactionTime: unknown,
  expenseDate: string,
  createdAt?: string,
) {
  const isValidTime = (value: unknown): value is string =>
    typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
  const storedTime = isValidTime(transactionTime) ? transactionTime : "";

  if ((!storedTime || storedTime === "09:00") && createdAt) {
    const loggedTime = istTimeFromIso(createdAt);
    if (loggedTime) return loggedTime;
  }

  return storedTime || istTimeFromIso(expenseDate) || indiaTimeInputValue();
}
