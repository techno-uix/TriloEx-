import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getCurrentUserProfile: vi.fn(),
  getAppDb: vi.fn(),
  allowWrite: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  getCurrentUserProfile: mocks.getCurrentUserProfile,
}));

vi.mock("server-only", () => ({}));

vi.mock("@/lib/db/document-store", () => ({
  getAppDb: mocks.getAppDb,
  increment: vi.fn((amount: number) => ({ amount })),
}));

vi.mock("@/lib/write-rate-limit", () => ({
  allowWrite: mocks.allowWrite,
}));

import { GET, PUT } from "@/app/api/transactions/[id]/route";

describe("transaction category updates", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getCurrentUserProfile.mockResolvedValue({ id: "master", role: "MASTER", permissions: {} });
    mocks.allowWrite.mockResolvedValue(true);
  });

  it("updates an expense category and logs the old and new category", async () => {
    const existing = {
      exists: true,
      data: () => ({
        type: "EXPENSE",
        category: "Tools",
        expense_type: "Workshop",
        description: "Workshop purchase",
        amount: 500,
        vehicle_number: "KL01AB1234",
        customer: "",
      }),
    };
    const updates: Record<string, unknown>[] = [];
    const auditEntries: Record<string, unknown>[] = [];
    const ref = { id: "tx-1" };
    const db = {
      collection: vi.fn((name: string) => ({
        doc: vi.fn((id?: string) => name === "expenses"
          ? ref
          : { id: id ?? `${name}-1` }),
      })),
      batch: vi.fn(() => ({
        update: vi.fn((_ref, value) => updates.push(value)),
        set: vi.fn((target, value) => {
          if (String(target.id).startsWith("auditLogs")) auditEntries.push(value);
        }),
        commit: vi.fn().mockResolvedValue(undefined),
      })),
    };
    db.collection.mockImplementation((name: string) => ({
      doc: vi.fn((id?: string) => {
        if (name === "expenses") return {
          id: "tx-1",
          get: vi.fn().mockResolvedValue(existing),
        };
        return { id: id ?? `${name}-1` };
      }),
    }));
    mocks.getAppDb.mockReturnValue(db);

    const request = new Request("http://localhost/api/transactions/tx-1", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "EXPENSE",
        expense_type: "Operations",
        category: "Food",
        description: "Workshop lunch",
        amount: 500,
        expense_date: "2026-11-18",
        transaction_time: "09:00",
        payment_method: "CASH",
        vendor_name: "",
        vehicle_number: "",
      }),
    });

    const response = await PUT(request, { params: Promise.resolve({ id: "tx-1" }) });
    expect(response.status).toBe(200);
    expect(updates[0]).toMatchObject({ category: "Food", expense_type: "Operations" });
    expect(auditEntries[0]).toMatchObject({
      action: "transaction_updated",
      categoryChanged: true,
      oldValue: { category: "Tools" },
      newValue: { category: "Food" },
    });
  });

  it("returns complete transaction details for global-search editing", async () => {
    mocks.getAppDb.mockReturnValue({
      collection: vi.fn(() => ({
        doc: vi.fn(() => ({
          get: vi.fn().mockResolvedValue({
            exists: true,
            id: "tx-42",
            data: () => ({
              type: "EXPENSE",
              expense_date: "2026-11-19T03:30:00.000Z",
              transaction_time: "09:00",
              category: "Food",
              expense_type: "Operations",
              description: "Workshop lunch",
              vendor_name: "Hotel ABC",
              customer: "",
              vehicle_number: "KL01AB1234",
              amount: 500,
              payment_method: "UPI",
              reference: "",
              notes: "Team lunch",
              created_by: "master",
            }),
          }),
        })),
      })),
    });

    const response = await GET(
      new Request("http://localhost/api/transactions/tx-42"),
      { params: Promise.resolve({ id: "tx-42" }) },
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      id: "tx-42",
      type: "EXPENSE",
      category: "Food",
      expense_type: "Operations",
      description: "Workshop lunch",
      vendor_name: "Hotel ABC",
      vehicle_number: "KL-01-AB-1234",
      amount: 500,
      payment_method: "UPI",
      transaction_time: "09:00",
      notes: "Team lunch",
    });
  });
});
