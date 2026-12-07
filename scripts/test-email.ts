// Tests deterministic email templates, draft validation, and test-send recipient safety
import {
  buildEmail,
  countWords,
  validateDraft,
  type EmailIntent,
} from "../src/lib/email-template";
import { maskEmail } from "../src/lib/mask";
import {
  executeSendTest,
  resetEtherealCacheForTesting,
  type SendTestOutreach,
} from "../src/lib/send-test";
import nodemailer, { type TestAccount } from "nodemailer";

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`ASSERTION FAILED: ${message}`);
    process.exit(1);
  }
}

const userA = {
  id: "user-1",
  name: "Aarav Mehta",
  education: ["IIT Madras"],
  pastCompanies: ["Razorpay"],
  skills: ["React", "Node.js", "PostgreSQL", "Docker", "AWS"],
};

const SKILL_LINE_PREFIXES = [
  "I mostly build with ",
  "I primarily work with ",
  "My core skills include ",
] as const;

function isSkillsLine(text: string): boolean {
  return SKILL_LINE_PREFIXES.some((prefix) => text.startsWith(prefix));
}

const founder1 = {
  id: "founder-1",
  name: "Siddharth Iyer",
};

const founder2 = {
  id: "founder-2",
  name: "Ananya Rao",
};

const startup1 = {
  name: "Acme Fintech",
  sector: "fintech",
};

const startup2 = {
  name: "Beta DevTools",
  sector: "devtools",
};

const reasons = [
  "Both studied at IIT Madras",
  "Both worked at Razorpay",
  "Both based in Bengaluru",
];

// 1 & 2: Every fact traces to reasons/profile, <120 words, passes validateDraft
for (const intent of ["chat", "roles", "advice"] as EmailIntent[]) {
  const res = buildEmail({
    user: userA,
    founder: founder1,
    startup: startup1,
    reasons,
    intent,
  });

  assert(!res.error, `Unexpected error for intent ${intent}`);
  if (res.error || !res.body || !res.subject || !res.factsUsed) continue;

  const skillFacts = res.factsUsed.filter(isSkillsLine);
  assert(
    skillFacts.length === 1,
    `Expected exactly 1 skills line in factsUsed for ${intent}, got ${skillFacts.length}`
  );
  const skillFact = skillFacts[0];
  assert(
    res.body.includes(skillFact),
    `Expected body to include skills line "${skillFact}"`
  );
  assert(
    skillFact.includes("React") &&
      skillFact.includes("Node.js") &&
      skillFact.includes("PostgreSQL"),
    `Expected top 3 skills in "${skillFact}"`
  );
  assert(
    !res.body.includes("Docker") &&
      !res.body.includes("AWS") &&
      !skillFact.includes("Docker") &&
      !skillFact.includes("AWS"),
    `Expected at most 3 skills, found 4th/5th skill in draft for ${intent}`
  );

  for (const used of res.factsUsed) {
    assert(
      reasons.includes(used) || used === skillFact,
      `factsUsed entry "${used}" not found in input reasons or skills line`
    );
  }

  const words = countWords(res.body);
  assert(words < 120, `Draft for ${intent} exceeded 120 words: ${words}`);
  const problems = validateDraft(res.body);
  assert(
    problems.length === 0,
    `validateDraft returned problems for ${intent}: ${problems.join(", ")}`
  );
  assert(!res.body.includes("@") && !res.subject.includes("@"), "Draft contains '@'");
  assert(
    !res.body.includes("secret-founder@example.test"),
    "Draft contains founder email"
  );
}

// 3: Same inputs -> same draft; different founders -> different phrasing sometimes
const firstRun = buildEmail({
  user: userA,
  founder: founder1,
  startup: startup1,
  reasons,
  intent: "chat",
});
const secondRun = buildEmail({
  user: userA,
  founder: founder1,
  startup: startup1,
  reasons,
  intent: "chat",
});
assert(
  firstRun.subject === secondRun.subject && firstRun.body === secondRun.body,
  "Same inputs did not produce identical deterministic draft"
);

const founderVariants = new Set<string>();
for (let i = 0; i < 6; i++) {
  const variantRes = buildEmail({
    user: userA,
    founder: { id: `founder-variant-${i}`, name: "Riya Sen" },
    startup: startup2,
    reasons: ["Both studied at IIT Madras"],
    intent: "chat",
  });
  if (variantRes.body) {
    founderVariants.add(variantRes.body);
  }
}
assert(
  founderVariants.size > 1,
  "Expected different founders to produce varied phrasing across hashes"
);

