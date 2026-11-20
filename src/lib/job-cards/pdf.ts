import "regenerator-runtime/runtime";
import fontkit from "@pdf-lib/fontkit";
import {
  PDFDocument,
  PDFHexString,
  PageSizes,
  StandardFonts,
  rgb,
  type PDFFont,
  type PDFPage,
} from "pdf-lib";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { calculateJobCardTotal, formatJobDateTime } from "@/lib/job-cards/job-order";
import type { JobCard, VehicleCard } from "@/lib/job-cards/types";
import { VEHICLE_CHECKLIST_ITEMS } from "@/lib/job-cards/types";

const blue = rgb(43 / 255, 42 / 255, 143 / 255);
const red = rgb(0.78, 0.08, 0.1);
const staticPdfDate = new Date("2000-01-01T00:00:00.000Z");
const authorizationText =
  "I hereby authorise the job described to be executed using necessary material and parts at my cost. I authorise the vehicle to be stored, repaired, tested and driven for service and repair purpose at my risk.";
const a4Height = PageSizes.A4[1];

type PdfFonts = {
  regular: PDFFont;
  bold: PDFFont;
  malayalam: PDFFont;
};

type PdfOptions = {
  paperSize?: "A4" | "LETTER";
};

type OverflowRepair = { number: number; text: string };
type PreparedWorkRow = { index: number; label: string; amount: number; lines: string[] };

const segmenter = new Intl.Segmenter("ml", { granularity: "grapheme" });

async function loadFonts(document: PDFDocument): Promise<PdfFonts> {
  document.registerFontkit(fontkit);
  const malayalamBytes = await readFile(join(
    process.cwd(),
    "public",
    "fonts",
    "Manjari-Malayalam-Regular.woff",
  ));
  return {
    regular: await document.embedFont(StandardFonts.Helvetica),
    bold: await document.embedFont(StandardFonts.HelveticaBold),
    malayalam: await document.embedFont(malayalamBytes, { subset: true }),
  };
}

function isMalayalamCluster(value: string) {
  return /[\u0D00-\u0D7F\u20B9]/u.test(value);
}

function fontForCluster(value: string, fonts: PdfFonts, bold = false) {
  return isMalayalamCluster(value) ? fonts.malayalam : bold ? fonts.bold : fonts.regular;
}

function textRuns(value: string, fonts: PdfFonts, bold = false) {
  const runs: Array<{ text: string; font: PDFFont }> = [];
  for (const { segment } of segmenter.segment(value)) {
    const font = fontForCluster(segment, fonts, bold);
    const previous = runs[runs.length - 1];
    if (previous?.font === font) previous.text += segment;
    else runs.push({ text: segment, font });
  }
  return runs;
}

function textWidth(value: string, size: number, fonts: PdfFonts, bold = false) {
  return textRuns(value, fonts, bold).reduce((width, run) => {
    return width + run.font.widthOfTextAtSize(run.text, size);
  }, 0);
}

function drawText(
  page: PDFPage,
  value: string,
  x: number,
  top: number,
  size: number,
  fonts: PdfFonts,
  options: { color?: typeof blue; bold?: boolean; maxWidth?: number } = {},
) {
  const scale = page.getHeight() / a4Height;
  let cursorX = x;
  let remaining = options.maxWidth ?? Number.POSITIVE_INFINITY;
  for (const run of textRuns(value, fonts, options.bold)) {
    if (remaining <= 0) break;
    const scaledSize = size * scale;
    const width = run.font.widthOfTextAtSize(run.text, scaledSize);
    page.drawText(run.text, {
      x: cursorX,
      y: page.getHeight() - top * scale - scaledSize,
      size: scaledSize,
      font: run.font,
      color: options.color ?? blue,
      maxWidth: remaining,
    });
    cursorX += Math.min(width, remaining);
    remaining -= width;
  }
}

