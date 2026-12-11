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
  const [databasePaused, setDatabasePaused] = useState(false);

  useEffect(() => {
    let active = true;
    let refreshing = false;
    let checking = false;
    let databaseUnavailable = false;
    let rateLimitCount = 0;
    let retryAfterAt = 0;

    async function sync() {
      if (!active || checking || databaseUnavailable || Date.now() < retryAfterAt ||
          document.visibilityState === "hidden") return;
      checking = true;
      try {
        const response = await fetch("/api/transactions/revision", { cache: "no-store" });
        if (response.status === 429) {
          const backoff = Math.min(60_000 * (2 ** rateLimitCount), 15 * 60_000);
          const retryAfter = Number(response.headers.get("Retry-After"));
          const serverDelay = Number.isFinite(retryAfter) && retryAfter > 0
            ? retryAfter * 1000
            : 0;
          rateLimitCount += 1;
          retryAfterAt = Date.now() + Math.max(backoff, serverDelay);
          if (active) setOnline(false);
          return;
        }
        if (response.headers.get("X-Database-Unavailable") === "true") {
          databaseUnavailable = true;
          if (active) {
            setOnline(false);
            setDatabasePaused(true);
          }
          return;
        }
        if (!response.ok) throw new Error("Live sync failed.");
        const payload = (await response.json()) as { revision: number };
        if (!active) return;
        rateLimitCount = 0;
        retryAfterAt = 0;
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
      } finally {
        checking = false;
      }
    }

    const timer = window.setInterval(() => void sync(), 60_000);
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
      title={databasePaused
        ? "Live updates paused because the database is unavailable. Reload to try again."
        : online && lastSync ? `Synced at ${lastSync.toLocaleTimeString()}` : "Live updates unavailable"}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${online ? "bg-emerald-500" : "bg-orange-500"}`} />
      {online ? (lastSync ? `Live · ${lastSync.toLocaleTimeString()}` : "Live") : "Offline"}
    </span>
  );
}
