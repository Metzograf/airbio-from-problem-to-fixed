"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import type { CaseSummary } from "@/lib/data";

export interface AppShellProps {
  cases: CaseSummary[];
  selectedCaseId: string;
  children: React.ReactNode;
}

export function AppShell({
  cases,
  selectedCaseId,
  children,
}: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();

  const isGuest = pathname.startsWith("/guest");
  const isCompany = pathname.startsWith("/company");

  // Company links always carry pre=1: a case chosen here exists in the
  // predefined data set (components/CompanyCaseWorkspace). The live inbox,
  // fed by /guest/<sessionId>, is reached via bare /company.
  const companyHref = `/company?pre=1&case=${encodeURIComponent(selectedCaseId)}`;

  function handleCaseChange(nextCaseId: string) {
    const encoded = encodeURIComponent(nextCaseId);
    router.push(
      isCompany ? `/company?pre=1&case=${encoded}` : `/guest?case=${encoded}`
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg-secondary)] text-[var(--text-default)]">
      {/* Global Top Bar */}
      <header className="sticky top-0 z-20 border-b border-[var(--divider-subtle)] bg-[var(--bg-default)]">
        <div className="mx-auto grid max-w-[1440px] grid-cols-[1fr_auto_1fr] items-center gap-4 px-6 py-3">
          {/* Left: Arbio Logo */}
          <div className="flex items-center">
            <Link
              href={`/guest?case=${encodeURIComponent(selectedCaseId)}`}
              className="inline-flex items-center focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--divider-strong)] rounded-md"
              aria-label="Arbio home"
            >
              <img
                src="/arbio-logo.svg"
                alt="Arbio"
                className="h-5 w-auto"
              />
            </Link>
          </div>

          {/* Centre: Segmented View Switch */}
          <nav
            aria-label="Application view"
            className="inline-flex items-center rounded-lg bg-[var(--bg-secondary)] p-1 gap-1"
          >
            <Link
              href={`/guest?case=${encodeURIComponent(selectedCaseId)}`}
              aria-current={isGuest ? "page" : undefined}
              className={[
                "inline-flex h-8 items-center justify-center rounded-lg px-3 font-mono text-label-m uppercase transition-colors duration-[var(--duration)] ease-[var(--ease)]",
                "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--divider-strong)]",
                isGuest
                  ? "bg-[var(--bg-inverse)] text-[var(--text-inverse)]"
                  : "text-[var(--text-subtle)] hover:text-[var(--text-default)]",
              ].join(" ")}
            >
              Guest view
            </Link>
            <Link
              href={companyHref}
              aria-current={isCompany ? "page" : undefined}
              className={[
                "inline-flex h-8 items-center justify-center rounded-lg px-3 font-mono text-label-m uppercase transition-colors duration-[var(--duration)] ease-[var(--ease)]",
                "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--divider-strong)]",
                isCompany
                  ? "bg-[var(--bg-inverse)] text-[var(--text-inverse)]"
                  : "text-[var(--text-subtle)] hover:text-[var(--text-default)]",
              ].join(" ")}
            >
              Company view
            </Link>
          </nav>

          {/* Right: Case Selector */}
          <div className="flex items-center justify-end gap-2">
            <label
              htmlFor="case-selector"
              className="font-mono text-label-s uppercase text-[var(--text-muted)] shrink-0"
            >
              CASE
            </label>
            <select
              id="case-selector"
              value={selectedCaseId}
              onChange={(e) => handleCaseChange(e.target.value)}
              className="h-8 max-w-[300px] truncate rounded-lg border border-[var(--divider-subtle)] bg-[var(--bg-default)] px-2.5 font-sans text-sm text-[var(--text-default)] cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--divider-strong)]"
            >
              {cases.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.id} · {c.title}
                </option>
              ))}
            </select>
          </div>
        </div>
      </header>

      <div className="flex-1 flex flex-col">{children}</div>
    </div>
  );
}
