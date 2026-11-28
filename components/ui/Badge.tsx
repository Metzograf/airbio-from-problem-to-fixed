import type { ReactNode } from "react";

export type BadgeVariant = "brand" | "inverse" | "neutral" | "overlay" | "status";
export type StatusTone = "urgent" | "high" | "medium" | "low" | "done" | "new";

export interface BadgeProps {
  variant?: BadgeVariant;
  status?: StatusTone;
  children: ReactNode;
  className?: string;
}

const variantStyles: Record<Exclude<BadgeVariant, "status">, string> = {
  brand: "bg-[var(--bg-highlight)] text-[var(--text-on-brand)] px-2 py-1",
  inverse: "bg-[var(--bg-inverse)] text-[var(--text-inverse)] px-2 py-1",
  neutral: "bg-[var(--bg-secondary)] text-[var(--text-default)] px-2 py-1",
  overlay: "bg-[var(--color-overlay)] text-[var(--text-inverse)] px-2 py-1.5",
};

const statusStyles: Record<StatusTone, string> = {
  urgent: "bg-[var(--status-urgent-bg)] text-[var(--status-urgent-fg)] px-2 py-1",
  high: "bg-[var(--status-high-bg)] text-[var(--status-high-fg)] px-2 py-1",
  medium: "bg-[var(--status-medium-bg)] text-[var(--status-medium-fg)] px-2 py-1",
  low: "bg-[var(--status-low-bg)] text-[var(--status-low-fg)] px-2 py-1",
  done: "bg-[var(--status-done-bg)] text-[var(--status-done-fg)] px-2 py-1",
  new: "bg-[var(--status-new-bg)] text-[var(--status-new-fg)] px-2 py-1",
};

export function Badge({
  variant = "neutral",
  status = "medium",
  children,
  className = "",
}: BadgeProps) {
  const toneClass =
    variant === "status" ? statusStyles[status] : variantStyles[variant];

  return (
    <span
      className={[
        "inline-flex items-center gap-1.5 rounded-lg font-mono text-label-s uppercase max-w-full",
        toneClass,
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {variant === "status" ? (
        <span
          aria-hidden="true"
          className="h-1.5 w-1.5 rounded-full bg-current shrink-0"
        />
      ) : null}
      <span className="leading-[1.3]">{children}</span>
    </span>
  );
}
