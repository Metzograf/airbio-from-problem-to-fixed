"use client";

import { useState } from "react";
import type { AccessCredentialItem } from "@/lib/guest-credentials";
import { Badge } from "./Badge";

export interface AccessCredentialCardProps {
  item: AccessCredentialItem;
  className?: string;
}

/**
 * Custom element for verified guest credentials (Wi-Fi passwords and lock codes).
 * Light mode only, semantic tokens, no shadows, monospace code presentation
 * with Show/Hide and Copy actions.
 */
export function AccessCredentialCard({
  item,
  className = "",
}: AccessCredentialCardProps) {
  const [revealed, setRevealed] = useState(true);
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(item.value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API unavailable in non-secure context; select-all remains usable.
    }
  }

  const maskedValue = "•".repeat(Math.max(6, Math.min(item.value.length, 14)));

  return (
    <div
      data-credential-kind={item.kind}
      className={[
        "flex flex-col gap-2 rounded-card border border-[var(--divider-subtle)] bg-bg-soft px-4 py-3",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-label-s uppercase text-fg-muted">
          {item.label}
        </span>
        {item.detail ? <Badge variant="neutral">{item.detail}</Badge> : null}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <code
          aria-label={item.label}
          className="font-mono text-base font-medium tracking-[0.06em] text-fg tabular-nums select-all break-all"
        >
          {revealed ? item.value : maskedValue}
        </code>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => setRevealed((v) => !v)}
            className="inline-flex min-h-8 items-center rounded-button border border-[var(--divider-subtle)] bg-bg-raised px-2.5 font-mono text-label-s uppercase text-fg-subtle transition-colors hover:bg-bg-secondary hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
          >
            {revealed ? "HIDE" : "SHOW"}
          </button>
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex min-h-8 items-center rounded-button bg-inverse px-2.5 font-mono text-label-s uppercase text-fg-inverse transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
          >
            {copied ? "COPIED" : "COPY"}
          </button>
        </div>
      </div>

      {item.subtitle ? (
        <span className="text-xs leading-4 text-fg-subtle">{item.subtitle}</span>
      ) : null}
    </div>
  );
}

export interface AccessCredentialListProps {
  items: AccessCredentialItem[];
  className?: string;
}

export function AccessCredentialList({
  items,
  className = "",
}: AccessCredentialListProps) {
  if (!items.length) return null;
  return (
    <div
      className={["flex flex-col gap-2", className].filter(Boolean).join(" ")}
    >
      {items.map((item, idx) => (
        <AccessCredentialCard
          key={`${item.kind}-${item.value}-${idx}`}
          item={item}
        />
      ))}
    </div>
  );
}
