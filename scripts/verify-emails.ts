// Local-only founder email discovery & SMTP RCPT verification pipeline (NEVER sends DATA)
import crypto from "node:crypto";
import dns from "node:dns";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { pathToFileURL } from "node:url";
import dotenv from "dotenv";
import { EmailStatus, PrismaClient } from "@prisma/client";
import { maskEmail as maskEmailNullable } from "../src/lib/mask";

export type ProviderName = "google" | "microsoft" | "zoho" | "other";
export type VerificationMethod = "public-page" | "pattern";
export type VerificationStatus = "VALID" | "RISKY" | "INVALID" | "UNKNOWN";

export interface CandidateInputRow {
  startupDomain: string;
  founderName: string;
  publicEmail?: string;
  publicEmailSourceUrl?: string;
}

export interface MxRecord {
  exchange: string;
  priority: number;
}

export interface SmtpProbeResult {
  code: number | null;
  message: string;
  timedOut?: boolean;
  errorCode?: string;
}

export interface FounderVerificationResult {
  startupDomain: string;
  founderName: string;
  email: string | null;
  maskedEmail: string;
  status: VerificationStatus;
  method: VerificationMethod;
  provider: ProviderName;
  catchAll: boolean;
  smtpCode: number | null;
  reason: string;
  publicEmailSourceUrl?: string;
}

export interface ProviderSummary {
  total: number;
  VALID: number;
  RISKY: number;
  INVALID: number;
  UNKNOWN: number;
  unknownSharePct: number;
}

export interface MaskedReportJson {
  generatedAt: string;
  totalFounders: number;
  counts: Record<VerificationStatus, number>;
  percentages: Record<VerificationStatus, number>;
  byMethod: {
    publicPage: number;
    pattern: number;
  };
  catchAllDomains: number;
  byProvider: Record<ProviderName, ProviderSummary>;
  results: Array<{
    startupDomain: string;
    founderName: string;
    maskedEmail: string;
    status: VerificationStatus;
    method: VerificationMethod;
    provider: ProviderName;
    catchAll: boolean;
  }>;
}

export interface PipelineDeps {
  heloHost: string;
  mailFrom: string;
  dryRun?: boolean;
  maxFounders?: number;
  smtpPort?: number;
  smtpHostOverride?: string;
  timeoutMs?: number;
  domainDelayMs?: number;
  resolveMx?: (domain: string) => Promise<MxRecord[]>;
  smtpProbe?: (params: {
    host: string;
    port: number;
    heloHost: string;
    mailFrom: string;
    rcptTo: string;
    timeoutMs: number;
  }) => Promise<SmtpProbeResult>;
}

const DEFAULT_MAX_FOUNDERS = 50;
const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_DOMAIN_DELAY_MS = 3_000;
const MAX_CANDIDATES_PER_FOUNDER = 4;

const STATUS_RANK: Record<VerificationStatus, number> = {
  VALID: 4,
  RISKY: 3,
  UNKNOWN: 2,
  INVALID: 1,
};

function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      fields.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  fields.push(current.trim());
  return fields;
}

export function parseCsv(text: string): CandidateInputRow[] {
  const lines = text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) return [];

  const header = parseCsvLine(lines[0]);
  const idxDomain = header.indexOf("startupDomain");
  const idxName = header.indexOf("founderName");
  const idxPublicEmail = header.indexOf("publicEmail");
  const idxSourceUrl = header.indexOf("publicEmailSourceUrl");

  if (idxDomain === -1 || idxName === -1) {
    throw new Error(
      "CSV must include 'startupDomain' and 'founderName' header columns."
    );
  }

  const rows: CandidateInputRow[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    const startupDomain = (cols[idxDomain] ?? "").trim().toLowerCase();
    const founderName = (cols[idxName] ?? "").trim();
    const publicEmail =
      idxPublicEmail >= 0 ? (cols[idxPublicEmail] ?? "").trim() : "";
    const publicEmailSourceUrl =
      idxSourceUrl >= 0 ? (cols[idxSourceUrl] ?? "").trim() : "";

    if (!startupDomain || !founderName) {
      throw new Error(
        `CSV row ${i + 1} is missing required startupDomain or founderName.`
      );
    }

    if (publicEmail && !publicEmailSourceUrl) {
      throw new Error(
        `CSV row ${i + 1} (${founderName}): publicEmailSourceUrl is required when publicEmail is set.`
      );
    }

    rows.push({
      startupDomain,
      founderName,
      ...(publicEmail ? { publicEmail } : {}),
      ...(publicEmailSourceUrl ? { publicEmailSourceUrl } : {}),
    });
  }

  return rows;
}

