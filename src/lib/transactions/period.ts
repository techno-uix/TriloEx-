export type PeriodKind = "day" | "week" | "month" | "custom";

export type TransactionLike = {
  id: string;
  type: "INCOME" | "EXPENSE";
  category: string;
  amount: number;
  expense_date: string;
  description: string;
};

export type DailyTransactionGroup<T extends TransactionLike = TransactionLike> = {
  date: string;
  rows: T[];
  income: number;
  expense: number;
};

export type CategoryTotal = {
  category: string;
  amount: number;
  percentage: number;
};

export function calculateOpeningAndClosingBalance(
  transactions: TransactionLike[],
  startDate: string,
  endDate: string,
) {
  const opening = transactions.reduce((balance, row) => {
    const date = row.expense_date.slice(0, 10);
    if (date >= startDate) return balance;
    return balance + (row.type === "INCOME" ? row.amount : -row.amount);
  }, 0);

  const period = transactions.reduce(
    (totals, row) => {
      const date = row.expense_date.slice(0, 10);
      if (date < startDate || date > endDate) return totals;
      if (row.type === "INCOME") totals.income += row.amount;
      else totals.expense += row.amount;
      return totals;
    },
    { income: 0, expense: 0 },
  );

  return {
    opening,
    income: period.income,
    expense: period.expense,
    closing: opening + period.income - period.expense,
  };
}

export function indiaDateKey(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  return `${parts.find((part) => part.type === "year")?.value}-${parts.find((part) => part.type === "month")?.value}-${parts.find((part) => part.type === "day")?.value}`;
}

export function monthKey(dateKey: string) {
  return dateKey.slice(0, 7);
}

export function shiftMonth(month: string, delta: number) {
  const [year, value] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year, value - 1 + delta, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function shiftDate(dateKey: string, delta: number) {
  const date = new Date(`${dateKey}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}

export function getPeriodBounds({
  period,
  day,
  customStart,
  customEnd,
}: {
  period: PeriodKind;
  day: string;
  customStart: string;
  customEnd: string;
}) {
  if (period === "day") return { start: day, end: day };
  if (period === "custom") {
    return {
      start: customStart <= customEnd ? customStart : customEnd,
      end: customStart <= customEnd ? customEnd : customStart,
    };
  }
  if (period === "week") {
    const weekday = (new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7;
    return { start: shiftDate(day, -weekday), end: shiftDate(day, 6 - weekday) };
  }
  const month = monthKey(day);
  const [year, monthNumber] = month.split("-").map(Number);
  return {
    start: `${month}-01`,
    end: `${month}-${String(new Date(Date.UTC(year, monthNumber, 0)).getUTCDate()).padStart(2, "0")}`,
  };
}

export function groupTransactionsByDay<T extends TransactionLike>(rows: T[]): DailyTransactionGroup<T>[] {
  const groups = new Map<string, DailyTransactionGroup<T>>();
  for (const row of rows) {
    const date = row.expense_date.slice(0, 10);
    const group = groups.get(date) ?? { date, rows: [], income: 0, expense: 0 };
    group.rows.push(row);
    if (row.type === "INCOME") group.income += row.amount;
    else group.expense += row.amount;
    groups.set(date, group);
  }
  return Array.from(groups.values())
    .map((group) => ({
      ...group,
      rows: group.rows.slice().sort((left, right) => {
        const leftTime = "transaction_time" in left && typeof left.transaction_time === "string"
          ? left.transaction_time
          : left.expense_date.slice(11, 16);
        const rightTime = "transaction_time" in right && typeof right.transaction_time === "string"
          ? right.transaction_time
          : right.expense_date.slice(11, 16);
        return rightTime.localeCompare(leftTime) ||
          right.expense_date.localeCompare(left.expense_date);
      }),
    }))
    .sort((left, right) => right.date.localeCompare(left.date));
}

export function calculateCategoryTotals(
  rows: TransactionLike[],
  type: TransactionLike["type"],
) {
  const amounts = new Map<string, number>();
  for (const row of rows) {
    if (row.type !== type) continue;
    amounts.set(row.category, (amounts.get(row.category) ?? 0) + row.amount);
  }
  const total = Array.from(amounts.values()).reduce((sum, amount) => sum + amount, 0);
  return Array.from(amounts, ([category, amount]) => ({
    category,
    amount,
    percentage: total > 0 ? (amount / total) * 100 : 0,
  })).sort((left, right) => right.amount - left.amount);
}

export function chartCategoryTotals(categories: CategoryTotal[]) {
  const included = categories.filter((category) => category.percentage >= 1);
  const otherAmount = categories
    .filter((category) => category.percentage < 1)
    .reduce((sum, category) => sum + category.amount, 0);
  if (otherAmount > 0) {
    const total = categories.reduce((sum, category) => sum + category.amount, 0);
    const otherIndex = included.findIndex((category) => category.category === "Other");
    const otherPercentage = total > 0 ? (otherAmount / total) * 100 : 0;
    if (otherIndex >= 0) {
      const existingOther = included[otherIndex];
      included[otherIndex] = {
        ...existingOther,
        amount: existingOther.amount + otherAmount,
        percentage: existingOther.percentage + otherPercentage,
      };
    } else {
      included.push({
        category: "Other",
        amount: otherAmount,
        percentage: otherPercentage,
      });
    }
  }
  return included;
}

export function readPeriodFromSearch(search: string) {
  const params = new URLSearchParams(search);
  const today = indiaDateKey();
  const requestedStart = params.get("start");
  const requestedEnd = params.get("end");
  const isValidDate = (value: string | null): value is string => {
    if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  };
  const requestedMonth = params.get("month");
  let month = requestedMonth && /^\d{4}-(0[1-9]|1[0-2])$/.test(requestedMonth)
    ? requestedMonth
    : monthKey(today);
  const requestedDay = params.get("date");
  const day = isValidDate(requestedDay)
    ? requestedDay
    : `${month}-01`;
  if (requestedDay && day === requestedDay) month = day.slice(0, 7);
  const requestedPeriod = params.get("period");
  const period: PeriodKind = requestedPeriod === "day" ||
    requestedPeriod === "week" ||
    requestedPeriod === "custom"
    ? requestedPeriod
    : "month";
  return {
    month,
    day,
    period,
    customStart: isValidDate(requestedStart) ? requestedStart : day,
    customEnd: isValidDate(requestedEnd) ? requestedEnd : day,
  };
}
