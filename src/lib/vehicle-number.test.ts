import { describe, expect, it } from "vitest";
import { formatVehicleNumber, normalizeVehicleNumber } from "@/lib/vehicle-number";

describe("vehicle number utilities", () => {
  it.each([
    ["KL01AB1234", "KL01AB1234", "KL-01-AB-1234"],
    ["KL-01-AB-1234", "KL01AB1234", "KL-01-AB-1234"],
    ["KL025673", "KL025673", "KL-02-5673"],
    ["KL-02-5673", "KL025673", "KL-02-5673"],
    ["KRD 345", "KRD345", "KRD-345"],
    ["KRD345", "KRD345", "KRD-345"],
    ["TEMP-001", "TEMP001", "TEMP-001"],
    [" kl 01 ab 1234 ", "KL01AB1234", "KL-01-AB-1234"],
    ["", "", ""],
  ])("normalizes and formats %s", (input, key, display) => {
    expect(normalizeVehicleNumber(input)).toBe(key);
    expect(formatVehicleNumber(input)).toBe(display);
  });

  it("preserves unknown and mixed custom registrations", () => {
    expect(normalizeVehicleNumber("  City / 7-X  ")).toBe("CITY7X");
    expect(formatVehicleNumber("  City / 7-X  ")).toBe("CITY7X");
  });
});
