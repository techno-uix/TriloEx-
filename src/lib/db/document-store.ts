import "server-only";
import { randomUUID } from "node:crypto";
import type { PoolClient, QueryResultRow } from "pg";
import { getNeonPool } from "@/lib/db/neon";
import { serializeFirestoreValue, type JsonValue } from "@/lib/db/firestore-json";

type DocumentData = Record<string, unknown>;
type Direction = "asc" | "desc";
type WhereOperator = "==" | "array-contains" | "array-contains-any";
type DocumentRow = QueryResultRow & { document_id: string; data: JsonValue };

type QueryFilter = {
  field: string;
  operator: WhereOperator;
  value: unknown;
};

type QueryOrder = {
  field: string;
  direction: Direction;
};

type WriteOperation =
  | { kind: "set"; ref: DocumentReference; data: DocumentData; merge: boolean }
  | { kind: "create"; ref: DocumentReference; data: DocumentData }
  | { kind: "update"; ref: DocumentReference; data: DocumentData }
  | { kind: "delete"; ref: DocumentReference };

type IncrementTransform = { readonly __documentStoreTransform: "increment"; readonly amount: number };
type WriteOptions = { merge?: boolean };

export const DOCUMENT_ID_FIELD = "__name__";

class Timestamp {
  readonly seconds: number;
  readonly nanoseconds: number;

  private constructor(milliseconds: number) {
    this.seconds = Math.floor(milliseconds / 1000);
    this.nanoseconds = Math.floor((milliseconds - this.seconds * 1000) * 1_000_000);
  }

  static fromMillis(milliseconds: number) {
    if (!Number.isFinite(milliseconds)) throw new Error("Imported timestamp is invalid.");
    return new Timestamp(milliseconds);
  }

  static fromDate(value: Date) {
    return Timestamp.fromMillis(value.getTime());
  }

  toMillis() {
    return this.seconds * 1000 + this.nanoseconds / 1_000_000;
  }

  toDate() {
    return new Date(this.toMillis());
  }
}

class GeoPoint {
  constructor(
    readonly latitude: number,
    readonly longitude: number,
  ) {}
}

class ImportedBytes {
  constructor(private readonly base64: string) {}

  toBase64() {
    return this.base64;
  }
}

export function increment(amount: number): IncrementTransform {
  if (!Number.isFinite(amount)) throw new Error("Increment amount must be finite.");
  return { __documentStoreTransform: "increment", amount };
}

export class DocumentSnapshot {
  readonly exists: boolean;

  constructor(
    readonly ref: DocumentReference,
    private readonly value: DocumentData | undefined,
  ) {
    this.exists = value !== undefined;
  }

  get id() {
    return this.ref.id;
  }

  data() {
    return this.value;
  }
}

export class QueryDocumentSnapshot extends DocumentSnapshot {
  constructor(ref: DocumentReference, private readonly resultData: DocumentData) {
    super(ref, resultData);
  }

  override data(): DocumentData {
    return this.resultData;
  }
}

export class QuerySnapshot {
  readonly docs: QueryDocumentSnapshot[];
  readonly size: number;
  readonly empty: boolean;

  constructor(docs: QueryDocumentSnapshot[]) {
    this.docs = docs;
    this.size = docs.length;
    this.empty = docs.length === 0;
  }

  forEach(callback: (document: QueryDocumentSnapshot) => void) {
    this.docs.forEach(callback);
  }
}

export class Query {
  constructor(
    protected readonly collectionPath: string,
    protected readonly filters: QueryFilter[] = [],
    protected readonly orders: QueryOrder[] = [],
    protected readonly maximum?: number,
    protected readonly selectedFields?: string[],
    protected readonly cursor?: unknown[],
  ) {}

  where(field: string, operator: WhereOperator, value: unknown): Query {
    return this.copy({ filters: [...this.filters, { field, operator, value }] });
  }

  orderBy(field: string, direction: Direction = "asc"): Query {
    return this.copy({ orders: [...this.orders, { field, direction }] });
  }

  limit(maximum: number): Query {
    if (!Number.isSafeInteger(maximum) || maximum < 0) {
      throw new Error("Query limit must be a non-negative integer.");
    }
    return this.copy({ maximum });
  }

  select(...fields: string[]): Query {
    return this.copy({ selectedFields: fields });
  }

  startAfter(...values: unknown[]): Query {
    return this.copy({ cursor: values });
  }

