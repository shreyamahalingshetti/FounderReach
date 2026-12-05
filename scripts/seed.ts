// Validates and idempotently seeds Startup and Founder records from data/startups.seed.json into PostgreSQL
import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import { PrismaClient } from "@prisma/client";

// Load .env.local first if present, then .env
dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });
dotenv.config({ path: path.resolve(process.cwd(), ".env") });

export const VALID_STAGES = ["pre-seed", "seed", "series-a", "series-b+"] as const;
export type StartupStage = (typeof VALID_STAGES)[number];

export interface SeedFounder {
  name: string;
  role: string;
  education: string[];
  pastCompanies: string[];
  skills: string[];
  interests: string[];
  city?: string;
  bio?: string;
  sourceUrl: string;
}

export interface SeedStartup {
  name: string;
  domain: string;
  sector: string;
  stage?: string;
  city?: string;
  website?: string;
  description?: string;
  whyWorkHere?: string;
  sourceUrl: string;
  founders: SeedFounder[];
}

interface ValidationErrorDetail {
  entryName: string;
  field: string;
  message: string;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isHttpUrl(value: unknown): value is string {
  if (!isNonEmptyString(value)) return false;
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function dedupeStrings(items: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of items) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(trimmed);
    }
  }
  return result;
}

function validateStringArray(
  raw: unknown,
  entryName: string,
  field: string
): string[] {
  if (!Array.isArray(raw)) {
    throw {
      entryName,
      field,
      message: "must be an array of strings",
    } satisfies ValidationErrorDetail;
  }
  for (let i = 0; i < raw.length; i++) {
    if (typeof raw[i] !== "string" || raw[i].trim().length === 0) {
      throw {
        entryName,
        field: `${field}[${i}]`,
        message: "must be a non-empty string",
      } satisfies ValidationErrorDetail;
    }
  }
  return dedupeStrings(raw);
}

function validateFounder(
  raw: unknown,
  startupLabel: string,
  founderIndex: number
): SeedFounder {
  if (!isPlainObject(raw)) {
    throw {
      entryName: startupLabel,
      field: `founders[${founderIndex}]`,
      message: "must be an object",
    } satisfies ValidationErrorDetail;
  }

  const founderLabel = isNonEmptyString(raw.name)
    ? `${startupLabel} -> ${raw.name.trim()}`
    : `${startupLabel} -> founders[${founderIndex}]`;

  for (const forbidden of ["email", "emailStatus", "emailMethod"]) {
    if (forbidden in raw) {
      throw {
        entryName: founderLabel,
        field: `founders[${founderIndex}].${forbidden}`,
        message: `must not include '${forbidden}' in seed file`,
      } satisfies ValidationErrorDetail;
    }
  }

  if (!isNonEmptyString(raw.name)) {
    throw {
      entryName: founderLabel,
      field: `founders[${founderIndex}].name`,
      message: "must be a non-empty string",
    } satisfies ValidationErrorDetail;
  }
  if (!isNonEmptyString(raw.role)) {
    throw {
      entryName: founderLabel,
      field: `founders[${founderIndex}].role`,
      message: "must be a non-empty string",
    } satisfies ValidationErrorDetail;
  }

  const education = validateStringArray(
    raw.education,
    founderLabel,
    `founders[${founderIndex}].education`
  );
  const pastCompanies = validateStringArray(
    raw.pastCompanies,
    founderLabel,
    `founders[${founderIndex}].pastCompanies`
  );
  const skills = validateStringArray(
    raw.skills,
    founderLabel,
    `founders[${founderIndex}].skills`
  );
  const interests = validateStringArray(
    raw.interests,
    founderLabel,
    `founders[${founderIndex}].interests`
  );

  let city: string | undefined;
  if (raw.city !== undefined) {
    if (typeof raw.city !== "string") {
      throw {
        entryName: founderLabel,
        field: `founders[${founderIndex}].city`,
        message: "must be a string when provided",
      } satisfies ValidationErrorDetail;
    }
    const trimmedCity = raw.city.trim();
    if (trimmedCity.length > 0) city = trimmedCity;
  }

  let bio: string | undefined;
  if (raw.bio !== undefined) {
    if (typeof raw.bio !== "string") {
      throw {
        entryName: founderLabel,
        field: `founders[${founderIndex}].bio`,
        message: "must be a string when provided",
      } satisfies ValidationErrorDetail;
    }
    const trimmedBio = raw.bio.trim();
    if (trimmedBio.length > 0) bio = trimmedBio;
  }

  if (!isHttpUrl(raw.sourceUrl)) {
    throw {
      entryName: founderLabel,
      field: `founders[${founderIndex}].sourceUrl`,
      message: "must be a valid http/https URL",
    } satisfies ValidationErrorDetail;
  }

  return {
    name: raw.name.trim(),
    role: raw.role.trim(),
    education,
    pastCompanies,
    skills,
    interests,
    ...(city !== undefined ? { city } : {}),
    ...(bio !== undefined ? { bio } : {}),
    sourceUrl: raw.sourceUrl.trim(),
  };
}

