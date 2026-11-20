import Link from "next/link";
import { businessContactEmail, businessContactPhone } from "@/lib/business";

export default function PrivacyPage() {
  return (
    <main className="mx-auto min-h-screen w-full max-w-3xl px-5 py-12">
      <article className="glass-strong space-y-5 rounded-3xl border p-8">
        <p className="text-xs uppercase tracking-widest text-app-muted">Privacy</p>
        <h1 className="font-mono text-3xl font-bold">Privacy information</h1>
        <p>
          This private staff portal processes account information and workshop
          records to support authorized garage operations. Access is restricted by
          account role.
        </p>
        <p>
          Authentication and stored records are managed using Firebase services.
          Workshop information should be accessed only for legitimate work purposes.
        </p>
        <p>
          For account questions or to request help with your information, contact
          your workshop administrator. Public email: {businessContactEmail}. Public
          phone: {businessContactPhone}.
        </p>
        <p className="text-sm text-app-muted">Last updated: November 4, 2026</p>
        <Link className="text-sm underline" href="/about">About this service</Link>
      </article>
    </main>
  );
}