export function isValidEmailSyntax(email: string): boolean {
  const trimmed = email.trim();
  if (!trimmed || trimmed.length > 254) return false;
  return /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(
    trimmed
  );
}

function normalizeNameWords(name: string): string[] {
  const ascii = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z\s]/g, " ")
    .toLowerCase()
    .trim();

  if (!ascii) return [];
  return ascii.split(/\s+/).filter(Boolean);
}

export function generateCandidates(
  founderName: string,
  startupDomain: string
): string[] {
  const domain = startupDomain.trim().toLowerCase();
  const words = normalizeNameWords(founderName);
  if (!domain || words.length === 0) return [];

  const first = words[0];
  if (words.length === 1) {
    return [`${first}@${domain}`];
  }

  const last = words[words.length - 1];
  const f = first[0];

  const raw = [
    `${first}@${domain}`,
    `${first}.${last}@${domain}`,
    `${first}${last}@${domain}`,
    `${f}.${last}@${domain}`,
  ];

  return Array.from(new Set(raw)).slice(0, MAX_CANDIDATES_PER_FOUNDER);
}

export function maskEmail(email: string | null | undefined): string {
  return maskEmailNullable(email) ?? "***";
}

export function classifyProvider(mxHosts: string[]): ProviderName {
  const joined = mxHosts.map((h) => h.toLowerCase()).join(" ");
  if (joined.includes("google.com") || joined.includes("googlemail.com")) {
    return "google";
  }
  if (
    joined.includes("outlook.com") ||
    joined.includes("mail.protection.outlook.com") ||
    joined.includes("microsoft.com")
  ) {
    return "microsoft";
  }
  if (
    joined.includes("zoho.com") ||
    joined.includes("zoho.in") ||
    joined.includes("zoho.eu")
  ) {
    return "zoho";
  }
  return "other";
}

export function classifySmtpResponse(
  result: SmtpProbeResult,
  catchAll: boolean
): VerificationStatus {
  if (result.timedOut || result.errorCode || result.code === null) {
    return "UNKNOWN";
  }

  const code = result.code;
  const msgLower = result.message.toLowerCase();

  const isPolicyBlock =
    code === 554 ||
    msgLower.includes("spamhaus") ||
    msgLower.includes("blocklist") ||
    msgLower.includes("blacklist") ||
    msgLower.includes("rbl") ||
    msgLower.includes("blocked") ||
    msgLower.includes("policy");

  if (isPolicyBlock) {
    return "UNKNOWN";
  }

  if (code === 250 || code === 251) {
    return catchAll ? "RISKY" : "VALID";
  }

  if (code >= 400 && code < 500) {
    return "RISKY";
  }

  if (code === 550 || code === 551 || code === 553) {
    return "INVALID";
  }

  return "UNKNOWN";
}

