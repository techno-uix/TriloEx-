import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { cache } from "react";
import { getFirebaseAdminAuth } from "@/lib/firebase/admin";
import { getAppDb } from "@/lib/db/document-store";
import { getSessionCookieName } from "@/lib/env";
import { defaultPermissions, type UserPermissions } from "@/lib/permissions";
import type { UserRole } from "@/lib/types";

export type UserProfile = {
  id: string;
  full_name: string | null;
  role: UserRole;
  permissions: UserPermissions;
};

export type SessionUser = {
  uid: string;
  email?: string;
};

const getSessionUserCached = cache(async (): Promise<SessionUser | null> => {
  const cookieStore = await cookies();
  const sessionCookieName = getSessionCookieName();
  const sessionCookie = cookieStore.get(sessionCookieName)?.value;

  if (!sessionCookie) {
    return null;
  }

  try {
    const decoded = await getFirebaseAdminAuth().verifySessionCookie(sessionCookie, true);
    return {
      uid: decoded.uid,
      email: decoded.email,
    };
  } catch {
    return null;
  }
});

export async function getSessionUser(): Promise<SessionUser | null> {
  return getSessionUserCached();
}

const getCurrentUserProfileCached = cache(async (): Promise<UserProfile | null> => {
  const user = await getSessionUser();

  if (!user) {
    return null;
  }

  const db = getAppDb();
  const userDoc = await db.collection("users").doc(user.uid).get();
  const data = userDoc.data();
  return {
    id: user.uid,
    full_name: typeof data?.full_name === "string" ? data.full_name : null,
    role: "USER",
    permissions: defaultPermissions("USER"),
  };
});

export async function getCurrentUserProfile(): Promise<UserProfile | null> {
  return getCurrentUserProfileCached();
}

export async function requireUser() {
  const profile = await getCurrentUserProfile();

  if (!profile) {
    redirect("/login");
  }

  return profile;
}

export async function requireRole(roles: UserRole[]) {
  void roles;
  return requireUser();
}
