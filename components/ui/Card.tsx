import type { HTMLAttributes, ReactNode } from "react";

export type CardSurface = "raised" | "default" | "secondary";
export type CardDensity = "default" | "compact";

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  surface?: CardSurface;
  density?: CardDensity;
  accentChanged?: boolean;
  children: ReactNode;
}

const surfaceClasses: Record<CardSurface, string> = {
  raised: "bg-[var(--bg-raised)]",
  default: "bg-[var(--bg-default)] border border-[var(--divider-subtle)]",
  secondary: "bg-[var(--bg-secondary)]",
};

const densityClasses: Record<CardDensity, string> = {
  default: "rounded-card p-5 md:p-6",
  compact: "rounded-xl p-4",
};

export function Card({
  surface = "raised",
  density = "default",
  accentChanged = false,
  children,
  className = "",
  ...rest
}: CardProps) {
  return (
    <div
      className={[
        surfaceClasses[surface],
        densityClasses[density],
        accentChanged ? "border-l-[3px] border-l-[var(--bg-highlight)]" : "",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      {...rest}
    >
      {children}
    </div>
  );
}
