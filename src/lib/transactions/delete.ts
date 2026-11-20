import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { getCurrentUserProfile } from "@/lib/auth";
import { getFirebaseAdminDb, getFirebaseAdminStorageBucket } from "@/lib/firebase/admin";
import { can } from "@/lib/permissions";
import { allowWrite } from "@/lib/write-rate-limit";

export async function deleteTransaction(request: Request, id: string) {
  const profile = await getCurrentUserProfile();
  if (!profile) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!can(profile, "deleteOwnTransactions")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const limited = await allowWrite(profile.id, "transaction-delete");
  if (!limited) {
    return NextResponse.json({ error: "Too many writes. Try again shortly." }, { status: 429 });
  }
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) {
    return NextResponse.json({ error: "Invalid transaction." }, { status: 422 });
  }

  try {
    const db = getFirebaseAdminDb();
    const transactionRef = db.collection("expenses").doc(id);
    const snapshot = await transactionRef.get();
    if (!snapshot.exists || snapshot.data()?.deletedAt || snapshot.data()?.deleted_at) {
      return NextResponse.json({ error: "Transaction not found." }, { status: 404 });
    }

    const row = snapshot.data()!;
    const archivedBillPath =
      typeof row.bill_path === "string"
        ? `archived-expense-bills/${String(row.created_by ?? profile.id)}/${randomUUID()}`
        : null;
    if (typeof row.bill_path === "string" && archivedBillPath) {
      await getFirebaseAdminStorageBucket()
        .file(row.bill_path)
        .copy(getFirebaseAdminStorageBucket().file(archivedBillPath));
    }
    const deletedAt = new Date().toISOString();
    const auditRef = db.collection("auditLogs").doc();
    const revisionRef = db.collection("operations").doc("transactionsRevision_shared");
    const batch = db.batch();
    batch.update(transactionRef, {
      deletedAt,
      deleted_at: deletedAt,
      deletedBy: profile.id,
      bill_path: null,
      bill_archive_path: archivedBillPath,
    });
    batch.set(auditRef, {
      actorUid: profile.id,
      action: "transaction_deleted",
      targetUid: id,
      category: String(row.category ?? ""),
      amount: Number(row.amount ?? 0),
      timestamp: deletedAt,
      ip:
        request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
        request.headers.get("x-real-ip")?.trim() ||
        null,
    });
    batch.set(revisionRef, { revision: FieldValue.increment(1) }, { merge: true });
    await batch.commit();
    if (typeof row.bill_path === "string") {
      try {
        await getFirebaseAdminStorageBucket().file(row.bill_path).delete({ ignoreNotFound: true });
      } catch (error) {
        console.error("Could not remove archived bill source:", id, error);
      }
    }
    return NextResponse.json({ ok: true, undoUntil: Date.now() + 8000 });
  } catch (error) {
    console.error("Unable to soft-delete transaction:", id, error);
    return NextResponse.json({ error: "Unable to delete transaction." }, { status: 500 });
  }
}

export async function undoTransaction(id: string) {
  const profile = await getCurrentUserProfile();
  if (!profile) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const limited = await allowWrite(profile.id, "transaction-undo");
  if (!limited) {
    return NextResponse.json({ error: "Too many writes. Try again shortly." }, { status: 429 });
  }
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) {
    return NextResponse.json({ error: "Invalid transaction." }, { status: 422 });
  }

  try {
    const db = getFirebaseAdminDb();
    const ref = db.collection("expenses").doc(id);
    const snapshot = await ref.get();
    const row = snapshot.data();
    const deletedAtValue = row?.deletedAt ?? row?.deleted_at;
    const deletedAt = typeof deletedAtValue === "string" ? Date.parse(deletedAtValue) : NaN;
    if (!snapshot.exists || !Number.isFinite(deletedAt) || Date.now() - deletedAt > 8000) {
      return NextResponse.json({ error: "Undo window has expired." }, { status: 410 });
    }
    const batch = db.batch();
    batch.update(ref, {
      deletedAt: null,
      deleted_at: null,
      deletedBy: null,
      bill_path: row?.bill_archive_path ?? null,
      bill_archive_path: null,
    });
    batch.set(db.collection("auditLogs").doc(), {
      actorUid: profile.id,
      action: "transaction_delete_undone",
      targetUid: id,
      timestamp: new Date().toISOString(),
    });
    batch.set(db.collection("operations").doc("transactionsRevision_shared"), {
      revision: FieldValue.increment(1),
    }, { merge: true });
    await batch.commit();
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Unable to undo transaction deletion:", id, error);
    return NextResponse.json({ error: "Unable to restore transaction." }, { status: 500 });
  }
}
