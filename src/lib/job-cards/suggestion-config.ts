export const JOB_CARD_SUGGESTION_LIMIT = 8;
export const JOB_CARD_SUGGESTION_DEBOUNCE_MS = 200;
export const JOB_CARD_SUGGESTION_TIMEOUT_MS = 500;
export const JOB_CARD_SUGGESTION_CACHE_MS = 20_000;

export const JOB_CARD_SUGGESTION_WEIGHTS = {
  sameVehicle: 1000,
  sameCustomer: 700,
  sameModel: 500,
  frequency: 35,
  recencyPerDay: 0.35,
  prefix: 900,
  contains: 300,
  fuzzy: 120,
} as const;

export const JOB_CARD_SUGGESTION_FIELDS = [
  "customer_name",
  "phone",
  "address",
  "vehicle_registration",
  "model",
  "chassis",
  "engine",
  "repair",
  "work_done",
  "dealer",
  "shortage_damage",
  "frontman",
] as const;

export type JobCardSuggestionField = (typeof JOB_CARD_SUGGESTION_FIELDS)[number];
