// POST/PATCH /api/outreach/[id]/draft: deterministic draft generation and manual editing
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { buildEmail, isEmailIntent } from "@/lib/email-template";
import { getSessionUser } from "@/lib/session";

const MAX_SUBJECT_LENGTH = 150;
const MAX_BODY_LENGTH = 2000;

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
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

  const intent =
    typeof body === "object" && body !== null && "intent" in body
      ? (body as Record<string, unknown>).intent
      : undefined;

  if (!isEmailIntent(intent)) {
    return NextResponse.json(
      { error: "Invalid 'intent'. Must be 'chat', 'roles', or 'advice'." },
      { status: 400 }
    );
  }

  const { id } = await context.params;
  if (!id || !id.trim()) {
    return NextResponse.json(
      { error: "Outreach record not found." },
      { status: 404 }
    );
  }

  try {
    const outreach = await db.outreach.findFirst({
      where: {
        id: id.trim(),
        userId: user.id,
      },
      select: {
        id: true,
        matchReasons: true,
        founder: {
          select: {
            id: true,
            name: true,
            startup: {
              select: {
                name: true,
                sector: true,
              },
            },
          },
        },
      },
    });

    if (!outreach) {
      return NextResponse.json(
        { error: "Outreach record not found." },
        { status: 404 }
      );
    }

    const built = buildEmail({
      user,
      founder: { id: outreach.founder.id, name: outreach.founder.name },
      startup: outreach.founder.startup,
      reasons: outreach.matchReasons,
      intent,
    });

    if ("error" in built && built.error) {
      return NextResponse.json({ error: built.error }, { status: 400 });
    }

    await db.outreach.update({
      where: { id: outreach.id },
      data: {
        subject: built.subject,
        body: built.body,
      },
    });

    return NextResponse.json({
      subject: built.subject,
      body: built.body,
      factsUsed: built.factsUsed,
    });
  } catch {
    return NextResponse.json(
      { error: "Unable to generate draft right now." },
      { status: 500 }
    );
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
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

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  if (
    typeof payload !== "object" ||
    payload === null ||
    Array.isArray(payload)
  ) {
    return NextResponse.json(
      { error: "Request body must be a JSON object." },
      { status: 400 }
    );
  }

  const { subject, body } = payload as Record<string, unknown>;
  if (typeof subject !== "string" || typeof body !== "string") {
    return NextResponse.json(
      { error: "'subject' and 'body' must be strings." },
      { status: 400 }
    );
  }

  const trimmedSubject = subject.trim();
  const trimmedBody = body.trim();

  if (trimmedSubject.length > MAX_SUBJECT_LENGTH) {
    return NextResponse.json(
      { error: `Subject must be ${MAX_SUBJECT_LENGTH} characters or fewer.` },
      { status: 400 }
    );
  }

  if (trimmedBody.length > MAX_BODY_LENGTH) {
    return NextResponse.json(
      { error: `Body must be ${MAX_BODY_LENGTH} characters or fewer.` },
      { status: 400 }
    );
  }

  const { id } = await context.params;
  if (!id || !id.trim()) {
    return NextResponse.json(
      { error: "Outreach record not found." },
      { status: 404 }
    );
  }

  try {
    const existing = await db.outreach.findFirst({
      where: {
        id: id.trim(),
        userId: user.id,
      },
      select: { id: true },
    });

    if (!existing) {
      return NextResponse.json(
        { error: "Outreach record not found." },
        { status: 404 }
      );
    }

    await db.outreach.update({
      where: { id: existing.id },
      data: {
        subject: trimmedSubject,
        body: trimmedBody,
      },
    });

    return NextResponse.json({
      ok: true,
      subject: trimmedSubject,
      body: trimmedBody,
    });
  } catch {
    return NextResponse.json(
      { error: "Unable to save draft right now." },
      { status: 500 }
    );
  }
}
