"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

export function LiveTransactionSync({
  refreshTransactionsOnly = false,
}: {
  refreshTransactionsOnly?: boolean;
}) {
  const router = useRouter();
  const revision = useRef<number | null>(null);
  const [lastSync, setLastSync] = useState<Date | null>(null);
  const [online, setOnline] = useState(true);

  useEffect(() => {
    let active = true;
    let refreshing = false;

    async function sync() {
      if (!active || document.visibilityState === "hidden") return;
      try {
        const response = await fetch("/api/transactions/revision", { cache: "no-store" });
        if (!response.ok) throw new Error("Live sync failed.");
        const payload = (await response.json()) as { revision: number };
        if (!active) return;
        if (revision.current !== null && revision.current !== payload.revision && !refreshing) {
          refreshing = true;
          if (refreshTransactionsOnly) {
            window.dispatchEvent(new Event("transactions:revision-changed"));
          } else {
            router.refresh();
          }
          window.setTimeout(() => {
            refreshing = false;
          }, 1000);
        }
        revision.current = payload.revision;
        setLastSync(new Date());
        setOnline(true);
      } catch {
        if (active) setOnline(false);
      }
    }

    const timer = window.setInterval(() => void sync(), 30_000);
    const onFocus = () => void sync();
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void sync();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibilityChange);
    void sync();

    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [router, refreshTransactionsOnly]);

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border border-app-border px-2.5 py-1 text-xs ${online ? "text-emerald-500" : "text-orange-500"}`}
      aria-live="polite"
      title={online && lastSync ? `Synced at ${lastSync.toLocaleTimeString()}` : "Live updates unavailable"}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${online ? "bg-emerald-500" : "bg-orange-500"}`} />
      {online ? (lastSync ? `Live · ${lastSync.toLocaleTimeString()}` : "Live") : "Offline"}
    </span>
  );
}
