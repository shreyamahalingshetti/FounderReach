// End-to-end test for /api/founder/[id] and /api/outreach against the dev database
import { spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import path from "node:path";
import dotenv from "dotenv";
import { PrismaClient } from "@prisma/client";

dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });
dotenv.config({ path: path.resolve(process.cwd(), ".env") });

function assert(condition: boolean, message: string) {
  if (!condition) {
    throw new Error(`ASSERTION FAILED: ${message}`);
  }
}

function assertNoEmailLeak(value: unknown, label: string, allowedUserEmail?: string) {
  const stack: unknown[] = [value];
  const emailRegex = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
  while (stack.length > 0) {
    const current = stack.pop();
    if (typeof current === "string") {
      const matches = current.match(emailRegex) ?? [];
      for (const m of matches) {
        if (allowedUserEmail && m === allowedUserEmail) continue;
        const local = m.split("@")[0] ?? "";
        assert(
          /^[A-Za-z0-9]\*\*\*$/.test(local),
          `${label}: string contains unmasked email "${m}"`
        );
      }
    } else if (Array.isArray(current)) {
      for (const item of current) stack.push(item);
    } else if (typeof current === "object" && current !== null) {
      for (const [k, v] of Object.entries(current)) {
        assert(
          k.toLowerCase() !== "email",
          `${label}: response contains forbidden key "${k}"`
        );
        stack.push(v);
      }
    }
  }
}

async function waitForServer(baseUrl: string, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/dictionaries`);
      if (res.ok) return;
    } catch {
      // keep polling until server starts
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Dev server did not become ready at ${baseUrl}`);
}

