import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getFirebaseAdminDb: vi.fn(),
}));

vi.mock("@/lib/firebase/admin", () => ({
  getFirebaseAdminDb: mocks.getFirebaseAdminDb,
}));

import { runRateLimitedWrite } from "@/lib/write-rate-limit";

describe("runRateLimitedWrite", () => {
  const transaction = {
    get: vi.fn(),
    set: vi.fn(),
    create: vi.fn(),
  };
  const documentRef = { id: "staff_transactions" };
  const runTransaction = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    const windowStartedAt = Date.now();
    const snapshot = { data: () => ({ windowStartedAt, count: 2 }) };
    transaction.get.mockResolvedValue(snapshot);
    runTransaction.mockImplementation((work) => work(transaction));
    mocks.getFirebaseAdminDb.mockReturnValue({
      collection: vi.fn(() => ({ doc: vi.fn(() => documentRef) })),
      runTransaction,
    });
  });

  it("applies the business write and write-limit update in one transaction", async () => {
    const write = vi.fn((tx) => {
      tx.create({ id: "new-expense" }, { amount: 25 });
      return "new-expense";
    });

    const result = await runRateLimitedWrite("staff", "transactions", write);

    expect(result).toEqual({ allowed: true, value: "new-expense" });
    expect(runTransaction).toHaveBeenCalledTimes(1);
    expect(transaction.get).toHaveBeenCalledTimes(1);
    expect(transaction.set).toHaveBeenCalledWith(documentRef, {
      windowStartedAt: expect.any(Number),
      count: 3,
    });
    expect(transaction.create).toHaveBeenCalledWith({ id: "new-expense" }, { amount: 25 });
  });

  it("does not run the business write when the rate limit is reached", async () => {
    const windowStartedAt = Date.now();
    transaction.get.mockResolvedValue({
      data: () => ({ windowStartedAt, count: 12 }),
    });
    const write = vi.fn();

    const result = await runRateLimitedWrite("staff", "transactions", write);

    expect(result).toEqual({ allowed: false });
    expect(write).not.toHaveBeenCalled();
    expect(transaction.set).not.toHaveBeenCalled();
  });
});
