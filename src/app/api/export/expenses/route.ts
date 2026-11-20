import { NextResponse } from "next/server";
import { getCurrentUserProfile } from "@/lib/auth";
import { getFirebaseAdminDb } from "@/lib/firebase/admin";
import { can } from "@/lib/permissions";

function csvEscape(value: unknown) {
  const text = String(value ?? "");
  if (text.includes(",") || text.includes("\n") || text.includes("\"")) {
    return `"${text.replaceAll("\"", '""')}"`;
  }
  return text;
}

export async function GET() {
  const profile = await getCurrentUserProfile();

  if (!profile) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!can(profile, "exportCsv")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const snapshot = await getFirebaseAdminDb()
    .collection("expenses")
    .get();

  const docs = snapshot.docs
    .slice()
    .sort((left, right) =>
      String(right.data().expense_date ?? "").localeCompare(
        String(left.data().expense_date ?? ""),
      ),
    )
    .slice(0, 5000)
    .filter((doc) => {
    const row = doc.data();
    return (
      !row.deletedAt &&
      !row.deleted_at
    );
  });
  const headers = [
    "id",
    "type",
    "expense_date",
    "category",
    "description",
    "vehicle_number",
    "customer",
    "vendor_name",
    "amount",
    "payment_method",
    "reference",
    "created_by",
  ];

  const rows = docs.map((doc) => {
    const row = doc.data();
    return [
      doc.id,
      row.type === "INCOME" ? "INCOME" : "EXPENSE",
      row.expense_date,
      row.category,
      row.description,
      row.vehicle_number,
      row.customer,
      row.vendor_name,
      row.amount,
      row.payment_method,
      row.reference,
      row.created_by,
    ]
      .map(csvEscape)
      .join(",");
  });

  const csv = [headers.join(","), ...rows].join("\n");

  return new NextResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="expenses-export.csv"',
    },
  });
}
