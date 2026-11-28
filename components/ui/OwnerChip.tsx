export interface OwnerChipProps {
  team: string;
  name?: string | null;
  className?: string;
}

function getInitials(label: string): string {
  const parts = label
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function OwnerChip({ team, name, className = "" }: OwnerChipProps) {
  const displayName = name?.trim() || "Unassigned";
  const initials = getInitials(name?.trim() || team);

  return (
    <div className={`inline-flex items-center gap-2 ${className}`}>
      <span
        aria-hidden="true"
        className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--bg-inverse)] text-[var(--text-inverse)] font-mono text-label-s uppercase"
      >
        {initials}
      </span>
      <span className="font-mono text-label-s uppercase text-[var(--text-muted)]">
        {team}
      </span>
      <span className="text-sm leading-[21px] text-[var(--text-default)]">
        {displayName}
      </span>
    </div>
  );
}
