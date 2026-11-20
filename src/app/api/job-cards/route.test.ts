import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { calculateJobCardTotal } from "@/lib/job-cards/job-order";

const mocks = vi.hoisted(() => ({
  getCurrentUserProfile: vi.fn(),
  getFirebaseAdminDb: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  getCurrentUserProfile: mocks.getCurrentUserProfile,
}));

vi.mock("@/lib/firebase/admin", () => ({
  getFirebaseAdminDb: mocks.getFirebaseAdminDb,
}));

import { GET as getJobCards, POST as createJobCard } from "@/app/api/job-cards/route";
import {
  DELETE as deleteJobCard,
  GET as getJobCard,
  PUT as updateJobCard,
} from "@/app/api/job-cards/[id]/route";
import { POST as startNextVisit } from "@/app/api/job-cards/[id]/visits/route";
import { GET as lookupVehicle } from "@/app/api/job-cards/lookup/route";
import { DELETE as deleteVisit } from "@/app/api/visits/[id]/route";
import { GET as listVehicleVisits } from "@/app/api/job-cards/[id]/visits/route";
import { GET as getJobCardPdf } from "@/app/api/job-cards/[id]/pdf/route";
import { GET as getBlankPdf } from "@/app/api/job-cards/blank-pdf/route";

type Stored = Record<string, unknown>;
type FakeSnapshot = { id: string; exists: boolean; data: () => Stored | undefined };
type FakeReadRef = { id?: string; collectionName?: string; get: () => Promise<unknown> };
type FakeDocumentRef = { id: string; collectionName: string };

function createFakeDb(initial: Record<string, Stored> = {}) {
  const cards = new Map(Object.entries(initial));
  const operations = new Map<string, Stored>();
  const visits = new Map<string, Stored>();
  const collections = new Map<string, Map<string, Stored>>();
  collections.set("job_cards", cards);
  collections.set("operations", operations);
  function storeFor(name: string) {
    if (name.startsWith("job_card_visits:")) return visits;
    let store = collections.get(name);
    if (!store) {
      store = new Map<string, Stored>();
      collections.set(name, store);
    }
    return store;
  }
  let nextId = 0;
  let transactionTail = Promise.resolve();

  function makeSnapshot(id: string, value: Stored | undefined): FakeSnapshot {
    return {
      id,
      exists: Boolean(value),
      data: () => value ? { ...value } : undefined,
    };
  }

  function queryFor(
    collectionName: string,
    constraints: Array<{ field: string; value: unknown }> = [],
    max = Number.POSITIVE_INFINITY,
    sortField = "",
    sortDirection: "asc" | "desc" = "asc",
  ) {
    return {
      where(field: string, _operator: string, value: unknown) {
        return queryFor(collectionName, [...constraints, { field, value }], max, sortField, sortDirection);
      },
      orderBy(field: string, direction: "asc" | "desc" = "asc") {
        return queryFor(collectionName, constraints, max, field, direction);
      },
      limit(value: number) {
        return queryFor(collectionName, constraints, value, sortField, sortDirection);
      },
      async get() {
        const rows = storeFor(collectionName);
        let entries = [...rows.entries()].filter(([, value]) => constraints.every(
          ({ field, value: expected }) => value[field] === expected,
        ));
        if (sortField) {
          entries = entries.sort((left, right) => {
            const comparison = String(left[1][sortField] ?? "").localeCompare(String(right[1][sortField] ?? ""));
            return sortDirection === "desc" ? -comparison : comparison;
          });
        }
        return {
          docs: entries.slice(0, max).map(([id, value]) => ({
            id,
            exists: true,
            data: () => ({ ...value }),
          })),
          empty: entries.length === 0,
          size: Math.min(entries.length, max),
        };
      },
    };
  }

  function collection(name: string) {
    const query = queryFor(name);
    return {
      ...query,
      doc(id?: string) {
        const documentId = id ?? `card-${++nextId}`;
        return {
          id: documentId,
          collectionName: name,
          collection(subcollectionName: string) {
            return {
              doc(subdocumentId?: string) {
                return {
                  id: subdocumentId ?? `visit-${++nextId}`,
                  collectionName: `job_card_visits:${documentId}:${subcollectionName}`,
                };
              },
            };
          },
          async get() {
            const store = storeFor(name);
            return makeSnapshot(documentId, store.get(documentId));
          },
        };
      },
    };
  }

  const db = {
    collection,
    async runTransaction<T>(work: (transaction: {
      get: (ref: FakeReadRef) => Promise<unknown>;
      create: (ref: FakeDocumentRef, data: Stored) => void;
      set: (ref: FakeDocumentRef, data: Stored, options?: { merge?: boolean }) => void;
      update: (ref: FakeDocumentRef, data: Stored) => void;
      delete: (ref: FakeDocumentRef) => void;
    }) => Promise<T>) {
      let release = () => {};
      const previous = transactionTail;
      transactionTail = new Promise<void>((resolve) => { release = resolve; });
      await previous;
      try {
        return await work({
          get: async (ref) => {
            if (ref.collectionName && ref.id) {
              const store = storeFor(ref.collectionName);
              return makeSnapshot(ref.id, store.get(ref.id));
            }
            return ref.get();
          },
          create: (ref, data) => {
            const store = storeFor(ref.collectionName);
            if (store.has(ref.id)) throw new Error("ALREADY_EXISTS");
            store.set(ref.id, { ...data });
          },
          set: (ref, data, options) => {
            const store = storeFor(ref.collectionName);
            store.set(ref.id, options?.merge ? { ...store.get(ref.id), ...data } : { ...data });
          },
          update: (ref, data) => {
            const store = storeFor(ref.collectionName);
            store.set(ref.id, { ...store.get(ref.id), ...data });
          },
          delete: (ref) => {
            storeFor(ref.collectionName).delete(ref.id);
          },
        });
      } finally {
        release();
      }
    },
    cards,
    operations,
    visits,
    collections,
  };
  return db;
}

