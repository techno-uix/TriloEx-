import type { DocumentTransaction, NeonDocumentStore } from "@/lib/db/document-store";
import { buildJobCardSuggestionIndex } from "@/lib/job-cards/suggestions";
import { clearJobCardSuggestionCache } from "@/lib/job-cards/suggestion-cache";
import type { JobCard } from "@/lib/job-cards/types";

export function writeVisitSuggestionIndex(
  db: NeonDocumentStore,
  transaction: DocumentTransaction,
  visitId: string,
  vehicleId: string,
  visit: JobCard,
  previousIds: string[] = [],
) {
  const entries = buildJobCardSuggestionIndex(visitId, vehicleId, visit);
  previousIds.forEach((id) => transaction.delete(db.collection("jobCardSuggestions").doc(id)));
  entries.forEach((entry) => {
    const { id, ...data } = entry;
    transaction.set(db.collection("jobCardSuggestions").doc(id), data);
  });
  return entries.map((entry) => entry.id);
}

export function invalidateJobCardSuggestions() {
  clearJobCardSuggestionCache();
}
