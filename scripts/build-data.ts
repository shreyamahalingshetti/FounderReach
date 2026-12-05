// Reads data/private/startups_merged.xlsx and generates data/startups.seed.json + data/private/email-candidates.csv
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import ExcelJS from "exceljs";
import type { SeedFounder, SeedStartup } from "./seed";
import { isValidEmailSyntax } from "./verify-emails";

export interface EmailCandidateCsvRow {
  startupDomain: string;
  founderName: string;
  publicEmail: string;
  publicEmailSourceUrl: string;
}

export interface QualityReport {
  totalStartups: number;
  totalFounders: number;
  foundersWithEducation: number;
  foundersWithPastCompanies: number;
  foundersWithPublicEmail: number;
  sectorDistribution: Record<string, number>;
  cityDistribution: Record<string, number>;
  warnings: string[];
}

export interface BuildDataResult {
  startups: SeedStartup[];
  emailCandidates: EmailCandidateCsvRow[];
  report: QualityReport;
}

function extractRichText(runs: Array<{ text?: string }>): string {
  return runs.map((r) => r.text ?? "").join("");
}

export function cellToPlainText(
  cell: ExcelJS.Cell,
  options: { isUrlField?: boolean } = {}
): string {
  const val = cell.value;
  if (val === null || val === undefined) return "";

  if (typeof val === "string") return val.trim();
  if (typeof val === "number" || typeof val === "boolean") {
    return String(val).trim();
  }
  if (val instanceof Date) return val.toISOString().trim();

  if (typeof val === "object") {
    const obj = val as unknown as Record<string, unknown>;

    if (Array.isArray(obj.richText)) {
      return extractRichText(obj.richText as Array<{ text?: string }>).trim();
    }

    if ("hyperlink" in obj) {
      const hyperlink =
        typeof obj.hyperlink === "string" ? obj.hyperlink.trim() : "";
      let displayText = "";
      if (typeof obj.text === "string") {
        displayText = obj.text.trim();
      } else if (
        typeof obj.text === "object" &&
        obj.text !== null &&
        Array.isArray((obj.text as { richText?: unknown[] }).richText)
      ) {
        displayText = extractRichText(
          (obj.text as { richText: Array<{ text?: string }> }).richText
        ).trim();
      }

      if (options.isUrlField && /^https?:\/\//i.test(hyperlink)) {
        return /^https?:\/\//i.test(displayText) ? displayText : hyperlink;
      }

      if (displayText) return displayText;
      return hyperlink.replace(/^mailto:/i, "").trim();
    }

    if ("result" in obj && obj.result !== undefined && obj.result !== null) {
      return String(obj.result).trim();
    }

    if ("text" in obj && typeof obj.text === "string") {
      return obj.text.trim();
    }
  }

  return (cell.text ?? "").trim();
}

export function normalizeDomain(raw: string): string {
  let d = raw.trim().toLowerCase();
  d = d.replace(/^https?:\/\//i, "");
  d = d.replace(/^www\./i, "");
  d = d.split("/")[0]?.split("?")[0]?.split("#")[0] ?? "";
  return d.trim();
}

export function looksLikeDomain(domain: string): boolean {
  return /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(
    domain
  );
}

export function splitSemicolonList(raw: string): string[] {
  if (!raw.trim()) return [];
  const seen = new Set<string>();
  const out: string[] = [];

  for (const part of raw.split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(trimmed);
    }
  }

  return out;
}

function findWorksheet(
  workbook: ExcelJS.Workbook,
  expectedName: string
): ExcelJS.Worksheet {
  const exact = workbook.getWorksheet(expectedName);
  if (exact) return exact;

  const targetLower = expectedName.trim().toLowerCase();
  const match = workbook.worksheets.find(
    (ws) => ws.name.trim().toLowerCase() === targetLower
  );
  if (match) return match;

  throw new Error(`Missing required worksheet "${expectedName}" in Excel file.`);
}

