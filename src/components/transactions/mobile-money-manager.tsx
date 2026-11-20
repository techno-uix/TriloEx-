"use client";

import { useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ChevronLeft, ChevronRight, Pencil, Plus, Trash2 } from "lucide-react";
import {
  calculateCategoryTotals,
  chartCategoryTotals,
  groupTransactionsByDay,
  shiftMonth,
  type PeriodKind,
  type TransactionLike,
} from "@/lib/transactions/period";
import { formatIstTime } from "@/lib/transactions/time";

export type MoneyTransaction = TransactionLike & {
  transaction_time?: string;
  vehicle_number?: string;
  customer?: string;
};

const colors = ["#558be8", "#e46464", "#38a57c", "#e2a840", "#9b6bd3", "#39a6ac", "#e47e42", "#718096"];
const emojiByCategory: Record<string, string> = {
  "Parts sale": "🧰",
  Labour: "🔧",
  "Service payment": "🚗",
  Equipment: "⚙️",
  "Spare Parts": "🛠️",
  Fuel: "⛽",
  Utilities: "💡",
  Salaries: "👥",
  "Salary Advance": "💰",
  Food: "🍲",
  Milk: "🥛",
  "Car Washing": "🚗",
  "Bike Washing": "🏍️",
  "Paint Purchase": "🎨",
  "Lathe Work": "⚙️",
  "Spare Parts Purchase": "🛒",
  "Recovery Van": "🚚",
  JK: "🏷️",
  Donation: "🎁",
};

export function formatRupees(amount: number) {
  const formatted = new Intl.NumberFormat("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Math.abs(amount));
  return `${amount < 0 ? "-₹" : "₹"}${formatted}`;
}

function sum(rows: MoneyTransaction[], type: MoneyTransaction["type"]) {
  return rows.reduce((total, row) => total + (row.type === type ? row.amount : 0), 0);
}

function dayLabel(date: string) {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    weekday: "long",
    day: "numeric",
    month: "short",
  }).format(new Date(`${date}T06:30:00Z`));
}

