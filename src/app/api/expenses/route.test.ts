import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getCurrentUserProfile: vi.fn(),
  getAppDb: vi.fn(),
  getFirebaseAdminStorageBucket: vi.fn(),
  runRateLimitedWrite: vi.fn(),
  getTransactionBalance: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  getCurrentUserProfile: mocks.getCurrentUserProfile,
}));

vi.mock("@/lib/db/document-store", () => ({
  getAppDb: mocks.getAppDb,
  DOCUMENT_ID_FIELD: "__name__",
  increment: vi.fn((amount: number) => ({ amount })),
}));

vi.mock("@/lib/firebase/admin", () => ({
  getFirebaseAdminStorageBucket: mocks.getFirebaseAdminStorageBucket,
}));

vi.mock("@/lib/write-rate-limit", () => ({
  runRateLimitedWrite: mocks.runRateLimitedWrite,
}));

vi.mock("@/lib/transactions/balance", () => ({
  getTransactionBalance: mocks.getTransactionBalance,
}));

import { GET, POST } from "@/app/api/expenses/route";

const validExpense = {
  type: "Workshop",
  category: "Tools",
  vehicle_number: "",
  description: "Workshop tools purchase",
  amount: 25.5,
  expense_date: "2026-11-05",
};

function jsonRequest(body: unknown) {
  return new Request("http://localhost/api/transactions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("transaction write validation", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getCurrentUserProfile.mockResolvedValue({
      id: "master",
      role: "MASTER",
      permissions: {},
    });
    mocks.runRateLimitedWrite.mockResolvedValue({ allowed: true, value: "transaction-1" });
    mocks.getAppDb.mockImplementation(() => ({
      collection: vi.fn((name: string) => ({
        doc: vi.fn((id?: string) => ({ id: id ?? `${name}-1` })),
      })),
    }));
  });

  it.each([
    ["expense", validExpense],
    ["income", {
      type: "INCOME",
      income_type: "Other income",
      customer: "Workshop Customer",
      description: "Other income received",
      amount: 125,
      expense_date: "2026-11-05",
    }],
  ])("creates %s in the rate-limit transaction", async (_label, payload) => {
    const response = await POST(jsonRequest(payload));
    const result = await response.json();

    expect(response.status).toBe(201);
    expect(result.id).toBe("transaction-1");
    expect(mocks.runRateLimitedWrite).toHaveBeenCalledWith(
      "master",
      "transactions",
      expect.any(Function),
    );
  });

  it("accepts a payer name written in Malayalam", async () => {
    const response = await POST(jsonRequest({
      type: "INCOME",
      income_type: "Other income",
      customer: "അനന്തു",
      description: "Other income received",
      amount: 125,
      expense_date: "2026-11-05",
    }));

    expect(response.status).toBe(201);
  });

  it("uses the current IST time when a transaction time is omitted", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-19T04:30:45.000Z"));
    let written: Record<string, unknown> | undefined;
    mocks.runRateLimitedWrite.mockImplementation(async (_uid, _scope, write) => {
      await write({
        create: (_reference: unknown, data: Record<string, unknown>) => {
          written = data;
        },
        set: vi.fn(),
      });
      return { allowed: true, value: "transaction-1" };
    });

    const response = await POST(jsonRequest(validExpense));

    expect(response.status).toBe(201);
    expect(written).toMatchObject({
      transaction_time: "10:00",
      expense_date: "2026-11-05T04:30:00.000Z",
      created_at: "2026-11-19T04:30:45.000Z",
    });
  });

  it("returns 429 when the atomic write limit is reached", async () => {
    mocks.runRateLimitedWrite.mockResolvedValue({ allowed: false });

    const response = await POST(jsonRequest(validExpense));
    expect(response.status).toBe(429);
    expect((await response.json()).error).toMatch(/Too many writes/);
  });

  it("does not consume the write limit for invalid input", async () => {
    const response = await POST(jsonRequest({
      ...validExpense,
      type: "Unknown",
    }));

    expect(response.status).toBe(422);
    expect(mocks.runRateLimitedWrite).not.toHaveBeenCalled();
  });

  it("returns active and deleted transactions across authenticated users", async () => {
    const get = vi.fn().mockResolvedValue({
        docs: [{
          id: "own-transaction",
          data: () => ({
            created_by: "another-user",
            type: "INCOME",
            expense_date: "2026-11-05",
            transaction_time: "09:00",
            created_at: "2026-11-05T04:30:00.000Z",
            category: "Labour",
            description: "Service payment",
            amount: 125,
          }),
        }, {
          id: "own-deleted-transaction",
          data: () => ({
            created_by: "master",
            type: "EXPENSE",
            expense_date: "2026-11-04",
            category: "Tools",
            description: "Soft deleted tools",
            amount: 25,
            deleted_at: "2026-11-06T09:00:00.000Z",
          }),
        }],
      });

    const query = {
      select: vi.fn(),
      orderBy: vi.fn(),
      startAfter: vi.fn(),
      limit: vi.fn(),
      get,
    };
    query.select.mockReturnValue(query);
    query.orderBy.mockReturnValue(query);
    query.startAfter.mockReturnValue(query);
    query.limit.mockReturnValue(query);
    mocks.getAppDb.mockReturnValue({ collection: vi.fn(() => query) });

    const response = await GET(new Request("http://localhost/api/transactions?includeDeleted=1"));
    const payload = await response.json();

    expect(query.select).toHaveBeenCalled();
    expect(query.select).toHaveBeenCalled();
    expect(query.orderBy).toHaveBeenCalledTimes(2);
    expect(query.orderBy).toHaveBeenCalledWith("expense_date", "desc");
    expect(query.limit).toHaveBeenCalledWith(501);
    expect(query.startAfter).not.toHaveBeenCalled();
    expect(payload.hasMore).toBe(false);
    expect(payload.nextCursor).toEqual({ date: "2026-11-04", id: "own-deleted-transaction" });
    expect(payload.data).toHaveLength(2);
    expect(payload.data[0].id).toBe("own-transaction");
    expect(payload.data[0].created_by).toBe("another-user");
    expect(payload.data[0].transaction_time).toBe("10:00");
    expect(payload.data[1].deletedAt).toBe("2026-11-06T09:00:00.000Z");
  });

  it("serves balance requests without re-reading the transaction page", async () => {
    mocks.getTransactionBalance.mockResolvedValue({
      opening: 100,
      income: 50,
      expense: 25,
      closing: 125,
    });

    const response = await GET(new Request(
      "http://localhost/api/transactions?balanceOnly=1&start=2026-11-01&end=2026-11-30",
    ));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      balance: { opening: 100, income: 50, expense: 25, closing: 125 },
    });
    expect(mocks.getAppDb).not.toHaveBeenCalled();
  });

  it("returns a retryable service response when Neon is unavailable", async () => {
    const query = {
      select: vi.fn(),
      orderBy: vi.fn(),
      startAfter: vi.fn(),
      limit: vi.fn(),
      get: vi.fn().mockRejectedValue({ code: "08006", message: "Connection failure." }),
    };
    query.select.mockReturnValue(query);
    query.orderBy.mockReturnValue(query);
    query.startAfter.mockReturnValue(query);
    query.limit.mockReturnValue(query);
    mocks.getAppDb.mockReturnValue({ collection: vi.fn(() => query) });

    const response = await GET(new Request("http://localhost/api/transactions"));

    expect(response.status).toBe(503);
    expect(response.headers.get("X-Database-Unavailable")).toBe("true");
    expect(query.get).toHaveBeenCalledTimes(1);
  });

  it("rejects expense categories that do not belong to their type with 400", async () => {
    const response = await POST(jsonRequest({
      ...validExpense,
      type: "Spare Parts",
      category: "Salaries",
      vehicle_number: "KL02AB3321",
    }));

    expect(response.status).toBe(400);
    expect((await response.json()).fields.category).toBeTruthy();
  }, 15_000);

  it.each([
    ["negative amount", { ...validExpense, amount: -1 }, "amount"],
    ["more than 2 decimals", { ...validExpense, amount: 25.555 }, "amount"],
    ["future date", { ...validExpense, expense_date: "2099-01-01" }, "expense_date"],
    ["vehicle registration is too long", { ...validExpense, vehicle_number: "K".repeat(121) }, "vehicle_number"],
  ])("returns field errors for %s", async (_label, payload, field) => {
    const response = await POST(jsonRequest(payload));
    const result = await response.json();

    expect(response.status).toBe(422);
    expect(result.fields[field]).toBeTruthy();
  });

  it("rejects a bill whose bytes do not match an allowed file type", async () => {
    const form = new FormData();
    for (const [key, value] of Object.entries(validExpense)) {
      form.set(key, String(value));
    }
    form.set("bill", new Blob(["not a real PDF"], { type: "application/pdf" }), "bill.pdf");

    const response = await POST(new Request("http://localhost/api/transactions", {
      method: "POST",
      body: form,
    }));

    expect(response.status).toBe(422);
    expect((await response.json()).fields.bill).toBeTruthy();
  });

  it("requires a vehicle for service-payment income and validates the payer", async () => {
    const response = await POST(jsonRequest({
      type: "INCOME",
      income_type: "Service payment",
      customer: "Customer One",
      description: "Service payment received",
      amount: 125,
      expense_date: "2026-11-05",
      reference: "",
      vehicle_number: "",
    }));

    expect(response.status).toBe(422);
    expect((await response.json()).fields.vehicle_number).toBeTruthy();
  });
});
