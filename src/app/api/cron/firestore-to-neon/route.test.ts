import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getNeonPool: vi.fn(),
  importFirestoreCollection: vi.fn(),
}));

vi.mock("@/lib/db/neon", () => ({
  getNeonPool: mocks.getNeonPool,
}));

vi.mock("@/lib/db/firestore-import", () => ({
  importFirestoreCollection: mocks.importFirestoreCollection,
}));

import { GET } from "@/app/api/cron/firestore-to-neon/route";

describe("Firestore transaction sync cron", () => {
  const originalSecret = process.env.CRON_SECRET;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.CRON_SECRET = "test-cron-secret";
    mocks.getNeonPool.mockReturnValue("neon-pool");
    mocks.importFirestoreCollection.mockResolvedValue({
      runId: "run-1",
      documentsSeen: 4,
      documentsInserted: 1,
    });
  });

  afterEach(() => {
    if (originalSecret === undefined) {
      delete process.env.CRON_SECRET;
    } else {
      process.env.CRON_SECRET = originalSecret;
    }
  });

  it("rejects requests without the configured bearer secret", async () => {
    const response = await GET(new Request("http://localhost/api/cron/firestore-to-neon"));

    expect(response.status).toBe(401);
    expect(mocks.importFirestoreCollection).not.toHaveBeenCalled();
  });

  it("imports expenses while preserving existing Neon records", async () => {
    const response = await GET(new Request("http://localhost/api/cron/firestore-to-neon", {
      headers: { authorization: "Bearer test-cron-secret" },
    }));

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      ok: true,
      documentsSeen: 4,
      documentsInserted: 1,
    });
    expect(mocks.importFirestoreCollection).toHaveBeenCalledWith({
      collection: "expenses",
      mode: "write",
      pool: "neon-pool",
      preserveExisting: true,
    });
  });

  it("fails closed when the cron secret is not configured", async () => {
    delete process.env.CRON_SECRET;

    const response = await GET(new Request("http://localhost/api/cron/firestore-to-neon", {
      headers: { authorization: "Bearer test-cron-secret" },
    }));

    expect(response.status).toBe(503);
    expect(mocks.importFirestoreCollection).not.toHaveBeenCalled();
  });
});