  async get(): Promise<QuerySnapshot> {
    return this.execute();
  }

  async execute(
    client?: PoolClient,
    overlay?: Map<string, WriteOperation[]>,
  ): Promise<QuerySnapshot> {
    const executor = client ?? getNeonPool();
    const result = await executor.query<DocumentRow>(
      "SELECT document_id, data FROM app_documents WHERE collection_path = $1",
      [this.collectionPath],
    );
    const dataById = new Map<string, DocumentData>();
    for (const row of result.rows) {
      dataById.set(row.document_id, deserializeValue(row.data) as DocumentData);
    }

    if (overlay) {
      for (const [path, operations] of overlay) {
        const [collectionPath, id] = splitDocumentPath(path);
        if (collectionPath !== this.collectionPath) continue;
        const current = dataById.get(id);
        const updated = applyOperations(current, operations);
        if (updated === undefined) dataById.delete(id);
        else dataById.set(id, updated);
      }
    }

    let rows = [...dataById.entries()].map(([id, data]) => ({ id, data }));
    rows = rows.filter(({ id, data }) => this.filters.every((filter) => matchesFilter(id, data, filter)));
    rows = rows.filter(({ data }) => this.orders.every(({ field }) =>
      field === DOCUMENT_ID_FIELD || field === "documentId" || getField(data, field) !== undefined,
    ));

    if (this.orders.length > 0) {
      rows.sort((left, right) => compareRows(left, right, this.orders));
    } else {
      rows.sort((left, right) => left.id.localeCompare(right.id));
    }
    if (this.cursor) {
      rows = rows.filter((row) => isAfterCursor(row, this.orders, this.cursor ?? []));
    }
    if (this.maximum !== undefined) rows = rows.slice(0, this.maximum);

    const docs = rows.map(({ id, data }) => {
      const selected = this.selectedFields
        ? Object.fromEntries(this.selectedFields
            .map((field) => [field, getField(data, field)] as const)
            .filter((entry) => entry[1] !== undefined))
        : data;
      return new QueryDocumentSnapshot(new DocumentReference(this.collectionPath, id), selected);
    });
    return new QuerySnapshot(docs);
  }

  protected copy(changes: {
    filters?: QueryFilter[];
    orders?: QueryOrder[];
    maximum?: number;
    selectedFields?: string[];
    cursor?: unknown[];
  }) {
    return new Query(
      this.collectionPath,
      changes.filters ?? this.filters,
      changes.orders ?? this.orders,
      changes.maximum ?? this.maximum,
      changes.selectedFields ?? this.selectedFields,
      changes.cursor ?? this.cursor,
    );
  }
}

export class CollectionReference extends Query {
  constructor(readonly path: string) {
    super(path);
  }

  doc(id?: string) {
    const documentId = id ?? randomUUID();
    if (!documentId || documentId.includes("/")) {
      throw new Error("Document IDs must be non-empty and cannot contain '/'.");
    }
    return new DocumentReference(this.path, documentId);
  }

}

export class DocumentReference {
  readonly path: string;

  constructor(
    readonly collectionPath: string,
    readonly id: string,
  ) {
    this.path = `${collectionPath}/${id}`;
  }

  collection(name: string) {
    if (!name || name.includes("/")) throw new Error("Collection names must be non-empty and cannot contain '/'.");
    return new CollectionReference(`${this.path}/${name}`);
  }

  async get() {
    const result = await getNeonPool().query<DocumentRow>(
      `SELECT document_id, data FROM app_documents
       WHERE collection_path = $1 AND document_id = $2`,
      [this.collectionPath, this.id],
    );
    return new DocumentSnapshot(
      this,
      result.rows[0] ? deserializeValue(result.rows[0].data) as DocumentData : undefined,
    );
  }

  set(data: DocumentData, options: WriteOptions = {}) {
    return writeOne({ kind: "set", ref: this, data, merge: options.merge === true });
  }

  create(data: DocumentData) {
    return writeOne({ kind: "create", ref: this, data });
  }

  update(data: DocumentData) {
    return writeOne({ kind: "update", ref: this, data });
  }

  delete() {
    return writeOne({ kind: "delete", ref: this });
  }
}

export class DocumentTransaction {
  private readonly operations: WriteOperation[] = [];

  constructor(private readonly client: PoolClient) {}