function wrapText(value: string, maxWidth: number, size: number, fonts: PdfFonts, bold = false) {
  const lines: string[] = [];
  const paragraphs = value.replace(/\r\n/g, "\n").split("\n");
  for (const paragraph of paragraphs) {
    let line = "";
    const tokens = paragraph.match(/\S+|\s+/gu) ?? [];
    for (const token of tokens) {
      if (/^\s+$/u.test(token)) {
        if (line && textWidth(line + " ", size, fonts, bold) <= maxWidth) line += " ";
        continue;
      }
      const candidate = line ? `${line} ${token}` : token;
      if (textWidth(candidate, size, fonts, bold) <= maxWidth) {
        line = candidate;
        continue;
      }
      if (line) lines.push(line.trimEnd());
      line = "";
      for (const { segment } of segmenter.segment(token)) {
        const partial = line + segment;
        if (line && textWidth(partial, size, fonts, bold) > maxWidth) {
          lines.push(line);
          line = segment;
        } else {
          line = partial;
        }
      }
    }
    lines.push(line.trimEnd());
  }
  return lines.length ? lines : [""];
}

function drawTextLines(
  page: PDFPage,
  lines: string[],
  x: number,
  top: number,
  size: number,
  fonts: PdfFonts,
  options: { color?: typeof blue; bold?: boolean; lineHeight?: number; maxWidth?: number } = {},
) {
  const lineHeight = options.lineHeight ?? size + 2;
  lines.forEach((line, index) => drawText(page, line, x, top + index * lineHeight, size, fonts, options));
}

function drawRule(page: PDFPage, x1: number, top: number, x2: number, width = 0.6) {
  const scale = page.getHeight() / a4Height;
  const y = page.getHeight() - top * scale;
  page.drawLine({ start: { x: x1, y }, end: { x: x2, y }, thickness: width * scale, color: blue });
}

function drawBox(page: PDFPage, x: number, top: number, width: number, height: number, lineWidth = 0.8) {
  const scale = page.getHeight() / a4Height;
  page.drawRectangle({
    x,
    y: page.getHeight() - (top + height) * scale,
    width,
    height: height * scale,
    borderColor: blue,
    borderWidth: lineWidth * scale,
  });
}

function drawField(
  page: PDFPage,
  label: string,
  value: string,
  x: number,
  top: number,
  width: number,
  height: number,
  fonts: PdfFonts,
  options: { valueColor?: typeof blue; valueSize?: number; valueBold?: boolean; maxLines?: number } = {},
) {
  drawBox(page, x, top, width, height);
  drawText(page, label, x + 5, top + 3, 6.5, fonts, { bold: true });
  const size = options.valueSize ?? 9;
  const lines = wrapText(value, width - 10, size, fonts, options.valueBold);
  drawTextLines(page, lines.slice(0, options.maxLines ?? 2), x + 5, top + 14, size, fonts, {
    color: options.valueColor ?? blue,
    bold: options.valueBold,
    lineHeight: size + 1,
    maxWidth: width - 10,
  });
}

function drawSectionTitle(page: PDFPage, title: string, x: number, top: number, width: number, fonts: PdfFonts) {
  drawText(page, title, x + 5, top + 3, 8, fonts, { bold: true });
  drawRule(page, x, top + 15, x + width);
}

function moneyText(amount: number) {
  return Number.isFinite(amount) ? amount.toFixed(2) : "0.00";
}

function makeDocument(options: PdfOptions = {}) {
  const size = options.paperSize === "LETTER" ? PageSizes.Letter : PageSizes.A4;
  return PDFDocument.create({ updateMetadata: false }).then((document) => {
    document.setTitle("Techno Car Service Job Card");
    document.setAuthor("Techno Car Service, Kundara");
    document.setSubject("Vehicle service job card");
    document.setProducer("Garage Workshop");
    document.setCreator("Garage Workshop");
    document.setCreationDate(staticPdfDate);
    document.setModificationDate(staticPdfDate);
    const fixedId = "5443532D4A4F422D434152442D303031";
    document.context.trailerInfo.ID = document.context.obj([
      PDFHexString.of(fixedId),
      PDFHexString.of(fixedId),
    ]);
    return { document, size };
  });
}

