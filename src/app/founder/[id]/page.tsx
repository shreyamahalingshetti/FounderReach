// Step 3: Founder and startup profile view with verified public facts and sources
"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { getStatusLabel } from "@/lib/status";

interface FounderDetail {
  id: string;
  name: string;
  role: string;
  education: string[];
  pastCompanies: string[];
  skills: string[];
  interests: string[];
  city: string | null;
  bio: string | null;
  sourceUrl: string;
}

interface StartupDetail {
  name: string;
  domain: string;
  website: string | null;
  sector: string;
  stage: string | null;
  city: string | null;
  description: string;
  whyWorkHere: string;
  sourceUrl: string;
}

interface FounderProfileResponse {
  founder: FounderDetail;
  startup: StartupDetail;
  score: number;
  reasons: string[];
  existingOutreach: {
    id: string;
    status: string;
  } | null;
}

function buildFallbackDescription(startup: StartupDetail): string | null {
  const name = startup.name.trim();
  if (!name) return null;
  const sector = startup.sector.trim();
  const city = startup.city?.trim() ?? "";

  const subject = sector
    ? `${name} is a ${sector} startup`
    : `${name} is a startup`;
  const location = city ? ` based in ${city}` : "";
  return `${subject}${location}.`;
}

function getWebsiteFromDomain(domain: string): string | null {
  const cleaned = domain.trim().replace(/^https?:\/\//i, "");
  return cleaned ? `https://${cleaned}` : null;
}

function ChipSection({
  label,
  items,
  showEmptyFallback = false,
}: {
  label: string;
  items: string[];
  showEmptyFallback?: boolean;
}) {
  const cleanItems = items.map((item) => item.trim()).filter(Boolean);
  if (cleanItems.length === 0 && !showEmptyFallback) {
    return null;
  }

  return (
    <div className="space-y-1.5">
      <h3 className="text-xs font-medium uppercase tracking-wider text-zinc-500">
        {label}
      </h3>
      {cleanItems.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {cleanItems.map((item, idx) => (
            <span
              key={`${item}-${idx}`}
              className="rounded-full border border-zinc-200 bg-zinc-100 px-2.5 py-0.5 text-xs text-zinc-800"
            >
              {item}
            </span>
          ))}
        </div>
      ) : (
        <p className="text-sm text-zinc-400">Not publicly listed</p>
      )}
    </div>
  );
}

function ProfileSkeleton() {
  return (
    <div className="space-y-6">
      <div className="animate-pulse rounded-2xl border border-zinc-200 bg-white p-6 shadow-xs">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-2">
            <div className="h-7 w-52 rounded bg-zinc-200" />
            <div className="h-4 w-64 rounded bg-zinc-100" />
          </div>
          <div className="h-7 w-20 rounded-full bg-zinc-200" />
        </div>
        <div className="mt-4 flex gap-2">
          <div className="h-6 w-20 rounded-full bg-zinc-100" />
          <div className="h-6 w-20 rounded-full bg-zinc-100" />
          <div className="h-6 w-24 rounded-full bg-zinc-100" />
        </div>
      </div>

      <div className="animate-pulse rounded-2xl border border-zinc-200 bg-white p-6 shadow-xs space-y-3">
        <div className="h-5 w-36 rounded bg-zinc-200" />
        <div className="h-4 w-3/4 rounded bg-zinc-100" />
        <div className="h-4 w-2/3 rounded bg-zinc-100" />
      </div>

      <div className="animate-pulse rounded-2xl border border-zinc-200 bg-white p-6 shadow-xs space-y-4">
        <div className="h-5 w-32 rounded bg-zinc-200" />
        <div className="h-4 w-1/2 rounded bg-zinc-100" />
        <div className="h-4 w-2/3 rounded bg-zinc-100" />
      </div>
    </div>
  );
}

