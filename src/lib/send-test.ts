// Shared test-send execution using nodemailer (SMTP -> Ethereal preview -> jsonTransport fallback)
import nodemailer, { type TestAccount, type Transporter } from "nodemailer";
import { type OutreachStatus } from "@prisma/client";
import { validateDraft } from "./email-template";
import { buildStatusTransitionData, canTransitionStatus } from "./outreach";

export const MAX_TEST_SENDS_PER_DAY = 5;
export const TEST_SUBJECT_PREFIX = "[TEST - not sent to founder] ";

export type SendTestMode = "smtp" | "preview" | "simulated";

export interface SendTestUser {
  id: string;
  email: string | null;
  testSendCount: number;
  testSendDate: string | null;
}

export interface SendTestOutreach {
  id: string;
  subject: string;
  body: string;
  status: OutreachStatus;
  sentAt: Date | null;
  repliedAt: Date | null;
  founderName: string;
}

export interface SendTestStore {
  findOutreach: (
    outreachId: string,
    userId: string
  ) => Promise<SendTestOutreach | null>;
  recordSendSuccess: (params: {
    userId: string;
    newTestSendCount: number;
    today: string;
    outreachId: string;
    outreachUpdate: ReturnType<typeof buildStatusTransitionData> | null;
  }) => Promise<void>;
}

export interface SendTestOptions {
  useJsonTransport?: boolean;
  env?: Record<string, string | undefined>;
  now?: Date;
  etherealTimeoutMs?: number;
  createTestAccount?: () => Promise<TestAccount>;
  createEtherealTransport?: (account: TestAccount) => Transporter;
  getTestMessageUrl?: (info: unknown) => string | false;
}

export interface SendTestResult {
  status: number;
  body: Record<string, unknown>;
  transportInfo?: {
    message?: string;
    envelope?: unknown;
  };
}

let cachedEtherealAccount: TestAccount | null = null;
let pendingEtherealPromise: Promise<TestAccount> | null = null;

export function resetEtherealCacheForTesting() {
  cachedEtherealAccount = null;
  pendingEtherealPromise = null;
}

