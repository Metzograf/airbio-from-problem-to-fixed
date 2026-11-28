import type { ButtonHTMLAttributes, ReactNode } from "react";

export interface SuggestionChipProps
  extends ButtonHTMLAttributes<HTMLButtonElement> {
  meta?: string;
  children: ReactNode;
}

export function SuggestionChip({
  meta,
  children,
  className = "",
  disabled,
  type = "button",
  ...rest
}: SuggestionChipProps) {
  return (
    <button
      type={type}
      disabled={disabled}
      className={[
        "w-full text-left flex flex-col gap-1 px-4 py-2.5 rounded-[var(--radius-portal)]",
        "bg-[var(--bg-secondary)] text-[var(--text-default)] font-display text-sm leading-[20px] font-normal",
        "transition-colors duration-[var(--duration)] ease-[var(--ease)] cursor-pointer",
        "hover:bg-[var(--bg-tint)]",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--divider-strong)]",
        "disabled:opacity-50 disabled:cursor-not-allowed",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      {...rest}
    >
      {meta ? (
        <span className="font-mono text-label-s uppercase tabular-nums text-[var(--text-muted)]">
          {meta}
        </span>
      ) : null}
      <span>{children}</span>
    </button>
  );
}
