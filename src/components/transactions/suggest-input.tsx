"use client";

import { useEffect, useId, useState } from "react";
import { Input, type InputProps } from "@/components/ui/input";

type SuggestInputProps = Omit<InputProps, "list"> & {
  field: "vehicle" | "customer";
};

const suggestionCache = new Map<
  SuggestInputProps["field"],
  { promise: Promise<string[]>; expiresAt: number }
>();

function getSuggestions(field: SuggestInputProps["field"]) {
  const cached = suggestionCache.get(field);
  if (cached && cached.expiresAt > Date.now()) return cached.promise;

  const promise = fetch(`/api/suggestions?field=${field}`)
      .then(async (response) => {
        const payload = (await response.json()) as { data?: string[] };
        if (!response.ok) throw new Error("Suggestions could not be loaded.");
        return payload.data ?? [];
      })
      .catch((error: unknown) => {
        if (suggestionCache.get(field)?.promise === promise) suggestionCache.delete(field);
        throw error;
      });
  suggestionCache.set(field, { promise, expiresAt: Date.now() + 60_000 });
  return promise;
}

export function SuggestInput({ field, value, defaultValue, onChange, ...props }: SuggestInputProps) {
  const id = useId();
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [localValue, setLocalValue] = useState(String(value ?? defaultValue ?? ""));
  const inputValue = value === undefined ? localValue : String(value ?? "");
  const query = inputValue.trim();
  const handleChange: InputProps["onChange"] = (event) => {
    setLocalValue(event.currentTarget.value);
    onChange?.(event);
  };

  useEffect(() => {
    if (query.length < 2) return;

    let active = true;
    getSuggestions(field)
      .then((items) => {
        if (active) setSuggestions(items);
      })
      .catch(() => {
        if (active) setSuggestions([]);
      });
    return () => { active = false; };
  }, [field, query]);

  const filteredSuggestions = query.length >= 2
    ? suggestions.filter((item) => item.toLowerCase().includes(query.toLowerCase())).slice(0, 8)
    : [];

  return (
    <>
      <Input
        {...props}
        {...(value !== undefined ? { value } : defaultValue !== undefined ? { defaultValue } : {})}
        onChange={handleChange}
        list={id}
      />
      <datalist id={id}>
        {filteredSuggestions.map((item) => <option key={item} value={item} />)}
      </datalist>
    </>
  );
}
