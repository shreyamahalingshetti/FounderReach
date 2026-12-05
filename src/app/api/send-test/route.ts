// POST /api/send-test: sends a rate-limited test email ONLY to the user's own AppUser.email
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { executeSendTest } from "@/lib/send-test";
import { getSessionUser } from "@/lib/session";

export async function POST(request: Request) {
  let user;
  try {
    user = await getSessionUser();
  } catch {
    return NextResponse.json(
      { error: "Unable to verify session right now." },
      { status: 500 }
    );
  }

  if (!user) {
    return NextResponse.json({ error: "No profile yet" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  try {
    const result = await executeSendTest(user, body, {
      findOutreach: async (outreachId, userId) => {
        const row = await db.outreach.findFirst({
          where: { id: outreachId, userId },
          select: {
            id: true,
            subject: true,
            body: true,
            status: true,
            sentAt: true,
            repliedAt: true,
            founder: { select: { name: true } },
          },
        });
        if (!row) return null;
        return {
          id: row.id,
          subject: row.subject,
          body: row.body,
          status: row.status,
          sentAt: row.sentAt,
          repliedAt: row.repliedAt,
          founderName: row.founder.name,
        };
      },
      recordSendSuccess: async ({
        userId,
        newTestSendCount,
        today,
        outreachId,
        outreachUpdate,
      }) => {
        await db.$transaction([
          db.appUser.update({
            where: { id: userId },
            data: {
              testSendCount: newTestSendCount,
              testSendDate: today,
            },
          }),
          ...(outreachUpdate
            ? [
                db.outreach.update({
                  where: { id: outreachId },
                  data: outreachUpdate,
                }),
              ]
            : []),
        ]);
      },
    });

    return NextResponse.json(result.body, { status: result.status });
  } catch {
    return NextResponse.json(
      { error: "Failed to send test email. Please check SMTP configuration." },
      { status: 500 }
    );
  }
}