export function smtpRcptProbe(params: {
  host: string;
  port: number;
  heloHost: string;
  mailFrom: string;
  rcptTo: string;
  timeoutMs: number;
}): Promise<SmtpProbeResult> {
  return new Promise((resolve) => {
    const socket = net.createConnection({
      host: params.host,
      port: params.port,
    });

    let settled = false;
    let buffer = "";
    let stage: "greeting" | "ehlo" | "mail" | "rcpt" | "quit" = "greeting";
    let finalResult: SmtpProbeResult = {
      code: null,
      message: "No response",
    };

    const finish = (res: SmtpProbeResult) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(res);
    };

    socket.setTimeout(params.timeoutMs);

    socket.on("timeout", () => {
      finish({
        code: null,
        message: "Connection timed out",
        timedOut: true,
      });
    });

    socket.on("error", (err: NodeJS.ErrnoException) => {
      finish({
        code: null,
        message: err.message,
        errorCode: err.code ?? "SOCKET_ERROR",
      });
    });

    function parseCompleteReplies(chunkText: string) {
      buffer += chunkText;
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";

      const replyLines: string[] = [];
      for (const line of lines) {
        if (!line) continue;
        replyLines.push(line);
        // SMTP final line of a multi-line reply has space after 3 digits
        if (/^\d{3} /.test(line)) {
          const code = Number(line.slice(0, 3));
          const message = replyLines.join(" | ");
          replyLines.length = 0;
          handleReply(code, message);
        }
      }
    }

    function sendCommand(cmd: string) {
      // Safety invariant: this script must NEVER send DATA
      if (/^DATA\b/i.test(cmd.trim())) {
        finish({
          code: null,
          message: "Refused to send DATA command",
          errorCode: "SAFETY_ABORT",
        });
        return;
      }
      socket.write(`${cmd}\r\n`);
    }

    function handleReply(code: number, message: string) {
      if (stage === "greeting") {
        if (code >= 200 && code < 300) {
          stage = "ehlo";
          sendCommand(`EHLO ${params.heloHost}`);
        } else {
          finish({ code, message });
        }
        return;
      }

      if (stage === "ehlo") {
        if (code >= 200 && code < 300) {
          stage = "mail";
          sendCommand(`MAIL FROM:<${params.mailFrom}>`);
        } else {
          finish({ code, message });
        }
        return;
      }

      if (stage === "mail") {
        if (code >= 200 && code < 300) {
          stage = "rcpt";
          sendCommand(`RCPT TO:<${params.rcptTo}>`);
        } else {
          finish({ code, message });
        }
        return;
      }

      if (stage === "rcpt") {
        finalResult = { code, message };
        stage = "quit";
        sendCommand("QUIT");
        // Resolve after sending QUIT
        setTimeout(() => finish(finalResult), 30);
        return;
      }

      if (stage === "quit") {
        finish(finalResult);
      }
    }

    socket.on("data", (data) => {
      parseCompleteReplies(data.toString("utf8"));
    });

    socket.on("close", () => {
      if (!settled) {
        finish(finalResult);
      }
    });
  });
}

export async function testOutboundPort25(
  resolveMxFn: (domain: string) => Promise<MxRecord[]> = dns.promises.resolveMx,
  port = 25,
  timeoutMs = 6000
): Promise<boolean> {
  let mxRecords: MxRecord[];
  try {
    mxRecords = await resolveMxFn("gmail.com");
  } catch {
    return false;
  }

  if (!mxRecords || mxRecords.length === 0) return false;
  const sorted = [...mxRecords].sort((a, b) => a.priority - b.priority);
  const host = sorted[0].exchange;

  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    let settled = false;
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.on("connect", () => {
      socket.write("QUIT\r\n");
      done(true);
    });
    socket.on("timeout", () => done(false));
    socket.on("error", () => done(false));
  });
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((r) => setTimeout(r, ms));
}

