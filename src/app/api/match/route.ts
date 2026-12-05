// GET /api/match: ranks founders against the current sid cookie's AppUser profile
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { rankFounders } from "@/lib/match";
import { getSessionUser } from "@/lib/session";

export async function GET() {
  try {
    const user = await getSessionUser();

    if (!user) {
      return NextResponse.json({ error: "No profile yet" }, { status: 401 });
    }

    // Explicitly omit founder email, emailStatus, and emailMethod
    const founders = await db.founder.findMany({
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

    const ranked = rankFounders(user, founders);

    const matches = ranked.map(({ founder, score, reasons }) => ({
      id: founder.id,
      founderName: founder.name,
      role: founder.role,
      startupName: founder.startup.name,
      sector: founder.startup.sector,
      stage: founder.startup.stage,
      city: founder.city ?? founder.startup.city,
      score,
      reasons,
    }));

    return NextResponse.json({
      profile: {
        name: user.name,
        city: user.city,
        education: user.education,
        pastCompanies: user.pastCompanies,
        skills: user.skills,
        interests: user.interests,
      },
      matches,
    });
  } catch {
    return NextResponse.json(
      { error: "Unable to load matches right now. Please try again." },
      { status: 500 }
    );
  }
}
