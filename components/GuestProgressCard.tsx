"use client";

import type { GuestProgressState } from "@/lib/playbooks";
import { Badge, Button, Card, GuestRoadmap } from "@/components/ui";

export interface GuestProgressCardProps {
  progress: GuestProgressState;
  onConfirmResolved?: () => void;
  compact?: boolean;
}

export function GuestProgressCard({
  progress,
  onConfirmResolved,
  compact = false,
}: GuestProgressCardProps) {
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
              className="flex items-start justify-between gap-2 text-xs leading-4"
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
                <span className="font-mono text-label-s uppercase tabular-nums text-[var(--text-muted)] shrink-0">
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
