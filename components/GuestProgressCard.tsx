"use client";

import { useEffect, useState } from "react";
import type { GuestProgressState } from "@/lib/playbooks";
import type {
  GuestActionButton,
  GuestStatusView,
} from "@/lib/guest-status-view";
import { Badge, Button, Card, GuestRoadmap } from "@/components/ui";

export interface GuestProgressCardProps {
  /** Pure derived GuestStatusView (preferred) */
  view?: GuestStatusView;
  /**
   * Predefined case view (/guest?case=Sxx): the step-by-step roadmap built
   * from the case store. Rendered by the roadmap card below, not converted to
   * a status view, so its times and lines stay exactly as the case store
   * derived them from data/.
   */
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
  /**
   * Hide the HIDE / DETAILS toggle of the card when a surrounding header
   * (the guest status bar) already controls `collapsed`.
   */
  hideToggle?: boolean;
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
  compact = false,
  hideToggle = false,
}: GuestProgressCardProps) {
  if (!view && progress) {
    return (
      <LegacyGuestProgressCard
        progress={progress}
        onConfirmResolved={onConfirmResolved}
        compact={compact}
      />
    );
  }
  return (
    <StatusViewCard
      view={view ?? null}
      collapsed={controlledCollapsed}
      onToggleCollapsed={onToggleCollapsed}
      previewOnly={previewOnly}
      confirmingResolved={confirmingResolved}
      onConfirmResolved={onConfirmResolved}
      onNotYet={onNotYet}
      onAskQuestion={onAskQuestion}
      onRequestCall={onRequestCall}
      hideToggle={hideToggle}
    />
  );
}

