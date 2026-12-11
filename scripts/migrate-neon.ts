import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { loadEnvConfig } from "@next/env";
import { createNeonPool } from "../src/lib/db/pool";

async function main() {
  loadEnvConfig(process.cwd());
  const connectionString = process.env.NEON_DATABASE_URL;
  if (!connectionString) {
    throw new Error("Set NEON_DATABASE_URL before applying Neon migrations.");
  }

  const pool = createNeonPool(connectionString);
  const client = await pool.connect();
  try {
    await client.query("SELECT pg_advisory_lock(54721, 1)");
    await client.query(`
      CREATE TABLE IF NOT EXISTS app_schema_migrations (
        name TEXT PRIMARY KEY,
        checksum TEXT NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    const directory = resolve(process.cwd(), "db", "migrations");
    const files = (await readdir(directory))
      .filter((name) => /^\d{4}_[a-z0-9_]+\.sql$/.test(name))
      .sort();
    if (files.length === 0) {
      throw new Error("No Neon SQL migrations were found.");
    }

    for (const name of files) {
      const sql = (await readFile(resolve(directory, name), "utf8")).replace(/\r\n/g, "\n");
      const checksum = createHash("sha256").update(sql).digest("hex");
      const existing = await client.query<{ checksum: string }>(
        "SELECT checksum FROM app_schema_migrations WHERE name = $1",
        [name],
      );
      if (existing.rowCount) {
        if (existing.rows[0].checksum !== checksum) {
          throw new Error(`Applied migration ${name} has been modified.`);
        }
        continue;
      }

      try {
        await client.query("BEGIN");
        await client.query(sql);
        await client.query(
          "INSERT INTO app_schema_migrations (name, checksum) VALUES ($1, $2)",
          [name, checksum],
        );
        await client.query("COMMIT");
        console.log(`Applied Neon migration ${name}.`);
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
    }

    console.log("Neon migrations are up to date.");
  } finally {
    try {
      await client.query("SELECT pg_advisory_unlock(54721, 1)");
    } finally {
      client.release();
    }
    await pool.end();
  }
}

void main().catch((error: unknown) => {
  console.error("Neon migration failed:", error);
  process.exitCode = 1;
});