function FounderPageContent() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const founderId = params?.id ?? "";

  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<FounderProfileResponse | null>(null);
  const [isCreatingDraft, setIsCreatingDraft] = useState(false);

  useEffect(() => {
    if (!founderId) return;
    let active = true;

    fetch(`/api/founder/${encodeURIComponent(founderId)}`)
      .then(async (res) => {
        if (res.status === 401) {
          router.replace("/?notice=no-profile");
          return null;
        }
        if (res.status === 404) {
          if (active) setNotFound(true);
          return null;
        }
        const json = await res.json();
        if (!res.ok) {
          throw new Error(json?.error ?? "Failed to load founder profile.");
        }
        return json as FounderProfileResponse;
      })
      .then((json) => {
        if (active && json) setData(json);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(
          err instanceof Error
            ? err.message
            : "Could not load founder profile."
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [founderId, router]);

  async function handleDraftEmail() {
    if (!data) return;
    setError(null);
    setIsCreatingDraft(true);

    try {
      const res = await fetch("/api/outreach", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ founderId: data.founder.id }),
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

      router.push(`/review/${data.founder.id}`);
    } catch {
      setError("Network error while preparing your draft.");
    } finally {
      setIsCreatingDraft(false);
    }
  }

  return (
    <main className="min-h-screen bg-zinc-50 px-4 py-10 text-zinc-900">
      <div className="mx-auto max-w-3xl space-y-6">
        <div className="flex items-center justify-between gap-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
            Step 3 of 5 · Founder profile
          </p>
          <Link
            href="/matches"
            className="text-sm font-medium text-zinc-600 hover:text-zinc-900"
          >
            ← Back to matches
          </Link>
        </div>

        {loading ? (
          <ProfileSkeleton />
        ) : notFound ? (
          <section className="rounded-2xl border border-zinc-200 bg-white p-8 text-center shadow-xs">
            <h1 className="text-lg font-semibold text-zinc-900">
              Founder not found
            </h1>
            <p className="mt-2 text-sm text-zinc-600">
              We couldn&apos;t find a founder profile with that ID in the
              current database.
            </p>
            <Link
              href="/matches"
              className="mt-5 inline-flex items-center justify-center rounded-xl bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-800"
            >
              Back to matches
            </Link>
          </section>
        ) : error && !data ? (
          <div
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
          >
            {error}
          </div>
        ) : data ? (() => {
          const founderCity =
            data.founder.city?.trim() || data.startup.city?.trim() || "";
          const founderBio = data.founder.bio?.trim() || "";
          const aboutDescription =
            data.startup.description.trim() ||
            buildFallbackDescription(data.startup);
          const websiteUrl = getWebsiteFromDomain(data.startup.domain);
          const whyWorkHere = data.startup.whyWorkHere.trim();

          return (
            <>
            {error && (
              <div
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
              >
                {error}
              </div>
            )}

            <header className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-xs">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">
                    {data.founder.name}
                  </h1>
                  <p className="mt-1 text-sm text-zinc-600">
                    {data.founder.role} at{" "}
                    <span className="font-medium text-zinc-900">
                      {data.startup.name}
                    </span>
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {data.existingOutreach && (
                    <span className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800">
                      {getStatusLabel(data.existingOutreach.status)}
                    </span>
                  )}
                  <span className="inline-flex items-center rounded-full bg-zinc-900 px-3 py-1 text-xs font-semibold text-white">
                    Score {data.score}
                  </span>
                </div>
              </div>

              <div className="mt-4 flex flex-wrap gap-2">
                {data.startup.sector.trim() && (
                  <span className="rounded-full border border-zinc-200 bg-zinc-50 px-2.5 py-0.5 text-xs font-medium text-zinc-700">
                    {data.startup.sector}
                  </span>
                )}
                {data.startup.stage?.trim() && (
                  <span className="rounded-full border border-zinc-200 bg-zinc-50 px-2.5 py-0.5 text-xs font-medium text-zinc-700">
                    {data.startup.stage}
                  </span>
                )}
                {data.startup.city?.trim() && (
                  <span className="rounded-full border border-zinc-200 bg-zinc-50 px-2.5 py-0.5 text-xs text-zinc-600">
                    {data.startup.city}
                  </span>
                )}
              </div>
            </header>

            <section className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-xs space-y-3">
              <h2 className="text-base font-semibold text-zinc-900">
                Why this match
              </h2>
              {data.reasons.length > 0 ? (
                <ul className="list-disc space-y-1.5 pl-5 text-sm text-zinc-700">
                  {data.reasons.map((reason, idx) => (
                    <li key={idx}>{reason}</li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-zinc-400">
                  No direct background overlap matched yet.
                </p>
              )}
            </section>

            <section className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-xs space-y-5">
              <h2 className="text-base font-semibold text-zinc-900">
                Background
              </h2>

              <div className="grid gap-5 sm:grid-cols-2">
                <ChipSection
                  label="Education"
                  items={data.founder.education}
                  showEmptyFallback
                />
                <ChipSection
                  label="Past companies"
                  items={data.founder.pastCompanies}
                  showEmptyFallback
                />
                <ChipSection label="Skills" items={data.founder.skills} />
                <ChipSection
                  label="Interests"
                  items={data.founder.interests}
                />
              </div>

              {founderCity && (
                <div className="space-y-1.5">
                  <h3 className="text-xs font-medium uppercase tracking-wider text-zinc-500">
                    City
                  </h3>
                  <p className="text-sm text-zinc-800">{founderCity}</p>
                </div>
              )}

              {founderBio && (
                <div className="space-y-1.5">
                  <h3 className="text-xs font-medium uppercase tracking-wider text-zinc-500">
                    Bio
                  </h3>
                  <p className="text-sm leading-relaxed text-zinc-700">
                    {founderBio}
                  </p>
                </div>
              )}
            </section>

            <section className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-xs space-y-4">
              <h2 className="text-base font-semibold text-zinc-900">
                About {data.startup.name}
              </h2>
              {aboutDescription && (
                <p className="text-sm leading-relaxed text-zinc-700">
                  {aboutDescription}
                </p>
              )}

              {websiteUrl && (
                <div className="space-y-1">
                  <h3 className="text-xs font-medium uppercase tracking-wider text-zinc-500">
                    Website
                  </h3>
                  <a
                    href={websiteUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-block text-sm font-medium text-zinc-800 underline underline-offset-4 hover:text-zinc-600"
                  >
                    {websiteUrl}
                  </a>
                </div>
              )}

              {whyWorkHere && (
                <div className="space-y-1">
                  <h3 className="text-xs font-medium uppercase tracking-wider text-zinc-500">
                    Why work here
                  </h3>
                  <p className="text-sm leading-relaxed text-zinc-700">
                    {whyWorkHere}
                  </p>
                </div>
              )}
            </section>

            <section className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-xs space-y-3">
              <h2 className="text-base font-semibold text-zinc-900">Sources</h2>
              <p className="text-sm text-zinc-600">
                Facts on this page come from these public pages.
              </p>
              <ul className="space-y-1.5 text-sm">
                <li>
                  <span className="font-medium text-zinc-700">Founder: </span>
                  <a
                    href={data.founder.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="break-all text-zinc-800 underline underline-offset-4 hover:text-zinc-600"
                  >
                    {data.founder.sourceUrl}
                  </a>
                </li>
                <li>
                  <span className="font-medium text-zinc-700">Startup: </span>
                  <a
                    href={data.startup.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="break-all text-zinc-800 underline underline-offset-4 hover:text-zinc-600"
                  >
                    {data.startup.sourceUrl}
                  </a>
                </li>
              </ul>
            </section>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <Link
                href="/matches"
                className="inline-flex items-center justify-center rounded-xl border border-zinc-300 bg-white px-4 py-2.5 text-sm font-medium text-zinc-800 hover:bg-zinc-50"
              >
                Back to matches
              </Link>
              <button
                type="button"
                disabled={isCreatingDraft}
                onClick={() => void handleDraftEmail()}
                className="inline-flex items-center justify-center rounded-xl bg-zinc-900 px-5 py-2.5 text-sm font-medium text-white transition hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isCreatingDraft
                  ? "Opening draft..."
                  : data.existingOutreach
                  ? "Continue draft"
                  : "Draft email"}
              </button>
            </div>
          </>
          );
        })() : null}
      </div>
    </main>
  );
}

export default function FounderPage() {
  return (
    <Suspense
      fallback={
        <main className="min-h-screen bg-zinc-50 px-4 py-10 text-zinc-900">
          <div className="mx-auto max-w-3xl space-y-6">
            <ProfileSkeleton />
          </div>
        </main>
      }
    >
      <FounderPageContent />
    </Suspense>
  );
}