export function PeriodNavigator({
  month,
  day,
  period,
  customStart,
  customEnd,
  onMonthChange,
  onDayChange,
  onPeriodChange,
  onCustomRangeChange,
  actions,
}: {
  month: string;
  day: string;
  period: PeriodKind;
  customStart: string;
  customEnd: string;
  onMonthChange: (month: string) => void;
  onDayChange: (day: string) => void;
  onPeriodChange: (period: PeriodKind) => void;
  onCustomRangeChange: (start: string, end: string) => void;
  actions?: import("react").ReactNode;
}) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const monthLabel = new Intl.DateTimeFormat("en-IN", {
    month: "long",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  }).format(new Date(`${month}-15T06:30:00Z`));

  return (
    <section className="transaction-toolbar glass-strong relative rounded-2xl p-3 sm:px-4 sm:py-3" aria-label="Transaction toolbar">
      <div className="transaction-toolbar-main">
        <div className="flex min-w-0 items-center gap-1">
        <button
          type="button"
          aria-label="Previous month"
          className="grid h-10 w-10 shrink-0 place-items-center rounded-full hover:bg-black/5 focus-visible:ring-2 focus-visible:ring-app-accent dark:hover:bg-white/10"
          onClick={() => {
            const nextMonth = shiftMonth(month, -1);
            onMonthChange(nextMonth);
            onDayChange(`${nextMonth}-01`);
          }}
        ><ChevronLeft className="h-5 w-5" /></button>
        <button type="button" aria-label={`Choose month, currently ${monthLabel}`} aria-expanded={pickerOpen} onClick={() => setPickerOpen((open) => !open)} className="min-w-0 truncate rounded-lg px-2 py-2 text-center text-base font-semibold hover:bg-black/5 focus-visible:ring-2 focus-visible:ring-app-accent dark:hover:bg-white/10 sm:text-lg">
          {monthLabel}
        </button>
        <button
          type="button"
          aria-label="Next month"
          className="grid h-10 w-10 shrink-0 place-items-center rounded-full hover:bg-black/5 focus-visible:ring-2 focus-visible:ring-app-accent disabled:opacity-40 dark:hover:bg-white/10"
          onClick={() => {
            const nextMonth = shiftMonth(month, 1);
            onMonthChange(nextMonth);
            onDayChange(`${nextMonth}-01`);
          }}
        ><ChevronRight className="h-5 w-5" /></button>
        </div>
        <div className="transaction-period-switch" role="group" aria-label="Select period">
          {(["day", "week", "month", "custom"] as const).map((value) => (
            <button key={value} type="button" aria-pressed={period === value} onClick={() => onPeriodChange(value)} className={`rounded-lg px-3 py-2 text-xs capitalize sm:text-sm ${period === value ? "bg-app-surface-strong font-semibold shadow-sm" : "text-app-muted hover:text-app-fg"}`}>{value}</button>
          ))}
        </div>
        {actions}
      </div>
      {pickerOpen && (
        <div className="absolute left-1/2 top-14 z-40 -translate-x-1/2 rounded-xl border border-app-border bg-app-surface-strong p-3 shadow-xl">
          <label className="block text-xs text-app-muted">Month and year
            <input
              className="glass mt-1 block h-10 rounded-lg px-3 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-app-accent"
              type="month"
              value={month}
              onChange={(event) => {
                if (!event.target.value) return;
                onMonthChange(event.target.value);
                onDayChange(`${event.target.value}-01`);
                setPickerOpen(false);
              }}
            />
          </label>
        </div>
      )}
      {period === "day" && (
        <label className="mt-3 flex items-center justify-between gap-3 text-sm">
          <span className="text-app-muted">Selected day</span>
          <input aria-label="Selected day" className="glass h-9 rounded-lg px-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-app-accent" type="date" value={day} onChange={(event) => {
            if (!event.target.value) return;
            onDayChange(event.target.value);
            onMonthChange(event.target.value.slice(0, 7));
          }} />
        </label>
      )}
      {period === "custom" && (
        <div className="mt-3 grid grid-cols-2 gap-2">
          <label className="text-xs text-app-muted">From<input className="glass mt-1 h-9 w-full rounded-lg px-2 text-sm" type="date" value={customStart} onChange={(event) => onCustomRangeChange(event.target.value, customEnd)} /></label>
          <label className="text-xs text-app-muted">To<input className="glass mt-1 h-9 w-full rounded-lg px-2 text-sm" type="date" value={customEnd} onChange={(event) => onCustomRangeChange(customStart, event.target.value)} /></label>
        </div>
      )}
    </section>
  );
}

export function SummaryStrip({
  rows,
  opening,
  closing,
}: {
  rows: MoneyTransaction[];
  opening?: number;
  closing?: number;
}) {
  const income = sum(rows, "INCOME");
  const expense = sum(rows, "EXPENSE");
  const net = income - expense;
  return (
    <section aria-label="Period totals" className="grid grid-cols-2 overflow-hidden rounded-2xl border border-app-border bg-app-surface-strong sm:grid-cols-6">
      <div className="p-3 sm:p-4"><p className="text-xs text-app-muted">Income</p><p className="mt-1 truncate text-sm font-bold tabular-nums text-blue-600 dark:text-blue-400 sm:text-base">{formatRupees(income)}</p></div>
      <div className="border-l border-app-border p-3 sm:border-x sm:p-4"><p className="text-xs text-app-muted">Expense</p><p className="mt-1 truncate text-sm font-bold tabular-nums text-red-600 dark:text-red-400 sm:text-base">{formatRupees(expense)}</p></div>
      <div className="border-t border-app-border p-3 sm:border-t-0 sm:p-4"><p className="text-xs text-app-muted">Net</p><p className={`mt-1 truncate text-sm font-bold tabular-nums sm:text-base ${net < 0 ? "text-red-600 dark:text-red-400" : "text-app-fg"}`}>{formatRupees(net)}</p></div>
      <div className="border-l border-t border-app-border p-3 sm:border-t-0 sm:p-4"><p className="text-xs text-app-muted">Transactions</p><p className="mt-1 text-sm font-bold tabular-nums sm:text-base">{rows.length}</p></div>
      {opening !== undefined && <div className="border-t border-app-border p-3 sm:border-t-0 sm:border-l sm:p-4"><p className="text-xs text-app-muted">Opening balance</p><p className="mt-1 truncate text-sm font-bold tabular-nums sm:text-base">{formatRupees(opening)}</p></div>}
      {closing !== undefined && <div className="border-l border-t border-app-border p-3 sm:border-t-0 sm:p-4"><p className="text-xs text-app-muted">Closing balance</p><p className="mt-1 truncate text-sm font-bold tabular-nums sm:text-base">{formatRupees(closing)}</p></div>}
    </section>
  );
}

