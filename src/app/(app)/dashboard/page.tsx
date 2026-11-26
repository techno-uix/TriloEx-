import { unstable_cache } from "next/cache";
import { requireUser } from "@/lib/auth";
import { MasterDashboard } from "@/components/dashboard/master-dashboard";
import { getFirebaseAdminDb } from "@/lib/firebase/admin";
import { normalizeVehicleRegistration } from "@/lib/transaction-config";

function toDate(value: unknown): Date | null {
  if (value instanceof Date) return value;
  if (typeof value === "string" || typeof value === "number") {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  if (value && typeof value === "object" && "toDate" in value && typeof value.toDate === "function") {
    return value.toDate();
  }
  return null;
}

const getDashboardData = unstable_cache(
  async () => {
    const db = getFirebaseAdminDb();
    const [transactionsSnapshot, jobCardsSnapshot] = await Promise.all([
      db.collection("expenses")
        .select(
          "type",
          "description",
          "category",
          "vehicle_number",
          "customer",
          "expense_date",
          "amount",
          "deletedAt",
          "deleted_at",
        )
        .get(),
      db.collection("job_cards")
        .select("job_number", "customer_name", "vehicle_number", "status", "date", "estimated_cost")
        .orderBy("date", "desc")
        .get(),
    ]);
    const transactions = transactionsSnapshot.docs
      .filter((doc) => !doc.data().deletedAt && !doc.data().deleted_at)
      .map((doc) => {
        const row = doc.data();
        return {
          id: doc.id,
          type: row.type === "INCOME" ? "INCOME" as const : "EXPENSE" as const,
          description: String(row.description ?? ""),
          category: String(row.category ?? "Other").replaceAll("_", " "),
          vehicle: normalizeVehicleRegistration(String(row.vehicle_number ?? "")),
          customer: String(row.customer ?? ""),
          date: toDate(row.expense_date)?.toISOString() ?? "",
          amount: Number(row.amount ?? 0),
        };
      });
    const jobs = jobCardsSnapshot.docs.map((doc) => {
      const row = doc.data();
      return {
        id: doc.id,
        jobNumber: String(row.job_number ?? ""),
        customer: String(row.customer_name ?? ""),
        vehicle: normalizeVehicleRegistration(String(row.vehicle_number ?? "")),
        status: String(row.status ?? ""),
        date: toDate(row.date)?.toISOString() ?? "",
        estimate: Number(row.estimated_cost ?? 0),
      };
    });
    return { transactions, jobs };
  },
  ["dashboard-data"],
  { revalidate: 60 },
);

export default async function DashboardPage() {
  await requireUser();
  const { transactions, jobs } = await getDashboardData();

  return (
    <MasterDashboard
      jobCards={jobs}
      expenses={transactions}
    />
  );
}
