// Deterministic plain-text outreach email builder and draft validator (no LLM, verified facts only)

export const EMAIL_INTENTS = ["chat", "roles", "advice"] as const;
export type EmailIntent = (typeof EMAIL_INTENTS)[number];

export interface EmailTemplateUser {
  id?: string;
  name?: string | null;
  education: string[];
  pastCompanies: string[];
  skills?: string[];
}

export interface EmailTemplateFounder {
  id?: string;
  name: string;
}

export interface EmailTemplateStartup {
  name: string;
  sector: string;
}

export interface BuildEmailInput {
  user: EmailTemplateUser;
  founder: EmailTemplateFounder;
  startup: EmailTemplateStartup;
  reasons: string[];
  intent: EmailIntent;
}

export type BuildEmailResult =
  | {
      subject: string;
      body: string;
      factsUsed: string[];
      error?: undefined;
    }
  | {
      error: string;
      subject?: undefined;
      body?: undefined;
      factsUsed?: undefined;
    };

export function isEmailIntent(value: unknown): value is EmailIntent {
  return (
    typeof value === "string" && EMAIL_INTENTS.includes(value as EmailIntent)
  );
}

function hashString(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function pickVariant<T>(variants: readonly [T, T, T], seed: number, slot: number): T {
  const idx = (seed + slot * 7) % 3;
  return variants[idx];
}

function reasonToClause(
  reason: string,
  startup: EmailTemplateStartup
): string {
  const trimmed = reason.trim().replace(/\.$/, "");

  if (trimmed.startsWith("Both studied at ")) {
    return `we both studied at ${trimmed.slice("Both studied at ".length)}`;
  }
  if (trimmed.startsWith("Both worked at ")) {
    return `we both worked at ${trimmed.slice("Both worked at ".length)}`;
  }
  if (trimmed.startsWith("Both based in ")) {
    return `we are both based in ${trimmed.slice("Both based in ".length)}`;
  }
  if (trimmed.startsWith("Shared skills: ")) {
    return `we both work with ${trimmed.slice("Shared skills: ".length)}`;
  }
  if (trimmed.startsWith("You're interested in ")) {
    return `${startup.name} is building in ${startup.sector}`;
  }

  return trimmed.charAt(0).toLowerCase() + trimmed.slice(1);
}

function buildOpeningLine(
  topReasons: string[],
  startup: EmailTemplateStartup,
  seed: number
): string {
  if (topReasons.length === 0) {
    return pickVariant(
      [
        `I came across ${startup.name}'s work in ${startup.sector}.`,
        `I saw that ${startup.name} is building in ${startup.sector}.`,
        `I noticed ${startup.name} is focused on ${startup.sector}.`,
      ],
      seed,
      1
    );
  }

  const clause1 = reasonToClause(topReasons[0], startup);

  if (topReasons.length === 1) {
    return pickVariant(
      [
        `I noticed ${clause1}.`,
        `I saw that ${clause1}.`,
        `I came across your profile and noticed ${clause1}.`,
      ],
      seed,
      1
    );
  }

  const clause2 = reasonToClause(topReasons[1], startup);
  return pickVariant(
    [
      `I noticed ${clause1}, and ${clause2}.`,
      `I saw that ${clause1} and ${clause2}.`,
      `I came across your profile and saw ${clause1}, and ${clause2}.`,
    ],
    seed,
    1
  );
}

function getTopSkills(skills?: string[]): string[] {
  if (!Array.isArray(skills) || skills.length === 0) return [];
  const seen = new Set<string>();
  const top: string[] = [];

  for (const raw of skills) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    top.push(trimmed);
    if (top.length >= 3) break;
  }

  return top;
}

function formatSkillList(skills: string[]): string {
  if (skills.length === 0) return "";
  if (skills.length === 1) return skills[0];
  if (skills.length === 2) return `${skills[0]} and ${skills[1]}`;
  return `${skills.slice(0, -1).join(", ")} and ${skills[skills.length - 1]}`;
}

function buildSkillsLine(skills: string[], seed: number): string {
  const list = formatSkillList(skills);
  if (!list) return "";
  return pickVariant(
    [
      `I mostly build with ${list}.`,
      `I primarily work with ${list}.`,
      `My core skills include ${list}.`,
    ],
    seed,
    7
  );
}

function buildIntroLine(user: EmailTemplateUser, name: string, seed: number): string {
  const edu =
    user.education.length > 0
      ? user.education
          .map((e) => e.trim())
          .filter(Boolean)
          .slice(0, 2)
          .join(" and ")
      : "";
  const companies =
    user.pastCompanies.length > 0
      ? user.pastCompanies
          .map((c) => c.trim())
          .filter(Boolean)
          .slice(0, 2)
          .join(" and ")
      : "";

  if (edu && companies) {
    return pickVariant(
      [
        `I'm ${name}; I studied at ${edu} and previously worked at ${companies}.`,
        `My name is ${name}. I studied at ${edu} and worked at ${companies}.`,
        `I'm ${name}, who studied at ${edu} and previously worked at ${companies}.`,
      ],
      seed,
      2
    );
  }

  if (edu) {
    return pickVariant(
      [
        `I'm ${name}, and I studied at ${edu}.`,
        `My name is ${name}, and I studied at ${edu}.`,
        `I'm ${name} (studied at ${edu}).`,
      ],
      seed,
      2
    );
  }

  if (companies) {
    return pickVariant(
      [
        `I'm ${name}, and I previously worked at ${companies}.`,
        `My name is ${name}, and I worked at ${companies}.`,
        `I'm ${name}; I previously worked at ${companies}.`,
      ],
      seed,
      2
    );
  }

  return pickVariant(
    [
      `I'm ${name}.`,
      `My name is ${name}.`,
      `This is ${name} reaching out briefly.`,
    ],
    seed,
    2
  );
}