  async get(reference: DocumentReference): Promise<DocumentSnapshot>;
  async get(query: Query): Promise<QuerySnapshot>;
  async get(referenceOrQuery: DocumentReference | Query): Promise<DocumentSnapshot | QuerySnapshot> {
    const overlay = this.overlay();
    if (referenceOrQuery instanceof DocumentReference) {
      const current = await readDocument(this.client, referenceOrQuery);
      const updated = applyOperations(current, overlay.get(referenceOrQuery.path) ?? []);
      return new DocumentSnapshot(referenceOrQuery, updated);
    }
    return referenceOrQuery.execute(this.client, overlay);
  }

  set(ref: DocumentReference, data: DocumentData, options: WriteOptions = {}) {
    this.operations.push({ kind: "set", ref, data, merge: options.merge === true });
    return this;
  }

  create(ref: DocumentReference, data: DocumentData) {
    this.operations.push({ kind: "create", ref, data });
    return this;
  }

  update(ref: DocumentReference, data: DocumentData) {
    this.operations.push({ kind: "update", ref, data });
    return this;
  }

  delete(ref: DocumentReference) {
    this.operations.push({ kind: "delete", ref });
    return this;
  }

  async commit() {
    await applyWrites(this.client, this.operations);
  }

  private overlay() {
    const result = new Map<string, WriteOperation[]>();
    for (const operation of this.operations) {
      const operations = result.get(operation.ref.path) ?? [];
      operations.push(operation);
      result.set(operation.ref.path, operations);
    }
    return result;
  }
}

export class DocumentWriteBatch {
  private readonly operations: WriteOperation[] = [];

  set(ref: DocumentReference, data: DocumentData, options: WriteOptions = {}) {
    this.operations.push({ kind: "set", ref, data, merge: options.merge === true });
    return this;
  }

  create(ref: DocumentReference, data: DocumentData) {
    this.operations.push({ kind: "create", ref, data });
    return this;
  }

  update(ref: DocumentReference, data: DocumentData) {
    this.operations.push({ kind: "update", ref, data });
    return this;
  }

  delete(ref: DocumentReference) {
    this.operations.push({ kind: "delete", ref });
    return this;
  }

