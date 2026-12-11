import { describe, expect, it } from "vitest";
import { serializeFirestoreValue } from "@/lib/db/firestore-json";

describe("serializeFirestoreValue", () => {
  it("preserves Firestore-specific values with explicit type markers", () => {
    const timestamp = {
      seconds: 1_700_000_000,
      nanoseconds: 250,
      toDate: () => new Date(1_700_000_000_000),
    };
    const reference = {
      path: "expenses/expense-1",
      get: () => undefined,
    };

    expect(serializeFirestoreValue({ timestamp, reference })).toEqual({
      timestamp: {
        $firestoreType: "timestamp",
        seconds: 1_700_000_000,
        nanoseconds: 250,
      },
      reference: {
        $firestoreType: "reference",
        path: "expenses/expense-1",
      },
    });
  });

  it("rejects values that JSONB cannot safely represent", () => {
    expect(() => serializeFirestoreValue({ amount: Number.NaN })).toThrow(
      "non-finite number",
    );
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(() => serializeFirestoreValue(circular)).toThrow("circular reference");
    const circularArray: unknown[] = [];
    circularArray.push(circularArray);
    expect(() => serializeFirestoreValue(circularArray)).toThrow("circular reference");
  });

  it("preserves Firestore fields named __proto__", () => {
    const value = JSON.parse('{"__proto__":{"kept":true}}') as Record<string, unknown>;
    expect(serializeFirestoreValue(value)).toEqual(
      JSON.parse('{"__proto__":{"kept":true}}'),
    );
  });
});