function buildAskLine(
  intent: EmailIntent,
  startup: EmailTemplateStartup,
  seed: number
): string {
  switch (intent) {
    case "chat":
      return pickVariant(
        [
          "Would you be open to a brief 15-minute chat sometime next week?",
          "If you have 15 minutes over the next couple of weeks, I would appreciate a quick chat.",
          "Would you have 15 minutes for a quick call to connect?",
        ],
        seed,
        3
      );
    case "roles":
      return pickVariant(
        [
          `I'm reaching out to ask if ${startup.name} is considering candidates for internships or early-career roles.`,
          `Are you currently open to internships or full-time roles at ${startup.name}?`,
          `I wanted to ask if there are any open internships or roles on the team at ${startup.name}.`,
        ],
        seed,
        3
      );
    case "advice":
      return pickVariant(
        [
          `I'm exploring work in ${startup.sector} and would value any brief advice you could share.`,
          `If you have a few minutes, I would appreciate your advice on working in ${startup.sector}.`,
          `I would be grateful for any quick advice as I explore opportunities in ${startup.sector}.`,
        ],
        seed,
        3
      );
  }
}

function buildSubject(
  intent: EmailIntent,
  name: string,
  startup: EmailTemplateStartup,
  seed: number
): string {
  switch (intent) {
    case "chat":
      return pickVariant(
        [
          `Quick 15-min chat? - ${name}`,
          `Connecting briefly - ${startup.name}`,
          `Quick intro (${name})`,
        ],
        seed,
        4
      );
    case "roles":
      return pickVariant(
        [
          `Roles at ${startup.name} - ${name}`,
          `Question on roles at ${startup.name}`,
          `Reaching out regarding roles at ${startup.name}`,
        ],
        seed,
        4
      );
    case "advice":
      return pickVariant(
        [
          `Quick question on ${startup.sector} - ${name}`,
          `Seeking brief advice - ${name}`,
          `Quick intro from ${name}`,
        ],
        seed,
        4
      );
  }
}

export function buildEmail(input: BuildEmailInput): BuildEmailResult {
  const userName = input.user.name?.trim() ?? "";
  if (!userName) {
    return {
      error: "Please add your name to your profile before generating a draft.",
    };
  }

  const seedInput = `${input.user.id ?? userName}:${input.founder.id ?? input.founder.name}`;
  const seed = hashString(seedInput);

  const founderFirst =
    input.founder.name.trim().split(/\s+/)[0] || "there";

  const greeting = pickVariant(
    [`Hi ${founderFirst},`, `Hello ${founderFirst},`, `Hey ${founderFirst},`],
    seed,
    0
  );

  let reasonFacts = input.reasons
    .map((r) => r.trim())
    .filter(Boolean)
    .slice(0, 2);

  const topSkills = getTopSkills(input.user.skills);
  let skillsLine = buildSkillsLine(topSkills, seed);

  const introLine = buildIntroLine(input.user, userName, seed);
  const askLine = buildAskLine(input.intent, input.startup, seed);
  const closeLine = pickVariant(
    [
      "Thanks for your time, and no worries if your schedule is packed.",
      "Thank you for reading, and no pressure if now isn't a good time.",
      "Appreciate your time either way.",
    ],
    seed,
    5
  );
  const signOff = pickVariant(
    [`Best,\n${userName}`, `Regards,\n${userName}`, `Thanks,\n${userName}`],
    seed,
    6
  );

  const composeBody = (
    reasonsForBody: string[],
    skillsForBody: string,
    introForBody: string
  ) => {
    const openingLine = buildOpeningLine(reasonsForBody, input.startup, seed);
    const introParagraph = skillsForBody
      ? `${openingLine} ${introForBody} ${skillsForBody}`
      : `${openingLine} ${introForBody}`;

    return [
      greeting,
      "",
      introParagraph,
      "",
      askLine,
      "",
      closeLine,
      "",
      signOff,
    ].join("\n");
  };

  let body = composeBody(reasonFacts, skillsLine, introLine);

  // Enforce <120 words: drop the skills line first if over
  if (countWords(body) >= 120 && skillsLine) {
    skillsLine = "";
    body = composeBody(reasonFacts, skillsLine, introLine);
  }

  while (countWords(body) >= 120 && reasonFacts.length > 0) {
    reasonFacts = reasonFacts.slice(0, -1);
    body = composeBody(reasonFacts, skillsLine, introLine);
  }

  if (countWords(body) >= 120) {
    const shortIntro = buildIntroLine(
      { ...input.user, education: [], pastCompanies: [] },
      userName,
      seed
    );
    body = composeBody(reasonFacts, skillsLine, shortIntro);
  }

  const factsUsed = skillsLine ? [...reasonFacts, skillsLine] : [...reasonFacts];
  const subject = buildSubject(input.intent, userName, input.startup, seed);

  return {
    subject,
    body,
    factsUsed,
  };
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export function validateDraft(body: string): string[] {
  const problems: string[] = [];
  const trimmed = body.trim();

  if (!trimmed) {
    problems.push("Draft body cannot be empty.");
    return problems;
  }

  if (/\[[^\]\n]{1,60}\]|\{[^\}\n]{1,60}\}/.test(trimmed)) {
    problems.push(
      "Draft contains unresolved placeholders like [...] or {...}. Please replace or remove them."
    );
  }

  const words = countWords(trimmed);
  if (words > 200) {
    problems.push(`Draft is over 200 words (${words} words).`);
  }

  return problems;
}
