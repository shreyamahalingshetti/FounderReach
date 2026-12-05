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
};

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

  for (const used of res.factsUsed) {
    assert(
      reasons.includes(used),
      `factsUsed entry "${used}" not found in input reasons`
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
