// Step 4: Review, edit, and test-send outreach email (drafts only sent to user's own email)
"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { countWords, type EmailIntent, validateDraft } from "@/lib/email-template";
import { getStatusLabel } from "@/lib/status";

interface OutreachReviewData {
  outreach: {
    id: string;
    founderId: string;
    founderName: string;
    founderRole: string;
    emailMasked: string | null;
    emailStatus: string;
    emailMethod: string | null;
    startupName: string;
    startupSector: string;
    subject: string;
    body: string;
    status: string;
    matchReasons: string[];
  };
  user: {
    name: string | null;
    email: string | null;
  };
}

const INTENT_OPTIONS: Array<{ value: EmailIntent; label: string }> = [
  { value: "chat", label: "15-minute chat" },
  { value: "roles", label: "Internships or roles" },
  { value: "advice", label: "Brief advice" },
];

function ReviewSkeleton() {
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <div className="animate-pulse space-y-4 rounded-2xl border border-zinc-200 bg-white p-6 shadow-xs lg:col-span-2">
        <div className="h-5 w-48 rounded bg-zinc-200" />
        <div className="h-10 w-full rounded-lg bg-zinc-100" />
        <div className="h-52 w-full rounded-lg bg-zinc-100" />
      </div>
      <div className="animate-pulse space-y-3 rounded-2xl border border-zinc-200 bg-white p-6 shadow-xs">
        <div className="h-5 w-40 rounded bg-zinc-200" />
        <div className="h-4 w-full rounded bg-zinc-100" />
        <div className="h-4 w-5/6 rounded bg-zinc-100" />
      </div>
    </div>
  );
}