async function main() {
  const prisma = new PrismaClient();
  const sid1 = `test-sid-1-${crypto.randomUUID()}`;
  const sid2 = `test-sid-2-${crypto.randomUUID()}`;
  const domain = `test-outreach-${crypto.randomUUID().slice(0, 8)}.test`;

  let user1Id: string | null = null;
  let user2Id: string | null = null;
  let startupId: string | null = null;
  let serverProc: ChildProcess | null = null;

  try {
    // 1. Seed throwaway users + startup/founder in DB
    const user1 = await prisma.appUser.create({
      data: {
        sessionId: sid1,
        name: "Throwaway User 1",
        email: "throwaway1@example.test",
        education: ["IIT Madras"],
        pastCompanies: ["Razorpay"],
        skills: ["React", "SQL"],
        interests: ["fintech"],
        city: "Bengaluru",
      },
    });
    user1Id = user1.id;

    const user2 = await prisma.appUser.create({
      data: {
        sessionId: sid2,
        name: "Throwaway User 2",
        email: "throwaway2@example.test",
        education: ["DTU"],
        pastCompanies: [],
        skills: ["Python"],
        interests: ["edtech"],
        city: "Mumbai",
      },
    });
    user2Id = user2.id;

    const startup = await prisma.startup.create({
      data: {
        name: "Throwaway Fintech",
        domain,
        sector: "fintech",
        stage: "seed",
        city: "Bengaluru",
        website: "https://example.com",
        description: "Throwaway test startup.",
        whyWorkHere: "Throwaway test reasoning.",
        sourceUrl: "https://example.com/placeholder",
      },
    });
    startupId = startup.id;

    const founder = await prisma.founder.create({
      data: {
        startupId: startup.id,
        name: "Throwaway Founder",
        role: "Co-Founder",
        education: ["IIT Madras"],
        pastCompanies: ["Razorpay"],
        skills: ["React"],
        interests: ["fintech"],
        city: "Bengaluru",
        sourceUrl: "https://example.com/placeholder",
        email: "secret-founder@example.test",
        emailStatus: "VALID",
        emailMethod: "test",
      },
    });

    // 2. Ensure a Next.js server is reachable
    let baseUrl = process.env.BASE_URL ?? "http://127.0.0.1:3099";
    let serverReady = false;
    try {
      const ping = await fetch(`${baseUrl}/api/dictionaries`);
      serverReady = ping.ok;
    } catch {
      serverReady = false;
    }

    if (!serverReady) {
      const port = new URL(baseUrl).port || "3099";
      baseUrl = `http://127.0.0.1:${port}`;
      serverProc = spawn("npx", ["next", "dev", "-p", port], {
        cwd: process.cwd(),
        shell: true,
        stdio: "ignore",
      });
      await waitForServer(baseUrl);
    }

    const headers1 = {
      "Content-Type": "application/json",
      Cookie: `sid=${sid1}`,
    };
    const headers2 = {
      "Content-Type": "application/json",
      Cookie: `sid=${sid2}`,
    };

    // Check founder endpoint + masked email metadata + no full email leak
    const founderRes = await fetch(`${baseUrl}/api/founder/${founder.id}`, {
      headers: headers1,
    });
    assert(founderRes.status === 200, `GET /api/founder/${founder.id} failed: ${founderRes.status}`);
    const founderJson = await founderRes.json();
    assertNoEmailLeak(founderJson, "GET /api/founder/[id]");
    assert(
      founderJson?.founder?.emailMasked === "s***@example.test",
      `Expected masked founder email, got ${founderJson?.founder?.emailMasked}`
    );
    assert(
      founderJson?.founder?.emailStatus === "VALID" &&
        founderJson?.founder?.emailMethod === "test",
      "Expected emailStatus and emailMethod on GET /api/founder/[id]"
    );

    // 1. POST creates a row, and calling it again returns the same row
    const post1 = await fetch(`${baseUrl}/api/outreach`, {
      method: "POST",
      headers: headers1,
      body: JSON.stringify({ founderId: founder.id }),
    });
    assert(post1.status === 200, `First POST /api/outreach failed: ${post1.status}`);
    const post1Json = (await post1.json()) as { id: string };
    assert(typeof post1Json.id === "string" && post1Json.id.length > 0, "Missing outreach id");
    assertNoEmailLeak(post1Json, "POST /api/outreach (1)");

    const post2 = await fetch(`${baseUrl}/api/outreach`, {
      method: "POST",
      headers: headers1,
      body: JSON.stringify({ founderId: founder.id }),
    });
    assert(post2.status === 200, `Second POST /api/outreach failed: ${post2.status}`);
    const post2Json = (await post2.json()) as { id: string };
    assert(post2Json.id === post1Json.id, "Second POST did not return same outreach id");

    const outreachId = post1Json.id;

    // Check GET /api/outreach/[id] returns masked founder email (never full founder email)
    const detailRes = await fetch(`${baseUrl}/api/outreach/${outreachId}`, {
      headers: headers1,
    });
    assert(detailRes.status === 200, `GET /api/outreach/${outreachId} failed: ${detailRes.status}`);
    const detailJson = await detailRes.json();
    assertNoEmailLeak(detailJson?.outreach, "GET /api/outreach/[id] outreach");
    assert(
      detailJson?.outreach?.emailMasked === "s***@example.test",
      `Expected masked email on GET /api/outreach/[id], got ${detailJson?.outreach?.emailMasked}`
    );

    // 2. Invalid move (DRAFTED -> REPLIED) is rejected with 400
    const badPatch = await fetch(`${baseUrl}/api/outreach`, {
      method: "PATCH",
      headers: headers1,
      body: JSON.stringify({ id: outreachId, status: "REPLIED" }),
    });
    assert(badPatch.status === 400, `Expected 400 for DRAFTED -> REPLIED, got ${badPatch.status}`);

    // 3. Valid move (DRAFTED -> SENT) succeeds and sets sentAt
    const sentPatch = await fetch(`${baseUrl}/api/outreach`, {
      method: "PATCH",
      headers: headers1,
      body: JSON.stringify({ id: outreachId, status: "SENT" }),
    });
    assert(sentPatch.status === 200, `Expected 200 for DRAFTED -> SENT, got ${sentPatch.status}`);
    const sentJson = await sentPatch.json();
    assert(Boolean(sentJson?.outreach?.sentAt), "sentAt was not set on SENT transition");
    assertNoEmailLeak(sentJson, "PATCH /api/outreach (SENT)");

    // Valid move (SENT -> REPLIED)
    const repliedPatch = await fetch(`${baseUrl}/api/outreach`, {
      method: "PATCH",
      headers: headers1,
      body: JSON.stringify({ id: outreachId, status: "REPLIED" }),
    });
    assert(repliedPatch.status === 200, `Expected 200 for SENT -> REPLIED, got ${repliedPatch.status}`);
    const repliedJson = await repliedPatch.json();
    assert(Boolean(repliedJson?.outreach?.repliedAt), "repliedAt was not set on REPLIED");

    // 4. Second user cannot read, update, or delete user 1's outreach
    const get2 = await fetch(`${baseUrl}/api/outreach`, { headers: headers2 });
    assert(get2.status === 200, `GET /api/outreach for user 2 failed: ${get2.status}`);
    const get2Json = (await get2.json()) as { items: Array<{ id: string }> };
    assert(
      !get2Json.items.some((item) => item.id === outreachId),
      "User 2 could read User 1's outreach"
    );

    const patch2 = await fetch(`${baseUrl}/api/outreach`, {
      method: "PATCH",
      headers: headers2,
      body: JSON.stringify({ id: outreachId, status: "CLOSED" }),
    });
    assert(patch2.status === 404, `Expected 404 when User 2 updates User 1's outreach, got ${patch2.status}`);

    const del2 = await fetch(`${baseUrl}/api/outreach`, {
      method: "DELETE",
      headers: headers2,
      body: JSON.stringify({ id: outreachId }),
    });
    assert(del2.status === 404, `Expected 404 when User 2 deletes User 1's outreach, got ${del2.status}`);

    // User 1 GET + no email leak check
    const get1 = await fetch(`${baseUrl}/api/outreach`, { headers: headers1 });
    assert(get1.status === 200, `GET /api/outreach for user 1 failed: ${get1.status}`);
    const get1Json = await get1.json();
    assertNoEmailLeak(get1Json, "GET /api/outreach (user 1)");

    // User 1 DELETE succeeds
    const del1 = await fetch(`${baseUrl}/api/outreach`, {
      method: "DELETE",
      headers: headers1,
      body: JSON.stringify({ id: outreachId }),
    });
    assert(del1.status === 200, `Expected 200 when User 1 deletes own outreach, got ${del1.status}`);

    console.log("All 5 outreach & founder endpoint checks passed.");
  } finally {
    if (serverProc && !serverProc.killed) {
      serverProc.kill();
    }
    if (user1Id || user2Id) {
      await prisma.outreach
        .deleteMany({
          where: {
            userId: { in: [user1Id, user2Id].filter((x): x is string => Boolean(x)) },
          },
        })
        .catch(() => {});
      await prisma.appUser
        .deleteMany({
          where: {
            id: { in: [user1Id, user2Id].filter((x): x is string => Boolean(x)) },
          },
        })
        .catch(() => {});
    }
    if (startupId) {
      await prisma.startup
        .delete({ where: { id: startupId } })
        .catch(() => {});
    }
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
