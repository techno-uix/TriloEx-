import { describe, expect, it } from "vitest";
import {
  buildJobPayment,
  calculateJobCardTotal,
  isAllowedJobStatusTransition,
  jobCardNumber,
  nextJobCardSequence,
  normalizeJobStatus,
  transitionJobStatus,
} from "@/lib/job-cards/job-order";

describe("job order helpers", () => {
  it("allocates sequential numeric numbers after legacy and numeric numbers", () => {
    expect(nextJobCardSequence(["JC-2026-00174", "176", "JC-2025-00175"])).toBe(177);
    expect(nextJobCardSequence([])).toBe(175);
    expect(jobCardNumber(175)).toBe("175");
  });

  it("calculates empty, single, many, rounded, and non-deleted totals in cents", () => {
    expect(calculateJobCardTotal([])).toBe(0);
    expect(calculateJobCardTotal([{ amount: 125.5 }])).toBe(125.5);
    expect(calculateJobCardTotal([
      { amount: 125.55 },
      { amount: 200 },
      { amount: 0.1 },
      { amount: Number.NaN },
    ])).toBe(325.65);
    expect(calculateJobCardTotal([
      { amount: 1.005 },
      { amount: 5, deleted: true },
    ])).toBe(1.01);
  });

  it("normalizes legacy statuses and enforces the approved workflow", () => {
    expect(normalizeJobStatus("PENDING")).toBe("Open");
    expect(normalizeJobStatus("WAITING_PARTS")).toBe("In Progress");
    expect(isAllowedJobStatusTransition("Draft", "Open")).toBe(true);
    expect(isAllowedJobStatusTransition("Ready", "In Progress")).toBe(true);
    expect(isAllowedJobStatusTransition("Open", "Delivered")).toBe(false);
    expect(isAllowedJobStatusTransition("Delivered", "Open")).toBe(false);
    expect(isAllowedJobStatusTransition("Open", "Cancelled")).toBe(true);
  });

  it("sets actual delivery time on delivery and keeps it stable", () => {
    const now = "2026-11-12T12:00:00.000Z";
    expect(transitionJobStatus("Ready", "Delivered", "", now)).toEqual({
      status: "Delivered",
      actual_delivery_at: now,
    });
    expect(transitionJobStatus("Ready", "Delivered", "2026-11-12T10:00:00.000Z", now).actual_delivery_at)
      .toBe("2026-11-12T10:00:00.000Z");
    expect(() => transitionJobStatus("Open", "Delivered", "", now)).toThrow(/Cannot change job status/);
  });

  it("builds an income transaction payload from a job card", () => {
    expect(buildJobPayment({
      jobNumber: "175",
      customer: "Mrs. Anu Thomas",
      vehicleNumber: "KL-02-AB-1234",
      amount: 2500,
      date: "2026-11-08",
    })).toMatchObject({
      type: "INCOME",
      income_type: "Service payment",
      customer: "Anu Thomas",
      description: "Job #175 - Mrs. Anu Thomas",
      amount: 2500,
      expense_date: "2026-11-08",
      vehicle_number: "KL-02-AB-1234",
    });
  });
});
