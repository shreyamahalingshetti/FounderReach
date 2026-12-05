// Offline test suite for email verification using a local net.createServer fake SMTP server
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import {
  buildMaskedReport,
  computeDbUpdateForFounder,
  generateCandidates,
  maskEmail,
  runVerificationPipeline,
  type CandidateInputRow,
  type MxRecord,
} from "./verify-emails";

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`ASSERTION FAILED: ${message}`);
    process.exit(1);
  }
}

type ServerBehavior = "normal" | "catchall" | "timeout";

function startFakeSmtpServer(getBehavior: (domain: string) => ServerBehavior): Promise<{
  server: net.Server;
  port: number;
  commandsSeen: string[];
}> {
  const commandsSeen: string[] = [];

  const server = net.createServer((socket) => {
    socket.write("220 fake.smtp.test ESMTP\r\n");
    let buffer = "";

    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        commandsSeen.push(trimmed);

        if (/^DATA\b/i.test(trimmed)) {
          socket.write("500 DATA should never be sent\r\n");
          socket.destroy();
          return;
        }
        if (/^EHLO\b/i.test(trimmed) || /^HELO\b/i.test(trimmed)) {
          socket.write("250-fake.smtp.test\r\n250 OK\r\n");
          continue;
        }
        if (/^MAIL FROM:/i.test(trimmed)) {
          socket.write("250 OK\r\n");
          continue;
        }
        if (/^RCPT TO:/i.test(trimmed)) {
          const match = trimmed.match(/<([^>]+)>/);
          const addr = (match?.[1] ?? "").toLowerCase();
          const domain = addr.split("@")[1] ?? "";
          const mode = getBehavior(domain);

          if (mode === "timeout") {
            // Deliberately do not reply so client times out
            return;
          }
          if (mode === "catchall") {
            socket.write("250 Accepted\r\n");
            return;
          }
          if (addr.startsWith("real@")) {
            socket.write("250 Accepted\r\n");
          } else {
            socket.write("550 5.1.1 User unknown\r\n");
          }
          continue;
        }
        if (/^QUIT\b/i.test(trimmed)) {
          socket.write("221 Bye\r\n");
          socket.end();
          return;
        }

        socket.write("502 Command not implemented\r\n");
      }
    });
  });

  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        reject(new Error("Could not bind fake SMTP server"));
        return;
      }
      resolve({ server, port: address.port, commandsSeen });
    });
  });
}

function assertNoUnmaskedEmailsInText(content: string, fileLabel: string) {
  // Match any email-like token where the local part is NOT "<single char>***"
  const emailRegex = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
  const matches = content.match(emailRegex) ?? [];
  for (const m of matches) {
    const local = m.split("@")[0] ?? "";
    assert(
      /^[A-Za-z0-9]\*\*\*$/.test(local),
      `${fileLabel} contains unmasked email "${m}"`
    );
  }
}