export async function runVerificationPipeline(
  rows: CandidateInputRow[],
  deps: PipelineDeps
): Promise<{
  results: FounderVerificationResult[];
  reportJson: MaskedReportJson;
  reportMd: string;
}> {
  const maxFounders = deps.maxFounders ?? DEFAULT_MAX_FOUNDERS;
  const smtpPort = deps.smtpPort ?? 25;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const domainDelayMs = deps.domainDelayMs ?? DEFAULT_DOMAIN_DELAY_MS;
  const resolveMxFn = deps.resolveMx ?? dns.promises.resolveMx;
  const probeFn = deps.smtpProbe ?? smtpRcptProbe;

  const cappedRows = rows.slice(0, maxFounders);

  const mxCache = new Map<string, MxRecord[] | null>();
  const catchAllCache = new Map<string, boolean>();
  const lastDomainTouch = new Map<string, number>();

  async function paceDomain(domain: string) {
    const prev = lastDomainTouch.get(domain) ?? 0;
    const elapsed = Date.now() - prev;
    if (elapsed < domainDelayMs) {
      await sleep(domainDelayMs - elapsed);
    }
    lastDomainTouch.set(domain, Date.now());
  }

  async function getMx(domain: string): Promise<MxRecord[] | null> {
    if (mxCache.has(domain)) return mxCache.get(domain) ?? null;
    try {
      const records = await resolveMxFn(domain);
      const sorted =
        records && records.length > 0
          ? [...records].sort((a, b) => a.priority - b.priority)
          : null;
      mxCache.set(domain, sorted);
      return sorted;
    } catch {
      mxCache.set(domain, null);
      return null;
    }
  }

  const results: FounderVerificationResult[] = [];

  for (const row of cappedRows) {
    const method: VerificationMethod = row.publicEmail
      ? "public-page"
      : "pattern";

    let candidates: string[];
    if (row.publicEmail) {
      if (!isValidEmailSyntax(row.publicEmail)) {
        results.push({
          startupDomain: row.startupDomain,
          founderName: row.founderName,
          email: row.publicEmail,
          maskedEmail: maskEmail(row.publicEmail),
          status: "INVALID",
          method,
          provider: "other",
          catchAll: false,
          smtpCode: null,
          reason: "invalid email syntax",
          publicEmailSourceUrl: row.publicEmailSourceUrl,
        });
        continue;
      }
      candidates = [row.publicEmail.trim().toLowerCase()];
    } else {
      candidates = generateCandidates(row.founderName, row.startupDomain).filter(
        isValidEmailSyntax
      );
      if (candidates.length === 0) {
        results.push({
          startupDomain: row.startupDomain,
          founderName: row.founderName,
          email: null,
          maskedEmail: "***",
          status: "INVALID",
          method,
          provider: "other",
          catchAll: false,
          smtpCode: null,
          reason: "no valid candidate patterns generated",
        });
        continue;
      }
    }

    const mxRecords = await getMx(row.startupDomain);
    if (!mxRecords || mxRecords.length === 0) {
      results.push({
        startupDomain: row.startupDomain,
        founderName: row.founderName,
        email: candidates[0],
        maskedEmail: maskEmail(candidates[0]),
        status: "INVALID",
        method,
        provider: "other",
        catchAll: false,
        smtpCode: null,
        reason: "no MX",
        ...(row.publicEmailSourceUrl
          ? { publicEmailSourceUrl: row.publicEmailSourceUrl }
          : {}),
      });
      continue;
    }

    const provider = classifyProvider(mxRecords.map((m) => m.exchange));
    const targetHost = deps.smtpHostOverride ?? mxRecords[0].exchange;

    if (deps.dryRun) {
      results.push({
        startupDomain: row.startupDomain,
        founderName: row.founderName,
        email: candidates[0],
        maskedEmail: maskEmail(candidates[0]),
        status: "UNKNOWN",
        method,
        provider,
        catchAll: false,
        smtpCode: null,
        reason: "dry-run (MX resolved; SMTP skipped)",
        ...(row.publicEmailSourceUrl
          ? { publicEmailSourceUrl: row.publicEmailSourceUrl }
          : {}),
      });
      continue;
    }

    // Catch-all probe once per domain
    let catchAll: boolean;
    if (catchAllCache.has(row.startupDomain)) {
      catchAll = catchAllCache.get(row.startupDomain) ?? false;
    } else {
      await paceDomain(row.startupDomain);
      const randomLocal = `zz${crypto.randomBytes(5).toString("hex")}`;
      const catchAllRes = await probeFn({
        host: targetHost,
        port: smtpPort,
        heloHost: deps.heloHost,
        mailFrom: deps.mailFrom,
        rcptTo: `${randomLocal}@${row.startupDomain}`,
        timeoutMs,
      });
      catchAll = catchAllRes.code === 250 || catchAllRes.code === 251;
      catchAllCache.set(row.startupDomain, catchAll);
    }

    let bestResult: FounderVerificationResult | null = null;

    for (const candidate of candidates) {
      await paceDomain(row.startupDomain);
      const probe = await probeFn({
        host: targetHost,
        port: smtpPort,
        heloHost: deps.heloHost,
        mailFrom: deps.mailFrom,
        rcptTo: candidate,
        timeoutMs,
      });

      const status = classifySmtpResponse(probe, catchAll);
      const candidateResult: FounderVerificationResult = {
        startupDomain: row.startupDomain,
        founderName: row.founderName,
        email: candidate,
        maskedEmail: maskEmail(candidate),
        status,
        method,
        provider,
        catchAll,
        smtpCode: probe.code,
        reason: probe.message,
        ...(row.publicEmailSourceUrl
          ? { publicEmailSourceUrl: row.publicEmailSourceUrl }
          : {}),
      };

      if (
        !bestResult ||
        STATUS_RANK[candidateResult.status] > STATUS_RANK[bestResult.status]
      ) {
        bestResult = candidateResult;
      }

      if (status === "VALID") {
        break;
      }
    }

    if (bestResult) {
      results.push(bestResult);
    }
  }

  const { reportJson, reportMd } = buildMaskedReport(results);
  return { results, reportJson, reportMd };
}

