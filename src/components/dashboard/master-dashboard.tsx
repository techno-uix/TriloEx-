"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ArrowDownRight, ArrowUpRight, ArrowUpRightFromSquare, BriefcaseBusiness, CalendarDays, CircleDollarSign, Plus, Wallet } from "lucide-react";
import { Card } from "@/components/ui/card";
import { formatHumanDate, money } from "@/lib/utils";

type JobCard = {
  id: string;
  jobNumber: string;
  customer: string;
  vehicle: string;
  status: string;
  date: string;
  estimate: number;
};

type Expense = {
  id: string;
  type?: "EXPENSE" | "INCOME";
  description: string;
  category: string;
  date: string;
  amount: number;
  customer?: string;
  vehicle?: string;
};

type DateRange = "today" | "7days" | "30days" | "month" | "custom";
type ChartStyle = "area" | "line" | "bars";
type ChartView = "daily" | "weekly" | "monthly";
type ChartDatum = {
  key: string;
  day: string;
  revenue: number;
  expenses: number;
  profit: number;
};

const categoryColors = ["#c59b29", "#557e72", "#698bb8", "#b57f59", "#8874a8", "#55939a"];

function localDateKey(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function addDays(date: string, days: number) {
  const next = new Date(`${date}T12:00:00`);
  next.setDate(next.getDate() + days);
  return localDateKey(next);
}

function dateKey(value: string) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value.slice(0, 10) : localDateKey(date);
}

function startOfWeek(date: string) {
  const day = new Date(`${date}T12:00:00`).getDay();
  return addDays(date, -((day + 6) % 7));
}

function percentageChange(current: number, previous: number) {
  if (previous === 0) return current === 0 ? 0 : null;
  return ((current - previous) / Math.abs(previous)) * 100;
}

function totalForRange(
  rows: Array<{ row: Expense; key: string }>,
  start: string,
  end: string,
) {
  let revenue = 0;
  let expenses = 0;
  for (const { row, key } of rows) {
    if (key < start || key > end) continue;
    if (row.type === "INCOME") revenue += row.amount;
    else if (row.type === "EXPENSE") expenses += row.amount;
  }
  return { revenue, expenses };
}

function rangeText(start: string, end: string) {
  const format = (value: string) => formatHumanDate(new Date(`${value}T12:00:00`));
  return start === end ? format(start) : `${format(start)} – ${format(end)}`;
}

function Metric({
  label,
  value,
  change,
  note,
  icon,
  tone,
  changeDirection = "up",
}: {
  label: string;
  value: string;
  change: number | null;
  note: string;
  icon: React.ReactNode;
  tone: "green" | "amber" | "red" | "blue";
  changeDirection?: "up" | "down";
}) {
  const positive = changeDirection === "up"
    ? (change ?? 0) >= 0
    : (change ?? 0) <= 0;
  const ChangeIcon = (change ?? 0) >= 0 ? ArrowUpRight : ArrowDownRight;
  const color = {
    green: "text-emerald-700 dark:text-emerald-400",
    amber: "text-amber-700 dark:text-amber-400",
    red: "text-red-600 dark:text-red-400",
    blue: "text-sky-700 dark:text-sky-400",
  }[tone];
  return (
    <Card className="relative min-h-36 overflow-hidden p-4 sm:p-5">
      <div className="absolute right-4 top-4 grid h-9 w-9 place-items-center rounded-xl bg-black/[0.04] text-app-muted dark:bg-white/[0.06]">
        {icon}
      </div>
      <p className="pr-10 text-xs font-medium text-app-muted">{label}</p>
      <p className={`mt-4 truncate text-2xl font-semibold tracking-tight sm:text-[1.7rem] ${color}`}>{value}</p>
      <div className="mt-3 flex items-center gap-1.5 text-xs">
        {change === null ? (
          <span className="rounded-full bg-black/[0.04] px-2 py-1 text-app-muted dark:bg-white/[0.06]">New</span>
        ) : (
          <span className={`inline-flex items-center gap-0.5 rounded-full px-2 py-1 font-semibold ${positive ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" : "bg-red-500/10 text-red-600 dark:text-red-400"}`}>
            <ChangeIcon className="h-3.5 w-3.5" />
            {Math.abs(change).toFixed(1)}%
          </span>
        )}
        <span className="truncate text-app-muted">{note}</span>
      </div>
    </Card>
  );
}

