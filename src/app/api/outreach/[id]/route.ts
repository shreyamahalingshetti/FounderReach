// GET /api/outreach/[id]: returns user-scoped outreach draft, masked founder email metadata, and user's own email
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { maskEmail } from "@/lib/mask";
import { getSessionUser } from "@/lib/session";

export async function GET(
  _request: Request,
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
        founderId: true,
        subject: true,
        body: true,
        status: true,
        matchReasons: true,
        founder: {
          select: {
            name: true,
            role: true,
            email: true,
            emailStatus: true,
            emailMethod: true,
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

    return NextResponse.json({
      outreach: {
        id: outreach.id,
        founderId: outreach.founderId,
        founderName: outreach.founder.name,
        founderRole: outreach.founder.role,
        emailMasked: maskEmail(outreach.founder.email),
        emailStatus: outreach.founder.emailStatus,
        emailMethod: outreach.founder.emailMethod,
        startupName: outreach.founder.startup.name,
        startupSector: outreach.founder.startup.sector,
        subject: outreach.subject,
        body: outreach.body,
        status: outreach.status,
        matchReasons: outreach.matchReasons,
      },
      user: {
        name: user.name,
        email: user.email,
      },
    });
  } catch {
    return NextResponse.json(
      { error: "Unable to load outreach draft right now." },
      { status: 500 }
    );
  }
}
