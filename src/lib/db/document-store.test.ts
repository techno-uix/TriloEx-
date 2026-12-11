import { beforeEach, describe, expect, it, vi } from "vitest";

const fakeDatabase = vi.hoisted(() => {
  const documents = new Map<string, { collectionPath: string; documentId: string; data: unknown }>();

  async function query(text: string, values: unknown[] = []) {
    const normalized = text.replace(/\s+/g, " ").trim();
    if (/^(BEGIN|COMMIT|ROLLBACK)/.test(normalized)) return { rows: [], rowCount: 0 };

    if (normalized.startsWith("SELECT document_id, data FROM app_documents")) {
      const collectionPath = String(values[0]);
      return {
        rows: [...documents.values()]
          .filter((document) => document.collectionPath === collectionPath)
          .map(({ documentId, data }) => ({ document_id: documentId, data })),
        rowCount: [...documents.values()].filter((document) => document.collectionPath === collectionPath).length,
      };
    }

    if (normalized.startsWith("SELECT data FROM app_documents")) {
      const key = `${String(values[0])}/${String(values[1])}`;
      const document = documents.get(key);
      return { rows: document ? [{ data: document.data }] : [], rowCount: document ? 1 : 0 };
    }

    if (normalized.startsWith("DELETE FROM app_documents")) {
      const key = `${String(values[0])}/${String(values[1])}`;
      const existed = documents.delete(key);
      return { rows: [], rowCount: existed ? 1 : 0 };
    }

    if (normalized.startsWith("INSERT INTO app_documents")) {
      const [collectionPath, documentId, serializedData] = values;
      const data = typeof serializedData === "string" ? JSON.parse(serializedData) : serializedData;
      documents.set(`${String(collectionPath)}/${String(documentId)}`, {
        collectionPath: String(collectionPath),
        documentId: String(documentId),
        data,
      });
      return { rows: [], rowCount: 1 };
    }

    throw new Error(`Unexpected SQL in document-store test: ${normalized}`);
  }

  const client = { query, release: vi.fn() };
  const pool = { query, connect: vi.fn(async () => client) };
  return { documents, pool };
});

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db/neon", () => ({
  getNeonPool: () => fakeDatabase.pool,
}));

import { DOCUMENT_ID_FIELD, getAppDb, increment } from "@/lib/db/document-store";

describe("Neon document store", () => {
  beforeEach(() => {
    fakeDatabase.documents.clear();
  });

  it("supports selected fields, ordered cursor pagination, and imported subcollection paths", async () => {
    const db = getAppDb();
    fakeDatabase.documents.set("expenses/a", {
      collectionPath: "expenses",
      documentId: "a",
      data: { expense_date: "2026-03-02", amount: 10, private_note: "hidden" },
    });
    fakeDatabase.documents.set("expenses/b", {
      collectionPath: "expenses",
      documentId: "b",
      data: { expense_date: "2026-03-02", amount: 20, private_note: "hidden" },
    });
    fakeDatabase.documents.set("expenses/c", {
      collectionPath: "expenses",
      documentId: "c",
      data: { expense_date: "2026-03-03", amount: 30, private_note: "hidden" },
    });

    const page = await db.collection("expenses")
      .select("expense_date", "amount")
      .orderBy("expense_date", "desc")
      .orderBy(DOCUMENT_ID_FIELD, "desc")
      .startAfter("2026-03-02", "b")
      .limit(1)
      .get();
    expect(page.docs.map((document) => document.id)).toEqual(["a"]);
    expect(page.docs[0].data()).toEqual({ expense_date: "2026-03-02", amount: 10 });

    const visit = db.collection("job_cards").doc("vehicle-1").collection("visits").doc("visit-1");
    await visit.set({ job_card_id: "vehicle-1", date: "2026-03-03" });
    expect((await visit.get()).data()).toEqual({ job_card_id: "vehicle-1", date: "2026-03-03" });
  });

  it("applies increments atomically inside a transaction", async () => {
    const db = getAppDb();
    const revision = db.collection("operations").doc("transactionsRevision_shared");
    await revision.set({ revision: 4 });

    const previousRevision = await db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(revision);
      transaction.set(revision, { revision: increment(1) }, { merge: true });
      return snapshot.data()?.revision;
    });

    expect(previousRevision).toBe(4);
    expect((await revision.get()).data()).toEqual({ revision: 5 });
  });
});