function drawCompanyHeader(
  page: PDFPage,
  jobNumber: string,
  date: string,
  time: string,
  fonts: PdfFonts,
) {
  const left = 28;
  const gap = 8;
  const rightWidth = 177;
  const leftWidth = page.getWidth() - left * 2 - gap - rightWidth;
  drawBox(page, left, 22, leftWidth, 59, 1.5);
  drawText(page, "TECHNO CAR SERVICE", left + 10, 29, 15, fonts, { bold: true });
  drawText(page, "Near Hospital Junction, Kundara", left + 10, 50, 8.5, fonts);
  drawText(page, "Ph: 2529250  |  Mob: 9847922771", left + 10, 64, 8.5, fonts);

  const detailsX = left + leftWidth + gap;
  drawBox(page, detailsX, 22, rightWidth, 59, 1.5);
  drawText(page, "JOB ORDER NO.", detailsX + 8, 28, 7, fonts, { bold: true });
  drawText(page, jobNumber, detailsX + 8, 39, 15, fonts, { bold: true, color: red });
  drawText(page, `Date: ${date || "________________"}`, detailsX + 8, 59, 8, fonts);
  drawText(page, `Time: ${time || "________"}`, detailsX + 96, 59, 8, fonts);
}

function drawFirstPage(
  page: PDFPage,
  job: Partial<JobCard>,
  fonts: PdfFonts,
  isBlank: boolean,
) {
  const width = page.getWidth();
  const margin = 28;
  const innerWidth = width - margin * 2;
  drawCompanyHeader(page, isBlank ? "" : String(job.job_number ?? ""), isBlank ? "" : String(job.date ?? ""), isBlank ? "" : String(job.job_order_time ?? ""), fonts);

  const customerTop = 89;
  drawSectionTitle(page, "CUSTOMER", margin, customerTop, innerWidth, fonts);
  const customerWidth = innerWidth * 0.57;
  const phoneX = margin + customerWidth;
  drawField(page, "Name", isBlank ? "" : `${job.customer_title ? `${job.customer_title} ` : ""}${job.customer_name ?? ""}`, margin, customerTop + 17, customerWidth, 27, fonts);
  drawField(page, "Address", isBlank ? "" : String(job.customer_address ?? ""), margin, customerTop + 44, customerWidth, 48, fonts, { maxLines: 4, valueSize: 8 });
  const phoneCellWidth = (innerWidth - customerWidth) / 2;
  drawField(page, "Phone (O) - Office", isBlank ? "" : String(job.phone_office ?? ""), phoneX, customerTop + 17, phoneCellWidth, 27, fonts);
  drawField(page, "Phone (R) - Residence", isBlank ? "" : String(job.phone_residence ?? ""), phoneX + phoneCellWidth, customerTop + 17, phoneCellWidth, 27, fonts);
  drawField(page, "Mobile", isBlank ? "" : String(job.mobile_number ?? job.phone_number ?? ""), phoneX, customerTop + 44, innerWidth - customerWidth, 48, fonts, { valueSize: 10 });

  const vehicleTop = 204;
  drawSectionTitle(page, "VEHICLE", margin, vehicleTop, innerWidth, fonts);
  const vehicleFields: Array<[string, string, number]> = [
    ["Model", String(job.vehicle_model ?? ""), 0.22],
    ["Regn. No.", String(job.vehicle_number ?? ""), 0.22],
    ["Chassis No.", String(job.chassis_number ?? ""), 0.22],
    ["Engine No.", String(job.engine_number ?? ""), 0.19],
    ["Kilometers", job.kilometers === undefined ? "" : Number(job.kilometers).toLocaleString("en-IN"), 0.15],
  ];
  let fieldX = margin;
  const vehicleTopRow = vehicleTop + 17;
  for (const [label, value, ratio] of vehicleFields) {
    const fieldWidth = innerWidth * ratio;
    drawField(page, label, isBlank ? "" : value, fieldX, vehicleTopRow, fieldWidth, 37, fonts, { valueSize: 8 });
    fieldX += fieldWidth;
  }

  const detailsTop = 263;
  const panelHeight = 223;
  const repairWidth = innerWidth * 0.62;
  const detailX = margin + repairWidth + 7;
  const detailWidth = innerWidth - repairWidth - 7;
  drawBox(page, margin, detailsTop, repairWidth, panelHeight, 1);
  drawSectionTitle(page, "DEMANDED REPAIRS", margin, detailsTop, repairWidth, fonts);
  const repairs = isBlank ? [] : (job.demanded_repairs ?? []).filter((line) => line.trim());
  const overflowRepairs: OverflowRepair[] = [];
  const columnGap = 9;
  const columnWidth = (repairWidth - 20 - columnGap) / 2;
  const rowTop = detailsTop + 21;
  const rowHeight = 24.7;
  for (let index = 0; index < 16; index += 1) {
    const column = Math.floor(index / 8);
    const rowIndex = index % 8;
    const x = margin + 6 + column * (columnWidth + columnGap);
    const top = rowTop + rowIndex * rowHeight;
    drawRule(page, x, top + rowHeight - 2, x + columnWidth);
    drawText(page, `${index + 1}.`, x, top + 3, 7, fonts, { bold: true });
    const repair = repairs[index] ?? "";
    const lines = wrapText(repair, columnWidth - 20, 7.2, fonts);
    drawTextLines(page, lines.slice(0, 2), x + 15, top + 2, 7.2, fonts, {
      lineHeight: 8,
      maxWidth: columnWidth - 18,
    });
    if (lines.length > 2) {
      drawText(page, "(continued)", x + 15, top + 18, 5.5, fonts);
      overflowRepairs.push({ number: index + 1, text: repair });
    }
  }
  for (let index = 16; index < repairs.length; index += 1) {
    overflowRepairs.push({ number: index + 1, text: repairs[index] });
  }

  drawBox(page, detailX, detailsTop, detailWidth, panelHeight, 1);
  drawSectionTitle(page, "DELIVERY DETAILS", detailX, detailsTop, detailWidth, fonts);
  drawText(page, `Dealer: ${isBlank ? "" : String(job.dealer_name ?? "")}`, detailX + 6, detailsTop + 19, 7, fonts, { maxWidth: detailWidth - 12 });
  drawText(page, `Dealer Date: ${isBlank ? "" : String(job.dealer_date ?? job.delivery_date ?? "")}`, detailX + 6, detailsTop + 31, 7, fonts, { maxWidth: detailWidth - 12 });
  drawText(page, `Fuel: ${isBlank ? "" : String(job.fuel_level ?? "")}`, detailX + 6, detailsTop + 44, 7.5, fonts, { bold: true });
  drawRule(page, detailX + 6, detailsTop + 56, detailX + detailWidth - 6);
  drawText(page, "CHECKLIST", detailX + 6, detailsTop + 59, 6.5, fonts, { bold: true });
  for (let index = 0; index < VEHICLE_CHECKLIST_ITEMS.length; index += 1) {
    const [key, label] = VEHICLE_CHECKLIST_ITEMS[index];
    const top = detailsTop + 70 + index * 14;
    const checked = !isBlank && Boolean(job.vehicle_checklist?.[key]);
    drawBox(page, detailX + 6, top + 1, 7, 7, 0.6);
    if (checked) {
      const scale = page.getHeight() / a4Height;
      page.drawLine({
        start: { x: detailX + 7, y: page.getHeight() - (top + 4) * scale },
        end: { x: detailX + 10, y: page.getHeight() - (top + 7) * scale },
        thickness: 1,
        color: blue,
      });
      page.drawLine({
        start: { x: detailX + 10, y: page.getHeight() - (top + 7) * scale },
        end: { x: detailX + 13, y: page.getHeight() - (top + 1) * scale },
        thickness: 1,
        color: blue,
      });
    }
    const detail = job.vehicle_checklist_details?.[key];
    const suffix = isBlank ? "" : [detail?.quantity, detail?.note].filter(Boolean).join(" ");
    drawText(page, `${label}${suffix ? ` - ${suffix}` : ""}`, detailX + 17, top, 6.3, fonts, { maxWidth: detailWidth - 23 });
  }
  drawRule(page, detailX + 6, detailsTop + 184, detailX + detailWidth - 6);
  drawText(page, "SHORTAGE / DAMAGE", detailX + 6, detailsTop + 187, 6.3, fonts, { bold: true });
  const shortage = isBlank ? "" : String(job.shortage_damage_notes ?? "");
  const shortageLines = wrapText(shortage, detailWidth - 12, 6.3, fonts);
  drawTextLines(page, shortageLines.slice(0, 3), detailX + 6, detailsTop + 197, 6.3, fonts, {
    lineHeight: 7,
    maxWidth: detailWidth - 12,
  });

  drawBox(page, margin, 493, innerWidth, 32);
  drawText(page, "PROMISED DELIVERY", margin + 7, 498, 6.5, fonts, { bold: true });
  drawText(page, isBlank ? "" : formatJobDateTime(String(job.promised_delivery_at ?? "")), margin + 8, 510, 8, fonts);
  drawRule(page, margin + innerWidth / 2, 493, margin + innerWidth / 2);
  drawText(page, "ACTUAL DELIVERY", margin + innerWidth / 2 + 7, 498, 6.5, fonts, { bold: true });
  drawText(page, isBlank ? "" : formatJobDateTime(String(job.actual_delivery_at ?? "")), margin + innerWidth / 2 + 8, 510, 8, fonts);

  drawBox(page, margin, 531, innerWidth, 61);
  drawText(page, "AUTHORISATION", margin + 7, 536, 6.5, fonts, { bold: true });
  const authorizationLines = wrapText(authorizationText, innerWidth - 14, 8, fonts);
  drawTextLines(page, authorizationLines, margin + 7, 548, 8, fonts, {
    lineHeight: 10,
    maxWidth: innerWidth - 14,
  });

  const signatureTop = 600;
  const signatureGap = 14;
  const signatureWidth = (innerWidth - signatureGap) / 2;
  const customerSignatureX = margin;
  const frontmanSignatureX = margin + signatureWidth + signatureGap;
  drawBox(page, customerSignatureX, signatureTop, signatureWidth, 47);
  drawBox(page, frontmanSignatureX, signatureTop, signatureWidth, 47);
  drawText(page, "Customer Signature", customerSignatureX + 6, signatureTop + 34, 6.5, fonts);
  const frontman = isBlank ? "" : String(job.frontman_name ?? "");
  drawText(page, `Signature of Frontaman${frontman ? ` - ${frontman}` : ""}`, frontmanSignatureX + 6, signatureTop + 34, 6.5, fonts, {
    maxWidth: signatureWidth - 12,
  });

  const workTop = 654;
  const workWidth = innerWidth;
  drawBox(page, margin, workTop, workWidth, 154, 1);
  drawSectionTitle(page, "ADDITIONAL WORK REQUIRED / WORK DONE", margin, workTop, workWidth, fonts);
  drawText(page, "Work Done", margin + 7, workTop + 19, 6.8, fonts, { bold: true });
  drawText(page, "Amount (INR)", margin + workWidth - 90, workTop + 19, 6.8, fonts, { bold: true });
  drawRule(page, margin + 6, workTop + 31, margin + workWidth - 6, 1);

  const allWork = isBlank ? [] : (job.work_done_items ?? []);
  const shownWork: PreparedWorkRow[] = [];
  const overflowWork: PreparedWorkRow[] = [];
  let rowY = workTop + 33;
  for (let index = 0; index < allWork.length; index += 1) {
    const item = allWork[index];
    const lines = wrapText(item.work_done, workWidth - 119, 7.5, fonts);
    const rowHeight = Math.max(17, Math.min(32, lines.length * 8 + 4));
    if (shownWork.length < 5 && rowY + rowHeight <= workTop + 130) {
      shownWork.push({ index, label: item.work_done, amount: item.amount, lines: lines.slice(0, 3) });
      drawTextLines(page, lines.slice(0, 3), margin + 7, rowY + 2, 7.5, fonts, { lineHeight: 8, maxWidth: workWidth - 119 });
      drawText(page, moneyText(item.amount), margin + workWidth - 89, rowY + 2, 7.5, fonts);
      rowY += rowHeight;
      drawRule(page, margin + 6, rowY, margin + workWidth - 6, 0.5);
    } else {
      overflowWork.push({ index, label: item.work_done, amount: item.amount, lines });
    }
  }
  let blankRows = isBlank ? 5 : Math.max(0, 5 - shownWork.length);
  while (blankRows > 0 && rowY + 17 <= workTop + 130) {
    rowY += 17;
    drawRule(page, margin + 6, rowY, margin + workWidth - 6, 0.5);
    blankRows -= 1;
  }
  const total = calculateJobCardTotal(allWork);
  if (!overflowWork.length) {
    drawText(page, isBlank ? "TOTAL: INR __________" : `TOTAL: INR ${moneyText(total)}`, margin + workWidth - 165, workTop + 137, 8, fonts, { bold: true });
  } else {
    drawText(page, "TOTAL: SEE CONTINUATION", margin + workWidth - 165, workTop + 137, 7.5, fonts, { bold: true });
  }

  const overflowShortage = shortageLines.slice(3);
  return { overflowRepairs, overflowWork, overflowShortage };
}

