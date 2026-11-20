import { NextResponse } from "next/server";
import { getCurrentUserProfile } from "@/lib/auth";
import { getFirebaseAdminDb } from "@/lib/firebase/admin";
import { getWithIndexFallback } from "@/lib/firebase/query-with-index-fallback";
import { can } from "@/lib/permissions";
import { normalizeVehicleRegistration } from "@/lib/transaction-config";
import {
  JOB_CARD_SUGGESTION_FIELDS,
  type JobCardSuggestionField,
} from "@/lib/job-cards/suggestion-config";
import { cacheJobCardSuggestions, getCachedJobCardSuggestions } from "@/lib/job-cards/suggestion-cache";
import {
  normalizeSuggestionText,
  rankJobCardSuggestions,
  suggestionTrigrams,
  type SuggestionIndexSource,
} from "@/lib/job-cards/suggestions";
import { normalizeRegistrationKey } from "@/lib/job-cards/visit-domain";

function safeContext(value: string | null) {
  if (!value) return {};
  try {
    const raw = JSON.parse(value) as Record<string, unknown>;
    const text = (key: string) => typeof raw[key] === "string" ? raw[key] as string : "";
    return {
      vehicleId: text("job_card_id"),
      customer: text("customer_id") || text("customer_name"),
      phone: text("mobile") || text("phone"),
      model: text("model"),
      registration: text("regn"),
    };
  } catch {
    return {};
  }
}

async function jobCardSuggestions(
  profileId: string,
  field: JobCardSuggestionField,
  query: string,
  contextValue: string | null,
) {
  const context = safeContext(contextValue);
  const normalizedQuery = field === "vehicle_registration"
    ? normalizeRegistrationKey(query)
    : field === "phone" ? query.replace(/\D/g, "") : normalizeSuggestionText(query);
  if (normalizedQuery.length < (field === "phone" || field === "vehicle_registration" ? 1 : 2)) return [];
  const cacheKey = JSON.stringify([profileId, field, normalizedQuery, context]);
  const cached = getCachedJobCardSuggestions(cacheKey);
  if (cached) return cached;

  const db = getFirebaseAdminDb();
  const index = db.collection("jobCardSuggestions");
  const queries: Promise<FirebaseFirestore.QuerySnapshot>[] = [
    index.where("field", "==", field)
      .where("prefixes", "array-contains", normalizedQuery)
      .limit(100)
      .get(),
  ];
  const trigrams = suggestionTrigrams(normalizedQuery).slice(0, 10);
  if (normalizedQuery.length === 2) {
    queries.push(index.where("field", "==", field)
      .where("bigrams", "array-contains", normalizedQuery)
      .limit(100)
      .get());
  } else if (normalizedQuery.length >= 3 && trigrams.length) {
    queries.push(index.where("field", "==", field)
      .where("trigrams", "array-contains-any", trigrams)
      .limit(100)
      .get());
  }
  const [results, exclusions] = await Promise.all([
    Promise.all(queries),
    db.collection("jobCardSuggestionExclusions")
      .where("user_id", "==", profileId)
      .where("field", "==", field)
      .limit(500)
      .get(),
  ]);
  const documents = new Map<string, SuggestionIndexSource>();
  results.forEach((result) => result.docs.forEach((document) => {
    documents.set(document.id, { id: document.id, ...document.data() } as SuggestionIndexSource);
  }));
  const excluded = new Set(exclusions.docs.map((document) => String(document.data().normalized ?? "")));
  const ranked = rankJobCardSuggestions(
    field,
    query,
    [...documents.values()].filter((item) => !excluded.has(item.normalized)),
    context,
  );
  cacheJobCardSuggestions(cacheKey, ranked);
  return ranked;
}

export async function GET(request: Request) {
  const profile = await getCurrentUserProfile();
  if (!profile) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!can(profile, "viewSuggestions")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const field = searchParams.get("field");
  const query = (searchParams.get("q") ?? "").trim();
  if (JOB_CARD_SUGGESTION_FIELDS.includes(field as JobCardSuggestionField)) {
    try {
      const data = await jobCardSuggestions(
        profile.id,
        field as JobCardSuggestionField,
        query,
        searchParams.get("context"),
      );
      return NextResponse.json({ data });
    } catch (error) {
      console.error("Unable to load job-card suggestions:", profile.id, error);
      return NextResponse.json({ error: "Unable to load suggestions." }, { status: 500 });
    }
  }
  const normalizedQuery = query.toLowerCase();
  if (field !== "vehicle" && field !== "customer") {
    return NextResponse.json({ error: "Unsupported suggestion field." }, { status: 400 });
  }
  try {
    const expenses = getFirebaseAdminDb().collection("expenses");
    const allTransactionsQuery = expenses
      .select("expense_date", "vehicle_number", "customer", "deletedAt", "deleted_at");
    const snapshot = await getWithIndexFallback(
      allTransactionsQuery.orderBy("expense_date", "desc").limit(500),
      allTransactionsQuery,
    );
    const documents = snapshot.docs.sort((left, right) =>
      String(right.data().expense_date ?? "").localeCompare(String(left.data().expense_date ?? "")),
    ).slice(0, 500);
    const property = field === "vehicle" ? "vehicle_number" : "customer";
    const distinct = new Map<string, string>();

    for (const document of documents) {
      const row = document.data();
      if (row.deletedAt || row.deleted_at) continue;
      const rawValue = typeof row[property] === "string" ? row[property].trim() : "";
      const value = rawValue && field === "vehicle"
        ? normalizeVehicleRegistration(rawValue)
        : rawValue;
      if ((!normalizedQuery || value.toLowerCase().includes(normalizedQuery)) && value && !distinct.has(value.toLowerCase())) {
        distinct.set(value.toLowerCase(), value);
      }
      if (distinct.size === 100) break;
    }

    return NextResponse.json({ data: Array.from(distinct.values()) });
  } catch (error) {
    console.error("Unable to load transaction suggestions:", profile.id, error);
    return NextResponse.json({ error: "Unable to load suggestions." }, { status: 500 });
  }
}
