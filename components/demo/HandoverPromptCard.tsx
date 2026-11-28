"use client";

export interface PendingHandoverPrompt {
  summary: string;
  confidence: number;
  confidenceThreshold: number;
}

interface HandoverPromptCardProps {
  prompt: PendingHandoverPrompt;
  busy?: boolean;
  onConfirmHandover: () => void;
  onDismiss: () => void;
}

export function HandoverPromptCard({
  prompt,
  busy = false,
  onConfirmHandover,
  onDismiss,
}: HandoverPromptCardProps) {
  const confPct = Math.round(prompt.confidence * 100);
  const threshPct = Math.round(prompt.confidenceThreshold * 100);

  return (
    <section
      aria-label="Forward to human team"
      className="flex w-full flex-col gap-3.5 rounded-[var(--radius-card)] bg-bg-raised p-5 text-fg"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-lg)] bg-brand px-2.5 py-1 font-mono text-label-s uppercase text-[var(--text-on-brand)]">
          <span
            aria-hidden="true"
            className="h-1.5 w-1.5 shrink-0 rounded-full bg-inverse"
          />
          READY FOR TEAM
        </span>

        <span className="font-mono text-label-s uppercase tabular-nums text-fg-muted">
          CLARITY {confPct}% · MIN {threshPct}%
        </span>
      </div>

      <div>
        <h2 className="font-display text-h3 font-normal text-fg">
          Forward this to a team member?
        </h2>
        <p className="mt-1 text-sm leading-5 text-fg-subtle">
          We gathered enough details to hand your case directly to our local
          team without repeating any questions.
        </p>
      </div>

      {prompt.summary ? (
        <div className="rounded-[var(--radius-xl)] bg-bg px-3.5 py-2.5">
          <span className="block font-mono text-label-s uppercase text-fg-muted">
            SUMMARY FOR TEAM
          </span>
          <p className="mt-1 text-sm leading-5 text-fg">{prompt.summary}</p>
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-2.5 pt-0.5">
        <button
          type="button"
          disabled={busy}
          onClick={onConfirmHandover}
          className="flex min-h-11 items-center justify-center rounded-[var(--radius-lg)] bg-inverse px-3 text-center font-mono text-label-m uppercase text-fg-inverse transition-colors hover:bg-[var(--color-dark-80)] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? "FORWARDING..." : "FORWARD TO TEAM"}
        </button>

        <button
          type="button"
          disabled={busy}
          onClick={onDismiss}
          className="flex min-h-11 items-center justify-center rounded-[var(--radius-lg)] border border-divider bg-bg px-3 text-center font-mono text-label-m uppercase text-fg transition-colors hover:bg-bg-tint disabled:cursor-not-allowed disabled:opacity-50"
        >
          KEEP CHATTING
        </button>
      </div>
    </section>
  );
}
