export function normalizeVehicleNumber(input: string): string {
  return String(input ?? "")
    .normalize("NFKC")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

export function formatVehicleNumber(input: string): string {
  const raw = String(input ?? "").normalize("NFKC").trim();
  if (!raw) return "";

  const compact = normalizeVehicleNumber(raw);
  if (!compact) return "";

  if (/^TEMP[A-Z0-9-]*$/.test(compact)) {
    const suffix = compact.slice(4).replace(/[^A-Z0-9]/g, "");
    return suffix ? `TEMP-${suffix}` : "TEMP";
  }

  const standard = compact.match(/^([A-Z]{2})(\d{2})([A-Z]{1,3})(\d{1,4})$/);
  if (standard) return `${standard[1]}-${standard[2]}-${standard[3]}-${standard[4]}`;

  const numericPlate = compact.match(/^([A-Z]{2})(\d{2})(\d{1,6})$/);
  if (numericPlate) return `${numericPlate[1]}-${numericPlate[2]}-${numericPlate[3]}`;

  const shortPlate = compact.match(/^([A-Z]{1,8})(\d{1,8})$/);
  if (shortPlate) return `${shortPlate[1]}-${shortPlate[2]}`;

  return compact;
}