export function validateStartupEntry(raw: unknown, index: number): SeedStartup {
  if (!isPlainObject(raw)) {
    throw {
      entryName: `entry[${index}]`,
      field: "(root)",
      message: "must be an object",
    } satisfies ValidationErrorDetail;
  }

  const entryName = isNonEmptyString(raw.name)
    ? raw.name.trim()
    : `entry[${index}]`;

  for (const forbidden of ["email", "emailStatus", "emailMethod"]) {
    if (forbidden in raw) {
      throw {
        entryName,
        field: forbidden,
        message: `must not include '${forbidden}' in seed file`,
      } satisfies ValidationErrorDetail;
    }
  }

  if (!isNonEmptyString(raw.name)) {
    throw {
      entryName,
      field: "name",
      message: "must be a non-empty string",
    } satisfies ValidationErrorDetail;
  }
  if (
    !isNonEmptyString(raw.domain) ||
    /\s/.test(raw.domain.trim()) ||
    !raw.domain.trim().includes(".")
  ) {
    throw {
      entryName,
      field: "domain",
      message: "must be a valid domain string (e.g. example.com)",
    } satisfies ValidationErrorDetail;
  }
  if (!isNonEmptyString(raw.sector)) {
    throw {
      entryName,
      field: "sector",
      message: "must be a non-empty string",
    } satisfies ValidationErrorDetail;
  }

  let stage: string | undefined;
  if (raw.stage !== undefined && raw.stage !== null) {
    if (typeof raw.stage !== "string") {
      throw {
        entryName,
        field: "stage",
        message: "must be a string when provided",
      } satisfies ValidationErrorDetail;
    }
    const trimmedStage = raw.stage.trim().toLowerCase();
    if (trimmedStage.length > 0) {
      stage = trimmedStage;
    }
  }

  let city: string | undefined;
  if (raw.city !== undefined && raw.city !== null) {
    if (typeof raw.city !== "string") {
      throw {
        entryName,
        field: "city",
        message: "must be a string when provided",
      } satisfies ValidationErrorDetail;
    }
    const trimmedCity = raw.city.trim();
    if (trimmedCity.length > 0) {
      city = trimmedCity;
    }
  }

  let website: string | undefined;
  if (raw.website !== undefined && raw.website !== null) {
    if (typeof raw.website !== "string" || (raw.website.trim() && !isHttpUrl(raw.website))) {
      throw {
        entryName,
        field: "website",
        message: "must be a valid http/https URL when provided",
      } satisfies ValidationErrorDetail;
    }
    if (raw.website.trim()) {
      website = raw.website.trim();
    }
  }

  let description = "";
  if (raw.description !== undefined && raw.description !== null) {
    if (typeof raw.description !== "string") {
      throw {
        entryName,
        field: "description",
        message: "must be a string when provided",
      } satisfies ValidationErrorDetail;
    }
    description = raw.description.trim();
  }

  let whyWorkHere = "";
  if (raw.whyWorkHere !== undefined && raw.whyWorkHere !== null) {
    if (typeof raw.whyWorkHere !== "string") {
      throw {
        entryName,
        field: "whyWorkHere",
        message: "must be a string when provided",
      } satisfies ValidationErrorDetail;
    }
    whyWorkHere = raw.whyWorkHere.trim();
  }

  if (!isNonEmptyString(raw.sourceUrl)) {
    throw {
      entryName,
      field: "sourceUrl",
      message: "must be a non-empty string",
    } satisfies ValidationErrorDetail;
  }

  if (!Array.isArray(raw.founders) || raw.founders.length === 0) {
    throw {
      entryName,
      field: "founders",
      message: "must be a non-empty array",
    } satisfies ValidationErrorDetail;
  }

  const founders = raw.founders.map((f, fIdx) =>
    validateFounder(f, entryName, fIdx)
  );

  return {
    name: raw.name.trim(),
    domain: raw.domain.trim().toLowerCase(),
    sector: raw.sector.trim().toLowerCase(),
    ...(stage !== undefined ? { stage } : {}),
    ...(city !== undefined ? { city } : {}),
    ...(website !== undefined ? { website } : {}),
    description,
    whyWorkHere,
    sourceUrl: raw.sourceUrl.trim(),
    founders,
  };
}

