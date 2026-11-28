import type { TextareaHTMLAttributes } from "react";

export interface FieldProps
  extends Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "className"> {
  id: string;
  label: string;
  srOnlyLabel?: boolean;
  className?: string;
}

export function Field({
  id,
  label,
  srOnlyLabel = false,
  className = "",
  disabled,
  ...rest
}: FieldProps) {
  return (
    <div className={`flex flex-col gap-1 flex-1 min-w-0 ${className}`}>
      <label
        htmlFor={id}
        className={
          srOnlyLabel
            ? "sr-only"
            : "font-mono text-label-s uppercase text-[var(--text-muted)]"
        }
      >
        {label}
      </label>
      <div
        className={[
          "rounded-xl border border-[var(--divider-subtle)] bg-[var(--bg-default)] px-3 py-2",
          "transition-colors duration-[var(--duration)] ease-[var(--ease)]",
          "focus-within:bg-[var(--bg-tint)] focus-within:border-[var(--divider-strong)]",
          disabled ? "bg-[var(--bg-soft)] opacity-70" : "",
        ]
          .filter(Boolean)
          .join(" ")}
      >
        <textarea
          id={id}
          disabled={disabled}
          className="w-full resize-none bg-transparent font-sans text-sm leading-[20px] text-[var(--text-default)] placeholder:text-[var(--text-muted)] focus:outline-none disabled:cursor-not-allowed"
          {...rest}
        />
      </div>
    </div>
  );
}
