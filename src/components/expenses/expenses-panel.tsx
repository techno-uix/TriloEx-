"use client";

import { openDB } from "idb";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { useSearchParams } from "next/navigation";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { toast } from "sonner";
import { Filter, Pencil, Plus, RotateCcw, Trash2, X } from "lucide-react";
import { EXPENSE_CATEGORY_GROUPS, EXPENSE_TYPES, INCOME_TYPES, formatCategory, hasValidMoneyPrecision, isValidCustomerName, isValidTransactionDate, normalizeVehicleRegistration, stripHtml } from "@/lib/transaction-config";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { formatHumanDate, money } from "@/lib/utils";
import { can, type UserPermissions } from "@/lib/permissions";
import { SuggestInput } from "@/components/transactions/suggest-input";
import {
  CalendarView,
  CategoryRankList,
  DailyList,
  DailyStatsChart,
  PeriodNavigator,
  PeriodSummary,
  PeriodTabs,
  MonthlyTotals,
  StatsDonut,
  StatsTypeToggle,
  SummaryStrip,
  TopCategoriesChart,
  type MoneyTransaction,
} from "@/components/transactions/mobile-money-manager";
import {
  getPeriodBounds,
  indiaDateKey,
  readPeriodFromSearch,
  type PeriodKind,
} from "@/lib/transactions/period";
import { buildJobPayment, calculateJobCardTotal } from "@/lib/job-cards/job-order";
import { normalizeVehicleNumber } from "@/lib/vehicle-number";
import { indiaTimeInputValue, istDateTimeIso, istTimeFromIso } from "@/lib/transactions/time";

const expenseFormSchema = z.object({
  type: z.enum(EXPENSE_TYPES),
  category: z.string(),
  vehicle_number: z.string(),
  description: z.string().transform(stripHtml).pipe(z.string().min(3).max(200)),
  amount: z.number().gt(0).max(1_000_000).refine(hasValidMoneyPrecision, "Maximum 2 decimal places."),
  expense_date: z.string().refine(isValidTransactionDate, "Date cannot be in the future."),
  transaction_time: z.string().optional(),
  payment_method: z.enum(["CASH", "UPI", "CARD", "BANK_TRANSFER"]).optional().default("CASH"),
  vendor_name: z.string().trim().max(100).optional().default(""),
}).superRefine((value, context) => {
  const categories = EXPENSE_CATEGORY_GROUPS[value.type] as readonly string[];
  if (value.category && !categories.includes(value.category)) {
    context.addIssue({ code: "custom", path: ["category"], message: "Choose a category for this type." });
  }
  const vehicle = value.vehicle_number.trim()
    ? normalizeVehicleRegistration(value.vehicle_number)
    : "";
  if (value.type === "Spare Parts" && !vehicle) {
    context.addIssue({ code: "custom", path: ["vehicle_number"], message: "Required for spare parts." });
  } 
});

const incomeFormSchema = z.object({
  income_type: z.enum(INCOME_TYPES),
  customer: z.string().trim().min(2).max(80).refine(isValidCustomerName, "Use letters, spaces, periods, apostrophes, or hyphens only."),
  description: z.string().transform(stripHtml).pipe(z.string().min(3).max(200)),
  amount: z.number().gt(0).max(1_000_000).refine(hasValidMoneyPrecision, "Maximum 2 decimal places."),
  expense_date: z.string().refine(isValidTransactionDate, "Date cannot be in the future."),
  transaction_time: z.string().optional(),
  payment_method: z.enum(["CASH", "UPI", "CARD", "BANK_TRANSFER"]).optional().default("CASH"),
  reference: z.string().trim().max(30).refine((value) => !value || /^[A-Za-z0-9-]{3,30}$/.test(value), "Use 3–30 letters, numbers, or hyphens."),
  vehicle_number: z.string(),
}).superRefine((value, context) => {
  const vehicle = value.vehicle_number.trim()
    ? normalizeVehicleRegistration(value.vehicle_number)
    : "";
  if (value.income_type === "Service payment" && !vehicle) {
    context.addIssue({ code: "custom", path: ["vehicle_number"], message: "Required for service payments." });
  }
});

type ExpenseForm = z.input<typeof expenseFormSchema>;
type IncomeForm = z.input<typeof incomeFormSchema>;
type ExpenseRow = {
  id: string;
  type: "EXPENSE" | "INCOME";
  expense_date: string;
  category: string;
  expense_type?: string;
  description: string;
  vendor_name?: string;
  customer?: string;
  vehicle_number?: string;
  vehicle_number_key?: string;
  amount: number;
  payment_method?: string;
  transaction_time?: string;
  reference?: string;
  notes?: string;
  bill_path?: string;
  deletedAt?: string;
  created_by?: string;
};
type TransactionCursor = { date: string; id: string };

let dbPromise: ReturnType<typeof openDB> | undefined;

function getExpenseDb() {
  if (typeof indexedDB === "undefined") throw new Error("Offline storage is unavailable.");
  dbPromise ??= openDB("gw-offline", 1, {
    upgrade(db) {
      if (!db.objectStoreNames.contains("expenseQueue")) {
        db.createObjectStore("expenseQueue", { keyPath: "id", autoIncrement: true });
      }
    },
  });
  return dbPromise;
}

async function queueOfflineExpense(payload: ExpenseForm) {
  const db = await getExpenseDb();
  await db.add("expenseQueue", { ...payload, amount: payload.amount });
}

async function syncOfflineExpenses() {
  const db = await getExpenseDb();
  const tx = db.transaction("expenseQueue", "readwrite");
  const store = tx.objectStore("expenseQueue");
  const all = await store.getAll();
  let synced = 0;
  for (const row of all) {
    const response = await fetch("/api/transactions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(row),
    });
    if (response.ok) {
      await store.delete(row.id);
      synced += 1;
    }
  }
  await tx.done;
  return synced;
}

function localDateInputValue() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  return `${parts.find((part) => part.type === "year")?.value}-${parts.find((part) => part.type === "month")?.value}-${parts.find((part) => part.type === "day")?.value}`;
}

function localDateInputValueFor(date: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  return `${parts.find((part) => part.type === "year")?.value}-${parts.find((part) => part.type === "month")?.value}-${parts.find((part) => part.type === "day")?.value}`;
}

function displayDate(value: string) {
  const parsed = new Date(`${value.slice(0, 10)}T06:30:00Z`);
  return Number.isNaN(parsed.getTime())
    ? value
    : new Intl.DateTimeFormat("en-GB", {
        timeZone: "Asia/Kolkata",
        day: "2-digit",
        month: "short",
        year: "numeric",
      }).format(parsed);
}

function fieldError(message?: string) {
  return message ? <p className="text-xs text-red-500" role="alert">{message}</p> : null;
}

