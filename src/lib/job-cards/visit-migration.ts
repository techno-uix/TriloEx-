import { normalizeJobStatus, jobOrderSequence } from "@/lib/job-cards/job-order";
import { normalizeVehicleRegistration, VEHICLE_REGISTRATION_PATTERN } from "@/lib/transaction-config";
import { normalizeRegistrationKey } from "@/lib/job-cards/visit-domain";
import { isActiveVisitStatus } from "@/lib/job-cards/visit-domain";

export type VisitMigrationSource = {
  id: string;
  parentId?: string;
  data: Record<string, unknown>;
};

export type VisitMigrationVisit = VisitMigrationSource & {
  visitId: string;
  jobNumber: string;
  active: boolean;
  legacyNumberDuplicate: boolean;
};

export type VisitMigrationGroup = {
  vehicleNumber: string;
  canonical: VisitMigrationSource;
  visits: VisitMigrationVisit[];
  warnings: string[];
  placeholderRegistration: boolean;
  activeVisitIds: string[];
};

export type VisitMigrationPlan = {
  groups: VisitMigrationGroup[];
  skipped: number;
  warnings: string[];
  duplicateLegacyNumbers: string[];
};

function sourceDate(source: VisitMigrationSource) {
  return String(source.data.date ?? source.data.updated_at ?? source.data.created_at ?? "");
}

function stableVisitId(source: VisitMigrationSource) {
  const identity = source.parentId ? `${source.parentId}-${source.id}` : source.id;
  return `migrated-${identity.replace(/[^A-Za-z0-9_-]/g, "-")}`;
}

function usableRegistration(value: unknown) {
  const normalized = normalizeVehicleRegistration(String(value ?? ""));
  return VEHICLE_REGISTRATION_PATTERN.test(normalized) ? normalized : "";
}

export function planJobCardVisitMigration(sources: VisitMigrationSource[]): VisitMigrationPlan {
  const grouped = new Map<string, { vehicleNumber: string; placeholder: boolean; sources: VisitMigrationSource[] }>();
  const warnings: string[] = [];
  let skipped = 0;
  const mainCardIds = new Set(sources.filter((source) => !source.parentId).map((source) => source.id));

  for (const source of sources) {
    if (source.data.visit_migration_id) {
      skipped += 1;
      continue;
    }
    if (source.parentId && source.id.startsWith("legacy-")) {
      const sourceCardId = String(source.data.source_job_card_id ?? "");
      if (mainCardIds.has(sourceCardId)) {
        skipped += 1;
        continue;
      }
    }

    const registration = usableRegistration(source.data.vehicle_number);
    const key = registration
      ? `registration:${normalizeRegistrationKey(registration)}`
      : `placeholder:${source.parentId ?? source.id}`;
    const vehicleNumber = registration || `TEMP-${(source.parentId ?? source.id).replace(/[^A-Za-z0-9-]/g, "-")}`;
    if (!registration) {
      warnings.push(`${source.parentId ? `${source.parentId}/${source.id}` : source.id}: registration is empty or unparseable; kept as ${vehicleNumber}.`);
    }
    const group = grouped.get(key) ?? { vehicleNumber, placeholder: !registration, sources: [] };
    group.sources.push(source);
    grouped.set(key, group);
  }

  const duplicateLegacyNumbers = new Set<string>();
  const groups = Array.from(grouped.values()).map((group) => {
    const cards = group.sources.filter((source) => !source.parentId);
    const canonical = [...(cards.length ? cards : group.sources)].sort((left, right) =>
      sourceDate(right).localeCompare(sourceDate(left)),
    )[0];
    const ordered = [...group.sources].sort((left, right) =>
      sourceDate(left).localeCompare(sourceDate(right)) || left.id.localeCompare(right.id),
    );
    const counts = new Map<string, number>();
    for (const source of ordered) {
      const orderNumber = String(source.data.job_number ?? source.data.job_order_no ?? "");
      if (orderNumber) counts.set(orderNumber, (counts.get(orderNumber) ?? 0) + 1);
    }
    const warningsForGroup: string[] = [];
    const repeatedNumbers = [...counts].filter(([, count]) => count > 1).map(([number]) => number);
    if (repeatedNumbers.length) {
      warningsForGroup.push("Repeated legacy Job Order Nos. retained as-is; newly created visits receive unique numbers.");
    }
    const chassis = new Set(ordered.map((source) => String(source.data.chassis_number ?? "")).filter(Boolean));
    const engines = new Set(ordered.map((source) => String(source.data.engine_number ?? "")).filter(Boolean));
    if (chassis.size > 1) warningsForGroup.push("Conflicting chassis numbers preserved in visit snapshots.");
    if (engines.size > 1) warningsForGroup.push("Conflicting engine numbers preserved in visit snapshots.");

    const visits = ordered.map((source) => {
      const jobNumber = String(source.data.job_number ?? source.data.job_order_no ?? "");
      const legacyNumberDuplicate = Boolean(jobNumber && (counts.get(jobNumber) ?? 0) > 1);
      if (legacyNumberDuplicate) duplicateLegacyNumbers.add(jobNumber);
      const status = normalizeJobStatus(source.data.status);
      return {
        ...source,
        visitId: stableVisitId(source),
        jobNumber,
        active: isActiveVisitStatus(status),
        legacyNumberDuplicate,
      };
    });
    const activeVisitIds = visits.filter((visit) => visit.active).map((visit) => visit.visitId);
    if (activeVisitIds.length > 1) {
      warningsForGroup.push(`${activeVisitIds.length} active legacy visits preserved; new visits remain blocked until all are closed.`);
    }
    return {
      vehicleNumber: group.vehicleNumber,
      canonical,
      visits,
      warnings: warningsForGroup,
      placeholderRegistration: group.placeholder,
      activeVisitIds,
    };
  }).sort((left, right) => left.vehicleNumber.localeCompare(right.vehicleNumber));

  return { groups, skipped, warnings, duplicateLegacyNumbers: [...duplicateLegacyNumbers].sort() };
}

export function visitMigrationSummary(plan: VisitMigrationPlan) {
  return {
    cardsCreated: plan.groups.length,
    visitsCreated: plan.groups.reduce((count, group) => count + group.visits.length, 0),
    skipped: plan.skipped,
    warnings: plan.warnings.length + plan.groups.reduce((count, group) => count + group.warnings.length, 0),
  };
}

export function highestLegacyJobNumber(sources: VisitMigrationSource[]) {
  return sources.reduce((maximum, source) => Math.max(
    maximum,
    jobOrderSequence(String(source.data.job_number ?? "")),
    jobOrderSequence(String(source.data.job_order_no ?? "")),
  ), 174);
}