function pct(part: number, total: number): number {
  if (total === 0) return 0;
  return Math.round((part / total) * 1000) / 10;
}

export function buildMaskedReport(results: FounderVerificationResult[]): {
  reportJson: MaskedReportJson;
  reportMd: string;
} {
  const totalFounders = results.length;
  const counts: Record<VerificationStatus, number> = {
    VALID: 0,
    RISKY: 0,
    INVALID: 0,
    UNKNOWN: 0,
  };

  let publicPage = 0;
  let pattern = 0;
  const catchAllDomainsSet = new Set<string>();

  const byProvider: Record<ProviderName, ProviderSummary> = {
    google: { total: 0, VALID: 0, RISKY: 0, INVALID: 0, UNKNOWN: 0, unknownSharePct: 0 },
    microsoft: { total: 0, VALID: 0, RISKY: 0, INVALID: 0, UNKNOWN: 0, unknownSharePct: 0 },
    zoho: { total: 0, VALID: 0, RISKY: 0, INVALID: 0, UNKNOWN: 0, unknownSharePct: 0 },
    other: { total: 0, VALID: 0, RISKY: 0, INVALID: 0, UNKNOWN: 0, unknownSharePct: 0 },
  };

  for (const r of results) {
    counts[r.status] += 1;
    if (r.method === "public-page") publicPage += 1;
    else pattern += 1;
    if (r.catchAll) catchAllDomainsSet.add(r.startupDomain);

    const p = byProvider[r.provider];
    p.total += 1;
    p[r.status] += 1;
  }

  for (const provider of Object.keys(byProvider) as ProviderName[]) {
    const p = byProvider[provider];
    p.unknownSharePct = pct(p.UNKNOWN, p.total);
  }

  const percentages: Record<VerificationStatus, number> = {
    VALID: pct(counts.VALID, totalFounders),
    RISKY: pct(counts.RISKY, totalFounders),
    INVALID: pct(counts.INVALID, totalFounders),
    UNKNOWN: pct(counts.UNKNOWN, totalFounders),
  };

  const reportJson: MaskedReportJson = {
    generatedAt: new Date().toISOString(),
    totalFounders,
    counts,
    percentages,
    byMethod: { publicPage, pattern },
    catchAllDomains: catchAllDomainsSet.size,
    byProvider,
    results: results.map((r) => ({
      startupDomain: r.startupDomain,
      founderName: r.founderName,
      maskedEmail: r.maskedEmail,
      status: r.status,
      method: r.method,
      provider: r.provider,
      catchAll: r.catchAll,
    })),
  };

  const lines: string[] = [
    "# Email Verification Report (Masked)",
    "",
    `Generated: ${reportJson.generatedAt}`,
    "",
    "## Summary",
    "",
    `- Total founders processed: **${totalFounders}**`,
    `- VALID: **${counts.VALID}** (${percentages.VALID}%)`,
    `- RISKY: **${counts.RISKY}** (${percentages.RISKY}%)`,
    `- INVALID: **${counts.INVALID}** (${percentages.INVALID}%)`,
    `- UNKNOWN: **${counts.UNKNOWN}** (${percentages.UNKNOWN}%)`,
    `- Method breakdown: public-page = **${publicPage}**, pattern = **${pattern}**`,
    `- Catch-all domains detected: **${reportJson.catchAllDomains}**`,
    "",
    "## Breakdown by Provider",
    "",
    "| Provider | Total | VALID | RISKY | INVALID | UNKNOWN | UNKNOWN Share |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: |",
  ];

  for (const provider of ["google", "microsoft", "zoho", "other"] as ProviderName[]) {
    const p = byProvider[provider];
    lines.push(
      `| ${provider} | ${p.total} | ${p.VALID} | ${p.RISKY} | ${p.INVALID} | ${p.UNKNOWN} | ${p.unknownSharePct}% |`
    );
  }

  lines.push(
    "",
    "## Masked Founder Results",
    "",
    "| Startup Domain | Founder | Masked Email | Status | Method | Provider | Catch-All |",
    "| --- | --- | --- | --- | --- | --- | --- |"
  );

  if (reportJson.results.length === 0) {
    lines.push("| _none yet_ | - | - | - | - | - | - |");
  } else {
    for (const r of reportJson.results) {
      lines.push(
        `| ${r.startupDomain} | ${r.founderName} | \`${r.maskedEmail}\` | ${r.status} | ${r.method} | ${r.provider} | ${r.catchAll ? "yes" : "no"} |`
      );
    }
  }

  lines.push(
    "",
    "## Cost per 1,000 founders",
    "",
    "| Metric | Value | Notes |",
    "| --- | --- | --- |",
    "| VPS cost per month | | TODO: check current pricing |",
    "| Founders verified per month | | TODO: check current pricing |",
    "| Paid verifier price per 1,000 | | TODO: check current pricing |",
    "| Paid finder price per 1,000 | | TODO: check current pricing |",
    "",
    "Formula: `Self-hosted cost per 1,000 = (VPS cost per month / Founders verified per month) * 1000` (compare against `Paid finder price per 1,000 + Paid verifier price per 1,000`).",
    ""
  );

  return { reportJson, reportMd: lines.join("\n") };
}