function StatusViewCard({
  view,
  collapsed: controlledCollapsed,
  onToggleCollapsed,
  previewOnly = false,
  confirmingResolved = false,
  onConfirmResolved,
  onNotYet,
  onAskQuestion,
  onRequestCall,
  hideToggle = false,
}: Omit<GuestProgressCardProps, "view" | "progress" | "compact"> & {
  view: GuestStatusView | null;
}) {
  const resolvedView: GuestStatusView | null = view;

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
  const canCollapse = !isDone && !hideToggle;
  const showDetails = !isDone && !isCollapsed;
  // Never hide the Step 4 confirmation buttons (confirm / "Not yet") even when collapsed
  const showActions =
    !isDone &&
    resolvedView.actions.length > 0 &&
    (!isCollapsed || resolvedView.step === 4);
  const badgeTone = resolvedView.badge.tone;
  const isSafety = Boolean(resolvedView.safety);
  // Do not repeat the headline in the RIGHT NOW box (the safety flow can use
  // the same 112 sentence for both).
  const sameText = (x?: string, y?: string) =>
    (x ?? "").replace(/[.\s]+$/g, "").toLowerCase() ===
    (y ?? "").replace(/[.\s]+$/g, "").toLowerCase();
  const rightNowText =
    resolvedView.rightNow && !sameText(resolvedView.rightNow, resolvedView.headline)
      ? resolvedView.rightNow
      : undefined;

  const badgeClasses = isSafety
    ? "bg-[var(--status-urgent-bg)] text-[var(--status-urgent-fg)]"
    : badgeTone === "active"
      ? "bg-brand text-[var(--text-on-brand)]"
      : badgeTone === "late"
        ? "bg-[var(--status-high-bg)] text-[var(--status-high-fg)]"
        : "bg-bg text-fg";

  const badgeDotClasses = isSafety
    ? "bg-[var(--status-urgent-fg)]"
    : badgeTone === "late"
      ? "bg-[var(--status-high-fg)]"
      : "bg-inverse";

  const handleActionClick = (action: GuestActionButton) => {
    if (action.intent === "confirm") {
      onConfirmResolved?.();
    } else if (action.intent === "not_yet") {
      onNotYet?.();
    } else if (action.intent === "ask") {
      onAskQuestion?.();
    } else if (action.intent === "request_call" || action.intent === "call") {
      // A call is requested through the chat; the card never dials a number.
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

      {/* 4. Right Now Box (Lime — only when expanded, guest has an immediate action, and step < 4).
          Safety flow: urgent tone, and it stays visible when collapsed so the
          112 line is never hidden. */}
      {rightNowText && !isDone && (showDetails || isSafety) ? (
        <div
          className={[
            "rounded-[var(--radius-xl)] p-4",
            isSafety
              ? "bg-[var(--status-urgent-bg)] text-fg"
              : "bg-brand text-[var(--text-on-brand)]",
          ].join(" ")}
        >
          <span
            className={[
              "block font-mono text-label-s uppercase",
              isSafety ? "text-[var(--status-urgent-fg)]" : "",
            ].join(" ")}
          >
            RIGHT NOW
          </span>
          <p className="mt-1.5 text-sm leading-5">{rightNowText}</p>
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
                  className={`flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 ${
                    isLast ? "pb-0" : "pb-3"
                  }`}
                >
                  <span
                    className={[
                      "min-w-0 text-sm leading-5",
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
                        "ml-auto font-mono text-label-s uppercase tabular-nums",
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

      {/* 6b. Night hint (Guest Communication availability, data/people.json) */}
      {showDetails && resolvedView.nightNote ? (
        <p className="border-t border-divider pt-3 text-[13px] leading-[18px] text-fg-subtle">
          {resolvedView.nightNote}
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

            // No phone numbers go to guests: `tel:` links are not rendered,
            // the button asks the team for a call instead.
            const safeHref =
              action.href && !/^tel:/i.test(action.href.trim())
                ? action.href
                : undefined;
            if (safeHref && !previewOnly) {
              return (
                <a key={action.label} href={safeHref} className={baseClass}>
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

/** Roadmap card for predefined cases (props from lib/case-store). */
function LegacyGuestProgressCard({
  progress,
  onConfirmResolved,
  compact = false,
}: {
  progress: GuestProgressState;
  onConfirmResolved?: () => void;
  compact?: boolean;
}) {
  const stepMeta = {
    0: { time: `TODAY ${progress.reportedTime}` },
    ...(progress.causeFoundTime ? { 1: { time: progress.causeFoundTime } } : {}),
    ...(progress.helpOnTheWayTime
      ? {
          2: {
            time: progress.helpOnTheWayTime,
            previousTime: progress.previousHelpWindow,
          },
        }
      : {}),
    ...(progress.fixedTime ? { 3: { time: progress.fixedTime } } : {}),
    ...(progress.confirmedTime ? { 4: { time: progress.confirmedTime } } : {}),
  };

  const stepLabel = `STEP ${Math.min(progress.currentStep + 1, 5)}/5`;

  return (
    <Card
      surface={compact ? "default" : "raised"}
      density="compact"
      accentChanged={progress.updateCount > 1 && progress.currentStep < 4}
      className="flex flex-col gap-3.5"
    >
      {/* Header: Pattern name + live status badge */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          {/* Pattern names come from playbook data and can exceed three
              words, so they render as body text rather than a mono label. */}
          <span className="text-xs leading-4 font-medium text-[var(--text-default)]">
            {progress.patternLabel}
          </span>
          <p className="text-xs leading-4 text-[var(--text-subtle)] mt-1">
            {progress.guestStatusLine}
          </p>
        </div>
        <Badge
          variant={progress.currentStep === 4 ? "status" : "brand"}
          status="done"
          className="shrink-0"
        >
          {progress.currentStep === 4 ? "CONFIRMED" : stepLabel}
        </Badge>
      </div>

      {/* Live update pill when background tickets updated this card */}
      {progress.lastUpdateNotice && progress.updateCount > 1 ? (
        <div className="flex items-center justify-between gap-2 rounded-lg bg-[var(--bg-default)] border border-[var(--divider-subtle)] px-2.5 py-1.5">
          <span className="text-xs leading-4 text-[var(--text-default)]">
            {progress.lastUpdateNotice}
          </span>
          <span className="font-mono text-label-s uppercase tabular-nums text-[var(--text-muted)] shrink-0">
            {progress.lastUpdatedAt}
          </span>
        </div>
      ) : null}

      {/* 5-step Guest Roadmap with Bridge Comfort Now-Card */}
      <GuestRoadmap
        currentStep={progress.currentStep}
        stepMeta={stepMeta}
        nowCard={{
          eyebrow: progress.nowCardEyebrow,
          body: progress.nowCardBody,
        }}
      />

      {/* Guest-safe parallel steps (zero internal team names, costs, or owner friction) */}
      <div className="border-t border-[var(--divider-subtle)] pt-3 flex flex-col gap-2">
        <span className="font-mono text-label-s uppercase text-[var(--text-muted)]">
          HAPPENING NOW
        </span>
        <ul className="flex flex-col gap-1.5">
          {progress.guestActiveSteps.map((step) => (
            <li
              key={step.id}
              className="flex flex-wrap items-start justify-between gap-x-2 gap-y-0.5 text-xs leading-4"
            >
              <div className="flex items-start gap-2 min-w-0">
                <span
                  aria-hidden="true"
                  className={[
                    "mt-1 h-2 w-2 rounded-full shrink-0",
                    step.state === "done"
                      ? "bg-[var(--bg-inverse)]"
                      : step.state === "active"
                        ? "bg-[var(--bg-highlight)] border border-[var(--text-default)]"
                        : "border border-[var(--divider-medium)] bg-[var(--bg-default)]",
                  ].join(" ")}
                />
                <span
                  className={
                    step.state === "done"
                      ? "text-[var(--text-subtle)] line-through"
                      : "text-[var(--text-default)]"
                  }
                >
                  {step.label}
                </span>
              </div>
              {step.timeWindow ? (
                <span className="ml-auto pl-4 font-mono text-label-s uppercase tabular-nums text-[var(--text-muted)]">
                  {step.previousTimeWindow ? (
                    <span className="line-through mr-1">
                      {step.previousTimeWindow}
                    </span>
                  ) : null}
                  {step.timeWindow}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      </div>

      {/* Interactive Guest Confirmation (HOW_WE_WORK: done only when guest confirms) */}
      {progress.awaitingGuestConfirmation && onConfirmResolved ? (
        <div className="border-t border-[var(--divider-subtle)] pt-3 flex items-center justify-between gap-2">
          <span className="text-xs leading-4 text-[var(--text-subtle)]">
            Is everything comfortable now?
          </span>
          <Button variant="primary" size="sm" onClick={onConfirmResolved}>
            Confirm resolved
          </Button>
        </div>
      ) : null}
    </Card>
  );
}