async function main() {
  // 4. Pattern generation tests
  const standardPatterns = generateCandidates("Aarav Mehta", "example.test");
  assert(
    JSON.stringify(standardPatterns) ===
      JSON.stringify([
        "aarav@example.test",
        "aarav.mehta@example.test",
        "aaravmehta@example.test",
        "a.mehta@example.test",
      ]),
    `Unexpected patterns for Aarav Mehta: ${JSON.stringify(standardPatterns)}`
  );

  const singleWordPatterns = generateCandidates("Madonna", "example.test");
  assert(
    JSON.stringify(singleWordPatterns) ===
      JSON.stringify(["madonna@example.test"]),
    `Unexpected patterns for single-word name: ${JSON.stringify(singleWordPatterns)}`
  );

  const accentedPatterns = generateCandidates("José Álvarez", "example.test");
  assert(
    JSON.stringify(accentedPatterns) ===
      JSON.stringify([
        "jose@example.test",
        "jose.alvarez@example.test",
        "josealvarez@example.test",
        "j.alvarez@example.test",
      ]),
    `Unexpected patterns for accented name: ${JSON.stringify(accentedPatterns)}`
  );

  // 5. Email masking tests
  assert(
    maskEmail("aarav@company.com") === "a***@company.com",
    `Unexpected mask for aarav@company.com: ${maskEmail("aarav@company.com")}`
  );
  assert(
    maskEmail("r.sharma@example.test") === "r***@example.test",
    `Unexpected mask for r.sharma@example.test`
  );

  // 1, 2, 3: Fake SMTP server tests
  const behaviorMap: Record<string, ServerBehavior> = {
    "valid.test": "normal",
    "missing.test": "normal",
    "catchall.test": "catchall",
    "timeout.test": "timeout",
  };

  const { server, port, commandsSeen } = await startFakeSmtpServer(
    (domain) => behaviorMap[domain] ?? "normal"
  );

  try {
    const mxResolver = async (domain: string): Promise<MxRecord[]> => {
      if (domain === "nomx.test") return [];
      if (domain === "valid.test") {
        return [{ exchange: "aspmx.l.google.com", priority: 1 }];
      }
      if (domain === "catchall.test") {
        return [{ exchange: "mx.zoho.com", priority: 10 }];
      }
      return [{ exchange: "mail.example.test", priority: 10 }];
    };

    const rows: CandidateInputRow[] = [
      {
        startupDomain: "valid.test",
        founderName: "Real Person",
        publicEmail: "real@valid.test",
        publicEmailSourceUrl: "https://valid.test/team",
      },
      {
        startupDomain: "missing.test",
        founderName: "Nobody Person",
        publicEmail: "nobody@missing.test",
        publicEmailSourceUrl: "https://missing.test/team",
      },
      {
        startupDomain: "catchall.test",
        founderName: "Catchall Person",
      },
      {
        startupDomain: "timeout.test",
        founderName: "Timeout Person",
        publicEmail: "real@timeout.test",
        publicEmailSourceUrl: "https://timeout.test/team",
      },
      {
        startupDomain: "nomx.test",
        founderName: "NoMx Person",
      },
    ];

    const { results, reportJson, reportMd } = await runVerificationPipeline(
      rows,
      {
        heloHost: "localhost",
        mailFrom: "probe@localhost",
        smtpPort: port,
        smtpHostOverride: "127.0.0.1",
        timeoutMs: 250,
        domainDelayMs: 0,
        resolveMx: mxResolver,
      }
    );

    const byDomain = new Map(results.map((r) => [r.startupDomain, r]));

    assert(
      byDomain.get("valid.test")?.status === "VALID",
      `Expected valid.test -> VALID, got ${byDomain.get("valid.test")?.status}`
    );
    assert(
      byDomain.get("missing.test")?.status === "INVALID",
      `Expected missing.test -> INVALID, got ${byDomain.get("missing.test")?.status}`
    );
    assert(
      byDomain.get("catchall.test")?.status === "RISKY",
      `Expected catchall.test -> RISKY, got ${byDomain.get("catchall.test")?.status}`
    );
    assert(
      byDomain.get("timeout.test")?.status === "UNKNOWN",
      `Expected timeout.test -> UNKNOWN, got ${byDomain.get("timeout.test")?.status}`
    );
    assert(
      byDomain.get("nomx.test")?.status === "INVALID",
      `Expected nomx.test -> INVALID, got ${byDomain.get("nomx.test")?.status}`
    );

    // 3. Ensure DATA was never sent
    assert(
      !commandsSeen.some((c) => /^DATA\b/i.test(c)),
      `Fake SMTP server saw forbidden DATA command!`
    );

    // 6. Check generated report strings & committed report files have zero unmasked emails
    assertNoUnmaskedEmailsInText(
      JSON.stringify(reportJson),
      "generated reportJson"
    );
    assertNoUnmaskedEmailsInText(reportMd, "generated reportMd");
    assert(
      reportMd.includes("Cost per 1,000 founders") &&
        reportMd.includes("TODO: check current pricing"),
      "reportMd missing Cost per 1,000 founders calculator section"
    );

    const committedJsonPath = path.resolve(
      process.cwd(),
      "data/email-verification-report.json"
    );
    const committedMdPath = path.resolve(
      process.cwd(),
      "data/email-verification-report.md"
    );
    if (fs.existsSync(committedJsonPath)) {
      assertNoUnmaskedEmailsInText(
        fs.readFileSync(committedJsonPath, "utf8"),
        "data/email-verification-report.json"
      );
    }
    if (fs.existsSync(committedMdPath)) {
      assertNoUnmaskedEmailsInText(
        fs.readFileSync(committedMdPath, "utf8"),
        "data/email-verification-report.md"
      );
    }

    // Verify empty report builder also produces clean cost calculator & zero emails
    const emptyReport = buildMaskedReport([]);
    assertNoUnmaskedEmailsInText(
      JSON.stringify(emptyReport.reportJson),
      "emptyReport.reportJson"
    );
    assertNoUnmaskedEmailsInText(emptyReport.reportMd, "emptyReport.reportMd");

    // 7. DB write policy: store VALID/RISKY email, never store INVALID/UNKNOWN guesses, never overwrite public-page with guess
    const validPatternUpdate = computeDbUpdateForFounder(
      { email: null, emailMethod: null },
      {
        startupDomain: "example.test",
        founderName: "Aarav Mehta",
        email: "aarav@example.test",
        maskedEmail: "a***@example.test",
        status: "VALID",
        method: "pattern",
        provider: "google",
        catchAll: false,
        smtpCode: 250,
        reason: "250 OK",
      }
    );
    assert(
      validPatternUpdate?.email === "aarav@example.test" &&
        validPatternUpdate?.emailStatus === "VALID",
      "VALID result should store email and status"
    );

    const invalidGuessUpdate = computeDbUpdateForFounder(
      { email: null, emailMethod: null },
      {
        startupDomain: "example.test",
        founderName: "Aarav Mehta",
        email: "guess@example.test",
        maskedEmail: "g***@example.test",
        status: "INVALID",
        method: "pattern",
        provider: "google",
        catchAll: false,
        smtpCode: 550,
        reason: "550 unknown",
      }
    );
    assert(
      invalidGuessUpdate !== null && invalidGuessUpdate.email === undefined,
      "INVALID guess must NOT store email"
    );

    const overwriteGuard = computeDbUpdateForFounder(
      { email: "public@example.test", emailMethod: "public-page" },
      {
        startupDomain: "example.test",
        founderName: "Aarav Mehta",
        email: "guess@example.test",
        maskedEmail: "g***@example.test",
        status: "VALID",
        method: "pattern",
        provider: "google",
        catchAll: false,
        smtpCode: 250,
        reason: "250 OK",
      }
    );
    assert(
      overwriteGuard === null,
      "Pattern guess must NEVER overwrite an existing public-page email"
    );

    console.log("All 7 verification pipeline tests passed (fake SMTP, no DATA sent, masking & DB write rules verified).");
  } finally {
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
