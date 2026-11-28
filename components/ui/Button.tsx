import type { ButtonHTMLAttributes, ReactNode } from "react";

export type ButtonVariant =
  | "primary"
  | "secondary"
  | "tertiary"
  | "highlight"
  | "pill";
export type ButtonSize = "sm" | "md";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: ReactNode;
}

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    "bg-[var(--bg-inverse)] text-[var(--text-inverse)] hover:bg-[var(--color-dark-80)] rounded-lg",
  secondary:
    "bg-[var(--bg-soft)] text-[var(--text-default)] hover:bg-[var(--bg-tint)] rounded-lg",
  tertiary:
    "bg-[var(--bg-default)] text-[var(--text-default)] border border-[var(--divider-subtle)] hover:bg-[var(--bg-tint)] rounded-lg",
  highlight:
    "bg-[var(--bg-highlight)] text-[var(--text-on-brand)] hover:opacity-90 rounded-lg",
  pill: "bg-[var(--bg-inverse)] text-[var(--text-inverse)] hover:bg-[var(--color-dark-80)] rounded-[var(--radius-pill)] px-8",
};

const sizeClasses: Record<ButtonSize, string> = {
  sm: "h-8 px-3",
  md: "h-10 px-4",
};

/**
 * Class string for the Button contract. Use it to style a Next.js <Link> as a
 * button instead of nesting a <button> inside an <a> (invalid HTML).
 */
export function buttonClasses({
  variant = "primary",
  size = "md",
  className = "",
}: { variant?: ButtonVariant; size?: ButtonSize; className?: string } = {}): string {
  const paddingClass =
    variant === "pill" ? (size === "sm" ? "h-8" : "h-10") : sizeClasses[size];
  return [
    "inline-flex items-center justify-center gap-2 font-mono text-label-l uppercase whitespace-nowrap cursor-pointer",
    "transition-colors duration-[var(--duration)] ease-[var(--ease)]",
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--divider-strong)]",
    "disabled:bg-[var(--bg-soft)] disabled:text-[var(--text-disabled)] disabled:cursor-not-allowed disabled:hover:bg-[var(--bg-soft)]",
    variantClasses[variant],
    paddingClass,
    className,
  ]
    .filter(Boolean)
    .join(" ");
}

export function Button({
  variant = "primary",
  size = "md",
  icon,
  children,
  className = "",
  disabled,
  type = "button",
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled}
      className={buttonClasses({ variant, size, className })}
      {...rest}
    >
      {icon ? <span className="inline-flex shrink-0">{icon}</span> : null}
      <span>{children}</span>
    </button>
  );
}
