// Canonicalizes free-text values and lists against shared dictionaries
import { type DictionaryEntry, termMatchesText } from "./dictionaries";

export function canonicalize(
  value: string,
  dictionary: DictionaryEntry[]
): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;

  const lower = trimmed.toLowerCase();

  // Exact match on canonical name or alias first (prevents substring ambiguity)
  for (const entry of dictionary) {
    if (entry.name.trim().toLowerCase() === lower) {
      return entry.name;
    }
    if (entry.aliases.some((alias) => alias.trim().toLowerCase() === lower)) {
      return entry.name;
    }
  }

  // Whole-word match fallback (e.g. "B.Tech IIT Madras" -> "IIT Madras")
  for (const entry of dictionary) {
    const terms = [entry.name, ...entry.aliases];
    if (
      terms.some((term) => termMatchesText(term, trimmed, lower, true))
    ) {
      return entry.name;
    }
  }

  return null;
}

export function normalizeList(
  values: string[],
  dictionary: DictionaryEntry[]
): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const raw of values) {
    const trimmed = raw.trim();
    if (!trimmed) continue;

    const canonical = canonicalize(trimmed, dictionary);
    const normalized = canonical ?? trimmed.toLowerCase();
    const key = normalized.toLowerCase();

    if (!seen.has(key)) {
      seen.add(key);
      result.push(normalized);
    }
  }

  return result;
}
