import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { getFirebaseAdminAuth } from "@/lib/firebase/admin";
import { getAppDb } from "@/lib/db/document-store";
import { defaultPermissions, normalizePermissions } from "@/lib/permissions";
import { sendPasswordResetEmail } from "@/lib/users/password-reset";
import {
  acquirePasswordResetCooldown,
  requireAuthenticatedUserApi,
  writeAuditLog,
} from "@/lib/users/server";
import { createUserSchema } from "@/lib/users/validation";

function createTemporaryPassword() {
  return randomBytes(32).toString("base64url");
}

export async function GET() {
  const { profile, response } = await requireAuthenticatedUserApi();
  if (response) return response;

  try {
    const auth = getFirebaseAdminAuth();
    const users: Awaited<ReturnType<typeof auth.listUsers>>["users"] = [];
    let pageToken: string | undefined;

    do {
      const page = await auth.listUsers(1000, pageToken);
      users.push(...page.users);
      pageToken = page.pageToken;
    } while (pageToken);

    const db = getAppDb();
    const [profileSnapshot, activitySnapshot] = await Promise.all([
      db.collection("users").get(),
      db.collection("auditLogs").orderBy("timestamp", "desc").limit(30).get(),
    ]);
    const profileByUid = new Map(
      profileSnapshot.docs.map((document) => [document.id, document.data()]),
    );

    const data = users.map((user) => {
      const userProfile = profileByUid.get(user.uid);
      const role =
        userProfile?.role === "MASTER" || userProfile?.role === "USER"
          ? userProfile.role
          : user.customClaims?.role === "MASTER"
            ? "MASTER"
            : "USER";

      return {
        id: user.uid,
        full_name: String(userProfile?.full_name ?? user.displayName ?? ""),
        email: user.email ?? "",
        phone_number: String(userProfile?.phone_number ?? user.phoneNumber ?? ""),
        role,
        permissions: normalizePermissions(role, userProfile?.permissions),
        disabled: user.disabled,
        created_at: user.metadata.creationTime ?? null,
        last_sign_in: user.metadata.lastSignInTime ?? null,
      };
    });

    const recentAdminActivity = activitySnapshot.docs.map((document) => {
      const event = document.data();
      return {
        id: document.id,
        action: String(event.action ?? "unknown"),
        actorUid: String(event.actorUid ?? ""),
        targetUid: String(event.targetUid ?? ""),
        timestamp: String(event.timestamp ?? ""),
      };
    });

    return NextResponse.json({ data, recentAdminActivity });
  } catch (error) {
    console.error("Unable to list users for master:", profile?.id, error);
    return NextResponse.json({ error: "Unable to load users." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const { profile, response } = await requireAuthenticatedUserApi();
  if (response) return response;

  const body = await request.json().catch(() => null);
  const parsed = createUserSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid user details." }, { status: 422 });
  }

  const { full_name, email, role, send_invite, temporary_password } = parsed.data;
  const auth = getFirebaseAdminAuth();
  const db = getAppDb();
  let createdUid: string | undefined;
  const recentAdminActivity: Awaited<ReturnType<typeof writeAuditLog>>[] = [];

  try {
    const createdUser = await auth.createUser({
      email,
      password: temporary_password ?? createTemporaryPassword(),
      displayName: full_name,
    });
    createdUid = createdUser.uid;
    const user = {
      id: createdUser.uid,
      full_name,
      email,
      role,
      disabled: createdUser.disabled,
      created_at: createdUser.metadata.creationTime ?? null,
      last_sign_in: createdUser.metadata.lastSignInTime ?? null,
    };
    try {
      const setupResults = await Promise.allSettled([
        db.collection("users").doc(createdUser.uid).set({
          id: createdUser.uid,
          full_name,
          role,
          permissions: defaultPermissions(role),
          permissions_version: 1,
        }),
        auth.setCustomUserClaims(createdUser.uid, {
          role,
          permissions: defaultPermissions(role),
        }),
      ]);
      const setupFailure = setupResults.find((result) => result.status === "rejected");
      if (setupFailure?.status === "rejected") throw setupFailure.reason;
      recentAdminActivity.push(await writeAuditLog(request, profile!.id, "user_created", createdUser.uid));
    } catch (error) {
      console.error("Could not finish user profile, claims, or audit setup:", error);
      await db.collection("users").doc(createdUser.uid).delete().catch((rollbackError) => {
        console.error("Could not roll back Neon user profile:", rollbackError);
      });
      await auth.deleteUser(createdUser.uid).catch((rollbackError) => {
        console.error("Could not roll back Firebase Auth user:", rollbackError);
      });
      return NextResponse.json({ error: "Unable to create user." }, { status: 500 });
    }

    if (!send_invite) {
      return NextResponse.json(
        { ok: true, user, recentAdminActivity },
        { status: 201 },
      );
    }

    try {
      const cooldownAcquired = await acquirePasswordResetCooldown(
        createdUser.uid,
      );
      if (!cooldownAcquired) {
        return NextResponse.json(
          { ok: true, user, recentAdminActivity, emailSent: false, notice: "User created, but invite delivery is unavailable." },
          { status: 201 },
        );
      }

      recentAdminActivity.push(await writeAuditLog(request, profile!.id, "password_reset", createdUser.uid));
      const reset = await sendPasswordResetEmail(email);

      return NextResponse.json(
        {
          ok: true,
          user,
          recentAdminActivity,
          emailSent: reset.emailSent,
          resetLink: reset.resetLink,
        },
        { status: 201 },
      );
    } catch (error) {
      console.error("User was created but invite delivery failed:", error);
      return NextResponse.json(
        {
          ok: true,
          user,
          recentAdminActivity,
          emailSent: false,
          notice: "User created, but invite delivery failed. Send a password reset later.",
        },
        { status: 201 },
      );
    }
  } catch (error) {
    console.error("Unable to create Firebase user:", error);
    if (createdUid) {
      await db.collection("users").doc(createdUid).delete().catch((rollbackError) => {
        console.error("Could not roll back Neon user profile:", rollbackError);
      });
      await auth.deleteUser(createdUid).catch((rollbackError) => {
        console.error("Could not roll back Firebase Auth user:", rollbackError);
      });
    }
    return NextResponse.json({ error: "Unable to create user." }, { status: 500 });
  }
}
