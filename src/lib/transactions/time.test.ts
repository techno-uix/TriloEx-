import { describe, expect, it } from "vitest";
import {
  formatIstTime,
  indiaTimeInputValue,
  istDateTimeIso,
  istTimeFromIso,
  resolveTransactionTime,
} from "@/lib/transactions/time";

describe("IST transaction times", () => {
  it("uses the supplied IST wall-clock time to build an ISO timestamp", () => {
    expect(istDateTimeIso("2026-11-19", "09:00")).toBe("2026-11-19T03:30:00.000Z");
    expect(istDateTimeIso("2026-11-19", "21:15")).toBe("2026-11-19T15:45:00.000Z");
  });

  it("formats transaction times with AM/PM", () => {
    expect(formatIstTime("09:00", "")).toBe("09:00 AM");
    expect(formatIstTime("21:15", "")).toBe("09:15 PM");
  });

  it("returns a valid 24-hour current IST time", () => {
    expect(indiaTimeInputValue(new Date("2026-11-19T04:30:00.000Z"))).toBe("10:00");
  });

  it("derives an existing transaction display time in IST", () => {
    expect(istTimeFromIso("2026-11-19T03:30:00.000Z")).toBe("09:00");
  });

  it("uses the creation time for legacy default transaction times", () => {
    expect(resolveTransactionTime("09:00", "2026-11-19", "2026-11-19T04:30:00.000Z"))
      .toBe("10:00");
    expect(resolveTransactionTime(undefined, "2026-11-19", "2026-11-19T04:30:00.000Z"))
      .toBe("10:00");
  });

  it("preserves an explicitly recorded transaction time", () => {
    expect(resolveTransactionTime("14:25", "2026-11-19T04:30:00.000Z", "2026-11-19T05:30:00.000Z"))
      .toBe("14:25");
  });
});