async function embedSignature(
  document: PDFDocument,
  page: PDFPage,
  dataUrl: string,
  x: number,
  top: number,
  width: number,
  height: number,
) {
  const match = dataUrl.match(/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/);
  if (!match) return;
  const image = await document.embedPng(Buffer.from(match[1], "base64"));
  const pageScale = page.getHeight() / a4Height;
  const scale = Math.min(width / image.width, (height * pageScale) / image.height);
  const drawWidth = image.width * scale;
  const drawHeight = image.height * scale;
  page.drawImage(image, {
    x,
    y: page.getHeight() - top * pageScale - drawHeight,
    width: drawWidth,
    height: drawHeight,
  });
}

function drawContinuationHeader(page: PDFPage, title: string, jobNumber: string, fonts: PdfFonts) {
  const margin = 28;
  drawBox(page, margin, 22, page.getWidth() - margin * 2, 50, 1.2);
  drawText(page, "TECHNO CAR SERVICE - JOB ORDER CONTINUATION", margin + 9, 29, 11, fonts, { bold: true });
  drawText(page, `Job Order No.: ${jobNumber || "________________"}`, margin + 9, 49, 8, fonts, { color: red, bold: true });
  drawText(page, title, margin, 88, 9, fonts, { bold: true });
}

function drawRepairContinuationPages(
  document: PDFDocument,
  size: [number, number],
  repairs: OverflowRepair[],
  jobNumber: string,
  fonts: PdfFonts,
) {
  if (!repairs.length) return;
  const margin = 28;
  const width = size[0] - margin * 2;
  const layoutHeight = a4Height;
  let cursor = 0;
  while (cursor < repairs.length) {
    const page = document.addPage(size);
    drawContinuationHeader(page, "DEMANDED REPAIRS - CONTINUED", jobNumber, fonts);
    let top = 108;
    while (cursor < repairs.length) {
      const item = repairs[cursor];
      const lines = wrapText(`${item.number}. ${item.text}`, width - 14, 9, fonts);
      const height = Math.max(20, lines.length * 11 + 5);
      if (top + height > layoutHeight - 30) break;
      drawTextLines(page, lines, margin + 5, top + 2, 9, fonts, { lineHeight: 11, maxWidth: width - 12 });
      top += height;
      drawRule(page, margin, top, margin + width, 0.6);
      cursor += 1;
    }
  }
}

