import Link from "next/link";
import { businessContactEmail, businessContactPhone } from "@/lib/business";

export default function AboutPage() {
  return (
    <main className="mx-auto min-h-screen w-full max-w-3xl px-5 py-12">
      <article className="glass-strong space-y-5 rounded-3xl border p-8">
        <p className="text-xs uppercase tracking-widest text-app-muted">About</p>
        <h1 className="font-mono text-3xl font-bold">Garage Workshop Management</h1>
        <p>
          This website is a private staff tool for workshop operations, including job
          cards and expense records. It is not a public customer account or payment
          service.
        </p>
        <section>
          <h2 className="font-semibold">Contact</h2>
          <p className="mt-1 text-app-muted">Public email: {businessContactEmail}</p>
          <p className="text-app-muted">Public phone: {businessContactPhone}</p>
          <p className="mt-2 text-sm text-app-muted">
            Staff members should contact their workshop administrator for access and
            account support.
          </p>
        </section>
        <div className="flex gap-4 text-sm">
          <Link className="underline" href="/login">Staff sign in</Link>
          <Link className="underline" href="/privacy">Privacy information</Link>
        </div>
      </article>
    </main>
  );
}
