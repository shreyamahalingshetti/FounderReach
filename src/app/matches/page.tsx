// Step 2: Ranked list of matched startups and founders
"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

interface ProfileSummary {
  name: string | null;
  city: string | null;
  education: string[];
  pastCompanies: string[];
  skills: string[];
  interests: string[];
}

interface MatchItem {
  id: string;
  founderName: string;
  role: string;
  startupName: string;
  sector: string;
  stage: string | null;
  city: string | null;
  score: number;
  reasons: string[];
}

function SkeletonCard() {
  return (
    <div className="animate-pulse rounded-2xl border border-zinc-200 bg-white p-6 shadow-xs">
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-2">
          <div className="h-5 w-44 rounded bg-zinc-200" />
          <div className="h-4 w-60 rounded bg-zinc-100" />
        </div>
        <div className="h-7 w-16 rounded-full bg-zinc-200" />
      </div>
      <div className="mt-4 flex gap-2">
        <div className="h-6 w-20 rounded-full bg-zinc-100" />
        <div className="h-6 w-20 rounded-full bg-zinc-100" />
      </div>
      <div className="mt-4 space-y-2">
        <div className="h-3.5 w-3/4 rounded bg-zinc-100" />
        <div className="h-3.5 w-2/3 rounded bg-zinc-100" />
      </div>
      <div className="mt-5 flex gap-3">
        <div className="h-9 w-28 rounded-lg bg-zinc-200" />
        <div className="h-9 w-28 rounded-lg bg-zinc-100" />
      </div>
    </div>
  );
}

export default function MatchesPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [profile, setProfile] = useState<ProfileSummary | null>(null);
  const [matches, setMatches] = useState<MatchItem[]>([]);
  const [draftingId, setDraftingId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    fetch("/api/match")
      .then(async (res) => {
        if (res.status === 401) {
          router.replace("/?notice=no-profile");
          return null;
        }
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data?.error ?? "Failed to load matches.");
        }
        return data as { profile: ProfileSummary; matches: MatchItem[] };
      })
      .then((data) => {
        if (!active || !data) return;
        setProfile(data.profile);
        setMatches(data.matches);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(
          err instanceof Error ? err.message : "Could not load your matches."
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [router]);

  async function handleDraftEmail(founderId: string) {
    setError(null);
    setDraftingId(founderId);

    try {
      const res = await fetch("/api/outreach", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ founderId }),
      });

      if (res.status === 401) {
        router.replace("/?notice=no-profile");
        return;
      }

      const json = await res.json();
      if (!res.ok) {
        setError(json?.error ?? "Could not create outreach draft.");
        return;
      }

      router.push(`/review/${founderId}`);
    } catch {
      setError("Network error while preparing your draft.");
    } finally {
      setDraftingId(null);
    }
  }

  const factChips = profile
    ? [
        ...profile.education,
        ...profile.pastCompanies,
        ...profile.skills,
        ...profile.interests,
        ...(profile.city ? [profile.city] : []),
      ]
    : [];

  return (
    <main className="min-h-screen bg-zinc-50 px-4 py-10 text-zinc-900">
      <div className="mx-auto max-w-3xl space-y-6">
        <header className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
            Step 2 of 5 · Ranked matches
          </p>
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight text-zinc-900 sm:text-3xl">
                Your matches
              </h1>
              <p className="mt-1 text-sm text-zinc-600">
                Ranked by what you have in common
              </p>
            </div>
            <Link
              href="/tracker"
              className="text-sm font-medium text-zinc-600 hover:text-zinc-900"
            >
              Outreach tracker →
            </Link>
          </div>
        </header>

        {profile && (
          <section className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-xs">
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-medium uppercase tracking-wider text-zinc-500">
                Your confirmed facts
              </span>
              <Link
                href="/"
                className="text-xs font-medium text-zinc-800 underline underline-offset-4 hover:text-zinc-600"
              >
                Edit
              </Link>
            </div>
            {factChips.length > 0 ? (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {factChips.map((chip, idx) => (
                  <span
                    key={`${chip}-${idx}`}
                    className="rounded-full border border-zinc-200 bg-zinc-100 px-2.5 py-0.5 text-xs text-zinc-700"
                  >
                    {chip}
                  </span>
                ))}
              </div>
            ) : (
              <p className="mt-2 text-xs text-zinc-500">
                No background facts added yet.
              </p>
            )}
          </section>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
          >
            {error}
          </div>
        )}

        {loading ? (
          <div className="space-y-4">
            <SkeletonCard />
            <SkeletonCard />
            <SkeletonCard />
          </div>
        ) : !error && matches.length === 0 ? (
          <section className="rounded-2xl border border-zinc-200 bg-white p-8 text-center shadow-xs">
            <h2 className="text-base font-semibold text-zinc-900">
              No strong overlap found yet
            </h2>
            <p className="mx-auto mt-2 max-w-md text-sm text-zinc-600">
              Your profile has little overlap with the current database. Try
              adding a few more skills, past companies, or sector interests so we
              can surface real shared facts.
            </p>
            <Link
              href="/"
              className="mt-5 inline-flex items-center justify-center rounded-xl bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-800"
            >
              Update background
            </Link>
          </section>
        ) : (
          <section className="space-y-4">
            {matches.map((match) => (
              <article
                key={match.id}
                className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-xs transition hover:border-zinc-300"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-semibold text-zinc-900">
                      {match.founderName}
                    </h2>
                    <p className="text-sm text-zinc-600">
                      {match.role} at{" "}
                      <span className="font-medium text-zinc-800">
                        {match.startupName}
                      </span>
                    </p>
                  </div>
                  <span className="inline-flex items-center rounded-full bg-zinc-900 px-3 py-1 text-xs font-semibold text-white">
                    Score {match.score}
                  </span>
                </div>

                <div className="mt-3 flex flex-wrap gap-2">
                  <span className="rounded-full border border-zinc-200 bg-zinc-50 px-2.5 py-0.5 text-xs font-medium text-zinc-700">
                    {match.sector}
                  </span>
                  {match.stage && (
                    <span className="rounded-full border border-zinc-200 bg-zinc-50 px-2.5 py-0.5 text-xs font-medium text-zinc-700">
                      {match.stage}
                    </span>
                  )}
                  {match.city && (
                    <span className="rounded-full border border-zinc-200 bg-zinc-50 px-2.5 py-0.5 text-xs text-zinc-600">
                      {match.city}
                    </span>
                  )}
                </div>

                <ul className="mt-4 list-disc space-y-1 pl-5 text-sm text-zinc-700">
                  {match.reasons.map((reason, idx) => (
                    <li key={idx}>{reason}</li>
                  ))}
                </ul>

                <div className="mt-5 flex flex-wrap gap-3">
                  <Link
                    href={`/founder/${match.id}`}
                    className="inline-flex items-center justify-center rounded-xl border border-zinc-300 bg-white px-4 py-2 text-sm font-medium text-zinc-800 hover:bg-zinc-50"
                  >
                    View profile
                  </Link>
                  <button
                    type="button"
                    disabled={draftingId === match.id}
                    onClick={() => void handleDraftEmail(match.id)}
                    className="inline-flex items-center justify-center rounded-xl bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {draftingId === match.id
                      ? "Opening draft..."
                      : "Draft email"}
                  </button>
                </div>
              </article>
            ))}
          </section>
        )}
      </div>
    </main>
  );
}