function readHeaderMap(
  sheet: ExcelJS.Worksheet,
  requiredColumns: string[],
  sheetLabel: string
): Map<string, number> {
  const headerRow = sheet.getRow(1);
  const map = new Map<string, number>();

  headerRow.eachCell({ includeEmpty: false }, (cell, colNumber) => {
    const name = cellToPlainText(cell).toLowerCase();
    if (name && !map.has(name)) {
      map.set(name, colNumber);
    }
  });

  for (const col of requiredColumns) {
    if (!map.has(col)) {
      throw new Error(
        `Worksheet "${sheetLabel}" is missing required column "${col}".`
      );
    }
  }

  return map;
}

function rowIsBlank(row: ExcelJS.Row, colIndices: number[]): boolean {
  return colIndices.every(
    (idx) => cellToPlainText(row.getCell(idx)).length === 0
  );
}

function csvEscape(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function buildDataFromWorkbook(
  workbook: ExcelJS.Workbook
): BuildDataResult {
  const startupsSheet = findWorksheet(workbook, "Startups");
  const emailSheet = findWorksheet(workbook, "Email candidates");

  const startupCols = [
    "startup_name",
    "domain",
    "sector",
    "stage",
    "city",
    "founder_name",
    "role",
    "source_url",
    "education",
    "past_companies",
  ];
  const emailCols = ["domain", "founder_name", "public_email", "source_url"];

  const startupHeader = readHeaderMap(startupsSheet, startupCols, "Startups");
  const emailHeader = readHeaderMap(
    emailSheet,
    emailCols,
    "Email candidates"
  );

  const startupColIndices = startupCols.map((c) => startupHeader.get(c)!);
  const emailColIndices = emailCols.map((c) => emailHeader.get(c)!);

  const errors: string[] = [];
  const warnings: string[] = [];

  const startupMap = new Map<string, SeedStartup>();
  const founderKeys = new Set<string>();
  const founderDisplayByKey = new Map<
    string,
    { domain: string; founderName: string }
  >();

  for (let rowIdx = 2; rowIdx <= startupsSheet.rowCount; rowIdx++) {
    const row = startupsSheet.getRow(rowIdx);
    if (rowIsBlank(row, startupColIndices)) continue;

    const get = (col: string, isUrlField = false) =>
      cellToPlainText(row.getCell(startupHeader.get(col)!), { isUrlField });

    const startupName = get("startup_name");
    const rawDomain = get("domain");
    const domain = normalizeDomain(rawDomain);
    const sector = get("sector").toLowerCase();
    const stage = get("stage").toLowerCase();
    const city = get("city");
    const founderName = get("founder_name");
    const role = get("role");
    const sourceUrl = get("source_url", true);
    const education = splitSemicolonList(get("education"));
    const pastCompanies = splitSemicolonList(get("past_companies"));

    if (!sourceUrl) {
      errors.push(
        `Startups row ${rowIdx} (${founderName || startupName || "unnamed"}): missing source_url.`
      );
    }
    if (!startupName) {
      errors.push(`Startups row ${rowIdx}: missing startup_name.`);
    }
    if (!domain) {
      errors.push(`Startups row ${rowIdx}: missing domain.`);
    }
    if (!founderName) {
      errors.push(`Startups row ${rowIdx}: missing founder_name.`);
    }
    if (!sector) {
      errors.push(`Startups row ${rowIdx}: missing sector.`);
    }
    if (!role) {
      errors.push(`Startups row ${rowIdx}: missing role.`);
    }

    if (domain && !looksLikeDomain(domain)) {
      warnings.push(
        `Startups row ${rowIdx} (${startupName}): domain "${domain}" does not look like a standard domain.`
      );
    }
    if (!city) {
      warnings.push(
        `Startups row ${rowIdx} (${startupName || domain}): missing city.`
      );
    }

    const founderKey = `${domain}::${founderName.toLowerCase()}`;
    if (domain && founderName && founderKeys.has(founderKey)) {
      warnings.push(
        `Duplicate founder in Startups sheet at row ${rowIdx}: ${founderName} (${domain}). Skipping duplicate.`
      );
      continue;
    }

    if (domain && founderName) {
      founderKeys.add(founderKey);
      founderDisplayByKey.set(founderKey, { domain, founderName });
    }

    const founderEntry: SeedFounder = {
      name: founderName,
      role,
      education,
      pastCompanies,
      skills: [],
      interests: [],
      sourceUrl,
    };

    const existingStartup = startupMap.get(domain);
    if (existingStartup) {
      if (!existingStartup.city && city) existingStartup.city = city;
      if (!existingStartup.stage && stage) existingStartup.stage = stage;
      existingStartup.founders.push(founderEntry);
    } else {
      startupMap.set(domain, {
        name: startupName,
        domain,
        sector,
        ...(stage ? { stage } : {}),
        ...(city ? { city } : {}),
        description: "",
        whyWorkHere: "",
        sourceUrl,
        founders: [founderEntry],
      });
    }
  }

  const emailCandidates: EmailCandidateCsvRow[] = [];
  const matchedFounderKeys = new Set<string>();
  const foundersWithPublicEmailKeys = new Set<string>();

  for (let rowIdx = 2; rowIdx <= emailSheet.rowCount; rowIdx++) {
    const row = emailSheet.getRow(rowIdx);
    if (rowIsBlank(row, emailColIndices)) continue;

    const get = (col: string, isUrlField = false) =>
      cellToPlainText(row.getCell(emailHeader.get(col)!), { isUrlField });

    const domain = normalizeDomain(get("domain"));
    const founderName = get("founder_name");
    const publicEmail = get("public_email").toLowerCase();
    const sourceUrl = get("source_url", true);

    if (publicEmail && !sourceUrl) {
      errors.push(
        `Email candidates row ${rowIdx} (${founderName || domain}): public_email is set without source_url.`
      );
    }

    if (!domain || !founderName) {
      errors.push(
        `Email candidates row ${rowIdx}: missing domain or founder_name.`
      );
    }

    const key = `${domain}::${founderName.toLowerCase()}`;
    if (!founderKeys.has(key)) {
      warnings.push(
        `Email candidates row ${rowIdx}: "${founderName}" (${domain}) does not match any founder in the Startups sheet.`
      );
    } else {
      matchedFounderKeys.add(key);
    }

    if (publicEmail) {
      if (!isValidEmailSyntax(publicEmail)) {
        warnings.push(
          `Email candidates row ${rowIdx}: invalid public_email syntax for ${founderName} (${domain}).`
        );
      } else {
        foundersWithPublicEmailKeys.add(key);
        const emailDomain = publicEmail.split("@")[1]?.toLowerCase() ?? "";
        if (emailDomain && domain && emailDomain !== domain) {
          warnings.push(
            `Email domain mismatch for ${founderName} (${domain}): public email uses domain "${emailDomain}".`
          );
        }
      }
    }

    emailCandidates.push({
      startupDomain: domain,
      founderName,
      publicEmail,
      publicEmailSourceUrl: publicEmail ? sourceUrl : "",
    });
  }

  for (const [key, info] of founderDisplayByKey.entries()) {
    if (!matchedFounderKeys.has(key)) {
      warnings.push(
        `Founder "${info.founderName}" (${info.domain}) has no matching row in Email candidates.`
      );
    }
  }

  if (errors.length > 0) {
    throw new Error(`Build data validation failed:\n- ${errors.join("\n- ")}`);
  }

  const startups = Array.from(startupMap.values());

  let totalFounders = 0;
  let foundersWithEducation = 0;
  let foundersWithPastCompanies = 0;
  const sectorDistribution: Record<string, number> = {};
  const cityDistribution: Record<string, number> = {};

  for (const s of startups) {
    sectorDistribution[s.sector] = (sectorDistribution[s.sector] ?? 0) + 1;
    const cityKey = s.city || "(missing)";
    cityDistribution[cityKey] = (cityDistribution[cityKey] ?? 0) + 1;

    for (const f of s.founders) {
      totalFounders++;
      if (f.education.length > 0) foundersWithEducation++;
      if (f.pastCompanies.length > 0) foundersWithPastCompanies++;
    }
  }

  return {
    startups,
    emailCandidates,
    report: {
      totalStartups: startups.length,
      totalFounders,
      foundersWithEducation,
      foundersWithPastCompanies,
      foundersWithPublicEmail: foundersWithPublicEmailKeys.size,
      sectorDistribution,
      cityDistribution,
      warnings,
    },
  };
}

export function formatEmailCandidatesCsv(rows: EmailCandidateCsvRow[]): string {
  const header = "startupDomain,founderName,publicEmail,publicEmailSourceUrl";
  const lines = rows.map((r) =>
    [
      csvEscape(r.startupDomain),
      csvEscape(r.founderName),
      csvEscape(r.publicEmail),
      csvEscape(r.publicEmailSourceUrl),
    ].join(",")
  );
  return `${[header, ...lines].join("\n")}\n`;
}

export function printQualityReport(report: QualityReport) {
  console.log("\n=== Build Data Quality Report ===");
  console.log(`Startups: ${report.totalStartups}`);
  console.log(`Founders: ${report.totalFounders}`);
  console.log(`Founders with education: ${report.foundersWithEducation}`);
  console.log(
    `Founders with past companies: ${report.foundersWithPastCompanies}`
  );
  console.log(
    `Founders with a public email: ${report.foundersWithPublicEmail}`
  );

  console.log("\nSector distribution:");
  for (const [sector, count] of Object.entries(
    report.sectorDistribution
  ).sort((a, b) => b[1] - a[1])) {
    console.log(`  - ${sector}: ${count}`);
  }

  console.log("\nCity distribution:");
  for (const [city, count] of Object.entries(report.cityDistribution).sort(
    (a, b) => b[1] - a[1]
  )) {
    console.log(`  - ${city}: ${count}`);
  }

  if (report.warnings.length > 0) {
    console.log(`\nWarnings (${report.warnings.length}):`);
    for (const w of report.warnings) {
      console.log(`  ! ${w}`);
    }
  } else {
    console.log("\nWarnings: 0");
  }
}

async function main() {
  const inputPath = path.resolve(
    process.cwd(),
    "data/private/startups_merged.xlsx"
  );
  if (!fs.existsSync(inputPath)) {
    console.error(`Input workbook not found at ${inputPath}`);
    process.exit(1);
  }

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(inputPath);

  const { startups, emailCandidates, report } = buildDataFromWorkbook(workbook);

  const seedJson = JSON.stringify(startups, null, 2);
  if (seedJson.includes("@")) {
    console.error("Refusing to write data/startups.seed.json: contains '@'.");
    process.exit(1);
  }

  const seedPath = path.resolve(process.cwd(), "data/startups.seed.json");
  fs.writeFileSync(seedPath, `${seedJson}\n`, "utf8");

  const csvPath = path.resolve(
    process.cwd(),
    "data/private/email-candidates.csv"
  );
  fs.mkdirSync(path.dirname(csvPath), { recursive: true });
  fs.writeFileSync(csvPath, formatEmailCandidatesCsv(emailCandidates), "utf8");

  printQualityReport(report);
  console.log(`\nWrote ${seedPath}`);
  console.log(`Wrote ${csvPath}`);
}

const isMain =
  typeof process !== "undefined" &&
  Array.isArray(process.argv) &&
  Boolean(process.argv[1]) &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isMain) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
