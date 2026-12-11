import { NextResponse } from "next/server";
import { getFirebaseAdminAuth } from "@/lib/firebase/admin";
import { getAppDb } from "@/lib/db/document-store";
import {
  guardedDisabledChange,
  guardedPermissionsChange,
  guardedRoleChange,
  restoreDisabledState,
} from "@/lib/users/guarded-mutations";
import { requireAuthenticatedUserApi, writeAuditLog } from "@/lib/users/server";
import { updateUserSchema, userIdSchema } from "@/lib/users/validation";

type RouteContext = { params: Promise<{ uid: string }> };

export async function PATCH(request: Request, context: RouteContext) {
  const { profile, response } = await requireAuthenticatedUserApi();
  if (response) return response;

  const { uid } = await context.params;
  if (!userIdSchema.safeParse(uid).success) {
    return NextResponse.json({ error: "Invalid user." }, { status: 422 });
  }

  const body = await request.json().catch(() => null);
  const parsed = updateUserSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid user update." }, { status: 422 });
  }

  const auth = getFirebaseAdminAuth();
  let activity: Awaited<ReturnType<typeof writeAuditLog>> | undefined;

  try {
    const target = await auth.getUser(uid);

    if (parsed.data.action === "changeRole") {
      const change = await guardedRoleChange({
          actorUid: profile!.id,
          targetUid: uid,
          nextRole: parsed.data.role,
          fallbackName: target.displayName ?? "",
        });
      if (!change.allowed) {
        return NextResponse.json(
          { error: "This account cannot be changed in that way." },
          { status: 409 },
        );
      }
      if (!change.changed) {
        return NextResponse.json({ ok: true });
      }

      try {
        await auth.setCustomUserClaims(uid, {
          ...target.customClaims,
          role: parsed.data.role,
          permissions: change.permissions,
        });
      } catch (error) {
        console.error("Could not update Firebase custom claims:", error);
        await getAppDb().collection("users").doc(uid).set(
          {
            id: uid,
            full_name: change.previousFullName,
            role: change.currentRole,
            permissions: change.previousPermissions,
          },
          { merge: true },
        );
        throw error;
      }

      await auth.revokeRefreshTokens(uid);
      activity = await writeAuditLog(request, profile!.id, "role_changed", uid);
    } else if (parsed.data.action === "setDisabled") {
      const change = await guardedDisabledChange({
            actorUid: profile!.id,
            targetUid: uid,
            disabled: parsed.data.disabled,
            currentDisabled: target.disabled,
          });
      if (!change.allowed) {
        return NextResponse.json(
          { error: "This account cannot be disabled." },
          { status: 409 },
        );
      }
      if (!change.changed) {
        return NextResponse.json({ ok: true });
      }

      try {
        await auth.updateUser(uid, { disabled: parsed.data.disabled });
      } catch (error) {
        console.error("Could not update Firebase account status:", error);
        await restoreDisabledState(uid, change.currentDisabled);
        throw error;
      }

      await auth.revokeRefreshTokens(uid);
      activity = await writeAuditLog(
        request,
        profile!.id,
        parsed.data.disabled ? "user_disabled" : "user_enabled",
        uid,
      );
    } else if (parsed.data.action === "setPermissions") {
      const change = await guardedPermissionsChange({
        targetUid: uid,
        permissions: parsed.data.permissions,
      });

      try {
        await auth.setCustomUserClaims(uid, {
          ...target.customClaims,
          role: change.role,
          permissions: change.permissions,
        });
      } catch (error) {
        console.error("Could not update Firebase permission claims:", error);
        await getAppDb().collection("users").doc(uid).set(
          { permissions: change.previousPermissions },
          { merge: true },
        );
        throw error;
      }

      await auth.revokeRefreshTokens(uid);
      activity = await writeAuditLog(request, profile!.id, "permissions_changed", uid);
    } else {
      await auth.revokeRefreshTokens(uid);
      activity = await writeAuditLog(request, profile!.id, "sessions_revoked", uid);
    }

    return NextResponse.json({ ok: true, activity });
  } catch (error) {
    console.error("Unable to update Firebase user:", error);
    return NextResponse.json({ error: "Unable to update user." }, { status: 500 });
  }
}
