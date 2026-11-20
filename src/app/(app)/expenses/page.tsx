import { requireRole } from "@/lib/auth";
import { ExpensesPanel } from "@/components/expenses/expenses-panel";
import { getFirebaseAdminDb } from "@/lib/firebase/admin";
import { getWithIndexFallback } from "@/lib/firebase/query-with-index-fallback";
import { normalizeVehicleRegistration } from "@/lib/transaction-config";
import { normalizeVehicleNumber } from "@/lib/vehicle-number";
import { istTimeFromIso, indiaTimeInputValue } from "@/lib/transactions/time";

export default async function ExpensesPage({
  searchParams,
}: {
  searchParams: Promise<{ search?: string; tab?: string; transaction?: string }>;
}) {
  const user = await requireRole(["MASTER", "USER"]);
  const params = await searchParams;
  const expenses = getFirebaseAdminDb().collection("expenses");
  const allTransactionsQuery = expenses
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
      "vehicle_number_key",
      "amount",
      "payment_method",
      "transaction_time",
      "deletedAt",
      "deleted_at",
    );
  const snapshot = await getWithIndexFallback(
    allTransactionsQuery.orderBy("expense_date", "desc").limit(501),
    allTransactionsQuery,
  );

  let data = snapshot.docs.map((doc) => {
    const row = doc.data();
    return {
      id: doc.id,
      type: (row.type === "INCOME" ? "INCOME" : "EXPENSE") as "INCOME" | "EXPENSE",
      expense_date: row.expense_date,
      category: row.category,
      expense_type: row.expense_type,
      description: row.description,
      vendor_name: row.vendor_name ?? null,
      customer: row.customer ?? null,
      vehicle_number: typeof row.vehicle_number === "string"
        ? normalizeVehicleRegistration(row.vehicle_number)
        : undefined,
      vehicle_number_key: typeof row.vehicle_number_key === "string"
        ? row.vehicle_number_key
        : typeof row.vehicle_number === "string"
          ? normalizeVehicleNumber(row.vehicle_number)
          : undefined,
      amount: Number(row.amount ?? 0),
      payment_method: row.payment_method,
      created_by: row.created_by,
      deletedAt: typeof row.deletedAt === "string"
        ? row.deletedAt
        : typeof row.deleted_at === "string" ? row.deleted_at : undefined,
      transaction_time: typeof row.transaction_time === "string"
        ? row.transaction_time
        : istTimeFromIso(String(row.expense_date ?? "")) || indiaTimeInputValue(),
    };
  });

  if (params.transaction) {
    const selected = await expenses.doc(params.transaction).get();
    if (selected.exists) {
      const row = selected.data();
      if (row && !row.deletedAt && !row.deleted_at) {
        const selectedRow = {
          id: selected.id,
          type: (row.type === "INCOME" ? "INCOME" : "EXPENSE") as "INCOME" | "EXPENSE",
          expense_date: String(row.expense_date ?? ""),
          category: String(row.category ?? ""),
          expense_type: typeof row.expense_type === "string" ? row.expense_type : undefined,
          description: String(row.description ?? ""),
          vendor_name: typeof row.vendor_name === "string" ? row.vendor_name : null,
          customer: typeof row.customer === "string" ? row.customer : null,
          vehicle_number: typeof row.vehicle_number === "string"
            ? normalizeVehicleRegistration(row.vehicle_number)
            : undefined,
          vehicle_number_key: typeof row.vehicle_number_key === "string"
            ? row.vehicle_number_key
            : typeof row.vehicle_number === "string"
              ? normalizeVehicleNumber(row.vehicle_number)
              : undefined,
          amount: Number(row.amount ?? 0),
          payment_method: typeof row.payment_method === "string" ? row.payment_method : "CASH",
          transaction_time: typeof row.transaction_time === "string"
            ? row.transaction_time
            : istTimeFromIso(String(row.expense_date ?? "")) || indiaTimeInputValue(),
          reference: typeof row.reference === "string" ? row.reference : "",
          notes: typeof row.notes === "string" ? row.notes : "",
          bill_path: typeof row.bill_path === "string" ? row.bill_path : "",
          created_by: typeof row.created_by === "string" ? row.created_by : "",
          deletedAt: undefined,
        };
        data = [selectedRow, ...data.filter((item) => item.id !== selectedRow.id)];
      }
    }
  }

  data = data.sort((left, right) =>
    right.expense_date.localeCompare(left.expense_date) || right.id.localeCompare(left.id),
  ).slice(0, 500);
  const lastTransaction = data[data.length - 1];

  return (
    <ExpensesPanel
      initialData={data}
      role={user.role}
      permissions={user.permissions}
      initialSearch={params.search ?? ""}
      initialTab={params.tab === "stats" || params.tab === "more" ? params.tab : "transactions"}
      initialHasMore={snapshot.docs.length > 500}
      initialCursor={lastTransaction ? {
        date: String(lastTransaction.expense_date ?? ""),
        id: lastTransaction.id,
      } : null}
    />
  );
}