// 4: User with no company or college still gets valid draft with no empty-fact sentences
const minimalUserDraft = buildEmail({
  user: {
    id: "user-minimal",
    name: "Kiran Patel",
    education: [],
    pastCompanies: [],
  },
  founder: founder2,
  startup: startup2,
  reasons: ["You're interested in devtools, and Beta DevTools is a devtools startup"],
  intent: "advice",
});
assert(!("error" in minimalUserDraft && minimalUserDraft.error), "Minimal user failed");
if (minimalUserDraft.body) {
  assert(
    validateDraft(minimalUserDraft.body).length === 0,
    "Minimal user draft failed validateDraft"
  );
  assert(
    countWords(minimalUserDraft.body) < 120,
    "Minimal user draft exceeded 120 words"
  );
  assert(
    !/studied at\s*[.,;]|worked at\s*[.,;]/i.test(minimalUserDraft.body),
    "Minimal user draft had empty-fact sentence"
  );
  assert(
    !SKILL_LINE_PREFIXES.some((prefix) => minimalUserDraft.body!.includes(prefix)),
    "Minimal user without skills should not include a skills line"
  );
  assert(
    !(minimalUserDraft.factsUsed ?? []).some(isSkillsLine),
    "Minimal user without skills should not include a skills line in factsUsed"
  );
}

// 4b: Skills line only appears when user has skills, caps at 3 in order, uses 3 variants, and drops first if >= 120 words
{
  const noSkillsWithSkillReason = buildEmail({
    user: {
      id: "user-no-skills",
      name: "Meera Nair",
      education: ["NIT Trichy"],
      pastCompanies: [],
      skills: [],
    },
    founder: founder1,
    startup: startup1,
    reasons: ["Both based in Bengaluru"],
    intent: "chat",
  });
  assert(!noSkillsWithSkillReason.error, "No-skills user failed");
  assert(
    !SKILL_LINE_PREFIXES.some((p) => noSkillsWithSkillReason.body?.includes(p)),
    "User with empty skills array should not get a skills line"
  );
  assert(
    !(noSkillsWithSkillReason.factsUsed ?? []).some(isSkillsLine),
    "User with empty skills array should not get a skills line in factsUsed"
  );

  const oneSkill = buildEmail({
    user: {
      id: "user-1-skill",
      name: "Meera Nair",
      education: [],
      pastCompanies: [],
      skills: ["TypeScript"],
    },
    founder: founder1,
    startup: startup1,
    reasons: [],
    intent: "chat",
  });
  assert(
    oneSkill.body?.includes("TypeScript.") ?? false,
    "Expected single skill formatted cleanly"
  );

  const twoSkills = buildEmail({
    user: {
      id: "user-2-skills",
      name: "Meera Nair",
      education: [],
      pastCompanies: [],
      skills: ["TypeScript", "GraphQL"],
    },
    founder: founder1,
    startup: startup1,
    reasons: [],
    intent: "chat",
  });
  assert(
    twoSkills.body?.includes("TypeScript and GraphQL.") ?? false,
    "Expected two skills joined with 'and'"
  );

  const seenSkillPhrasings = new Set<string>();
  for (let i = 0; i < 12; i++) {
    const res = buildEmail({
      user: userA,
      founder: { id: `skill-variant-${i}`, name: "Riya Sen" },
      startup: startup2,
      reasons: [],
      intent: "chat",
    });
    const usedSkill = (res.factsUsed ?? []).find(isSkillsLine);
    assert(Boolean(usedSkill), `Expected skills line in factsUsed for variant ${i}`);
    if (usedSkill) {
      const prefix = SKILL_LINE_PREFIXES.find((p) => usedSkill.startsWith(p));
      if (prefix) seenSkillPhrasings.add(prefix);
    }
  }
  assert(
    seenSkillPhrasings.size === 3,
    `Expected all 3 skills phrasing variants across hashes, saw ${seenSkillPhrasings.size}`
  );

  // Word-limit test: long reasons + edu + companies push draft over 120 words ONLY when skills line is present
  const longUser = {
    id: "user-long",
    name: "Vikramaditya Subramanian",
    education: [
      "Indian Institute of Technology Madras Department of Computer Science",
      "Stanford Graduate School of Business Management",
    ],
    pastCompanies: [
      "Amazon Web Services Cloud Infrastructure",
      "Microsoft Research Systems Engineering",
    ],
    skills: [
      "Distributed Systems Architecture",
      "Large Language Models",
      "Kubernetes Infrastructure",
    ],
  };
  const longReasons = [
    "Both studied at Indian Institute of Technology Madras Department of Computer Science and Stanford Graduate School of Business Management",
    "Both worked at Amazon Web Services Cloud Infrastructure and Microsoft Research Systems Engineering",
  ];
  const longStartup = {
    name: "Enterprise Cloud Infrastructure Systems",
    sector: "enterprise developer infrastructure",
  };
  const baseWithoutSkills = buildEmail({
    user: { ...longUser, skills: [] },
    founder: { id: "founder-long", name: "Siddharth Iyer" },
    startup: longStartup,
    reasons: longReasons,
    intent: "roles",
  });
  const withLongSkills = buildEmail({
    user: longUser,
    founder: { id: "founder-long", name: "Siddharth Iyer" },
    startup: longStartup,
    reasons: longReasons,
    intent: "roles",
  });
  assert(
    Boolean(baseWithoutSkills.body && withLongSkills.body),
    "Long draft failed to build"
  );
  assert(
    countWords(baseWithoutSkills.body!) < 120,
    `Expected base long draft to be <120 words, got ${countWords(baseWithoutSkills.body!)}`
  );
  assert(
    countWords(withLongSkills.body!) < 120,
    `Expected long draft with skills to stay <120 words, got ${countWords(withLongSkills.body!)}`
  );
  assert(
    !SKILL_LINE_PREFIXES.some((p) => withLongSkills.body!.includes(p)) &&
      !(withLongSkills.factsUsed ?? []).some(isSkillsLine),
    "Expected skills line to be dropped first when adding it pushes draft >= 120 words"
  );
  assert(
    (withLongSkills.factsUsed ?? []).length === 2,
    "Expected original 2 reasons to remain in factsUsed when skills line is dropped"
  );
}

