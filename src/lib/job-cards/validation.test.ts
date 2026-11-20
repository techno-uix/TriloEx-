import { describe, expect, it } from "vitest";
import {
  isValidIndianMobile,
  jobCardSchema,
  normalizeIndianMobile,
} from "@/lib/job-cards/validation";
import {
  migrationFieldsForJobCard,
  normalizeJobCardDocument,
} from "@/lib/job-cards/migration";

const validJobCard = {
  date: "2026-11-12",
  job_order_time: "20:53",
  customer_name: "Anu Thomas",
  mobile_number: "+91 98479 27711",
  vehicle_model: "Swift",
  vehicle_number: "kl01ab1234",
  kilometers: 12000,
  fuel_level: "1/2",
  status: "Open",
};

describe("job card validation", () => {
  it("normalizes and validates Indian mobile numbers", () => {
    expect(normalizeIndianMobile("+91 98479 27711")).toBe("9847927711");
    expect(isValidIndianMobile("09847927711")).toBe(true);
    expect(isValidIndianMobile("1234567890")).toBe(false);
    expect(isValidIndianMobile("call 9847927711")).toBe(false);
    expect(jobCardSchema.safeParse(validJobCard).success).toBe(true);
  });

  it("normalizes registration, requires whole nonnegative kilometers, and validates fuel", () => {
    const parsed = jobCardSchema.parse(validJobCard);
    expect(parsed.vehicle_number).toBe("KL-01-AB-1234");
    expect(jobCardSchema.safeParse({ ...validJobCard, kilometers: 1.5 }).success).toBe(false);
    expect(jobCardSchema.safeParse({ ...validJobCard, kilometers: -1 }).success).toBe(false);
    expect(jobCardSchema.safeParse({ ...validJobCard, fuel_level: "LOW" }).success).toBe(false);
  });

  it("requires amounts to be nonnegative and have at most two decimals", () => {
    expect(jobCardSchema.safeParse({
      ...validJobCard,
      work_done_items: [{ work_done: "Oil filter", amount: "12.50" }],
    }).success).toBe(true);
    expect(jobCardSchema.safeParse({
      ...validJobCard,
      work_done_items: [{ work_done: "Oil filter", amount: "12.555" }],
    }).success).toBe(false);
    expect(jobCardSchema.safeParse({
      ...validJobCard,
      work_done_items: [{ work_done: "Oil filter", amount: -1 }],
    }).success).toBe(false);
  });

  it("normalizes legacy documents without losing existing fields", () => {
    expect(normalizeJobCardDocument("old-card", {
      job_number: "JC-2025-00174",
      date: "2025-01-15T00:00:00.000Z",
      customer_name: "Legacy Customer",
      phone_number: "9847927711",
      vehicle_number: "kl02ab1234",
      status: "WAITING_PARTS",
      fuel_level: "½",
      vehicle_checklist: { toolkit: true },
      complaint_description: "Noise on startup",
      work_done_items: [{ work_done: "Inspection", amount: 10 }],
      custom_legacy_field: "kept",
    })).toMatchObject({
      id: "old-card",
      job_number: "JC-2025-00174",
      job_order_no: 174,
      date: "2025-01-15",
      mobile_number: "9847927711",
      status: "In Progress",
      fuel_level: "1/2",
      vehicle_checklist: { toolkit: true },
      demanded_repairs: ["Noise on startup"],
      custom_legacy_field: "kept",
    });
  });

  it("migrates legacy fields additively and preserves the old order number and status", () => {
    const fields = migrationFieldsForJobCard({
      job_number: "JC-2025-00179",
      status: "WAITING_PARTS",
      phone_number: "9847927711",
      complaint_description: "Inspect steering",
      vehicle_checklist: { toolkit: true },
      existing_custom_data: "unchanged",
    });
    expect(fields).toMatchObject({
      schema_version: 3,
      job_order_no: 179,
      status: "In Progress",
      legacy_status: "WAITING_PARTS",
      mobile_number: "9847927711",
      demanded_repairs: ["Inspect steering"],
      vehicle_checklist: { toolkit: true },
      vehicle_checklist_details: { toolkit: { checked: true, note: "", quantity: "" } },
    });
    expect(fields).not.toHaveProperty("job_number");
    expect(fields).not.toHaveProperty("existing_custom_data");
  });
});
