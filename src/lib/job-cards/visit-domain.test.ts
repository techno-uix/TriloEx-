import { describe, expect, it } from "vitest";
import type { JobCard } from "@/lib/job-cards/types";
import {
  canStartVisit,
  customerSnapshot,
  deriveServiceDueHint,
  isActiveVisitStatus,
  kilometerWarning,
  normalizeRegistrationKey,
  vehicleSnapshot,
} from "@/lib/job-cards/visit-domain";

describe("vehicle visit domain", () => {
  it("matches formatted registrations by normalized key", () => {
    const keys = ["kl 01 ab 1234", "KL-01-AB-1234", "KL01AB1234"]
      .map(normalizeRegistrationKey);
    expect(new Set(keys).size).toBe(1);
    expect(keys[0]).toBe("KL01AB1234");
  });

  it("warns for a lower odometer reading without treating it as invalid", () => {
    expect(kilometerWarning(120, 100)).toBe(false);
    expect(kilometerWarning(90, 100)).toBe(true);
  });

  it("blocks active visits unless the caller explicitly overrides", () => {
    expect(canStartVisit([])).toBe(true);
    expect(canStartVisit(["visit-open"])).toBe(false);
    expect(canStartVisit(["visit-open"], true)).toBe(true);
    expect(["Draft", "Open", "In Progress", "Ready"].every((status) =>
      isActiveVisitStatus(status as "Draft" | "Open" | "In Progress" | "Ready"),
    )).toBe(true);
    expect(isActiveVisitStatus("Delivered")).toBe(false);
  });

  it("keeps customer and vehicle snapshots as independent values", () => {
    const values = {
      customer_title: "Mr." as const,
      customer_name: "Old owner",
      customer_address: "Kundara",
      phone_office: "2529250",
      phone_residence: "",
      mobile_number: "9847922771",
      vehicle_model: "Swift",
      vehicle_number: "KL-01-AB-1234",
      vehicle_brand: "",
      vehicle_type: "",
      chassis_number: "CH-1",
      engine_number: "EN-1",
    };
    const customer = customerSnapshot(values);
    const vehicle = vehicleSnapshot(values);

    values.customer_name = "New owner";
    values.vehicle_model = "New model";

    expect(customer.customer_name).toBe("Old owner");
    expect(vehicle.vehicle_model).toBe("Swift");
  });

  it("shows a service interval hint only when repeated completed history supports it", () => {
    const visit = (kilometers: number, status: JobCard["status"] = "Delivered") => ({
      kilometers,
      status,
      work_done_items: [{ work_done: "Oil change", amount: 1000 }],
    } as JobCard);

    expect(deriveServiceDueHint([visit(5000), visit(10000), visit(15000)], 20100)).toMatchObject({
      work: "Oil change",
      lastKilometers: 15000,
      kilometersSince: 5100,
      usualInterval: 5000,
    });
    expect(deriveServiceDueHint([visit(5000), visit(10000), visit(15000, "Draft")], 20100)).toBeNull();
    expect(deriveServiceDueHint([visit(5000), visit(10000)], 20100)).toBeNull();
  });
});
