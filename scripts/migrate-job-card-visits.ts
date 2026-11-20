import { createHash } from "node:crypto";
import { loadEnvConfig } from "@next/env";
import { cert, getApps, initializeApp } from "firebase-admin/app";
import { FieldPath, getFirestore } from "firebase-admin/firestore";
import { normalizeJobCardDocument } from "../src/lib/job-cards/migration";
import {
  highestLegacyJobNumber,
  planJobCardVisitMigration,
  type VisitMigrationSource,
} from "../src/lib/job-cards/visit-migration";
import { normalizeRegistrationKey } from "../src/lib/job-cards/visit-domain";
import { calculateJobCardTotal } from "../src/lib/job-cards/job-order";
import { buildJobCardSuggestionIndex } from "../src/lib/job-cards/suggestions";

const migrationId = "vehicle-visits-v1";

function stableKey(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

async function readCollection(
  query: FirebaseFirestore.Query,
): Promise<FirebaseFirestore.QueryDocumentSnapshot[]> {
  const documents: FirebaseFirestore.QueryDocumentSnapshot[] = [];
  let cursor: FirebaseFirestore.QueryDocumentSnapshot | undefined;
  while (true) {
    let pageQuery = query.orderBy(FieldPath.documentId()).limit(400);
    if (cursor) pageQuery = pageQuery.startAfter(cursor);
    const page = await pageQuery.get();
    documents.push(...page.docs);
    if (page.empty || page.size < 400) break;
    cursor = page.docs[page.docs.length - 1];
  }
  return documents;
}

function customerSnapshot(value: ReturnType<typeof normalizeJobCardDocument>) {
  return {
    customer_title: value.customer_title,
    customer_name: value.customer_name,
    customer_address: value.customer_address,
    phone_office: value.phone_office,
    phone_residence: value.phone_residence,
    mobile_number: value.mobile_number,
  };
}

function vehicleSnapshot(value: ReturnType<typeof normalizeJobCardDocument>) {
  return {
    vehicle_model: value.vehicle_model,
    vehicle_number: value.vehicle_number,
    vehicle_brand: value.vehicle_brand,
    vehicle_type: value.vehicle_type,
    chassis_number: value.chassis_number,
    engine_number: value.engine_number,
  };
}

async function main() {
  loadEnvConfig(process.cwd());
  const projectId = process.env.FIREBASE_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, "\n");
  if (!projectId || !clientEmail || !privateKey) {
    throw new Error("Set FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, and FIREBASE_PRIVATE_KEY before migrating.");
  }
  const app = getApps()[0] ?? initializeApp({
    credential: cert({ projectId, clientEmail, privateKey }),
  });
  const db = getFirestore(app);

  const rollbackIndex = process.argv.indexOf("--rollback");
  if (rollbackIndex >= 0) {
    const rollbackId = process.argv[rollbackIndex + 1];
    if (rollbackId !== migrationId) throw new Error(`Pass --rollback ${migrationId} to restore the untouched legacy data.`);
    const [vehicles, visits, registries, mappings, suggestions] = await Promise.all([
      db.collection("vehicle_cards").where("migration_id", "==", rollbackId).get(),
      db.collection("jobCardVisits").where("migration_id", "==", rollbackId).get(),
      db.collection("vehicleCardRegistryV2").where("migration_id", "==", rollbackId).get(),
      db.collection("jobCardMigrationSources").where("migration_id", "==", rollbackId).get(),
      db.collection("jobCardSuggestions").where("migration_id", "==", rollbackId).get(),
    ]);
    const changedVehicle = vehicles.docs.find((doc) =>
      doc.data().updated_at !== doc.data().migration_baseline_updated_at,
    );
    if (changedVehicle) {
      throw new Error(`Rollback stopped: vehicle ${changedVehicle.id} has changed since migration.`);
    }
    const refs = [
      ...vehicles.docs.map((doc) => doc.ref),
      ...visits.docs.map((doc) => doc.ref),
      ...registries.docs.map((doc) => doc.ref),
      ...mappings.docs.map((doc) => doc.ref),
      ...suggestions.docs.map((doc) => doc.ref),
    ];
    for (let offset = 0; offset < refs.length; offset += 400) {
      const batch = db.batch();
      refs.slice(offset, offset + 400).forEach((ref) => batch.delete(ref));
      await batch.commit();
    }
    console.log(`Rollback removed ${vehicles.size} migrated vehicle cards and ${visits.size} visit copies. Legacy job_cards were never modified.`);
    return;
  }

  const dryRun = !process.argv.includes("--apply");
  const [cards, oldVisits] = await Promise.all([
    readCollection(db.collection("job_cards")),
    readCollection(db.collectionGroup("visits")),
  ]);
  const cardIds = new Set(cards.map((card) => card.id));
  const sources: VisitMigrationSource[] = cards.map((document) => ({
    id: document.id,
    data: document.data(),
  }));
  for (const document of oldVisits) {
    const path = document.ref.path.split("/");
    const parentId = path.length >= 4 ? path[path.length - 3] : "";
    if (!cardIds.has(parentId)) continue;
    sources.push({
      id: document.id,
      parentId,
      data: document.data(),
    });
  }

  const plan = planJobCardVisitMigration(sources);
  const warnings = [...plan.warnings, ...plan.groups.flatMap((group) =>
    group.warnings.map((warning) => `${group.vehicleNumber}: ${warning}`),
  )];
  const summary = {
    cardsCreated: plan.groups.length,
    visitsCreated: plan.groups.reduce((count, group) => count + group.visits.length, 0),
    skipped: plan.skipped,
    warnings: warnings.length,
    legacyDuplicateNumbers: plan.duplicateLegacyNumbers.length,
  };
  console.log(`${dryRun ? "Dry run" : "Applying"} migration ${migrationId} to ${projectId}:`, summary);
  warnings.forEach((warning) => console.warn(`WARN: ${warning}`));
  if (dryRun) {
    console.log("No documents changed. Back up Firestore and review this report before passing --apply.");
    return;
  }

  const [existingVehicles, existingVisits, existingSuggestionDocs] = await Promise.all([
    db.collection("vehicle_cards").where("migration_id", "==", migrationId).get(),
    db.collection("jobCardVisits").where("migration_id", "==", migrationId).get(),
    db.collection("jobCardSuggestions").where("migration_id", "==", migrationId).get(),
  ]);
  const existingVehicleIds = new Set(existingVehicles.docs.map((doc) => doc.id));
  const existingVisitIds = new Set(existingVisits.docs.map((doc) => doc.id));
  const existingSuggestionIds = new Set(existingSuggestionDocs.docs.map((doc) => doc.id));
  const now = new Date().toISOString();
  const writes: Array<(batch: FirebaseFirestore.WriteBatch) => void> = [];

  for (const group of plan.groups) {
    const vehicleRef = db.collection("vehicle_cards").doc(group.canonical.id);
    const latestVisit = group.visits[group.visits.length - 1];
    const latest = normalizeJobCardDocument(latestVisit.id, latestVisit.data);
    const canonical = normalizeJobCardDocument(group.canonical.id, group.canonical.data);
    const currentActiveIds = group.activeVisitIds;
    const baselineUpdatedAt = now;
    const vehicleData = {
      vehicle_number: group.vehicleNumber,
      vehicle_model: canonical.vehicle_model,
      vehicle_brand: canonical.vehicle_brand,
      vehicle_type: canonical.vehicle_type,
      chassis_number: canonical.chassis_number,
      engine_number: canonical.engine_number,
      customer_title: latest.customer_title,
      customer_name: latest.customer_name,
      customer_address: latest.customer_address,
      phone_number: latest.mobile_number,
      phone_office: latest.phone_office,
      phone_residence: latest.phone_residence,
      mobile_number: latest.mobile_number,
      kilometers: latest.kilometers,
      latest_visit_id: latestVisit.visitId,
      latest_job_number: latestVisit.jobNumber,
      latest_visit_date: latest.date,
      latest_status: latest.status,
      latest_visit_total: calculateJobCardTotal(latest.work_done_items),
      lifetime_billed: group.visits.reduce((total, visit) => {
        return total + calculateJobCardTotal(normalizeJobCardDocument(visit.id, visit.data).work_done_items);
      }, 0),
      latest_repair_summary: latest.demanded_repairs.filter(Boolean).slice(0, 4).join(" · "),
      active_visit_ids: currentActiveIds,
      visit_count: group.visits.length,
      owner_history: [],
      created_at: canonical.created_at || now,
      updated_at: baselineUpdatedAt,
      is_active: !canonical.deleted_at,
      migration_id: migrationId,
      migration_baseline_updated_at: baselineUpdatedAt,
    };
    const vehiclePath = await vehicleRef.get();
    if (vehiclePath.exists && vehiclePath.data()?.migration_id !== migrationId) {
      throw new Error(`Refusing to overwrite pre-existing vehicle card ${vehicleRef.id}.`);
    }
    if (!existingVehicleIds.has(vehicleRef.id)) {
      writes.push((batch) => batch.set(vehicleRef, vehicleData, { merge: true }));
    }

    const registrationKey = normalizeRegistrationKey(group.vehicleNumber);
    if (registrationKey) {
      const registryRef = db.collection("vehicleCardRegistryV2").doc(registrationKey);
        writes.push((batch) => batch.set(registryRef, {
          vehicle_number: group.vehicleNumber,
          vehicle_card_id: group.canonical.id,
          migration_id: migrationId,
        }, { merge: true }));
    }
    for (const visit of group.visits) {
      const source = normalizeJobCardDocument(visit.id, visit.data);
      const visitRef = db.collection("jobCardVisits").doc(visit.visitId);
        const vehicleFields = new Set([
          "customer_title", "customer_name", "customer_address", "phone_number",
          "phone_office", "phone_residence", "mobile_number", "vehicle_model",
          "vehicle_number", "vehicle_brand", "vehicle_type", "chassis_number", "engine_number",
        ]);
        const visitFields = Object.fromEntries(
          Object.entries(source).filter(([key]) => !vehicleFields.has(key)),
        );
        const suggestions = buildJobCardSuggestionIndex(visit.visitId, group.canonical.id, source);
        const visitData = {
          ...visitFields,
          id: visit.visitId,
          job_card_id: group.canonical.id,
          job_number: visit.jobNumber,
          customer_snapshot: customerSnapshot(source),
          vehicle_snapshot: vehicleSnapshot(source),
          legacy_job_number_duplicate: visit.legacyNumberDuplicate,
          source_job_card_id: visit.parentId ?? visit.id,
          suggestion_index_ids: suggestions.map((entry) => entry.id),
          migrated_at: now,
          migration_id: migrationId,
          created_at: source.created_at || now,
          updated_at: now,
        };
      const existing = await visitRef.get();
      if (existing.exists && existing.data()?.migration_id !== migrationId) {
        throw new Error(`Refusing to overwrite pre-existing visit ${visitRef.id}.`);
      }
      if (!existingVisitIds.has(visitRef.id)) {
        writes.push((batch) => batch.set(visitRef, visitData, { merge: true }));
      }
      for (const entry of suggestions) {
        if (existingSuggestionIds.has(entry.id)) continue;
        const { id: suggestionId, ...suggestionData } = entry;
        writes.push((batch) => batch.set(db.collection("jobCardSuggestions").doc(suggestionId), {
          ...suggestionData,
          migration_id: migrationId,
        }, { merge: true }));
      }
      const mappingRef = db.collection("jobCardMigrationSources").doc(stableKey(
        visit.parentId ? `${visit.parentId}/${visit.id}` : visit.id,
      ));
      writes.push((batch) => batch.set(mappingRef, {
        source_path: visit.parentId
          ? `job_cards/${visit.parentId}/visits/${visit.id}`
          : `job_cards/${visit.id}`,
        vehicle_card_id: group.canonical.id,
        visit_id: visit.visitId,
        migration_id: migrationId,
      }, { merge: true }));
    }
  }

  for (let offset = 0; offset < writes.length; offset += 400) {
    const batch = db.batch();
    writes.slice(offset, offset + 400).forEach((write) => write(batch));
    await batch.commit();
  }
  await db.runTransaction(async (transaction) => {
    const counterRef = db.collection("operations").doc("jobCardNumberSequence");
    const snapshot = await transaction.get(counterRef);
    transaction.set(counterRef, {
      lastNumber: Math.max(Number(snapshot.data()?.lastNumber ?? 174), highestLegacyJobNumber(sources)),
    }, { merge: true });
  });
  const skipped = plan.skipped + existingVehicles.size + existingVisits.size;
  console.log(`Migration complete. Created ${Math.max(0, summary.cardsCreated - existingVehicleIds.size)} vehicle cards; created ${Math.max(0, summary.visitsCreated - existingVisitIds.size)} visits; skipped ${skipped}; warnings ${summary.warnings}.`);
}

void main().catch((error: unknown) => {
  console.error("Job card visit migration failed:", error);
  process.exitCode = 1;
});
