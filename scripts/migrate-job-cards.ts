import { loadEnvConfig } from "@next/env";
import { cert, getApps, initializeApp } from "firebase-admin/app";
import { FieldPath, getFirestore, type QueryDocumentSnapshot } from "firebase-admin/firestore";
import { jobOrderSequence } from "../src/lib/job-cards/job-order";
import { migrationFieldsForJobCard } from "../src/lib/job-cards/migration";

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
  const counterRef = db.collection("operations").doc("jobCardNumberSequence");
  const dryRun = process.argv.includes("--dry-run");
  let cursor: QueryDocumentSnapshot | undefined;
  let scanned = 0;
  let maxNumber = 174;

  while (true) {
    let query = db.collection("job_cards").orderBy(FieldPath.documentId()).limit(400);
    if (cursor) query = query.startAfter(cursor);
    const page = await query.get();
    if (page.empty) break;

    if (!dryRun) {
      const batch = db.batch();
      for (const document of page.docs) {
        batch.set(document.ref, migrationFieldsForJobCard(document.data()), { merge: true });
      }
      await batch.commit();
    }

    for (const document of page.docs) {
      const data = document.data();
      maxNumber = Math.max(
        maxNumber,
        jobOrderSequence(String(data.job_number ?? "")),
        jobOrderSequence(String(data.job_order_no ?? "")),
      );
    }
    scanned += page.size;
    cursor = page.docs[page.docs.length - 1];
    if (page.size < 400) break;
  }

  if (!dryRun) {
    await db.runTransaction(async (transaction) => {
      const current = await transaction.get(counterRef);
      transaction.set(counterRef, {
        lastNumber: Math.max(Number(current.data()?.lastNumber ?? 174), maxNumber),
      }, { merge: true });
    });
  }

  console.log(`${dryRun ? "Would migrate" : "Migrated"} ${scanned} job cards; sequence floor ${maxNumber}.`);
}

void main().catch((error: unknown) => {
  console.error("Job-card migration failed:", error);
  process.exitCode = 1;
});
