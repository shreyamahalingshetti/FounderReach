// GET /api/dictionaries: returns canonical suggestion lists for step 1 autocomplete
import { NextResponse } from "next/server";
import { DICTIONARIES } from "@/lib/dictionaries";

export async function GET() {
  return NextResponse.json({
    colleges: DICTIONARIES.colleges.map((e) => e.name),
    companies: DICTIONARIES.companies.map((e) => e.name),
    skills: DICTIONARIES.skills.map((e) => e.name),
    cities: DICTIONARIES.cities.map((e) => e.name),
    sectors: DICTIONARIES.sectors.map((e) => e.name),
  });
}