function drawWorkContinuationPages(
  document: PDFDocument,
  size: [number, number],
  rows: PreparedWorkRow[],
  total: number,
  jobNumber: string,
  fonts: PdfFonts,
) {
  if (!rows.length) return;
  const margin = 28;
  const width = size[0] - margin * 2;
  const layoutHeight = a4Height;
  let cursor = 0;
  while (cursor < rows.length) {
    const page = document.addPage(size);
    drawContinuationHeader(page, "ADDITIONAL WORK REQUIRED / WORK DONE - CONTINUED", jobNumber, fonts);
    const amountX = margin + width - 94;
    drawText(page, "Work Done", margin + 5, 98, 7.5, fonts, { bold: true });
    drawText(page, "Amount (INR)", amountX, 98, 7.5, fonts, { bold: true });
    drawRule(page, margin, 111, margin + width, 1);
    let top = 114;
    while (cursor < rows.length) {
      const item = rows[cursor];
      const lines = wrapText(item.label, width - 112, 8.5, fonts);
      const height = Math.max(20, lines.length * 10 + 5);
      if (top + height > layoutHeight - 45) break;
      drawTextLines(page, lines, margin + 5, top + 2, 8.5, fonts, { lineHeight: 10, maxWidth: width - 112 });
      drawText(page, moneyText(item.amount), amountX, top + 2, 8.5, fonts);
      top += height;
      drawRule(page, margin, top, margin + width, 0.6);
      cursor += 1;
    }
    if (cursor === rows.length) {
      drawText(page, `TOTAL: INR ${moneyText(total)}`, amountX - 20, layoutHeight - 31, 9, fonts, { bold: true });
    }
  }
}

