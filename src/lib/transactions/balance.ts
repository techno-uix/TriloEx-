import { unstable_cache } from "next/cache";
import { getFirebaseAdminDb } from "@/lib/firebase/admin";
import { calculateOpeningAndClosingBalance } from "@/lib/transactions/period";

const getCachedTransactionRows = unstable_cache(
  async () => {
    const snapshot = await getFirebaseAdminDb()
      .collection("expenses")
      .select("type", "amount", "expense_date", "deletedAt", "deleted_at")
      .limit(5000)
      .get();

    return snapshot.docs
      .filter((document) => !document.data().deletedAt && !document.data().deleted_at)
      .map((document) => {
        const row = document.data();
        return {
          id: document.id,
          type: row.type === "INCOME" ? "INCOME" as const : "EXPENSE" as const,
          category: "",
          amount: Number(row.amount ?? 0),
          expense_date: String(row.expense_date ?? ""),
          description: "",
        };
      });
  },
  ["transaction-balance-rows-v1"],
  { revalidate: 60 },
);

export async function getTransactionBalance(startDate: string, endDate: string) {
  const rows = await getCachedTransactionRows();
  return calculateOpeningAndClosingBalance(rows, startDate, endDate);
}
