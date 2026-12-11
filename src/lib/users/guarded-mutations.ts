import { getFirebaseAdminAuth } from "@/lib/firebase/admin";
import { getAppDb } from "@/lib/db/document-store";
import type { DocumentSnapshot, DocumentTransaction } from "@/lib/db/document-store";
import { canChangeUserRole, canDisableUser } from "@/lib/users/guards";
import {
  defaultPermissions,
  normalizePermissions,
  type UserPermissions,
} from "@/lib/permissions";
import type { UserRole } from "@/lib/types";

function isAuthUserNotFound(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "auth/user-not-found"
  );
}

async function getOtherActiveMasterCount(
  transaction: DocumentTransaction,
  targetUid: string,
  masterDocs: DocumentSnapshot[],
) {
  const db = getAppDb();
  const stateSnapshots = await Promise.all(
    masterDocs.map((document) =>
      transaction.get(db.collection("userAdminState").doc(document.id)),
    ),
  );
  const activeFlags = await Promise.all(
    masterDocs.map(async (document, index) => {
      if (document.id === targetUid) return false;
      const state = stateSnapshots[index].data();
      if (typeof state?.disabled === "boolean") return !state.disabled;

      try {
        return !(await getFirebaseAdminAuth().getUser(document.id)).disabled;
      } catch (error) {
        if (isAuthUserNotFound(error)) return false;
        throw error;
      }
    }),
  );

  return activeFlags.filter(Boolean).length;
}

export async function guardedRoleChange(input: {
  actorUid: string;
  targetUid: string;
  nextRole: UserRole;
  fallbackName: string;
}) {
  const db = getAppDb();
  const targetRef = db.collection("users").doc(input.targetUid);
  const roleQuery = db.collection("users").where("role", "==", "MASTER");
  const guardRef = db.collection("operations").doc("userAdminGuard");

  return db.runTransaction(async (transaction) => {
    const [guardSnapshot, targetSnapshot, mastersSnapshot] = await Promise.all([
      transaction.get(guardRef),
      transaction.get(targetRef),
      transaction.get(roleQuery),
    ]);
    const targetData = targetSnapshot.data();
    const currentRole: UserRole =
      targetData?.role === "MASTER" ? "MASTER" : "USER";
    const otherMasterCount = await getOtherActiveMasterCount(
      transaction,
      input.targetUid,
      mastersSnapshot.docs,
    );

    if (
      !canChangeUserRole({
        actorUid: input.actorUid,
        targetUid: input.targetUid,
        currentRole,
        nextRole: input.nextRole,
        otherMasterCount,
      })
    ) {
      return {
        allowed: false,
        changed: false,
        currentRole,
        previousFullName: String(targetData?.full_name ?? input.fallbackName),
        previousPermissions: normalizePermissions(currentRole, targetData?.permissions),
      };
    }

    if (currentRole === input.nextRole) {
      return {
        allowed: true,
        changed: false,
        currentRole,
        previousFullName: String(targetData?.full_name ?? input.fallbackName),
        previousPermissions: normalizePermissions(currentRole, targetData?.permissions),
      };
    }

    transaction.set(guardRef, {
      revision: Number(guardSnapshot.data()?.revision ?? 0) + 1,
      updatedAt: new Date().toISOString(),
    });
    transaction.set(
      targetRef,
      {
        id: input.targetUid,
        full_name: String(targetData?.full_name ?? input.fallbackName),
        role: input.nextRole,
        permissions: defaultPermissions(input.nextRole),
        permissions_version: 1,
      },
      { merge: true },
    );

    return {
      allowed: true,
      changed: true,
      currentRole,
      previousFullName: String(targetData?.full_name ?? input.fallbackName),
      previousPermissions: normalizePermissions(currentRole, targetData?.permissions),
      permissions: defaultPermissions(input.nextRole),
    };
  });
}

export async function guardedPermissionsChange(input: {
  targetUid: string;
  permissions: UserPermissions;
}) {
  const db = getAppDb();
  const targetRef = db.collection("users").doc(input.targetUid);
  const guardRef = db.collection("operations").doc("userAdminGuard");

  return db.runTransaction(async (transaction) => {
    const [guardSnapshot, targetSnapshot] = await Promise.all([
      transaction.get(guardRef),
      transaction.get(targetRef),
    ]);
    const targetData = targetSnapshot.data();
    const role: UserRole =
      targetData?.role === "MASTER" ? "MASTER" : "USER";

    transaction.set(guardRef, {
      revision: Number(guardSnapshot.data()?.revision ?? 0) + 1,
      updatedAt: new Date().toISOString(),
    });
    transaction.set(
      targetRef,
      { permissions: input.permissions, permissions_version: 1 },
      { merge: true },
    );

    return {
      role,
      previousPermissions: normalizePermissions(role, targetData?.permissions),
      permissions: input.permissions,
    };
  });
}

export async function guardedDisabledChange(input: {
  actorUid: string;
  targetUid: string;
  disabled: boolean;
  currentDisabled: boolean;
}) {
  const db = getAppDb();
  const targetRef = db.collection("users").doc(input.targetUid);
  const stateRef = db.collection("userAdminState").doc(input.targetUid);
  const roleQuery = db.collection("users").where("role", "==", "MASTER");
  const guardRef = db.collection("operations").doc("userAdminGuard");

  return db.runTransaction(async (transaction) => {
    const [guardSnapshot, targetSnapshot, targetState, mastersSnapshot] =
      await Promise.all([
        transaction.get(guardRef),
        transaction.get(targetRef),
        transaction.get(stateRef),
        transaction.get(roleQuery),
      ]);
    const targetData = targetSnapshot.data();
    const currentRole: UserRole =
      targetData?.role === "MASTER" ? "MASTER" : "USER";
    const currentDisabled =
      typeof targetState.data()?.disabled === "boolean"
        ? Boolean(targetState.data()?.disabled)
        : input.currentDisabled;
    const otherMasterCount = await getOtherActiveMasterCount(
      transaction,
      input.targetUid,
      mastersSnapshot.docs,
    );

    if (
      input.disabled &&
      !canDisableUser({
        actorUid: input.actorUid,
        targetUid: input.targetUid,
        currentRole,
        otherMasterCount,
      })
    ) {
      return { allowed: false, changed: false, currentDisabled };
    }

    if (currentDisabled === input.disabled) {
      return { allowed: true, changed: false, currentDisabled };
    }

    transaction.set(guardRef, {
      revision: Number(guardSnapshot.data()?.revision ?? 0) + 1,
      updatedAt: new Date().toISOString(),
    });
    transaction.set(stateRef, {
      disabled: input.disabled,
      updatedAt: new Date().toISOString(),
    });

    return { allowed: true, changed: true, currentDisabled };
  });
}

export async function restoreDisabledState(uid: string, disabled: boolean) {
  await getAppDb().collection("userAdminState").doc(uid).set({
    disabled,
    updatedAt: new Date().toISOString(),
  });
}
