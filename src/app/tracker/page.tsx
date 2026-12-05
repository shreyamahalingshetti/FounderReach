// Step 5: Outreach tracker board with optimistic updates, rollback, and legal status actions
"use client";

import type { OutreachStatus } from "@prisma/client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  computeSummaryCounts,
  getNextActions,
  getStatusLabel,
  OUTREACH_STATUSES,
} from "@/lib/status";

interface OutreachItem {
  id: string;
  founderId: string;
  founderName: string;
  founderRole: string;
  startupName: string;
  matchScore: number;
  matchReasons: string[];
  subject: string;
  status: OutreachStatus;
  sentAt: string | null;
  repliedAt: string | null;
  updatedAt: string;
}

function formatShortDate(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

function TrackerSkeleton() {
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[0, 1, 2, 3].map((idx) => (
          <div
            key={idx}
            className="animate-pulse rounded-xl border border-zinc-200 bg-white p-4 shadow-xs"
          >
            <div className="h-3.5 w-16 rounded bg-zinc-100" />
            <div className="mt-2 h-7 w-10 rounded bg-zinc-200" />
          </div>
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-5">
        {[0, 1, 2, 3, 4].map((idx) => (
          <div
            key={idx}
            className="animate-pulse space-y-3 rounded-2xl border border-zinc-200 bg-white p-4 shadow-xs"
          >
            <div className="h-4 w-24 rounded bg-zinc-200" />
            <div className="h-28 w-full rounded-xl bg-zinc-100" />
          </div>
        ))}
      </div>
    </div>
  );
}

export default function TrackerPage() {
  const router = useRouter();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toastError, setToastError] = useState<string | null>(null);
  const [items, setItems] = useState<OutreachItem[]>([]);
  const [filterText, setFilterText] = useState("");
  const [openColumns, setOpenColumns] = useState<Record<OutreachStatus, boolean>>({
    DRAFTED: true,
    SENT: true,
    REPLIED: true,
    FOLLOW_UP: true,
    CLOSED: false,
  });

  useEffect(() => {
    let active = true;

    fetch("/api/outreach")
      .then(async (res) => {
        if (res.status === 401) {
          router.replace("/?notice=no-profile");
          return null;
        }
        const json = await res.json();
        if (!res.ok) {
          throw new Error(json?.error ?? "Failed to load outreach tracker.");
        }
        return json as { items: OutreachItem[] };
      })
      .then((json) => {
        if (active && json) setItems(json.items);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(
          err instanceof Error
            ? err.message
            : "Could not load outreach tracker."
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [router]);

  function showToast(message: string) {
    setToastError(message);
    setTimeout(() => {
      setToastError((prev) => (prev === message ? null : prev));
    }, 4500);
  }

  async function handleTransition(item: OutreachItem, nextStatus: OutreachStatus) {
    const previousItems = items;
    const nowIso = new Date().toISOString();

    setItems((prev) =>
      prev.map((row) =>
        row.id === item.id
          ? {
              ...row,
              status: nextStatus,
              ...(nextStatus === "SENT" && !row.sentAt ? { sentAt: nowIso } : {}),
              ...(nextStatus === "REPLIED" && !row.repliedAt
                ? { repliedAt: nowIso }
                : {}),
              updatedAt: nowIso,
            }
          : row
      )
    );

    try {
      const res = await fetch("/api/outreach", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: item.id, status: nextStatus }),
      });

      if (res.status === 401) {
        router.replace("/?notice=no-profile");
        return;
      }

      const json = await res.json();
      if (!res.ok) {
        setItems(previousItems);
        showToast(json?.error ?? "Could not update outreach status.");
        return;
      }

      if (json?.outreach) {
        setItems((prev) =>
          prev.map((row) =>
            row.id === item.id
              ? {
                  ...row,
                  status: json.outreach.status,
                  sentAt: json.outreach.sentAt ?? row.sentAt,
                  repliedAt: json.outreach.repliedAt ?? row.repliedAt,
                  updatedAt: json.outreach.updatedAt ?? row.updatedAt,
                }
              : row
          )
        );
      }
    } catch {
      setItems(previousItems);
      showToast("Network error while updating status. Changes reverted.");
    }
  }

  async function handleDelete(item: OutreachItem) {
    if (
      !window.confirm(
        `Delete outreach draft for ${item.founderName} (${item.startupName})?`
      )
    ) {
      return;
    }

    const previousItems = items;
    setItems((prev) => prev.filter((row) => row.id !== item.id));

    try {
      const res = await fetch("/api/outreach", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: item.id }),
      });

      if (res.status === 401) {
        router.replace("/?notice=no-profile");
        return;
      }

      const json = await res.json();
      if (!res.ok) {
        setItems(previousItems);
        showToast(json?.error ?? "Could not delete outreach item.");
      }
    } catch {
      setItems(previousItems);
      showToast("Network error while deleting item. Changes reverted.");
    }
  }

  const query = filterText.trim().toLowerCase();
  const filteredItems = query
    ? items.filter(
        (item) =>
          item.founderName.toLowerCase().includes(query) ||
          item.startupName.toLowerCase().includes(query)
      )
    : items;

  const counts = computeSummaryCounts(items);

  return (
    <main className="min-h-screen bg-zinc-50 px-4 py-10 text-zinc-900">
      <div className="mx-auto max-w-6xl space-y-6">
        <header className="flex flex-wrap items-baseline justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
              Step 5 of 5 · Outreach tracker
            </p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight text-zinc-900 sm:text-3xl">
              Outreach board
            </h1>
          </div>
          <Link
            href="/matches"
            className="text-sm font-medium text-zinc-600 hover:text-zinc-900"
          >
            ← Back to matches
          </Link>
        </header>

        {toastError && (
          <div
            role="alert"
            className="fixed right-4 bottom-4 z-50 max-w-sm rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900 shadow-lg"
          >
            {toastError}
          </div>
        )}

        {loading ? (
          <TrackerSkeleton />
        ) : error ? (
          <div
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
          >
            {error}
          </div>
        ) : items.length === 0 ? (
          <section className="rounded-2xl border border-zinc-200 bg-white p-10 text-center shadow-xs">
            <h2 className="text-base font-semibold text-zinc-900">
              No outreach yet. Find people you&apos;d like to write to.
            </h2>
            <Link
              href="/matches"
              className="mt-5 inline-flex items-center justify-center rounded-xl bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-800"
            >
              Browse matches
            </Link>
          </section>
        ) : (
          <>
            <section className="space-y-2">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-xl border border-zinc-200 bg-white p-4 shadow-xs">
                  <p className="text-xs font-medium text-zinc-500">Drafted</p>
                  <p className="mt-1 text-2xl font-semibold text-zinc-900">
                    {counts.drafted}
                  </p>
                </div>
                <div className="rounded-xl border border-zinc-200 bg-white p-4 shadow-xs">
                  <p className="text-xs font-medium text-zinc-500">Test sent</p>
                  <p className="mt-1 text-2xl font-semibold text-zinc-900">
                    {counts.testSent}
                  </p>
                </div>
                <div className="rounded-xl border border-zinc-200 bg-white p-4 shadow-xs">
                  <p className="text-xs font-medium text-zinc-500">Replied</p>
                  <p className="mt-1 text-2xl font-semibold text-zinc-900">
                    {counts.replied}
                  </p>
                </div>
                <div className="rounded-xl border border-zinc-200 bg-white p-4 shadow-xs">
                  <p className="text-xs font-medium text-zinc-500">Follow-up</p>
                  <p className="mt-1 text-2xl font-semibold text-zinc-900">
                    {counts.followUp}
                  </p>
                </div>
              </div>
              <p className="text-xs text-zinc-500">
                Statuses after &apos;Test sent&apos; are updated by you manually.
                A production version would detect them from the mail provider and
                inbox.
              </p>
            </section>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <input
                type="search"
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                placeholder="Filter by founder or startup name..."
                aria-label="Filter by founder or startup name"
                className="w-full max-w-sm rounded-xl border border-zinc-300 bg-white px-3.5 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-900 focus:outline-none"
              />
              {query && (
                <span className="text-xs text-zinc-500">
                  Showing {filteredItems.length} of {items.length}
                </span>
              )}
            </div>

            {filteredItems.length === 0 ? (
              <section className="rounded-2xl border border-zinc-200 bg-white p-8 text-center shadow-xs">
                <p className="text-sm text-zinc-600">
                  No outreach items match &ldquo;{filterText}&rdquo;.
                </p>
                <button
                  type="button"
                  onClick={() => setFilterText("")}
                  className="mt-3 rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-xs font-medium text-zinc-800 hover:bg-zinc-50"
                >
                  Clear filter
                </button>
              </section>
            ) : (
              <section className="grid gap-4 lg:grid-cols-5">
                {OUTREACH_STATUSES.map((status) => {
                  const colItems = filteredItems.filter(
                    (row) => row.status === status
                  );
                  const isOpen = openColumns[status];
                  const label = getStatusLabel(status);

                  return (
                    <div
                      key={status}
                      className="rounded-2xl border border-zinc-200 bg-zinc-100/70 p-3"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setOpenColumns((prev) => ({
                            ...prev,
                            [status]: !prev[status],
                          }))
                        }
                        className="flex w-full items-center justify-between px-1 py-1 text-left lg:pointer-events-none"
                      >
                        <span className="text-sm font-semibold text-zinc-900">
                          {label}
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <span className="rounded-full bg-white px-2 py-0.5 text-xs font-medium text-zinc-700 border border-zinc-200">
                            {colItems.length}
                          </span>
                          <span className="text-xs text-zinc-500 lg:hidden">
                            {isOpen ? "Hide" : "Show"}
                          </span>
                        </span>
                      </button>

                      <div
                        className={`mt-3 space-y-3 ${
                          isOpen ? "block" : "hidden lg:block"
                        }`}
                      >
                        {colItems.length === 0 ? (
                          <p className="rounded-xl border border-dashed border-zinc-300 px-3 py-4 text-center text-xs text-zinc-400">
                            Empty
                          </p>
                        ) : (
                          colItems.map((item) => {
                            const sentDate = formatShortDate(item.sentAt);
                            const repliedDate = formatShortDate(item.repliedAt);
                            const nextActions = getNextActions(item.status);

                            return (
                              <article
                                key={item.id}
                                className="space-y-2.5 rounded-xl border border-zinc-200 bg-white p-3.5 shadow-xs"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <h3 className="truncate text-sm font-semibold text-zinc-900">
                                      {item.founderName}
                                    </h3>
                                    <p className="truncate text-xs text-zinc-600">
                                      {item.founderRole} at {item.startupName}
                                    </p>
                                  </div>
                                  <span className="shrink-0 rounded-full bg-zinc-900 px-2 py-0.5 text-[11px] font-semibold text-white">
                                    {item.matchScore}
                                  </span>
                                </div>

                                {item.matchReasons[0] && (
                                  <p className="text-xs text-zinc-600">
                                    {item.matchReasons[0]}
                                  </p>
                                )}

                                <p
                                  title={item.subject || undefined}
                                  className={`truncate text-xs ${
                                    item.subject
                                      ? "font-medium text-zinc-800"
                                      : "italic text-zinc-400"
                                  }`}
                                >
                                  {item.subject || "No subject yet"}
                                </p>

                                {(sentDate || repliedDate) && (
                                  <div className="space-y-0.5 text-[11px] text-zinc-500">
                                    {sentDate && <p>Test sent {sentDate}</p>}
                                    {repliedDate && (
                                      <p>Marked replied {repliedDate}</p>
                                    )}
                                  </div>
                                )}

                                <div className="flex flex-wrap gap-1.5 pt-1">
                                  {nextActions.map((action) =>
                                    action.kind === "link" ? (
                                      <Link
                                        key={action.label}
                                        href={`/review/${item.founderId}`}
                                        className="rounded-lg bg-zinc-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-zinc-800"
                                      >
                                        {action.label}
                                      </Link>
                                    ) : (
                                      <button
                                        key={action.label}
                                        type="button"
                                        onClick={() =>
                                          void handleTransition(
                                            item,
                                            action.targetStatus
                                          )
                                        }
                                        className="rounded-lg border border-zinc-300 bg-white px-2.5 py-1 text-xs font-medium text-zinc-800 hover:bg-zinc-50"
                                      >
                                        {action.label}
                                      </button>
                                    )
                                  )}
                                </div>

                                <div className="flex items-center justify-between border-t border-zinc-100 pt-2 text-xs">
                                  <Link
                                    href={`/founder/${item.founderId}`}
                                    className="font-medium text-zinc-600 hover:text-zinc-900"
                                  >
                                    View profile
                                  </Link>
                                  <button
                                    type="button"
                                    onClick={() => void handleDelete(item)}
                                    className="font-medium text-red-600 hover:text-red-800"
                                  >
                                    Delete
                                  </button>
                                </div>
                              </article>
                            );
                          })
                        )}
                      </div>
                    </div>
                  );
                })}
              </section>
            )}
          </>
        )}
      </div>
    </main>
  );
}
