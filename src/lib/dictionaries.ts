// Shared dictionary loading and whole-token matching helpers
import collegesDict from "../../data/dictionaries/colleges.json";
import companiesDict from "../../data/dictionaries/companies.json";
import skillsDict from "../../data/dictionaries/skills.json";
import citiesDict from "../../data/dictionaries/cities.json";
import sectorsDict from "../../data/dictionaries/sectors.json";

export interface DictionaryEntry {
  name: string;
  aliases: string[];
}

export const DICTIONARIES = {
  colleges: collegesDict as DictionaryEntry[],
  companies: companiesDict as DictionaryEntry[],
  skills: skillsDict as DictionaryEntry[],
  cities: citiesDict as DictionaryEntry[],
  sectors: sectorsDict as DictionaryEntry[],
} as const;

// Short aliases that can collide with ordinary words unless constrained
const SHORT_AMBIGUOUS_TERMS = new Set(["go", "r", "c", "fi", "pw", "gs", "ju"]);

export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function termMatchesText(
  term: string,
  originalText: string,
  lowerText: string,
  allowCaseInsensitiveShort: boolean
): boolean {
  const trimmed = term.trim();
  if (!trimmed) return false;

  const lowerTerm = trimmed.toLowerCase();
  const isShort =
    trimmed.length <= 2 || SHORT_AMBIGUOUS_TERMS.has(lowerTerm);

  const escaped = escapeRegex(trimmed);
  const patternStr = `(?<![A-Za-z0-9_.])${escaped}(?![A-Za-z0-9_+#])`;

  if (isShort) {
    // Prevent matching inside hyphenated words like "Go-to-Market" or "R&D"
    const strictPatternStr = `(?<![A-Za-z0-9_.-])${escaped}(?![A-Za-z0-9_+#&-])`;
    if (allowCaseInsensitiveShort) {
      return new RegExp(strictPatternStr, "i").test(originalText);
    }
    // Outside Skills section, require exact capitalized token like "Go" or "R" or "C"
    const exactToken =
      trimmed.length === 1
        ? trimmed.toUpperCase()
        : trimmed[0].toUpperCase() + trimmed.slice(1);
    const exactEscaped = escapeRegex(exactToken);
    return new RegExp(
      `(?<![A-Za-z0-9_.-])${exactEscaped}(?![A-Za-z0-9_+#&-])`
    ).test(originalText);
  }

  return new RegExp(patternStr, "i").test(lowerText);
}

export function matchDictionary(
  entries: DictionaryEntry[],
  text: string,
  options: { allowCaseInsensitiveShort?: boolean; limit?: number } = {}
): string[] {
  if (!text.trim()) return [];
  const lowerText = text.toLowerCase();
  const allowShort = options.allowCaseInsensitiveShort ?? false;
  const results: string[] = [];
  const seen = new Set<string>();

  for (const entry of entries) {
    const terms = [entry.name, ...entry.aliases];
    const matched = terms.some((term) =>
      termMatchesText(term, text, lowerText, allowShort)
    );
    if (matched && !seen.has(entry.name)) {
      seen.add(entry.name);
      results.push(entry.name);
      if (options.limit && results.length >= options.limit) {
        break;
      }
    }
  }

  return results;
}