function parseCliArgs(argv: string[]) {
  let dryRun = false;
  let writeDb = false;
  let maxFounders = DEFAULT_MAX_FOUNDERS;
  let inputPath = path.resolve(process.cwd(), "data/private/email-candidates.csv");

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--write-db") {
      writeDb = true;
    } else if (arg === "--max" && argv[i + 1]) {
      const parsed = Number(argv[i + 1]);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        throw new Error("--max must be a positive integer.");
      }
      maxFounders = parsed;
      i++;
    } else if (arg === "--input" && argv[i + 1]) {
      inputPath = path.resolve(process.cwd(), argv[i + 1]);
      i++;
    }
  }

  return { dryRun, writeDb, maxFounders, inputPath };
}

export function computeDbUpdateForFounder(
  existing: { email: string | null; emailMethod: string | null },
  r: FounderVerificationResult
): {
  email?: string;
  emailStatus: EmailStatus;
  emailMethod: string;
} | null {
  // Never overwrite a public-page email with a pattern guess
  if (
    existing.emailMethod === "public-page" &&
    existing.email &&
    r.method !== "public-page"
  ) {
    return null;
  }

  // Store email only when VALID or RISKY; never store INVALID or UNKNOWN guesses
  if ((r.status === "VALID" || r.status === "RISKY") && r.email) {
    return {
      email: r.email,
      emailStatus: r.status as EmailStatus,
      emailMethod: r.method,
    };
  }

  return {
    emailStatus: r.status as EmailStatus,
    emailMethod: r.method,
  };
}

