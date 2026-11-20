import { loadEnvConfig } from "@next/env";
import { cert, getApps, initializeApp } from "firebase-admin/app";
import { FieldPath, getFirestore } from "firebase-admin/firestore";
import { jobOrderSequence, vehicleCardRegistryId } from "../src/lib/job-cards/job-order";
import { migrationFieldsForJobCard, normalizeJobCardDocument } from "../src/lib/job-cards/migration";
import { planVehicleCardMigration, type VehicleCardMigrationSource } from "../src/lib/job-cards/vehicle-card-migration";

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
  const dryRun = process.argv.includes("--dry-run");
  const sources: VehicleCardMigrationSource[] = [];
  let cursor: FirebaseFirestore.QueryDocumentSnapshot | undefined;
  let maxNumber = 174;

  while (true) {
    let query = db.collection("job_cards").orderBy(FieldPath.documentId()).limit(400);
    if (cursor) query = query.startAfter(cursor);
    const page = await query.get();
    if (page.empty) break;

    for (const document of page.docs) {
      const data = document.data();
      sources.push({ id: document.id, data });
      maxNumber = Math.max(
        maxNumber,
        jobOrderSequence(String(data.job_number ?? "")),
        jobOrderSequence(String(data.job_order_no ?? "")),
      );
    }
    cursor = page.docs[page.docs.length - 1];
    if (page.size < 400) break;
  }

  const groups = planVehicleCardMigration(sources);
  const duplicateGroups = groups.filter((group) => group.archived.length > 0);
  const conflicts = groups.filter((group) => group.conflictingActiveVisits);
  const archivedCount = duplicateGroups.reduce((count, group) => count + group.archived.length, 0);
  console.log(
    `${dryRun ? "Would consolidate" : "Consolidating"} ${groups.length} vehicle cards; ` +
    `${archivedCount} duplicate visit records will be retained in history; ` +
    `${conflicts.length} vehicles have multiple active cards; sequence floor ${maxNumber}.`,
  );
  if (dryRun) return;
  if (conflicts.length) {
    throw new Error("Resolve vehicles with multiple active job cards before applying this migration.");
  }

  const now = new Date().toISOString();
  const actions: Array<(batch: FirebaseFirestore.WriteBatch) => void> = [];
  for (const group of groups) {
    const canonicalRef = db.collection("job_cards").doc(group.canonical.id);
    const visitCount = Math.max(
      Number(group.canonical.data.visit_count ?? 1),
      group.archived.length + 1,
    );
    actions.push((batch) => batch.set(canonicalRef, {
      ...migrationFieldsForJobCard(group.canonical.data),
      vehicle_number: group.vehicleNumber,
      schema_version: 3,
      visit_count: visitCount,
    }, { merge: true }));
    actions.push((batch) => batch.set(
      db.collection("vehicleCardRegistry").doc(vehicleCardRegistryId(group.vehicleNumber)),
      {
        vehicle_number: group.vehicleNumber,
        job_card_id: group.canonical.id,
        updated_at: now,
      },
      { merge: true },
    ));

    group.archived.forEach((source, index) => {
      const sourceDate = String(source.data.updated_at ?? source.data.date ?? now);
      const archivedAt = Number.isFinite(Date.parse(sourceDate))
        ? new Date(sourceDate).toISOString()
        : now;
      const visitRef = canonicalRef.collection("visits").doc(`legacy-${source.id}`);
      const visit = normalizeJobCardDocument(source.id, source.data);
      actions.push((batch) => batch.set(visitRef, {
        ...visit,
        visit_number: index + 1,
        archived_at: archivedAt,
        archived_by: "migration",
        source_job_card_id: source.id,
      }, { merge: true }));
      actions.push((batch) => batch.set(db.collection("job_cards").doc(source.id), {
        vehicle_card_archive_id: group.canonical.id,
        vehicle_card_archived_at: now,
      }, { merge: true }));
    });
  }

  for (let offset = 0; offset < actions.length; offset += 400) {
    const batch = db.batch();
    for (const write of actions.slice(offset, offset + 400)) write(batch);
    await batch.commit();
  }

  await db.runTransaction(async (transaction) => {
    const counterRef = db.collection("operations").doc("jobCardNumberSequence");
    const current = await transaction.get(counterRef);
    transaction.set(counterRef, {
      lastNumber: Math.max(Number(current.data()?.lastNumber ?? 174), maxNumber),
    }, { merge: true });
  });
  console.log(`Consolidated ${groups.length} vehicle cards; retained ${archivedCount} previous visits.`);
}

void main().catch((error: unknown) => {
  console.error("Vehicle-card migration failed:", error);
  process.exitCode = 1;
});
