import { loadEnvConfig } from "@next/env";
import { createNeonPool } from "../src/lib/db/pool";
import { parseBackfillOptions } from "../src/lib/db/backfill-options";
import { importFirestoreCollection } from "../src/lib/db/firestore-import";
import type { Pool } from "pg";

async function main() {
  loadEnvConfig(process.cwd());
  const options = parseBackfillOptions(process.argv.slice(2));
  const connectionString = process.env.NEON_DATABASE_URL;
  let pool: Pool | null = null;
  if (options.mode === "write") {
    if (!connectionString) {
      throw new Error("Set NEON_DATABASE_URL before writing imported data.");
    }
    pool = createNeonPool(connectionString);
  }

  try {
    const result = await importFirestoreCollection({
      collection: options.collection,
      mode: options.mode,
      limit: options.limit,
      pool: pool ?? undefined,
      preserveExisting: options.preserveExisting,
    });

    if (pool) {
      console.log(
        `Imported ${result.documentsSeen} documents from ${options.collection}; run ${result.runId}.`,
      );
    } else {
      console.log(
        `Dry run read ${result.documentsSeen} documents from ${options.collection}; no Neon writes were made.`,
      );
    }
  } finally {
    if (pool) await pool.end();
  }
}

void main().catch((error: unknown) => {
  console.error("Firestore-to-Neon import failed:", error);
  process.exitCode = 1;
});
