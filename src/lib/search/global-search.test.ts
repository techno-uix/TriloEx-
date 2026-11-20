import { describe, expect, it } from "vitest";
import {
  canSearchJobCard,
  canSearchTransaction,
  canSearchUserRecords,
  filterSearchRecords,
} from "@/lib/search/global-search";

describe("global search access helpers", () => {
  it("allows every authenticated user to search all job cards", () => {
    const assigned = { assigned_mechanic_id: "user-1" };
    const other = { assigned_mechanic_id: "user-2" };
    expect(canSearchJobCard("MASTER", "user-1", other)).toBe(true);
    expect(canSearchJobCard("USER", "user-1", assigned)).toBe(true);
    expect(canSearchJobCard("USER", "user-1", other)).toBe(true);
  });

  it("searches all active transactions and user records for every signed-in role", () => {
    expect(canSearchTransaction("user-1", { created_by: "user-1" })).toBe(true);
    expect(canSearchTransaction("user-1", { created_by: "user-2" })).toBe(true);
    expect(canSearchTransaction("user-1", { created_by: "user-1", deleted_at: "2026-01-01" })).toBe(false);
    expect(canSearchUserRecords("MASTER")).toBe(true);
    expect(canSearchUserRecords("USER")).toBe(true);
  });

  it("returns matching records case-insensitively and respects the minimum query length", () => {
    const records = [
      { id: "1", job_number: "JC-2026-00175" },
      { id: "2", job_number: "JC-2026-00176" },
      { id: "3", job_number: "JC-2026-00177" },
    ];
    expect(filterSearchRecords(records, "jc-2026", ["job_number"])).toHaveLength(3);
    expect(filterSearchRecords(records, "j", ["job_number"])).toHaveLength(0);
  });
});