  async commit() {
    const client = await getNeonPool().connect();
    try {
      await client.query("BEGIN");
      await applyWrites(client, this.operations);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}

export class NeonDocumentStore {
  collection(path: string) {
    if (!path || path.startsWith("/") || path.endsWith("/")) {
      throw new Error("Collection paths must be non-empty and cannot start or end with '/'.");
    }
    return new CollectionReference(path);
  }

  batch() {
    return new DocumentWriteBatch();
  }

  async runTransaction<T>(work: (transaction: DocumentTransaction) => Promise<T> | T): Promise<T> {
    const maxAttempts = 3;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const client = await getNeonPool().connect();
      try {
        await client.query("BEGIN ISOLATION LEVEL SERIALIZABLE");
        const transaction = new DocumentTransaction(client);
        const result = await work(transaction);
        await transaction.commit();
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK");
        if (isSerializationFailure(error) && attempt < maxAttempts) continue;
        throw error;
      } finally {
        client.release();
      }
    }
    throw new Error("Neon transaction retry limit exceeded.");
  }
}

export function getAppDb() {
  return new NeonDocumentStore();
}

async function writeOne(operation: WriteOperation) {
  const client = await getNeonPool().connect();
  try {
    await client.query("BEGIN");
    await applyWrites(client, [operation]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function applyWrites(client: PoolClient, operations: WriteOperation[]) {
  for (const operation of operations) {
    const existing = await readDocument(client, operation.ref, true);
    if (operation.kind === "delete") {
      await client.query(
        "DELETE FROM app_documents WHERE collection_path = $1 AND document_id = $2",
        [operation.ref.collectionPath, operation.ref.id],
      );
      continue;
    }
    if (operation.kind === "create" && existing !== undefined) {
      const error = new Error(`Document ${operation.ref.path} already exists.`) as Error & { code: string };
      error.code = "already-exists";
      throw error;
    }
    if (operation.kind === "update" && existing === undefined) {
      const error = new Error(`Document ${operation.ref.path} does not exist.`) as Error & { code: string };
      error.code = "not-found";
      throw error;
    }

    let next = operation.data;
    if (operation.kind === "update") {
      next = applyUpdate(existing ?? {}, operation.data);
    } else {
      next = resolveTransforms(operation.data, existing ?? {});
      if (operation.kind === "set" && operation.merge) next = mergeObjects(existing ?? {}, next);
    }
    const encoded = JSON.stringify(serializeFirestoreValue(next));
    await client.query(
      `INSERT INTO app_documents (collection_path, document_id, data, updated_at)
       VALUES ($1, $2, $3::jsonb, now())
       ON CONFLICT (collection_path, document_id)
       DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
      [operation.ref.collectionPath, operation.ref.id, encoded],
    );
  }
}

async function readDocument(client: PoolClient, ref: DocumentReference, lock = false) {
  const result = await client.query<DocumentRow>(
    `SELECT data FROM app_documents WHERE collection_path = $1 AND document_id = $2${lock ? " FOR UPDATE" : ""}`,
    [ref.collectionPath, ref.id],
  );
  return result.rows[0] ? deserializeValue(result.rows[0].data) as DocumentData : undefined;
}

function applyOperations(
  initial: DocumentData | undefined,
  operations: WriteOperation[],
): DocumentData | undefined {
  let current = initial;
  for (const operation of operations) {
    if (operation.kind === "delete") {
      current = undefined;
    } else if (operation.kind === "create" || operation.kind === "set") {
      const value = resolveTransforms(operation.data, current ?? {});
      current = operation.kind === "set" && operation.merge
        ? mergeObjects(current ?? {}, value)
        : value;
    } else {
      current = applyUpdate(current ?? {}, operation.data);
    }
  }
  return current;
}

function applyUpdate(existing: DocumentData, changes: DocumentData): DocumentData {
  const next = { ...existing };
  for (const [field, value] of Object.entries(changes)) {
    if (field.includes(".")) {
      const keys = field.split(".");
      let cursor: DocumentData = next;
      for (const key of keys.slice(0, -1)) {
        const nested = cursor[key];
        cursor[key] = nested && typeof nested === "object" && !Array.isArray(nested)
          ? { ...nested as DocumentData }
          : {};
        cursor = cursor[key] as DocumentData;
      }
      const last = keys[keys.length - 1];
      cursor[last] = resolveTransform(value, getField(next, field));
    } else {
      next[field] = resolveTransform(value, existing[field]);
    }
  }
  return next;
}

function resolveTransforms(value: unknown, existing: unknown): DocumentData {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return value as DocumentData;
  }
  const result: DocumentData = {};
  for (const [key, nestedValue] of Object.entries(value)) {
    result[key] = isIncrement(nestedValue)
      ? Number(existing && typeof existing === "object" ? (existing as DocumentData)[key] ?? 0 : 0) + nestedValue.amount
      : nestedValue && typeof nestedValue === "object" && !Array.isArray(nestedValue)
        ? resolveTransforms(nestedValue, existing && typeof existing === "object"
          ? (existing as DocumentData)[key]
          : undefined)
        : nestedValue;
  }
  return result;
}

function resolveTransform(value: unknown, existing: unknown) {
  return isIncrement(value) ? Number(existing ?? 0) + value.amount : value;
}

function mergeObjects(existing: DocumentData, incoming: DocumentData): DocumentData {
  const result = { ...existing };
  for (const [key, value] of Object.entries(incoming)) {
    const previous = result[key];
    result[key] = value && typeof value === "object" && !Array.isArray(value) &&
      previous && typeof previous === "object" && !Array.isArray(previous)
      ? mergeObjects(previous as DocumentData, value as DocumentData)
      : value;
  }
  return result;
}

function isIncrement(value: unknown): value is IncrementTransform {
  return !!value && typeof value === "object" &&
    (value as IncrementTransform).__documentStoreTransform === "increment";
}

function deserializeValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(deserializeValue);
  if (!value || typeof value !== "object") return value;
  const object = value as Record<string, unknown>;
  if (object.$firestoreType === "timestamp") {
    const seconds = Number(object.seconds);
    const nanoseconds = Number(object.nanoseconds);
    return Timestamp.fromMillis(seconds * 1000 + nanoseconds / 1_000_000);
  }
  if (object.$firestoreType === "date" && typeof object.value === "string") {
    return Timestamp.fromDate(new Date(object.value));
  }
  if (object.$firestoreType === "bytes" && typeof object.base64 === "string") {
    return new ImportedBytes(object.base64);
  }
  if (object.$firestoreType === "geopoint") {
    return new GeoPoint(Number(object.latitude), Number(object.longitude));
  }
  if (object.$firestoreType === "reference" && typeof object.path === "string") {
    const parts = object.path.split("/");
    const id = parts.pop();
    if (!id) throw new Error("Imported Firestore reference has an invalid path.");
    return new DocumentReference(parts.join("/"), id);
  }
  return Object.fromEntries(Object.entries(object).map(([key, nested]) => [key, deserializeValue(nested)]));
}

function getField(data: DocumentData, field: string) {
  if (field === DOCUMENT_ID_FIELD || field === "documentId") return undefined;
  return field.split(".").reduce<unknown>((current, key) =>
    current && typeof current === "object" ? (current as Record<string, unknown>)[key] : undefined,
  data);
}

function matchesFilter(id: string, data: DocumentData, filter: QueryFilter) {
  const actual = filter.field === DOCUMENT_ID_FIELD || filter.field === "documentId"
    ? id
    : getField(data, filter.field);
  if (filter.operator === "==") return equalValues(actual, filter.value);
  if (filter.operator === "array-contains") {
    return Array.isArray(actual) && actual.some((value) => equalValues(value, filter.value));
  }
  return Array.isArray(actual) && Array.isArray(filter.value) &&
    filter.value.some((expected) => actual.some((value) => equalValues(value, expected)));
}

function compareRows(
  left: { id: string; data: DocumentData },
  right: { id: string; data: DocumentData },
  orders: QueryOrder[],
) {
  for (const order of orders) {
    const leftValue = order.field === DOCUMENT_ID_FIELD || order.field === "documentId"
      ? left.id
      : getField(left.data, order.field);
    const rightValue = order.field === DOCUMENT_ID_FIELD || order.field === "documentId"
      ? right.id
      : getField(right.data, order.field);
    const compared = compareValues(leftValue, rightValue);
    if (compared !== 0) return order.direction === "desc" ? -compared : compared;
  }
  return left.id.localeCompare(right.id);
}

function isAfterCursor(
  row: { id: string; data: DocumentData },
  orders: QueryOrder[],
  cursor: unknown[],
) {
  if (orders.length === 0 || cursor.length === 0) return false;
  for (let index = 0; index < Math.min(orders.length, cursor.length); index += 1) {
    const order = orders[index];
    const actual = order.field === DOCUMENT_ID_FIELD || order.field === "documentId"
      ? row.id
      : getField(row.data, order.field);
    const compared = compareValues(actual, cursor[index]);
    if (compared === 0) continue;
    return order.direction === "desc" ? compared < 0 : compared > 0;
  }
  return false;
}

function equalValues(left: unknown, right: unknown): boolean {
  if (isTimestamp(left)) left = left.toMillis();
  if (isTimestamp(right)) right = right.toMillis();
  if (left instanceof Date) left = left.getTime();
  if (right instanceof Date) right = right.getTime();
  if (left === right) return true;
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((value, index) => equalValues(value, right[index]));
  }
  if (left && right && typeof left === "object" && typeof right === "object") {
    const leftEntries = Object.entries(left as DocumentData);
    const rightObject = right as DocumentData;
    return leftEntries.length === Object.keys(rightObject).length &&
      leftEntries.every(([key, value]) => equalValues(value, rightObject[key]));
  }
  return false;
}

function compareValues(left: unknown, right: unknown) {
  if (isTimestamp(left)) left = left.toMillis();
  if (isTimestamp(right)) right = right.toMillis();
  if (left instanceof Date) left = left.getTime();
  if (right instanceof Date) right = right.getTime();
  if (left === right) return 0;
  if (left === undefined || left === null) return -1;
  if (right === undefined || right === null) return 1;
  if (typeof left === "number" && typeof right === "number") return left < right ? -1 : 1;
  const leftString = String(left);
  const rightString = String(right);
  return leftString < rightString ? -1 : leftString > rightString ? 1 : 0;
}

function splitDocumentPath(path: string) {
  const separator = path.lastIndexOf("/");
  if (separator <= 0) throw new Error("Document path is invalid.");
  return [path.slice(0, separator), path.slice(separator + 1)] as const;
}

function isTimestamp(value: unknown): value is Timestamp {
  return value instanceof Timestamp;
}

function isSerializationFailure(error: unknown) {
  return !!error && typeof error === "object" && (error as { code?: unknown }).code === "40001";
}
