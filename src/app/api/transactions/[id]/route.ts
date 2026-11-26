import { deleteTransaction } from "@/lib/transactions/delete";
import { NextResponse } from "next/server";
import { z } from "zod";
import { FieldValue } from "firebase-admin/firestore";
import { getCurrentUserProfile } from "@/lib/auth";
import { getFirebaseAdminDb } from "@/lib/firebase/admin";
import { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_GROUPS, EXPENSE_TYPES, INCOME_TYPES, hasValidMoneyPrecision, isValidCustomerName, isValidTransactionDate, normalizeVehicleRegistration, stripHtml } from "@/lib/transaction-config";
import { normalizeVehicleNumber } from "@/lib/vehicle-number";
import { allowWrite } from "@/lib/write-rate-limit";
import { istDateTimeIso, resolveTransactionTime } from "@/lib/transactions/time";

export async function GET(
  _request: Request,
  context: RouteContext<"/api/transactions/[id]">,
) {
  const { id } = await context.params;
  const profile = await getCurrentUserProfile();
  if (!profile) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) {
    return NextResponse.json({ error: "Invalid transaction." }, { status: 422 });
  }

  const snapshot = await getFirebaseAdminDb().collection("expenses").doc(id).get();
  if (!snapshot.exists) return NextResponse.json({ error: "Transaction not found." }, { status: 404 });
  const row = snapshot.data();
  if (!row || row.deletedAt || row.deleted_at) {
    return NextResponse.json({ error: "Transaction not found." }, { status: 404 });
  }

  const vehicle = typeof row.vehicle_number === "string"
    ? normalizeVehicleRegistration(row.vehicle_number)
    : "";
  return NextResponse.json({
    id: snapshot.id,
    type: row.type === "INCOME" ? "INCOME" : "EXPENSE",
    expense_date: String(row.expense_date ?? ""),
    transaction_time: resolveTransactionTime(
      row.transaction_time,
      String(row.expense_date ?? ""),
      typeof row.created_at === "string" ? row.created_at : undefined,
    ),
    category: String(row.category ?? ""),
    expense_type: typeof row.expense_type === "string" ? row.expense_type : undefined,
    description: String(row.description ?? ""),
    vendor_name: typeof row.vendor_name === "string" ? row.vendor_name : "",
    customer: typeof row.customer === "string" ? row.customer : "",
    vehicle_number: vehicle,
    vehicle_number_key: typeof row.vehicle_number_key === "string"
      ? row.vehicle_number_key
      : vehicle ? normalizeVehicleNumber(vehicle) : "",
    amount: Number(row.amount ?? 0),
    payment_method: typeof row.payment_method === "string" ? row.payment_method : "CASH",
    reference: typeof row.reference === "string" ? row.reference : "",
    bill_path: typeof row.bill_path === "string" ? row.bill_path : "",
    notes: typeof row.notes === "string" ? row.notes : "",
    created_by: typeof row.created_by === "string" ? row.created_by : "",
    created_at: typeof row.created_at === "string" ? row.created_at : "",
    updated_at: typeof row.updated_at === "string" ? row.updated_at : "",
  });
}

export async function DELETE(
  request: Request,
  context: RouteContext<"/api/transactions/[id]">,
) {
  const { id } = await context.params;
  return deleteTransaction(request, id);
}

const editSchema = z.object({
  type: z.enum(["INCOME", "EXPENSE"]),
  category: z.string().trim().max(80),
  expense_type: z.enum(EXPENSE_TYPES).optional(),
  description: z.string().transform(stripHtml).pipe(z.string().min(3).max(200)),
  amount: z.coerce.number().gt(0).max(1_000_000).refine(hasValidMoneyPrecision),
  expense_date: z.string().refine(isValidTransactionDate),
  transaction_time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
  payment_method: z.enum(["CASH", "UPI", "CARD", "BANK_TRANSFER"]),
  customer: z.string().trim().max(80).optional(),
  vendor_name: z.string().trim().max(100).optional(),
  vehicle_number: z.string().trim().max(120).optional(),
  reference: z.string().trim().max(30).optional(),
});

