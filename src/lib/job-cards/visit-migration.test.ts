import { describe, expect, it } from "vitest";
import {
  planJobCardVisitMigration,
  visitMigrationSummary,
} from "@/lib/job-cards/visit-migration";

describe("job card visit migration plan", () => {
  it("groups matching registrations, preserves numbers, and reports conflicts", () => {
    const plan = planJobCardVisitMigration([
      {
        id: "older",
        data: {
          vehicle_number: "kl01ab1234",
          job_number: "175",
          chassis_number: "CH-OLD",
          engine_number: "EN-OLD",
          date: "2025-01-01",
          status: "DELIVERED",
        },
      },
      {
        id: "newer",
        data: {
          vehicle_number: "KL-01-AB-1234",
          job_number: "175",
          chassis_number: "CH-NEW",
          engine_number: "EN-NEW",
          date: "2026-01-01",
          status: "OPEN",
        },
      },
    ]);

    expect(plan.groups).toHaveLength(1);
    expect(plan.groups[0].vehicleNumber).toBe("KL-01-AB-1234");
    expect(plan.groups[0].canonical.id).toBe("newer");
    expect(plan.groups[0].visits.map((visit) => visit.jobNumber)).toEqual(["175", "175"]);
    expect(plan.groups[0].visits.every((visit) => visit.legacyNumberDuplicate)).toBe(true);
    expect(plan.groups[0].activeVisitIds).toHaveLength(1);
    expect(plan.groups[0].warnings).toEqual(expect.arrayContaining([
      expect.stringMatching(/Repeated legacy Job Order Nos/),
      expect.stringMatching(/Conflicting chassis/),
      expect.stringMatching(/Conflicting engine/),
    ]));
    expect(visitMigrationSummary(plan)).toMatchObject({ cardsCreated: 1, visitsCreated: 2, skipped: 0 });
  });

  it("keeps missing and unparseable registrations on separate temporary cards", () => {
    const plan = planJobCardVisitMigration([
      { id: "empty-a", data: { vehicle_number: "", job_number: "10" } },
      { id: "empty-b", data: { vehicle_number: "", job_number: "11" } },
      { id: "junk", data: { vehicle_number: "unknown", job_number: "12" } },
    ]);
    expect(plan.groups).toHaveLength(3);
    expect(plan.groups.every((group) => group.placeholderRegistration)).toBe(true);
    expect(new Set(plan.groups.map((group) => group.vehicleNumber)).size).toBe(3);
  });

  it("skips a previously migrated source and duplicate legacy subcollection copies", () => {
    const plan = planJobCardVisitMigration([
      { id: "old", data: { vehicle_number: "KL01AB1234", job_number: "20" } },
      { id: "legacy-old", parentId: "primary", data: { vehicle_number: "KL01AB1234", job_number: "20", source_job_card_id: "old" } },
      { id: "done", data: { vehicle_number: "KL02AB1234", job_number: "21", visit_migration_id: "run-1" } },
      { id: "real-visit", parentId: "primary", data: { vehicle_number: "KL01AB1234", job_number: "19" } },
    ]);
    expect(plan.skipped).toBe(2);
    expect(plan.groups.flatMap((group) => group.visits.map((visit) => visit.id)))
      .toEqual(["old", "real-visit"]);
  });
});
