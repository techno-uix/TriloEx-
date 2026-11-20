import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getCurrentUserProfile: vi.fn(),
  getFirebaseAdminDb: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ getCurrentUserProfile: mocks.getCurrentUserProfile }));
vi.mock("@/lib/firebase/admin", () => ({ getFirebaseAdminDb: mocks.getFirebaseAdminDb }));

import { POST as mergeVehicles } from "@/app/api/job-cards/merge/route";

type Stored = Record<string, unknown>;

function createDb() {
  const stores = new Map<string, Map<string, Stored>>();
  function store(name: string) {
    let rows = stores.get(name);
    if (!rows) {
      rows = new Map();
      stores.set(name, rows);
    }
    return rows;
  }
  function ref(name: string, id: string) {
    return {
      id,
      collectionName: name,
      get: async () => {
        const value = store(name).get(id);
        return { id, exists: Boolean(value), data: () => value ? { ...value } : undefined };
      },
    };
  }
  function collection(name: string) {
    return {
      doc: (id: string) => ref(name, id),
      where(field: string, _operator: string, value: unknown) {
        return {
          async get() {
            const docs = [...store(name).entries()]
              .filter(([, data]) => data[field] === value)
              .map(([id, data]) => ({
                id,
                ref: ref(name, id),
                data: () => ({ ...data }),
              }));
            return { docs };
          },
        };
      },
    };
  }
  const db = {
    collection,
    batch() {
      const operations: Array<() => void> = [];
      return {
        update(document: { id: string; collectionName: string }, value: Stored) {
          operations.push(() => {
            const current = store(document.collectionName).get(document.id);
            if (!current) throw new Error("Missing test document");
            store(document.collectionName).set(document.id, { ...current, ...value });
          });
        },
        set(document: { id: string; collectionName: string }, value: Stored, options?: { merge?: boolean }) {
          operations.push(() => {
            const target = store(document.collectionName);
            target.set(document.id, options?.merge ? { ...target.get(document.id), ...value } : { ...value });
          });
        },
        async commit() {
          operations.forEach((operation) => operation());
        },
      };
    },
    stores,
  };
  return db;
}

function jsonRequest(body: unknown) {
  return new Request("http://localhost/api/job-cards/merge", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("vehicle-card merge API", () => {
  let db: ReturnType<typeof createDb>;

  beforeEach(() => {
    vi.clearAllMocks();
    db = createDb();
    mocks.getCurrentUserProfile.mockResolvedValue({ id: "staff-1", role: "USER" });
    mocks.getFirebaseAdminDb.mockReturnValue(db);
  });

  it("moves visits without changing Job Order Nos., updates totals, and records an audit entry", async () => {
    const vehicles = db.stores.get("vehicle_cards") ?? new Map<string, Stored>();
    db.stores.set("vehicle_cards", vehicles);
    vehicles.set("source", { vehicle_number: "KL01AB1234", is_active: true, lifetime_billed: 100 });
    vehicles.set("target", { vehicle_number: "KL-01-AB-1234", is_active: true, lifetime_billed: 200 });
    const visits = db.stores.get("jobCardVisits") ?? new Map<string, Stored>();
    db.stores.set("jobCardVisits", visits);
    visits.set("visit-175", {
      job_card_id: "source",
      job_number: "175",
      job_order_no: 175,
      date: "2025-01-01",
      status: "Delivered",
      kilometers: 1000,
      demanded_repairs: ["Oil leak"],
      work_done_items: [{ work_done: "Gasket", amount: 100 }],
      suggestion_index_ids: ["suggestion-175"],
    });
    visits.set("visit-176", {
      job_card_id: "target",
      job_number: "176",
      job_order_no: 176,
      date: "2025-02-01",
      status: "Delivered",
      kilometers: 2000,
      demanded_repairs: ["Service"],
      work_done_items: [{ work_done: "Oil change", amount: 200 }],
    });
    const suggestions = db.stores.get("jobCardSuggestions") ?? new Map<string, Stored>();
    db.stores.set("jobCardSuggestions", suggestions);
    suggestions.set("suggestion-175", { vehicle_id: "source" });

    const response = await mergeVehicles(jsonRequest({ source_id: "source", target_id: "target" }));
    const result = await response.json();

    expect(response.status).toBe(200);
    expect(result.moved_visit_count).toBe(1);
    expect(visits.get("visit-175")).toMatchObject({ job_card_id: "target", job_number: "175" });
    expect(visits.get("visit-176")).toMatchObject({ job_card_id: "target", job_number: "176" });
    expect(vehicles.get("source")).toMatchObject({ is_active: false, merged_into: "target" });
    expect(vehicles.get("target")).toMatchObject({
      visit_count: 2,
      lifetime_billed: 300,
      latest_job_number: "176",
      kilometers: 2000,
    });
    expect(suggestions.get("suggestion-175")?.vehicle_id).toBe("target");
    expect(db.stores.get("auditLogs")?.size).toBe(1);
  });

  it("rejects cards whose normalized registrations do not match", async () => {
    const vehicles = db.stores.get("vehicle_cards") ?? new Map<string, Stored>();
    db.stores.set("vehicle_cards", vehicles);
    vehicles.set("source", { vehicle_number: "KL01AB1234" });
    vehicles.set("target", { vehicle_number: "KL02AB1234" });

    const response = await mergeVehicles(jsonRequest({ source_id: "source", target_id: "target" }));
    expect(response.status).toBe(422);
  });
});
