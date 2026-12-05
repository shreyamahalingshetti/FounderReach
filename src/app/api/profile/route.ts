// POST /api/profile: validates and saves confirmed background facts to AppUser via anonymous sid cookie
import crypto from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { MAX_CHIPS, MAX_PROFILE_STRING_LENGTH } from "@/lib/limits";

const SESSION_COOKIE_NAME = "sid";
const THIRTY_DAYS_SECONDS = 60 * 60 * 24 * 30;

function parseOptionalString(
  value: unknown,
  field: string
): { ok: true; value: string | null } | { ok: false; error: string } {
  if (value === undefined || value === null) {
    return { ok: true, value: null };
  }
  if (typeof value !== "string") {
    return { ok: false, error: `'${field}' must be a string.` };
  }
  const trimmed = value.trim().slice(0, MAX_PROFILE_STRING_LENGTH);
  return { ok: true, value: trimmed.length > 0 ? trimmed : null };
}

function parseStringArray(
  value: unknown,
  field: string
): { ok: true; value: string[] } | { ok: false; error: string } {
  if (value === undefined || value === null) {
    return { ok: true, value: [] };
  }
  if (!Array.isArray(value)) {
    return { ok: false, error: `'${field}' must be an array of strings.` };
  }

  const seen = new Set<string>();
  const cleaned: string[] = [];

  for (let i = 0; i < value.length; i++) {
    if (typeof value[i] !== "string") {
      return {
        ok: false,
        error: `'${field}[${i}]' must be a string.`,
      };
    }
    const item = value[i].trim().slice(0, MAX_PROFILE_STRING_LENGTH);
    if (!item) continue;
    const key = item.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      cleaned.push(item);
      if (cleaned.length >= MAX_CHIPS) break;
    }
  }

  return { ok: true, value: cleaned };
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body." },
      { status: 400 }
    );
  }

  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return NextResponse.json(
      { error: "Request body must be a JSON object." },
      { status: 400 }
    );
  }

  const payload = body as Record<string, unknown>;

  const nameRes = parseOptionalString(payload.name, "name");
  if (!nameRes.ok) {
    return NextResponse.json({ error: nameRes.error }, { status: 400 });
  }

  const emailRes = parseOptionalString(payload.email, "email");
  if (!emailRes.ok) {
    return NextResponse.json({ error: emailRes.error }, { status: 400 });
  }
  if (
    emailRes.value &&
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailRes.value)
  ) {
    return NextResponse.json(
      { error: "Please enter a valid email address." },
      { status: 400 }
    );
  }

  const cityRes = parseOptionalString(payload.city, "city");
  if (!cityRes.ok) {
    return NextResponse.json({ error: cityRes.error }, { status: 400 });
  }

  const educationRes = parseStringArray(payload.education, "education");
  if (!educationRes.ok) {
    return NextResponse.json({ error: educationRes.error }, { status: 400 });
  }

  const pastCompaniesRes = parseStringArray(
    payload.pastCompanies,
    "pastCompanies"
  );
  if (!pastCompaniesRes.ok) {
    return NextResponse.json(
      { error: pastCompaniesRes.error },
      { status: 400 }
    );
  }

  const skillsRes = parseStringArray(payload.skills, "skills");
  if (!skillsRes.ok) {
    return NextResponse.json({ error: skillsRes.error }, { status: 400 });
  }

  const interestsRes = parseStringArray(payload.interests, "interests");
  if (!interestsRes.ok) {
    return NextResponse.json({ error: interestsRes.error }, { status: 400 });
  }

  const cookieStore = await cookies();
  const existingSid = cookieStore.get(SESSION_COOKIE_NAME)?.value?.trim();
  const sid =
    existingSid && existingSid.length <= 100
      ? existingSid
      : crypto.randomUUID();

  try {
    await db.appUser.upsert({
      where: { sessionId: sid },
      update: {
        name: nameRes.value,
        email: emailRes.value,
        city: cityRes.value,
        education: educationRes.value,
        pastCompanies: pastCompaniesRes.value,
        skills: skillsRes.value,
        interests: interestsRes.value,
      },
      create: {
        sessionId: sid,
        name: nameRes.value,
        email: emailRes.value,
        city: cityRes.value,
        education: educationRes.value,
        pastCompanies: pastCompaniesRes.value,
        skills: skillsRes.value,
        interests: interestsRes.value,
      },
    });
  } catch {
    return NextResponse.json(
      {
        error:
          "Unable to save your profile to the database right now. Please try again.",
      },
      { status: 500 }
    );
  }

  const response = NextResponse.json({ ok: true });
  response.cookies.set(SESSION_COOKIE_NAME, sid, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: THIRTY_DAYS_SECONDS,
  });
  return response;
}
