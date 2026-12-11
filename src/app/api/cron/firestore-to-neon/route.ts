import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { getNeonPool } from "@/lib/db/neon";
import { importFirestoreCollection } from "@/lib/db/firestore-import";

export const runtime = "nodejs";
export const maxDuration = 300;

function isAuthorized(request: Request) {
  const secret = process.env.CRON_SECRET;
  const authorization = request.headers.get("authorization");
  if (!secret || !authorization?.startsWith("Bearer ")) return false;

  const provided = Buffer.from(authorization.slice("Bearer ".length));
  const expected = Buffer.from(secret);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

export async function GET(request: Request) {
  if (!process.env.CRON_SECRET) {
    console.error("Firestore import cron is missing CRON_SECRET.");
    return NextResponse.json({ error: "Cron is not configured." }, { status: 503 });
  }
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  try {
    const result = await importFirestoreCollection({
      collection: "expenses",
      mode: "write",
      pool: getNeonPool(),
      preserveExisting: true,
    });
    console.info("Firestore expenses sync completed.", {
      runId: result.runId,
      documentsSeen: result.documentsSeen,
      documentsInserted: result.documentsInserted,
    });
    return NextResponse.json({
      ok: true,
      runId: result.runId,
      documentsSeen: result.documentsSeen,
      documentsInserted: result.documentsInserted,
    });
  } catch (error) {
    console.error("Firestore expenses sync failed.", error);
    return NextResponse.json({ error: "Firestore sync failed." }, { status: 500 });
  }
}