function drawShortageContinuation(
  document: PDFDocument,
  size: [number, number],
  lines: string[],
  jobNumber: string,
  fonts: PdfFonts,
) {
  if (!lines.length) return;
  const page = document.addPage(size);
  drawContinuationHeader(page, "SHORTAGE / DAMAGE - CONTINUED", jobNumber, fonts);
  drawTextLines(page, lines, 33, 108, 9, fonts, { lineHeight: 12, maxWidth: size[0] - 66 });
}

async function createJobCardPdf(job: Partial<JobCard>, isBlank: boolean, options: PdfOptions = {}) {
  const { document, size } = await makeDocument(options);
  const fonts = await loadFonts(document);
  const firstPage = document.addPage(size);
  const overflow = drawFirstPage(firstPage, job, fonts, isBlank);
  const jobNumber = isBlank ? "" : String(job.job_number ?? "");
  drawRepairContinuationPages(document, size, overflow.overflowRepairs, jobNumber, fonts);
  drawWorkContinuationPages(document, size, overflow.overflowWork, calculateJobCardTotal(job.work_done_items ?? []), jobNumber, fonts);
  drawShortageContinuation(document, size, overflow.overflowShortage, jobNumber, fonts);

  if (!isBlank) {
    const margin = 28;
    const signatureGap = 14;
    const signatureWidth = (size[0] - margin * 2 - signatureGap) / 2;
    const signatureSlots = [
      { key: "customer_signature_data_url", x: margin + 6 },
      { key: "frontman_signature_data_url", x: margin + signatureWidth + signatureGap + 6 },
    ] as const;
    for (const slot of signatureSlots) {
      const dataUrl = String(job[slot.key] ?? "");
      if (dataUrl) {
        await embedSignature(document, firstPage, dataUrl, slot.x, 604, signatureWidth - 12, 25);
      }
    }
  }
  return document.save({ useObjectStreams: false });
}

