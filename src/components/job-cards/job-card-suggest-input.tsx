"use client";

import { useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { JOB_CARD_SUGGESTION_DEBOUNCE_MS, JOB_CARD_SUGGESTION_TIMEOUT_MS, type JobCardSuggestionField } from "@/lib/job-cards/suggestion-config";
import type { RankedSuggestion } from "@/lib/job-cards/suggestions";

type Props = {
  field: JobCardSuggestionField;
  value: string;
  onChange: (value: string) => void;
  context?: Record<string, string>;
  onSelect?: (suggestion: RankedSuggestion) => void;
  multiline?: boolean;
  id?: string;
  className?: string;
  type?: React.HTMLInputTypeAttribute;
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
  autoComplete?: string;
  name?: string;
  "aria-label"?: string;
};

function Highlight({ text, query }: { text: string; query: string }) {
  const start = text.toLocaleLowerCase("en-IN").indexOf(query.trim().toLocaleLowerCase("en-IN"));
  if (!query.trim() || start < 0) return <>{text}</>;
  return <>
    {text.slice(0, start)}
    <mark className="rounded bg-amber-200 px-0.5 text-inherit">{text.slice(start, start + query.length)}</mark>
    {text.slice(start + query.length)}
  </>;
}

export function JobCardSuggestInput({
  field,
  value,
  onChange,
  context = {},
  onSelect,
  multiline = false,
  id: inputId,
  className,
  type,
  placeholder,
  required,
  disabled,
  autoComplete,
  name,
  ...props
}: Props) {
  const id = useId();
  const controlId = inputId ?? id;
  const contextJson = JSON.stringify(context);
  const minimum = field === "phone" || field === "vehicle_registration" ? 1 : 2;
  const [items, setItems] = useState<RankedSuggestion[]>([]);
  const [itemsQuery, setItemsQuery] = useState("");
  const [active, setActive] = useState(-1);
  const [open, setOpen] = useState(false);
  const isOpen = open && items.length > 0 && itemsQuery === value.trim() && value.trim().length >= minimum;

  useEffect(() => {
    const query = value.trim();
    if (query.length < minimum) return;

    const controller = new AbortController();
    let activeRequest = true;
    const timer = window.setTimeout(() => {
      const timeout = window.setTimeout(() => controller.abort(), JOB_CARD_SUGGESTION_TIMEOUT_MS);
      const params = new URLSearchParams({ field, q: query, context: contextJson });
      fetch(`/api/suggestions?${params}`, { signal: controller.signal, cache: "no-store" })
        .then(async (response) => {
          if (!response.ok) return [];
          const result = await response.json() as { data?: RankedSuggestion[] };
          return Array.isArray(result.data) ? result.data : [];
        })
        .then((suggestions) => {
          if (!activeRequest) return;
          setItems(suggestions);
          setItemsQuery(query);
          setOpen(suggestions.length > 0);
          setActive(-1);
        })
        .catch(() => {
          if (activeRequest) {
            setItems([]);
            setOpen(false);
          }
        })
        .finally(() => window.clearTimeout(timeout));
    }, JOB_CARD_SUGGESTION_DEBOUNCE_MS);
    return () => {
      activeRequest = false;
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [contextJson, field, minimum, value]);

  async function excludeSuggestion(suggestion: RankedSuggestion) {
    try {
      const response = await fetch("/api/suggestions/exclude", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ field, value: suggestion.value }),
      });
      if (!response.ok) throw new Error("Could not remove this suggestion.");
      setItems((current) => current.filter((item) => item.value !== suggestion.value));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not remove this suggestion.");
    }
  }

  function choose(suggestion: RankedSuggestion) {
    onChange(suggestion.value);
    onSelect?.(suggestion);
    setOpen(false);
    setActive(-1);
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) {
    if (event.key === "Escape") {
      setOpen(false);
      setActive(-1);
      return;
    }
    if (!items.length || !isOpen) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const direction = event.key === "ArrowDown" ? 1 : -1;
      setActive((current) => (current + direction + items.length) % items.length);
    } else if (event.key === "Enter" && active >= 0) {
      event.preventDefault();
      choose(items[active]);
    } else if (event.key === "Tab" && active >= 0) {
      choose(items[active]);
    }
  }

  return <div className="relative">
    {multiline
      ? <textarea
        id={controlId}
        className={`min-h-20 w-full rounded-lg border border-app-border bg-app-surface px-3 py-2 ${className ?? ""}`}
        placeholder={placeholder}
        required={required}
        disabled={disabled}
        name={name}
        aria-label={props["aria-label"]}
        value={value}
        onChange={(event) => {
          onChange(event.currentTarget.value);
          setOpen(true);
        }}
        onFocus={() => { if (items.length) setOpen(true); }}
        onKeyDown={handleKeyDown}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={isOpen}
        aria-controls={`${controlId}-listbox`}
        aria-activedescendant={active >= 0 ? `${controlId}-option-${active}` : undefined}
        aria-describedby={`${controlId}-count`}
      />
      : <Input
        id={controlId}
        className={className}
        type={type}
        placeholder={placeholder}
        required={required}
        disabled={disabled}
        autoComplete={autoComplete}
        name={name}
        aria-label={props["aria-label"]}
        value={value}
        onChange={(event) => {
          onChange(event.currentTarget.value);
          setOpen(true);
        }}
        onFocus={() => { if (items.length) setOpen(true); }}
        onKeyDown={handleKeyDown}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={isOpen}
        aria-controls={`${controlId}-listbox`}
        aria-activedescendant={active >= 0 ? `${controlId}-option-${active}` : undefined}
        aria-describedby={`${controlId}-count`}
      />}
    <span id={`${controlId}-count`} className="sr-only" aria-live="polite">
      {isOpen ? `${items.length} suggestions available.` : ""}
    </span>
    {isOpen && <div
      id={`${controlId}-listbox`}
      role="listbox"
      aria-label={`${props["aria-label"] ?? field} suggestions`}
      className="absolute z-30 mt-1 max-h-64 w-full overflow-y-auto rounded-lg border border-app-border bg-app-surface p-1 shadow-xl"
    >
      {items.map((item, index) => <div key={`${item.value}-${index}`} className="flex items-center gap-1">
        <button
          id={`${controlId}-option-${index}`}
          type="button"
          role="option"
          aria-selected={active === index}
          className={`min-w-0 flex-1 rounded px-2 py-2 text-left text-sm ${active === index ? "bg-app-muted/20" : "hover:bg-app-muted/10"}`}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => choose(item)}
        >
          <span className="block truncate"><Highlight text={item.label} query={value} /></span>
          <span className="block text-xs text-app-muted">{item.source}</span>
        </button>
        <button
          type="button"
          aria-label={`Remove ${item.label} from suggestions`}
          title="Remove from suggestions"
          className="rounded px-2 py-1 text-xs text-app-muted hover:bg-red-50 hover:text-red-700"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => void excludeSuggestion(item)}
        >
          Hide
        </button>
      </div>)}
    </div>}
  </div>;
}
