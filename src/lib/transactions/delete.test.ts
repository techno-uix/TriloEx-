import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getCurrentUserProfile: vi.fn(),
  getAppDb: vi.fn(),
  getFirebaseAdminStorageBucket: vi.fn(),
  allowWrite: vi.fn(),
  batchUpdate: vi.fn(),
  batchSet: vi.fn(),
  batchCommit: vi.fn(),
  expenseData: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  getCurrentUserProfile: mocks.getCurrentUserProfile,
}));

vi.mock("@/lib/db/document-store", () => ({
  getAppDb: mocks.getAppDb,
  increment: vi.fn((amount: number) => ({ amount })),
}));

vi.mock("@/lib/firebase/admin", () => ({
  getFirebaseAdminStorageBucket: mocks.getFirebaseAdminStorageBucket,
}));

vi.mock("@/lib/write-rate-limit", () => ({
  allowWrite: mocks.allowWrite,
}));

import { deleteTransaction } from "@/lib/transactions/delete";

describe("safe transaction deletion", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getCurrentUserProfile.mockResolvedValue({
      id: "staff",
      role: "USER",
      permissions: { deleteOwnTransactions: true },
    });
    mocks.allowWrite.mockResolvedValue(true);
    mocks.expenseData.mockReturnValue({
      created_by: "staff",
      created_at: new Date().toISOString(),
      category: "Tools",
      amount: 125,
    });
    const snapshot = {
      exists: true,
      data: mocks.expenseData,
    };
    const db = {
      collection: vi.fn(() => ({
        doc: vi.fn(() => ({
          get: vi.fn().mockResolvedValue(snapshot),
        })),
      })),
      batch: vi.fn(() => ({
        update: mocks.batchUpdate,
        set: mocks.batchSet,
        commit: mocks.batchCommit.mockResolvedValue(undefined),
      })),
    };
    mocks.getAppDb.mockReturnValue(db);
  });

  it("allows any authenticated user to delete an old transaction owned by another user", async () => {
    mocks.expenseData.mockReturnValue({
      created_by: "another-user",
      created_at: new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString(),
      category: "Tools",
      amount: 125,
    });

    const response = await deleteTransaction(
      new Request("http://localhost/api/transactions/tx-1", { method: "DELETE" }),
      "tx-1",
    );

    expect(response.status).toBe(200);
    expect(mocks.batchCommit).toHaveBeenCalledOnce();
    expect(mocks.batchUpdate).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ deletedBy: "staff" }),
    );
  });

  it("soft-deletes a transaction and writes audit data", async () => {
    mocks.getCurrentUserProfile.mockResolvedValue({
      id: "admin",
      role: "MASTER",
      permissions: {},
    });
    mocks.expenseData.mockReturnValue({
      created_by: "admin",
      created_at: new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString(),
      category: "Tools",
      amount: 125,
    });

    const response = await deleteTransaction(
      new Request("http://localhost/api/transactions/tx-1", { method: "DELETE" }),
      "tx-1",
    );

    expect(response.status).toBe(200);
    expect(mocks.batchUpdate).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ deletedBy: "admin" }),
    );
    expect(mocks.batchCommit).toHaveBeenCalledOnce();
    expect(mocks.batchSet).toHaveBeenCalled();
  });
});