async function writeStatusesToDb(results: FounderVerificationResult[]) {
  const prisma = new PrismaClient();
  let updated = 0;
  let skippedProtected = 0;
  let missing = 0;

  try {
    for (const r of results) {
      const startup = await prisma.startup.findUnique({
        where: { domain: r.startupDomain },
        select: { id: true },
      });
      if (!startup) {
        missing++;
        continue;
      }

      const founder = await prisma.founder.findFirst({
        where: {
          startupId: startup.id,
          name: { equals: r.founderName, mode: "insensitive" },
        },
        select: { id: true, email: true, emailMethod: true },
      });

      if (!founder) {
        missing++;
        continue;
      }

      const updateData = computeDbUpdateForFounder(founder, r);
      if (!updateData) {
        skippedProtected++;
        continue;
      }

      await prisma.founder.update({
        where: { id: founder.id },
        data: updateData,
      });
      updated++;
    }
  } finally {
    await prisma.$disconnect();
  }

  console.log(
    `DB status update complete: updated=${updated}, protectedPublicEmail=${skippedProtected}, notFound=${missing}`
  );
}

async function main() {
  dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });
  dotenv.config({ path: path.resolve(process.cwd(), ".env") });

  console.warn(
    "WARNING: Only run this on a small sample. Mass probing can get your IP blocklisted."
  );

  const { dryRun, writeDb, maxFounders, inputPath } = parseCliArgs(
    process.argv.slice(2)
  );

  const heloHost = process.env.VERIFY_HELO_HOST?.trim() ?? "";
  const mailFrom = process.env.VERIFY_MAIL_FROM?.trim() ?? "";

  if (!dryRun && (!heloHost || !mailFrom)) {
    console.error(
      "Missing VERIFY_HELO_HOST or VERIFY_MAIL_FROM in environment (.env / .env.local). Add both before running SMTP verification."
    );
    process.exit(1);
  }

  if (!fs.existsSync(inputPath)) {
    console.error(
      `Input CSV not found at ${inputPath}. Copy data/private/email-candidates.example.csv to data/private/email-candidates.csv to run locally.`
    );
    process.exit(1);
  }

  if (!dryRun) {
    const port25Open = await testOutboundPort25();
    if (!port25Open) {
      console.error(
        "Outbound port 25 is blocked on this network. Run this on a VPS or network that allows it, or use --dry-run"
      );
      process.exit(2);
    }
  }

  const csvText = fs.readFileSync(inputPath, "utf8");
  const rows = parseCsv(csvText);

  const { results, reportJson, reportMd } = await runVerificationPipeline(rows, {
    heloHost: heloHost || "dry-run.local",
    mailFrom: mailFrom || "probe@dry-run.local",
    dryRun,
    maxFounders,
  });

  const privateOutPath = path.resolve(
    process.cwd(),
    "data/private/verification-results.json"
  );
  fs.mkdirSync(path.dirname(privateOutPath), { recursive: true });
  fs.writeFileSync(privateOutPath, JSON.stringify(results, null, 2), "utf8");

  const reportJsonPath = path.resolve(
    process.cwd(),
    "data/email-verification-report.json"
  );
  const reportMdPath = path.resolve(
    process.cwd(),
    "data/email-verification-report.md"
  );
  fs.writeFileSync(reportJsonPath, JSON.stringify(reportJson, null, 2), "utf8");
  fs.writeFileSync(reportMdPath, reportMd, "utf8");

  console.log(
    `Processed ${reportJson.totalFounders} founders: VALID=${reportJson.counts.VALID}, RISKY=${reportJson.counts.RISKY}, INVALID=${reportJson.counts.INVALID}, UNKNOWN=${reportJson.counts.UNKNOWN}`
  );
  console.log(`Private full results: ${privateOutPath}`);
  console.log(`Committed masked reports: ${reportJsonPath}, ${reportMdPath}`);

  if (writeDb) {
    await writeStatusesToDb(results);
  }
}

const isMain =
  typeof process !== "undefined" &&
  Array.isArray(process.argv) &&
  Boolean(process.argv[1]) &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isMain) {
  main().catch((err) => {
    console.error("Verification script failed:", err);
    process.exit(1);
  });
}
