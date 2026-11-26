"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from "react";
import {
  ArrowDownRight,
  ArrowUpRight,
  CalendarDays,
  Check,
  Download,
  Moon,
  Pencil,
  Plus,
  Search,
  Sun,
  Trash2,
  Upload,
  Undo2,
  X,
} from "lucide-react";
import Link from "next/link";
import {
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
import { toast } from "sonner";
import { EXPENSE_CATEGORY_GROUPS, INCOME_TYPES } from "@/lib/transaction-config";
import { formatHumanDate, money } from "@/lib/utils";
import {
  formatIstTime,
  indiaTimeInputValue,
  resolveTransactionTime,
} from "@/lib/transactions/time";

type Transaction = {
  id: string;
  type: "INCOME" | "EXPENSE";
  expense_date: string;
  transaction_time?: string;
  category: string;
  expense_type?: string;
  description: string;
  amount: number;
  payment_method?: string;
  customer?: string;
  vendor_name?: string;
  vehicle_number?: string;
  deletedAt?: string;
};

type FormFields = Omit<Transaction, "id" | "deletedAt"> & {
  customer: string;
  vendor_name: string;
  vehicle_number: string;
};

type RangePreset = "today" | "7" | "30" | "custom";
type ChartView = "daily" | "weekly" | "monthly";

const chartColors = ["#1e9b71", "#f08c46", "#5686e8", "#a176d2", "#dbb04d", "#55a9ae", "#db6e78"];
const paymentMethods = ["CASH", "UPI", "CARD", "BANK_TRANSFER"] as const;
const expenseGroups = Object.entries(EXPENSE_CATEGORY_GROUPS).flatMap(([group, categories]) =>
  categories.map((category) => ({ group, category })),
);

function indiaDate(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  return `${parts.find((part) => part.type === "year")?.value}-${parts.find((part) => part.type === "month")?.value}-${parts.find((part) => part.type === "day")?.value}`;
}

function shiftDate(value: string, days: number) {
  const date = new Date(`${value}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function displayDate(value: string) {
  return formatHumanDate(new Date(`${value.slice(0, 10)}T12:00:00Z`));
}

function normalizeRow(row: Transaction): Transaction {
  return {
    ...row,
    expense_date: String(row.expense_date).slice(0, 10),
    transaction_time: resolveTransactionTime(row.transaction_time, row.expense_date),
    amount: Number(row.amount),
  };
}

function expenseGroup(category: string) {
  return expenseGroups.find((item) => item.category === category)?.group ?? "Operations";
}

function percentChange(current: number, previous: number) {
  if (previous === 0) return current === 0 ? 0 : null;
  return ((current - previous) / Math.abs(previous)) * 100;
}

function total(rows: Transaction[], type: Transaction["type"]) {
  return rows.reduce((sum, row) => sum + (row.type === type ? row.amount : 0), 0);
}

function parseCsv(text: string) {
  const matrix: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character === '"' && quoted && text[index + 1] === '"') {
      cell += '"';
      index += 1;
    } else if (character === '"') {
      quoted = !quoted;
    } else if (character === "," && !quoted) {
      row.push(cell);
      cell = "";
    } else if ((character === "\n" || character === "\r") && !quoted) {
      if (character === "\r" && text[index + 1] === "\n") index += 1;
      row.push(cell);
      if (row.some((value) => value.trim())) matrix.push(row);
      row = [];
      cell = "";
    } else {
      cell += character;
    }
  }
  row.push(cell);
  if (row.some((value) => value.trim())) matrix.push(row);
  return matrix;
}

function csvCell(value: string | number) {
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function MetricCard({
  label,
  value,
  change,
  tone,
  periodLabel,
}: {
  label: string;
  value: string;
  change: number | null;
  tone: "green" | "red" | "neutral";
  periodLabel: string;
}) {
  const favorable = tone === "green" ? (change ?? 0) >= 0 : (change ?? 0) <= 0;
  const Icon = (change ?? 0) >= 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <article className="glass-strong min-w-0 rounded-xl p-4 sm:p-5">
      <p className="text-xs font-medium text-app-muted">{label}</p>
      <p className="mt-2 truncate text-2xl font-semibold tracking-tight sm:text-[1.7rem]">{value}</p>
      <div className="mt-3 flex items-center justify-between gap-2">
        <span className={`inline-flex items-center gap-1 text-xs font-medium ${favorable ? "text-emerald-600 dark:text-emerald-400" : "text-red-500"}`}>
          <Icon className="h-4 w-4" />
          {change === null ? "New" : `${Math.abs(change).toFixed(1)}%`}
        </span>
        <span className="truncate text-[11px] text-app-muted">vs prior {periodLabel}</span>
      </div>
    </article>
  );
}

export function BusinessAnalytics({ initialData }: { initialData: Transaction[] }) {
  const [rows, setRows] = useState(initialData.map(normalizeRow));
  const [previousInitialData, setPreviousInitialData] = useState(initialData);
  const [ready, setReady] = useState(false);
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [preset, setPreset] = useState<RangePreset>("30");
  const [customStart, setCustomStart] = useState(shiftDate(indiaDate(), -29));
  const [customEnd, setCustomEnd] = useState(indiaDate());
  const [chartView, setChartView] = useState<ChartView>("daily");
  const [selectedDate, setSelectedDate] = useState(indiaDate());
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [sortOrder, setSortOrder] = useState<"newest" | "oldest" | "amount">("newest");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [dialog, setDialog] = useState<"add" | "edit" | "delete" | "bulk" | "permanent" | null>(null);
  const [editing, setEditing] = useState<Transaction | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Transaction | null>(null);
  const [form, setForm] = useState<FormFields>({
    type: "INCOME",
    expense_date: indiaDate(),
    transaction_time: indiaTimeInputValue(),
    category: INCOME_TYPES[0],
    expense_type: "",
    description: "",
    amount: 0,
    payment_method: "CASH",
    customer: "",
    vendor_name: "",
    vehicle_number: "",
  });
  const today = indiaDate();
  if (initialData !== previousInitialData) {
    setPreviousInitialData(initialData);
    setRows(initialData.map(normalizeRow));
  }
  const activeRows = useMemo(() => rows.filter((row) => !row.deletedAt), [rows]);
  const deletedRows = useMemo(() => rows.filter((row) => row.deletedAt), [rows]);

  const refreshRows = useCallback(async () => {
    const response = await fetch("/api/transactions?includeDeleted=1&limit=5000", { cache: "no-store" });
    const payload = (await response.json()) as { data?: Transaction[]; error?: string };
    if (!response.ok) throw new Error(payload.error || "Could not load transactions.");
    setRows((payload.data ?? []).map(normalizeRow));
    setTheme(document.documentElement.classList.contains("dark") ? "dark" : "light");
    setReady(true);
  }, []);

  const upsertLocalTransaction = useCallback((row: Transaction) => {
    setRows((current) => [
      normalizeRow(row),
      ...current.filter((item) => item.id !== row.id),
    ]);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setTheme(document.documentElement.classList.contains("dark") ? "dark" : "light");
      setReady(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  const setField = <K extends keyof FormFields>(key: K, value: FormFields[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
  };

  const range = useMemo(() => {
    const end = today;
    const start = preset === "today"
      ? today
      : preset === "7"
        ? shiftDate(today, -6)
        : preset === "30"
          ? shiftDate(today, -29)
          : customStart;
    const rangeEnd = preset === "custom" ? customEnd : end;
    const days = Math.max(1, Math.round((Date.parse(`${rangeEnd}T12:00:00Z`) - Date.parse(`${start}T12:00:00Z`)) / 86400000) + 1);
    return { start, end: rangeEnd, days };
  }, [today, preset, customStart, customEnd]);
  const inRange = (row: Transaction, start: string, end: string) =>
    row.expense_date >= start && row.expense_date <= end;
  const rangeRows = useMemo(
    () => activeRows.filter((row) => inRange(row, range.start, range.end)),
    [activeRows, range.start, range.end],
  );
  const previousRows = useMemo(() => {
    const end = shiftDate(range.start, -1);
    const start = shiftDate(end, -(range.days - 1));
    return activeRows.filter((row) => inRange(row, start, end));
  }, [activeRows, range.start, range.days]);
  const revenue = total(rangeRows, "INCOME");
  const expenses = total(rangeRows, "EXPENSE");
  const profit = revenue - expenses;
  const margin = revenue > 0 ? (profit / revenue) * 100 : 0;
  const previousRevenue = total(previousRows, "INCOME");
  const previousExpenses = total(previousRows, "EXPENSE");
  const previousProfit = previousRevenue - previousExpenses;
  const previousMargin = previousRevenue > 0 ? (previousProfit / previousRevenue) * 100 : 0;
  const periodLabel = preset === "today" ? "day" : `${range.days} days`;

  const periodSummaries = useMemo(() => {
    const weekStart = shiftDate(today, -((new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7));
    const monthStart = `${today.slice(0, 7)}-01`;
    const yearStart = `${today.slice(0, 4)}-01-01`;
    return [
      { label: "Today", start: today },
      { label: "This week", start: weekStart },
      { label: "This month", start: monthStart },
      { label: "This year", start: yearStart },
    ].map(({ label, start }) => {
      const values = activeRows.filter((row) => inRange(row, start, today));
      const income = total(values, "INCOME");
      const outflow = total(values, "EXPENSE");
      return { label, income, outflow, profit: income - outflow };
    });
  }, [activeRows, today]);

  const chartData = useMemo(() => {
    const buckets = new Map<string, { label: string; revenue: number; expenses: number; profit: number; key: string }>();
    for (const row of rangeRows) {
      let key = row.expense_date;
      if (chartView === "weekly") {
        const weekday = (new Date(`${key}T12:00:00Z`).getUTCDay() + 6) % 7;
        key = shiftDate(key, -weekday);
      } else if (chartView === "monthly") {
        key = `${key.slice(0, 7)}-01`;
      }
      const entry = buckets.get(key) ?? {
        key,
        label: chartView === "monthly"
          ? new Date(`${key}T12:00:00Z`).toLocaleDateString("en-IN", { month: "short", year: "2-digit" })
          : chartView === "weekly"
            ? displayDate(key)
            : key.slice(8, 10),
        revenue: 0,
        expenses: 0,
        profit: 0,
      };
      if (row.type === "INCOME") entry.revenue += row.amount;
      else entry.expenses += row.amount;
      entry.profit = entry.revenue - entry.expenses;
      buckets.set(key, entry);
    }
    return Array.from(buckets.values()).sort((left, right) => left.key.localeCompare(right.key));
  }, [rangeRows, chartView]);
  const monthlyData = useMemo(() => {
    const buckets = new Map<string, { month: string; profit: number }>();
    for (const row of rangeRows) {
      const key = row.expense_date.slice(0, 7);
      const bucket = buckets.get(key) ?? {
        month: new Date(`${key}-15T12:00:00Z`).toLocaleDateString("en-IN", { month: "short" }),
        profit: 0,
      };
      bucket.profit += row.type === "INCOME" ? row.amount : -row.amount;
      buckets.set(key, bucket);
    }
    return Array.from(buckets.entries()).sort(([a], [b]) => a.localeCompare(b)).map(([, value]) => value);
  }, [rangeRows]);
  const categoryData = useMemo(() => {
    const totals = new Map<string, number>();
    for (const row of rangeRows) {
      if (row.type === "EXPENSE") totals.set(row.category, (totals.get(row.category) ?? 0) + row.amount);
    }
    return Array.from(totals, ([name, amount]) => ({ name, amount })).sort((a, b) => b.amount - a.amount);
  }, [rangeRows]);

  const dailyRows = useMemo(() => {
    const key = search.trim().toLowerCase();
    const filtered = activeRows.filter((row) => (
      row.expense_date === selectedDate &&
      (!key || `${row.description} ${row.category} ${row.customer ?? ""} ${row.vendor_name ?? ""}`.toLowerCase().includes(key)) &&
      (!categoryFilter || row.category === categoryFilter) &&
      (!typeFilter || row.type === typeFilter)
    ));
    return filtered.sort((a, b) => {
      if (sortOrder === "amount") return b.amount - a.amount;
      const left = `${a.expense_date} ${a.transaction_time ?? ""}`;
      const right = `${b.expense_date} ${b.transaction_time ?? ""}`;
      return sortOrder === "newest" ? right.localeCompare(left) : left.localeCompare(right);
    });
  }, [activeRows, selectedDate, search, categoryFilter, typeFilter, sortOrder]);
  const dailyIncome = total(dailyRows, "INCOME");
  const dailyExpense = total(dailyRows, "EXPENSE");
  const allCategories = Array.from(new Set(activeRows.map((row) => row.category))).sort();
  const currentSelectedIds = selectedIds.filter((id) => dailyRows.some((row) => row.id === id));

  const toggleTheme = () => {
    const next = theme === "dark" ? "light" : "dark";
    document.documentElement.classList.toggle("dark", next === "dark");
    window.localStorage.setItem("gw-theme", next);
    setTheme(next);
  };

  const openAdd = () => {
    setEditing(null);
    setForm({
      type: "INCOME",
      expense_date: selectedDate,
      transaction_time: indiaTimeInputValue(),
      category: INCOME_TYPES[0],
      expense_type: "",
      description: "",
      amount: 0,
      payment_method: "CASH",
      customer: "",
      vendor_name: "",
      vehicle_number: "",
    });
    setDialog("add");
  };

  const openEdit = (row: Transaction) => {
    setEditing(row);
    setForm({
      type: row.type,
      expense_date: row.expense_date,
      transaction_time: resolveTransactionTime(row.transaction_time, row.expense_date),
      category: row.category,
      expense_type: row.expense_type || (row.type === "EXPENSE" ? expenseGroup(row.category) : ""),
      description: row.description,
      amount: row.amount,
      payment_method: row.payment_method || "CASH",
      customer: row.customer ?? "",
      vendor_name: row.vendor_name ?? "",
      vehicle_number: row.vehicle_number ?? "",
    });
    setDialog("edit");
  };

  const submitForm = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!form.description.trim() || form.description.trim().length < 3 || !Number.isFinite(form.amount) || form.amount <= 0) {
      toast.error("Add a description and a valid amount greater than zero.");
      return;
    }
    if (form.expense_date > today) {
      toast.error("Transaction date cannot be in the future.");
      return;
    }
    if (form.type === "INCOME" && !form.customer.trim()) {
      toast.error("Add a customer name for income transactions.");
      return;
    }
    if (form.type === "EXPENSE" && expenseGroup(form.category) === "Spare Parts" && !form.vehicle_number.trim()) {
      toast.error("Add the vehicle number for spare-parts expenses.");
      return;
    }
    const payload: FormFields = {
      ...form,
      category: form.type === "INCOME" ? form.category : form.category,
      amount: Number(form.amount),
      description: form.description.trim(),
    };
    const wasEditing = Boolean(editing);
    let savedId = editing?.id;
    try {
      if (editing) {
        const response = await fetch(`/api/transactions/${editing.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...payload,
            expense_type: payload.type === "EXPENSE" ? payload.expense_type || expenseGroup(payload.category) : undefined,
          }),
        });
        const result = (await response.json()) as { error?: string };
        if (!response.ok) throw new Error(result.error || "Could not update transaction.");
      } else {
        const requestBody = payload.type === "INCOME"
          ? {
              type: "INCOME",
              income_type: payload.category,
              customer: payload.customer,
              description: payload.description,
              amount: payload.amount,
              expense_date: payload.expense_date,
              transaction_time: payload.transaction_time,
              payment_method: payload.payment_method,
              vehicle_number: payload.vehicle_number,
            }
          : {
              type: payload.expense_type || expenseGroup(payload.category),
              category: payload.category,
              description: payload.description,
              amount: payload.amount,
              expense_date: payload.expense_date,
              transaction_time: payload.transaction_time,
              payment_method: payload.payment_method,
              vehicle_number: payload.vehicle_number,
              vendor_name: payload.vendor_name,
            };
        const response = await fetch("/api/transactions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(requestBody),
        });
        const result = (await response.json()) as { error?: string; id?: string };
        if (!response.ok) throw new Error(result.error || "Could not save transaction.");
        savedId = result.id;
      }
      if (!savedId) throw new Error("The saved transaction was not returned.");
      upsertLocalTransaction({
        ...payload,
        id: savedId,
        expense_type: payload.type === "EXPENSE"
          ? payload.expense_type || expenseGroup(payload.category)
          : undefined,
      });
      setDialog(null);
      setEditing(null);
      toast.success(wasEditing ? "Transaction updated" : "Transaction added");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save transaction.");
    }
  };

  const deleteOne = async (row: Transaction) => {
    try {
      const response = await fetch(`/api/transactions/${row.id}`, { method: "DELETE" });
      const result = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(result.error || "Could not delete transaction.");
      await refreshRows();
      setSelectedIds((ids) => ids.filter((id) => id !== row.id));
      setDialog(null);
      setPendingDelete(null);
      toast("Transaction deleted", {
        duration: 8000,
        action: {
          label: "UNDO",
          onClick: () => {
            void (async () => {
              try {
                const response = await fetch(`/api/transactions/${row.id}/undo`, { method: "POST" });
                const result = (await response.json()) as { error?: string };
                if (!response.ok) throw new Error(result.error || "Could not undo deletion.");
                await refreshRows();
              } catch (error) {
                toast.error(error instanceof Error ? error.message : "Could not undo deletion.");
              }
            })();
          },
        },
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not delete transaction.");
    }
  };

  const deleteSelected = async () => {
    const targets = dailyRows.filter((row) => currentSelectedIds.includes(row.id));
    try {
      const results = await Promise.all(targets.map((row) => fetch(`/api/transactions/${row.id}`, { method: "DELETE" })));
      const failed = results.find((result) => !result.ok);
      if (failed) {
        const result = (await failed.json()) as { error?: string };
        throw new Error(result.error || "Some transactions could not be deleted.");
      }
      await refreshRows();
      setSelectedIds([]);
      setDialog(null);
      toast.success(`${targets.length} transactions deleted`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not delete selected transactions.");
      await refreshRows().catch((refreshError: unknown) => {
        toast.error(refreshError instanceof Error ? refreshError.message : "Could not refresh transactions.");
      });
    }
  };

  const restoreRow = async (row: Transaction) => {
    try {
      const response = await fetch(`/api/transactions/${row.id}/restore`, { method: "POST" });
      const result = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(result.error || "Could not restore transaction.");
      await refreshRows();
      toast.success("Transaction restored");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not restore transaction.");
    }
  };

  const permanentlyDelete = async (row: Transaction) => {
    try {
      const response = await fetch(`/api/transactions/${row.id}/permanent`, { method: "DELETE" });
      const result = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(result.error || "Could not permanently delete transaction.");
      await refreshRows();
      setPendingDelete(null);
      setDialog(null);
      toast.success("Transaction permanently deleted");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not permanently delete transaction.");
    }
  };

  const exportCsv = () => {
    const header = ["Date", "Time", "Description", "Category", "Type", "Expense Type", "Amount", "Payment Method", "Customer", "Vendor", "Vehicle Number"];
    const body = rangeRows.map((row) => [
      row.expense_date,
      row.transaction_time ?? "",
      row.description,
      row.category,
      row.type,
      row.expense_type ?? "",
      row.amount,
      row.payment_method ?? "",
      row.customer ?? "",
      row.vendor_name ?? "",
      row.vehicle_number ?? "",
    ]);
    const csv = [header, ...body].map((line) => line.map(csvCell).join(",")).join("\r\n");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    link.download = "profit-dashboard-transactions.csv";
    link.click();
    URL.revokeObjectURL(link.href);
  };

  const importCsv = async (file?: File) => {
    if (!file) return;
    try {
      const matrix = parseCsv(await file.text());
      const headers = matrix.shift()?.map((value) => value.trim().toLowerCase()) ?? [];
      const index = (name: string) => headers.indexOf(name);
      const imported: Transaction[] = matrix.map((cells, rowIndex) => {
        const value = (...names: string[]) => {
          const column = names.map(index).find((position) => position >= 0);
          return column === undefined ? "" : cells[column] ?? "";
        };
        const type = value("type").trim().toUpperCase() === "INCOME" ? "INCOME" : "EXPENSE";
        const category = value("category").trim() || (type === "INCOME" ? "Other income" : "Utilities");
        const amount = Number(value("amount"));
        const expense_type = value("expense_type", "expense type").trim() || (type === "EXPENSE" ? expenseGroup(category) : undefined);
        if (!Number.isFinite(amount) || amount <= 0) throw new Error(`Invalid amount on CSV row ${rowIndex + 2}.`);
        const expenseDate = value("date", "expense_date").slice(0, 10) || today;
        return {
          id: `import-${Date.now()}-${rowIndex}`,
          type,
          expense_date: expenseDate,
          transaction_time: value("time", "transaction_time") || indiaTimeInputValue(),
          description: value("description").trim() || "Imported transaction",
          category,
          expense_type,
          amount,
          payment_method: value("payment method", "payment_method") || "CASH",
          customer: value("customer") || "Imported customer",
          vendor_name: value("vendor", "vendor_name"),
          vehicle_number: value("vehicle number", "vehicle_number"),
        };
      });
      if (!imported.length) throw new Error("The CSV file does not contain transaction rows.");
      for (const row of imported) {
        const body = row.type === "INCOME"
          ? { type: "INCOME", income_type: row.category, customer: row.customer || "Imported customer", description: row.description, amount: row.amount, expense_date: row.expense_date, transaction_time: row.transaction_time, payment_method: row.payment_method }
          : { type: row.expense_type, category: row.category, description: row.description, amount: row.amount, expense_date: row.expense_date, transaction_time: row.transaction_time, payment_method: row.payment_method, vehicle_number: row.vehicle_number };
        const response = await fetch("/api/transactions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
        const result = (await response.json()) as { error?: string };
        if (!response.ok) throw new Error(result.error || `Could not import ${row.description}.`);
      }
      await refreshRows();
      toast.success(`${imported.length} transactions imported`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not import CSV.");
    }
  };

  const toggleSelection = (id: string) => {
    setSelectedIds((current) => current.includes(id) ? current.filter((value) => value !== id) : [...current, id]);
  };
  const selectedAll = dailyRows.length > 0 && dailyRows.every((row) => selectedIds.includes(row.id));

  if (!ready) {
    return <div className="glass-strong grid min-h-72 place-items-center rounded-xl text-sm text-app-muted">Loading profit dashboard…</div>;
  }

  return (
    <div className="space-y-6 pb-10">
      <header className="flex flex-col justify-between gap-4 xl:flex-row xl:items-end">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-app-muted">Workshop performance</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">Profit dashboard</h1>
          <p className="mt-2 max-w-2xl text-sm text-app-muted">
            Track recorded income, expenses and daily cash flow. Job estimates are not counted as revenue.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/dashboard" className="glass inline-flex h-10 items-center gap-2 rounded-lg px-3 text-sm">
            <ArrowUpRight className="h-4 w-4 rotate-[-135deg]" /> Overview dashboard
          </Link>
          <button type="button" onClick={toggleTheme} className="glass inline-flex h-10 items-center gap-2 rounded-lg px-3 text-sm" aria-label="Toggle light and dark mode">
            {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            <span className="hidden sm:inline">{theme === "dark" ? "Light" : "Dark"}</span>
          </button>
          <label className="glass inline-flex h-10 cursor-pointer items-center gap-2 rounded-lg px-3 text-sm">
            <Upload className="h-4 w-4" /> Import CSV
            <input type="file" accept=".csv,text/csv" className="sr-only" onChange={(event) => {
              void importCsv(event.target.files?.[0]);
              event.currentTarget.value = "";
            }} />
          </label>
          <button type="button" onClick={exportCsv} className="glass inline-flex h-10 items-center gap-2 rounded-lg px-3 text-sm">
            <Download className="h-4 w-4" /> Export
          </button>
          <button type="button" onClick={openAdd} className="inline-flex h-10 items-center gap-2 rounded-lg bg-app-primary px-4 text-sm font-semibold text-black">
            <Plus className="h-4 w-4" /> Add transaction
          </button>
        </div>
      </header>

      <nav className="flex gap-2 overflow-x-auto pb-1 text-sm">
        {[["summary", "Summary"], ["charts", "Charts"], ["transactions", "Transactions"], ["recently-deleted", "Recently deleted"]].map(([id, label]) => (
          <a key={id} href={`#${id}`} className="glass whitespace-nowrap rounded-full px-4 py-2 transition hover:border-app-accent">{label}</a>
        ))}
      </nav>

      <section id="summary" className="scroll-mt-5 space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="text-lg font-semibold">Profit summary</h2>
            <p className="text-xs text-app-muted">Totals and change against the previous matching period</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <CalendarDays className="h-4 w-4 text-app-muted" />
            <select className="glass h-10 rounded-lg px-3 text-sm" value={preset} onChange={(event) => setPreset(event.target.value as RangePreset)} aria-label="Date range">
              <option value="today">Today</option>
              <option value="7">Last 7 days</option>
              <option value="30">Last 30 days</option>
              <option value="custom">Custom range</option>
            </select>
            {preset === "custom" && <>
              <input aria-label="Start date" type="date" className="glass h-10 rounded-lg px-2 text-sm" value={customStart} max={customEnd} onChange={(event) => setCustomStart(event.target.value)} />
              <span className="text-app-muted">to</span>
              <input aria-label="End date" type="date" className="glass h-10 rounded-lg px-2 text-sm" value={customEnd} min={customStart} max={today} onChange={(event) => setCustomEnd(event.target.value)} />
            </>}
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <MetricCard label="Total revenue" value={money(revenue)} change={percentChange(revenue, previousRevenue)} tone="green" periodLabel={periodLabel} />
          <MetricCard label="Total expenses" value={money(expenses)} change={percentChange(expenses, previousExpenses)} tone="red" periodLabel={periodLabel} />
          <MetricCard label="Net profit" value={money(profit)} change={percentChange(profit, previousProfit)} tone="green" periodLabel={periodLabel} />
          <MetricCard label="Profit margin" value={`${margin.toFixed(1)}%`} change={percentChange(margin, previousMargin)} tone="green" periodLabel={periodLabel} />
        </div>
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          {periodSummaries.map((period) => (
            <div key={period.label} className="glass rounded-lg p-3">
              <p className="text-xs text-app-muted">{period.label}</p>
              <p className={`mt-1 text-lg font-semibold ${period.profit < 0 ? "text-red-500" : "text-emerald-600 dark:text-emerald-400"}`}>{money(period.profit)}</p>
              <p className="mt-1 text-[11px] text-app-muted">Net · Revenue {money(period.income)} · Expenses {money(period.outflow)}</p>
            </div>
          ))}
        </div>
      </section>

      <section id="charts" className="scroll-mt-5 space-y-3">
        <div>
          <h2 className="text-lg font-semibold">Graphs</h2>
          <p className="text-xs text-app-muted">{displayDate(range.start)} – {displayDate(range.end)}</p>
        </div>
        <div className="grid gap-4 xl:grid-cols-[1.4fr_0.8fr]">
          <article className="glass-strong min-w-0 rounded-xl p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div><h3 className="font-semibold">Revenue vs expenses vs profit</h3><p className="mt-1 text-xs text-app-muted">Recorded transactions over time</p></div>
              <div className="flex rounded-lg border border-app-border p-1">
                {(["daily", "weekly", "monthly"] as const).map((view) => (
                  <button type="button" key={view} onClick={() => setChartView(view)} className={`rounded-md px-2.5 py-1.5 text-xs capitalize ${chartView === view ? "bg-app-primary font-semibold text-black" : "text-app-muted"}`}>{view}</button>
                ))}
              </div>
            </div>
            <div className="mt-4 h-72 min-w-0">
              {chartData.length ? <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                  <XAxis dataKey="label" stroke="var(--muted)" tick={{ fontSize: 11 }} />
                  <YAxis stroke="var(--muted)" tick={{ fontSize: 10 }} tickFormatter={(value: number) => value >= 1000 ? `₹${Math.round(value / 1000)}k` : `₹${value}`} width={58} />
                  <Tooltip formatter={(value) => money(Number(value ?? 0))} contentStyle={{ background: "var(--surface-strong)", borderColor: "var(--border)", borderRadius: 10, color: "var(--foreground)" }} />
                  <Legend />
                  <Line type="monotone" dataKey="revenue" name="Revenue" stroke="#1e9b71" strokeWidth={2.5} dot={false} />
                  <Line type="monotone" dataKey="expenses" name="Expenses" stroke="#f08c46" strokeWidth={2.5} dot={false} />
                  <Line type="monotone" dataKey="profit" name="Profit" stroke="#5686e8" strokeWidth={2.5} dot={false} />
                </LineChart>
              </ResponsiveContainer> : <p className="grid h-full place-items-center text-sm text-app-muted">No transactions in this date range.</p>}
            </div>
          </article>
          <article className="glass-strong min-w-0 rounded-xl p-4 sm:p-5">
            <h3 className="font-semibold">Expense breakdown</h3>
            <p className="mt-1 text-xs text-app-muted">By category for the selected range</p>
            <div className="mt-3 h-64 min-w-0">
              {categoryData.length ? <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={categoryData} dataKey="amount" nameKey="name" innerRadius={56} outerRadius={94} paddingAngle={2}>
                    {categoryData.map((item, index) => <Cell key={item.name} fill={chartColors[index % chartColors.length]} />)}
                  </Pie>
                  <Tooltip formatter={(value) => money(Number(value ?? 0))} contentStyle={{ background: "var(--surface-strong)", borderColor: "var(--border)", borderRadius: 10, color: "var(--foreground)" }} />
                  <Legend verticalAlign="bottom" height={42} />
                </PieChart>
              </ResponsiveContainer> : <p className="grid h-full place-items-center text-sm text-app-muted">No expenses in this date range.</p>}
            </div>
          </article>
        </div>
        <article className="glass-strong rounded-xl p-4 sm:p-5">
          <h3 className="font-semibold">Monthly profit comparison</h3>
          <p className="mt-1 text-xs text-app-muted">Net recorded income less expenses by month in the selected range</p>
          <div className="mt-3 h-56 min-w-0">
            {monthlyData.length ? <ResponsiveContainer width="100%" height="100%">
              <BarChart data={monthlyData}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                <XAxis dataKey="month" stroke="var(--muted)" />
                <YAxis stroke="var(--muted)" tickFormatter={(value: number) => `₹${Math.round(value / 1000)}k`} />
                <Tooltip formatter={(value) => money(Number(value ?? 0))} contentStyle={{ background: "var(--surface-strong)", borderColor: "var(--border)", borderRadius: 10, color: "var(--foreground)" }} />
                <Bar dataKey="profit" name="Net profit" radius={[5, 5, 0, 0]}>
                  {monthlyData.map((item, index) => <Cell key={`${item.month}-${index}`} fill={item.profit >= 0 ? "#1e9b71" : "#df5f57"} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer> : <p className="grid h-full place-items-center text-sm text-app-muted">No transactions in this date range.</p>}
          </div>
        </article>
      </section>

      <section id="transactions" className="scroll-mt-5 space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div><h2 className="text-lg font-semibold">Day-by-day transaction checker</h2><p className="text-xs text-app-muted">Review, filter and manage any day’s transactions</p></div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => setSelectedDate((date) => shiftDate(date, -1))} className="glass h-10 rounded-lg px-3 text-sm">← Previous day</button>
            <input type="date" max={today} aria-label="Selected day" value={selectedDate} onChange={(event) => setSelectedDate(event.target.value)} className="glass h-10 rounded-lg px-3 text-sm" />
            <button type="button" disabled={selectedDate >= today} onClick={() => setSelectedDate((date) => shiftDate(date, 1))} className="glass h-10 rounded-lg px-3 text-sm disabled:opacity-40">Next day →</button>
          </div>
        </div>
        <div className={`glass-strong rounded-xl border-l-4 p-4 ${dailyIncome - dailyExpense < 0 ? "border-l-red-500" : "border-l-emerald-500"}`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div><p className="text-xs text-app-muted">{displayDate(selectedDate)} · Daily net</p><p className={`mt-1 text-2xl font-semibold ${dailyIncome - dailyExpense < 0 ? "text-red-500" : "text-emerald-600 dark:text-emerald-400"}`}>{money(dailyIncome - dailyExpense)}</p></div>
            <div className="flex gap-5 text-sm"><div><p className="text-xs text-app-muted">Income</p><p className="font-semibold text-emerald-600 dark:text-emerald-400">{money(dailyIncome)}</p></div><div><p className="text-xs text-app-muted">Expenses</p><p className="font-semibold text-orange-500">{money(dailyExpense)}</p></div></div>
          </div>
        </div>
        <article className="glass-strong overflow-hidden rounded-xl">
          <div className="flex flex-col gap-3 border-b border-app-border p-4 xl:flex-row xl:items-center xl:justify-between">
            <div className="flex flex-1 flex-wrap gap-2">
              <label className="glass flex h-10 min-w-48 flex-1 items-center gap-2 rounded-lg px-3">
                <Search className="h-4 w-4 text-app-muted" />
                <input aria-label="Search transactions" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search description or category" className="w-full bg-transparent text-sm outline-none" />
              </label>
              <select aria-label="Filter by category" value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)} className="glass h-10 rounded-lg px-3 text-sm">
                <option value="">All categories</option>{allCategories.map((category) => <option key={category}>{category}</option>)}
              </select>
              <select aria-label="Filter by type" value={typeFilter} onChange={(event) => setTypeFilter(event.target.value)} className="glass h-10 rounded-lg px-3 text-sm">
                <option value="">All types</option><option value="INCOME">Income</option><option value="EXPENSE">Expense</option>
              </select>
              <select aria-label="Sort transactions" value={sortOrder} onChange={(event) => setSortOrder(event.target.value as typeof sortOrder)} className="glass h-10 rounded-lg px-3 text-sm">
                <option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="amount">Highest amount</option>
              </select>
            </div>
            <div className="flex items-center gap-2">
              {currentSelectedIds.length > 0 && <button type="button" onClick={() => setDialog("bulk")} className="inline-flex h-10 items-center gap-2 rounded-lg bg-red-500 px-3 text-sm font-medium text-white"><Trash2 className="h-4 w-4" />Delete selected ({currentSelectedIds.length})</button>}
              <button type="button" onClick={openAdd} className="glass inline-flex h-10 items-center gap-2 rounded-lg px-3 text-sm"><Plus className="h-4 w-4" />Add</button>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] border-collapse text-left text-sm">
              <thead className="bg-black/[0.025] text-xs text-app-muted dark:bg-white/[0.025]">
                <tr>
                  <th className="px-4 py-3"><input type="checkbox" aria-label="Select all transactions" checked={selectedAll} onChange={() => {
                    if (selectedAll) {
                      setSelectedIds((ids) => ids.filter((id) => !dailyRows.some((row) => row.id === id)));
                    } else {
                      setSelectedIds((ids) => Array.from(new Set([...ids, ...dailyRows.map((row) => row.id)])));
                    }
                  }} /></th>
                  <th className="px-4 py-3">Time</th><th className="px-4 py-3">Description</th><th className="px-4 py-3">Category</th><th className="px-4 py-3">Type</th><th className="px-4 py-3">Amount</th><th className="px-4 py-3">Payment method</th><th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-app-border">
                {dailyRows.map((row) => (
                  <tr key={row.id} className="hover:bg-black/[0.02] dark:hover:bg-white/[0.02]">
                    <td className="px-4 py-3"><input type="checkbox" aria-label={`Select ${row.description}`} checked={selectedIds.includes(row.id)} onChange={() => toggleSelection(row.id)} /></td>
                    <td className="px-4 py-3 text-app-muted">{formatIstTime(row.transaction_time, row.expense_date)}</td>
                    <td className="max-w-64 truncate px-4 py-3 font-medium" title={row.description}>{row.description}</td>
                    <td className="px-4 py-3">{row.category}</td>
                    <td className="px-4 py-3"><span className={`rounded-full px-2 py-1 text-xs font-medium ${row.type === "INCOME" ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" : "bg-orange-500/10 text-orange-700 dark:text-orange-400"}`}>{row.type === "INCOME" ? "Income" : "Expense"}</span></td>
                    <td className={`px-4 py-3 font-semibold ${row.type === "INCOME" ? "text-emerald-600 dark:text-emerald-400" : "text-app-fg"}`}>{row.type === "INCOME" ? "+" : "−"}{money(row.amount)}</td>
                    <td className="px-4 py-3 text-app-muted">{(row.payment_method ?? "CASH").replace("_", " ")}</td>
                    <td className="px-4 py-3"><div className="flex justify-end gap-1">
                      <button type="button" onClick={() => openEdit(row)} className="rounded-md p-2 text-app-muted hover:bg-black/5 hover:text-app-fg dark:hover:bg-white/10" aria-label={`Edit ${row.description}`}><Pencil className="h-4 w-4" /></button>
                      <button type="button" onClick={() => { setPendingDelete(row); setDialog("delete"); }} className="rounded-md p-2 text-app-muted hover:bg-red-500/10 hover:text-red-500" aria-label={`Delete ${row.description}`}><Trash2 className="h-4 w-4" /></button>
                    </div></td>
                  </tr>
                ))}
                {!dailyRows.length && <tr><td colSpan={8} className="px-4 py-14 text-center"><div className="mx-auto grid h-11 w-11 place-items-center rounded-full bg-black/5 dark:bg-white/5"><CalendarDays className="h-5 w-5 text-app-muted" /></div><p className="mt-3 font-medium">No transactions for this day</p><p className="mt-1 text-xs text-app-muted">Try another date or add a transaction.</p><button type="button" onClick={openAdd} className="mt-4 inline-flex items-center gap-2 rounded-lg bg-app-primary px-3 py-2 text-xs font-semibold text-black"><Plus className="h-4 w-4" />Add transaction</button></td></tr>}
              </tbody>
              {dailyRows.length > 0 && <tfoot className="border-t border-app-border bg-black/[0.025] dark:bg-white/[0.025]"><tr><td colSpan={3} className="px-4 py-3 font-semibold">Daily totals</td><td colSpan={2} className="px-4 py-3 text-right text-xs text-app-muted">Income {money(dailyIncome)} · Expenses {money(dailyExpense)}</td><td className={`px-4 py-3 font-semibold ${dailyIncome - dailyExpense < 0 ? "text-red-500" : "text-emerald-600 dark:text-emerald-400"}`}>{money(dailyIncome - dailyExpense)}</td><td colSpan={2} className="px-4 py-3 text-xs text-app-muted">Net profit</td></tr></tfoot>}
            </table>
          </div>
        </article>
      </section>

      <section id="recently-deleted" className="scroll-mt-5 space-y-3">
        <div><h2 className="text-lg font-semibold">Recently deleted</h2><p className="text-xs text-app-muted">Restore removed transactions or permanently delete them</p></div>
        <article className="glass-strong overflow-hidden rounded-xl">
          {deletedRows.length ? <div className="overflow-x-auto"><table className="w-full min-w-[680px] text-left text-sm">
            <thead className="border-b border-app-border text-xs text-app-muted"><tr><th className="px-4 py-3">Date</th><th className="px-4 py-3">Description</th><th className="px-4 py-3">Category</th><th className="px-4 py-3">Amount</th><th className="px-4 py-3 text-right">Actions</th></tr></thead>
            <tbody className="divide-y divide-app-border">{deletedRows.map((row) => <tr key={row.id}>
              <td className="px-4 py-3">{displayDate(row.expense_date)}</td><td className="px-4 py-3 font-medium">{row.description}</td><td className="px-4 py-3">{row.category}</td><td className="px-4 py-3">{money(row.amount)}</td>
              <td className="px-4 py-3"><div className="flex justify-end gap-2"><button type="button" onClick={() => void restoreRow(row)} className="inline-flex items-center gap-1 rounded-lg px-3 py-2 text-xs font-medium text-emerald-700 hover:bg-emerald-500/10 dark:text-emerald-400"><Undo2 className="h-4 w-4" />Restore</button><button type="button" onClick={() => { setPendingDelete(row); setDialog("permanent"); }} className="inline-flex items-center gap-1 rounded-lg px-3 py-2 text-xs font-medium text-red-500 hover:bg-red-500/10"><Trash2 className="h-4 w-4" />Delete forever</button></div></td>
            </tr>)}</tbody>
          </table></div> : <p className="p-8 text-center text-sm text-app-muted">Your recently deleted transactions will appear here.</p>}
        </article>
      </section>

      {dialog && <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-black/50 p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) { setDialog(null); setPendingDelete(null); } }}>
        {dialog === "add" || dialog === "edit" ? <form onSubmit={(event) => void submitForm(event)} className="glass-strong my-6 w-full max-w-xl rounded-2xl p-5 shadow-2xl sm:p-6" role="dialog" aria-modal="true" aria-labelledby="transaction-form-title">
          <div className="mb-5 flex items-start justify-between"><div><h2 id="transaction-form-title" className="text-xl font-semibold">{editing ? "Edit transaction" : "Add transaction"}</h2><p className="mt-1 text-xs text-app-muted">Complete the details below</p></div><button type="button" onClick={() => setDialog(null)} aria-label="Close form" className="rounded-lg p-2 hover:bg-black/5 dark:hover:bg-white/10"><X className="h-5 w-5" /></button></div>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="grid gap-1.5 text-xs font-medium text-app-muted">Type<select required value={form.type} onChange={(event) => {
              const type = event.target.value as FormFields["type"];
              setForm((current) => ({ ...current, type, category: type === "INCOME" ? INCOME_TYPES[0] : expenseGroups[0].category, expense_type: type === "EXPENSE" ? expenseGroups[0].group : "" }));
            }} className="glass h-10 rounded-lg px-3 text-sm text-app-fg"><option value="INCOME">Income</option><option value="EXPENSE">Expense</option></select></label>
            <label className="grid gap-1.5 text-xs font-medium text-app-muted">Category<select required value={form.category} onChange={(event) => setForm((current) => ({ ...current, category: event.target.value, expense_type: current.type === "EXPENSE" ? expenseGroup(event.target.value) : "" }))} className="glass h-10 rounded-lg px-3 text-sm text-app-fg">
              {form.type === "INCOME" ? INCOME_TYPES.map((category) => <option key={category}>{category}</option>) : expenseGroups.map((item) => <option key={item.category} value={item.category}>{item.category} · {item.group}</option>)}
            </select></label>
            <label className="grid gap-1.5 text-xs font-medium text-app-muted">Date<input required type="date" max={today} value={form.expense_date} onChange={(event) => setField("expense_date", event.target.value)} className="glass h-10 rounded-lg px-3 text-sm text-app-fg" /></label>
            <label className="grid gap-1.5 text-xs font-medium text-app-muted">Time<input required type="time" value={form.transaction_time ?? indiaTimeInputValue()} onChange={(event) => setField("transaction_time", event.target.value)} className="glass h-10 rounded-lg px-3 text-sm text-app-fg" /></label>
            <label className="grid gap-1.5 text-xs font-medium text-app-muted sm:col-span-2">Description<input required minLength={3} maxLength={200} value={form.description} onChange={(event) => setField("description", event.target.value)} placeholder="e.g. Engine service and filter replacement" className="glass h-10 rounded-lg px-3 text-sm text-app-fg" /></label>
            <label className="grid gap-1.5 text-xs font-medium text-app-muted">Amount (₹)<input required type="number" min="0.01" max="1000000" step="0.01" value={form.amount || ""} onChange={(event) => setField("amount", Number(event.target.value))} placeholder="0.00" className="glass h-10 rounded-lg px-3 text-sm text-app-fg" /></label>
            <label className="grid gap-1.5 text-xs font-medium text-app-muted">Payment method<select value={form.payment_method} onChange={(event) => setField("payment_method", event.target.value)} className="glass h-10 rounded-lg px-3 text-sm text-app-fg">{paymentMethods.map((method) => <option key={method} value={method}>{method.replace("_", " ")}</option>)}</select></label>
            {form.type === "INCOME" ? <label className="grid gap-1.5 text-xs font-medium text-app-muted">Customer name<input required value={form.customer} onChange={(event) => setField("customer", event.target.value)} className="glass h-10 rounded-lg px-3 text-sm text-app-fg" /></label> : <label className="grid gap-1.5 text-xs font-medium text-app-muted">Vendor (optional)<input value={form.vendor_name} onChange={(event) => setField("vendor_name", event.target.value)} className="glass h-10 rounded-lg px-3 text-sm text-app-fg" /></label>}
            {(form.type === "INCOME" && form.category === "Service payment") || (form.type === "EXPENSE" && expenseGroup(form.category) === "Spare Parts") ? <label className="grid gap-1.5 text-xs font-medium text-app-muted">Vehicle registration<input value={form.vehicle_number} onChange={(event) => setField("vehicle_number", event.target.value)} placeholder="e.g. MH-12-AB-1234" className="glass h-10 rounded-lg px-3 text-sm text-app-fg" /></label> : null}
          </div>
          <div className="mt-6 flex justify-end gap-2"><button type="button" onClick={() => setDialog(null)} className="glass h-10 rounded-lg px-4 text-sm">Cancel</button><button type="submit" className="inline-flex h-10 items-center gap-2 rounded-lg bg-app-primary px-4 text-sm font-semibold text-black"><Check className="h-4 w-4" />{editing ? "Save changes" : "Add transaction"}</button></div>
        </form> : <div className="glass-strong w-full max-w-md rounded-2xl p-5 shadow-2xl" role="alertdialog" aria-modal="true">
          <h2 className="text-lg font-semibold">{dialog === "delete" ? "Delete transaction?" : dialog === "bulk" ? "Delete selected transactions?" : "Permanently delete?"}</h2>
          <p className="mt-3 text-sm text-app-muted">
            {dialog === "delete" && pendingDelete ? <>Delete this transaction? <strong className="text-app-fg">{money(pendingDelete.amount)} - {pendingDelete.description} - {displayDate(pendingDelete.expense_date)}</strong>. This cannot be undone.</> : dialog === "bulk" ? `Delete ${currentSelectedIds.length} selected transaction${currentSelectedIds.length === 1 ? "" : "s"}? They can be restored from Recently deleted.` : <>Permanently delete <strong className="text-app-fg">{pendingDelete?.description}</strong>? This cannot be undone.</>}
          </p>
          <div className="mt-6 flex justify-end gap-2"><button type="button" onClick={() => { setDialog(null); setPendingDelete(null); }} className="glass h-10 rounded-lg px-4 text-sm">Cancel</button><button type="button" onClick={() => {
            if (dialog === "delete" && pendingDelete) void deleteOne(pendingDelete);
            else if (dialog === "bulk") void deleteSelected();
            else if (dialog === "permanent" && pendingDelete) void permanentlyDelete(pendingDelete);
          }} className="h-10 rounded-lg bg-red-500 px-4 text-sm font-semibold text-white">{dialog === "bulk" ? `Delete ${currentSelectedIds.length}` : dialog === "permanent" ? "Delete forever" : "Delete"}</button></div>
        </div>}
      </div>}
    </div>
  );
}
