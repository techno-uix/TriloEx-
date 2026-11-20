import { NextResponse } from "next/server";
import { getFirebaseAdminAuth } from "@/lib/firebase/admin";
import { sendPasswordResetEmail } from "@/lib/users/password-reset";
import {
  acquirePasswordResetCooldown,
  requireAuthenticatedUserApi,
  writeAuditLog,
} from "@/lib/users/server";
import { userIdSchema } from "@/lib/users/validation";

type RouteContext = { params: Promise<{ uid: string }> };

export async function POST(request: Request, context: RouteContext) {
  const { profile, response } = await requireAuthenticatedUserApi();
  if (response) return response;

  const { uid } = await context.params;
  if (!userIdSchema.safeParse(uid).success) {
    return NextResponse.json({ error: "Invalid user." }, { status: 422 });
  }

  try {
    const user = await getFirebaseAdminAuth().getUser(uid);
    if (!user.email) {
      return NextResponse.json(
        { error: "This user does not have an email address." },
        { status: 422 },
      );
    }

    const acquired = await acquirePasswordResetCooldown(uid);
    if (!acquired) {
      return NextResponse.json(
        { error: "A reset was already requested recently. Try again later." },
        { status: 429 },
      );
    }

    await writeAuditLog(request, profile!.id, "password_reset", uid);
    const reset = await sendPasswordResetEmail(user.email);

    return NextResponse.json({
      ok: true,
      emailSent: reset.emailSent,
      resetLink: reset.resetLink,
    });
  } catch (error) {
    console.error("Unable to initiate password reset:", error);
    return NextResponse.json({ error: "Unable to initiate password reset." }, { status: 500 });
  }
}
