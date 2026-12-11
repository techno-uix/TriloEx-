import { randomUUID } from "node:crypto";
import { FieldPath, type QueryDocumentSnapshot } from "firebase-admin/firestore";
import type { Pool } from "pg";
import { getLegacyFirestoreDb } from "@/lib/firebase/admin";
import { serializeFirestoreValue } from "@/lib/db/firestore-json";

const PAGE_SIZE = 200;

export interface FirestoreImportOptions {
  collection: string;
  mode: "dry-run" | "write";
  limit?: number;
  pool?: Pool;
  preserveExisting?: boolean;
}

export interface FirestoreImportResult {
  runId?: string;
  documentsSeen: number;
  documentsInserted: number;
}

export async function importFirestoreCollection({
  collection,
  mode,
  limit,
  pool,
  preserveExisting = false,
}: FirestoreImportOptions): Promise<FirestoreImportResult> {
  if (mode === "write" && !pool) {
    throw new Error("A Neon database pool is required for write imports.");
  }
  if (mode === "dry-run" && limit === undefined) {
    throw new Error("Dry-run imports require a document limit.");
  }

  const firestore = getLegacyFirestoreDb();
  const runId = mode === "write" ? randomUUID() : undefined;
  let cursor: QueryDocumentSnapshot | undefined;
  let documentsSeen = 0;
  let documentsInserted = 0;

  try {
    if (pool && runId) {
      await pool.query(
        `INSERT INTO firestore_import_runs (id, collection_path, status)
         VALUES ($1, $2, 'running')`,
        [runId, collection],
      );
    }

    while (limit === undefined || documentsSeen < limit) {
      const remaining = limit === undefined
        ? PAGE_SIZE
        : Math.min(PAGE_SIZE, limit - documentsSeen);
      let query = firestore
        .collection(collection)
        .orderBy(FieldPath.documentId())
        .limit(remaining);
      if (cursor) query = query.startAfter(cursor);
      const page = await query.get();
      if (page.empty) break;

      if (pool && runId) {
        const client = await pool.connect();
        try {
          await client.query("BEGIN");
          for (const document of page.docs) {
            const data = JSON.stringify(serializeFirestoreValue(document.data()));
            await client.query(
              `INSERT INTO firestore_import_documents
                 (collection_path, document_id, data, source_update_time, last_seen_run_id)
               VALUES ($1, $2, $3::jsonb, $4, $5)
               ON CONFLICT (collection_path, document_id)
               DO UPDATE SET
                 data = EXCLUDED.data,
                 source_update_time = EXCLUDED.source_update_time,
                 imported_at = now(),
                 last_seen_run_id = EXCLUDED.last_seen_run_id`,
              [
                collection,
                document.id,
                data,
                document.updateTime?.toDate().toISOString() ?? null,
                runId,
              ],
            );
            const result = await client.query(
              preserveExisting
                ? `INSERT INTO app_documents (collection_path, document_id, data, updated_at)
                   VALUES ($1, $2, $3::jsonb, now())
                   ON CONFLICT (collection_path, document_id) DO NOTHING`
                : `INSERT INTO app_documents (collection_path, document_id, data, updated_at)
                   VALUES ($1, $2, $3::jsonb, now())
                   ON CONFLICT (collection_path, document_id)
                   DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
              [collection, document.id, data],
            );
            documentsInserted += result.rowCount ?? 0;
          }
          await client.query("COMMIT");
        } catch (error) {
          await client.query("ROLLBACK");
          throw error;
        } finally {
          client.release();
        }
      }

      documentsSeen += page.size;
      cursor = page.docs[page.docs.length - 1];
      if (page.size < remaining) break;
    }

    if (pool && runId) {
      await pool.query(
        `UPDATE firestore_import_runs
         SET status = 'completed', completed_at = now(), documents_seen = $2
         WHERE id = $1`,
        [runId, documentsSeen],
      );
    }

    return { runId, documentsSeen, documentsInserted };
  } catch (error) {
    if (pool && runId) {
      try {
        await pool.query(
          `UPDATE firestore_import_runs
           SET status = 'failed', completed_at = now(), documents_seen = $2, failure_message = $3
           WHERE id = $1`,
          [
            runId,
            documentsSeen,
            error instanceof Error ? error.message.slice(0, 1000) : "Unknown import error.",
          ],
        );
      } catch (recordError) {
        console.error("Could not record the failed Neon import run.", recordError);
      }
    }
    throw error;
  }
}
