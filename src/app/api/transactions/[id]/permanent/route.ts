import { FieldValue } from "firebase-admin/firestore";
import { NextResponse } from "next/server";
import { getCurrentUserProfile } from "@/lib/auth";
import { getFirebaseAdminDb, getFirebaseAdminStorageBucket } from "@/lib/firebase/admin";
import { can } from "@/lib/permissions";
import { allowWrite } from "@/lib/write-rate-limit";

export async function DELETE(
  _request: Request,
  context: RouteContext<"/api/transactions/[id]/permanent">,
) {
  const { id } = await context.params;
  const profile = await getCurrentUserProfile();
  if (!profile) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!can(profile, "deleteOwnTransactions")) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) {
    return NextResponse.json({ error: "Invalid transaction." }, { status: 422 });
  }
  if (!(await allowWrite(profile.id, "transaction-permanent-delete"))) {
    return NextResponse.json({ error: "Too many writes. Try again shortly." }, { status: 429 });
  }

  try {
    const db = getFirebaseAdminDb();
    const ref = db.collection("expenses").doc(id);
    const snapshot = await ref.get();
    const row = snapshot.data();
    if (!snapshot.exists || !row ||
      typeof (row?.deletedAt ?? row?.deleted_at) !== "string") {
      return NextResponse.json({ error: "Deleted transaction not found." }, { status: 404 });
    }
    const batch = db.batch();
    batch.delete(ref);
    batch.set(db.collection("auditLogs").doc(), {
      actorUid: profile.id,
      action: "transaction_permanently_deleted",
      targetUid: id,
      timestamp: new Date().toISOString(),
    });
    batch.set(db.collection("operations").doc("transactionsRevision_shared"), {
      revision: FieldValue.increment(1),
    }, { merge: true });
    await batch.commit();
    const archivePath = typeof row.bill_archive_path === "string" ? row.bill_archive_path : null;
    if (archivePath) {
      try {
        await getFirebaseAdminStorageBucket().file(archivePath).delete({ ignoreNotFound: true });
      } catch (error) {
        console.error("Could not remove permanently deleted transaction bill:", id, error);
      }
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Unable to permanently delete transaction:", id, error);
    return NextResponse.json({ error: "Unable to permanently delete transaction." }, { status: 500 });
  }
}