function loadAndValidateSeed(filePath: string): SeedStartup[] {
  const rawText = fs.readFileSync(filePath, "utf8");
  const parsed: unknown = JSON.parse(rawText);

  if (!Array.isArray(parsed)) {
    throw {
      entryName: "(root)",
      field: "(root)",
      message: "seed JSON must be an array of startup entries",
    } satisfies ValidationErrorDetail;
  }

  return parsed.map((entry, idx) => validateStartupEntry(entry, idx));
}

async function main() {
  const seedPath = path.resolve(process.cwd(), "data/startups.seed.json");
  let startups: SeedStartup[];

  try {
    startups = loadAndValidateSeed(seedPath);
  } catch (err) {
    if (isPlainObject(err) && "entryName" in err && "field" in err) {
      const detail = err as unknown as ValidationErrorDetail;
      console.error(
        `Validation failed for "${detail.entryName}" -> field "${detail.field}": ${detail.message}`
      );
    } else {
      console.error("Failed to read or parse data/startups.seed.json:", err);
    }
    process.exit(1);
  }

  console.log(`Validated ${startups.length} startup entries from ${seedPath}.`);

  const prisma = new PrismaClient();
  let startupsAdded = 0;
  let startupsUpdated = 0;
  let startupsSkipped = 0;
  let foundersAdded = 0;
  let foundersUpdated = 0;
  let foundersSkipped = 0;

  const seenDomains = new Set<string>();

  try {
    for (const entry of startups) {
      if (seenDomains.has(entry.domain)) {
        console.warn(
          `Skipping duplicate startup domain in seed file: ${entry.name} (${entry.domain})`
        );
        startupsSkipped++;
        continue;
      }
      seenDomains.add(entry.domain);

      const existingStartup = await prisma.startup.findUnique({
        where: { domain: entry.domain },
      });

      const startupRecord = existingStartup
        ? await prisma.startup.update({
            where: { domain: entry.domain },
            data: {
              name: entry.name,
              sector: entry.sector,
              stage: entry.stage ?? null,
              city: entry.city ?? null,
              website: entry.website ?? null,
              description: entry.description ?? "",
              whyWorkHere: entry.whyWorkHere ?? "",
              sourceUrl: entry.sourceUrl,
            },
          })
        : await prisma.startup.create({
            data: {
              name: entry.name,
              domain: entry.domain,
              sector: entry.sector,
              stage: entry.stage ?? null,
              city: entry.city ?? null,
              website: entry.website ?? null,
              description: entry.description ?? "",
              whyWorkHere: entry.whyWorkHere ?? "",
              sourceUrl: entry.sourceUrl,
            },
          });

      if (existingStartup) {
        startupsUpdated++;
      } else {
        startupsAdded++;
      }

      const seenFounderNames = new Set<string>();
      for (const founder of entry.founders) {
        const nameKey = founder.name.toLowerCase();
        if (seenFounderNames.has(nameKey)) {
          console.warn(
            `Skipping duplicate founder "${founder.name}" under ${entry.name}`
          );
          foundersSkipped++;
          continue;
        }
        seenFounderNames.add(nameKey);

        const existingFounder = await prisma.founder.findFirst({
          where: {
            startupId: startupRecord.id,
            name: { equals: founder.name, mode: "insensitive" },
          },
        });

        if (existingFounder) {
          await prisma.founder.update({
            where: { id: existingFounder.id },
            data: {
              name: founder.name,
              role: founder.role,
              education: founder.education,
              pastCompanies: founder.pastCompanies,
              skills: founder.skills,
              interests: founder.interests,
              city: founder.city ?? null,
              bio: founder.bio ?? null,
              sourceUrl: founder.sourceUrl,
            },
          });
          foundersUpdated++;
        } else {
          await prisma.founder.create({
            data: {
              startupId: startupRecord.id,
              name: founder.name,
              role: founder.role,
              education: founder.education,
              pastCompanies: founder.pastCompanies,
              skills: founder.skills,
              interests: founder.interests,
              city: founder.city ?? null,
              bio: founder.bio ?? null,
              sourceUrl: founder.sourceUrl,
            },
          });
          foundersAdded++;
        }
      }
    }

    console.log("\nSeed summary:");
    console.log(
      `  Startups -> added: ${startupsAdded}, updated: ${startupsUpdated}, skipped: ${startupsSkipped}`
    );
    console.log(
      `  Founders -> added: ${foundersAdded}, updated: ${foundersUpdated}, skipped: ${foundersSkipped}`
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error("Seed script failed:", err);
  process.exit(1);
});
