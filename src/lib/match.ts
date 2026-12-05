// Deterministic, explainable scoring and ranking against canonicalized shared facts
import { DICTIONARIES } from "./dictionaries";
import { canonicalize, normalizeList } from "./normalize";

export const WEIGHTS = {
  college: 30,
  company: 25,
  maxCompanies: 2,
  city: 10,
  skill: 4,
  maxSkills: 5,
  sector: 15,
} as const;

export interface MatchUser {
  education: string[];
  pastCompanies: string[];
  skills: string[];
  interests: string[];
  city?: string | null;
}

export interface MatchStartup {
  id: string;
  name: string;
  sector: string;
  stage: string | null;
  city: string | null;
}

export interface MatchFounder {
  id: string;
  startupId: string;
  name: string;
  role: string;
  education: string[];
  pastCompanies: string[];
  skills: string[];
  interests: string[];
  city?: string | null;
  startup?: MatchStartup;
}

export interface MatchSignals {
  colleges: string[];
  companies: string[];
  city: string | null;
  skills: string[];
  sector: string | null;
  distinctSignals: number;
  rawScore: number;
}

export interface ScoreResult {
  score: number;
  reasons: string[];
  signals: MatchSignals;
}

export interface RankedFounder {
  founder: MatchFounder & { startup: MatchStartup };
  score: number;
  reasons: string[];
  signals: MatchSignals;
}

function intersectNormalized(a: string[], b: string[]): string[] {
  if (a.length === 0 || b.length === 0) return [];
  const bKeys = new Set(b.map((item) => item.toLowerCase()));
  const shared: string[] = [];
  const seen = new Set<string>();

  for (const item of a) {
    const key = item.toLowerCase();
    if (bKeys.has(key) && !seen.has(key)) {
      seen.add(key);
      shared.push(item);
    }
  }

  return shared;
}

function normalizeSingleCity(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return canonicalize(trimmed, DICTIONARIES.cities) ?? trimmed.toLowerCase();
}

function normalizeSingleSector(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return canonicalize(trimmed, DICTIONARIES.sectors) ?? trimmed.toLowerCase();
}

export function scoreFounder(
  user: MatchUser,
  founder: MatchFounder,
  startup: MatchStartup
): ScoreResult {
  const reasons: string[] = [];
  let rawScore = 0;
  let distinctSignals = 0;

  // 1. Same college
  const userColleges = normalizeList(user.education, DICTIONARIES.colleges);
  const founderColleges = normalizeList(
    founder.education,
    DICTIONARIES.colleges
  );
  const sharedColleges = intersectNormalized(userColleges, founderColleges);
  if (sharedColleges.length > 0) {
    rawScore += WEIGHTS.college;
    distinctSignals += 1;
    reasons.push(`Both studied at ${sharedColleges.join(", ")}`);
  }

  // 2. Shared past companies (capped)
  const userCompanies = normalizeList(
    user.pastCompanies,
    DICTIONARIES.companies
  );
  const founderCompanies = normalizeList(
    founder.pastCompanies,
    DICTIONARIES.companies
  );
  const sharedCompanies = intersectNormalized(userCompanies, founderCompanies);
  if (sharedCompanies.length > 0) {
    const counted = Math.min(sharedCompanies.length, WEIGHTS.maxCompanies);
    rawScore += counted * WEIGHTS.company;
    distinctSignals += 1;
    reasons.push(`Both worked at ${sharedCompanies.join(", ")}`);
  }

  // 3. Same city (user city vs founder city, fallback to startup city)
  const userCity = normalizeSingleCity(user.city);
  const targetCity = normalizeSingleCity(founder.city || startup.city);
  let matchedCity: string | null = null;
  if (userCity && targetCity && userCity.toLowerCase() === targetCity.toLowerCase()) {
    matchedCity = targetCity;
    rawScore += WEIGHTS.city;
    distinctSignals += 1;
    reasons.push(`Both based in ${matchedCity}`);
  }

  // 4. Shared skills (capped)
  const userSkills = normalizeList(user.skills, DICTIONARIES.skills);
  const founderSkills = normalizeList(founder.skills, DICTIONARIES.skills);
  const sharedSkills = intersectNormalized(userSkills, founderSkills);
  if (sharedSkills.length > 0) {
    const counted = Math.min(sharedSkills.length, WEIGHTS.maxSkills);
    rawScore += counted * WEIGHTS.skill;
    distinctSignals += 1;
    reasons.push(`Shared skills: ${sharedSkills.join(", ")}`);
  }

  // 5. Sector match (user interests vs startup sector)
  const userInterests = normalizeList(user.interests, DICTIONARIES.sectors);
  const startupSector = normalizeSingleSector(startup.sector);
  let matchedSector: string | null = null;
  if (
    startupSector &&
    userInterests.some(
      (interest) => interest.toLowerCase() === startupSector.toLowerCase()
    )
  ) {
    matchedSector = startupSector;
    rawScore += WEIGHTS.sector;
    distinctSignals += 1;
    reasons.push(
      `You're interested in ${matchedSector}, and ${startup.name} is a ${matchedSector} startup`
    );
  }

  const score = Math.min(100, Math.round(rawScore));

  return {
    score,
    reasons,
    signals: {
      colleges: sharedColleges,
      companies: sharedCompanies,
      city: matchedCity,
      skills: sharedSkills,
      sector: matchedSector,
      distinctSignals,
      rawScore,
    },
  };
}

export function rankFounders(
  user: MatchUser,
  founders: Array<MatchFounder & { startup: MatchStartup }>,
  options: { limit?: number; maxPerStartup?: number } = {}
): RankedFounder[] {
  const limit = options.limit ?? 20;
  const maxPerStartup = options.maxPerStartup ?? 2;

  const scored: RankedFounder[] = [];

  for (const founder of founders) {
    const result = scoreFounder(user, founder, founder.startup);
    if (result.score <= 0) continue;

    scored.push({
      founder,
      score: result.score,
      reasons: result.reasons,
      signals: result.signals,
    });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.signals.distinctSignals !== a.signals.distinctSignals) {
      return b.signals.distinctSignals - a.signals.distinctSignals;
    }
    return a.founder.name.localeCompare(b.founder.name, "en", {
      sensitivity: "base",
    });
  });

  const diversified: RankedFounder[] = [];
  const startupCounts = new Map<string, number>();

  for (const item of scored) {
    const startupId = item.founder.startup.id;
    const count = startupCounts.get(startupId) ?? 0;
    if (count >= maxPerStartup) continue;

    startupCounts.set(startupId, count + 1);
    diversified.push(item);

    if (diversified.length >= limit) break;
  }

  return diversified;
}
