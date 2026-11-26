import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { FieldPath, FieldValue, type QuerySnapshot } from "firebase-admin/firestore";
import { getCurrentUserProfile } from "@/lib/auth";
import { getFirebaseAdminDb, getFirebaseAdminStorageBucket } from "@/lib/firebase/admin";
import { isFirestoreQuotaError } from "@/lib/firebase/errors";
import { can } from "@/lib/permissions";
import {
  EXPENSE_CATEGORY_GROUPS,
  EXPENSE_TYPES,
  INCOME_TYPES,
  isValidCustomerName,
  hasValidMoneyPrecision,
  isValidTransactionDate,
  normalizeVehicleRegistration,
  stripHtml,
} from "@/lib/transaction-config";
import { normalizeVehicleNumber } from "@/lib/vehicle-number";
import { runRateLimitedWrite } from "@/lib/write-rate-limit";
import { getTransactionBalance } from "@/lib/transactions/balance";
import {
  istDateTimeIso,
  istTimeFromIso,
  resolveTransactionTime,
} from "@/lib/transactions/time";

type ExpenseRow = {
  id: string;
  type: "EXPENSE" | "INCOME";
  expense_date: string;
  category: string;
  expense_type?: string;
  customer?: string;
  vehicle_number?: string;
  vehicle_number_key?: string;
  description: string;
  vendor_name: string;
  amount: number;
  payment_method?: string;
  transaction_time?: string;
  created_by: string;
  bill_path?: string;
  deletedAt?: string;
};

const amountSchema = z.coerce
  .number()
  .gt(0, "Amount must be greater than zero.")
  .max(1_000_000, "Amount cannot exceed Rs 10,00,000.")
  .refine(hasValidMoneyPrecision, "Amount can have at most 2 decimal places.");
const dateSchema = z.string().refine(isValidTransactionDate, {
  message: "Enter a valid date that is not in the future.",
});
const timeSchema = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).optional();
const paymentMethodSchema = z.enum(["CASH", "UPI", "CARD", "BANK_TRANSFER"]).optional().default("CASH");
const descriptionSchema = z
  .string()
  .transform(stripHtml)
  .pipe(z.string().min(3).max(200));
const vehicleSchema = z
  .string()
  .trim()
  .transform(normalizeVehicleRegistration)
  .pipe(z.string().max(120));
const expenseSchema = z.object({
  type: z.enum(EXPENSE_TYPES),
  category: z.string().trim().max(80).optional().default(""),
  vehicle_number: z.string().optional().default(""),
  description: descriptionSchema,
  amount: amountSchema,
  expense_date: dateSchema,
  transaction_time: timeSchema,
  payment_method: paymentMethodSchema,
  customer: z.string().trim().max(80).optional().default(""),
  vendor_name: z.string().trim().max(100).optional().default(""),
});
const incomeSchema = z.object({
  type: z.literal("INCOME"),
  income_type: z.enum(INCOME_TYPES),
  customer: z.string().trim().min(2).max(80).refine(isValidCustomerName, {
    message: "Use letters, spaces, periods, apostrophes, or hyphens only.",
  }),
  description: descriptionSchema,
  amount: amountSchema,
  expense_date: dateSchema,
  transaction_time: timeSchema,
  payment_method: paymentMethodSchema,
  reference: z.string().trim().max(30).optional().default(""),
  vehicle_number: z.string().optional().default(""),
});

function fieldErrors(error: z.ZodError) {
  return Object.fromEntries(
    error.issues.map((issue) => [String(issue.path[0] ?? "form"), issue.message]),
  );
}

function transactionReadFailure(error: unknown, userId: string) {
  const quotaExceeded = isFirestoreQuotaError(error);
  console.error("Unable to load transaction data.", { userId, quotaExceeded });
  return NextResponse.json(
    {
      error: quotaExceeded
        ? "The database quota is temporarily exhausted. Please try again later."
        : "Transactions are temporarily unavailable.",
    },
    quotaExceeded
      ? { status: 503, headers: { "Retry-After": "60", "X-Firestore-Quota": "exhausted" } }
      : { status: 500 },
  );
}

function hasExpenseCategoryMismatch(type: string, category: string) {
  if (!category) return false;
  const allowed =
    EXPENSE_CATEGORY_GROUPS[type as keyof typeof EXPENSE_CATEGORY_GROUPS];
  return !allowed?.includes(category as never);
}

async function parseRequestBody(request: Request) {
  const contentType = request.headers.get("content-type") ?? "";
  try {
    if (contentType.includes("multipart/form-data")) {
      const formData = await request.formData();
      const fields: Record<string, FormDataEntryValue | string> = {};
      for (const [key, value] of formData.entries()) {
        if (key !== "bill") fields[key] = value;
      }
      return { fields, bill: formData.get("bill") };
    }
    return { fields: await request.json(), bill: null };
  } catch {
    return { fields: {}, bill: null };
  }
}

