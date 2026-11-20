import { createCanvas, loadImage } from "@napi-rs/canvas";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { normalizeJobCardDocument } from "@/lib/job-cards/migration";
import {
  generateBlankJobCardPdf,
  generateJobCardPdf,
  generateVehicleHistoryPdf,
  JOB_CARD_AUTHORIZATION_TEXT,
  jobCardPdfFilename,
  vehicleHistoryPdfFilename,
} from "@/lib/job-cards/pdf";
import type { VehicleCard } from "@/lib/job-cards/types";

function makeJobCard(overrides: Record<string, unknown> = {}) {
  return normalizeJobCardDocument("card-175", {
    job_number: "175",
    date: "2026-11-12",
    job_order_time: "20:53",
    customer_title: "Ms.",
    customer_name: "അനു",
    customer_address: "കുണ്ടറ\nകൊല്ലം",
    phone_office: "2529250",
    phone_residence: "0474-2529250",
    mobile_number: "9847927711",
    vehicle_model: "Swift",
    vehicle_number: "KL01AB1234",
    chassis_number: "CH-1",
    engine_number: "EN-1",
    kilometers: 12000,
    demanded_repairs: ["Engine noise", "Check brakes"],
    dealer_name: "Techno Dealer",
    dealer_date: "2026-11-10",
    fuel_level: "1/2",
    vehicle_checklist: { toolkit: true, spare_wheel: true },
    vehicle_checklist_details: { toolkit: { checked: true, quantity: "1", note: "Present" } },
    shortage_damage_notes: "Scratch on right door",
    frontman_name: "Ravi",
    promised_delivery_at: "2026-11-14T16:30",
    actual_delivery_at: "",
    authorization_accepted: true,
    work_done_items: [
      { work_done: "Oil change", amount: 125.5 },
      { work_done: "Brake service", amount: 300 },
    ],
    status: "Open",
    ...overrides,
  });
}

function makeVehicle(overrides: Partial<VehicleCard> = {}): VehicleCard {
  return {
    id: "vehicle-1",
    vehicle_number: "KL-01-AB-1234",
    vehicle_model: "Swift",
    vehicle_brand: "",
    vehicle_type: "",
    chassis_number: "CH-1",
    engine_number: "EN-1",
    customer_title: "Ms.",
    customer_name: "അനു",
    customer_address: "കുണ്ടറ, കൊല്ലം",
    phone_number: "9847922771",
    phone_office: "2529250",
    phone_residence: "",
    mobile_number: "9847922771",
    kilometers: 12000,
    created_at: "2026-01-01",
    updated_at: "2026-11-12",
    is_active: true,
    latest_visit_id: "visit-175",
    active_visit_ids: [],
    visit_count: 1,
    owner_history: [],
    ...overrides,
  };
}

async function openPdf(bytes: Uint8Array) {
  return getDocument({ data: new Uint8Array(bytes), useSystemFonts: true }).promise;
}

async function extractText(bytes: Uint8Array) {
  const document = await openPdf(bytes);
  const pages: string[] = [];
  for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
    const page = await document.getPage(pageNumber);
    const content = await page.getTextContent();
    pages.push(content.items.map((item) => "str" in item ? item.str : "").join(" "));
  }
  await document.destroy();
  return pages;
}

async function renderPage(bytes: Uint8Array) {
  const document = await openPdf(bytes);
  const page = await document.getPage(1);
  const viewport = page.getViewport({ scale: 1 });
  const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
  const context = canvas.getContext("2d");
  const compatibleContext = Object.assign(context, { drawFocusIfNeeded() {} });
  await page.render({
    canvasContext: compatibleContext as unknown as CanvasRenderingContext2D,
    canvas: canvas as unknown as HTMLCanvasElement,
    viewport,
  }).promise;
  await document.destroy();
  return canvas;
}

