const TOP_LEVEL_COLLECTIONS = new Set([
  "apiWriteLimits",
  "auditLogs",
  "expenses",
  "invoices",
  "jobCardMigrationSources",
  "jobCardSuggestionExclusions",
  "jobCardSuggestions",
  "jobCardVisits",
  "job_cards",
  "operations",
  "passwordResetCooldowns",
  "userAdminState",
  "users",
  "vehicleCardRegistry",
  "vehicleCardRegistryV2",
  "vehicle_cards",
]);

export interface BackfillOptions {
  collection: string;
  mode: "dry-run" | "write";
  limit?: number;
  confirmFull: boolean;
  preserveExisting: boolean;
}

export function parseBackfillOptions(args: string[]): BackfillOptions {
  let collection: string | undefined;
  let mode: BackfillOptions["mode"] | undefined;
  let limit: number | undefined;
  let limitProvided = false;
  let confirmFull = false;
  let preserveExisting = false;

  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--collection") {
      if (collection || !args[index + 1]) {
        throw new Error("Provide exactly one --collection value.");
      }
      collection = args[++index];
    } else if (argument === "--dry-run" || argument === "--write") {
      if (mode) throw new Error("Choose either --dry-run or --write, not both.");
      mode = argument === "--dry-run" ? "dry-run" : "write";
    } else if (argument === "--limit") {
      if (limitProvided) throw new Error("Provide --limit at most once.");
      limitProvided = true;
      const value = Number(args[++index]);
      if (!Number.isSafeInteger(value) || value < 1 || value > 100_000) {
        throw new Error("--limit must be an integer from 1 to 100000.");
      }
      limit = value;
    } else if (argument === "--confirm-full") {
      if (confirmFull) throw new Error("Provide --confirm-full at most once.");
      confirmFull = true;
    } else if (argument === "--preserve-existing") {
      if (preserveExisting) throw new Error("Provide --preserve-existing at most once.");
      preserveExisting = true;
    } else {
      throw new Error(`Unknown backfill option: ${argument}`);
    }
  }

  if (!collection || !isAllowedCollection(collection)) {
    throw new Error("Choose a known Firestore collection using --collection.");
  }
  if (!mode) throw new Error("Choose --dry-run or --write explicitly.");
  if (mode === "dry-run" && limit === undefined) {
    throw new Error("A bounded --limit is required for --dry-run.");
  }
  if (mode === "write" && limit === undefined && !confirmFull) {
    throw new Error("A full collection import requires the explicit --confirm-full flag.");
  }
  if (preserveExisting && mode !== "write") {
    throw new Error("--preserve-existing can only be used with --write.");
  }
  if (confirmFull && limit !== undefined) {
    throw new Error("--confirm-full cannot be combined with --limit.");
  }

  return { collection, mode, limit, confirmFull, preserveExisting };
}

function isAllowedCollection(collection: string) {
  return TOP_LEVEL_COLLECTIONS.has(collection) ||
    /^job_cards\/[A-Za-z0-9_-]+\/(?:visits|invoices)$/.test(collection);
}
