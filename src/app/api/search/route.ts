import { NextResponse } from "next/server";
import { getCurrentUserProfile } from "@/lib/auth";
import { getFirebaseAdminDb } from "@/lib/firebase/admin";
import {
  canSearchJobCard,
  canSearchTransaction,
  filterSearchRecords,
} from "@/lib/search/global-search";
import { normalizeVehicleRegistration } from "@/lib/transaction-config";
import { normalizeVehicleNumber } from "@/lib/vehicle-number";
import { resolveTransactionTime } from "@/lib/transactions/time";

export async function GET(request: Request) {
  const profile = await getCurrentUserProfile();
  if (!profile) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const query = new URL(request.url).searchParams.get("q")?.trim() ?? "";
  if (query.length < 2) {
    return NextResponse.json({ jobCards: [], transactions: [], users: [], pages: [] });
  }
  if (query.length > 100) {
    return NextResponse.json({ error: "Search query is too long." }, { status: 422 });
  }

  const db = getFirebaseAdminDb();
  const jobQuery = db.collection("job_cards").orderBy("date", "desc").limit(200).get();
  const [jobSnapshot, transactionSnapshot, userSnapshot] = await Promise.all([
    jobQuery,
    db.collection("expenses").limit(500).get(),
    db.collection("users").limit(500).get(),
  ]);
  const normalized = query.toLocaleLowerCase("en-IN");
  const cards = jobSnapshot.docs
    .map((doc) => ({ id: doc.id, ...doc.data() }) as Record<string, unknown> & { id: string })
    .filter((row) => canSearchJobCard(profile.role, profile.id, row) && !row.deletedAt && !row.deleted_at);
  const queryKey = normalizeVehicleNumber(query);
  const matchingJobs = cards.filter((row) => {
    const textMatch = ["job_number", "customer_name", "phone_number", "mobile_number", "vehicle_number", "vehicle_model", "chassis_number", "engine_number"]
      .some((field) => String(row[field] ?? "").toLocaleLowerCase("en-IN").includes(normalized));
    const vehicleKey = normalizeVehicleNumber(String(row.vehicle_number_key ?? row.vehicle_number ?? ""));
    return textMatch || (queryKey.length >= 2 && vehicleKey.includes(queryKey));
  });
  const jobCards = matchingJobs.slice(0, 5).map((row) => ({
    id: row.id,
    jobNumber: String(row.job_number ?? ""),
    customer: String(row.customer_name ?? ""),
    phone: String(row.mobile_number ?? row.phone_number ?? ""),
    vehicle: normalizeVehicleRegistration(String(row.vehicle_number ?? "")),
    model: String(row.vehicle_model ?? ""),
    chassis: String(row.chassis_number ?? ""),
    engine: String(row.engine_number ?? ""),
    href: `/job-cards?job=${encodeURIComponent(row.id)}`,
  }));
  const matchingTransactions = transactionSnapshot.docs
    .map((doc) => ({ id: doc.id, ...doc.data() }) as Record<string, unknown> & { id: string })
    .filter((row) => canSearchTransaction(profile.id, row))
    .filter((row) => {
      const vehicleKey = normalizeVehicleNumber(String(row.vehicle_number_key ?? row.vehicle_number ?? ""));
      const queryKey = normalizeVehicleNumber(query);
      return [
        row.description,
        row.category,
        row.amount,
        row.expense_date,
        row.customer,
        row.vehicle_number,
        row.vendor_name,
        row.reference,
        row.notes,
        row.payment_method,
        row.transaction_time,
      ].some((value) => String(value ?? "").toLocaleLowerCase("en-IN").includes(normalized)) ||
        (queryKey.length >= 2 && vehicleKey.includes(queryKey));
    });
  const transactions = matchingTransactions.slice(0, 5).map((row) => ({
      id: row.id,
      description: String(row.description ?? ""),
      category: String(row.category ?? ""),
      amount: Number(row.amount ?? 0),
      date: String(row.expense_date ?? ""),
      type: row.type === "INCOME" ? "INCOME" : "EXPENSE",
      customer: String(row.customer ?? ""),
      vehicle: normalizeVehicleRegistration(String(row.vehicle_number ?? "")),
      vendor: String(row.vendor_name ?? ""),
      paymentMethod: String(row.payment_method ?? "CASH"),
      transactionTime: resolveTransactionTime(
        row.transaction_time,
        String(row.expense_date ?? ""),
        typeof row.created_at === "string" ? row.created_at : undefined,
      ),
      reference: String(row.reference ?? ""),
      notes: String(row.notes ?? ""),
      href: `/expenses?transaction=${encodeURIComponent(row.id)}`,
    }));
  const matchingUsers = userSnapshot
    ? filterSearchRecords(
        userSnapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }) as Record<string, unknown> & { id: string }),
        normalized,
        ["full_name", "email", "phone_number"],
      )
    : [];
  const users = userSnapshot
    ? matchingUsers.slice(0, 5).map((row) => ({
        id: row.id,
        name: String(row.full_name ?? ""),
        email: String(row.email ?? ""),
        href: `/users?user=${encodeURIComponent(row.id)}`,
      }))
    : [];
  const matchingPages = [
    { title: "Dashboard", href: "/dashboard", terms: "overview home" },
    { title: "Job Cards", href: "/job-cards", terms: "job cards jobs" },
    { title: "Transactions", href: "/expenses", terms: "transactions income expenses" },
    { title: "Business Analytics", href: "/business-analytics", terms: "business analytics profit stats" },
  ].filter((page) => `${page.title} ${page.terms}`.toLocaleLowerCase("en-IN").includes(normalized));
  const pages = matchingPages.slice(0, 5).map(({ title, href }) => ({ title, href }));

  return NextResponse.json({
    jobCards,
    transactions,
    users,
    pages,
    counts: {
      jobCards: matchingJobs.length,
      transactions: matchingTransactions.length,
      users: matchingUsers.length,
      pages: matchingPages.length,
    },
  });
}