function getSmtpConfig(env: Record<string, string | undefined>) {
  const host = env.SMTP_HOST?.trim();
  const portRaw = env.SMTP_PORT?.trim();
  const user = env.SMTP_USER?.trim();
  const pass = env.SMTP_PASS?.trim();
  const from = env.SMTP_FROM?.trim();

  if (!host || !portRaw || !user || !pass || !from) {
    return null;
  }

  const port = Number(portRaw);
  if (!Number.isFinite(port) || port <= 0) {
    return null;
  }

  return { host, port, user, pass, from };
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Timed out after ${ms}ms`));
    }, ms);

    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

async function getOrCreateEtherealAccount(
  createFn: () => Promise<TestAccount>,
  timeoutMs: number
): Promise<TestAccount> {
  if (cachedEtherealAccount) {
    return cachedEtherealAccount;
  }
  if (!pendingEtherealPromise) {
    pendingEtherealPromise = withTimeout(createFn(), timeoutMs)
      .then((account) => {
        cachedEtherealAccount = account;
        return account;
      })
      .finally(() => {
        pendingEtherealPromise = null;
      });
  }
  return pendingEtherealPromise;
}

export async function executeSendTest(
  user: SendTestUser,
  requestBody: unknown,
  store: SendTestStore,
  options: SendTestOptions = {}
): Promise<SendTestResult> {
  if (
    typeof requestBody !== "object" ||
    requestBody === null ||
    Array.isArray(requestBody)
  ) {
    return { status: 400, body: { error: "Invalid JSON request body." } };
  }

  const outreachId = (requestBody as Record<string, unknown>).outreachId;
  if (typeof outreachId !== "string" || !outreachId.trim()) {
    return { status: 400, body: { error: "'outreachId' is required." } };
  }

  // Recipient is ALWAYS AppUser.email from DB; never accept "to" from request body
  const recipientEmail = user.email?.trim() ?? "";
  if (!recipientEmail) {
    return {
      status: 400,
      body: {
        error:
          "Please add your email address to your profile before sending a test email.",
      },
    };
  }

  const outreach = await store.findOutreach(outreachId.trim(), user.id);
  if (!outreach) {
    return { status: 404, body: { error: "Outreach draft not found." } };
  }

  const problems = validateDraft(outreach.body);
  if (problems.length > 0) {
    return {
      status: 400,
      body: { error: problems[0], problems },
    };
  }

  if (
    outreach.status !== "SENT" &&
    !canTransitionStatus(outreach.status, "SENT")
  ) {
    return {
      status: 400,
      body: {
        error: `Cannot mark outreach as SENT from status ${outreach.status}.`,
      },
    };
  }

  const now = options.now ?? new Date();
  const today = now.toISOString().slice(0, 10);
  const currentCount = user.testSendDate === today ? user.testSendCount : 0;

  if (currentCount >= MAX_TEST_SENDS_PER_DAY) {
    return {
      status: 429,
      body: {
        error: `Daily limit of ${MAX_TEST_SENDS_PER_DAY} test sends reached. Please try again tomorrow.`,
      },
    };
  }

  const cleanSubject = outreach.subject.trim() || "Draft outreach";
  const prefixedSubject = `${TEST_SUBJECT_PREFIX}${cleanSubject}`;
  const footer = `\n\n---\nThis was a test send from a cold-email assignment project. It was not sent to ${outreach.founderName}.`;
  const fullText = `${outreach.body.trim()}${footer}`;

  const env = options.env ?? process.env;
  const forceJson =
    options.useJsonTransport === true || env.MAILER_TEST_MODE === "json";

  let mode: SendTestMode;
  let previewUrl: string | undefined;
  let info: { message?: unknown; envelope?: unknown } = {};

  if (forceJson) {
    mode = "simulated";
    const jsonTransporter = nodemailer.createTransport({ jsonTransport: true });
    info = await jsonTransporter.sendMail({
      from: env.SMTP_FROM?.trim() || "test@localhost",
      to: recipientEmail,
      subject: prefixedSubject,
      text: fullText,
    });
  } else {
    const smtp = getSmtpConfig(env);
    if (smtp) {
      mode = "smtp";
      const smtpTransporter = nodemailer.createTransport({
        host: smtp.host,
        port: smtp.port,
        secure: smtp.port === 465,
        auth: {
          user: smtp.user,
          pass: smtp.pass,
        },
      });
      info = await smtpTransporter.sendMail({
        from: smtp.from,
        to: recipientEmail,
        subject: prefixedSubject,
        text: fullText,
      });
    } else {
      // Zero-config mode: try Ethereal preview first, fall back to jsonTransport if unreachable
      const timeoutMs = options.etherealTimeoutMs ?? 8000;
      const createAccountFn =
        options.createTestAccount ?? (() => nodemailer.createTestAccount());
      const createTransportFn =
        options.createEtherealTransport ??
        ((account: TestAccount) =>
          nodemailer.createTransport({
            host: account.smtp.host,
            port: account.smtp.port,
            secure: account.smtp.secure,
            auth: {
              user: account.user,
              pass: account.pass,
            },
          }));
      const getPreviewFn =
        options.getTestMessageUrl ??
        ((sentInfo: unknown) =>
          nodemailer.getTestMessageUrl(
            sentInfo as Parameters<typeof nodemailer.getTestMessageUrl>[0]
          ));

      try {
        const account = await getOrCreateEtherealAccount(
          createAccountFn,
          timeoutMs
        );
        const etherealTransporter = createTransportFn(account);
        const sentInfo = await withTimeout(
          etherealTransporter.sendMail({
            from: account.user,
            to: recipientEmail,
            subject: prefixedSubject,
            text: fullText,
          }),
          timeoutMs
        );
        info = sentInfo;
        const url = getPreviewFn(sentInfo);
        if (typeof url === "string" && url.length > 0) {
          previewUrl = url;
        }
        mode = "preview";
      } catch {
        // Clear cached Ethereal account in case credentials expired, then fall back to jsonTransport
        cachedEtherealAccount = null;
        mode = "simulated";
        const jsonTransporter = nodemailer.createTransport({
          jsonTransport: true,
        });
        info = await jsonTransporter.sendMail({
          from: "test@localhost",
          to: recipientEmail,
          subject: prefixedSubject,
          text: fullText,
        });
      }
    }
  }

  const outreachUpdate =
    outreach.status === "SENT"
      ? null
      : buildStatusTransitionData(outreach, "SENT");

  await store.recordSendSuccess({
    userId: user.id,
    newTestSendCount: currentCount + 1,
    today,
    outreachId: outreach.id,
    outreachUpdate,
  });

  return {
    status: 200,
    body: {
      ok: true,
      mode,
      ...(mode === "preview" && previewUrl ? { previewUrl } : {}),
    },
    ...(mode === "simulated"
      ? {
          transportInfo: {
            message: typeof info.message === "string" ? info.message : undefined,
            envelope: info.envelope,
          },
        }
      : {}),
  };
}
