import { requireRole } from "@/lib/auth";
import { getFirebaseAdminDb } from "@/lib/firebase/admin";
import { getWithIndexFallback } from "@/lib/firebase/query-with-index-fallback";
import { BusinessAnalytics } from "@/components/dashboard/business-analytics";
import { istTimeFromIso, indiaTimeInputValue } from "@/lib/transactions/time";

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

export default async function BusinessAnalyticsPage() {
  await requireRole(["MASTER"]);

  const transactionsQuery = getFirebaseAdminDb()
    .collection("expenses")
    .select(
      "type",
      "category",
      "amount",
      "description",
      "payment_method",
      "transaction_time",
      "expense_type",
      "customer",
      "vendor_name",
      "vehicle_number",
      "deletedAt",
      "deleted_at",
      "expense_date",
    );
  const snapshot = await getWithIndexFallback(
    transactionsQuery.orderBy("expense_date", "desc"),
    transactionsQuery,
  );
  const transactions = snapshot.docs
    .filter((document) => !document.data().deletedAt && !document.data().deleted_at)
    .map((document) => {
      const row = document.data();
      return {
        id: document.id,
        type: row.type === "INCOME" ? "INCOME" as const : "EXPENSE" as const,
        category: String(row.category ?? "Uncategorized"),
        amount: Number(row.amount ?? 0),
        description: String(row.description ?? ""),
        payment_method: String(row.payment_method ?? "CASH"),
        transaction_time: String(row.transaction_time ?? ""),
        expense_type: String(row.expense_type ?? ""),
        customer: String(row.customer ?? ""),
        vendor_name: String(row.vendor_name ?? ""),
        vehicle_number: String(row.vehicle_number ?? ""),
        deletedAt: typeof row.deletedAt === "string" ? row.deletedAt : undefined,
        date: transactionDate(row.expense_date)?.toISOString() ?? "",
      };
    })
    .filter((transaction) => transaction.date)
    .sort((left, right) => right.date.localeCompare(left.date));

  return (
    <BusinessAnalytics
      initialData={transactions.map(({ date, ...transaction }) => ({
        ...transaction,
        expense_date: date.slice(0, 10),
        transaction_time: transaction.transaction_time || istTimeFromIso(date) || indiaTimeInputValue(),
      }))}
    />
  );
}
