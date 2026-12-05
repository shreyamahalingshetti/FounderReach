// Step 1: Add background (Upload CV or Fill manually) and confirm verified facts
"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ChipInput } from "@/components/ChipInput";
import { MAX_CHIPS, MAX_PROFILE_STRING_LENGTH } from "@/lib/limits";

function dedupeAndCapChips(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const cleaned = item.trim().slice(0, MAX_PROFILE_STRING_LENGTH);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(cleaned);
      if (out.length >= MAX_CHIPS) break;
    }
  }
  return out;
}

type Mode = "upload" | "manual";

interface DictionariesResponse {
  colleges: string[];
  companies: string[];
  skills: string[];
  cities: string[];
  sectors: string[];
}

interface ProfileFormState {
  name: string;
  email: string;
  city: string;
  education: string[];
  pastCompanies: string[];
  skills: string[];
  interests: string[];
}

const EMPTY_PROFILE: ProfileFormState = {
  name: "",
  email: "",
  city: "",
  education: [],
  pastCompanies: [],
  skills: [],
  interests: [],
};

const EMPTY_DICTS: DictionariesResponse = {
  colleges: [],
  companies: [],
  skills: [],
  cities: [],
  sectors: [],
};

export default function HomePage() {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [mode, setMode] = useState<Mode>("upload");
  const [hasExtracted, setHasExtracted] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [isParsing, setIsParsing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);

  const [profile, setProfile] = useState<ProfileFormState>(EMPTY_PROFILE);
  const [dicts, setDicts] = useState<DictionariesResponse>(EMPTY_DICTS);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("notice") === "no-profile") {
      setInfoMessage(
        "Please add your background first so we can find your matches."
      );
    }

    let active = true;
    fetch("/api/dictionaries")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: DictionariesResponse | null) => {
        if (active && data) setDicts(data);
      })
      .catch(() => {
        // Suggestions remain optional if dictionaries fail to load
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleFileUpload(file: File) {
    setErrorMessage(null);
    setInfoMessage(null);

    if (
      file.type !== "application/pdf" &&
      !file.name.toLowerCase().endsWith(".pdf")
    ) {
      setErrorMessage("Please upload a PDF file (.pdf).");
      return;
    }

    if (file.size > 2 * 1024 * 1024) {
      setErrorMessage("File is larger than 2 MB. Please choose a smaller PDF.");
      return;
    }

    setFileName(file.name);
    setIsParsing(true);

    try {
      const formData = new FormData();
      formData.append("file", file);

      const res = await fetch("/api/parse-resume", {
        method: "POST",
        body: formData,
      });
      const data = await res.json();

      if (!res.ok) {
        setErrorMessage(data?.error ?? "Could not parse your PDF.");
        return;
      }

      const facts = data?.facts ?? {};
      setProfile({
        name: typeof facts.name === "string" ? facts.name : "",
        email: typeof facts.email === "string" ? facts.email : "",
        city: typeof facts.city === "string" ? facts.city : "",
        education: dedupeAndCapChips(facts.education),
        pastCompanies: dedupeAndCapChips(facts.pastCompanies),
        skills: dedupeAndCapChips(facts.skills),
        interests: dedupeAndCapChips(facts.interests),
      });

      setHasExtracted(true);

      if (data?.scanned) {
        setInfoMessage(
          data.message ??
            "This looks like a scanned PDF. Please fill in your details manually below."
        );
      }
    } catch {
      setErrorMessage("Network error while uploading your PDF. Please try again.");
    } finally {
      setIsParsing(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMessage(null);
    setIsSaving(true);

    try {
      const res = await fetch("/api/profile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(profile),
      });
      const data = await res.json();

      if (!res.ok) {
        setErrorMessage(data?.error ?? "Failed to save your background.");
        return;
      }

      router.push("/matches");
    } catch {
      setErrorMessage("Network error while saving your background.");
    } finally {
      setIsSaving(false);
    }
  }

  const showReviewForm = mode === "manual" || hasExtracted;

  return (
    <main className="min-h-screen bg-zinc-50 px-4 py-10 text-zinc-900">
      <div className="mx-auto max-w-2xl space-y-6">
        <header className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
            Step 1 of 5 · Add your background
          </p>
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-900 sm:text-3xl">
            FounderReach
          </h1>
          <p className="text-sm text-zinc-600">
            Match with founders based on verified shared background. No AI
            hallucinations, no resume storage.
          </p>
        </header>

        <div className="inline-flex rounded-xl border border-zinc-200 bg-white p-1 shadow-xs">
          <button
            type="button"
            onClick={() => {
              setMode("upload");
              setErrorMessage(null);
            }}
            className={`rounded-lg px-4 py-2 text-sm font-medium transition ${
              mode === "upload"
                ? "bg-zinc-900 text-white"
                : "text-zinc-600 hover:text-zinc-900"
            }`}
          >
            Upload CV
          </button>
          <button
            type="button"
            onClick={() => {
              setMode("manual");
              setErrorMessage(null);
            }}
            className={`rounded-lg px-4 py-2 text-sm font-medium transition ${
              mode === "manual"
                ? "bg-zinc-900 text-white"
                : "text-zinc-600 hover:text-zinc-900"
            }`}
          >
            Fill manually
          </button>
        </div>

        {mode === "upload" && (
          <section className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-xs">
            <input
              ref={fileInputRef}
              type="file"
              accept="application/pdf,.pdf"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleFileUpload(file);
                e.target.value = "";
              }}
            />

            <div
              role="button"
              tabIndex={0}
              onClick={() => fileInputRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                const file = e.dataTransfer.files?.[0];
                if (file) void handleFileUpload(file);
              }}
              className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-10 text-center transition ${
                isDragging
                  ? "border-zinc-900 bg-zinc-100"
                  : "border-zinc-300 bg-zinc-50 hover:border-zinc-400"
              }`}
            >
              {isParsing ? (
                <div className="space-y-2">
                  <div className="mx-auto h-6 w-6 animate-spin rounded-full border-2 border-zinc-300 border-t-zinc-900" />
                  <p className="text-sm font-medium text-zinc-800">
                    Reading {fileName ?? "PDF"}...
                  </p>
                  <p className="text-xs text-zinc-500">
                    Extracting verified facts locally without storing your file.
                  </p>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <p className="text-sm font-medium text-zinc-900">
                    Drop your PDF resume here, or click to browse
                  </p>
                  <p className="text-xs text-zinc-500">
                    PDF only · Max 2 MB · File is discarded immediately after
                    extraction
                  </p>
                  {fileName && (
                    <p className="pt-1 text-xs font-medium text-zinc-700">
                      Last uploaded: {fileName}
                    </p>
                  )}
                </div>
              )}
            </div>
          </section>
        )}

        {errorMessage && (
          <div
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
          >
            {errorMessage}
          </div>
        )}

        {infoMessage && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            {infoMessage}
          </div>
        )}

        {showReviewForm && (
          <form
            onSubmit={handleSubmit}
            className="space-y-6 rounded-2xl border border-zinc-200 bg-white p-6 shadow-xs"
          >
            <h2 className="text-base font-semibold text-zinc-900">
              Here&apos;s what we found. Fix anything wrong. Every email is built
              only from these facts.
            </h2>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label
                  htmlFor="profile-name"
                  className="block text-sm font-medium text-zinc-800"
                >
                  Name
                </label>
                <input
                  id="profile-name"
                  type="text"
                  maxLength={MAX_PROFILE_STRING_LENGTH}
                  value={profile.name}
                  onChange={(e) =>
                    setProfile((prev) => ({ ...prev, name: e.target.value }))
                  }
                  placeholder="Aarav Sharma"
                  className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-900 focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="profile-city"
                  className="block text-sm font-medium text-zinc-800"
                >
                  City
                </label>
                <input
                  id="profile-city"
                  type="text"
                  list="city-suggestions"
                  maxLength={MAX_PROFILE_STRING_LENGTH}
                  value={profile.city}
                  onChange={(e) =>
                    setProfile((prev) => ({ ...prev, city: e.target.value }))
                  }
                  placeholder="Bengaluru"
                  className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-900 focus:outline-none"
                />
                <datalist id="city-suggestions">
                  {dicts.cities.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="profile-email"
                className="block text-sm font-medium text-zinc-800"
              >
                Email{" "}
                <span className="font-normal text-zinc-500">
                  (used only for test sends to yourself)
                </span>
              </label>
              <input
                id="profile-email"
                type="email"
                maxLength={MAX_PROFILE_STRING_LENGTH}
                value={profile.email}
                onChange={(e) =>
                  setProfile((prev) => ({ ...prev, email: e.target.value }))
                }
                placeholder="you@example.com"
                className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-900 focus:outline-none"
              />
            </div>

            <ChipInput
              label="Education"
              placeholder="Add college (e.g. IIT Madras)"
              values={profile.education}
              suggestions={dicts.colleges}
              maxItems={MAX_CHIPS}
              onChange={(education) =>
                setProfile((prev) => ({ ...prev, education }))
              }
            />

            <ChipInput
              label="Past companies"
              placeholder="Add company (e.g. Razorpay)"
              values={profile.pastCompanies}
              suggestions={dicts.companies}
              maxItems={MAX_CHIPS}
              onChange={(pastCompanies) =>
                setProfile((prev) => ({ ...prev, pastCompanies }))
              }
            />

            <ChipInput
              label="Skills"
              placeholder="Add skill (e.g. React, TypeScript)"
              values={profile.skills}
              suggestions={dicts.skills}
              maxItems={MAX_CHIPS}
              onChange={(skills) => setProfile((prev) => ({ ...prev, skills }))}
            />

            <ChipInput
              label="Interests (sectors)"
              placeholder="Add sector (e.g. fintech, devtools)"
              values={profile.interests}
              suggestions={dicts.sectors}
              maxItems={MAX_CHIPS}
              onChange={(interests) =>
                setProfile((prev) => ({ ...prev, interests }))
              }
            />

            <div className="flex items-center justify-end pt-2">
              <button
                type="submit"
                disabled={isSaving}
                className="inline-flex items-center justify-center rounded-xl bg-zinc-900 px-5 py-2.5 text-sm font-medium text-white transition hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isSaving ? "Saving..." : "Find people"}
              </button>
            </div>
          </form>
        )}
      </div>
    </main>
  );
}
