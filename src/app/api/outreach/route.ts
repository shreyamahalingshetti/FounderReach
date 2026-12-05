// /api/outreach: user-scoped CRUD for Outreach records (no email fields returned)
import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { scoreFounder } from "@/lib/match";
import {
  buildStatusTransitionData,
  canTransitionStatus,
  isOutreachStatus,
} from "@/lib/outreach";
import { getSessionUser } from "@/lib/session";

async function requireSessionUser() {
  try {
    const user = await getSessionUser();
    if (!user) {
      return {
        ok: false as const,
        response: NextResponse.json({ error: "No profile yet" }, { status: 401 }),
      };
    }
    return { ok: true as const, user };
  } catch {
    return {
      ok: false as const,
      response: NextResponse.json(
        { error: "Unable to verify session right now." },
        { status: 500 }
      ),
    };
  }
}

export async function GET() {
  const auth = await requireSessionUser();
  if (!auth.ok) return auth.response;

  try {
    const rows = await db.outreach.findMany({
      where: { userId: auth.user.id },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        founderId: true,
        matchScore: true,
        matchReasons: true,
        subject: true,
        status: true,
        sentAt: true,
        repliedAt: true,
        updatedAt: true,
        founder: {
          select: {
            name: true,
            role: true,
            startup: {
              select: {
                name: true,
              },
            },
          },
        },
      },
    });

    const items = rows.map((row) => ({
      id: row.id,
      founderId: row.founderId,
      founderName: row.founder.name,
      founderRole: row.founder.role,
      startupName: row.founder.startup.name,
      matchScore: row.matchScore,
      matchReasons: row.matchReasons,
      subject: row.subject,
      status: row.status,
      sentAt: row.sentAt,
      repliedAt: row.repliedAt,
      updatedAt: row.updatedAt,
    }));

    return NextResponse.json({ items });
  } catch {
    return NextResponse.json(
      { error: "Unable to load outreach records right now." },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  const auth = await requireSessionUser();
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const founderId =
    typeof body === "object" && body !== null && "founderId" in body
      ? (body as Record<string, unknown>).founderId
      : undefined;

  if (typeof founderId !== "string" || !founderId.trim()) {
    return NextResponse.json(
      { error: "'founderId' is required." },
      { status: 400 }
    );
  }

  const cleanFounderId = founderId.trim();

  try {
    const existing = await db.outreach.findUnique({
      where: {
        userId_founderId: {
          userId: auth.user.id,
          founderId: cleanFounderId,
        },
      },
      select: { id: true },
    });

    if (existing) {
      return NextResponse.json({ id: existing.id });
    }

    const founder = await db.founder.findUnique({
      where: { id: cleanFounderId },
      select: {
        id: true,
        startupId: true,
        name: true,
        role: true,
        education: true,
        pastCompanies: true,
        skills: true,
        interests: true,
        city: true,
        startup: {
          select: {
            id: true,
            name: true,
            sector: true,
            stage: true,
            city: true,
          },
        },
      },
    });

    if (!founder) {
      return NextResponse.json({ error: "Founder not found." }, { status: 404 });
    }

    const { score, reasons } = scoreFounder(auth.user, founder, founder.startup);

    try {
      const created = await db.outreach.create({
        data: {
          userId: auth.user.id,
          founderId: founder.id,
          matchScore: score,
          matchReasons: reasons,
          subject: "",
          body: "",
          status: "DRAFTED",
        },
        select: { id: true },
      });
      return NextResponse.json({ id: created.id });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === "P2002"
      ) {
        const raced = await db.outreach.findUnique({
          where: {
            userId_founderId: {
              userId: auth.user.id,
              founderId: founder.id,
            },
          },
          select: { id: true },
        });
        if (raced) {
          return NextResponse.json({ id: raced.id });
        }
      }
      throw err;
    }
  } catch {
    return NextResponse.json(
      { error: "Unable to create outreach draft right now." },
      { status: 500 }
    );
  }
}

export async function PATCH(request: Request) {
  const auth = await requireSessionUser();
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return NextResponse.json(
      { error: "Request body must be a JSON object." },
      { status: 400 }
    );
  }

  const payload = body as Record<string, unknown>;
  const id = payload.id;
  const nextStatus = payload.status;

  if (typeof id !== "string" || !id.trim()) {
    return NextResponse.json({ error: "'id' is required." }, { status: 400 });
  }

  if (!isOutreachStatus(nextStatus)) {
    return NextResponse.json(
      {
        error:
          "Invalid 'status'. Must be one of: DRAFTED, SENT, REPLIED, FOLLOW_UP, CLOSED.",
      },
      { status: 400 }
    );
  }

  try {
    const existing = await db.outreach.findFirst({
      where: {
        id: id.trim(),
        userId: auth.user.id,
      },
      select: {
        id: true,
        status: true,
        sentAt: true,
        repliedAt: true,
      },
    });

    if (!existing) {
      return NextResponse.json(
        { error: "Outreach record not found." },
        { status: 404 }
      );
    }

    if (!canTransitionStatus(existing.status, nextStatus)) {
      return NextResponse.json(
        {
          error: `Cannot transition outreach status from ${existing.status} to ${nextStatus}.`,
        },
        { status: 400 }
      );
    }

    const updated = await db.outreach.update({
      where: { id: existing.id },
      data: buildStatusTransitionData(existing, nextStatus),
      select: {
        id: true,
        status: true,
        sentAt: true,
        repliedAt: true,
        updatedAt: true,
      },
    });

    return NextResponse.json({ outreach: updated });
  } catch {
    return NextResponse.json(
      { error: "Unable to update outreach status right now." },
      { status: 500 }
    );
  }
}

export async function DELETE(request: Request) {
  const auth = await requireSessionUser();
  if (!auth.ok) return auth.response;

  let id: string | null = new URL(request.url).searchParams.get("id");
  if (!id) {
    try {
      const body: unknown = await request.json();
      if (
        typeof body === "object" &&
        body !== null &&
        "id" in body &&
        typeof (body as Record<string, unknown>).id === "string"
      ) {
        id = (body as Record<string, unknown>).id as string;
      }
    } catch {
      // Allow query-param-only DELETE calls without a JSON body
    }
  }

  if (!id || !id.trim()) {
    return NextResponse.json({ error: "'id' is required." }, { status: 400 });
  }

  try {
    const result = await db.outreach.deleteMany({
      where: {
        id: id.trim(),
        userId: auth.user.id,
      },
    });

    if (result.count === 0) {
      return NextResponse.json(
        { error: "Outreach record not found." },
        { status: 404 }
      );
    }

    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json(
      { error: "Unable to delete outreach record right now." },
      { status: 500 }
    );
  }
}
