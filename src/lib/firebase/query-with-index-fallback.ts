import type { Query } from "firebase-admin/firestore";

function isMissingIndexError(error: unknown) {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { code?: unknown; message?: unknown };
  const code = candidate.code;
  const message = typeof candidate.message === "string" ? candidate.message : "";
  return (code === 9 || code === "failed-precondition") && /requires an index/i.test(message);
}

export async function getWithIndexFallback<T>(
  indexedQuery: Query<T>,
  fallbackQuery: Query<T>,
) {
  try {
    return await indexedQuery.get();
  } catch (error) {
    if (!isMissingIndexError(error)) throw error;
    console.warn("Firestore composite index is unavailable; using the slower scoped query fallback.");
    return fallbackQuery.get();
  }
}
