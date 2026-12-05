// Reusable chip-list input with dictionary suggestions for step 1 profile fields
"use client";

import { useId, useState } from "react";
import { MAX_CHIPS, MAX_PROFILE_STRING_LENGTH } from "@/lib/limits";

interface ChipInputProps {
  label: string;
  placeholder: string;
  values: string[];
  suggestions: string[];
  onChange: (next: string[]) => void;
  maxItems?: number;
}

export function ChipInput({
  label,
  placeholder,
  values,
  suggestions,
  onChange,
  maxItems = MAX_CHIPS,
}: ChipInputProps) {
  const inputId = useId();
  const [query, setQuery] = useState("");
  const [focused, setFocused] = useState(false);

  const selectedLower = new Set(values.map((v) => v.toLowerCase()));
  const trimmedQuery = query.trim();

  const filteredSuggestions = suggestions
    .filter((item) => {
      if (selectedLower.has(item.toLowerCase())) return false;
      if (!trimmedQuery) return true;
      return item.toLowerCase().includes(trimmedQuery.toLowerCase());
    })
    .slice(0, 8);

  function addItem(raw: string) {
    const cleaned = raw.trim().slice(0, MAX_PROFILE_STRING_LENGTH);
    if (!cleaned) return;
    if (values.length >= maxItems) return;
    if (selectedLower.has(cleaned.toLowerCase())) {
      setQuery("");
      return;
    }
    onChange([...values, cleaned]);
    setQuery("");
  }

  function removeItem(index: number) {
    onChange(values.filter((_, i) => i !== index));
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <label
          htmlFor={inputId}
          className="block text-sm font-medium text-zinc-800"
        >
          {label}
        </label>
        <span className="text-xs text-zinc-400">
          {values.length}/{maxItems}
        </span>
      </div>

      {values.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {values.map((item, idx) => (
            <span
              key={`${item}-${idx}`}
              className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-zinc-100 px-3 py-1 text-sm text-zinc-800"
            >
              <span>{item}</span>
              <button
                type="button"
                onClick={() => removeItem(idx)}
                aria-label={`Remove ${item}`}
                className="rounded-full px-1 text-zinc-500 hover:bg-zinc-200 hover:text-zinc-900"
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}

      <div className="relative">
        <div className="flex gap-2">
          <input
            id={inputId}
            type="text"
            value={query}
            maxLength={MAX_PROFILE_STRING_LENGTH}
            disabled={values.length >= maxItems}
            placeholder={
              values.length >= maxItems ? `Limit of ${maxItems} reached` : placeholder
            }
            onFocus={() => setFocused(true)}
            onBlur={() => setTimeout(() => setFocused(false), 150)}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addItem(query);
              }
            }}
            className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-900 focus:outline-none disabled:bg-zinc-100"
          />
          <button
            type="button"
            disabled={!trimmedQuery || values.length >= maxItems}
            onClick={() => addItem(query)}
            className="shrink-0 rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm font-medium text-zinc-800 hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Add
          </button>
        </div>

        {focused && filteredSuggestions.length > 0 && values.length < maxItems && (
          <ul className="absolute z-20 mt-1 max-h-48 w-full overflow-auto rounded-lg border border-zinc-200 bg-white py-1 shadow-lg">
            {filteredSuggestions.map((suggestion) => (
              <li key={suggestion}>
                <button
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    addItem(suggestion);
                  }}
                  className="w-full px-3 py-1.5 text-left text-sm text-zinc-700 hover:bg-zinc-100"
                >
                  {suggestion}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
