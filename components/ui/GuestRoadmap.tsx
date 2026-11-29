export const GUEST_ROADMAP_STEPS = [
  "Reported",
  "Cause found",
  "Help on the way",
  "Fixed",
  "Confirmed by you",
] as const;

export interface RoadmapStepMeta {
  time?: string;
  previousTime?: string;
}

export interface GuestRoadmapProps {
  /** 0-indexed active step (0..4) */
  currentStep: number;
  stepMeta?: Partial<Record<number, RoadmapStepMeta>>;
  nowCard?: {
    eyebrow?: string;
    body: string;
  };
  className?: string;
}

export function GuestRoadmap({
  currentStep,
  stepMeta = {},
  nowCard,
  className = "",
}: GuestRoadmapProps) {
  return (
    <div className={`flex flex-col ${className}`}>
      <ol className="flex flex-col">
        {GUEST_ROADMAP_STEPS.map((label, index) => {
          const isDone = index < currentStep;
          const isCurrent = index === currentStep;
          const isLast = index === GUEST_ROADMAP_STEPS.length - 1;
          const meta = stepMeta[index];

          return (
            <li key={label} className="relative flex gap-3">
              {/* Vertical rail + 10px dot */}
              <div className="flex flex-col items-center pt-1.5">
                <span
                  aria-hidden="true"
                  className={[
                    "h-2.5 w-2.5 rounded-full shrink-0",
                    isDone
                      ? "bg-[var(--bg-inverse)]"
                      : isCurrent
                        ? "bg-[var(--bg-highlight)] border border-[var(--text-default)]"
                        : "bg-[var(--bg-default)] border-2 border-[var(--divider-medium)]",
                  ].join(" ")}
                />
                {!isLast ? (
                  <span
                    aria-hidden="true"
                    className={[
                      "w-0.5 flex-1 min-h-4 my-1",
                      isDone ? "bg-[var(--bg-inverse)]" : "bg-[var(--divider-subtle)]",
                    ].join(" ")}
                  />
                ) : null}
              </div>

              {/* Step content */}
              <div className={`min-w-0 flex-1 ${isLast ? "pb-0" : "pb-3"}`}>
                {/* Wraps: a long (or struck-through previous) time moves under
                    the step title instead of squeezing the title. */}
                <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                  <span
                    className={[
                      "min-w-0 text-sm leading-[21px]",
                      isCurrent
                        ? "text-[var(--text-default)] font-medium"
                        : "text-[var(--text-subtle)]",
                    ].join(" ")}
                  >
                    {label}
                  </span>
                  {meta?.time ? (
                    <span className="ml-auto font-mono text-label-s uppercase tabular-nums text-[var(--text-muted)]">
                      {meta.previousTime ? (
                        <span className="line-through mr-1.5">
                          {meta.previousTime}
                        </span>
                      ) : null}
                      {meta.time}
                    </span>
                  ) : null}
                </div>

                {isCurrent && nowCard ? (
                  <div className="mt-2 rounded-xl bg-[var(--bg-highlight)] text-[var(--text-on-brand)] p-4">
                    {/* Eyebrow comes from playbook data and can be a full sentence,
                        so it is sentence-case body text, not a mono label. */}
                    <div className="text-xs leading-4 font-medium mb-1">
                      {nowCard.eyebrow ?? "What you can do right now"}
                    </div>
                    <p className="text-sm leading-[21px]">{nowCard.body}</p>
                  </div>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
