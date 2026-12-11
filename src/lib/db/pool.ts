import { Pool } from "pg";

export function createNeonPool(connectionString: string) {
  return new Pool({
    connectionString,
    max: 1,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 5_000,
  });
}
