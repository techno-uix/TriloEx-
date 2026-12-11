import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getLegacyFirestoreDb: vi.fn(),
}));

vi.mock("@/lib/firebase/admin", () => ({
  getLegacyFirestoreDb: mocks.getLegacyFirestoreDb,
}));

import { importFirestoreCollection } from "@/lib/db/firestore-import";

describe("Firestore import conflict handling", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getLegacyFirestoreDb.mockReturnValue({
      collection: vi.fn(() => ({
        orderBy: vi.fn(() => ({
          limit: vi.fn(() => ({
            get: vi.fn().mockResolvedValue({
              empty: false,
              size: 1,
              docs: [{
                id: "expense-1",
                data: () => ({ amount: 25 }),
                updateTime: undefined,
              }],
            }),
          })),
        })),
      })),
    });
  });

  it("preserves matching Neon documents when requested", async () => {
    const client = {
      query: vi.fn(async (sql: string) => ({
        rowCount: sql.includes("INSERT INTO app_documents") ? 0 : null,
      })),
      release: vi.fn(),
    };
    const pool = {
      query: vi.fn().mockResolvedValue({ rowCount: 1 }),
      connect: vi.fn().mockResolvedValue(client),
    };

    const result = await importFirestoreCollection({
      collection: "expenses",
      mode: "write",
      pool: pool as never,
      preserveExisting: true,
    });

    const appDocumentInsert = client.query.mock.calls.find(([sql]) =>
      sql.includes("INSERT INTO app_documents"),
    )?.[0];
    expect(appDocumentInsert).toContain("ON CONFLICT (collection_path, document_id) DO NOTHING");
    expect(result).toMatchObject({ documentsSeen: 1, documentsInserted: 0 });
    expect(client.release).toHaveBeenCalledOnce();
  });

  it("retains the manual importer's existing overwrite behavior by default", async () => {
    const client = {
      query: vi.fn().mockResolvedValue({ rowCount: 1 }),
      release: vi.fn(),
    };
    const pool = {
      query: vi.fn().mockResolvedValue({ rowCount: 1 }),
      connect: vi.fn().mockResolvedValue(client),
    };

    await importFirestoreCollection({
      collection: "expenses",
      mode: "write",
      pool: pool as never,
    });

    const appDocumentInsert = client.query.mock.calls.find(([sql]) =>
      sql.includes("INSERT INTO app_documents"),
    )?.[0];
    expect(appDocumentInsert).toContain("DO UPDATE SET data = EXCLUDED.data");
  });
});