export async function generateJobCardPdf(job: JobCard, options: PdfOptions = {}) {
  return createJobCardPdf(job, false, options);
}

export async function generateBlankJobCardPdf(options: PdfOptions = {}) {
  return createJobCardPdf({}, true, options);
}

function drawHistoryPageHeader(page: PDFPage, vehicle: VehicleCard, fonts: PdfFonts, pageNumber: number) {
  const margin = 30;
  const width = page.getWidth() - margin * 2;
  drawBox(page, margin, 24, width, 78, 1.2);
  drawText(page, "TECHNO CAR SERVICE", margin + 10, 31, 14, fonts, { bold: true });
  drawText(page, "VEHICLE SERVICE HISTORY", margin + 10, 54, 9, fonts, { bold: true });
  drawText(page, `${vehicle.vehicle_number}  |  ${vehicle.vehicle_model}`, margin + 10, 72, 9, fonts);
  drawText(page, `${vehicle.customer_name}  |  ${vehicle.mobile_number}`, margin + 10, 86, 8, fonts);
  drawText(page, `Page ${pageNumber}`, margin + width - 48, 86, 7, fonts);
}

export async function generateVehicleHistoryPdf(
  vehicle: VehicleCard,
  visits: JobCard[],
  options: PdfOptions & { appendVisitForms?: boolean } = {},
) {
  const { document, size } = await makeDocument(options);
  const fonts = await loadFonts(document);
  let pageNumber = 1;
  let page = document.addPage(size);
  drawHistoryPageHeader(page, vehicle, fonts, pageNumber);
  drawText(page, "VEHICLE", 32, 116, 8, fonts, { bold: true });
  drawText(page, `Chassis: ${vehicle.chassis_number || "—"}   Engine: ${vehicle.engine_number || "—"}   Latest km: ${vehicle.kilometers.toLocaleString("en-IN")}`, 32, 130, 8, fonts, { maxWidth: size[0] - 64 });
  drawText(page, `Lifetime visits: ${visits.length}   Total billed: INR ${moneyText(visits.reduce((total, visit) => total + calculateJobCardTotal(visit.work_done_items), 0))}`, 32, 145, 8, fonts, { bold: true });

  const margin = 30;
  const tableTop = 168;
  const tableWidth = size[0] - margin * 2;
  const columns = {
    job: margin + 6,
    date: margin + 90,
    km: margin + 158,
    work: margin + 218,
    amount: margin + tableWidth - 68,
  };
  const drawTableHeader = (target: PDFPage, top: number) => {
    drawBox(target, margin, top, tableWidth, 20, 0.8);
    drawText(target, "Job Order", columns.job, top + 5, 6.7, fonts, { bold: true });
    drawText(target, "Date", columns.date, top + 5, 6.7, fonts, { bold: true });
    drawText(target, "Km", columns.km, top + 5, 6.7, fonts, { bold: true });
    drawText(target, "Work Done", columns.work, top + 5, 6.7, fonts, { bold: true });
    drawText(target, "Amount", columns.amount, top + 5, 6.7, fonts, { bold: true });
  };
  drawTableHeader(page, tableTop);
  let top = tableTop + 20;
  for (const visit of visits) {
    const work = visit.work_done_items.map((row) => row.work_done).filter(Boolean).join(" · ") || "—";
    const workLines = wrapText(work, columns.amount - columns.work - 10, 7, fonts);
    const rowHeight = Math.max(19, workLines.length * 8 + 5);
    if (top + rowHeight > size[1] - 35) {
      pageNumber += 1;
      page = document.addPage(size);
      drawHistoryPageHeader(page, vehicle, fonts, pageNumber);
      drawTableHeader(page, 116);
      top = 136;
    }
    drawText(page, visit.job_number, columns.job, top + 5, 7, fonts, { color: red, bold: true });
    drawText(page, visit.date.slice(0, 10), columns.date, top + 5, 7, fonts);
    drawText(page, visit.kilometers.toLocaleString("en-IN"), columns.km, top + 5, 7, fonts);
    drawTextLines(page, workLines, columns.work, top + 4, 7, fonts, { lineHeight: 8, maxWidth: columns.amount - columns.work - 10 });
    drawText(page, moneyText(calculateJobCardTotal(visit.work_done_items)), columns.amount, top + 5, 7, fonts);
    top += rowHeight;
    drawRule(page, margin, top, margin + tableWidth, 0.5);
  }
  if (options.appendVisitForms) {
    for (const visit of visits) {
      const bytes = await generateJobCardPdf(visit, options);
      const source = await PDFDocument.load(bytes);
      const copied = await document.copyPages(source, source.getPageIndices());
      copied.forEach((copiedPage) => document.addPage(copiedPage));
    }
  }
  return document.save({ useObjectStreams: false });
}

export function jobCardPdfFilename(job: Pick<JobCard, "job_number" | "vehicle_number">) {
  const safe = (value: string) => value.replace(/[^A-Za-z0-9-]+/g, "-").replace(/^-|-$/g, "");
  return `JobCard-${safe(job.job_number) || "Blank"}-${safe(job.vehicle_number) || "No-Registration"}.pdf`;
}

export function vehicleHistoryPdfFilename(vehicleNumber: string) {
  const safe = vehicleNumber.replace(/[^A-Za-z0-9-]+/g, "-").replace(/^-|-$/g, "");
  return `VehicleHistory-${safe || "No-Registration"}.pdf`;
}

export const JOB_CARD_AUTHORIZATION_TEXT = authorizationText;
