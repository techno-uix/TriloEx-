import { createHash } from "node:crypto";
import type { JobCard } from "@/lib/job-cards/types";
import { JOB_CARD_SUGGESTION_LIMIT, JOB_CARD_SUGGESTION_WEIGHTS, type JobCardSuggestionField } from "@/lib/job-cards/suggestion-config";
import { normalizeRegistrationKey } from "@/lib/job-cards/visit-domain";

export type SuggestionIndexSource = {
  id: string;
  visit_id: string;
  vehicle_id: string;
  field: JobCardSuggestionField;
  value: string;
  normalized: string;
  prefixes: string[];
  bigrams: string[];
  trigrams: string[];
  customer_name: string;
  address: string;
  phone_office: string;
  phone_residence: string;
  customer_norm: string;
  phone: string;
  phone_norm: string;
  model: string;
  model_norm: string;
  registration: string;
  registration_norm: string;
  date: string;
  amount?: number;
};

export type RankedSuggestion = {
  value: string;
  label: string;
  source: string;
  score: number;
  extra: Record<string, unknown>;
};

export function normalizeSuggestionText(value: string) {
  return value.normalize("NFKC").toLocaleLowerCase("en-IN")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, "");
}

export function suggestionTrigrams(value: string) {
  const chars = Array.from(normalizeSuggestionText(value));
  if (!chars.length) return [];
  if (chars.length <= 3) return [chars.join("")];
  return Array.from({ length: chars.length - 2 }, (_, index) => chars.slice(index, index + 3).join(""));
}

function prefixes(value: string) {
  const chars = Array.from(value);
  return Array.from({ length: Math.min(chars.length, 40) }, (_, index) => chars.slice(0, index + 1).join(""));
}

function bigrams(value: string) {
  const chars = Array.from(value);
  return chars.length < 2
    ? []
    : Array.from({ length: Math.min(chars.length - 1, 200) }, (_, index) => chars.slice(index, index + 2).join(""));
}

function isJunk(value: string) {
  const normalized = normalizeSuggestionText(value);
  return Array.from(normalized).length < 2 ||
    /^(?:test|testing|dummy|junk|n\/a|none|unknown|na)+$/i.test(value.trim());
}

function indexId(visitId: string, field: string, normalized: string, index: number) {
  return createHash("sha256").update(`${visitId}\u0000${field}\u0000${normalized}\u0000${index}`).digest("hex");
}

export function buildJobCardSuggestionIndex(
  visitId: string,
  vehicleId: string,
  visit: JobCard,
) {
  if (visit.status === "Draft" || visit.status === "Cancelled") return [];
  const values: Array<{ field: JobCardSuggestionField; value: string; amount?: number }> = [];
  const add = (field: JobCardSuggestionField, value: string, amount?: number) => {
    const trimmed = value.trim().replace(/\s+/gu, " ");
    if (!trimmed || isJunk(trimmed)) return;
    values.push({ field, value: trimmed, amount });
  };
  add("customer_name", visit.customer_name);
  for (const phone of [visit.mobile_number, visit.phone_office, visit.phone_residence]) {
    add("phone", phone);
  }
  for (const line of visit.customer_address.split(/[\n,]+/u)) add("address", line);
  add("address", visit.customer_address);
  add("vehicle_registration", visit.vehicle_number);
  add("model", visit.vehicle_model);
  add("chassis", visit.chassis_number);
  add("engine", visit.engine_number);
  for (const repair of visit.demanded_repairs) add("repair", repair);
  for (const work of visit.work_done_items) add("work_done", work.work_done, work.amount);
  add("dealer", visit.dealer_name);
  add("shortage_damage", visit.shortage_damage_notes);
  add("frontman", visit.frontman_name);

  const customerNorm = normalizeSuggestionText(visit.customer_name);
  const phoneNorm = visit.mobile_number.replace(/\D/g, "");
  const modelNorm = normalizeSuggestionText(visit.vehicle_model);
  const registrationNorm = normalizeRegistrationKey(visit.vehicle_number);
  return values.slice(0, 250).map(({ field, value, amount }, index): SuggestionIndexSource => {
    const normalized = field === "vehicle_registration"
      ? registrationNorm
      : field === "phone" ? value.replace(/\D/g, "") : normalizeSuggestionText(value);
    return {
      id: indexId(visitId, field, normalized, index),
      visit_id: visitId,
      vehicle_id: vehicleId,
      field,
      value,
      normalized,
      prefixes: prefixes(normalized),
      bigrams: bigrams(normalized),
      trigrams: suggestionTrigrams(normalized).slice(0, 200),
      customer_name: visit.customer_name,
      address: visit.customer_address,
      phone_office: visit.phone_office,
      phone_residence: visit.phone_residence,
      customer_norm: customerNorm,
      phone: visit.mobile_number,
      phone_norm: phoneNorm,
      model: visit.vehicle_model,
      model_norm: modelNorm,
      registration: visit.vehicle_number,
      registration_norm: registrationNorm,
      date: visit.date,
      ...(amount === undefined ? {} : { amount }),
    };
  });
}

