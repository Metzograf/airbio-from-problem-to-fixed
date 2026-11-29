import type { ClosureStatus } from "@/lib/case-closure";
import type { AttentionItem } from "@/lib/case-attention";
import { Badge } from "@/components/ui";

/**
 * Team-only card: what still keeps the case open (one rule for both modes,
 * lib/case-closure.ts) and what needs attention now (lib/case-attention.ts).
 */
export function CaseClosureCard({
  closure,
  attention,
}: {
  closure: ClosureStatus;
  attention: AttentionItem[];
}) {
  return (
    <section
      aria-label="Case closure"
      className="flex flex-col gap-3 rounded-[var(--radius-card)] border border-[var(--divider-subtle)] bg-bg-default p-4"
    >
      {attention.length > 0 ? (
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-label-s uppercase text-fg-subtle">
              Needs attention
            </span>
            <Badge variant="status" status={attention.some((a) => a.level === "urgent") ? "urgent" : "high"}>
              {attention.length} OPEN
            </Badge>
          </div>
          <ul className="flex flex-col gap-1.5">
            {attention.map((item) => (
              <li key={item.id} className="flex flex-col gap-0.5 text-sm leading-[21px] text-fg">
                <span>{item.label}</span>
                <span className="text-xs leading-4 text-fg-subtle">
                  {`Source: ${item.source}`}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div
        className={[
          "flex flex-col gap-2",
          attention.length > 0 ? "border-t border-[var(--divider-subtle)] pt-3" : "",
        ].join(" ")}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-label-s uppercase text-fg-subtle">
            Case closure
          </span>
          {closure.canClose ? (
            <Badge variant="status" status="done">
              CAN CLOSE
            </Badge>
          ) : (
            <Badge variant="neutral">{closure.blockers.length} BLOCKING</Badge>
          )}
        </div>
        {closure.canClose ? (
          <p className="text-sm leading-[21px] text-fg">
            The fix is confirmed and the guest has been told.
          </p>
        ) : (
          <ul className="flex flex-col gap-1 text-sm leading-[21px] text-fg">
            {closure.blockers.map((b) => (
              <li key={b.id}>{b.label}</li>
            ))}
          </ul>
        )}
        {closure.followUps.length > 0 ? (
          <p className="text-xs leading-4 text-fg-subtle">
            {`Open internal follow-ups (they do not close the case): ${closure.followUps
              .map((t) => t.title)
              .join("; ")}.`}
          </p>
        ) : null}
        <span className="text-xs leading-4 text-fg-subtle">
          {`Source: ${closure.source}`}
        </span>
      </div>
    </section>
  );
}
