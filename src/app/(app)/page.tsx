import { ExpensesPanel } from "@/components/expenses/expenses-panel";
import { requireUser } from "@/lib/auth";
import { getFirebaseAdminDb } from "@/lib/firebase/admin";
import { isFirestoreQuotaError } from "@/lib/firebase/errors";
import { normalizeVehicleRegistration } from "@/lib/transaction-config";

export default async function HomePage() {
  const user = await requireUser();
  const db = getFirebaseAdminDb();

  const allTransactionsQuery = db
    .collection("expenses")
    .select(
        "created_by",
        "type",
        "expense_date",
        "category",
        "expense_type",
        "description",
        "vendor_name",
        "customer",
        "vehicle_number",
        "amount",
        "payment_method",
        "deletedAt",
        "deleted_at",
    );
  const { snapshot, initialLoadError } = await allTransactionsQuery
    .orderBy("expense_date", "desc")
    .limit(501)
    .get()
    .then((snapshot) => ({ snapshot, initialLoadError: "" }))
    .catch((error: unknown) => {
      if (!isFirestoreQuotaError(error)) throw error;
      return {
        snapshot: undefined,
        initialLoadError: "The database quota is temporarily exhausted. Please try again later.",
      };
    });
  const initialData = (snapshot?.docs ?? [])
    .map((document) => {
      const row = document.data();
      return {
          id: document.id,
          type: row.type === "INCOME" ? "INCOME" as const : "EXPENSE" as const,
          expense_date: String(row.expense_date ?? ""),
          category: String(row.category ?? "Uncategorized"),
          expense_type: typeof row.expense_type === "string" ? row.expense_type : undefined,
          description: String(row.description ?? ""),
          vendor_name: typeof row.vendor_name === "string" ? row.vendor_name : undefined,
          customer: typeof row.customer === "string" ? row.customer : undefined,
          vehicle_number: typeof row.vehicle_number === "string"
            ? normalizeVehicleRegistration(row.vehicle_number)
            : undefined,
          amount: Number(row.amount ?? 0),
          payment_method: typeof row.payment_method === "string" ? row.payment_method : undefined,
          created_by: String(row.created_by ?? ""),
          deletedAt: typeof row.deletedAt === "string"
            ? row.deletedAt
            : typeof row.deleted_at === "string" ? row.deleted_at : undefined,
      };
    })
    .sort((left, right) =>
      right.expense_date.localeCompare(left.expense_date) || right.id.localeCompare(left.id),
    )
    .slice(0, 500);
  const lastTransaction = initialData[initialData.length - 1];

  return (
    <ExpensesPanel
      initialData={initialData}
      role={user.role}
      permissions={user.permissions}
      initialLoadError={initialLoadError}
      initialHasMore={(snapshot?.docs.length ?? 0) > 500}
      initialCursor={lastTransaction ? {
        date: String(lastTransaction.expense_date ?? ""),
        id: lastTransaction.id,
      } : null}
    />
  );
}