export function TopCategoriesChart({ rows }: { rows: MoneyTransaction[] }) {
  const totals = new Map<string, number>();
  for (const row of rows) totals.set(row.category, (totals.get(row.category) ?? 0) + row.amount);
  const data = [...totals].map(([category, amount]) => ({ category, amount }))
    .sort((left, right) => right.amount - left.amount).slice(0, 5);
  if (!data.length) return <div className="grid min-h-44 place-items-center text-center text-sm text-app-muted">No category totals for this period.</div>;
  return <div className="h-52 w-full">
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data} layout="vertical" margin={{ top: 4, right: 12, bottom: 4, left: 4 }}>
        <CartesianGrid horizontal={false} stroke="var(--border)" strokeDasharray="3 3" />
        <XAxis type="number" hide />
        <YAxis type="category" dataKey="category" width={95} tick={{ fontSize: 11, fill: "var(--foreground)" }} axisLine={false} tickLine={false} />
        <Tooltip formatter={(value) => formatRupees(Number(value ?? 0))} />
        <Bar dataKey="amount" fill="#d2a91e" radius={[0, 5, 5, 0]} maxBarSize={20} />
      </BarChart>
    </ResponsiveContainer>
  </div>;
}

export function DailyList({
  rows,
  canDelete,
  onEdit,
  onDelete,
}: {
  rows: MoneyTransaction[];
  canDelete: boolean;
  onEdit: (row: MoneyTransaction) => void;
  onDelete: (row: MoneyTransaction) => void;
}) {
  const groups = groupTransactionsByDay(rows);
  if (!groups.length) return <p className="glass-strong rounded-2xl p-10 text-center text-sm text-app-muted">No transactions for this period.</p>;
  return (
    <div className="space-y-4">
      {groups.map((group) => (
        <section key={group.date} className="overflow-hidden rounded-2xl border border-app-border bg-app-surface-strong">
          <header className="flex items-center justify-between gap-3 border-b border-app-border px-3 py-3 sm:px-4">
            <div className="flex items-center gap-2">
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-black/[0.04] text-lg font-semibold dark:bg-white/[0.06]">{group.date.slice(8, 10)}</span>
              <span className="rounded-full bg-app-primary/20 px-2.5 py-1 text-[11px] font-medium">{dayLabel(group.date)}</span>
            </div>
            <div className="text-right text-[11px] leading-5">
              <p className="text-blue-600 dark:text-blue-400">+{formatRupees(group.income)}</p>
              <p className="text-red-600 dark:text-red-400">−{formatRupees(group.expense)}</p>
            </div>
          </header>
          <ul className="divide-y divide-app-border">
            {group.rows.map((row) => (
              <li key={row.id} className="flex items-center gap-2 px-3 py-3 sm:px-4">
                <button type="button" onClick={() => onEdit(row)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-black/[0.04] text-lg dark:bg-white/[0.06]">{emojiByCategory[row.category] ?? (row.type === "INCOME" ? "↙️" : "↗️")}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">{row.category}</span>
                    <span className="block truncate text-xs text-app-muted">{row.description || "—"} · {formatIstTime(row.transaction_time, row.expense_date)}</span>
                    {(row.vehicle_number || row.customer) && (
                      <span className="mt-0.5 block truncate text-xs text-app-muted">
                        {row.vehicle_number ? `Vehicle: ${row.vehicle_number}` : "Vehicle: —"}
                        {row.customer ? ` · Customer: ${row.customer}` : ""}
                      </span>
                    )}
                  </span>
                  <span className={`shrink-0 text-right text-sm font-semibold ${row.type === "INCOME" ? "text-blue-600 dark:text-blue-400" : "text-red-600 dark:text-red-400"}`}>{row.type === "INCOME" ? "+" : "−"}{formatRupees(row.amount)}</span>
                </button>
                <button type="button" aria-label={`Edit ${row.description}`} className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-app-muted hover:bg-black/5 dark:hover:bg-white/10" onClick={() => onEdit(row)}><Pencil className="h-4 w-4" /></button>
                {canDelete ? <button type="button" aria-label={`Delete ${row.description}`} className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-red-500 hover:bg-red-500/10" onClick={() => onDelete(row)}><Trash2 className="h-4 w-4" /></button> : null}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

export function CalendarView({
  month,
  rows,
  selectedDay,
  onSelectDay,
}: {
  month: string;
  rows: MoneyTransaction[];
  selectedDay: string;
  onSelectDay: (day: string) => void;
}) {
  const [year, monthNumber] = month.split("-").map(Number);
  const firstWeekday = (new Date(Date.UTC(year, monthNumber - 1, 1)).getUTCDay() + 6) % 7;
  const daysInMonth = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const dailyNet = new Map<string, number>();
  for (const row of rows) {
    const date = row.expense_date.slice(0, 10);
    dailyNet.set(date, (dailyNet.get(date) ?? 0) + (row.type === "INCOME" ? row.amount : -row.amount));
  }
  const slots = [...Array(firstWeekday).fill(null), ...Array.from({ length: daysInMonth }, (_, index) => index + 1)];
  while (slots.length % 7) slots.push(null);
  return (
    <section className="glass-strong rounded-2xl p-3 sm:p-5">
      <div className="mb-3 grid grid-cols-7 text-center text-[11px] font-medium text-app-muted">{["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((dayName) => <span key={dayName} className="py-2">{dayName}</span>)}</div>
      <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
        {slots.map((date, index) => {
          if (!date) return <span key={`empty-${index}`} />;
          const key = `${month}-${String(date).padStart(2, "0")}`;
          const net = dailyNet.get(key);
          const tone = net === undefined ? "bg-black/[0.03] text-app-muted dark:bg-white/[0.04]" : net < 0 ? "bg-red-500/10 text-red-600 dark:text-red-400" : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400";
          return <button key={key} type="button" onClick={() => onSelectDay(key)} className={`min-h-[58px] rounded-lg border p-1 text-left ${tone} ${selectedDay === key ? "border-app-accent ring-2 ring-app-ring" : "border-transparent"}`}><span className="block text-xs font-semibold">{date}</span>{net !== undefined && <span className="mt-1 block truncate text-[9px] sm:text-[10px]">{formatRupees(net)}</span>}</button>;
        })}
      </div>
      <p className="mt-3 text-center text-[11px] text-app-muted">Select a date to view its transactions. Green = net positive · red = net loss.</p>
    </section>
  );
}

export function MonthlyTotals({
  rows,
  selectedMonth,
  onSelectMonth,
}: {
  rows: MoneyTransaction[];
  selectedMonth: string;
  onSelectMonth: (month: string) => void;
}) {
  const todayMonth = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit" }).format(new Date());
  const months = Array.from({ length: 12 }, (_, index) => {
    const [year, value] = todayMonth.split("-").map(Number);
    const date = new Date(Date.UTC(year, value - 1 - index, 1));
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
  });
  return <div className="space-y-2">{months.map((month) => {
    const periodRows = rows.filter((row) => row.expense_date.slice(0, 7) === month);
    const income = sum(periodRows, "INCOME");
    const expense = sum(periodRows, "EXPENSE");
    const net = income - expense;
    const label = new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "Asia/Kolkata" }).format(new Date(`${month}-15T06:30:00Z`));
    return <button key={month} type="button" onClick={() => onSelectMonth(month)} className={`glass-strong w-full rounded-xl p-3 text-left ${selectedMonth === month ? "border-app-accent ring-1 ring-app-ring" : ""}`}><span className="flex items-center justify-between gap-3"><strong className="text-sm">{label}</strong><strong className={`text-sm ${net < 0 ? "text-red-500" : ""}`}>{formatRupees(net)}</strong></span><span className="mt-2 flex justify-between text-xs"><span className="text-blue-600 dark:text-blue-400">Income {formatRupees(income)}</span><span className="text-red-600 dark:text-red-400">Expense {formatRupees(expense)}</span></span></button>;
  })}</div>;
}

export function PeriodSummary({ rows, dayCount }: { rows: MoneyTransaction[]; dayCount: number }) {
  const groups = groupTransactionsByDay(rows);
  const income = sum(rows, "INCOME");
  const expense = sum(rows, "EXPENSE");
  const highest = groups
    .filter((group) => group.expense > 0)
    .reduce<null | (typeof groups)[number]>((best, item) => !best || item.expense > best.expense ? item : best, null);
  return <section className="glass-strong rounded-2xl p-4"><h2 className="font-semibold">Period summary</h2><dl className="mt-3 divide-y divide-app-border text-sm"><div className="flex justify-between py-3"><dt className="text-app-muted">Income</dt><dd className="font-semibold text-blue-600 dark:text-blue-400">{formatRupees(income)}</dd></div><div className="flex justify-between py-3"><dt className="text-app-muted">Expense</dt><dd className="font-semibold text-red-600 dark:text-red-400">{formatRupees(expense)}</dd></div><div className="flex justify-between py-3"><dt className="text-app-muted">Average daily expense</dt><dd className="font-semibold">{formatRupees(expense / Math.max(dayCount, 1))}</dd></div><div className="flex justify-between gap-3 py-3"><dt className="text-app-muted">Highest-spend day</dt><dd className="text-right font-semibold">{highest ? `${dayLabel(highest.date)} · ${formatRupees(highest.expense)}` : "—"}</dd></div><div className="flex justify-between py-3"><dt className="text-app-muted">Transactions</dt><dd className="font-semibold">{rows.length}</dd></div></dl></section>;
}

export function StatsDonut({
  rows,
  type,
}: {
  rows: MoneyTransaction[];
  type: MoneyTransaction["type"];
}) {
  const categories = calculateCategoryTotals(rows, type);
  const visibleCategories = chartCategoryTotals(categories);
  if (!categories.length) return <div className="glass-strong grid min-h-56 place-items-center rounded-2xl p-6 text-center text-sm text-app-muted">No {type === "INCOME" ? "income" : "expense"} data for this period.</div>;
  const chartData = visibleCategories.map((item) => {
    const categoryIndex = categories.findIndex((category) => category.category === item.category);
    return {
      name: item.category,
      amount: item.amount,
      percentage: item.percentage,
      fill: colors[(categoryIndex < 0 ? categories.length : categoryIndex) % colors.length],
    };
  });
  return <div className="glass-strong h-72 rounded-2xl p-3"><ResponsiveContainer width="100%" height="100%"><PieChart><Tooltip formatter={(value) => formatRupees(Number(value ?? 0))} /><Pie data={chartData} dataKey="amount" nameKey="name" innerRadius={55} outerRadius={92} paddingAngle={2} label={({ name, percent }) => `${String(name)} ${((percent ?? 0) * 100).toFixed(0)}%`} labelLine={false}>{chartData.map((item) => <Cell key={item.name} fill={item.fill} />)}</Pie></PieChart></ResponsiveContainer></div>;
}

export function CategoryRankList({
  rows,
  type,
  selectedCategory,
  onSelectCategory,
}: {
  rows: MoneyTransaction[];
  type: MoneyTransaction["type"];
  selectedCategory: string;
  onSelectCategory: (category: string) => void;
}) {
  const categories = calculateCategoryTotals(rows, type);
  if (!categories.length) return null;
  return <ol className="glass-strong divide-y divide-app-border overflow-hidden rounded-2xl">{categories.map((item, index) => <li key={item.category}><button type="button" onClick={() => onSelectCategory(selectedCategory === item.category ? "" : item.category)} className={`flex w-full items-center gap-3 p-3 text-left ${selectedCategory === item.category ? "bg-app-primary/10" : ""}`}><span className="min-w-14 rounded-full px-2 py-1 text-center text-[11px] font-semibold text-white" style={{ backgroundColor: colors[index % colors.length] }}>{item.percentage.toFixed(1)}%</span><span className="min-w-0 flex-1 truncate text-sm font-medium">{item.category}</span><span className="text-sm font-semibold">{formatRupees(item.amount)}</span></button></li>)}</ol>;
}

export function DailyStatsChart({
  rows,
  start,
  end,
  type,
}: {
  rows: MoneyTransaction[];
  start: string;
  end: string;
  type: MoneyTransaction["type"];
}) {
  const totals = new Map<string, number>();
  for (const row of rows) {
    const date = row.expense_date.slice(0, 10);
    if (date >= start && date <= end && row.type === type) {
      totals.set(date, (totals.get(date) ?? 0) + row.amount);
    }
  }
  const data = Array.from(totals, ([date, amount]) => ({ date: date.slice(8), amount }))
    .sort((left, right) => Number(left.date) - Number(right.date));
  if (!data.length) return <div className="glass-strong grid min-h-52 place-items-center rounded-2xl text-sm text-app-muted">No daily totals for this month.</div>;
  return <div className="glass-strong h-64 rounded-2xl p-3"><ResponsiveContainer width="100%" height="100%"><BarChart data={data}><CartesianGrid strokeDasharray="3 3" stroke="var(--border)" /><XAxis dataKey="date" stroke="var(--muted)" /><YAxis stroke="var(--muted)" tickFormatter={(value: number) => `₹${new Intl.NumberFormat("en-IN", { notation: "compact" }).format(value)}`} /><Tooltip formatter={(value) => formatRupees(Number(value ?? 0))} labelFormatter={(value) => `Day ${value}`} /><Bar dataKey="amount" name={type === "INCOME" ? "Income" : "Expense"} fill={type === "INCOME" ? "#558be8" : "#e46464"} radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer></div>;
}

export function AddTransactionButton({ onClick }: { onClick: () => void }) {
  return <button type="button" onClick={onClick} aria-label="Add transaction" className="fixed bottom-20 right-5 z-30 grid h-14 w-14 place-items-center rounded-full bg-app-primary text-black shadow-xl sm:bottom-8 sm:right-8"><Plus className="h-7 w-7" /></button>;
}

export function PeriodTabs({
  selected,
  onChange,
}: {
  selected: "daily" | "calendar" | "monthly" | "summary";
  onChange: (selected: "daily" | "calendar" | "monthly" | "summary") => void;
}) {
  return <div className="grid grid-cols-4 rounded-xl bg-black/[0.04] p-1 dark:bg-white/[0.06]">{(["daily", "calendar", "monthly", "summary"] as const).map((tab) => <button key={tab} type="button" onClick={() => onChange(tab)} className={`rounded-lg px-1 py-2 text-xs capitalize ${selected === tab ? "bg-app-surface-strong font-semibold shadow-sm" : "text-app-muted"}`}>{tab}</button>)}</div>;
}

export function StatsTypeToggle({
  type,
  rows,
  onChange,
}: {
  type: MoneyTransaction["type"];
  rows: MoneyTransaction[];
  onChange: (type: MoneyTransaction["type"]) => void;
}) {
  return <div className="grid grid-cols-2 gap-2">{(["INCOME", "EXPENSE"] as const).map((value) => <button key={value} type="button" onClick={() => onChange(value)} className={`rounded-xl border p-3 text-left ${type === value ? "border-app-accent bg-app-primary/10" : "border-app-border bg-app-surface-strong"}`}><span className="block text-xs text-app-muted">{value === "INCOME" ? "Income" : "Expense"}</span><span className={`mt-1 block truncate text-lg font-bold ${value === "INCOME" ? "text-blue-600 dark:text-blue-400" : "text-red-600 dark:text-red-400"}`}>{formatRupees(sum(rows, value))}</span></button>)}</div>;
}
