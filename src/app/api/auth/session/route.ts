import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getFirebaseAdminAuth } from "@/lib/firebase/admin";
import { getSessionCookieName } from "@/lib/env";

const sessionSchema = z.object({
  idToken: z.string().min(10),
});

const SESSION_MAX_AGE_MS = 1000 * 60 * 60 * 24 * 5;

function getErrorCode(error: unknown) {
  if (
    error instanceof Error &&
    "code" in error &&
    typeof error.code === "string" &&
    /^[a-z0-9/-]+$/i.test(error.code)
  ) {
    return error.code;
  }

  return "session-error";
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const parsed = sessionSchema.safeParse(body);

  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid login request." }, { status: 422 });
  }

  let stage = "initializing Firebase Admin";
  try {
    const auth = getFirebaseAdminAuth();
    stage = "verifying Firebase ID token";
    await auth.verifyIdToken(parsed.data.idToken, true);
    stage = "creating session cookie";
    const sessionCookie = await auth.createSessionCookie(parsed.data.idToken, {
      expiresIn: SESSION_MAX_AGE_MS,
    });

    stage = "setting session cookie";
    const cookieStore = await cookies();
    cookieStore.set(getSessionCookieName(), sessionCookie, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: SESSION_MAX_AGE_MS / 1000,
    });

    return NextResponse.json({ ok: true });
  } catch (error) {
    const code = getErrorCode(error);
    console.error("[auth/session] Session setup failed", { stage, code });
    return NextResponse.json(
      { error: "Unable to create a secure session.", code },
      { status: 401 },
    );
  }
}

export async function DELETE() {
  const cookieStore = await cookies();
  cookieStore.delete(getSessionCookieName());
  return NextResponse.json({ ok: true });
}
