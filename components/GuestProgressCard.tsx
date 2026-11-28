"use client";

import { useEffect, useState } from "react";
import type { GuestProgressState } from "@/lib/playbooks";
import {
  fromLegacyProgressState,
  type GuestActionButton,
  type GuestStatusView,
} from "@/lib/guest-status-view";

export interface GuestProgressCardProps {
  /** Pure derived GuestStatusView (preferred) */
  view?: GuestStatusView;
  /** Legacy fallback for static scenario views */
  progress?: GuestProgressState;
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
  /** Operator mirror mode: shows the exact guest card without triggering guest-only mutations */
  previewOnly?: boolean;
  confirmingResolved?: boolean;
  onConfirmResolved?: () => void;
  onNotYet?: () => void;
  onAskQuestion?: () => void;
  onRequestCall?: () => void;
  compact?: boolean;
}

export function GuestProgressCard({
  view,
  progress,
  collapsed: controlledCollapsed,
  onToggleCollapsed,
  previewOnly = false,
  confirmingResolved = false,
  onConfirmResolved,
  onNotYet,
  onAskQuestion,
  onRequestCall,
}: GuestProgressCardProps) {
  const resolvedView: GuestStatusView | null = view
    ? view
    : progress
      ? fromLegacyProgressState(progress)
      : null;

  const [uncontrolledCollapsed, setUncontrolledCollapsed] = useState(false);
  const isControlled = typeof controlledCollapsed === "boolean";
  const isCollapsed = isControlled ? controlledCollapsed : uncontrolledCollapsed;

  const toggleCollapsed = () => {
    if (onToggleCollapsed) {
      onToggleCollapsed();
    } else {
      setUncontrolledCollapsed((prev) => !prev);
    }
  };

  // Auto-expand on urgent transitions (Step 4 confirmation needed or late delay)
  const step = resolvedView?.step ?? 0;
  const isLate = Boolean(resolvedView?.isLate);
  useEffect(() => {
    if ((step === 4 || isLate) && !isControlled) {
      setUncontrolledCollapsed(false);
    }
  }, [step, isLate, isControlled]);

  if (!resolvedView) return null;

  const isDone = resolvedView.step === 5;
  const canCollapse = !isDone;
  const showDetails = !isDone && !isCollapsed;
  // Never hide Step 4 confirmation buttons ("Yes, it's warm" / "Not yet") even when collapsed
  const showActions =
    !isDone &&
    resolvedView.actions.length > 0 &&
    (!isCollapsed || resolvedView.step === 4);
  const badgeTone = resolvedView.badge.tone;

  const badgeClasses =
    badgeTone === "active"
      ? "bg-brand text-[var(--text-on-brand)]"
      : badgeTone === "late"
        ? "bg-[var(--status-high-bg)] text-[var(--status-high-fg)]"
        : "bg-bg text-fg";

  const badgeDotClasses =
    badgeTone === "late" ? "bg-[var(--status-high-fg)]" : "bg-inverse";

  const handleActionClick = (action: GuestActionButton) => {
    if (action.intent === "confirm") {
      onConfirmResolved?.();
    } else if (action.intent === "not_yet") {
      onNotYet?.();
    } else if (action.intent === "ask") {
      onAskQuestion?.();
    } else if (action.intent === "request_call") {
      onRequestCall?.();
    }
  };

  return (
    <section
      aria-label="Stay support status"
      className="flex w-full flex-col gap-4 rounded-[var(--radius-card)] bg-bg-raised p-5 text-fg"
    >
      {/* 1. Header: Status badge (left) + Next update HH:MM & Collapse toggle (right) */}
      <div className="flex items-center justify-between gap-2">
        <span
          className={`inline-flex items-center gap-1.5 rounded-[var(--radius-lg)] px-2.5 py-1 font-mono text-label-s uppercase ${badgeClasses}`}
        >
          <span
            aria-hidden="true"
            className={`h-1.5 w-1.5 shrink-0 rounded-full ${badgeDotClasses}`}
          />
          {resolvedView.badge.text}
        </span>

        <div className="flex items-center gap-1.5">
          <span className="font-mono text-label-s uppercase tabular-nums text-fg-muted">
            {resolvedView.nextUpdateLabel}
          </span>
          {canCollapse ? (
            <button
              type="button"
              onClick={toggleCollapsed}
              aria-expanded={!isCollapsed}
              aria-label={
                isCollapsed ? "Show status details" : "Hide status details"
              }
              className="-my-2 -mr-2 inline-flex min-h-11 items-center gap-1 rounded-[var(--radius-pill)] px-2.5 font-mono text-label-s uppercase text-fg-subtle transition-colors hover:bg-bg-tint hover:text-fg cursor-pointer"
            >
              <span>{isCollapsed ? "DETAILS" : "HIDE"}</span>
              <svg
                width="10"
                height="10"
                viewBox="0 0 10 10"
                fill="none"
                aria-hidden="true"
                className={`transition-transform duration-[var(--duration)] ${
                  isCollapsed ? "" : "rotate-180"
                }`}
              >
                <path
                  d="M2.25 3.75L5 6.5L7.75 3.75"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          ) : null}
        </div>
      </div>

      {/* 2. Outcome Headline */}
      <h2 className="font-display text-h2 font-normal text-fg">
        {resolvedView.headline}
      </h2>

      {/* 3. Subline (Bridge ETA + Repair window) */}
      <p className="-mt-2 text-sm leading-5 text-fg-subtle">
        {resolvedView.subline}
      </p>

      {/* 4. Right Now Box (Lime — only when expanded, guest has an immediate action, and step < 4) */}
      {showDetails && resolvedView.rightNow ? (
        <div className="rounded-[var(--radius-xl)] bg-brand p-4 text-[var(--text-on-brand)]">
          <span className="block font-mono text-label-s uppercase">
            RIGHT NOW
          </span>
          <p className="mt-1.5 text-sm leading-5">{resolvedView.rightNow}</p>
        </div>
      ) : null}

      {/* 5. 5-Step Timeline (shown when expanded; collapsed once guest confirms at Step 5) */}
      {showDetails ? (
        <ol className="flex flex-col pt-0.5">
          {resolvedView.timeline.map((row, idx) => {
            const isLast = idx === resolvedView.timeline.length - 1;
            const isRowDone = row.state === "done";
            const isRowActive = row.state === "active" || row.state === "late";
            const isRowLate = row.state === "late";

            return (
              <li key={row.label} className="flex gap-3">
                <div className="flex w-3 shrink-0 flex-col items-center pt-1.5">
                  {isRowDone ? (
                    <span
                      aria-hidden="true"
                      className="h-2.5 w-2.5 shrink-0 rounded-full bg-inverse"
                    />
                  ) : isRowActive ? (
                    <span
                      aria-hidden="true"
                      className="h-2.5 w-2.5 shrink-0 rounded-full border-2 border-inverse bg-brand"
                    />
                  ) : (
                    <span
                      aria-hidden="true"
                      className="h-2 w-2 shrink-0 rounded-full border-[1.5px] border-[var(--text-muted)] bg-transparent"
                    />
                  )}

                  {!isLast ? (
                    <span
                      aria-hidden="true"
                      className={[
                        "my-1 min-h-3.5 w-0.5 flex-1",
                        isRowDone ? "bg-inverse" : "bg-divider",
                      ].join(" ")}
                    />
                  ) : null}
                </div>

                <div
                  className={`flex min-w-0 flex-1 items-baseline justify-between gap-2 ${
                    isLast ? "pb-0" : "pb-3"
                  }`}
                >
                  <span
                    className={[
                      "text-sm leading-5",
                      isRowActive
                        ? "font-medium text-fg"
                        : "font-normal text-fg-subtle",
                    ].join(" ")}
                  >
                    {row.label}
                  </span>

                  {row.right ? (
                    <span
                      className={[
                        "shrink-0 font-mono text-label-s uppercase tabular-nums",
                        isRowLate
                          ? "text-[var(--status-high-fg)]"
                          : "text-fg-muted",
                      ].join(" ")}
                    >
                      {row.right}
                    </span>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ol>
      ) : null}

      {/* 6. Plan B Reassurance Line */}
      {showDetails && resolvedView.planB ? (
        <p className="text-[13px] leading-[18px] text-fg-muted">
          {resolvedView.planB}
        </p>
      ) : null}

      {/* 7. Actions (44px high, radius 8px, mono 12px uppercase) */}
      {showActions ? (
        <div className="grid grid-cols-2 gap-2.5 pt-0.5">
          {resolvedView.actions.map((action) => {
            const isPrimary = action.kind === "primary";
            const baseClass = [
              "flex min-h-11 items-center justify-center rounded-[var(--radius-lg)] px-3 text-center font-mono text-label-m uppercase transition-colors duration-[var(--duration)] cursor-pointer",
              "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--divider-strong)]",
              "disabled:cursor-not-allowed disabled:opacity-50",
              isPrimary
                ? "bg-inverse text-fg-inverse hover:bg-[var(--color-dark-80)]"
                : "border border-divider bg-bg text-fg hover:bg-bg-tint",
            ].join(" ");

            if (action.href && !previewOnly) {
              return (
                <a key={action.label} href={action.href} className={baseClass}>
                  {action.label}
                </a>
              );
            }

            const isBusyConfirm =
              confirmingResolved &&
              (action.intent === "confirm" || action.intent === "not_yet");

            return (
              <button
                key={action.label}
                type="button"
                disabled={confirmingResolved || previewOnly}
                title={
                  previewOnly ? "Preview of guest action button" : undefined
                }
                onClick={() => {
                  if (!previewOnly) {
                    handleActionClick(action);
                  }
                }}
                className={
                  previewOnly
                    ? [
                        "flex min-h-11 items-center justify-center rounded-[var(--radius-lg)] px-3 text-center font-mono text-label-m uppercase opacity-80 cursor-default",
                        isPrimary
                          ? "bg-inverse text-fg-inverse"
                          : "border border-divider bg-bg text-fg",
                      ].join(" ")
                    : baseClass
                }
              >
                {isBusyConfirm && action.intent === "confirm"
                  ? "SAVING..."
                  : action.label}
              </button>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}
