// Rule-based resume fact extraction using shared local dictionaries (no LLM, no external APIs)
import { DICTIONARIES, matchDictionary } from "./dictionaries";

export type ExtractedFacts = {
  name?: string;
  email?: string;
  phone?: string;
  linkedin?: string;
  education: string[];
  pastCompanies: string[];
  skills: string[];
  interests: string[];
  city?: string;
};

type SectionKey =
  | "header"
  | "education"
  | "experience"
  | "skills"
  | "projects"
  | "interests"
  | "other";

const SECTION_PATTERNS: Array<{ key: SectionKey; pattern: RegExp }> = [
  {
    key: "education",
    pattern:
      /^(?:education|academic(?:\s+background|\s+qualifications)?|qualifications|academics)\b[:\s-]*$/i,
  },
  {
    key: "experience",
    pattern:
      /^(?:(?:work|professional|internship|employment)\s+)?(?:experience|work(?:\s+history)?|employment|internships?|career\s+history)\b[:\s-]*$/i,
  },
  {
    key: "skills",
    pattern:
      /^(?:(?:technical|core|key|programming)\s+)?(?:skills(?:\s*(?:&|and)\s*tools)?|technologies|tech\s+stack|competencies)\b[:\s-]*$/i,
  },
  {
    key: "projects",
    pattern: /^(?:(?:personal|key|academic|selected)\s+)?projects\b[:\s-]*$/i,
  },
  {
    key: "interests",
    pattern:
      /^(?:(?:areas?\s+of\s+)?interests?|domains?|sectors?|focus\s+areas?)\b[:\s-]*$/i,
  },
  {
    key: "other",
    pattern:
      /^(?:summary|profile|objective|about(?:\s+me)?|certifications?|achievements?|awards?|honors?|publications?|extracurriculars?|activities|volunteer(?:ing)?|languages?|references?|contact(?:\s+info)?)\b[:\s-]*$/i,
  },
];

function normalizeText(raw: string): {
  lines: string[];
  fullText: string;
} {
  // Join hyphenated words broken across lines (e.g. "Micro-\nsoft" -> "Microsoft")
  const dehyphenated = raw
    .replace(/\r\n?/g, "\n")
    .replace(/([A-Za-z])-\s*\n\s*([a-z])/g, "$1$2");

  const lines = dehyphenated
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim());

  const fullText = lines.filter(Boolean).join("\n");
  return { lines, fullText };
}

function splitSections(lines: string[]): {
  sections: Record<SectionKey, string>;
  hasNamedSections: boolean;
} {
  const buckets: Record<SectionKey, string[]> = {
    header: [],
    education: [],
    experience: [],
    skills: [],
    projects: [],
    interests: [],
    other: [],
  };

  let current: SectionKey = "header";
  let hasNamedSections = false;

  for (const line of lines) {
    if (!line) continue;

    // Strip leading bullet/decorative characters only when checking headings
    const cleanedHeading = line.replace(/^[-•*|#]+\s*/, "").replace(/:$/, "").trim();
    let matchedSection: SectionKey | null = null;

    if (cleanedHeading.length > 0 && cleanedHeading.length <= 50) {
      for (const { key, pattern } of SECTION_PATTERNS) {
        if (pattern.test(cleanedHeading)) {
          matchedSection = key;
          break;
        }
      }
    }

    if (matchedSection) {
      current = matchedSection;
      hasNamedSections = true;
      continue;
    }

    buckets[current].push(line);
  }

  return {
    sections: {
      header: buckets.header.join("\n"),
      education: buckets.education.join("\n"),
      experience: buckets.experience.join("\n"),
      skills: buckets.skills.join("\n"),
      projects: buckets.projects.join("\n"),
      interests: buckets.interests.join("\n"),
      other: buckets.other.join("\n"),
    },
    hasNamedSections,
  };
}

function extractName(lines: string[]): string | undefined {
  const firstLine = lines.find((line) => line.length > 0);
  if (!firstLine) return undefined;

  const words = firstLine.split(/\s+/);
  if (words.length < 2 || words.length > 4) return undefined;

  const allLettersOnly = words.every((w) => /^[A-Za-z]+$/.test(w));
  if (!allLettersOnly) return undefined;

  // Avoid treating a standalone heading as a person's name
  if (
    SECTION_PATTERNS.some(({ pattern }) => pattern.test(firstLine)) ||
    /^(?:curriculum vitae|resume|cv)$/i.test(firstLine)
  ) {
    return undefined;
  }

  return words.join(" ");
}

function extractEmail(text: string): string | undefined {
  const match = text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
  return match ? match[0] : undefined;
}

function extractPhone(text: string): string | undefined {
  const match = text.match(
    /(?<!\d)(?:(?:\+91|91|0)[\s.-]?)?[6-9]\d{4}[\s.-]?\d{5}(?!\d)|(?<!\d)(?:(?:\+91|91|0)[\s.-]?)?[6-9]\d{2}[\s.-]?\d{3}[\s.-]?\d{4}(?!\d)/
  );
  return match ? match[0].trim() : undefined;
}

function extractLinkedin(text: string): string | undefined {
  const match = text.match(
    /(?:https?:\/\/)?(?:www\.)?linkedin\.com\/in\/[A-Za-z0-9_-]+(?:\/)?/i
  );
  if (!match) return undefined;
  const url = match[0];
  return /^https?:\/\//i.test(url) ? url : `https://${url}`;
}

export function extractFacts(text: string): ExtractedFacts {
  if (!text || !text.trim()) {
    return {
      education: [],
      pastCompanies: [],
      skills: [],
      interests: [],
    };
  }

  const { lines, fullText } = normalizeText(text);
  const { sections, hasNamedSections } = splitSections(lines);

  const educationText = hasNamedSections ? sections.education : fullText;
  const experienceText = hasNamedSections ? sections.experience : fullText;

  const education = matchDictionary(DICTIONARIES.colleges, educationText);
  const pastCompanies = matchDictionary(DICTIONARIES.companies, experienceText);

  let skills: string[];
  if (hasNamedSections) {
    const fromSkills = matchDictionary(DICTIONARIES.skills, sections.skills, {
      allowCaseInsensitiveShort: true,
    });
    const fromProjects = matchDictionary(DICTIONARIES.skills, sections.projects, {
      allowCaseInsensitiveShort: false,
    });
    skills = Array.from(new Set([...fromSkills, ...fromProjects]));
  } else {
    skills = matchDictionary(DICTIONARIES.skills, fullText, {
      allowCaseInsensitiveShort: false,
    });
  }

  const interestsSource = hasNamedSections
    ? [sections.interests, sections.experience, sections.projects, sections.other]
        .filter(Boolean)
        .join("\n")
    : fullText;
  const interests = matchDictionary(DICTIONARIES.sectors, interestsSource);

  const headerCity = matchDictionary(DICTIONARIES.cities, sections.header, {
    limit: 1,
  })[0];
  const fallbackCity = matchDictionary(DICTIONARIES.cities, fullText, {
    limit: 1,
  })[0];
  const city = headerCity ?? fallbackCity;

  const name = extractName(lines);
  const email = extractEmail(fullText);
  const phone = extractPhone(fullText);
  const linkedin = extractLinkedin(fullText);

  return {
    ...(name ? { name } : {}),
    ...(email ? { email } : {}),
    ...(phone ? { phone } : {}),
    ...(linkedin ? { linkedin } : {}),
    education,
    pastCompanies,
    skills,
    interests,
    ...(city ? { city } : {}),
  };
}
