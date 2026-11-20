"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Command, Search, X } from "lucide-react";

type SearchItem = { id?: string; title?: string; href: string; [key: string]: unknown };
type SearchResults = {
  jobCards: SearchItem[];
  transactions: SearchItem[];
  users: SearchItem[];
  pages: SearchItem[];
  counts?: { jobCards: number; transactions: number; users: number; pages: number };
};

const EMPTY: SearchResults = { jobCards: [], transactions: [], users: [], pages: [] };
const RECENT_KEY = "gw-recent-global-searches";

function Highlight({ text, query }: { text: string; query: string }) {
  const index = text.toLocaleLowerCase("en-IN").indexOf(query.toLocaleLowerCase("en-IN"));
  if (index < 0 || !query) return <>{text}</>;
  return <>{text.slice(0, index)}<mark className="rounded bg-app-primary/50 text-inherit">{text.slice(index, index + query.length)}</mark>{text.slice(index + query.length)}</>;
}

export function GlobalSearch() {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResults>(EMPTY);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [activeIndex, setActiveIndex] = useState(-1);
  const [recent, setRecent] = useState<string[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      const saved = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]") as unknown;
      return Array.isArray(saved)
        ? saved.filter((item): item is string => typeof item === "string").slice(0, 5)
        : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setQuery("");
        setLoading(false);
        setError("");
        setOpen(true);
      }
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    const value = query.trim();
    if (!open || value.length < 2) {
      return;
    }
    let active = true;
    const timer = window.setTimeout(() => {
      fetch(`/api/search?q=${encodeURIComponent(value)}`, { cache: "no-store" })
        .then(async (response) => {
          const payload = (await response.json()) as SearchResults & { error?: string };
          if (!response.ok) throw new Error(payload.error || "Search failed.");
          if (active) setResults(payload);
        })
        .catch((cause: unknown) => {
          if (active) setError(cause instanceof Error ? cause.message : "Search failed.");
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }, 300);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [open, query]);

  function remember(term: string) {
    const next = [term, ...recent.filter((item) => item !== term)].slice(0, 5);
    setRecent(next);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  }

  function openResult(item: SearchItem, term = query) {
    if (term.trim().length >= 2) remember(term.trim());
    setOpen(false);
    router.push(item.href);
  }

  const groups: Array<[string, SearchItem[]]> = [
    ["Job Cards", results.jobCards],
    ["Transactions", results.transactions],
    ["Users", results.users],
    ["Pages", results.pages],
  ];
  const hasResults = groups.some(([, items]) => items.length > 0);
  const flatResults = groups.flatMap(([, items]) => items);

  return <>
    <button type="button" onClick={() => { setQuery(""); setLoading(false); setError(""); setOpen(true); }} aria-label="Search (Ctrl or Command K)" className="glass inline-flex h-10 items-center gap-2 rounded-md px-3 text-sm">
      <Search className="h-4 w-4" /><span className="hidden sm:inline">Search</span><kbd className="hidden rounded border border-app-border px-1 text-[10px] text-app-muted lg:inline">Ctrl K</kbd>
    </button>
    {open && <div className="fixed inset-0 z-[100] flex items-start justify-center bg-slate-950/60 p-0 backdrop-blur-sm sm:items-start sm:p-8" onMouseDown={(event) => {
      if (event.target === event.currentTarget) setOpen(false);
    }}>
      <section role="dialog" aria-modal="true" aria-label="Global search" className="flex h-[100dvh] w-full flex-col overflow-hidden bg-app-surface-strong sm:mt-[8vh] sm:h-auto sm:max-h-[78vh] sm:max-w-2xl sm:rounded-2xl sm:border sm:border-app-border sm:shadow-2xl">
        <div className="flex items-center gap-3 border-b border-app-border px-4 py-3">
          <Search className="h-5 w-5 shrink-0 text-app-muted" />
          <input ref={inputRef} value={query} onChange={(event) => {
            const value = event.target.value;
            setQuery(value);
            setLoading(value.trim().length >= 2);
            setError("");
          }} onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              setActiveIndex((index) => flatResults.length ? Math.min(index + 1, flatResults.length - 1) : -1);
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              setActiveIndex((index) => flatResults.length ? Math.max(index - 1, 0) : -1);
            } else if (event.key === "Enter" && activeIndex >= 0 && flatResults[activeIndex]) {
              event.preventDefault();
              openResult(flatResults[activeIndex]);
            }
          }} placeholder="Search job cards, transactions, users…" className="min-w-0 flex-1 bg-transparent py-2 text-base outline-none placeholder:text-app-muted" aria-label="Search all records" />
          <button type="button" onClick={() => setOpen(false)} aria-label="Close search" className="grid h-9 w-9 place-items-center rounded-lg hover:bg-black/5 dark:hover:bg-white/10"><X className="h-5 w-5" /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-4">
          {query.trim().length < 2 ? (
            <div className="space-y-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-app-muted">Recent searches</p>
              {recent.length ? recent.map((term) => <button key={term} type="button" onClick={() => { setQuery(term); setLoading(true); setError(""); }} className="block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-black/5 dark:hover:bg-white/10"><Command className="mr-2 inline h-3.5 w-3.5 text-app-muted" />{term}</button>) : <p className="px-3 py-6 text-center text-sm text-app-muted">Type at least 2 characters to search.</p>}
            </div>
          ) : loading ? <p className="py-12 text-center text-sm text-app-muted">Searching…</p>
            : error ? <p role="alert" className="py-12 text-center text-sm text-red-500">{error}</p>
              : !hasResults ? <p className="py-12 text-center text-sm text-app-muted">No results found for “{query}”.</p>
                : <div className="space-y-5">
                  {groups.map(([label, items]) => items.length ? <section key={label}>
                    <div className="mb-1 flex items-center justify-between"><h2 className="text-xs font-semibold uppercase tracking-wide text-app-muted">{label} <span className="normal-case">({results.counts?.[label === "Job Cards" ? "jobCards" : label === "Transactions" ? "transactions" : label === "Users" ? "users" : "pages"] ?? items.length})</span></h2>{(results.counts?.[label === "Job Cards" ? "jobCards" : label === "Transactions" ? "transactions" : label === "Users" ? "users" : "pages"] ?? items.length) > 5 && <Link href={`${label === "Job Cards" ? "/job-cards" : label === "Transactions" ? "/expenses" : label === "Users" ? "/users" : "/dashboard"}?search=${encodeURIComponent(query.trim())}`} onClick={() => { remember(query.trim()); setOpen(false); }} className="text-xs text-app-muted hover:text-app-fg">See all</Link>}</div>
                    <ul className="space-y-1">{items.map((item, index) => {
                      const main = String(item.jobNumber ?? item.description ?? item.name ?? item.title ?? "");
                      const detail = label === "Job Cards"
                        ? [item.customer, item.phone, item.vehicle, item.model, item.chassis, item.engine].filter(Boolean).join(" · ")
                        : label === "Transactions"
                          ? [
                              item.type,
                              item.vehicle,
                              item.customer,
                              item.vendor,
                              item.category,
                              item.transactionTime,
                              item.paymentMethod,
                              item.date,
                              `₹${new Intl.NumberFormat("en-IN").format(Number(item.amount ?? 0))}`,
                            ].filter(Boolean).join(" · ")
                          : String(item.email ?? "");
                      const resultIndex = flatResults.indexOf(item);
                      return <li key={item.id ?? item.href ?? `${label}-${index}`}><button type="button" onMouseEnter={() => setActiveIndex(resultIndex)} onClick={() => openResult(item)} className={`w-full rounded-xl px-3 py-2.5 text-left ${activeIndex === resultIndex ? "bg-app-primary/10" : "hover:bg-black/5 dark:hover:bg-white/10"}`}><span className="block truncate text-sm font-medium"><Highlight text={main} query={query} /></span>{detail && <span className="mt-0.5 block truncate text-xs text-app-muted"><Highlight text={detail} query={query} /></span>}</button></li>;
                    })}</ul>
                  </section> : null)}
                </div>}
        </div>
        <footer className="hidden justify-between border-t border-app-border px-4 py-2 text-[11px] text-app-muted sm:flex"><span>Search is scoped to your account access.</span><span>Esc to close</span></footer>
      </section>
    </div>}
  </>;
}
