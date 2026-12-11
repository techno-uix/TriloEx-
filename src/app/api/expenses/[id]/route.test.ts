import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getCurrentUserProfile: vi.fn(),
  getAppDb: vi.fn(),
  allowWrite: vi.fn(),
  batchUpdate: vi.fn(),
  batchSet: vi.fn(),
  batchCommit: vi.fn(),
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

import { DELETE } from "@/app/api/expenses/[id]/route";

describe("expense delete route access", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.allowWrite.mockResolvedValue(true);
    mocks.getCurrentUserProfile.mockResolvedValue({
      id: "staff-user",
      role: "USER",
      permissions: {
        viewOwnTransactions: true,
        addIncome: false,
        addExpense: true,
        deleteOwnTransactions: false,
        exportCsv: false,
        viewSuggestions: true,
      },
    });
    const transactionRef = {
      get: vi.fn().mockResolvedValue({
        exists: true,
        data: () => ({
          created_by: "another-user",
          created_at: new Date().toISOString(),
          category: "Tools",
          amount: 125,
        }),
      }),
    };
    const doc = vi.fn(() => transactionRef);
    mocks.getAppDb.mockReturnValue({
      collection: vi.fn(() => ({ doc })),
      batch: vi.fn(() => ({
        update: mocks.batchUpdate,
        set: mocks.batchSet,
        commit: mocks.batchCommit.mockResolvedValue(undefined),
      })),
    });
  });

  it("allows a signed-in USER to delete another user's transaction", async () => {
    const response = await DELETE(
      new Request("http://localhost/api/expenses/expense-1", { method: "DELETE" }),
      { params: Promise.resolve({ id: "expense-1" }) },
    );

    expect(response.status).toBe(200);
    expect(mocks.batchCommit).toHaveBeenCalledOnce();
  });
});
