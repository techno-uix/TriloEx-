export function isFirestoreQuotaError(error: unknown) {
  if (!error || typeof error !== "object") return false;
  const value = error as { code?: unknown; message?: unknown };
  const code = value.code;
  const message = typeof value.message === "string" ? value.message : "";
  return code === 8 ||
    code === "8" ||
    code === "RESOURCE_EXHAUSTED" ||
    /RESOURCE_EXHAUSTED|quota exceeded/i.test(message);
}