// 5: User with no name returns error value
const noNameDraft = buildEmail({
  user: { id: "u-noname", name: "", education: [], pastCompanies: [] },
  founder: founder1,
  startup: startup1,
  reasons,
  intent: "chat",
});
assert(Boolean(noNameDraft.error), "Expected error when user has no name");

// 6: validateDraft catches "[your ask]" and "{name}"
const bracketProblems = validateDraft("Hi there, I wanted to ask [your ask].");
assert(
  bracketProblems.length > 0,
  "validateDraft did not catch '[your ask]'"
);
const braceProblems = validateDraft("Hi {name}, quick question.");
assert(
  braceProblems.length > 0,
  "validateDraft did not catch '{name}'"
);
const emptyProblems = validateDraft("   ");
assert(emptyProblems.length > 0, "validateDraft did not catch empty body");

// 7: Zero-config send route: never returns 503, falls back to jsonTransport if Ethereal is unreachable,
// caches Ethereal account when available, and locks recipient to AppUser.email
async function testSendRoutePath() {
  const outreachRow: SendTestOutreach = {
    id: "outreach-1",
    subject: "Quick 15-min chat?",
    body: firstRun.body!,
    status: "DRAFTED",
    sentAt: null,
    repliedAt: null,
    founderName: founder1.name,
  };

  let updatedStatus: string | null = null;
  let updatedCount = 0;

  // 7a. No SMTP env vars + unreachable Ethereal -> falls back to jsonTransport (simulated, never 503)
  resetEtherealCacheForTesting();
  const simulatedRes = await executeSendTest(
    {
      id: "user-1",
      email: "real-user@example.test",
      testSendCount: 0,
      testSendDate: null,
    },
    {
      outreachId: "outreach-1",
      to: "attacker-override@evil.test",
    },
    {
      findOutreach: async () => outreachRow,
      recordSendSuccess: async ({ newTestSendCount, outreachUpdate }) => {
        updatedCount = newTestSendCount;
        updatedStatus = outreachUpdate?.status ?? null;
      },
    },
    {
      env: {},
      createTestAccount: async () => {
        throw new Error("Ethereal offline");
      },
    }
  );

  assert(
    simulatedRes.status === 200,
    `Expected status 200 (never 503), got ${simulatedRes.status}`
  );
  assert(simulatedRes.body.ok === true, "Expected { ok: true }");
  assert(
    simulatedRes.body.mode === "simulated",
    `Expected mode "simulated", got ${String(simulatedRes.body.mode)}`
  );
  assert(
    simulatedRes.body.previewUrl === undefined,
    "Expected no previewUrl in simulated mode"
  );
  assert(updatedCount === 1, `Expected testSendCount 1, got ${updatedCount}`);
  assert(updatedStatus === "SENT", `Expected status SENT, got ${updatedStatus}`);

  const serialized = JSON.parse(simulatedRes.transportInfo?.message ?? "{}") as {
    to?: Array<{ address: string }>;
    subject?: string;
    text?: string;
  };
  const recipients = (serialized.to ?? []).map((t) => t.address);
  assert(
    recipients.length === 1 && recipients[0] === "real-user@example.test",
    `Expected recipient real-user@example.test, got ${JSON.stringify(recipients)}`
  );
  assert(
    !recipients.includes("attacker-override@evil.test"),
    "Request body 'to' overrode AppUser.email!"
  );
  assert(
    Boolean(serialized.subject?.startsWith("[TEST - not sent to founder] ")),
    "Missing test subject prefix"
  );
  assert(
    Boolean(serialized.text?.includes(`It was not sent to ${founder1.name}.`)),
    "Missing test footer"
  );

  // 7b. No SMTP env vars + working Ethereal -> preview mode with cached account + locked recipient
  resetEtherealCacheForTesting();
  let createCalls = 0;
  let capturedPreviewRecipient = "";
  const fakeAccount: TestAccount = {
    user: "ethereal-user@ethereal.email",
    pass: "ethereal-pass",
    smtp: { host: "smtp.ethereal.email", port: 587, secure: false },
    imap: { host: "imap.ethereal.email", port: 993, secure: true },
    pop3: { host: "pop3.ethereal.email", port: 995, secure: true },
    web: "https://ethereal.email",
  };

  for (let call = 0; call < 2; call++) {
    const previewRes = await executeSendTest(
      {
        id: "user-1",
        email: "real-user@example.test",
        testSendCount: call,
        testSendDate: new Date().toISOString().slice(0, 10),
      },
      {
        outreachId: "outreach-1",
        to: "attacker-override@evil.test",
      },
      {
        findOutreach: async () => outreachRow,
        recordSendSuccess: async () => {},
      },
      {
        env: {},
        createTestAccount: async () => {
          createCalls++;
          return fakeAccount;
        },
        createEtherealTransport: () => {
          const t = nodemailer.createTransport({ jsonTransport: true });
          const origSend = t.sendMail.bind(t);
          t.sendMail = (async (mail: Parameters<typeof origSend>[0]) => {
            capturedPreviewRecipient = String(mail.to ?? "");
            return origSend(mail);
          }) as typeof t.sendMail;
          return t;
        },
        getTestMessageUrl: () => "https://ethereal.email/message/test-preview-123",
      }
    );

    assert(previewRes.status === 200, `Expected 200 in preview mode, got ${previewRes.status}`);
    assert(previewRes.body.mode === "preview", `Expected mode "preview"`);
    assert(
      previewRes.body.previewUrl === "https://ethereal.email/message/test-preview-123",
      "Expected previewUrl in preview mode"
    );
    assert(
      capturedPreviewRecipient === "real-user@example.test",
      `Preview recipient was not locked to AppUser.email: ${capturedPreviewRecipient}`
    );
  }

  assert(
    createCalls === 1,
    `Expected Ethereal account to be cached (1 create call), got ${createCalls}`
  );
  resetEtherealCacheForTesting();

  // 8. Email masking & unmasked founder email regex check
  assert(
    maskEmail("aarav@company.com") === "a***@company.com",
    "maskEmail failed for aarav@company.com"
  );
  assert(maskEmail(null) === null, "maskEmail(null) should return null");
  assert(maskEmail("invalid") === null, "maskEmail('invalid') should return null");

  const mockFounderApiPayload = JSON.stringify({
    founder: {
      emailMasked: maskEmail("secret-founder@example.test"),
      emailStatus: "VALID",
      emailMethod: "public-page",
    },
  });
  const unmaskedEmails = (
    mockFounderApiPayload.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) ?? []
  ).filter((addr) => !/^[A-Za-z0-9]\*\*\*@/.test(addr));
  assert(
    unmaskedEmails.length === 0,
    `Found unmasked email in payload: ${JSON.stringify(unmaskedEmails)}`
  );
}

testSendRoutePath()
  .then(() => {
    console.log("All 7 email template & send-test assertions passed.");
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