const baseJobCard = {
  date: "2026-11-12",
  job_order_time: "20:53",
  customer_title: "Ms.",
  customer_name: "Anu Thomas",
  customer_address: "Kundara\nKollam",
  phone_office: "0474-2529250",
  phone_residence: "",
  mobile_number: "9847927711",
  vehicle_model: "Swift",
  vehicle_number: "kl01ab1234",
  chassis_number: "CH-1",
  engine_number: "EN-1",
  kilometers: 12000,
  demanded_repairs: ["Engine noise", "Check brakes"],
  dealer_name: "Local Dealer",
  dealer_date: "2026-11-10",
  fuel_level: "1/2",
  vehicle_checklist: { toolkit: true },
  vehicle_checklist_details: { toolkit: { note: "Present", quantity: "1" } },
  shortage_damage_notes: "Scratch on right door",
  frontman_name: "Ravi",
  promised_delivery_at: "2026-11-14T16:30",
  actual_delivery_at: "",
  authorization_accepted: true,
  customer_signature_data_url: "",
  frontman_signature_data_url: "",
  work_done_items: [
    { work_done: "Oil change", amount: 125.5 },
    { work_done: "Brake check", amount: 200 },
  ],
  estimated_cost: 0,
  status: "Open",
};

function jsonRequest(body: unknown, method = "POST") {
  return new Request("http://localhost/api/job-cards", {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function routeParams(id: string) {
  return { params: Promise.resolve({ id }) };
}

async function extractPdfText(bytes: Uint8Array) {
  const document = await getDocument({ data: new Uint8Array(bytes), useSystemFonts: true }).promise;
  const page = await document.getPage(1);
  const content = await page.getTextContent();
  await document.destroy();
  return content.items.map((item) => "str" in item ? item.str : "").join(" ").replace(/\s+/g, " ");
}

describe("job card API", () => {
  let db: ReturnType<typeof createFakeDb>;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getCurrentUserProfile.mockResolvedValue({ id: "staff-1", role: "USER" });
    db = createFakeDb();
    mocks.getFirebaseAdminDb.mockReturnValue(db);
  });

  it("creates and reads a complete card with the next immutable order number", async () => {
    const response = await createJobCard(jsonRequest(baseJobCard));
    const created = await response.json();
    expect(response.status).toBe(201);
    expect(created.job_number).toBe("175");
    expect(created.data).toMatchObject({
      id: created.id,
      job_number: "175",
      customer_address: "Kundara\nKollam",
      vehicle_number: "KL-01-AB-1234",
    });

    const read = await getJobCard(new Request("http://localhost"), routeParams(created.id));
    const body = await read.json();
    expect(read.status).toBe(200);
    expect(body.data).toMatchObject({
      job_number: "175",
      job_order_no: 175,
      customer_address: "Kundara\nKollam",
      vehicle_number: "KL-01-AB-1234",
      demanded_repairs: ["Engine noise", "Check brakes"],
      vehicle_checklist_details: { toolkit: { note: "Present", quantity: "1", checked: true } },
      work_done_items: baseJobCard.work_done_items,
      status: "Open",
    });
  });

  it("continues after the highest legacy order number when no sequence document exists", async () => {
    db = createFakeDb({
      legacy: {
        ...baseJobCard,
        job_number: "JC-2025-00210",
        vehicle_number: "KL-01-AB-9999",
      },
    });
    mocks.getFirebaseAdminDb.mockReturnValue(db);
    expect((await db.collection("job_cards").get()).docs[0].data()?.job_number).toBe("JC-2025-00210");

    const response = await createJobCard(jsonRequest(baseJobCard));
    const created = await response.json();

    expect(response.status).toBe(201);
    expect(created.job_number).toBe("211");
    expect(db.operations.get("jobCardNumberSequence")?.lastNumber).toBe(211);
  });

  it("serializes concurrent creates after the existing sequence has been seeded", async () => {
    db = createFakeDb({
      old: { ...baseJobCard, job_number: "JC-2025-00210", status: "PENDING" },
    });
    db.operations.set("jobCardNumberSequence", { lastNumber: 210 });
    mocks.getFirebaseAdminDb.mockReturnValue(db);
    const responses = await Promise.all(Array.from({ length: 5 }, (_, index) => createJobCard(jsonRequest({
      ...baseJobCard,
      vehicle_number: `KL01AB${1001 + index}`,
    }))));
    const payloads = await Promise.all(responses.map((response) => response.json()));
    expect(responses.map((response) => response.status)).toEqual([201, 201, 201, 201, 201]);
    expect(payloads.map((payload) => payload.job_number).sort((a: string, b: string) => Number(a) - Number(b)))
      .toEqual(["211", "212", "213", "214", "215"]);
  });

  it("updates ordered repair and work rows, transitions to Delivered, and soft-deletes", async () => {
    const createResponse = await createJobCard(jsonRequest(baseJobCard));
    const { id } = await createResponse.json();
    const reordered = {
      ...baseJobCard,
      job_number: "175",
      demanded_repairs: ["Check brakes", "Engine noise", "Clutch"],
      work_done_items: [
        { work_done: "Brake service", amount: 300 },
        { work_done: "Oil change", amount: 125.5 },
      ],
      status: "In Progress",
    };
    const updateResponse = await updateJobCard(jsonRequest(reordered, "PUT"), routeParams(id));
    expect(updateResponse.status).toBe(200);
    expect((await updateResponse.json()).data).toMatchObject({
      id,
      status: "In Progress",
      demanded_repairs: reordered.demanded_repairs,
      work_done_items: reordered.work_done_items,
    });
    const ready = {
      ...reordered,
      status: "Ready",
      demanded_repairs: ["Check brakes", "Clutch"],
      work_done_items: [{ work_done: "Oil change", amount: 125.5 }],
    };
    expect((await updateJobCard(jsonRequest(ready, "PUT"), routeParams(id))).status).toBe(200);
    const delivered = { ...ready, status: "Delivered" };
    expect((await updateJobCard(jsonRequest(delivered, "PUT"), routeParams(id))).status).toBe(200);

    const read = await getJobCard(new Request("http://localhost"), routeParams(id));
    const { data } = await read.json();
    expect(data.demanded_repairs).toEqual(["Check brakes", "Clutch"]);
    expect(data.work_done_items).toEqual(ready.work_done_items);
    expect(data.actual_delivery_at).toBeTruthy();
    expect(data.job_number).toBe("175");

    expect((await deleteJobCard(new Request("http://localhost", { method: "DELETE" }), routeParams(id))).status).toBe(200);
    expect((await getJobCard(new Request("http://localhost"), routeParams(id))).status).toBe(404);
    expect(db.collections.get("vehicle_cards")?.get(id)?.deleted_at).toBeTruthy();
  });

  it("returns clear validation and forbidden-transition errors", async () => {
    const missingMobile = await createJobCard(jsonRequest({ ...baseJobCard, mobile_number: "" }));
    expect(missingMobile.status).toBe(422);
    expect((await missingMobile.json()).fields.mobile_number[0]).toMatch(/Indian mobile/);

    const createResponse = await createJobCard(jsonRequest(baseJobCard));
    const { id } = await createResponse.json();
    const forbidden = await updateJobCard(jsonRequest({
      ...baseJobCard,
      job_number: "175",
      status: "Delivered",
    }, "PUT"), routeParams(id));
    expect(forbidden.status).toBe(422);
    expect((await forbidden.json()).error).toMatch(/Cannot change job status/);
  });

  it("rejects attempts to edit the order number", async () => {
    const createResponse = await createJobCard(jsonRequest(baseJobCard));
    const { id } = await createResponse.json();
    const update = await updateJobCard(jsonRequest({
      ...baseJobCard,
      job_number: "176",
    }, "PUT"), routeParams(id));
    expect(update.status).toBe(422);
    expect((await update.json()).error).toMatch(/cannot be changed/i);
  });

  it("assigns each returning visit a new order number and retains the delivered visit", async () => {
    const createResponse = await createJobCard(jsonRequest(baseJobCard));
    const initial = await createResponse.json();
    const inProgress = { ...baseJobCard, job_number: initial.job_number, status: "In Progress" };
    expect((await updateJobCard(jsonRequest(inProgress, "PUT"), routeParams(initial.id))).status).toBe(200);
    const ready = { ...inProgress, status: "Ready" };
    expect((await updateJobCard(jsonRequest(ready, "PUT"), routeParams(initial.id))).status).toBe(200);
    const delivered = { ...ready, status: "Delivered" };
    expect((await updateJobCard(jsonRequest(delivered, "PUT"), routeParams(initial.id))).status).toBe(200);

    const nextVisit = {
      ...baseJobCard,
      date: "2026-12-01",
      status: "Draft",
      demanded_repairs: ["Replace battery"],
      work_done_items: [],
    };
    const response = await startNextVisit(jsonRequest(nextVisit), routeParams(initial.id));
    const result = await response.json();

    expect(response.status).toBe(201);
    expect(result.data).toMatchObject({
      id: initial.id,
      job_number: "176",
      job_order_no: 176,
      date: "2026-12-01",
      status: "Draft",
      demanded_repairs: ["Replace battery"],
      actual_delivery_at: "",
    });
    expect(result.vehicle.visit_count).toBe(2);
    const storedVisits = [...(db.collections.get("jobCardVisits")?.values() ?? [])];
    expect(storedVisits).toHaveLength(2);
    expect(storedVisits.map((visit) => visit.job_number).sort()).toEqual(["175", "176"]);
    expect(storedVisits.find((visit) => visit.job_number === "175")).toMatchObject({
      status: "Delivered",
      demanded_repairs: baseJobCard.demanded_repairs,
    });
  });

  it("only starts a visit after the current one is closed and keeps registration immutable", async () => {
    const createResponse = await createJobCard(jsonRequest(baseJobCard));
    const created = await createResponse.json();

    const stillOpen = await startNextVisit(jsonRequest(baseJobCard), routeParams(created.id));
    expect(stillOpen.status).toBe(409);

    const inProgress = { ...baseJobCard, job_number: created.job_number, status: "In Progress" };
    await updateJobCard(jsonRequest(inProgress, "PUT"), routeParams(created.id));
    const ready = { ...inProgress, status: "Ready" };
    await updateJobCard(jsonRequest(ready, "PUT"), routeParams(created.id));
    const delivered = { ...ready, status: "Delivered" };
    await updateJobCard(jsonRequest(delivered, "PUT"), routeParams(created.id));

    const changedVehicle = await startNextVisit(jsonRequest({
      ...baseJobCard,
      vehicle_number: "KL02AB5678",
    }), routeParams(created.id));
    expect(changedVehicle.status).toBe(422);
    expect((await changedVehicle.json()).error).toMatch(/registration/i);
    expect(db.visits.size).toBe(0);
  });

  it("returns an existing vehicle instead of creating a duplicate for its registration", async () => {
    const first = await createJobCard(jsonRequest(baseJobCard));
    const firstData = await first.json();
    const duplicate = await createJobCard(jsonRequest(baseJobCard));
    const result = await duplicate.json();

    expect(duplicate.status).toBe(200);
    expect(result.existing).toBe(true);
    expect(result.vehicle.id).toBe(firstData.id);
    expect(db.collections.get("vehicle_cards")?.size).toBe(1);
  });

  it("serializes concurrent creation for the same registration into one vehicle card", async () => {
    const responses = await Promise.all([
      createJobCard(jsonRequest(baseJobCard)),
      createJobCard(jsonRequest({ ...baseJobCard, vehicle_number: "kl 01 ab 1234" })),
    ]);
    const payloads = await Promise.all(responses.map((response) => response.json()));

    expect(responses.map((response) => response.status).sort()).toEqual([200, 201]);
    expect(db.collections.get("vehicle_cards")?.size).toBe(1);
    expect(db.collections.get("jobCardVisits")?.size).toBe(1);
    expect(payloads.filter((payload) => payload.existing)).toHaveLength(1);
  });

  it("looks up the normalized vehicle and returns its most recent visit", async () => {
    const createdResponse = await createJobCard(jsonRequest(baseJobCard));
    const created = await createdResponse.json();
    const response = await lookupVehicle(new Request("http://localhost/api/job-cards/lookup?regn=kl01ab1234"));
    const result = await response.json();

    expect(response.status).toBe(200);
    expect(result.vehicle.id).toBe(created.id);
    expect(result.latestVisit).toMatchObject({
      job_number: created.job_number,
      customer_name: baseJobCard.customer_name,
      demanded_repairs: baseJobCard.demanded_repairs,
    });
  });

  it("soft-deletes a visit while recalculating the vehicle's latest summary", async () => {
    const response = await createJobCard(jsonRequest(baseJobCard));
    const created = await response.json();
    const deleted = await deleteVisit(
      new Request(`http://localhost/api/visits/${created.visit.id}`, { method: "DELETE" }),
      routeParams(created.visit.id),
    );
    const vehicle = db.collections.get("vehicle_cards")?.get(created.id);
    const historyResponse = await listVehicleVisits(new Request("http://localhost"), routeParams(created.id));

    expect(deleted.status).toBe(200);
    expect(vehicle).toMatchObject({
      visit_count: 0,
      lifetime_billed: 0,
      latest_visit_id: "",
      latest_job_number: "",
    });
    expect((await historyResponse.json()).visits).toEqual([]);
    expect(db.collections.get("jobCardVisits")?.get(created.visit.id)?.deleted_at).toBeTruthy();
  });

  it("lists legacy cards through the read normalizer", async () => {
    db = createFakeDb({
      legacy: {
        job_number: "JC-2024-00174",
        date: "2024-05-01T00:00:00.000Z",
        customer_name: "Old Customer",
        phone_number: "9847927711",
        vehicle_number: "KL02AB1234",
        status: "PENDING",
        complaint_description: "Inspect steering",
      },
    });
    mocks.getFirebaseAdminDb.mockReturnValue(db);
    const response = await getJobCards(new Request("http://localhost/api/job-cards"));
    expect((await response.json()).data[0]).toMatchObject({
      job_number: "JC-2024-00174",
      status: "Open",
      demanded_repairs: ["Inspect steering"],
      mobile_number: "9847927711",
    });
  });

  it("exports a migrated legacy card with a PDF response and stable filename", async () => {
    db = createFakeDb({
      legacy: {
        job_number: "JC-2024-00174",
        date: "2024-05-01T00:00:00.000Z",
        customer_name: "Old Customer",
        phone_number: "9847927711",
        vehicle_model: "Old Model",
        vehicle_number: "KL02AB1234",
        status: "PENDING",
        complaint_description: "Inspect steering",
      },
    });
    mocks.getFirebaseAdminDb.mockReturnValue(db);
    const response = await getJobCardPdf(new Request("http://localhost/api/job-cards/legacy/pdf"), routeParams("legacy"));
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/pdf");
    expect(response.headers.get("content-disposition")).toContain("JobCard-JC-2024-00174-KL-02-AB-1234.pdf");
    expect(bytes.byteLength).toBeGreaterThan(1000);
    expect(new TextDecoder().decode(bytes.slice(0, 4))).toBe("%PDF");
  });

  it("returns an authenticated blank-form PDF", async () => {
    const response = await getBlankPdf(new Request("http://localhost/api/job-cards/blank-pdf"));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/pdf");
    expect(response.headers.get("content-disposition")).toContain("JobCard-Blank.pdf");
    expect((await response.arrayBuffer()).byteLength).toBeGreaterThan(1000);
  });

  it("completes the workshop workflow from numbering through delivery, PDF, reopen, and next order", async () => {
    db = createFakeDb({
      old: {
        job_number: "JC-2025-00174",
        date: "2025-10-10T00:00:00.000Z",
        customer_name: "Old customer",
        phone_number: "9847927711",
        vehicle_number: "KL02AB1234",
        status: "DELIVERED",
      },
    });
    mocks.getFirebaseAdminDb.mockReturnValue(db);
    const newCard = {
      ...baseJobCard,
      status: "Open",
      demanded_repairs: ["Engine noise", "Check brakes", "Inspect clutch"],
      work_done_items: [],
    };
    const firstResponse = await createJobCard(jsonRequest(newCard));
    const first = await firstResponse.json();
    expect(firstResponse.status).toBe(201);
    expect(first.job_number).toBe("175");

    const inProgress = {
      ...newCard,
      status: "In Progress",
      work_done_items: [
        { work_done: "Engine repair", amount: 1000 },
        { work_done: "Oil and filter", amount: 500.5 },
      ],
    };
    expect((await updateJobCard(jsonRequest(inProgress, "PUT"), routeParams(first.id))).status).toBe(200);
    expect(calculateJobCardTotal(inProgress.work_done_items)).toBe(1500.5);
    const ready = { ...inProgress, status: "Ready" };
    expect((await updateJobCard(jsonRequest(ready, "PUT"), routeParams(first.id))).status).toBe(200);
    const delivered = { ...ready, status: "Delivered" };
    expect((await updateJobCard(jsonRequest(delivered, "PUT"), routeParams(first.id))).status).toBe(200);

    const pdfResponse = await getJobCardPdf(new Request("http://localhost/api/job-cards/first/pdf"), routeParams(first.id));
    const pdfBytes = new Uint8Array(await pdfResponse.arrayBuffer());
    const pdfText = await extractPdfText(pdfBytes);
    expect(pdfText).toContain("175");
    expect(pdfText).toContain("Anu");
    expect(pdfText).toContain("KL-01-AB-1234");
    expect(pdfText).toContain("Inspect clutch");
    expect(pdfText).toContain("Engine repair");
    expect(pdfText).toContain("500.50");
    expect(pdfText).toContain("TOTAL: INR 1500.50");

    const reopened = await getJobCard(new Request("http://localhost"), routeParams(first.id));
    const reopenedData = (await reopened.json()).data;
    expect(reopenedData).toMatchObject({
      job_number: "175",
      customer_address: "Kundara\nKollam",
      status: "Delivered",
      demanded_repairs: newCard.demanded_repairs,
      work_done_items: inProgress.work_done_items,
    });
    expect(reopenedData.actual_delivery_at).toBeTruthy();

    const secondResponse = await startNextVisit(jsonRequest({
      ...newCard,
      date: "2026-12-01",
      status: "Open",
      demanded_repairs: ["Follow-up repair"],
      work_done_items: [],
    }), routeParams(first.id));
    const second = await secondResponse.json();
    expect(secondResponse.status).toBe(201);
    expect(second.data.job_number).toBe("176");
    expect(second.vehicle.visit_count).toBe(2);
    expect(db.collections.get("jobCardVisits")?.size).toBe(2);
  });
});
