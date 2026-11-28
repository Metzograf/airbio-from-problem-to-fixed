export interface TimelineItemProps {
  time: string;
  title: string;
  detail?: string;
  isNew?: boolean;
  isLast?: boolean;
  className?: string;
}

export function TimelineItem({
  time,
  title,
  detail,
  isNew = false,
  isLast = false,
  className = "",
}: TimelineItemProps) {
  return (
    <div className={`flex gap-3 ${className}`}>
      <span className="w-14 shrink-0 pt-0.5 font-mono text-label-m uppercase tabular-nums text-[var(--text-muted)]">
        {time}
      </span>
      <div className="flex flex-col items-center pt-1.5">
        <span
          aria-hidden="true"
          className={[
            "h-2 w-2 rounded-full shrink-0",
            isNew
              ? "bg-[var(--bg-highlight)] border border-[var(--text-default)]"
              : "bg-[var(--text-default)]",
          ].join(" ")}
        />
        {!isLast ? (
          <span
            aria-hidden="true"
            className="w-px flex-1 min-h-4 my-1 bg-[var(--divider-subtle)]"
          />
        ) : null}
      </div>
      <div className={`flex-1 ${isLast ? "pb-0" : "pb-3"}`}>
        <p className="text-sm leading-[21px] text-[var(--text-default)]">
          {title}
        </p>
        {detail ? (
          <p className="text-xs leading-4 text-[var(--text-subtle)] mt-0.5">
            {detail}
          </p>
        ) : null}
      </div>
    </div>
  );
}
