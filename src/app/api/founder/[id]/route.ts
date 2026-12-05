// GET /api/founder/[id]: returns public founder + startup details, masked email metadata, score/reasons, and outreach status
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { maskEmail } from "@/lib/mask";
import { scoreFounder } from "@/lib/match";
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
      { error: "Unable to load profile right now." },
      { status: 500 }
    );
  }

  if (!user) {
    return NextResponse.json({ error: "No profile yet" }, { status: 401 });
  }

  const { id } = await context.params;
  if (!id || !id.trim()) {
    return NextResponse.json({ error: "Founder not found" }, { status: 404 });
  }

  try {
    const founder = await db.founder.findUnique({
      where: { id },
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
        bio: true,
        sourceUrl: true,
        email: true,
        emailStatus: true,
        emailMethod: true,
        startup: {
          select: {
            id: true,
            name: true,
            domain: true,
            website: true,
            sector: true,
            stage: true,
            city: true,
            description: true,
            whyWorkHere: true,
            sourceUrl: true,
          },
        },
      },
    });

    if (!founder) {
      return NextResponse.json({ error: "Founder not found" }, { status: 404 });
    }

    const { score, reasons } = scoreFounder(user, founder, founder.startup);

    const existingOutreach = await db.outreach.findUnique({
      where: {
        userId_founderId: {
          userId: user.id,
          founderId: founder.id,
        },
      },
      select: {
        id: true,
        status: true,
      },
    });

    return NextResponse.json({
      founder: {
        id: founder.id,
        name: founder.name,
        role: founder.role,
        education: founder.education,
        pastCompanies: founder.pastCompanies,
        skills: founder.skills,
        interests: founder.interests,
        city: founder.city,
        bio: founder.bio,
        sourceUrl: founder.sourceUrl,
        emailMasked: maskEmail(founder.email),
        emailStatus: founder.emailStatus,
        emailMethod: founder.emailMethod,
      },
      startup: {
        name: founder.startup.name,
        domain: founder.startup.domain,
        website: founder.startup.website,
        sector: founder.startup.sector,
        stage: founder.startup.stage,
        city: founder.startup.city,
        description: founder.startup.description,
        whyWorkHere: founder.startup.whyWorkHere,
        sourceUrl: founder.startup.sourceUrl,
      },
      score,
      reasons,
      existingOutreach: existingOutreach ?? null,
    });
  } catch {
    return NextResponse.json(
      { error: "Unable to load founder profile right now." },
      { status: 500 }
    );
  }
}
