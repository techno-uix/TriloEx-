import { normalizeJobStatus } from "@/lib/job-cards/job-order";
import { normalizeVehicleRegistration, VEHICLE_REGISTRATION_PATTERN } from "@/lib/transaction-config";

export type VehicleCardMigrationSource = {
  id: string;
  data: Record<string, unknown>;
};

export type VehicleCardMigrationGroup = {
  vehicleNumber: string;
  canonical: VehicleCardMigrationSource;
  archived: VehicleCardMigrationSource[];
  conflictingActiveVisits: boolean;
};

function visitSortValue(source: VehicleCardMigrationSource) {
  return String(source.data.updated_at ?? source.data.date ?? source.data.created_at ?? "");
}

export function planVehicleCardMigration(
  sources: VehicleCardMigrationSource[],
): VehicleCardMigrationGroup[] {
  const grouped = new Map<string, VehicleCardMigrationSource[]>();
  for (const source of sources) {
    if (source.data.deleted_at || source.data.vehicle_card_archive_id) continue;
    const vehicleNumber = normalizeVehicleRegistration(String(source.data.vehicle_number ?? ""));
    if (!VEHICLE_REGISTRATION_PATTERN.test(vehicleNumber)) continue;
    const group = grouped.get(vehicleNumber) ?? [];
    group.push(source);
    grouped.set(vehicleNumber, group);
  }

  return Array.from(grouped, ([vehicleNumber, group]) => {
    const sorted = [...group].sort((left, right) => visitSortValue(right).localeCompare(visitSortValue(left)));
    const activeVisits = sorted.filter((source) => {
      const status = normalizeJobStatus(source.data.status);
      return status !== "Delivered" && status !== "Cancelled";
    });
    const canonical = activeVisits[0] ?? sorted[0];
    return {
      vehicleNumber,
      canonical,
      archived: sorted.filter((source) => source.id !== canonical.id).sort((a, b) =>
        visitSortValue(a).localeCompare(visitSortValue(b)),
      ),
      conflictingActiveVisits: activeVisits.length > 1,
    };
  }).sort((left, right) => left.vehicleNumber.localeCompare(right.vehicleNumber));
}
