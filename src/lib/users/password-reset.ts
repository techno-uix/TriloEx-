import { getFirebaseAdminAuth } from "@/lib/firebase/admin";
import { getAppUrl } from "@/lib/env";

export async function sendPasswordResetEmail(email: string) {
  const apiKey = process.env.NEXT_PUBLIC_FIREBASE_API_KEY;
  if (apiKey) {
    try {
      const response = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            requestType: "PASSWORD_RESET",
            email,
            continueUrl: getAppUrl(),
            canHandleCodeInApp: false,
          }),
          cache: "no-store",
        },
      );

      if (response.ok) {
        return { emailSent: true, resetLink: null };
      }

      const details = await response.text();
      console.error("Firebase password reset email delivery failed:", details);
    } catch (error) {
      console.error("Firebase password reset email request failed:", error);
    }
  }

  const resetLink = await getFirebaseAdminAuth().generatePasswordResetLink(email, {
    url: getAppUrl(),
    handleCodeInApp: false,
  });

  return { emailSent: false, resetLink };
}