function ReviewPageContent() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const founderId = params?.id ?? "";

  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [sendOutcome, setSendOutcome] = useState<{
    mode: "smtp" | "preview" | "simulated";
    previewUrl?: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  const [outreachId, setOutreachId] = useState<string | null>(null);
  const [founderName, setFounderName] = useState("");
  const [founderRole, setFounderRole] = useState("");
  const [founderEmailMasked, setFounderEmailMasked] = useState<string | null>(
    null
  );
  const [founderEmailStatus, setFounderEmailStatus] = useState("UNVERIFIED");
  const [founderEmailMethod, setFounderEmailMethod] = useState<string | null>(
    null
  );
  const [startupName, setStartupName] = useState("");
  const [outreachStatus, setOutreachStatus] = useState("DRAFTED");
  const [userName, setUserName] = useState<string | null>(null);
  const [userEmail, setUserEmail] = useState<string | null>(null);

  const [intent, setIntent] = useState<EmailIntent>("chat");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [factsUsed, setFactsUsed] = useState<string[]>([]);

  const [isGenerating, setIsGenerating] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isSending, setIsSending] = useState(false);

  useEffect(() => {
    if (!founderId) return;
    let active = true;

    async function loadReview() {
      try {
        const createRes = await fetch("/api/outreach", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ founderId }),
        });

        if (createRes.status === 401) {
          router.replace("/?notice=no-profile");
          return;
        }
        if (createRes.status === 404) {
          if (active) setNotFound(true);
          return;
        }

        const createJson = await createRes.json();
        if (!createRes.ok || !createJson?.id) {
          throw new Error(createJson?.error ?? "Could not open outreach draft.");
        }

        const id = createJson.id as string;
        const getRes = await fetch(`/api/outreach/${encodeURIComponent(id)}`);
        if (getRes.status === 401) {
          router.replace("/?notice=no-profile");
          return;
        }
        if (getRes.status === 404) {
          if (active) setNotFound(true);
          return;
        }

        const data = (await getRes.json()) as OutreachReviewData;
        if (!getRes.ok) {
          throw new Error(
            (data as unknown as { error?: string })?.error ??
              "Could not load outreach draft."
          );
        }

        if (!active) return;

        setOutreachId(data.outreach.id);
        setFounderName(data.outreach.founderName);
        setFounderRole(data.outreach.founderRole);
        setFounderEmailMasked(data.outreach.emailMasked ?? null);
        setFounderEmailStatus(data.outreach.emailStatus ?? "UNVERIFIED");
        setFounderEmailMethod(data.outreach.emailMethod ?? null);
        setStartupName(data.outreach.startupName);
        setOutreachStatus(data.outreach.status);
        setUserName(data.user.name);
        setUserEmail(data.user.email);
        setSubject(data.outreach.subject);
        setBody(data.outreach.body);
        setFactsUsed(data.outreach.matchReasons.slice(0, 2));

        // Auto-generate initial draft with intent "chat" if body is empty and user has a name
        if (!data.outreach.body.trim() && data.user.name?.trim()) {
          setIsGenerating(true);
          const draftRes = await fetch(
            `/api/outreach/${encodeURIComponent(data.outreach.id)}/draft`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ intent: "chat" }),
            }
          );
          const draftJson = await draftRes.json();
          if (active && draftRes.ok) {
            setSubject(draftJson.subject ?? "");
            setBody(draftJson.body ?? "");
            if (Array.isArray(draftJson.factsUsed)) {
              setFactsUsed(draftJson.factsUsed);
            }
          } else if (active && !draftRes.ok) {
            setError(draftJson?.error ?? "Could not generate initial draft.");
          }
          if (active) setIsGenerating(false);
        }
      } catch (err: unknown) {
        if (!active) return;
        setError(
          err instanceof Error ? err.message : "Failed to load review page."
        );
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadReview();

    return () => {
      active = false;
    };
  }, [founderId, router]);

  async function handleRegenerate() {
    if (!outreachId) return;
    if (
      body.trim().length > 0 &&
      !window.confirm(
        "Regenerating will replace your current subject and body edits. Continue?"
      )
    ) {
      return;
    }

    setError(null);
    setStatusMessage(null);
    setIsGenerating(true);

    try {
      const res = await fetch(
        `/api/outreach/${encodeURIComponent(outreachId)}/draft`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ intent }),
        }
      );
      if (res.status === 401) {
        router.replace("/?notice=no-profile");
        return;
      }
      const json = await res.json();
      if (!res.ok) {
        setError(json?.error ?? "Could not regenerate draft.");
        return;
      }
      setSubject(json.subject ?? "");
      setBody(json.body ?? "");
      if (Array.isArray(json.factsUsed)) {
        setFactsUsed(json.factsUsed);
      }
      setStatusMessage("Draft regenerated.");
    } catch {
      setError("Network error while regenerating draft.");
    } finally {
      setIsGenerating(false);
    }
  }

  async function saveEdits(): Promise<boolean> {
    if (!outreachId) return false;
    const res = await fetch(
      `/api/outreach/${encodeURIComponent(outreachId)}/draft`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subject, body }),
      }
    );
    if (res.status === 401) {
      router.replace("/?notice=no-profile");
      return false;
    }
    const json = await res.json();
    if (!res.ok) {
      setError(json?.error ?? "Could not save draft.");
      return false;
    }
    return true;
  }

  async function handleSave() {
    setError(null);
    setStatusMessage(null);
    setIsSaving(true);
    try {
      const ok = await saveEdits();
      if (ok) setStatusMessage("Draft saved.");
    } catch {
      setError("Network error while saving draft.");
    } finally {
      setIsSaving(false);
    }
  }

  async function handleSendTest() {
    if (!outreachId) return;
    setError(null);
    setStatusMessage(null);
    setSendOutcome(null);

    const localProblems = validateDraft(body);
    if (localProblems.length > 0) {
      setError(localProblems[0]);
      return;
    }

    setIsSending(true);
    try {
      const saved = await saveEdits();
      if (!saved) return;

      const res = await fetch("/api/send-test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ outreachId }),
      });

      if (res.status === 401) {
        router.replace("/?notice=no-profile");
        return;
      }

      const json = await res.json();

      if (res.status === 429) {
        setError(
          json?.error ??
            "You have reached the daily limit of 5 test sends. Try again tomorrow."
        );
        return;
      }

      if (!res.ok) {
        setError(json?.error ?? "Could not send test email.");
        return;
      }

      setOutreachStatus("SENT");
      const mode =
        json?.mode === "preview" || json?.mode === "simulated"
          ? json.mode
          : "smtp";
      setSendOutcome({
        mode,
        previewUrl:
          typeof json?.previewUrl === "string" ? json.previewUrl : undefined,
      });
    } catch {
      setError("Network error while sending test email.");
    } finally {
      setIsSending(false);
    }
  }

  async function handleCopyEmail() {
    const content = `Subject: ${subject}\n\n${body}`;
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Could not access clipboard. Please select and copy manually.");
    }
  }

  const wordCount = countWords(body);
  const missingName = !userName?.trim();
  const missingEmail = !userEmail?.trim();

  return (
    <main className="min-h-screen bg-zinc-50 px-4 py-10 text-zinc-900">
      <div className="mx-auto max-w-5xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
              Step 4 of 5 · Review &amp; test send
            </p>
            {founderName && (
              <h1 className="mt-1 text-2xl font-semibold tracking-tight text-zinc-900">
                Email to {founderName}
                <span className="font-normal text-zinc-600">
                  {" "}
                  ({founderRole} at {startupName})
                </span>
              </h1>
            )}
          </div>
          <div className="flex items-center gap-4 text-sm font-medium">
            {founderId && (
              <Link
                href={`/founder/${founderId}`}
                className="text-zinc-600 hover:text-zinc-900"
              >
                ← Founder profile
              </Link>
            )}
            <Link href="/matches" className="text-zinc-600 hover:text-zinc-900">
              Matches
            </Link>
          </div>
        </div>

        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900">
          Test mode: emails are only ever sent to you. Nothing goes to founders.
        </div>

        {loading ? (
          <ReviewSkeleton />
        ) : notFound ? (
          <section className="rounded-2xl border border-zinc-200 bg-white p-8 text-center shadow-xs">
            <h2 className="text-lg font-semibold text-zinc-900">
              Founder or draft not found
            </h2>
            <p className="mt-2 text-sm text-zinc-600">
              We couldn&apos;t find this outreach draft.
            </p>
            <Link
              href="/matches"
              className="mt-5 inline-flex items-center justify-center rounded-xl bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-800"
            >
              Back to matches
            </Link>
          </section>
        ) : (
          <>
            {(missingName || missingEmail) && (
              <div className="space-y-2 rounded-xl border border-zinc-200 bg-white p-4 text-sm text-zinc-700 shadow-xs">
                {missingName && (
                  <p>
                    Your profile does not have a name yet, which is needed to
                    sign the draft.{" "}
                    <Link
                      href="/"
                      className="font-medium text-zinc-900 underline underline-offset-4"
                    >
                      Add your name
                    </Link>
                  </p>
                )}
                {missingEmail && (
                  <p>
                    Your profile does not have an email address yet for test
                    sends.{" "}
                    <Link
                      href="/"
                      className="font-medium text-zinc-900 underline underline-offset-4"
                    >
                      Add your email
                    </Link>
                  </p>
                )}
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
              >
                {error}
              </div>
            )}

            {statusMessage && (
              <div className="rounded-xl border border-zinc-200 bg-white px-4 py-3 text-sm text-zinc-700 shadow-xs">
                {statusMessage}
              </div>
            )}

            {sendOutcome && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
                <span>
                  {sendOutcome.mode === "preview"
                    ? "Test sent (preview only, not delivered to a real inbox)"
                    : sendOutcome.mode === "simulated"
                    ? "Test recorded (simulated, nothing was delivered)"
                    : `Test sent to ${userEmail}`}
                </span>
                <div className="flex flex-wrap items-center gap-4">
                  {sendOutcome.mode === "preview" && sendOutcome.previewUrl && (
                    <a
                      href={sendOutcome.previewUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-semibold underline underline-offset-4 hover:text-emerald-700"
                    >
                      Open preview
                    </a>
                  )}
                  <Link
                    href="/tracker"
                    className="font-semibold underline underline-offset-4 hover:text-emerald-700"
                  >
                    Open outreach tracker →
                  </Link>
                </div>
              </div>
            )}

            <div className="grid gap-6 lg:grid-cols-3">
              <section className="space-y-5 rounded-2xl border border-zinc-200 bg-white p-6 shadow-xs lg:col-span-2">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-1">
                    <label
                      htmlFor="intent-select"
                      className="block text-xs font-medium uppercase tracking-wider text-zinc-500"
                    >
                      Outreach intent
                    </label>
                    <select
                      id="intent-select"
                      value={intent}
                      onChange={(e) => setIntent(e.target.value as EmailIntent)}
                      className="rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 focus:border-zinc-900 focus:outline-none"
                    >
                      {INTENT_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <span className="rounded-full border border-zinc-200 bg-zinc-50 px-3 py-1 text-xs font-medium text-zinc-700">
                    Status: {getStatusLabel(outreachStatus)}
                  </span>
                </div>

                <div className="space-y-1 rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-2.5 text-xs">
                  {founderEmailMasked ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-zinc-900">
                        To: {founderEmailMasked} ({founderEmailStatus}
                        {founderEmailMethod ? `, ${founderEmailMethod}` : ""})
                      </span>
                      {founderEmailStatus !== "VALID" && (
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 font-medium text-amber-900">
                          Unverified. May bounce.
                        </span>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-0.5">
                      <p className="font-medium text-zinc-900">
                        No verified email found
                      </p>
                      <p className="text-zinc-600">
                        Consider reaching out via LinkedIn or a warm intro
                        instead.
                      </p>
                    </div>
                  )}
                  <p className="text-zinc-500">
                    Test mode: this will be sent to you, not to the founder
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="draft-subject"
                    className="block text-sm font-medium text-zinc-800"
                  >
                    Subject
                  </label>
                  <input
                    id="draft-subject"
                    type="text"
                    maxLength={150}
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    placeholder="Subject line"
                    className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-900 focus:outline-none"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="draft-body"
                      className="block text-sm font-medium text-zinc-800"
                    >
                      Body
                    </label>
                    <span
                      className={`text-xs ${
                        wordCount > 200
                          ? "font-semibold text-red-600"
                          : wordCount > 120
                          ? "text-amber-700"
                          : "text-zinc-500"
                      }`}
                    >
                      {wordCount} {wordCount === 1 ? "word" : "words"}
                    </span>
                  </div>
                  <textarea
                    id="draft-body"
                    rows={11}
                    maxLength={2000}
                    value={body}
                    onChange={(e) => setBody(e.target.value)}
                    placeholder="Your plain-text draft..."
                    className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2.5 font-mono text-sm leading-relaxed text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-900 focus:outline-none"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={isGenerating || missingName}
                      onClick={() => void handleRegenerate()}
                      className="rounded-xl border border-zinc-300 bg-white px-4 py-2 text-sm font-medium text-zinc-800 hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {isGenerating ? "Generating..." : "Regenerate"}
                    </button>
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => void handleSave()}
                      className="rounded-xl border border-zinc-300 bg-white px-4 py-2 text-sm font-medium text-zinc-800 hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {isSaving ? "Saving..." : "Save"}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopyEmail()}
                      className="rounded-xl border border-zinc-300 bg-white px-4 py-2 text-sm font-medium text-zinc-800 hover:bg-zinc-50"
                    >
                      {copied ? "Copied!" : "Copy email"}
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={isSending || missingEmail || isGenerating}
                    onClick={() => void handleSendTest()}
                    className="rounded-xl bg-zinc-900 px-5 py-2.5 text-sm font-medium text-white transition hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {isSending
                      ? "Sending test..."
                      : userEmail
                      ? `Send test to ${userEmail}`
                      : "Add email to send test"}
                  </button>
                </div>
              </section>

              <aside className="space-y-4 rounded-2xl border border-zinc-200 bg-white p-6 shadow-xs h-fit">
                <h2 className="text-base font-semibold text-zinc-900">
                  Facts used in this email
                </h2>
                {factsUsed.length > 0 ? (
                  <ul className="space-y-2 text-sm text-zinc-700">
                    {factsUsed.map((fact, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span
                          aria-hidden="true"
                          className="mt-0.5 text-emerald-600"
                        >
                          ✓
                        </span>
                        <span>{fact}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-zinc-500">
                    No shared match facts were used beyond the startup&apos;s
                    name and sector and your confirmed profile.
                  </p>
                )}
                <p className="border-t border-zinc-100 pt-3 text-xs leading-relaxed text-zinc-500">
                  Every sentence comes from these facts. If you add something,
                  make sure it is true.
                </p>
              </aside>
            </div>
          </>
        )}
      </div>
    </main>
  );
}

export default function ReviewPage() {
  return (
    <Suspense
      fallback={
        <main className="min-h-screen bg-zinc-50 px-4 py-10 text-zinc-900">
          <div className="mx-auto max-w-5xl space-y-6">
            <ReviewSkeleton />
          </div>
        </main>
      }
    >
      <ReviewPageContent />
    </Suspense>
  );
}