function EmptyChart({ children }: { children: string }) {
  return <div className="grid h-full min-h-48 place-items-center text-center text-sm text-app-muted">{children}</div>;
}

export function MasterDashboard({
  jobCards,
  expenses,
}: {
  jobCards: JobCard[];
  expenses: Expense[];
}) {
  const today = localDateKey(new Date());
  const [range, setRange] = useState<DateRange>("month");
  const [chartStyle, setChartStyle] = useState<ChartStyle>("area");
  const [chartView, setChartView] = useState<ChartView>("daily");
  const [customStart, setCustomStart] = useState(addDays(today, -29));
  const [customEnd, setCustomEnd] = useState(today);
  const [showRevenue, setShowRevenue] = useState(true);
  const [showExpenses, setShowExpenses] = useState(true);
  const [showProfit, setShowProfit] = useState(true);

  const selectedRange = useMemo(() => {
    const end = range === "custom" ? customEnd : today;
    let start = today;
    if (range === "7days") start = addDays(today, -6);
    if (range === "30days") start = addDays(today, -29);
    if (range === "month") start = `${today.slice(0, 7)}-01`;
    if (range === "custom") start = customStart;
    return { start, end };
  }, [range, today, customStart, customEnd]);
  const expensesByDate = useMemo(
    () => expenses.map((row) => ({ row, key: dateKey(row.date) })),
    [expenses],
  );
  const rangeDays = Math.max(
    1,
    Math.round(
      (new Date(`${selectedRange.end}T12:00:00`).getTime() -
        new Date(`${selectedRange.start}T12:00:00`).getTime()) /
        86400000,
    ) + 1,
  );
  const previousEnd = addDays(selectedRange.start, -1);
  const previousStart = addDays(previousEnd, -(rangeDays - 1));
  const currentEntries = useMemo(
    () => expensesByDate.filter(({ key }) =>
      key >= selectedRange.start && key <= selectedRange.end,
    ),
    [expensesByDate, selectedRange.start, selectedRange.end],
  );
  const currentTransactions = useMemo(
    () => currentEntries.map(({ row }) => row),
    [currentEntries],
  );
  const currentTotals = useMemo(
    () => totalForRange(expensesByDate, selectedRange.start, selectedRange.end),
    [expensesByDate, selectedRange.start, selectedRange.end],
  );
  const previousTotals = useMemo(
    () => totalForRange(expensesByDate, previousStart, previousEnd),
    [expensesByDate, previousStart, previousEnd],
  );
  const revenue = currentTotals.revenue;
  const outflows = currentTotals.expenses;
  const profit = revenue - outflows;
  const previousRevenue = previousTotals.revenue;
  const previousOutflows = previousTotals.expenses;
  const previousProfit = previousRevenue - previousOutflows;
  const margin = revenue > 0 ? (profit / revenue) * 100 : 0;
  const previousMargin = previousRevenue > 0 ? (previousProfit / previousRevenue) * 100 : 0;
  const summaryPeriods = useMemo(() => {
    const monthStart = `${today.slice(0, 7)}-01`;
    const previousMonthEnd = addDays(monthStart, -1);
    const previousMonthStart = `${previousMonthEnd.slice(0, 7)}-01`;
    const previousMonthComparableEnd = addDays(
      previousMonthStart,
      Math.min(Number(today.slice(8, 10)), Number(previousMonthEnd.slice(8, 10))) - 1,
    );
    return [
      { label: "Today", start: today, end: today, previousStart: addDays(today, -1), previousEnd: addDays(today, -1) },
      { label: "This week", start: startOfWeek(today), end: today, previousStart: addDays(startOfWeek(today), -7), previousEnd: addDays(today, -7) },
      { label: "This month", start: monthStart, end: today, previousStart: previousMonthStart, previousEnd: previousMonthComparableEnd },
    ].map((period) => {
      const current = totalForRange(expensesByDate, period.start, period.end);
      const previous = totalForRange(expensesByDate, period.previousStart, period.previousEnd);
      const profit = current.revenue - current.expenses;
      const previousNet = previous.revenue - previous.expenses;
      return {
        ...period,
        revenue: current.revenue,
        expenses: current.expenses,
        profit,
        change: percentageChange(profit, previousNet),
      };
    });
  }, [today, expensesByDate]);
  const chartData = useMemo(() => {
    const buckets = new Map<string, ChartDatum>();
    for (const { row: transaction, key: date } of currentEntries) {
      let key = date;
      if (chartView === "weekly") key = startOfWeek(key);
      if (chartView === "monthly") key = `${key.slice(0, 7)}-01`;
      const bucket = buckets.get(key) ?? {
        key,
        day: chartView === "monthly"
          ? new Date(`${key}T12:00:00`).toLocaleDateString("en-IN", { month: "short", year: "2-digit" })
          : new Date(`${key}T12:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short" }),
        revenue: 0,
        expenses: 0,
        profit: 0,
      };
      if (transaction.type === "INCOME") bucket.revenue += transaction.amount;
      else bucket.expenses += transaction.amount;
      bucket.profit = bucket.revenue - bucket.expenses;
      buckets.set(key, bucket);
    }
    return Array.from(buckets.values()).sort((left, right) => left.key.localeCompare(right.key));
  }, [currentEntries, chartView]);
  const expenseCategoryData = useMemo(() => {
    const totals = new Map<string, number>();
    for (const row of currentTransactions) {
      if (row.type === "EXPENSE") {
        totals.set(row.category, (totals.get(row.category) ?? 0) + row.amount);
      }
    }
    return Array.from(totals, ([name, value]) => ({ name, value }))
      .sort((left, right) => right.value - left.value);
  }, [currentTransactions]);
  const incomeCategoryData = useMemo(() => {
    const totals = new Map<string, number>();
    for (const row of currentTransactions) {
      if (row.type === "INCOME") totals.set(row.category, (totals.get(row.category) ?? 0) + row.amount);
    }
    return Array.from(totals, ([name, value]) => ({ name, value }))
      .sort((left, right) => right.value - left.value)
      .slice(0, 5);
  }, [currentTransactions]);
  const monthlyProfitData = useMemo(() => {
    const totals = new Map<string, number>();
    for (const { row, key } of currentEntries) {
      const month = key.slice(0, 7);
      totals.set(month, (totals.get(month) ?? 0) + (row.type === "INCOME" ? row.amount : -row.amount));
    }
    return Array.from(totals)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([month, value]) => ({
        month: new Date(`${month}-15T12:00:00`).toLocaleDateString("en-IN", { month: "short", year: "2-digit" }),
        profit: value,
      }));
  }, [currentEntries]);
  const recentJobs = useMemo(
    () => [...jobCards]
      .sort((left, right) => right.date.localeCompare(left.date))
      .slice(0, 4),
    [jobCards],
  );
  const activeJobs = useMemo(
    () => jobCards.filter(
      (job) => !["DELIVERED", "CANCELLED", "COMPLETED"].includes(job.status.toUpperCase()),
    ).length,
    [jobCards],
  );
  const recentTransactions = useMemo(
    () => [...expenses]
      .sort((left, right) => right.date.localeCompare(left.date))
      .slice(0, 5),
    [expenses],
  );
  const periodLabel = "previous period";
  const greeting = new Date().getHours() < 12
    ? "Good morning"
    : new Date().getHours() < 18
      ? "Good afternoon"
      : "Good evening";
  const dayLabel = new Intl.DateTimeFormat("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date());

  const renderChart = () => {
    if (!chartData.length) return <EmptyChart>No data for this period.</EmptyChart>;
    const common = (
      <>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
        <XAxis dataKey="day" stroke="var(--muted)" tick={{ fontSize: 11 }} />
        <YAxis stroke="var(--muted)" tick={{ fontSize: 10 }} tickFormatter={(value: number) => value >= 1000 ? `₹${Math.round(value / 1000)}k` : `₹${value}`} width={54} />
        <Tooltip formatter={(value) => money(Number(value ?? 0))} contentStyle={{ background: "var(--surface-strong)", borderColor: "var(--border)", borderRadius: 10, color: "var(--foreground)" }} />
        <Legend />
      </>
    );
    if (chartStyle === "bars") {
      return (
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={chartData}>{common}
            {showRevenue && <Bar dataKey="revenue" name="Revenue" fill="#14866d" radius={[4, 4, 0, 0]} />}
            {showExpenses && <Bar dataKey="expenses" name="Expenses" fill="#d78a42" radius={[4, 4, 0, 0]} />}
            {showProfit && <Bar dataKey="profit" name="Net profit" fill="#5686e8" radius={[4, 4, 0, 0]} />}
          </BarChart>
        </ResponsiveContainer>
      );
    }
    if (chartStyle === "line") {
      return (
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={chartData}>{common}
            {showRevenue && <Line type="monotone" dataKey="revenue" name="Revenue" stroke="#14866d" strokeWidth={2.5} dot={false} />}
            {showExpenses && <Line type="monotone" dataKey="expenses" name="Expenses" stroke="#d78a42" strokeWidth={2.5} dot={false} />}
            {showProfit && <Line type="monotone" dataKey="profit" name="Net profit" stroke="#5686e8" strokeWidth={2.5} dot={false} />}
          </LineChart>
        </ResponsiveContainer>
      );
    }
    return (
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={chartData}>{common}
          {showRevenue && <Area type="monotone" dataKey="revenue" name="Revenue" stroke="#14866d" fill="#14866d" fillOpacity={0.15} strokeWidth={2.5} />}
          {showExpenses && <Area type="monotone" dataKey="expenses" name="Expenses" stroke="#d78a42" fill="#d78a42" fillOpacity={0.12} strokeWidth={2.5} />}
          {showProfit && <Area type="monotone" dataKey="profit" name="Net profit" stroke="#5686e8" fill="#5686e8" fillOpacity={0.1} strokeWidth={2.5} />}
        </AreaChart>
      </ResponsiveContainer>
    );
  };

  return (
    <div className="space-y-5">
      <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-[0.16em] text-app-muted">
            Workshop command center
          </p>
          <h1 className="text-3xl font-semibold tracking-tight">{greeting}, Admin</h1>
          <p className="mt-2 text-sm text-app-muted">
            Your workshop overview · {dayLabel}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/expenses" className="glass inline-flex h-10 items-center gap-2 rounded-lg px-3 text-sm font-medium">
            <Plus className="h-4 w-4" /> Add transaction
          </Link>
          <Link href="/business-analytics" className="inline-flex h-10 items-center gap-2 rounded-lg bg-app-primary px-3 text-sm font-semibold text-black">
            <ArrowUpRightFromSquare className="h-4 w-4" /> Financial insights
          </Link>
        </div>
      </header>

      <section aria-label="Dashboard date range and actions" className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          {([
            ["today", "Today"],
            ["7days", "7 days"],
            ["30days", "30 days"],
            ["month", "This month"],
            ["custom", "Custom range"],
          ] as const).map(([value, label]) => (
            <button
              type="button"
              key={value}
              onClick={() => setRange(value)}
              className={`rounded-lg px-3 py-2 text-sm font-medium transition ${range === value ? "bg-app-primary text-black" : "glass text-app-muted hover:text-app-fg"}`}
            >
              {label}
            </button>
          ))}
          {range === "custom" && (
            <div className="flex flex-wrap items-center gap-2">
              <CalendarDays className="h-4 w-4 text-app-muted" />
              <input type="date" aria-label="Start date" max={customEnd} value={customStart} onChange={(event) => setCustomStart(event.target.value)} className="glass h-9 rounded-lg px-2 text-sm" />
              <span className="text-xs text-app-muted">to</span>
              <input type="date" aria-label="End date" min={customStart} max={today} value={customEnd} onChange={(event) => setCustomEnd(event.target.value)} className="glass h-9 rounded-lg px-2 text-sm" />
            </div>
          )}
        </div>
        <p className="text-xs text-app-muted">{rangeText(selectedRange.start, selectedRange.end)}</p>
      </section>

      <section aria-label="Key workshop metrics" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4 2xl:grid-cols-5">
        <Metric label="Total revenue" value={money(revenue)} change={percentageChange(revenue, previousRevenue)} note={`vs ${periodLabel}`} tone="green" icon={<CircleDollarSign className="h-5 w-5" />} />
        <Metric label="Total expenses" value={money(outflows)} change={percentageChange(outflows, previousOutflows)} note={`vs ${periodLabel}`} tone="amber" changeDirection="down" icon={<Wallet className="h-5 w-5" />} />
        <Metric label="Net profit / loss" value={money(profit)} change={percentageChange(profit, previousProfit)} note={`vs ${periodLabel}`} tone={profit >= 0 ? "green" : "red"} icon={<ArrowUpRight className="h-5 w-5" />} />
        <Metric label="Profit margin" value={`${margin.toFixed(1)}%`} change={percentageChange(margin, previousMargin)} note={`vs ${periodLabel}`} tone={margin < 0 ? "red" : "green"} icon={<ArrowUpRight className="h-5 w-5" />} />
        <Metric label="Open job cards" value={activeJobs.toLocaleString("en-IN")} change={null} note={`${jobCards.length} total job cards`} tone="blue" icon={<BriefcaseBusiness className="h-5 w-5" />} />
      </section>

      <section aria-label="Daily, weekly and monthly profit totals" className="grid gap-3 md:grid-cols-3">
        {summaryPeriods.map((period) => {
          const positive = (period.change ?? 0) >= 0;
          const ChangeIcon = positive ? ArrowUpRight : ArrowDownRight;
          return (
            <Card key={period.label} className="p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-medium text-app-muted">{period.label}</p>
                  <p className={`mt-1 text-xl font-semibold ${period.profit < 0 ? "text-red-600 dark:text-red-400" : "text-app-fg"}`}>{money(period.profit)}</p>
                </div>
                <span className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs font-semibold ${positive ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" : "bg-red-500/10 text-red-600 dark:text-red-400"}`}>
                  <ChangeIcon className="h-3.5 w-3.5" />{period.change === null ? "New" : `${Math.abs(period.change).toFixed(1)}%`}
                </span>
              </div>
              <p className="mt-2 text-[11px] text-app-muted">Revenue {money(period.revenue)} · Expenses {money(period.expenses)}</p>
              <p className="mt-1 text-[10px] text-app-muted">Net vs matching previous period</p>
            </Card>
          );
        })}
      </section>

      <section className="grid gap-4 xl:grid-cols-[1.55fr_0.85fr]" aria-label="Financial performance and profit summary">
        <Card className="min-w-0 p-4 sm:p-5">
          <div className="mb-4 flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-app-muted">Cash movement</p>
              <h2 className="mt-1 text-lg font-semibold">Revenue vs expenses</h2>
              <p className="mt-1 text-xs text-app-muted">Recorded income and expenses across the selected period</p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(["daily", "weekly", "monthly"] as const).map((view) => (
                <button key={view} type="button" onClick={() => setChartView(view)} className={`rounded-md px-2.5 py-1.5 text-xs capitalize ${chartView === view ? "bg-app-primary font-semibold text-black" : "glass text-app-muted"}`}>{view}</button>
              ))}
              {(["area", "line", "bars"] as const).map((style) => (
                <button key={style} type="button" onClick={() => setChartStyle(style)} className={`rounded-md px-2.5 py-1.5 text-xs capitalize ${chartStyle === style ? "bg-app-primary font-semibold text-black" : "glass text-app-muted"}`}>{style === "bars" ? "Bars" : style}</button>
              ))}
            </div>
          </div>
          <div className="mb-3 flex gap-2">
            <button type="button" onClick={() => setShowRevenue((value) => !value)} className={`rounded-full border px-3 py-1 text-xs ${showRevenue ? "border-emerald-600/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" : "border-app-border text-app-muted line-through"}`}>Revenue</button>
            <button type="button" onClick={() => setShowExpenses((value) => !value)} className={`rounded-full border px-3 py-1 text-xs ${showExpenses ? "border-orange-500/30 bg-orange-500/10 text-orange-700 dark:text-orange-400" : "border-app-border text-app-muted line-through"}`}>Expenses</button>
            <button type="button" onClick={() => setShowProfit((value) => !value)} className={`rounded-full border px-3 py-1 text-xs ${showProfit ? "border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-blue-400" : "border-app-border text-app-muted line-through"}`}>Net profit</button>
          </div>
          <div className="h-64 min-w-0 sm:h-72">{renderChart()}</div>
        </Card>

        <Card className={`flex flex-col justify-between border-l-4 p-4 sm:p-5 ${profit < 0 ? "border-l-red-500" : "border-l-emerald-500"}`}>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-app-muted">Bottom line</p>
            <h2 className="mt-1 text-lg font-semibold">Profit / loss</h2>
            <p className="mt-1 text-xs text-app-muted">{rangeText(selectedRange.start, selectedRange.end)}</p>
          </div>
          <div className="py-6">
            <p className="text-xs text-app-muted">Net {profit < 0 ? "loss" : "profit"}</p>
            <p className={`mt-1 break-words text-3xl font-semibold tracking-tight ${profit < 0 ? "text-red-600 dark:text-red-400" : "text-emerald-700 dark:text-emerald-400"}`}>{money(Math.abs(profit))}</p>
            <span className={`mt-2 inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${profit < 0 ? "bg-red-500/10 text-red-600 dark:text-red-400" : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"}`}>{profit < 0 ? "Needs attention" : "Positive period"}</span>
          </div>
          <div className="space-y-3 border-t border-app-border pt-4 text-sm">
            <div className="flex justify-between gap-3"><span className="text-app-muted">Revenue</span><span className="font-medium">{money(revenue)}</span></div>
            <div className="flex justify-between gap-3"><span className="text-app-muted">Expenses</span><span className="font-medium">{money(outflows)}</span></div>
            <div className="flex justify-between gap-3"><span className="text-app-muted">Profit margin</span><span className={`font-semibold ${margin < 0 ? "text-red-500" : ""}`}>{margin.toFixed(1)}%</span></div>
            <div className={`flex items-center gap-1.5 pt-1 text-xs ${percentageChange(profit, previousProfit) === null || (percentageChange(profit, previousProfit) ?? 0) >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-red-500"}`}>
              {(percentageChange(profit, previousProfit) ?? 0) >= 0 ? <ArrowUpRight className="h-4 w-4" /> : <ArrowDownRight className="h-4 w-4" />}
              {percentageChange(profit, previousProfit) === null ? "New compared with previous period" : `${Math.abs(percentageChange(profit, previousProfit) ?? 0).toFixed(1)}% compared with the previous period`}
            </div>
          </div>
        </Card>
      </section>

      <section className="grid gap-4 xl:grid-cols-2" aria-label="Income and expense categories">
        <Card className="min-w-0 p-4 sm:p-5">
          <div className="flex items-start justify-between gap-3">
            <div><p className="text-xs font-semibold uppercase tracking-wider text-app-muted">Expense mix</p><h2 className="mt-1 text-lg font-semibold">Expenses by category</h2><p className="mt-1 text-xs text-app-muted">Selected period</p></div>
            <Link href="/business-analytics" className="text-xs font-medium text-app-muted hover:text-app-fg">View insights →</Link>
          </div>
          {expenseCategoryData.length ? (
            <div className="grid items-center gap-2 sm:grid-cols-[1fr_1fr]">
              <div className="h-52 min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Tooltip formatter={(value) => money(Number(value ?? 0))} contentStyle={{ background: "var(--surface-strong)", borderColor: "var(--border)", borderRadius: 10, color: "var(--foreground)" }} />
                    <Pie data={expenseCategoryData} dataKey="value" nameKey="name" innerRadius={45} outerRadius={78} paddingAngle={3}>
                      {expenseCategoryData.map((item, index) => <Cell key={item.name} fill={categoryColors[index % categoryColors.length]} />)}
                    </Pie>
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="space-y-3">
                {expenseCategoryData.slice(0, 5).map((item, index) => (
                  <div key={item.name}>
                    <div className="flex items-center justify-between gap-3 text-xs">
                      <span className="flex min-w-0 items-center gap-2"><span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: categoryColors[index % categoryColors.length] }} /><span className="truncate">{item.name}</span></span>
                      <span className="shrink-0 font-medium">{money(item.value)}</span>
                    </div>
                    <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-black/[0.06] dark:bg-white/[0.08]"><div className="h-full rounded-full" style={{ width: `${outflows ? Math.max(2, item.value / outflows * 100) : 0}%`, backgroundColor: categoryColors[index % categoryColors.length] }} /></div>
                  </div>
                ))}
              </div>
            </div>
          ) : <EmptyChart>No data for this period.</EmptyChart>}
        </Card>

        <Card className="p-4 sm:p-5">
          <div className="flex items-start justify-between gap-3">
            <div><p className="text-xs font-semibold uppercase tracking-wider text-app-muted">Income mix</p><h2 className="mt-1 text-lg font-semibold">Top income categories</h2><p className="mt-1 text-xs text-app-muted">Selected period</p></div>
          </div>
          {incomeCategoryData.length ? <div className="mt-4 h-56 min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={incomeCategoryData} layout="vertical" margin={{ left: 8, right: 12 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" horizontal={false} />
                <XAxis type="number" stroke="var(--muted)" tick={{ fontSize: 10 }} tickFormatter={(value: number) => value >= 1000 ? `Rs ${Math.round(value / 1000)}k` : `Rs ${value}`} />
                <YAxis type="category" dataKey="name" width={104} stroke="var(--muted)" tick={{ fontSize: 10 }} />
                <Tooltip formatter={(value) => money(Number(value ?? 0))} contentStyle={{ background: "var(--surface-strong)", borderColor: "var(--border)", borderRadius: 10, color: "var(--foreground)" }} />
                <Legend />
                <Bar dataKey="value" name="Income" fill="#14866d" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div> : <EmptyChart>No data for this period.</EmptyChart>}
        </Card>
      </section>

      <Card className="p-4 sm:p-5">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-app-muted">Monthly trend</p>
          <h2 className="mt-1 text-lg font-semibold">Profit comparison</h2>
          <p className="mt-1 text-xs text-app-muted">Recorded income minus expenses by month</p>
        </div>
        {monthlyProfitData.length ? <div className="mt-4 h-56 min-w-0">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={monthlyProfitData}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
              <XAxis dataKey="month" stroke="var(--muted)" />
              <YAxis stroke="var(--muted)" tickFormatter={(value: number) => value >= 1000 || value <= -1000 ? `Rs ${Math.round(value / 1000)}k` : `Rs ${value}`} />
              <Tooltip formatter={(value) => money(Number(value ?? 0))} contentStyle={{ background: "var(--surface-strong)", borderColor: "var(--border)", borderRadius: 10, color: "var(--foreground)" }} />
              <Legend />
              <Bar dataKey="profit" name="Net profit" radius={[4, 4, 0, 0]}>
                {monthlyProfitData.map((item, index) => <Cell key={`${item.month}-${index}`} fill={item.profit >= 0 ? "#14866d" : "#df5f57"} />)}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div> : <EmptyChart>No data for this period.</EmptyChart>}
      </Card>

      <section className="grid gap-4 xl:grid-cols-2" aria-label="Recent workshop activity">
        <Card className="p-4 sm:p-5">
          <div className="mb-4 flex items-center justify-between gap-3">
            <div><p className="text-xs font-semibold uppercase tracking-wider text-app-muted">Live ledger</p><h2 className="mt-1 text-lg font-semibold">Recent transactions</h2></div>
            <Link href="/expenses" className="text-xs font-medium text-app-muted hover:text-app-fg">All transactions →</Link>
          </div>
          <div className="space-y-3">
            {recentTransactions.length ? recentTransactions.map((transaction) => (
              <div key={transaction.id} className="flex items-center gap-3 border-t border-app-border pt-3">
                <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${transaction.type === "INCOME" ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" : "bg-orange-500/10 text-orange-700 dark:text-orange-400"}`}>
                  {transaction.type === "INCOME" ? <ArrowDownRight className="h-4 w-4 rotate-180" /> : <Wallet className="h-4 w-4" />}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{transaction.description || transaction.category}</p>
                  <p className="mt-0.5 truncate text-xs text-app-muted">{transaction.category} · {transaction.date ? formatHumanDate(transaction.date) : "No date"}</p>
                </div>
                <p className={`shrink-0 text-sm font-semibold ${transaction.type === "INCOME" ? "text-emerald-700 dark:text-emerald-400" : "text-app-fg"}`}>{transaction.type === "INCOME" ? "+" : "−"}{money(transaction.amount)}</p>
              </div>
            )) : <p className="py-6 text-sm text-app-muted">No transactions recorded yet.</p>}
          </div>
        </Card>

        <Card className="p-4 sm:p-5">
          <div className="mb-4 flex items-center justify-between gap-3">
            <div><p className="text-xs font-semibold uppercase tracking-wider text-app-muted">Workshop floor</p><h2 className="mt-1 text-lg font-semibold">Recent job cards</h2></div>
            <Link href="/job-cards" className="text-xs font-medium text-app-muted hover:text-app-fg">All job cards →</Link>
          </div>
          <div className="space-y-3">
            {recentJobs.length ? recentJobs.map((job) => (
              <div key={job.id} className="flex items-center gap-3 border-t border-app-border pt-3">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-app-primary/20 text-xs font-semibold">{job.customer.split(/\s+/).map((part) => part[0]).slice(0, 2).join("") || "JC"}</span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{job.customer || job.jobNumber}</p>
                  <p className="mt-0.5 truncate text-xs text-app-muted">{job.vehicle || job.jobNumber} · {job.status.replaceAll("_", " ")}</p>
                </div>
                <div className="shrink-0 text-right">
                  <span className={`rounded-full px-2 py-1 text-[10px] font-medium ${["DELIVERED", "COMPLETED"].includes(job.status.toUpperCase()) ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" : "bg-amber-500/10 text-amber-700 dark:text-amber-400"}`}>{job.status.replaceAll("_", " ")}</span>
                  <p className="mt-1 text-[11px] text-app-muted">{job.date ? formatHumanDate(job.date) : "No date"}</p>
                </div>
              </div>
            )) : <p className="py-6 text-sm text-app-muted">No job cards recorded yet.</p>}
          </div>
        </Card>
      </section>

      <Card className="flex flex-col gap-3 border-dashed sm:flex-row sm:items-center sm:justify-between">
        <p className="max-w-3xl text-xs leading-5 text-app-muted">
          Revenue reflects recorded income only. Estimated job-card value is not collected revenue, and this overview does not calculate accounting profit or loss.
        </p>
        <Link href="/business-analytics" className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-app-muted hover:text-app-fg">Open full financial dashboard <ArrowUpRightFromSquare className="h-3.5 w-3.5" /></Link>
      </Card>
    </div>
  );
}
