import { JOB_CARD_SUGGESTION_CACHE_MS } from "@/lib/job-cards/suggestion-config";
import type { RankedSuggestion } from "@/lib/job-cards/suggestions";

const cache = new Map<string, { expiresAt: number; value: RankedSuggestion[] }>();

export function getCachedJobCardSuggestions(key: string) {
  const cached = cache.get(key);
  if (!cached || cached.expiresAt <= Date.now()) {
    cache.delete(key);
    return undefined;
  }
  return cached.value;
}

export function cacheJobCardSuggestions(key: string, value: RankedSuggestion[]) {
  cache.set(key, { value, expiresAt: Date.now() + JOB_CARD_SUGGESTION_CACHE_MS });
}

export function clearJobCardSuggestionCache() {
  cache.clear();
}
