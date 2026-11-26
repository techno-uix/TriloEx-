import { unstable_cache } from "next/cache";
import { requireRole } from "@/lib/auth";
import { getFirebaseAdminDb } from "@/lib/firebase/admin";
import { BusinessAnalytics } from "@/components/dashboard/business-analytics";
import { resolveTransactionTime } from "@/lib/transactions/time";

function transactionDate(value: unknown) {
  if (value instanceof Date) return value;
  if (typeof value === "string" || typeof value === "number") {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  if (
    value &&
    typeof value === "object" &&
    "toDate" in value &&
    typeof value.toDate === "function"
  ) {
    return value.toDate() as Date;
  }
  return null;
}

const getAnalyticsData = unstable_cache(
  async () => {
    const transactionsQuery = getFirebaseAdminDb()
      .collection("expenses")
      .select(
        "type",
        "category",
        "amount",
        "description",
        "payment_method",
        "transaction_time",
        "created_at",
        "expense_type",
        "customer",
        "vendor_name",
        "vehicle_number",
        "deletedAt",
        "deleted_at",
        "expense_date",
      );
    const snapshot = await transactionsQuery.orderBy("expense_date", "desc").get();
    const transactions = snapshot.docs
      .filter((document) => !document.data().deletedAt && !document.data().deleted_at)
      .map((document) => {
        const row = document.data();
        const date = transactionDate(row.expense_date)?.toISOString() ?? "";
        return {
          id: document.id,
          type: row.type === "INCOME" ? "INCOME" as const : "EXPENSE" as const,
          category: String(row.category ?? "Uncategorized"),
          amount: Number(row.amount ?? 0),
          description: String(row.description ?? ""),
          payment_method: String(row.payment_method ?? "CASH"),
          transaction_time: resolveTransactionTime(
            row.transaction_time,
            date,
            typeof row.created_at === "string" ? row.created_at : undefined,
          ),
          expense_type: String(row.expense_type ?? ""),
          customer: String(row.customer ?? ""),
          vendor_name: String(row.vendor_name ?? ""),
          vehicle_number: String(row.vehicle_number ?? ""),
          deletedAt: typeof row.deletedAt === "string" ? row.deletedAt : undefined,
          date,
        };
      })
      .filter((transaction) => transaction.date)
      .sort((left, right) => right.date.localeCompare(left.date));
    return transactions.map(({ date, ...transaction }) => ({
      ...transaction,
      expense_date: date.slice(0, 10),
      transaction_time: transaction.transaction_time,
    }));
  },
  ["business-analytics-data"],
  { revalidate: 60 },
);

export default async function BusinessAnalyticsPage() {
  await requireRole(["MASTER"]);
  const initialData = await getAnalyticsData();
  return (
    <BusinessAnalytics
      initialData={initialData}
    />
  );
}
