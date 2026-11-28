import { Badge } from "./Badge";

export type MessageVariant = "guest" | "team" | "ai" | "draft";

export interface MessageProps {
  variant: MessageVariant;
  body: string;
  sender: string;
  time: string;
  className?: string;
}

const bubbleStyles: Record<MessageVariant, string> = {
  guest:
    "bg-[var(--bg-inverse)] text-[var(--text-inverse)] rounded-xl rounded-br-[var(--radius-md)]",
  ai:
    "bg-[var(--bg-default)] text-[var(--text-default)] border border-[var(--divider-subtle)] rounded-xl rounded-bl-[var(--radius-md)]",
  team:
    "bg-[var(--bg-secondary)] text-[var(--text-default)] rounded-xl rounded-bl-[var(--radius-md)]",
  draft:
    "bg-[var(--bg-highlight)] text-[var(--text-on-brand)] border border-dashed border-[var(--divider-strong)] rounded-xl rounded-br-[var(--radius-md)]",
};

export function Message({
  variant,
  body,
  sender,
  time,
  className = "",
}: MessageProps) {
  const isRight = variant === "guest" || variant === "draft";

  return (
    <div
      className={[
        "flex flex-col gap-1",
        isRight ? "items-end" : "items-start",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {variant === "ai" ? (
        <div className="flex items-center gap-1.5 px-0.5">
          <span className="font-mono text-label-s uppercase text-[var(--text-subtle)]">
            {sender}
          </span>
          <Badge variant="neutral">AUTO</Badge>
        </div>
      ) : variant === "team" ? (
        <span className="font-mono text-label-s uppercase text-[var(--text-subtle)] px-0.5">
          {sender}
        </span>
      ) : null}

      <div
        className={`max-w-[82%] px-4 py-3 text-sm leading-[21px] whitespace-pre-line ${bubbleStyles[variant]}`}
      >
        {body}
      </div>

      <span className="font-mono text-label-s uppercase text-[var(--text-muted)] tabular-nums px-0.5">
        {time}
      </span>
    </div>
  );
}