function detectBillType(bytes: Uint8Array) {
  if (bytes.length >= 5 && new TextDecoder().decode(bytes.slice(0, 5)) === "%PDF-") {
    return { mime: "application/pdf", extension: "pdf" };
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mime: "image/jpeg", extension: "jpg" };
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return { mime: "image/png", extension: "png" };
  }
  return null;
}

function isUploadedFile(value: unknown): value is File {
  return typeof File !== "undefined" && value instanceof File;
}

async function verifyReference(reference: string) {
  if (!reference) return null;
  const db = getFirebaseAdminDb();
  const canonicalReference = reference.toUpperCase();
  if (/^JC-/i.test(canonicalReference)) {
    const snapshot = await db
      .collection("job_cards")
      .where("job_number", "==", canonicalReference)
      .limit(1)
      .get();
    return snapshot.empty ? "Referenced job card was not found." : null;
  }
  if (/^INV-/i.test(reference)) {
    const snapshot = await db
      .collection("invoices")
      .where("invoice_number", "==", canonicalReference)
      .limit(1)
      .get();
    return snapshot.empty ? "Referenced invoice was not found." : null;
  }
  return null;
}

export async function GET(request: Request) {
  const profile = await getCurrentUserProfile();
  if (!profile) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!can(profile, "viewOwnTransactions")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const search = (searchParams.get("search") || "").trim().toLowerCase();
  const category = searchParams.get("category");
  const includeDeleted = searchParams.get("includeDeleted") === "1";
  const balanceStart = searchParams.get("start");
  const balanceEnd = searchParams.get("end");
  const balanceOnly = searchParams.get("balanceOnly") === "1";
  const validBalanceRange = Boolean(
    balanceStart &&
    balanceEnd &&
    /^\d{4}-\d{2}-\d{2}$/.test(balanceStart) &&
    /^\d{4}-\d{2}-\d{2}$/.test(balanceEnd),
  );
  const requestedLimit = searchParams.get("limit");
  const limit = requestedLimit ? Number(requestedLimit) : 500;
  if (!Number.isInteger(limit) || limit < 1 || limit > 5000) {
    return NextResponse.json({ error: "Invalid transaction limit." }, { status: 422 });
  }
  const cursorDate = searchParams.get("cursorDate");
  const cursorId = searchParams.get("cursorId");
  const validCursorDate = cursorDate &&
    /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})?)?$/.test(cursorDate) &&
    !Number.isNaN(Date.parse(cursorDate));
  if ((cursorDate && !validCursorDate) ||
    (cursorId && !/^[A-Za-z0-9_-]{1,128}$/.test(cursorId)) ||
    Boolean(cursorDate) !== Boolean(cursorId)) {
    return NextResponse.json({ error: "Invalid transaction cursor." }, { status: 422 });
  }
  if (balanceOnly) {
    if (!validBalanceRange) {
      return NextResponse.json({ error: "Invalid balance date range." }, { status: 422 });
    }
    try {
      const balance = await getTransactionBalance(balanceStart!, balanceEnd!);
      return NextResponse.json({ balance });
    } catch (error) {
      return transactionReadFailure(error, profile.id);
    }
  }

  const expenses = getFirebaseAdminDb().collection("expenses");
  const allTransactionsQuery = expenses
    .select(
      "created_by",
      "type",
      "expense_date",
      "category",
      "expense_type",
      "customer",
      "vehicle_number",
      "vehicle_number_key",
      "description",
      "vendor_name",
      "amount",
      "payment_method",
      "transaction_time",
      "created_at",
      "bill_path",
      "deletedAt",
      "deleted_at",
    );
  const orderedQuery = allTransactionsQuery
    .orderBy("expense_date", "desc")
    .orderBy(FieldPath.documentId(), "desc");
  const pagedQuery = cursorDate && cursorId
    ? orderedQuery.startAfter(cursorDate, cursorId)
    : orderedQuery;
  let snapshot: QuerySnapshot;
  try {
    snapshot = await pagedQuery.limit(limit + 1).get();
  } catch (error) {
    return transactionReadFailure(error, profile.id);
  }

  let data: ExpenseRow[] = snapshot.docs
    .filter((doc) => includeDeleted ||
      (!doc.data().deletedAt && !doc.data().deleted_at))
    .map((doc) => {
    const row = doc.data() as Record<string, unknown>;

    return {
      id: doc.id,
      type: row.type === "INCOME" ? "INCOME" : "EXPENSE",
      expense_date: String(row.expense_date ?? ""),
      category: String(row.category ?? ""),
      expense_type: typeof row.expense_type === "string" ? row.expense_type : undefined,
      customer: typeof row.customer === "string" ? row.customer : undefined,
      vehicle_number: typeof row.vehicle_number === "string"
        ? normalizeVehicleRegistration(row.vehicle_number)
        : undefined,
      vehicle_number_key: typeof row.vehicle_number_key === "string"
        ? row.vehicle_number_key
        : typeof row.vehicle_number === "string"
          ? normalizeVehicleNumber(row.vehicle_number)
          : undefined,
      description: String(row.description ?? ""),
      vendor_name: String(row.vendor_name ?? ""),
      amount: Number(row.amount ?? 0),
      payment_method: typeof row.payment_method === "string" ? row.payment_method : undefined,
      transaction_time: resolveTransactionTime(
        row.transaction_time,
        String(row.expense_date ?? ""),
        typeof row.created_at === "string" ? row.created_at : undefined,
      ),
      created_by: String(row.created_by ?? ""),
      bill_path: typeof row.bill_path === "string" ? row.bill_path : undefined,
      deletedAt: typeof row.deletedAt === "string"
        ? row.deletedAt
        : typeof row.deleted_at === "string" ? row.deleted_at : undefined,
    };
  });

  if (category) {
    data = data.filter((row) => row.category === category);
  }

  if (search) {
    data = data.filter((row) => {
      return (
        String(row.description || "").toLowerCase().includes(search) ||
        String(row.vendor_name || "").toLowerCase().includes(search) ||
        String(row.customer || "").toLowerCase().includes(search) ||
        String(row.vehicle_number || "").toLowerCase().includes(search)
      );
    });
  }

  data.sort((left, right) =>
    right.expense_date.localeCompare(left.expense_date) || right.id.localeCompare(left.id),
  );
  if (cursorDate && cursorId) {
    data = data.filter((row) =>
      row.expense_date < cursorDate ||
      (row.expense_date === cursorDate && row.id < cursorId),
    );
  }
  const hasMore = data.length > limit;
  data = data.slice(0, limit);
  const lastTransaction = data[data.length - 1];

  let balance: { opening: number; income: number; expense: number; closing: number } | undefined;
  if (validBalanceRange) {
    try {
      balance = await getTransactionBalance(balanceStart!, balanceEnd!);
    } catch (error) {
      return transactionReadFailure(error, profile.id);
    }
  }

  return NextResponse.json({
    data,
    hasMore,
    ...(balance ? { balance } : {}),
    nextCursor: lastTransaction
      ? {
          date: lastTransaction.expense_date,
          id: lastTransaction.id,
        }
      : null,
  });
}

