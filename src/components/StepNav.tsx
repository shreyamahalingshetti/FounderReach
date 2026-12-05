// Shared slim top navigation bar with active route highlight and Test mode pill
"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense } from "react";

const NAV_LINKS = [
  { href: "/", label: "Profile" },
  { href: "/matches", label: "Matches" },
  { href: "/tracker", label: "Tracker" },
] as const;

function StepNavBar({ pathname }: { pathname: string }) {
  return (
    <nav className="border-b border-zinc-200 bg-white">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-4 sm:gap-6">
          <Link
            href="/"
            className="text-sm font-semibold tracking-tight text-zinc-900 hover:text-zinc-700"
          >
            FounderReach
          </Link>

          <div className="flex items-center gap-1 sm:gap-2">
            {NAV_LINKS.map((item) => {
              const isActive =
                item.href === "/"
                  ? pathname === "/"
                  : pathname === item.href ||
                    pathname.startsWith(`${item.href}/`);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium transition sm:text-sm ${
                    isActive
                      ? "bg-zinc-900 text-white"
                      : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900"
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </div>
        </div>

        <span
          title="Emails are only ever sent to you. Nothing goes to founders."
          className="inline-flex cursor-help items-center rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-900"
        >
          Test mode
        </span>
      </div>
    </nav>
  );
}

function StepNavWithRoute() {
  const pathname = usePathname() ?? "";
  return <StepNavBar pathname={pathname} />;
}

export function StepNav() {
  return (
    <Suspense fallback={<StepNavBar pathname="" />}>
      <StepNavWithRoute />
    </Suspense>
  );
}
