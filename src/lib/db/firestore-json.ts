export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue };

type FirestoreLikeObject = Record<string, unknown> & {
  constructor?: { name?: string };
  get?: () => unknown;
  latitude?: unknown;
  longitude?: unknown;
  nanoseconds?: unknown;
  path?: unknown;
  seconds?: unknown;
  toBase64?: () => string;
  toDate?: () => Date;
};

export function serializeFirestoreValue(value: unknown): JsonValue {
  return serialize(value, new WeakSet<object>());
}

function serialize(value: unknown, seen: WeakSet<object>): JsonValue {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new Error("Firestore data contains a non-finite number.");
    }
    return value;
  }
  if (typeof value === "undefined") return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      throw new Error("Firestore data contains an invalid date.");
    }
    return { $firestoreType: "date", value: value.toISOString() };
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) {
      throw new Error("Firestore data contains a circular reference.");
    }
    seen.add(value);
    const result = value.map((item) => serialize(item, seen));
    seen.delete(value);
    return result;
  }
  if (typeof value !== "object") {
    throw new Error(`Unsupported Firestore value type: ${typeof value}.`);
  }

  if (seen.has(value)) {
    throw new Error("Firestore data contains a circular reference.");
  }
  seen.add(value);

  const object = value as FirestoreLikeObject;
  let result: JsonValue;
  if (
    typeof object.toDate === "function" &&
    typeof object.seconds === "number" &&
    typeof object.nanoseconds === "number"
  ) {
    result = {
      $firestoreType: "timestamp",
      seconds: object.seconds,
      nanoseconds: object.nanoseconds,
    };
  } else if (typeof object.toBase64 === "function") {
    result = {
      $firestoreType: "bytes",
      base64: object.toBase64(),
    };
  } else if (typeof object.path === "string" && typeof object.get === "function") {
    result = {
      $firestoreType: "reference",
      path: object.path,
    };
  } else if (
    object.constructor?.name === "GeoPoint" &&
    typeof object.latitude === "number" &&
    typeof object.longitude === "number"
  ) {
    result = {
      $firestoreType: "geopoint",
      latitude: object.latitude,
      longitude: object.longitude,
    };
  } else {
    const entries: [string, JsonValue][] = [];
    for (const [key, nestedValue] of Object.entries(object)) {
      if (typeof nestedValue !== "undefined") {
        entries.push([key, serialize(nestedValue, seen)]);
      }
    }
    result = Object.fromEntries(entries);
  }

  seen.delete(value);
  return result;
}