export async function PUT(
  request: Request,
  context: RouteContext<"/api/transactions/[id]">,
) {
  const { id } = await context.params;
  const profile = await getCurrentUserProfile();
  if (!profile) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) {
    return NextResponse.json({ error: "Invalid transaction." }, { status: 422 });
  }
  if (!(await allowWrite(profile.id, "transaction-edit"))) {
    return NextResponse.json({ error: "Too many writes. Try again shortly." }, { status: 429 });
  }

  try {
    const body = await request.json().catch(() => null);
    const parsed = editSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid transaction details.", fields: parsed.error.flatten().fieldErrors }, { status: 422 });
    }
    const row = parsed.data;
    const db = getFirebaseAdminDb();
    const ref = db.collection("expenses").doc(id);
    const existing = await ref.get();
    const current = existing.data();
    if (!existing.exists || current?.deletedAt || current?.deleted_at) {
      return NextResponse.json({ error: "Transaction not found." }, { status: 404 });
    }
    const vehicle = row.vehicle_number
      ? normalizeVehicleRegistration(row.vehicle_number)
      : "";
    let resolvedExpenseType = row.expense_type;
    if (row.type === "INCOME" && !INCOME_TYPES.includes(row.category as (typeof INCOME_TYPES)[number])) {
      return NextResponse.json({ error: "Choose a valid income category." }, { status: 422 });
    }
    if (row.type === "EXPENSE") {
      if (!row.category) {
        // No category is allowed for backward-compatible uncategorized expenses.
      } else {
      const actualGroup = Object.entries(EXPENSE_CATEGORY_GROUPS)
        .find(([, categories]) => categories.includes(row.category as never))?.[0];
      if (!EXPENSE_CATEGORIES.includes(row.category as (typeof EXPENSE_CATEGORIES)[number])) {
        // Preserve unknown/future categories for backward compatibility.
      } else if (!actualGroup) {
        return NextResponse.json({ error: "Choose a valid expense category.", fields: { category: "Choose a valid expense category." } }, { status: 422 });
      } else {
        resolvedExpenseType = actualGroup as (typeof EXPENSE_TYPES)[number];
      }
      if (row.category === "Spare Parts" && !vehicle) {
        return NextResponse.json({ error: "Vehicle registration is required for spare parts.", fields: { vehicle_number: "Required for spare parts." } }, { status: 422 });
      }
      }
    } else {
      if (!row.customer || row.customer.trim().length < 2 ||
        !isValidCustomerName(row.customer.trim())) {
        return NextResponse.json({ error: "Enter a valid customer or payer name.", fields: { customer: "Use 2–80 letters, spaces, periods, apostrophes, or hyphens." } }, { status: 422 });
      }
      if (row.category === "Service payment" && !vehicle) {
        return NextResponse.json({ error: "Vehicle registration is required for service payments.", fields: { vehicle_number: "Required for service payments." } }, { status: 422 });
      }
      if (row.reference && !/^[A-Za-z0-9-]{3,30}$/.test(row.reference)) {
        return NextResponse.json({ error: "Enter a valid reference.", fields: { reference: "Use 3–30 letters, numbers, or hyphens." } }, { status: 422 });
      }
    }

    const updatedAt = new Date().toISOString();
    const batch = db.batch();
    batch.update(ref, {
      type: row.type,
      category: row.category,
      expense_type: row.type === "EXPENSE" ? resolvedExpenseType ?? null : null,
      description: row.description,
      amount: row.amount,
      expense_date: istDateTimeIso(row.expense_date, row.transaction_time),
      transaction_time: row.transaction_time,
      payment_method: row.payment_method,
      ...(row.customer !== undefined ? { customer: row.customer } : {}),
      ...(row.vendor_name !== undefined ? { vendor_name: row.vendor_name } : {}),
      vehicle_number: vehicle || null,
      vehicle_number_key: vehicle ? normalizeVehicleNumber(vehicle) : null,
      reference: row.type === "INCOME" ? row.reference ?? null : null,
      updated_at: updatedAt,
    });
    batch.set(db.collection("auditLogs").doc(), {
      actorUid: profile.id,
      action: "transaction_updated",
      targetUid: id,
      timestamp: updatedAt,
      oldValue: {
        type: current?.type,
        category: current?.category,
        description: current?.description,
        amount: current?.amount,
        vehicle_number: current?.vehicle_number,
        customer: current?.customer,
      },
      newValue: {
        type: row.type,
        category: row.category,
        description: row.description,
        amount: row.amount,
        vehicle_number: vehicle || null,
        customer: row.customer ?? null,
      },
      categoryChanged: current?.category !== row.category,
    });
    batch.set(db.collection("operations").doc("transactionsRevision_shared"), {
      revision: FieldValue.increment(1),
    }, { merge: true });
    await batch.commit();
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Unable to update transaction:", id, error);
    return NextResponse.json({ error: "Unable to update transaction." }, { status: 500 });
  }
}