export async function POST(request: Request) {
  const profile = await getCurrentUserProfile();
  if (!profile) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { fields, bill } = await parseRequestBody(request);
    const kind = fields && typeof fields === "object" && "type" in fields
      ? String(fields.type)
      : "";

    if (kind === "INCOME") {
      if (!can(profile, "addIncome")) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      const parsed = incomeSchema.safeParse(fields);
      if (!parsed.success) {
        return NextResponse.json({ error: "Invalid income details.", fields: fieldErrors(parsed.error) }, { status: 422 });
      }
      if (isUploadedFile(bill) && bill.size > 0) {
        return NextResponse.json({ error: "Bills can only be attached to expenses.", fields: { bill: "Not supported for income." } }, { status: 422 });
      }
      const vehicle = parsed.data.vehicle_number
        ? vehicleSchema.safeParse(parsed.data.vehicle_number)
        : null;
      if (vehicle && !vehicle.success) {
        return NextResponse.json({ error: "Invalid income details.", fields: { vehicle_number: vehicle.error.issues[0]?.message } }, { status: 422 });
      }
      if (parsed.data.income_type === "Service payment" && !vehicle?.success) {
        return NextResponse.json({ error: "Vehicle registration is required for service payments.", fields: { vehicle_number: "Required for service payments." } }, { status: 422 });
      }
      const referenceError = await verifyReference(parsed.data.reference);
      if (referenceError) {
        return NextResponse.json({ error: referenceError, fields: { reference: referenceError } }, { status: 400 });
      }
      const db = getFirebaseAdminDb();
      const ref = db.collection("expenses").doc();
      const revisionRef = db.collection("operations").doc("transactionsRevision_shared");
      const createdAt = new Date().toISOString();
      const transactionTime = parsed.data.transaction_time ?? istTimeFromIso(createdAt);
      const saved = await runRateLimitedWrite(profile.id, "transactions", (transaction) => {
        transaction.create(ref, {
          type: "INCOME",
          category: parsed.data.income_type,
          customer: parsed.data.customer,
          description: parsed.data.description,
          amount: parsed.data.amount,
          expense_date: istDateTimeIso(parsed.data.expense_date, transactionTime),
          transaction_time: transactionTime,
          payment_method: parsed.data.payment_method,
          ...(vehicle?.success ? { vehicle_number: vehicle.data } : {}),
          ...(vehicle?.success ? { vehicle_number_key: normalizeVehicleNumber(vehicle.data) } : {}),
          ...(parsed.data.reference ? { reference: parsed.data.reference } : {}),
          created_by: profile.id,
          created_at: createdAt,
        });
        transaction.set(revisionRef, { revision: FieldValue.increment(1) }, { merge: true });
        return ref.id;
      });
      if (!saved.allowed) {
        return NextResponse.json({ error: "Too many writes. Try again shortly." }, { status: 429 });
      }
      return NextResponse.json({ ok: true, id: saved.value }, { status: 201 });
    }

    if (!can(profile, "addExpense")) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const parsed = expenseSchema.safeParse(fields);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid expense details.", fields: fieldErrors(parsed.error) }, { status: 422 });
    }
    if (hasExpenseCategoryMismatch(parsed.data.type, parsed.data.category)) {
      return NextResponse.json({
        error: `Category "${parsed.data.category}" is not valid for expense type "${parsed.data.type}".`,
        fields: { category: "Choose a category belonging to the selected expense type." },
      }, { status: 400 });
    }
    const vehicle = parsed.data.vehicle_number
      ? vehicleSchema.safeParse(parsed.data.vehicle_number)
      : null;
    if (vehicle && !vehicle.success) {
      return NextResponse.json({ error: "Invalid expense details.", fields: { vehicle_number: vehicle.error.issues[0]?.message } }, { status: 422 });
    }
    if (parsed.data.type === "Spare Parts" && !vehicle?.success) {
      return NextResponse.json({ error: "Vehicle registration is required for spare parts expenses.", fields: { vehicle_number: "Required for spare parts expenses." } }, { status: 422 });
    }

    let billPath: string | undefined;
    if (isUploadedFile(bill) && bill.size > 0) {
      if (bill.size > 5 * 1024 * 1024) {
        return NextResponse.json({ error: "Bill file must be 5 MB or smaller.", fields: { bill: "Maximum file size is 5 MB." } }, { status: 422 });
      }
      const bytes = new Uint8Array(await bill.arrayBuffer());
      const detectedType = detectBillType(bytes);
      if (
        !detectedType ||
        (bill.type !== "" && bill.type !== detectedType.mime)
      ) {
        return NextResponse.json({ error: "Bill must be a PDF, JPG, or PNG file.", fields: { bill: "Invalid file type." } }, { status: 422 });
      }
      billPath = `expense-bills/${profile.id}/${randomUUID()}.${detectedType.extension}`;
      await getFirebaseAdminStorageBucket()
        .file(billPath)
        .save(Buffer.from(bytes), {
          resumable: false,
          metadata: { contentType: detectedType.mime },
        });
    }

    const db = getFirebaseAdminDb();
    const ref = db.collection("expenses").doc();
    const revisionRef = db.collection("operations").doc("transactionsRevision_shared");
    const createdAt = new Date().toISOString();
    const transactionTime = parsed.data.transaction_time ?? istTimeFromIso(createdAt);
    const saved = await runRateLimitedWrite(profile.id, "transactions", (transaction) => {
      transaction.create(ref, {
        type: "EXPENSE",
        expense_type: parsed.data.type,
        category: parsed.data.category,
        ...(vehicle?.success ? { vehicle_number: vehicle.data } : {}),
        ...(vehicle?.success ? { vehicle_number_key: normalizeVehicleNumber(vehicle.data) } : {}),
        ...(parsed.data.customer ? { customer: parsed.data.customer } : {}),
        ...(parsed.data.vendor_name ? { vendor_name: parsed.data.vendor_name } : {}),
        description: parsed.data.description,
        amount: parsed.data.amount,
        expense_date: istDateTimeIso(parsed.data.expense_date, transactionTime),
        transaction_time: transactionTime,
        payment_method: parsed.data.payment_method,
        ...(billPath ? { bill_path: billPath } : {}),
        created_by: profile.id,
        created_at: createdAt,
      });
      transaction.set(revisionRef, { revision: FieldValue.increment(1) }, { merge: true });
      return ref.id;
    });
    if (!saved.allowed) {
      return NextResponse.json({ error: "Too many writes. Try again shortly." }, { status: 429 });
    }
    return NextResponse.json({ ok: true, id: saved.value }, { status: 201 });
  } catch (error) {
    console.error("Unable to create transaction:", profile.id, error);
    return NextResponse.json({ error: "Unable to save transaction." }, { status: 500 });
  }
}