describe("job card PDF generation", () => {
  it("embeds the paper-form fields, work rows, total, and exact authorization text", async () => {
    const job = makeJobCard();
    const pdf = await generateJobCardPdf(job);
    const text = (await extractText(pdf)).join(" ").replace(/\s+/g, " ");
    expect(text).toContain("TECHNO CAR SERVICE");
    expect(text).toContain("2529250");
    expect(text).toContain("9847922771");
    expect(text).toContain("175");
    expect(text).toContain("അനു");
    expect(text).toContain("KL-01-AB-1234");
    expect(text).toContain("Engine noise");
    expect(text).toContain("Check brakes");
    expect(text).toContain("Oil change");
    expect(text).toContain("125.50");
    expect(text).toContain("Brake service");
    expect(text).toContain("300.00");
    expect(text).toContain("TOTAL: INR 425.50");
    expect(text).toContain(JOB_CARD_AUTHORIZATION_TEXT);
    expect(jobCardPdfFilename(job)).toBe("JobCard-175-KL-01-AB-1234.pdf");
  });

  it("renders a Malayalam customer name as visible ink", async () => {
    const pdf = await generateJobCardPdf(makeJobCard());
    const canvas = await renderPage(pdf);
    const context = canvas.getContext("2d");
    const pixels = context.getImageData(28, 105, 320, 55).data;
    let nonWhitePixels = 0;
    for (let index = 0; index < pixels.length; index += 4) {
      if (pixels[index] < 245 || pixels[index + 1] < 245 || pixels[index + 2] < 245) nonWhitePixels += 1;
    }
    expect(nonWhitePixels).toBeGreaterThan(150);
  });

  it("paginates long repair and work lists without losing text", async () => {
    const repairs = Array.from({ length: 32 }, (_, index) => `Repair item ${index + 1}`);
    const work = Array.from({ length: 40 }, (_, index) => ({
      work_done: `Completed work row ${String(index + 1).padStart(2, "0")}`,
      amount: index + 1,
    }));
    const pdf = await generateJobCardPdf(makeJobCard({
      demanded_repairs: repairs,
      work_done_items: work,
    }));
    const pages = await extractText(pdf);
    const text = pages.join(" ").replace(/\s+/g, " ");
    expect(pages.length).toBeGreaterThan(1);
    for (const repair of repairs) expect(text).toContain(repair);
    for (const row of work) expect(text).toContain(row.work_done);
    expect(text).toContain("820.00");
    expect(text).toContain("TOTAL: INR 820.00");
  });

  it("exports paginated vehicle history with Malayalam owner, each job number, and lifetime totals", async () => {
    const visits = Array.from({ length: 55 }, (_, index) => makeJobCard({
      job_number: String(200 + index),
      job_order_no: 200 + index,
      date: `2026-${String(Math.floor(index / 28) + 1).padStart(2, "0")}-01`,
      demanded_repairs: [`Repair ${index + 1}`],
      work_done_items: [{ work_done: `Work ${index + 1}`, amount: 100 + index }],
    }));
    const pdf = await generateVehicleHistoryPdf(makeVehicle({ visit_count: visits.length }), visits);
    const pages = await extractText(pdf);
    const text = pages.join(" ").replace(/\s+/g, " ");
    const expectedTotal = visits.reduce((total, visit) => total + visit.work_done_items[0].amount, 0);

    expect(pages.length).toBeGreaterThan(1);
    expect(text).toContain("അനു");
    expect(text).toContain("200");
    expect(text).toContain("254");
    expect(text).toContain("Work 55");
    expect(text).toContain(`INR ${expectedTotal.toFixed(2)}`);
    expect(vehicleHistoryPdfFilename("KL-01-AB-1234")).toBe("VehicleHistory-KL-01-AB-1234.pdf");
  });

  it("exports a blank form with labels, no example data, and deterministic metadata/output", async () => {
    const [first, second] = await Promise.all([
      generateBlankJobCardPdf(),
      generateBlankJobCardPdf(),
    ]);
    expect(Buffer.from(first).equals(Buffer.from(second))).toBe(true);
    const text = (await extractText(first)).join(" ");
    expect(text).toContain("TECHNO CAR SERVICE");
    expect(text).toContain("DEMANDED REPAIRS");
    expect(text).toContain("Fuel");
    expect(text).toContain("ADDITIONAL WORK REQUIRED / WORK DONE");
    expect(text).not.toContain("അനു");
    expect(text).not.toContain("175");
  });

  it("matches the page-one visual snapshot within the approved pixel tolerance", async () => {
    const snapshotPath = fileURLToPath(new URL("./__snapshots__/job-card-page.png", import.meta.url));
    const actual = await renderPage(await generateBlankJobCardPdf());
    if (process.env.UPDATE_JOB_CARD_PDF_SNAPSHOT === "1") {
      await mkdir(fileURLToPath(new URL("./__snapshots__/", import.meta.url)), { recursive: true });
      await writeFile(snapshotPath, actual.toBuffer("image/png"));
      return;
    }
    const expectedImage = await loadImage(await readFile(snapshotPath));
    const expectedCanvas = createCanvas(expectedImage.width, expectedImage.height);
    expectedCanvas.getContext("2d").drawImage(expectedImage, 0, 0);
    expect(actual.width).toBe(expectedImage.width);
    expect(actual.height).toBe(expectedImage.height);
    const expectedPixels = expectedCanvas.getContext("2d").getImageData(0, 0, expectedImage.width, expectedImage.height).data;
    const actualPixels = actual.getContext("2d").getImageData(0, 0, actual.width, actual.height).data;
    let totalDifference = 0;
    for (let index = 0; index < expectedPixels.length; index += 4) {
      totalDifference += Math.abs(expectedPixels[index] - actualPixels[index]);
      totalDifference += Math.abs(expectedPixels[index + 1] - actualPixels[index + 1]);
      totalDifference += Math.abs(expectedPixels[index + 2] - actualPixels[index + 2]);
    }
    const meanDifference = totalDifference / (expectedPixels.length / 4 * 3);
    expect(meanDifference).toBeLessThan(0.5);
  });
});
