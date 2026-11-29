"use client";

import type {
  WizardCompletedItem,
  WizardStepPayload,
} from "@/lib/demo-wizards";

interface InlineWizardCardProps {
  wizard: WizardStepPayload;
  disabled: boolean;
  canGoBack: boolean;
  selectedOptionId?: string | null;
  onSelectOption: (optionId: string) => void;
  onBack: () => void;
  onSkip: () => void;
}

export function InlineWizardCard({
  wizard,
  disabled,
  canGoBack,
  selectedOptionId,
  onSelectOption,
  onBack,
  onSkip,
}: InlineWizardCardProps) {
  const currentStep = Math.min(wizard.stepIndex + 1, wizard.totalSteps);
  // The API sends a ready label when it knows whether the total is exact
  // ("STEP 2/2" or "STEP 1"). Older payloads fall back to index/total.
  const stepLabel =
    typeof wizard.stepLabel === "string" && wizard.stepLabel.trim()
      ? wizard.stepLabel.trim()
      : wizard.totalStepsExact === false
        ? `STEP ${currentStep}`
        : `STEP ${currentStep}/${wizard.totalSteps}`;

  return (
    <section
      aria-label="Follow-up questions"
      className="w-full rounded-[var(--radius-card)] bg-bg-secondary p-4"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-2 font-mono text-label-s uppercase text-fg-subtle">
          <span
            aria-hidden="true"
            className="inline-block h-2 w-2 rounded-full border border-inverse bg-brand"
          />
          {wizard.title}
        </span>
        <span className="font-mono text-label-s uppercase text-fg-muted tabular-nums">
          {stepLabel}
        </span>
      </div>

      <p className="mt-3 font-display text-lead font-normal leading-[1.35] text-fg break-words">
        {wizard.question}
      </p>

      <div className="mt-3.5 flex flex-col gap-2">
        {wizard.options.map((option) => {
          const isSelected = selectedOptionId === option.id;
          return (
            <button
              key={option.id}
              type="button"
              disabled={disabled}
              onClick={() => onSelectOption(option.id)}
              className={[
                "min-h-11 w-full rounded-[var(--radius-xl)] px-4 py-3 text-left transition-colors duration-[var(--duration)] ease-[var(--ease)]",
                "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fg",
                "disabled:cursor-not-allowed disabled:opacity-60",
                isSelected
                  ? "bg-brand text-[var(--text-on-brand)]"
                  : "bg-bg text-fg active:bg-bg-soft hover:bg-bg-tint",
              ].join(" ")}
            >
              <span className="block text-[14px] font-medium leading-[1.35]">
                {option.label}
              </span>
              {option.hint ? (
                <span
                  className={[
                    "mt-0.5 block text-[12px] leading-[1.35]",
                    isSelected
                      ? "text-[var(--text-on-brand)] opacity-80"
                      : "text-fg-subtle",
                  ].join(" ")}
                >
                  {option.hint}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      <div className="mt-3 flex items-center justify-between gap-2 pt-1">
        {canGoBack ? (
          <button
            type="button"
            disabled={disabled}
            onClick={onBack}
            className="min-h-11 min-w-11 rounded-[var(--radius-pill)] px-3 font-mono text-label-s uppercase text-fg-subtle transition-colors hover:bg-bg-tint hover:text-fg disabled:opacity-50"
          >
            BACK
          </button>
        ) : (
          <span className="px-1 font-mono text-label-s uppercase text-fg-muted">
            OR TYPE BELOW
          </span>
        )}
        <button
          type="button"
          disabled={disabled}
          onClick={onSkip}
          className="min-h-11 min-w-11 rounded-[var(--radius-pill)] px-3 font-mono text-label-s uppercase text-fg-subtle transition-colors hover:bg-bg-tint hover:text-fg disabled:opacity-50"
        >
          SKIP
        </button>
      </div>
    </section>
  );
}

interface CompletedWizardSummaryProps {
  items: WizardCompletedItem[];
}

export function CompletedWizardSummary({ items }: CompletedWizardSummaryProps) {
  if (items.length === 0) return null;

  return (
    <div className="mt-3 rounded-[var(--radius-xl)] bg-bg p-3">
      <p className="font-mono text-label-s uppercase text-fg-muted">
        CHECK SUMMARY
      </p>
      <dl className="mt-2 space-y-1.5">
        {items.map((item, idx) => (
          <div
            key={`${item.question}-${idx}`}
            className="flex flex-col gap-0.5 border-t border-divider pt-1.5 first:border-t-0 first:pt-0"
          >
            <dt className="text-[12px] leading-[1.3] text-fg-subtle">
              {item.question}
            </dt>
            <dd className="text-[13px] font-medium leading-[1.3] text-fg">
              {item.answer}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