function levenshtein(left: string, right: string) {
  const a = Array.from(left);
  const b = Array.from(right);
  if (a.length > 40 || b.length > 40) return 41;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let row = 1; row <= a.length; row += 1) {
    const current = [row];
    for (let column = 1; column <= b.length; column += 1) {
      current[column] = Math.min(
        current[column - 1] + 1,
        previous[column] + 1,
        previous[column - 1] + (a[row - 1] === b[column - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return previous[b.length];
}

function closestMatchDistance(query: string, candidate: string) {
  const queryLength = Array.from(query).length;
  const chars = Array.from(candidate);
  let minimum = Number.POSITIVE_INFINITY;
  for (let length = Math.max(1, queryLength - 1); length <= queryLength + 1; length += 1) {
    for (let start = 0; start + length <= chars.length; start += 1) {
      minimum = Math.min(minimum, levenshtein(query, chars.slice(start, start + length).join("")));
    }
  }
  return minimum;
}

function median(values: number[]) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return undefined;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export function rankJobCardSuggestions(
  field: JobCardSuggestionField,
  query: string,
  sources: SuggestionIndexSource[],
  context: { vehicleId?: string; customer?: string; phone?: string; model?: string; registration?: string } = {},
): RankedSuggestion[] {
  const normalizedQuery = field === "vehicle_registration"
    ? normalizeRegistrationKey(query)
    : field === "phone" ? query.replace(/\D/g, "") : normalizeSuggestionText(query);
  if (!normalizedQuery) return [];
  const groups = new Map<string, SuggestionIndexSource[]>();
  for (const source of sources) {
    const key = source.normalized;
    if (!key) continue;
    const group = groups.get(key) ?? [];
    group.push(source);
    groups.set(key, group);
  }

  const now = Date.now();
  const ranked: Array<{ suggestion: RankedSuggestion; matchRank: number }> = [];
  for (const [normalized, entries] of groups) {
    const prefix = normalized.startsWith(normalizedQuery);
    const contains = !prefix && normalized.includes(normalizedQuery);
    const distance = closestMatchDistance(normalizedQuery, normalized);
    const fuzzy = !prefix && !contains && distance <= Math.max(1, Math.floor(normalizedQuery.length / 3));
    if (!prefix && !contains && !fuzzy) continue;
    const frequency = entries.length;
    const mostRecent = entries.reduce((value, entry) => Math.max(value, Date.parse(entry.date) || 0), 0);
    const daysOld = mostRecent ? Math.max(0, (now - mostRecent) / 86_400_000) : 3650;
    const sameVehicle = context.vehicleId ? entries.some((entry) => entry.vehicle_id === context.vehicleId) : false;
    const customerNorm = context.customer ? normalizeSuggestionText(context.customer) : "";
    const phoneNorm = context.phone ? context.phone.replace(/\D/g, "") : "";
    const sameCustomer = Boolean(customerNorm && entries.some((entry) => entry.customer_norm === customerNorm)) ||
      Boolean(phoneNorm && entries.some((entry) => entry.phone_norm === phoneNorm));
    const modelNorm = context.model ? normalizeSuggestionText(context.model) : "";
    const sameModel = Boolean(modelNorm && entries.some((entry) => entry.model_norm === modelNorm));
    const score =
      (sameVehicle ? JOB_CARD_SUGGESTION_WEIGHTS.sameVehicle : 0) +
      (sameCustomer ? JOB_CARD_SUGGESTION_WEIGHTS.sameCustomer : 0) +
      (sameModel ? JOB_CARD_SUGGESTION_WEIGHTS.sameModel : 0) +
      Math.log2(frequency + 1) * JOB_CARD_SUGGESTION_WEIGHTS.frequency +
      Math.max(0, 3650 - daysOld) * JOB_CARD_SUGGESTION_WEIGHTS.recencyPerDay +
      (prefix ? JOB_CARD_SUGGESTION_WEIGHTS.prefix : contains ? JOB_CARD_SUGGESTION_WEIGHTS.contains : JOB_CARD_SUGGESTION_WEIGHTS.fuzzy - distance);
    const casings = new Map<string, number>();
    entries.forEach((entry) => casings.set(entry.value, (casings.get(entry.value) ?? 0) + 1));
    const value = [...casings].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
    const labelSource = sameVehicle ? "This vehicle" : sameCustomer ? "Same customer" : sameModel ? "Same model" : "Frequent";
    const extra: Record<string, unknown> = {};

    if (field === "customer_name") {
      const record = entries.sort((a, b) => b.date.localeCompare(a.date))[0];
      extra.address = record.address;
      extra.phone = record.phone;
      extra.phone_office = record.phone_office;
      extra.phone_residence = record.phone_residence;
      extra.mobile_number = record.phone;
      extra.vehicle_id = record.vehicle_id;
      extra.registration = record.registration;
      extra.model = record.model;
    }
    if (field === "phone") {
      const record = [...entries].sort((a, b) => b.date.localeCompare(a.date))[0];
      extra.customer_name = record.customer_name;
      extra.address = record.address;
      extra.phone_office = record.phone_office;
      extra.phone_residence = record.phone_residence;
      extra.mobile_number = record.phone;
      extra.vehicle_id = record.vehicle_id;
      extra.registration = record.registration;
      extra.model = record.model;
    }
    if (field === "work_done") {
      const vehicleEntries = context.vehicleId
        ? entries.filter((entry) => entry.vehicle_id === context.vehicleId && Number.isFinite(entry.amount))
          .sort((a, b) => b.date.localeCompare(a.date))
        : [];
      const amounts = entries.flatMap((entry) =>
        Number.isFinite(entry.amount) ? [Number(entry.amount)] : [],
      );
      if (vehicleEntries[0]) {
        extra.vehicle_last_amount = vehicleEntries[0].amount;
        extra.amount_source = "This vehicle";
      } else {
        const amount = median(amounts);
        if (amount !== undefined) {
          extra.amount_suggestion = amount;
          extra.amount_source = "Overall median";
        }
      }
    }
    if (field === "chassis" || field === "engine") {
      const other = entries.find((entry) =>
        entry.vehicle_id !== context.vehicleId &&
        entry.normalized === normalized,
      );
      if (other) extra.warning = `This value is already associated with ${other.registration}.`;
    }
    if (field === "vehicle_registration") {
      const record = entries[0];
      extra.vehicle_id = record.vehicle_id;
      extra.model = record.model;
      extra.customer_name = record.customer_name;
      extra.last_visit_date = record.date;
    }
    ranked.push({
      suggestion: { value, label: value, source: labelSource, score, extra },
      matchRank: prefix ? 0 : contains ? 1 : 2,
    });
  }
  return ranked
    .sort((a, b) => a.matchRank - b.matchRank || b.suggestion.score - a.suggestion.score ||
      a.suggestion.value.localeCompare(b.suggestion.value))
    .slice(0, JOB_CARD_SUGGESTION_LIMIT)
    .map(({ suggestion }) => suggestion);
}
