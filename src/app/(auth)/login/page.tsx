import { Suspense } from "react";
import { redirect } from "next/navigation";
import { LoginForm } from "@/components/auth/login-form";
import { getSessionUser } from "@/lib/auth";

export default async function LoginPage() {
  if (await getSessionUser()) {
    redirect("/job-cards");
  }

  return (
    <Suspense fallback={<div className="flex min-h-screen items-center justify-center text-app-muted">Loading…</div>}>
      <LoginForm />
    </Suspense>
  );
}
