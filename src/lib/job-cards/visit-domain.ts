import type { JobStatus } from "@/lib/types";
import type { JobCardFormValues, CustomerSnapshot, VehicleSnapshot } from "@/lib/job-cards/types";
import type { JobCard } from "@/lib/job-cards/types";
import { normalizeVehicleNumber } from "@/lib/vehicle-number";

type CustomerSnapshotInput = Omit<CustomerSnapshot, "customer_title"> & {
  customer_title?: CustomerSnapshot["customer_title"];
};

export function normalizeRegistrationKey(value: string) {
  return normalizeVehicleNumber(value);
}

export function isActiveVisitStatus(status: JobStatus) {
  return status === "Draft" || status === "Open" || status === "In Progress" || status === "Ready";
}

export function canStartVisit(activeVisitIds: string[], override = false) {
  return override || activeVisitIds.length === 0;
}

export function kilometerWarning(currentKilometers: number, previousKilometers: number) {
  return Number.isFinite(currentKilometers) &&
    Number.isFinite(previousKilometers) &&
    currentKilometers < previousKilometers;
}

export function deriveServiceDueHint(visits: JobCard[], currentKilometers: number) {
  const history = new Map<string, Array<{ label: string; kilometers: number }>>();
  visits.forEach((visit) => {
    if (visit.status === "Draft" || visit.status === "Cancelled") return;
    visit.work_done_items.forEach(({ work_done }) => {
      const key = work_done.normalize("NFKC").toLocaleLowerCase("en-IN")
        .replace(/[^\p{L}\p{M}\p{N}]+/gu, "");
      if (!key || !Number.isFinite(visit.kilometers)) return;
      const entries = history.get(key) ?? [];
      if (!entries.some((entry) => entry.kilometers === visit.kilometers)) {
        entries.push({ label: work_done, kilometers: visit.kilometers });
        history.set(key, entries);
      }
    });
  });
  for (const entries of history.values()) {
    const ordered = [...entries].sort((a, b) => a.kilometers - b.kilometers);
    if (ordered.length < 3) continue;
    const intervals = ordered.slice(1).map((entry, index) => entry.kilometers - ordered[index].kilometers)
      .filter((interval) => interval > 0);
    if (intervals.length < 2) continue;
    const sortedIntervals = intervals.sort((a, b) => a - b);
    const middle = Math.floor(sortedIntervals.length / 2);
    const usualInterval = sortedIntervals.length % 2
      ? sortedIntervals[middle]
      : Math.round((sortedIntervals[middle - 1] + sortedIntervals[middle]) / 2);
    const last = ordered[ordered.length - 1];
    const distance = currentKilometers - last.kilometers;
    if (distance < usualInterval * 0.8) continue;
    return {
      work: last.label,
      lastKilometers: last.kilometers,
      kilometersSince: distance,
      usualInterval,
    };
  }
  return null;
}

export function customerSnapshot(values: CustomerSnapshotInput): CustomerSnapshot {
  return {
    customer_title: values.customer_title ?? "",
    customer_name: values.customer_name,
    customer_address: values.customer_address,
    phone_office: values.phone_office,
    phone_residence: values.phone_residence,
    mobile_number: values.mobile_number,
  };
}

export function vehicleSnapshot(values: Pick<
  JobCardFormValues,
  "vehicle_model" | "vehicle_number" | "vehicle_brand" | "vehicle_type" | "chassis_number" | "engine_number"
>): VehicleSnapshot {
  return {
    vehicle_model: values.vehicle_model,
    vehicle_number: values.vehicle_number,
    vehicle_brand: values.vehicle_brand,
    vehicle_type: values.vehicle_type,
    chassis_number: values.chassis_number,
    engine_number: values.engine_number,
  };
}
