import { describe, expect, it } from "vitest";
import { planVehicleCardMigration } from "@/lib/job-cards/vehicle-card-migration";

describe("planVehicleCardMigration", () => {
  it("keeps one active vehicle record and retains older matching cards as visit sources", () => {
    const groups = planVehicleCardMigration([
      { id: "older", data: { vehicle_number: "kl01ab1234", date: "2025-01-01", status: "DELIVERED" } },
      { id: "latest", data: { vehicle_number: "KL-01-AB-1234", date: "2026-01-01", status: "READY" } },
      { id: "other", data: { vehicle_number: "KL02AB5678", date: "2024-01-01", status: "Delivered" } },
    ]);

    expect(groups).toHaveLength(2);
    expect(groups[0]).toMatchObject({
      vehicleNumber: "KL-01-AB-1234",
      canonical: { id: "latest" },
      archived: [{ id: "older" }],
    });
  });

  it("chooses the latest completed visit if a vehicle has no active visit", () => {
    const groups = planVehicleCardMigration([
      { id: "first", data: { vehicle_number: "KL01AB1234", date: "2025-01-01", status: "Delivered" } },
      { id: "last", data: { vehicle_number: "KL01AB1234", date: "2026-01-01", status: "Cancelled" } },
    ]);

    expect(groups[0].canonical.id).toBe("last");
    expect(groups[0].archived.map((source) => source.id)).toEqual(["first"]);
  });

  it("flags multiple active cards so the migration does not hide an open repair", () => {
    const groups = planVehicleCardMigration([
      { id: "in-progress", data: { vehicle_number: "KL01AB1234", date: "2025-01-01", status: "IN_PROGRESS" } },
      { id: "ready", data: { vehicle_number: "KL01AB1234", date: "2026-01-01", status: "READY" } },
    ]);

    expect(groups[0].conflictingActiveVisits).toBe(true);
  });

  it("does not group deleted, archived, or invalid-registration records", () => {
    const groups = planVehicleCardMigration([
      { id: "deleted", data: { vehicle_number: "KL01AB1234", deleted_at: "yes" } },
      { id: "archived", data: { vehicle_number: "KL01AB1234", vehicle_card_archive_id: "master" } },
      { id: "invalid", data: { vehicle_number: "not a registration" } },
    ]);

    expect(groups).toEqual([]);
  });
});
