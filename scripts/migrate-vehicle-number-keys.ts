import { getLegacyFirestoreDb } from "@/lib/firebase/admin";
import { formatVehicleNumber, normalizeVehicleNumber } from "@/lib/vehicle-number";

async function migrateCollection(collectionName: string) {
  const db = getLegacyFirestoreDb();
  const snapshot = await db.collection(collectionName).get();
  let batch = db.batch();
  let pending = 0;

  for (const document of snapshot.docs) {
    const data = document.data();
    const original = String(data.vehicle_number ?? "");
    if (!original) continue;
    batch.update(document.ref, {
      vehicle_number: formatVehicleNumber(original),
      vehicle_number_key: normalizeVehicleNumber(original),
    });
    pending += 1;
    if (pending === 400) {
      await batch.commit();
      batch = db.batch();
      pending = 0;
    }
  }

  if (pending > 0) await batch.commit();
  console.log(`Processed ${snapshot.docs.length} documents in ${collectionName}.`);
}

async function main() {
  await migrateCollection("vehicle_cards");
  await migrateCollection("job_cards");
  await migrateCollection("jobCardVisits");
  await migrateCollection("expenses");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
