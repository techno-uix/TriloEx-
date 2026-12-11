import { describe, expect, it } from "vitest";
import { parseBackfillOptions } from "@/lib/db/backfill-options";

describe("parseBackfillOptions", () => {
  it("requires bounded dry runs and explicit confirmation for full imports", () => {
    expect(() =>
      parseBackfillOptions(["--collection", "expenses", "--dry-run"]),
    ).toThrow("bounded --limit");
    expect(() =>
      parseBackfillOptions(["--collection", "expenses", "--write"]),
    ).toThrow("--confirm-full");
  });

  it("accepts a bounded write to a known collection", () => {
    expect(
      parseBackfillOptions([
        "--collection",
        "expenses",
        "--write",
        "--limit",
        "25",
      ]),
    ).toEqual({
      collection: "expenses",
      mode: "write",
      limit: 25,
      confirmFull: false,
      preserveExisting: false,
    });
  });

  it("supports full imports that keep existing Neon documents unchanged", () => {
    expect(
      parseBackfillOptions([
        "--collection",
        "expenses",
        "--write",
        "--confirm-full",
        "--preserve-existing",
      ]),
    ).toEqual({
      collection: "expenses",
      mode: "write",
      limit: undefined,
      confirmFull: true,
      preserveExisting: true,
    });
    expect(() =>
      parseBackfillOptions([
        "--collection",
        "expenses",
        "--dry-run",
        "--limit",
        "1",
        "--preserve-existing",
      ]),
    ).toThrow("--preserve-existing can only be used with --write");
  });

  it("rejects unknown collections and conflicting modes", () => {
    expect(() =>
      parseBackfillOptions(["--collection", "users-private", "--write", "--limit", "1"]),
    ).toThrow("known Firestore collection");
    expect(() =>
      parseBackfillOptions([
        "--collection",
        "expenses",
        "--dry-run",
        "--write",
        "--limit",
        "1",
      ]),
    ).toThrow("either --dry-run or --write");
  });
});
