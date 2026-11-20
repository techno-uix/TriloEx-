"use client";

import { useState, type FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import { signInWithEmailAndPassword } from "firebase/auth";
import { getFirebaseClientAuth } from "@/lib/firebase/client";

function getErrorCode(error: unknown) {
  return (
    error instanceof Error && "code" in error && typeof error.code === "string"
      ? error.code
      : null
  );
}

function getFirebaseSignInError(error: unknown) {
  const code = getErrorCode(error);
  if (!code) {
    return "Could not connect to Firebase Authentication. Check your connection and try again.";
  }

  switch (code) {
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found":
      return "Firebase rejected this email and password. Check the password for the Garage Workshop account or reset it in Firebase.";
    case "auth/user-disabled":
      return "This Firebase account is disabled. Contact the administrator.";
    case "auth/too-many-requests":
      return "Too many sign-in attempts. Wait a while before trying again.";
    case "auth/operation-not-allowed":
      return "Email and password sign-in is disabled for this Firebase project.";
    case "auth/invalid-email":
      return "Enter a valid email address.";
    default:
      return `Firebase sign-in failed (${code}). Contact the administrator with this code.`;
  }
}

export function LoginForm() {
  const searchParams = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIsLoading(true);
    setError("");

    try {
      let auth;
      try {
        auth = getFirebaseClientAuth();
      } catch (error) {
        const code = getErrorCode(error);
        setError(
          `Firebase could not initialize${code ? ` (${code})` : ""}. Contact the administrator.`,
        );
        return;
      }

      let credential;
      try {
        credential = await signInWithEmailAndPassword(auth, email.trim(), password);
      } catch (error) {
        setError(getFirebaseSignInError(error));
        return;
      }

      let idToken: string;
      try {
        idToken = await credential.user.getIdToken();
      } catch (error) {
        const code = getErrorCode(error);
        setError(
          `Firebase signed you in, but could not provide the app session token${code ? ` (${code})` : ""}. Check your connection and try again.`,
        );
        return;
      }

      let response: Response;
      try {
        response = await fetch("/api/auth/session", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ idToken }),
        });
      } catch {
        setError("Firebase signed you in, but the app session endpoint could not be reached. Check your connection and try again.");
        return;
      }

      if (!response.ok) {
        const result = await response.json().catch(() => null);
        const code = typeof result?.code === "string" ? ` (${result.code})` : "";
        setError(`Firebase signed you in, but the app could not create a session${code}. Contact the administrator.`);
        return;
      }

      window.location.assign("/job-cards");
    } catch {
      setError("Sign-in could not be completed. Refresh the page and try again.");
    } finally {
      setIsLoading(false);
    }
  }

  return (
    <main className="login-screen">
      <section className="login-art" aria-label="Techno All Car Service">
        <div className="login-brand">
          <span className="login-brand-mark">T</span>
          <span>
            Techno <strong>All Car Service</strong>
          </span>
        </div>
        <div className="login-copy">
          <p className="login-copy-eyebrow">Precision workshop operations</p>
          <h1>
            All car service.
            <br />
            <strong>One clear view.</strong>
          </h1>
          <p className="login-copy-description">
            Manage every job, expense, and result from one secure command center.
          </p>
        </div>
      </section>

      <section className="login-card">
        <span className="login-badge">T</span>
        <p className="login-card-eyebrow">Techno - All Car Service</p>
        <h2>Welcome back</h2>
        <p className="login-card-intro">Sign in to continue.</p>

        <form onSubmit={handleSubmit}>
          <label>
            Email
            <input
              name="email"
              type="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="username"
            />
          </label>

          <label>
            Password
            <input
              name="password"
              type="password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="current-password"
            />
          </label>

          {searchParams.get("error") ? (
            <p className="login-error">{decodeURIComponent(searchParams.get("error") || "")}</p>
          ) : null}

          {error ? <p className="login-error">{error}</p> : null}

          <button type="submit" className="login-button" disabled={isLoading}>
            {isLoading ? "Signing in..." : "Sign in"}
          </button>
        </form>
      </section>
    </main>
  );
}
