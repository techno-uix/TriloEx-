import "server-only";
import type { Pool } from "pg";
import { createNeonPool } from "@/lib/db/pool";

const globalForNeon = globalThis as typeof globalThis & {
  __garageNeonPool?: Pool;
};

export function getNeonPool() {
  if (typeof window !== "undefined") {
    throw new Error("The Neon database pool is only available on the server.");
  }

  const connectionString = process.env.NEON_DATABASE_URL;
  if (!connectionString) {
    throw new Error("Missing NEON_DATABASE_URL. Configure it only in server environments.");
  }

  globalForNeon.__garageNeonPool ??= createNeonPool(connectionString);
  return globalForNeon.__garageNeonPool;
}
