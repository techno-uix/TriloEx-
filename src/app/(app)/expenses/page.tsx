import { requireRole } from "@/lib/auth";
import { ExpensesPanel } from "@/components/expenses/expenses-panel";
import { getAppDb } from "@/lib/db/document-store";
import { isNeonUnavailableError } from "@/lib/db/errors";
import { normalizeVehicleRegistration } from "@/lib/transaction-config";
import { normalizeVehicleNumber } from "@/lib/vehicle-number";
import { resolveTransactionTime } from "@/lib/transactions/time";

export default async function ExpensesPage({
  searchParams,
}: {
  searchParams: Promise<{ search?: string; tab?: string; transaction?: string }>;
}) {
  const user = await requireRole(["MASTER", "USER"]);
  const params = await searchParams;
  const expenses = getAppDb().collection("expenses");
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
      "created_at",
      "deletedAt",
      "deleted_at",
    );
  const { snapshot, initialLoadError } = await allTransactionsQuery
    .orderBy("expense_date", "desc")
    .limit(501)
    .get()
    .then((snapshot) => ({ snapshot, initialLoadError: "" }))
    .catch((error: unknown) => {
      if (!isNeonUnavailableError(error)) throw error;
      return {
        snapshot: undefined,
        initialLoadError: "The database is temporarily unavailable. Please try again later.",
      };
    });

  let data = (snapshot?.docs ?? []).map((doc) => {
    const row = doc.data();
    return {
      id: doc.id,
      type: (row.type === "INCOME" ? "INCOME" : "EXPENSE") as "INCOME" | "EXPENSE",
      expense_date: String(row.expense_date ?? ""),
      category: String(row.category ?? ""),
      expense_type: typeof row.expense_type === "string" ? row.expense_type : undefined,
      description: String(row.description ?? ""),
      vendor_name: typeof row.vendor_name === "string" ? row.vendor_name : undefined,
      customer: typeof row.customer === "string" ? row.customer : undefined,
      vehicle_number: typeof row.vehicle_number === "string"
        ? normalizeVehicleRegistration(row.vehicle_number)
        : undefined,
      vehicle_number_key: typeof row.vehicle_number_key === "string"
        ? row.vehicle_number_key
        : typeof row.vehicle_number === "string"
          ? normalizeVehicleNumber(row.vehicle_number)
          : undefined,
      amount: Number(row.amount ?? 0),
      payment_method: typeof row.payment_method === "string" ? row.payment_method : undefined,
      created_by: typeof row.created_by === "string" ? row.created_by : undefined,
      deletedAt: typeof row.deletedAt === "string"
        ? row.deletedAt
        : typeof row.deleted_at === "string" ? row.deleted_at : undefined,
      transaction_time: resolveTransactionTime(
        row.transaction_time,
        String(row.expense_date ?? ""),
        typeof row.created_at === "string" ? row.created_at : undefined,
      ),
    };
  });

  if (params.transaction && snapshot) {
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
          vendor_name: typeof row.vendor_name === "string" ? row.vendor_name : undefined,
          customer: typeof row.customer === "string" ? row.customer : undefined,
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
          transaction_time: resolveTransactionTime(
            row.transaction_time,
            String(row.expense_date ?? ""),
            typeof row.created_at === "string" ? row.created_at : undefined,
          ),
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
      initialLoadError={initialLoadError}
      initialSearch={params.search ?? ""}
      initialTab={params.tab === "stats" || params.tab === "more" ? params.tab : "transactions"}
      initialHasMore={(snapshot?.docs.length ?? 0) > 500}
      initialCursor={lastTransaction ? {
        date: String(lastTransaction.expense_date ?? ""),
        id: lastTransaction.id,
      } : null}
    />
  );
}