export function ExpensesPanel({
  initialData,
  role,
  permissions,
  initialLoadError = "",
  initialSearch = "",
  initialTab = "transactions",
  initialHasMore = false,
  initialCursor = null,
}: {
  initialData: ExpenseRow[];
  role: "MASTER" | "USER";
  permissions: UserPermissions;
  initialLoadError?: string;
  initialSearch?: string;
  initialTab?: "transactions" | "stats" | "more";
  initialHasMore?: boolean;
  initialCursor?: TransactionCursor | null;
}) {
  const searchParams = useSearchParams();
  const [rows, setRows] = useState(initialData);
  const [previousInitialData, setPreviousInitialData] = useState(initialData);
  const [hasMore, setHasMore] = useState(initialHasMore);
  const [nextCursor, setNextCursor] = useState(initialCursor);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadingData, setLoadingData] = useState(false);
  const [loadError, setLoadError] = useState(initialLoadError);
  const [balanceError, setBalanceError] = useState("");
  const [balance, setBalance] = useState<{ opening: number; closing: number } | null>(null);
  const [mobileTab, setMobileTab] = useState<"transactions" | "stats" | "more">(initialTab);
  const [mobileView, setMobileView] = useState<"daily" | "calendar" | "monthly" | "summary">("daily");
  const [statsType, setStatsType] = useState<"INCOME" | "EXPENSE">("EXPENSE");
  const [period, setPeriod] = useState<PeriodKind>("month");
  const [selectedDay, setSelectedDay] = useState(indiaDateKey());
  const [selectedMonth, setSelectedMonth] = useState(indiaDateKey().slice(0, 7));
  const [customStart, setCustomStart] = useState(indiaDateKey());
  const [customEnd, setCustomEnd] = useState(indiaDateKey());
  const [periodReady, setPeriodReady] = useState(false);
  const [mobileCategory, setMobileCategory] = useState("");
  const [search, setSearch] = useState(initialSearch);
  const [category, setCategory] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [view, setView] = useState<"transactions" | "daily" | "deleted">("transactions");
  const [dailyDate, setDailyDate] = useState(localDateInputValue());
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [confirm, setConfirm] = useState<
    | { kind: "delete"; row: ExpenseRow }
    | { kind: "permanent"; row: ExpenseRow }
    | { kind: "bulk" }
    | null
  >(null);
  const [dialog, setDialog] = useState<"EXPENSE" | "INCOME" | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [bill, setBill] = useState<File | null>(null);
  const [billError, setBillError] = useState("");
  const [saving, setSaving] = useState(false);
  const [quickType, setQuickType] = useState<"INCOME" | "EXPENSE">("EXPENSE");
  const [quickAmount, setQuickAmount] = useState("");
  const [quickCategory, setQuickCategory] = useState("");
  const [quickDate, setQuickDate] = useState(localDateInputValue());
  const [quickDescription, setQuickDescription] = useState("");
  const [quickCustomer, setQuickCustomer] = useState("");
  const [quickVehicle, setQuickVehicle] = useState("");
  const [quickSheetOpen, setQuickSheetOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [quickErrors, setQuickErrors] = useState<Record<string, string>>({});
  const quickAmountRef = useRef<HTMLInputElement>(null);
  const canAddExpense = can({ role, permissions }, "addExpense");
  const canAddIncome = can({ role, permissions }, "addIncome");
  const canExport = can({ role, permissions }, "exportCsv");
  const canDelete = can({ role, permissions }, "deleteOwnTransactions");
  const selectionEnabled = view !== "deleted" && canDelete;
  const expenseForm = useForm<ExpenseForm>({
    resolver: zodResolver(expenseFormSchema),
    defaultValues: {
      type: "Workshop",
      category: "",
      vehicle_number: "",
      description: "",
      amount: undefined,
      expense_date: localDateInputValue(),
      transaction_time: indiaTimeInputValue(),
      payment_method: "CASH",
      vendor_name: "",
    },
  });
  const incomeForm = useForm<IncomeForm>({
    resolver: zodResolver(incomeFormSchema),
    defaultValues: {
      income_type: "Service payment",
      customer: "",
      description: "",
      amount: undefined,
      expense_date: localDateInputValue(),
      reference: "",
      vehicle_number: "",
      transaction_time: indiaTimeInputValue(),
      payment_method: "CASH",
    },
  });

  if (initialData !== previousInitialData) {
    setPreviousInitialData(initialData);
    setRows(initialData);
    setHasMore(initialHasMore);
    setNextCursor(initialCursor);
    setLoadError(initialLoadError);
    setLoadingData(false);
  }

  useEffect(() => {
    const readLocation = () => {
      const state = readPeriodFromSearch(window.location.search);
      const tab = new URLSearchParams(window.location.search).get("tab");
      setPeriod(state.period);
      setSelectedMonth(state.month);
      setSelectedDay(state.day);
      setCustomStart(state.customStart);
      setCustomEnd(state.customEnd);
      setMobileTab(tab === "stats" || tab === "more" ? tab : "transactions");
      setPeriodReady(true);
    };
    readLocation();
    window.addEventListener("popstate", readLocation);
    return () => window.removeEventListener("popstate", readLocation);
  }, []);

  useEffect(() => {
    if (!quickSheetOpen) return;
    const timer = window.setTimeout(() => quickAmountRef.current?.focus(), 0);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setQuickSheetOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [quickSheetOpen]);

  useEffect(() => {
    if (!periodReady) return;
    const params = new URLSearchParams(window.location.search);
    params.set("month", selectedMonth);
    params.set("period", period);
    params.set("date", selectedDay);
    if (period === "custom") {
      params.set("start", customStart);
      params.set("end", customEnd);
    } else {
      params.delete("start");
      params.delete("end");
    }
    const query = params.toString();
    const nextUrl = `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`;
    if (`${window.location.pathname}${window.location.search}${window.location.hash}` !== nextUrl) {
      window.history.pushState(null, "", nextUrl);
    }
  }, [period, selectedMonth, selectedDay, customStart, customEnd, periodReady]);
  const selectedExpenseType = useWatch({ control: expenseForm.control, name: "type" });
  const selectedExpenseCategory = useWatch({ control: expenseForm.control, name: "category" });
  const filteredRows = useMemo(() => {
    const key = search.toLowerCase();
    const vehicleKey = normalizeVehicleNumber(search);
    return rows.filter((row) => {
      if (view === "deleted" ? !row.deletedAt : Boolean(row.deletedAt)) return false;
      const bySearch =
        row.description.toLowerCase().includes(key) ||
        (row.vendor_name ?? row.customer ?? "").toLowerCase().includes(key) ||
        (row.vehicle_number ?? "").toLowerCase().includes(key) ||
        (vehicleKey.length >= 2 && normalizeVehicleNumber(row.vehicle_number ?? "").includes(vehicleKey));
      return bySearch &&
        (!category || row.category === category) &&
        (!typeFilter || row.type === typeFilter) &&
        (view !== "daily" || row.expense_date.slice(0, 10) === dailyDate);
    });
  }, [rows, search, category, typeFilter, view, dailyDate]);
  const activeFilteredRows = useMemo(() => rows.filter((row) => {
    const key = search.toLowerCase();
    const vehicleKey = normalizeVehicleNumber(search);
    return !row.deletedAt &&
      (`${row.description} ${row.category} ${row.customer ?? ""} ${row.vendor_name ?? ""} ${row.vehicle_number ?? ""}`.toLowerCase().includes(key) ||
       (vehicleKey.length >= 2 && normalizeVehicleNumber(row.vehicle_number ?? "").includes(vehicleKey))) &&
      (!category || row.category === category) &&
      (!typeFilter || row.type === typeFilter);
  }), [rows, search, category, typeFilter]);
  const { dailyDates, allDailyIncome, allDailyExpense } = useMemo(() => {
    const [year, month] = dailyDate.split("-").map(Number);
    const count = new Date(year, month, 0).getDate();
    const totals = new Map<string, { income: number; expense: number }>();
    for (const row of rows) {
      if (row.deletedAt) continue;
      const date = row.expense_date.slice(0, 10);
      const dayTotals = totals.get(date) ?? { income: 0, expense: 0 };
      if (row.type === "INCOME") dayTotals.income += row.amount;
      else dayTotals.expense += row.amount;
      totals.set(date, dayTotals);
    }
    const calendar = Array.from({ length: count }, (_, index) => {
      const date = `${year}-${String(month).padStart(2, "0")}-${String(index + 1).padStart(2, "0")}`;
      const dayTotals = totals.get(date);
      const income = dayTotals?.income ?? 0;
      const expense = dayTotals?.expense ?? 0;
      return { date, net: income - expense, hasRows: Boolean(dayTotals), income, expense };
    });
    const selectedDayTotals = totals.get(dailyDate) ?? { income: 0, expense: 0 };
    return {
      dailyDates: calendar,
      allDailyIncome: selectedDayTotals.income,
      allDailyExpense: selectedDayTotals.expense,
    };
  }, [rows, dailyDate]);
  const selectedAll = filteredRows.length > 0 && filteredRows.every((row) => selectedIds.includes(row.id));
  const selectedVisibleIds = selectedIds.filter((id) => filteredRows.some((row) => row.id === id));
  const periodBounds = getPeriodBounds({ period, day: selectedDay, customStart, customEnd });
  const activeRows = useMemo(() => rows.filter((row) => !row.deletedAt), [rows]);
  const periodRows = useMemo(() => activeRows.filter((row) => {
    const date = row.expense_date.slice(0, 10);
    return date >= periodBounds.start && date <= periodBounds.end;
  }), [activeRows, periodBounds.start, periodBounds.end]);
  const periodQuery = search.trim().toLocaleLowerCase("en-IN");
  const periodRowsFiltered = useMemo(() => {
    const vehicleQueryKey = normalizeVehicleNumber(search);
    return periodRows.filter((row) =>
      (!category || row.category === category) &&
      (!typeFilter || row.type === typeFilter) &&
      (!mobileCategory || row.category === mobileCategory) &&
      (!periodQuery ||
        `${row.description} ${row.category} ${row.customer ?? ""} ${row.vendor_name ?? ""} ${row.vehicle_number ?? ""}`.toLocaleLowerCase("en-IN").includes(periodQuery) ||
        (vehicleQueryKey.length >= 2 && normalizeVehicleNumber(row.vehicle_number ?? "").includes(vehicleQueryKey))),
    );
  }, [periodRows, category, typeFilter, mobileCategory, periodQuery, search]);
  const periodViewRows: MoneyTransaction[] = useMemo(() => periodRowsFiltered.map((row) => ({
    id: row.id,
    type: row.type,
    category: row.category,
    amount: row.amount,
    expense_date: row.expense_date,
    description: row.description,
  })), [periodRowsFiltered]);
  const mobileRows: MoneyTransaction[] = useMemo(() => periodRowsFiltered
    .map((row) => ({
      id: row.id,
      type: row.type,
      category: row.category,
      amount: row.amount,
      expense_date: row.expense_date,
      description: row.description,
      transaction_time: row.transaction_time,
      vehicle_number: row.vehicle_number,
      customer: row.customer,
    })), [periodRowsFiltered]);
  const selectedMonthRows: MoneyTransaction[] = useMemo(() => activeRows.map((row) => ({
    id: row.id,
    type: row.type,
    category: row.category,
    amount: row.amount,
    expense_date: row.expense_date,
    description: row.description,
    transaction_time: row.transaction_time,
  })), [activeRows]);
  const periodDayCount = Math.max(1,
    Math.floor((Date.parse(`${periodBounds.end}T00:00:00Z`) - Date.parse(`${periodBounds.start}T00:00:00Z`)) / 86_400_000) + 1,
  );

  const refreshRows = useCallback(async () => {
    try {
      const params = new URLSearchParams({
        includeDeleted: "1",
        limit: "500",
        start: periodBounds.start,
        end: periodBounds.end,
      });
      const response = await fetch(`/api/transactions?${params.toString()}`, { cache: "no-store" });
      const payload = (await response.json()) as {
        data?: ExpenseRow[];
        error?: string;
        hasMore?: boolean;
        nextCursor?: TransactionCursor | null;
        balance?: { opening: number; closing: number };
      };
      if (!response.ok) throw new Error(payload.error || "Could not load transactions.");
      setRows(payload.data ?? []);
      setHasMore(payload.hasMore ?? false);
      setNextCursor(payload.nextCursor ?? null);
      setBalance(payload.balance ?? null);
      setBalanceError("");
      setLoadError("");
      setLoadingData(false);
    } catch (error) {
      setLoadingData(false);
      setLoadError(error instanceof Error ? error.message : "Could not load transactions.");
      throw error;
    }
  }, [periodBounds.start, periodBounds.end]);

  const refreshBalance = useCallback(async () => {
    const params = new URLSearchParams({
      balanceOnly: "1",
      start: periodBounds.start,
      end: periodBounds.end,
    });
    const response = await fetch(`/api/transactions?${params.toString()}`, { cache: "no-store" });
    const payload = await response.json() as {
      balance?: { opening: number; closing: number };
      error?: string;
    };
    if (!response.ok) throw new Error(payload.error || "Could not load transaction balances.");
    setBalance(payload.balance ?? null);
    setBalanceError("");
  }, [periodBounds.start, periodBounds.end]);

  const initialPeriodLoaded = useRef(false);
  useEffect(() => {
    if (!periodReady) return;
    if (!initialPeriodLoaded.current) {
      initialPeriodLoaded.current = true;
      if (initialData.length && !initialLoadError) {
        const timer = window.setTimeout(() => {
          void refreshBalance().catch((error: unknown) => {
            setBalanceError(error instanceof Error ? error.message : "Could not load transaction balances.");
          });
        }, 0);
        return () => window.clearTimeout(timer);
      }
      return;
    }
    const timer = window.setTimeout(() => {
      void refreshRows().catch(() => undefined);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [initialData.length, initialLoadError, periodReady, refreshBalance, refreshRows]);

  async function loadOlderTransactions() {
    if (!hasMore || !nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const params = new URLSearchParams({
        includeDeleted: "1",
        limit: "500",
        cursorDate: nextCursor.date,
        cursorId: nextCursor.id,
      });
      const response = await fetch(`/api/transactions?${params.toString()}`, { cache: "no-store" });
      const payload = await response.json() as {
        data?: ExpenseRow[];
        error?: string;
        hasMore?: boolean;
        nextCursor?: TransactionCursor | null;
      };
      if (!response.ok) throw new Error(payload.error || "Could not load older transactions.");
      const olderRows = payload.data ?? [];
      setRows((current) => {
        const knownIds = new Set(current.map((row) => row.id));
        return [...current, ...olderRows.filter((row) => !knownIds.has(row.id))];
      });
      setHasMore(payload.hasMore ?? false);
      setNextCursor(payload.nextCursor ?? null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not load older transactions.");
    } finally {
      setLoadingMore(false);
    }
  }

  useEffect(() => {
    const onRevisionChanged = () => {
      void refreshRows().catch((error: unknown) =>
        toast.error(error instanceof Error ? error.message : "Could not refresh transactions."),
      );
    };
    window.addEventListener("transactions:revision-changed", onRevisionChanged);
    return () => window.removeEventListener("transactions:revision-changed", onRevisionChanged);
  }, [refreshRows]);

  function upsertLocalTransaction(row: ExpenseRow) {
    setRows((current) => [
      row,
      ...current.filter((item) => item.id !== row.id),
    ].sort((left, right) => right.expense_date.localeCompare(left.expense_date)));
  }

  function markDeletedLocally(id: string) {
    const deletedAt = new Date().toISOString();
    setRows((current) => current.map((row) => row.id === id ? { ...row, deletedAt } : row));
  }

  function restoreLocally(id: string) {
    setRows((current) => current.map((row) => {
      if (row.id !== id) return row;
      const restored = { ...row };
      delete restored.deletedAt;
      return restored;
    }));
  }

  useEffect(() => {
    function onlineSync() {
      if (!navigator.onLine || typeof indexedDB === "undefined") return;
      syncOfflineExpenses()
        .then(async (synced) => {
          if (synced) {
            toast.success(`${synced} offline expense${synced === 1 ? "" : "s"} synced.`);
            await refreshRows();
          }
        })
        .catch((error: unknown) => toast.error(error instanceof Error ? error.message : "Could not sync offline expenses."));
    }
    window.addEventListener("online", onlineSync);
    onlineSync();
    return () => window.removeEventListener("online", onlineSync);
  }, [refreshRows]);

  async function submitQuickAdd() {
    const amount = Number(quickAmount);
    const errors: Record<string, string> = {};
    if (!Number.isFinite(amount) || amount <= 0) errors.amount = "Enter an amount greater than zero.";
    if (!quickDescription.trim() || quickDescription.trim().length < 3) errors.description = "Enter at least 3 characters.";
    if (quickType === "INCOME" && quickCustomer.trim().length > 80) errors.customer = "Customer name must be 80 characters or fewer.";
    setQuickErrors(errors);
    if (Object.keys(errors).length) {
      if (errors.amount) quickAmountRef.current?.focus();
      return;
    }
    if (quickType === "INCOME" && !canAddIncome) {
      toast.error("Your account cannot add income.");
      return;
    }
    if (quickType === "EXPENSE" && !canAddExpense) {
      toast.error("Your account cannot add expenses.");
      return;
    }
    if (saving) return;
    setSaving(true);
    const transactionTime = indiaTimeInputValue();
    try {
      let payload: Record<string, string | number>;
      if (quickType === "EXPENSE") {
        const expenseType = quickCategory
          ? EXPENSE_TYPES.find((type) =>
              (EXPENSE_CATEGORY_GROUPS[type] as readonly string[]).includes(quickCategory),
            ) ?? "Operations"
          : "Operations";
        const expense: ExpenseForm = {
          type: expenseType,
          category: quickCategory,
          vehicle_number: quickVehicle,
          description: quickDescription.trim(),
          amount,
          expense_date: quickDate,
          transaction_time: transactionTime,
          payment_method: "CASH",
          vendor_name: "",
        };
        const validExpense = expenseFormSchema.safeParse(expense);
        if (!validExpense.success) {
          setQuickErrors(Object.fromEntries(validExpense.error.issues.map((issue) => [String(issue.path[0]), issue.message])));
          return;
        }
        if (!navigator.onLine) {
          await queueOfflineExpense(validExpense.data);
          toast.success("Expense saved offline and will sync when online.");
          setQuickAmount("");
          setQuickDescription("");
          setQuickCategory("");
          setQuickCustomer("");
          setQuickVehicle("");
          setQuickDate(localDateInputValue());
          setQuickErrors({});
          window.setTimeout(() => quickAmountRef.current?.focus(), 0);
          return;
        }
        payload = {
          ...validExpense.data,
          vehicle_number: validExpense.data.vehicle_number
            ? normalizeVehicleRegistration(validExpense.data.vehicle_number)
            : "",
        };
      } else {
        if (!INCOME_TYPES.includes(quickCategory as IncomeForm["income_type"])) {
          throw new Error("Choose a valid income category.");
        }
        const income = {
          type: "INCOME",
          income_type: quickCategory,
          customer: quickCustomer.trim() || "Workshop customer",
          description: quickDescription.trim(),
          amount,
          expense_date: quickDate,
          transaction_time: transactionTime,
          payment_method: "CASH",
          reference: "",
          vehicle_number: quickVehicle,
        };
        const validIncome = incomeFormSchema.safeParse(income);
        if (!validIncome.success) {
          setQuickErrors(Object.fromEntries(validIncome.error.issues.map((issue) => [String(issue.path[0]), issue.message])));
          return;
        }
        payload = { type: "INCOME", ...validIncome.data };
      }
      const response = await fetch("/api/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const result = await response.json() as { error?: string; fields?: Record<string, string>; id?: string };
      if (!response.ok) throw new Error(result.error || "Could not add transaction.");
      if (result.id) {
        const isIncome = quickType === "INCOME";
        upsertLocalTransaction({
          id: result.id,
          type: isIncome ? "INCOME" : "EXPENSE",
          expense_date: istDateTimeIso(quickDate, transactionTime),
          category: quickCategory,
          expense_type: isIncome ? undefined : EXPENSE_TYPES.find((type) =>
            (EXPENSE_CATEGORY_GROUPS[type] as readonly string[]).includes(quickCategory),
          ),
          description: quickDescription.trim(),
          amount,
          payment_method: "CASH",
          transaction_time: transactionTime,
          customer: isIncome ? quickCustomer.trim() || "Workshop customer" : undefined,
          vehicle_number: quickVehicle ? normalizeVehicleRegistration(quickVehicle) : undefined,
        });
      } else {
        void refreshRows().catch((error: unknown) =>
          toast.error(error instanceof Error ? error.message : "Could not refresh transactions."),
        );
      }
      toast.success(quickType === "INCOME" ? "Income added." : "Expense added.");
      setQuickAmount("");
      setQuickDescription("");
      setQuickCategory("");
      setQuickCustomer("");
      setQuickVehicle("");
      setQuickDate(localDateInputValue());
      setQuickErrors({});
      window.setTimeout(() => quickAmountRef.current?.focus(), 0);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not add transaction.");
    } finally {
      setSaving(false);
    }
  }

  function openEdit(row: ExpenseRow) {
    setEditingId(row.id);
    if (row.type === "INCOME") {
      incomeForm.reset({
        income_type: (INCOME_TYPES as readonly string[]).includes(row.category)
          ? row.category as IncomeForm["income_type"]
          : "Other income",
        customer: row.customer ?? "",
        description: row.description,
        amount: row.amount,
        expense_date: row.expense_date.slice(0, 10),
        reference: row.reference ?? "",
        vehicle_number: row.vehicle_number ?? "",
        transaction_time: row.transaction_time || istTimeFromIso(row.expense_date) || indiaTimeInputValue(),
        payment_method: (row.payment_method as IncomeForm["payment_method"]) || "CASH",
      });
      setDialog("INCOME");
    } else {
      const group = row.expense_type && EXPENSE_TYPES.includes(row.expense_type as ExpenseForm["type"])
        ? row.expense_type as ExpenseForm["type"]
        : EXPENSE_TYPES.find((type) =>
          (EXPENSE_CATEGORY_GROUPS[type] as readonly string[]).includes(row.category),
        ) ?? "Workshop";
      expenseForm.reset({
        type: group,
        category: row.category,
        vehicle_number: row.vehicle_number ?? "",
        description: row.description,
        amount: row.amount,
        expense_date: row.expense_date.slice(0, 10),
        transaction_time: row.transaction_time || istTimeFromIso(row.expense_date) || indiaTimeInputValue(),
        payment_method: (row.payment_method as ExpenseForm["payment_method"]) || "CASH",
        vendor_name: row.vendor_name ?? "",
      });
      setDialog("EXPENSE");
    }
  }

  useEffect(() => {
    const transactionId = searchParams.get("transaction");
    if (!transactionId) return;

    const row = rows.find((item) => item.id === transactionId);
    if (row && !row.deletedAt) {
      const timer = window.setTimeout(() => openEdit(row), 0);
      const params = new URLSearchParams(window.location.search);
      params.delete("transaction");
      window.history.replaceState(null, "", `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ""}`);
      return () => window.clearTimeout(timer);
    }

    let active = true;
    fetch(`/api/transactions/${encodeURIComponent(transactionId)}`, { cache: "no-store" })
      .then(async (response) => {
        const detail = (await response.json()) as ExpenseRow & { error?: string };
        if (!response.ok) throw new Error(detail.error || "Could not load the transaction.");
        if (!active) return;
        const normalized: ExpenseRow = {
          ...detail,
          expense_date: String(detail.expense_date ?? ""),
          vehicle_number: detail.vehicle_number ? normalizeVehicleRegistration(detail.vehicle_number) : undefined,
          transaction_time: detail.transaction_time || istTimeFromIso(detail.expense_date) || indiaTimeInputValue(),
        };
        upsertLocalTransaction(normalized);
        window.setTimeout(() => openEdit(normalized), 0);
        const params = new URLSearchParams(window.location.search);
        params.delete("transaction");
        window.history.replaceState(null, "", `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ""}`);
      })
      .catch((error: unknown) => {
        if (active) toast.error(error instanceof Error ? error.message : "Could not open the transaction.");
      });
    return () => {
      active = false;
    };
  // The deep link is observed for every client-side navigation.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const jobId = params.get("payJob");
    if (!jobId) return;
    params.delete("payJob");
    const query = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
    if (!canAddIncome) {
      toast.error("Your account cannot add income.");
      return;
    }
    let active = true;
    fetch(`/api/job-cards/${encodeURIComponent(jobId)}`, { cache: "no-store" })
      .then(async (response) => {
        const result = await response.json() as { data?: Record<string, unknown>; error?: string };
        if (!response.ok || !result.data) throw new Error(result.error || "Could not load the job card.");
        const job = result.data;
        const workItems = Array.isArray(job.work_done_items)
          ? job.work_done_items.map((item) => ({
              amount: typeof item === "object" && item !== null && "amount" in item
                ? Number(item.amount)
                : 0,
            }))
          : [];
        const payment = buildJobPayment({
          jobNumber: String(job.job_number ?? ""),
          customer: String(job.customer_title ? `${job.customer_title} ` : "") + String(job.customer_name ?? ""),
          vehicleNumber: String(job.vehicle_number ?? ""),
          amount: calculateJobCardTotal(workItems) || Number(job.estimated_cost ?? 0),
          date: localDateInputValue(),
        });
        if (!payment.amount) throw new Error("Add a work total to the job card before recording payment.");
        if (!active) return;
        incomeForm.reset({
          income_type: payment.income_type,
          customer: payment.customer,
          description: payment.description,
          amount: payment.amount,
          expense_date: payment.expense_date,
          transaction_time: payment.transaction_time,
          payment_method: payment.payment_method,
          reference: "",
          vehicle_number: payment.vehicle_number,
        });
        setEditingId(null);
        setDialog("INCOME");
      })
      .catch((error: unknown) => toast.error(error instanceof Error ? error.message : "Could not prepare job payment."));
    return () => {
      active = false;
    };
  // The deep link is consumed once when the Transactions page opens.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function submitExpense(values: ExpenseForm) {
    if (saving) return;
    setSaving(true);
    const transactionTime = values.transaction_time || indiaTimeInputValue();
    try {
      if (editingId) {
        const response = await fetch(`/api/transactions/${encodeURIComponent(editingId)}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            type: "EXPENSE",
            expense_type: values.type,
            category: values.category,
            vehicle_number: values.vehicle_number ? normalizeVehicleRegistration(values.vehicle_number) : "",
            description: values.description,
            amount: values.amount,
            expense_date: values.expense_date,
            transaction_time: transactionTime,
            payment_method: values.payment_method || "CASH",
            vendor_name: values.vendor_name ?? "",
          }),
        });
        const payload = (await response.json()) as { error?: string; fields?: Record<string, string> };
        if (!response.ok) throw new Error(payload.error || "Could not update expense.");
        const existing = rows.find((row) => row.id === editingId);
        if (existing) upsertLocalTransaction({
          ...existing,
          type: "EXPENSE",
          expense_type: values.type,
          category: values.category,
          vehicle_number: values.vehicle_number ? normalizeVehicleRegistration(values.vehicle_number) : undefined,
          description: values.description,
          amount: values.amount,
          expense_date: istDateTimeIso(values.expense_date, transactionTime),
          transaction_time: transactionTime,
          payment_method: values.payment_method || "CASH",
          vendor_name: values.vendor_name ?? "",
        });
        toast.success("Transaction updated.");
        setDialog(null);
        setEditingId(null);
        return;
      }
      if (!navigator.onLine) {
        if (bill) throw new Error("Bills cannot be queued offline. Reconnect and try again.");
        await queueOfflineExpense({
          ...values,
          transaction_time: transactionTime,
          vehicle_number: values.vehicle_number ? normalizeVehicleRegistration(values.vehicle_number) : "",
        });
        toast.success("Expense saved offline and will sync when online.");
        expenseForm.reset({
          type: "Workshop",
          category: "",
          vehicle_number: "",
          description: "",
          amount: undefined,
          expense_date: localDateInputValue(),
          transaction_time: indiaTimeInputValue(),
          payment_method: "CASH",
          vendor_name: "",
        });
        setBill(null);
        setBillError("");
        return;
      }
      const body = new FormData();
      for (const [key, value] of Object.entries(values)) {
        if (value === undefined) continue;
        body.set(key, typeof value === "number" ? String(value) : value);
      }
      body.set("transaction_time", transactionTime);
      body.set("vehicle_number", values.vehicle_number ? normalizeVehicleRegistration(values.vehicle_number) : "");
      if (bill) body.set("bill", bill);
      const response = await fetch("/api/transactions", { method: "POST", body });
      const payload = (await response.json()) as { error?: string; fields?: Record<string, string>; id?: string };
      if (!response.ok) {
        for (const [key, message] of Object.entries(payload.fields ?? {})) {
          expenseForm.setError(key as keyof ExpenseForm, { message });
        }
        setBillError(payload.fields?.bill ?? "");
        throw new Error(payload.error || "Could not save expense.");
      }
      if (payload.id) upsertLocalTransaction({
        id: payload.id,
        type: "EXPENSE",
        expense_type: values.type,
        category: values.category,
        vehicle_number: values.vehicle_number ? normalizeVehicleRegistration(values.vehicle_number) : undefined,
        description: values.description,
        amount: values.amount,
        expense_date: istDateTimeIso(values.expense_date, transactionTime),
        transaction_time: transactionTime,
        payment_method: values.payment_method || "CASH",
        vendor_name: values.vendor_name ?? "",
      });
      toast.success("Expense added.");
      expenseForm.reset({
        type: "Workshop",
        category: "",
        vehicle_number: "",
        description: "",
        amount: undefined,
        expense_date: localDateInputValue(),
        transaction_time: indiaTimeInputValue(),
        payment_method: "CASH",
        vendor_name: "",
      });
      setBill(null);
      setBillError("");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save expense.");
    } finally {
      setSaving(false);
    }
  }

  async function submitIncome(values: IncomeForm) {
    if (saving) return;
    setSaving(true);
    const transactionTime = values.transaction_time || indiaTimeInputValue();
    try {
      const response = await fetch(editingId ? `/api/transactions/${encodeURIComponent(editingId)}` : "/api/transactions", {
        method: editingId ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "INCOME",
          ...(editingId ? { category: values.income_type } : {}),
          ...values,
          transaction_time: transactionTime,
          payment_method: values.payment_method || "CASH",
          vehicle_number: values.vehicle_number ? normalizeVehicleRegistration(values.vehicle_number) : "",
        }),
      });
      const payload = (await response.json()) as { error?: string; fields?: Record<string, string>; id?: string };
      if (!response.ok) {
        for (const [key, message] of Object.entries(payload.fields ?? {})) {
          incomeForm.setError(key as keyof IncomeForm, { message });
        }
        throw new Error(payload.error || "Could not save income.");
      }
      const existing = editingId ? rows.find((row) => row.id === editingId) : undefined;
      const id = editingId ?? payload.id;
      if (id) upsertLocalTransaction({
        ...(existing ?? {}),
        id,
        type: "INCOME",
        category: values.income_type,
        description: values.description,
        amount: values.amount,
        expense_date: istDateTimeIso(values.expense_date, transactionTime),
        transaction_time: transactionTime,
        payment_method: values.payment_method || "CASH",
        customer: values.customer,
        reference: values.reference,
        vehicle_number: values.vehicle_number ? normalizeVehicleRegistration(values.vehicle_number) : undefined,
      });
      toast.success(editingId ? "Transaction updated." : "Income added.");
      if (editingId) setDialog(null);
      setEditingId(null);
      incomeForm.reset({
        income_type: "Other income",
        customer: "",
        description: "",
        amount: undefined,
        expense_date: localDateInputValue(),
        reference: "",
        vehicle_number: "",
        transaction_time: indiaTimeInputValue(),
        payment_method: "CASH",
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save income.");
    } finally {
      setSaving(false);
    }
  }

  async function deleteTransaction(row: ExpenseRow) {
    try {
      const response = await fetch(`/api/transactions/${encodeURIComponent(row.id)}`, { method: "DELETE" });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(payload.error || "Could not delete transaction.");
      setConfirm(null);
      markDeletedLocally(row.id);
      toast("Transaction deleted", {
        duration: 8000,
        action: {
          label: "UNDO",
          onClick: () => {
            void fetch(`/api/transactions/${encodeURIComponent(row.id)}/undo`, { method: "POST" })
              .then(async (undoResponse) => {
                const undoPayload = (await undoResponse.json()) as { error?: string };
                if (!undoResponse.ok) throw new Error(undoPayload.error || "Undo failed.");
                restoreLocally(row.id);
                toast.success("Transaction restored.");
              })
              .catch((error: unknown) => toast.error(error instanceof Error ? error.message : "Undo failed."));
          },
        },
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not delete transaction.");
    }
  }

  async function deleteSelected() {
    const targets = rows.filter((row) => selectedVisibleIds.includes(row.id) && !row.deletedAt);
    try {
      const responses = await Promise.all(targets.map((row) =>
        fetch(`/api/transactions/${encodeURIComponent(row.id)}`, { method: "DELETE" }),
      ));
      const failed = responses.find((response) => !response.ok);
      if (failed) {
        const payload = (await failed.json()) as { error?: string };
        throw new Error(payload.error || "Some transactions could not be deleted.");
      }
      setSelectedIds([]);
      setConfirm(null);
      const deletedAt = new Date().toISOString();
      const deletedIds = new Set(targets.map((row) => row.id));
      setRows((current) => current.map((row) =>
        deletedIds.has(row.id) ? { ...row, deletedAt } : row,
      ));
      toast.success(`${targets.length} transactions deleted.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not delete selected transactions.");
      await refreshRows().catch((refreshError: unknown) =>
        toast.error(refreshError instanceof Error ? refreshError.message : "Could not refresh transactions."),
      );
    }
  }

  async function restoreTransaction(row: ExpenseRow) {
    try {
      const response = await fetch(`/api/transactions/${encodeURIComponent(row.id)}/restore`, { method: "POST" });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(payload.error || "Could not restore transaction.");
      restoreLocally(row.id);
      toast.success("Transaction restored.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not restore transaction.");
    }
  }

  async function permanentlyDelete(row: ExpenseRow) {
    try {
      const response = await fetch(`/api/transactions/${encodeURIComponent(row.id)}/permanent`, { method: "DELETE" });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(payload.error || "Could not permanently delete transaction.");
      setConfirm(null);
      setRows((current) => current.filter((item) => item.id !== row.id));
      toast.success("Transaction permanently deleted.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not permanently delete transaction.");
    }
  }

  function exportFilteredCsv() {
    const escape = (value: string | number) => {
      const text = String(value);
      return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
    };
    const header = ["Date", "Time", "Category", "Description", "Vehicle / Customer", "Type", "Amount", "Payment Method"];
    const values = activeFilteredRows.map((row) => [
      row.expense_date.slice(0, 10),
      row.transaction_time || "",
      row.category,
      row.description,
      row.vehicle_number || row.customer || row.vendor_name || "",
      row.type,
      row.amount,
      row.payment_method || "",
    ]);
    const csv = [header, ...values].map((line) => line.map(escape).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "transactions-filtered.csv";
    link.click();
    URL.revokeObjectURL(url);
  }

  const quickCategories = quickType === "INCOME"
    ? INCOME_TYPES
    : EXPENSE_TYPES.flatMap((type) => EXPENSE_CATEGORY_GROUPS[type]);
  const quickExpenseType = quickType === "EXPENSE"
    ? EXPENSE_TYPES.find((type) =>
        (EXPENSE_CATEGORY_GROUPS[type] as readonly string[]).includes(quickCategory),
      )
    : undefined;
  const quickAddCard = <Card className="space-y-4 p-4">
    <div className="mb-1 flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="font-semibold">Quick add</h2><p className="text-xs text-app-muted">Add an income or expense</p></div>
      <div className="flex rounded-lg border border-app-border p-1" role="group" aria-label="Quick transaction type">
        {(["INCOME", "EXPENSE"] as const).map((type) => <button key={type} type="button" onClick={() => {
          setQuickType(type);
          setQuickCategory(type === "INCOME" ? "Other income" : "");
          setQuickErrors({});
        }} aria-pressed={quickType === type} className={`rounded-md px-3 py-1.5 text-xs font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-app-accent ${quickType === type ? type === "INCOME" ? "bg-blue-500/15 text-blue-700 dark:text-blue-300" : "bg-red-500/15 text-red-700 dark:text-red-300" : "text-app-muted"}`}>{type === "INCOME" ? "Income" : "Expense"}</button>)}
      </div>
    </div>
    <div className="grid gap-3">
      <label className="space-y-1.5 text-sm font-medium">Amount (₹)
        <Input ref={quickAmountRef} className="transaction-input tabular-nums" aria-invalid={Boolean(quickErrors.amount)} type="number" min="0.01" max="1000000" step="0.01" value={quickAmount} onChange={(event) => {
          setQuickAmount(event.target.value);
          setQuickErrors((current) => ({ ...current, amount: "" }));
        }} />
        {fieldError(quickErrors.amount)}
      </label>
      <label className="space-y-1.5 text-sm font-medium">Category
        <Select className="transaction-input" value={quickCategory} onChange={(event) => setQuickCategory(event.target.value)}>
          <option value="">No category</option>
          {quickCategories.map((item) => <option key={item} value={item}>{formatCategory(item)}</option>)}
        </Select>
      </label>
      <label className="space-y-1.5 text-sm font-medium">Date
        <span className="transaction-date-display text-sm">{displayDate(quickDate)}</span>
        <Input className="transaction-input" aria-label="Transaction date" type="date" max={localDateInputValue()} value={quickDate} onChange={(event) => setQuickDate(event.target.value)} />
      </label>
      <label className="space-y-1.5 text-sm font-medium">Description
        <Input className="transaction-input" maxLength={200} aria-invalid={Boolean(quickErrors.description)} value={quickDescription} onChange={(event) => {
          setQuickDescription(event.target.value);
          setQuickErrors((current) => ({ ...current, description: "" }));
        }} />
        {fieldError(quickErrors.description)}
      </label>
      {quickType === "INCOME" ? <>
        <label className="space-y-1.5 text-sm font-medium">Customer
          <Input className="transaction-input" maxLength={80} aria-invalid={Boolean(quickErrors.customer)} value={quickCustomer} onChange={(event) => setQuickCustomer(event.target.value)} placeholder="Workshop customer" />
          {fieldError(quickErrors.customer)}
        </label>
        {quickCategory === "Service payment" ? <label className="space-y-1.5 text-sm font-medium">Vehicle registration<Input className="transaction-input" aria-invalid={Boolean(quickErrors.vehicle_number)} value={quickVehicle} onChange={(event) => {
          setQuickVehicle(event.target.value);
          setQuickErrors((current) => ({ ...current, vehicle_number: "" }));
        }} placeholder="KL-02-AB-1234" />{fieldError(quickErrors.vehicle_number)}</label> : null}
      </> : quickExpenseType === "Spare Parts" ? <label className="space-y-1.5 text-sm font-medium">Vehicle registration
        <Input className="transaction-input" aria-invalid={Boolean(quickErrors.vehicle_number)} value={quickVehicle} onChange={(event) => {
          setQuickVehicle(event.target.value);
          setQuickErrors((current) => ({ ...current, vehicle_number: "" }));
        }} placeholder="KL-02-AB-1234" />
        {fieldError(quickErrors.vehicle_number)}
      </label> : null}
    </div>
    <div className="flex flex-col gap-2">
      <Button type="button" variant="ghost" disabled={saving} onClick={() => void submitQuickAdd()}>Save & add another</Button>
      <Button type="button" disabled={saving} onClick={() => void submitQuickAdd()}>{saving ? "Saving…" : "Save"}</Button>
    </div>
  </Card>;

  function openQuickAdd() {
    const quickAddElement = document.getElementById("transaction-quick-add");
    if (window.matchMedia("(max-width: 767px)").matches || !quickAddElement) {
      setQuickSheetOpen(true);
      return;
    }
    quickAddElement.scrollIntoView({ behavior: "smooth", block: "center" });
    window.setTimeout(() => quickAmountRef.current?.focus({ preventScroll: true }), 0);
  }

  const toolbarActions = <div className="transaction-toolbar-actions">
    <div className="relative">
      <Button type="button" variant="ghost" aria-label="Open transaction filters" aria-expanded={filtersOpen} onClick={() => setFiltersOpen((open) => !open)}>
        <Filter className="mr-2 h-4 w-4" />Filter
      </Button>
      {filtersOpen && <div className="transaction-filters-panel space-y-3">
        <div className="flex items-center justify-between"><strong className="text-sm">Filters</strong><button type="button" aria-label="Close filters" onClick={() => setFiltersOpen(false)}><X size={16} /></button></div>
        <label className="block space-y-1 text-sm font-medium">Search
          <Input className="transaction-input" aria-label="Search transactions" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Description, vehicle or customer" />
        </label>
        <label className="block space-y-1 text-sm font-medium">Category
          <Select className="transaction-input" aria-label="Filter by category" value={category} onChange={(event) => setCategory(event.target.value)}>
            <option value="">All categories</option>
            {EXPENSE_TYPES.flatMap((type) => EXPENSE_CATEGORY_GROUPS[type]).map((item) => <option key={item} value={item}>{formatCategory(item)}</option>)}
            {INCOME_TYPES.map((item) => <option key={item} value={item}>{formatCategory(item)}</option>)}
          </Select>
        </label>
        <label className="block space-y-1 text-sm font-medium">Type
          <Select className="transaction-input" aria-label="Filter by type" value={typeFilter} onChange={(event) => setTypeFilter(event.target.value)}>
            <option value="">Income and Expense</option><option value="INCOME">Income</option><option value="EXPENSE">Expense</option>
          </Select>
        </label>
        <Button type="button" variant="ghost" className="w-full" onClick={() => { setSearch(""); setCategory(""); setTypeFilter(""); setMobileCategory(""); }}>Clear filters</Button>
      </div>}
    </div>
    {canExport && mobileTab === "more" ? <Button type="button" variant="ghost" onClick={exportFilteredCsv}>Export CSV</Button> : null}
    <Button type="button" onClick={openQuickAdd}><Plus className="mr-1 h-4 w-4" />Add</Button>
  </div>;

  function selectTransactionTab(tab: "transactions" | "stats" | "more") {
    setMobileTab(tab);
    const params = new URLSearchParams(window.location.search);
    params.set("tab", tab);
    window.history.pushState(null, "", `${window.location.pathname}?${params.toString()}`);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }

  return (
    <div className="transactions-page space-y-4">
      <PeriodNavigator
        month={selectedMonth}
        day={selectedDay}
        period={period}
        customStart={customStart}
        customEnd={customEnd}
        onMonthChange={setSelectedMonth}
        onDayChange={(day) => {
          setSelectedDay(day);
          setSelectedMonth(day.slice(0, 7));
        }}
        onPeriodChange={setPeriod}
        onCustomRangeChange={(start, end) => {
          if (start) setCustomStart(start);
          if (end) setCustomEnd(end);
        }}
        actions={toolbarActions}
      />
      {balanceError ? <p role="alert" className="text-sm text-orange-600 dark:text-orange-400">{balanceError}</p> : null}
      <SummaryStrip rows={periodViewRows} opening={balance?.opening} closing={balance?.closing} />
      {loadError && rows.length === 0 ? <section role="alert" className="glass-strong flex flex-col items-center gap-3 rounded-2xl p-8 text-center">
        <div><h2 className="font-semibold">Transactions could not be loaded</h2><p className="mt-1 text-sm text-app-muted">{loadError}</p></div>
        <Button type="button" onClick={() => void refreshRows().catch(() => undefined)}>Try again</Button>
      </section> : null}
      {mobileTab !== "more" ? (
        <div className="mx-auto w-full max-w-[1280px] space-y-4">
          {mobileCategory ? (
            <button type="button" onClick={() => setMobileCategory("")} className="rounded-full bg-app-primary/15 px-3 py-1.5 text-xs font-medium">
              Category: {mobileCategory} · Clear
            </button>
          ) : null}
          {loadingData && rows.length === 0 && !loadError ? (
            <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]" aria-label="Loading transactions">
              <div className="space-y-3 p-1"><div className="h-12 animate-pulse rounded-xl bg-black/5 dark:bg-white/5" />{Array.from({ length: 4 }, (_, index) => <div key={index} className="h-28 animate-pulse rounded-xl bg-black/5 dark:bg-white/5" />)}</div>
              <div className="hidden space-y-4 lg:block"><div className="h-[420px] animate-pulse rounded-2xl bg-black/5 dark:bg-white/5" /><div className="h-56 animate-pulse rounded-2xl bg-black/5 dark:bg-white/5" /></div>
            </div>
          ) : mobileTab === "transactions" ? (
            <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
              <div className="transaction-day-list min-w-0 space-y-4">
                <PeriodTabs selected={mobileView} onChange={setMobileView} />
                {mobileView === "daily" ? (
                  mobileRows.length ? <DailyList
                    rows={mobileRows}
                    canDelete={canDelete}
                    onEdit={(row) => {
                      const target = rows.find((item) => item.id === row.id);
                      if (target) openEdit(target);
                    }}
                    onDelete={(row) => {
                      const target = rows.find((item) => item.id === row.id);
                      if (target) setConfirm({ kind: "delete", row: target });
                    }}
                  /> : loadError ? null : <Card className="grid min-h-64 place-items-center p-8 text-center">
                    <div><h2 className="text-lg font-semibold">No transactions for this period</h2><p className="mt-1 text-sm text-app-muted">Add your first transaction to see it here.</p><Button type="button" className="mt-4" onClick={openQuickAdd}>Add your first transaction</Button></div>
                  </Card>
                ) : null}
                {mobileView === "calendar" ? <CalendarView
                  month={selectedMonth}
                  rows={selectedMonthRows}
                  selectedDay={selectedDay}
                  onSelectDay={(day) => {
                    setSelectedDay(day);
                    setSelectedMonth(day.slice(0, 7));
                    setPeriod("day");
                    setMobileView("daily");
                  }}
                /> : null}
                {mobileView === "monthly" ? <MonthlyTotals
                  rows={selectedMonthRows}
                  selectedMonth={selectedMonth}
                  onSelectMonth={(month) => {
                    setSelectedMonth(month);
                    setSelectedDay(`${month}-01`);
                    setPeriod("month");
                  }}
                /> : null}
                {mobileView === "summary" ? <PeriodSummary rows={periodViewRows} dayCount={periodDayCount} /> : null}
              </div>
              <aside className="transaction-right-rail space-y-4">
                <div id="transaction-quick-add">
                {quickAddCard}
                </div>
                <Card className="space-y-2 p-4"><div><h2 className="font-semibold">Top categories</h2><p className="text-xs text-app-muted">Selected period</p></div><TopCategoriesChart rows={periodViewRows} /></Card>
              </aside>
            </div>
          ) : (
            <div className="mx-auto grid max-w-5xl gap-5 lg:grid-cols-2">
              <div className="space-y-4">
                <StatsTypeToggle type={statsType} rows={periodViewRows} onChange={setStatsType} />
                <StatsDonut rows={periodViewRows} type={statsType} />
                <CategoryRankList
                  rows={periodViewRows}
                  type={statsType}
                  selectedCategory={mobileCategory}
                  onSelectCategory={(value) => {
                    setMobileCategory(value);
                    setMobileTab("transactions");
                    setMobileView("daily");
                  }}
                />
              </div>
              <div className="space-y-3">
                <h2 className="text-sm font-semibold">Daily {statsType === "INCOME" ? "income" : "expense"} · selected period</h2>
                <DailyStatsChart rows={selectedMonthRows} start={periodBounds.start} end={periodBounds.end} type={statsType} />
              </div>
            </div>
          )}
        </div>
      ) : null}
      {(mobileTab === "transactions" || (mobileTab === "more" && view === "deleted")) && hasMore ? (
        <div className="flex justify-center py-2">
          <Button type="button" variant="ghost" disabled={loadingMore} onClick={() => void loadOlderTransactions()}>
            {loadingMore ? "Loading older transactions…" : "Load older transactions"}
          </Button>
        </div>
      ) : null}
      {mobileTab === "more" ? <>
      <Card>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2" role="tablist" aria-label="Transaction views">
            {([
              ["transactions", "Transactions"],
              ["daily", "Daily Check"],
              ["deleted", "Recently Deleted"],
            ] as const).map(([key, label]) => (
              <button
                type="button"
                key={key}
                role="tab"
                aria-selected={view === key}
                onClick={() => {
                  setView(key);
                  setSelectedIds([]);
                }}
                className={`rounded-lg px-3 py-2 text-sm font-medium ${view === key ? "bg-app-primary text-black" : "glass text-app-muted"}`}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
          </div>
        </div>
        {view === "daily" ? (
          <div className="mb-4 rounded-lg border border-app-border p-3">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Button type="button" variant="ghost" className="px-3 py-1.5" onClick={() => setDailyDate((date) => {
                  const previous = new Date(`${date}T12:00:00`);
                  previous.setDate(previous.getDate() - 1);
                  return localDateInputValueFor(previous);
                })}>Previous day</Button>
                <Input aria-label="Selected date" type="date" max={localDateInputValue()} value={dailyDate} onChange={(event) => setDailyDate(event.target.value)} />
                <Button type="button" variant="ghost" className="px-3 py-1.5" disabled={dailyDate >= localDateInputValue()} onClick={() => setDailyDate((date) => {
                  const next = new Date(`${date}T12:00:00`);
                  next.setDate(next.getDate() + 1);
                  return localDateInputValueFor(next);
                })}>Next day</Button>
              </div>
              <div className="flex flex-wrap gap-4 text-xs">
                <span className="text-emerald-600 dark:text-emerald-400">Income {money(allDailyIncome)}</span>
                <span className="text-orange-500">Expense {money(allDailyExpense)}</span>
                <span className={`font-semibold ${allDailyIncome - allDailyExpense < 0 ? "text-red-500" : "text-emerald-600 dark:text-emerald-400"}`}>Net {money(allDailyIncome - allDailyExpense)}</span>
              </div>
            </div>
            <div className="grid grid-cols-7 gap-1.5 sm:grid-cols-10 lg:grid-cols-15">
              {dailyDates.map((day) => (
                <button
                  type="button"
                  key={day.date}
                  title={`${day.date}: ${day.hasRows ? money(day.net) : "No transactions"}`}
                  onClick={() => setDailyDate(day.date)}
                  className={`rounded-md border px-1 py-1.5 text-xs ${
                    day.date === dailyDate
                      ? "border-app-accent ring-2 ring-app-ring"
                      : !day.hasRows
                        ? "border-app-border bg-black/[0.03] text-app-muted dark:bg-white/[0.03]"
                        : day.net < 0
                          ? "border-red-500/25 bg-red-500/10 text-red-600 dark:text-red-400"
                          : "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                  }`}
                  aria-label={`${day.date}${day.hasRows ? `, net ${money(day.net)}` : ", no transactions"}`}
                >
                  {Number(day.date.slice(-2))}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        {selectionEnabled && selectedVisibleIds.length > 0 ? (
          <div className="mb-3 flex items-center justify-between gap-3 rounded-lg bg-red-500/5 p-3">
            <span className="text-sm">{selectedVisibleIds.length} selected</span>
            <Button type="button" variant="danger" onClick={() => setConfirm({ kind: "bulk" })}>Delete selected</Button>
          </div>
        ) : null}
        <div className="overflow-x-auto">
          <table className="min-w-[850px] text-left text-sm">
            <thead className="text-app-muted">
              <tr>
                {selectionEnabled ? (
                  <th className="p-2">
                    <input
                      type="checkbox"
                      aria-label="Select all visible transactions"
                      checked={selectedAll}
                      onChange={() => setSelectedIds((ids) => selectedAll
                        ? ids.filter((id) => !filteredRows.some((row) => row.id === id))
                        : Array.from(new Set([...ids, ...filteredRows.map((row) => row.id)])))}
                    />
                  </th>
                ) : null}
                <th className="p-2">Date</th>
                <th className="p-2">Category</th>
                <th className="p-2">Description</th>
                <th className="p-2">Vehicle / Customer</th>
                <th className="p-2">Type</th>
                <th className="p-2">Amount</th>
                <th className="p-2">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredRows.map((row) => (
                <tr key={row.id} className="border-t border-app-border/70">
                  {selectionEnabled ? <td className="p-2"><input type="checkbox" aria-label={`Select ${row.description}`} checked={selectedIds.includes(row.id)} onChange={() => setSelectedIds((ids) => ids.includes(row.id) ? ids.filter((id) => id !== row.id) : [...ids, row.id])} /></td> : null}
                  <td className="p-2">{displayDate(row.expense_date)}</td>
                  <td className="p-2">{row.category}</td>
                  <td className="p-2">{row.description}</td>
                  <td className="p-2">{row.vehicle_number || row.customer || row.vendor_name || "—"}</td>
                  <td className={`p-2 font-medium ${row.type === "INCOME" ? "text-emerald-500" : "text-orange-500"}`}>{row.type === "INCOME" ? "Income" : "Expense"}</td>
                  <td className={`p-2 font-medium ${row.type === "INCOME" ? "text-emerald-500" : "text-app-fg"}`}>
                    {row.type === "INCOME" ? "+" : "−"} {money(row.amount)}
                  </td>
                  <td className="p-2">
                    {view === "deleted" ? (
                      <div className="flex gap-1">
                        <Button type="button" variant="ghost" className="px-2 py-1" title="Restore transaction" aria-label="Restore transaction" onClick={() => void restoreTransaction(row)}><RotateCcw className="h-4 w-4" /></Button>
                        <Button type="button" variant="danger" className="px-2 py-1" title="Permanently delete" aria-label="Permanently delete" onClick={() => setConfirm({ kind: "permanent", row })}><Trash2 className="h-4 w-4" /></Button>
                      </div>
                    ) : (
                      <div className="flex gap-1">
                        <Button type="button" variant="ghost" className="px-2 py-1" title="Edit transaction" aria-label="Edit transaction" onClick={() => openEdit(row)}><Pencil className="h-4 w-4" /></Button>
                        {canDelete ? <Button type="button" variant="ghost" className="px-2 py-1 text-red-500" title="Delete transaction" aria-label="Delete transaction" onClick={() => setConfirm({ kind: "delete", row })}><Trash2 className="h-4 w-4" /></Button> : null}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
              {!filteredRows.length ? <tr><td className="p-8 text-center text-app-muted" colSpan={selectionEnabled ? 8 : 7}>{loadError && rows.length === 0 ? "Transactions could not be loaded." : view === "daily" ? "No transactions for this day." : view === "deleted" ? "No recently deleted transactions." : "No transactions match your filters."}</td></tr> : null}
            </tbody>
            {view === "daily" && filteredRows.length ? <tfoot className="border-t border-app-border font-medium">
              <tr><td colSpan={selectionEnabled ? 6 : 5} className="p-2">Daily totals</td><td className={`p-2 ${allDailyIncome - allDailyExpense < 0 ? "text-red-500" : "text-emerald-600 dark:text-emerald-400"}`}>{money(allDailyIncome - allDailyExpense)}</td><td className="p-2">Income {money(allDailyIncome)} · Expense {money(allDailyExpense)}</td></tr>
            </tfoot> : null}
          </table>
        </div>
      </Card>
      </> : null}
      <nav aria-label="Transactions sections" className="transaction-mobile-tabs">
        {([
          ["transactions", "Transactions", "List"],
          ["stats", "Stats", "Stats"],
          ["more", "More", "More"],
        ] as const).map(([tab, label, iconLabel]) => (
          <button key={tab} type="button" aria-current={mobileTab === tab ? "page" : undefined} onClick={() => selectTransactionTab(tab)} className={`rounded-xl py-2 text-xs font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-app-accent ${mobileTab === tab ? "bg-app-primary/20 text-app-fg" : "text-app-muted"}`}>
            <span className="block text-[10px] font-normal opacity-70">{iconLabel}</span>{label}
          </button>
        ))}
      </nav>
      {mobileTab === "transactions" && <button type="button" className="transaction-mobile-fab" aria-label="Add transaction" onClick={openQuickAdd}><Plus size={24} /></button>}

      {quickSheetOpen && <div className="transaction-sheet-backdrop" onMouseDown={(event) => {
        if (event.target === event.currentTarget) setQuickSheetOpen(false);
      }}>
        <section className="transaction-sheet" role="dialog" aria-modal="true" aria-labelledby="quick-add-sheet-title">
          <div className="mb-4 flex items-center justify-between">
            <h2 id="quick-add-sheet-title" className="text-lg font-semibold">Add transaction</h2>
            <button type="button" aria-label="Close quick add" className="grid h-9 w-9 place-items-center rounded-lg hover:bg-black/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-app-accent dark:hover:bg-white/10" onClick={() => setQuickSheetOpen(false)}><X size={18} /></button>
          </div>
          {quickAddCard}
        </section>
      </div>}

      {dialog ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <section aria-modal="true" role="dialog" aria-labelledby="transaction-dialog-title" className="glass-strong max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl border p-6 shadow-2xl">
            <div className="mb-5 flex items-center justify-between">
              <h2 id="transaction-dialog-title" className="text-xl font-semibold">{editingId ? "Edit transaction" : dialog === "EXPENSE" ? "Add expense" : "Add income"}</h2>
              <Button type="button" variant="ghost" onClick={() => setDialog(null)}>Close</Button>
            </div>
            {dialog === "EXPENSE" ? (
              <form className="grid gap-3 sm:grid-cols-2" onSubmit={expenseForm.handleSubmit(submitExpense)}>
                <label className="space-y-1 text-sm">Expense type
                  <Select {...expenseForm.register("type")} onChange={(event) => {
                    expenseForm.setValue("type", event.target.value as ExpenseForm["type"]);
                    expenseForm.setValue("category", "");
                  }}>
                    {EXPENSE_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}
                  </Select>
                </label>
                <label className="space-y-1 text-sm">Category
                  <Select {...expenseForm.register("category")}>
                    <option value="">Select category</option>
                    {selectedExpenseCategory &&
                      !(EXPENSE_CATEGORY_GROUPS[selectedExpenseType] as readonly string[]).includes(selectedExpenseCategory) &&
                      <option value={selectedExpenseCategory}>{formatCategory(selectedExpenseCategory)}</option>}
                    {EXPENSE_CATEGORY_GROUPS[selectedExpenseType].map((item) => <option key={item} value={item}>{formatCategory(item)}</option>)}
                  </Select>
                  {fieldError(expenseForm.formState.errors.category?.message)}
                </label>
                <label className="space-y-1 text-sm">Vehicle registration
                  <SuggestInput field="vehicle" placeholder="KL-02-AB-3321" {...expenseForm.register("vehicle_number")} />
                  {fieldError(expenseForm.formState.errors.vehicle_number?.message)}
                </label>
                <label className="space-y-1 text-sm">Description
                  <Input maxLength={200} {...expenseForm.register("description")} />
                  {fieldError(expenseForm.formState.errors.description?.message)}
                </label>
                <label className="space-y-1 text-sm">Amount (₹)
                  <Input type="number" min="0.01" max="1000000" step="0.01" {...expenseForm.register("amount", { valueAsNumber: true })} />
                  {fieldError(expenseForm.formState.errors.amount?.message)}
                </label>
                <label className="space-y-1 text-sm">Time
                  <Input type="time" {...expenseForm.register("transaction_time")} />
                </label>
                <label className="space-y-1 text-sm">Payment method
                  <Select {...expenseForm.register("payment_method")}>
                    <option value="CASH">Cash</option><option value="UPI">UPI</option><option value="CARD">Card</option><option value="BANK_TRANSFER">Bank transfer</option>
                  </Select>
                </label>
                <label className="space-y-1 text-sm">Vendor (optional)
                  <Input maxLength={100} {...expenseForm.register("vendor_name")} />
                </label>
                <label className="space-y-1 text-sm">Date
                  <Input type="date" max={localDateInputValue()} {...expenseForm.register("expense_date")} />
                  {fieldError(expenseForm.formState.errors.expense_date?.message)}
                </label>
                <label className="space-y-1 text-sm sm:col-span-2">Bill (PDF/JPG/PNG, max 5 MB)
                  <Input type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" onChange={(event) => {
                    const selected = event.target.files?.[0] ?? null;
                    if (selected && selected.size > 5 * 1024 * 1024) {
                      setBill(null);
                      setBillError("Maximum file size is 5 MB.");
                    } else if (selected && !["application/pdf", "image/jpeg", "image/png"].includes(selected.type)) {
                      setBill(null);
                      setBillError("Choose a PDF, JPG, or PNG file.");
                    } else {
                      setBill(selected);
                      setBillError("");
                    }
                  }} />
                  {fieldError(billError)}
                </label>
                <div className="flex justify-end gap-2 pt-2 sm:col-span-2">
                  <Button type="button" variant="ghost" onClick={() => setDialog(null)}>Cancel</Button>
                  <Button type="submit" disabled={saving}>{saving ? "Saving…" : editingId ? "Save changes" : "Save expense"}</Button>
                </div>
              </form>
            ) : (
              <form className="grid gap-3 sm:grid-cols-2" onSubmit={incomeForm.handleSubmit(submitIncome)}>
                <label className="space-y-1 text-sm">Income type
                  <Select {...incomeForm.register("income_type")}>{INCOME_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}</Select>
                </label>
                <label className="space-y-1 text-sm">Customer / payer
                  <SuggestInput field="customer" {...incomeForm.register("customer")} />
                  {fieldError(incomeForm.formState.errors.customer?.message)}
                </label>
                <label className="space-y-1 text-sm sm:col-span-2">Description
                  <Input maxLength={200} {...incomeForm.register("description")} />
                  {fieldError(incomeForm.formState.errors.description?.message)}
                </label>
                <label className="space-y-1 text-sm">Amount (₹)
                  <Input type="number" min="0.01" max="1000000" step="0.01" {...incomeForm.register("amount", { valueAsNumber: true })} />
                  {fieldError(incomeForm.formState.errors.amount?.message)}
                </label>
                <label className="space-y-1 text-sm">Time
                  <Input type="time" {...incomeForm.register("transaction_time")} />
                </label>
                <label className="space-y-1 text-sm">Payment method
                  <Select {...incomeForm.register("payment_method")}>
                    <option value="CASH">Cash</option><option value="UPI">UPI</option><option value="CARD">Card</option><option value="BANK_TRANSFER">Bank transfer</option>
                  </Select>
                </label>
                <label className="space-y-1 text-sm">Date
                  <Input type="date" max={localDateInputValue()} {...incomeForm.register("expense_date")} />
                  {fieldError(incomeForm.formState.errors.expense_date?.message)}
                </label>
                <label className="space-y-1 text-sm">Vehicle registration
                  <SuggestInput field="vehicle" placeholder="KL-02-AB-3321" {...incomeForm.register("vehicle_number")} />
                  {fieldError(incomeForm.formState.errors.vehicle_number?.message)}
                </label>
                <label className="space-y-1 text-sm">Reference (optional)
                  <Input maxLength={30} {...incomeForm.register("reference")} />
                  {fieldError(incomeForm.formState.errors.reference?.message)}
                </label>
                <div className="flex justify-end gap-2 pt-2 sm:col-span-2">
                  <Button type="button" variant="ghost" onClick={() => setDialog(null)}>Cancel</Button>
                  <Button type="submit" disabled={saving}>{saving ? "Saving…" : editingId ? "Save changes" : "Save income"}</Button>
                </div>
              </form>
            )}
          </section>
        </div>
      ) : null}
      {confirm ? (
        <div className="fixed inset-0 z-[60] grid place-items-center bg-slate-950/60 p-4">
          <section aria-modal="true" role="alertdialog" aria-labelledby="delete-dialog-title" className="glass-strong w-full max-w-md rounded-2xl border p-5 shadow-2xl">
            <h2 id="delete-dialog-title" className="text-lg font-semibold">
              {confirm.kind === "permanent" ? "Permanently delete transaction?" : confirm.kind === "bulk" ? "Delete selected transactions?" : "Delete transaction?"}
            </h2>
            <p className="mt-3 text-sm text-app-muted">
              {confirm.kind === "bulk"
                ? `Delete ${selectedVisibleIds.length} selected transaction${selectedVisibleIds.length === 1 ? "" : "s"}? They can be restored from Recently Deleted.`
                : confirm.kind === "permanent"
                  ? <>Permanently delete <strong className="text-app-fg">{confirm.row.description}</strong>? This cannot be undone.</>
                  : <>Delete this transaction? <strong className="text-app-fg">{money(confirm.row.amount)}, {confirm.row.description}, {confirm.row.vehicle_number || confirm.row.customer || confirm.row.vendor_name || "—"}, {formatHumanDate(confirm.row.expense_date)}</strong>. This cannot be undone.</>}
            </p>
            <div className="mt-6 flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setConfirm(null)}>Cancel</Button>
              <Button type="button" variant="danger" onClick={() => {
                if (confirm.kind === "bulk") void deleteSelected();
                else if (confirm.kind === "permanent") void permanentlyDelete(confirm.row);
                else void deleteTransaction(confirm.row);
              }}>{confirm.kind === "permanent" ? "Delete forever" : "Delete"}</Button>
            </div>
          </section>
        </div>
      ) : null}
    </div>
  );
}
