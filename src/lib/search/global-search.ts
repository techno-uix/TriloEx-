export type SearchRole = "MASTER" | "USER";

export function searchRecords(
  records: Array<Record<string, unknown> & { id: string }>,
  query: string,
  fields: string[],
  limit = 5,
) {
  return filterSearchRecords(records, query, fields).slice(0, limit);
}

export function filterSearchRecords(
  records: Array<Record<string, unknown> & { id: string }>,
  query: string,
  fields: string[],
) {
  const normalized = query.trim().toLocaleLowerCase("en-IN");
  if (normalized.length < 2) return [];
  return records.filter((record) => fields.some((field) =>
      String(record[field] ?? "").toLocaleLowerCase("en-IN").includes(normalized),
    ));
}

export function canSearchUserRecords(role: SearchRole) {
  void role;
  return true;
}

export function canSearchJobCard(
  role: SearchRole,
  userId: string,
  card: Record<string, unknown>,
) {
  void role;
  void userId;
  void card;
  return true;
}

export function canSearchTransaction(_userId: string, transaction: Record<string, unknown>) {
  return !transaction.deletedAt &&
    !transaction.deleted_at;
}
