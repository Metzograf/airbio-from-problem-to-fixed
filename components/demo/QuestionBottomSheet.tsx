"use client";

import { useState } from "react";

export interface DiagnosticOption {
  id: string;
  label: string;
  hint?: string;
}

export interface DiagnosticQuestion {
  id: string;
  question: string;
  options: DiagnosticOption[];
}

interface QuestionBottomSheetProps {
  questions: DiagnosticQuestion[];
  /** Internal model confidence. Never shown to guests. */
  confidence?: number;
  /** Internal handover threshold. Never shown to guests. */
  confidenceThreshold?: number;
  disabled?: boolean;
  onSubmitAnswers: (formattedText: string) => void;
  onDismiss: () => void;
  /**
   * Controlled HIDE state. When given, the parent keeps (and persists) it,
   * so a hidden sheet stays hidden across reloads and the composer stays
   * available below the hidden bar.
   */
  minimized?: boolean;
  onMinimizedChange?: (minimized: boolean) => void;
}

export function QuestionBottomSheet({
  questions,
  disabled = false,
  onSubmitAnswers,
  onDismiss,
  minimized: controlledMinimized,
  onMinimizedChange,
}: QuestionBottomSheetProps) {
  const [stepIdx, setStepIdx] = useState(0);
  const [uncontrolledMinimized, setUncontrolledMinimized] = useState(false);
  const minimized =
    typeof controlledMinimized === "boolean"
      ? controlledMinimized
      : uncontrolledMinimized;
  const setMinimized = (next: boolean) => {
    if (onMinimizedChange) {
      onMinimizedChange(next);
    } else {
      setUncontrolledMinimized(next);
    }
  };
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [freeText, setFreeText] = useState("");

  if (questions.length === 0) return null;

  const safeIdx = Math.min(stepIdx, questions.length - 1);
  const current = questions[safeIdx];
  const isLast = safeIdx >= questions.length - 1;

  const commitAnswer = (answerText: string) => {
    const clean = answerText.trim();
    if (!clean || disabled) return;

    const nextAnswers = {
      ...answers,
      [current.id]: clean,
    };
    setAnswers(nextAnswers);
    setFreeText("");

    if (!isLast) {
      const nextQuestion = questions[safeIdx + 1];
      const existingNext = nextAnswers[nextQuestion.id] ?? "";
      const matchesPreset = nextQuestion.options.some(
        (o) => o.label === existingNext
      );
      setFreeText(matchesPreset ? "" : existingNext);
      setStepIdx(safeIdx + 1);
      return;
    }

    // Format all sequential answers into a concise guest reply
    const summaryLines =
      questions.length === 1
        ? nextAnswers[current.id]
        : questions
            .map((q) => {
              const ans = nextAnswers[q.id];
              return ans ? `${q.question} ${ans}` : null;
            })
            .filter(Boolean)
            .join(" — ");

    onSubmitAnswers(summaryLines);
  };

  const handleBack = () => {
    if (safeIdx === 0 || disabled) return;
    const prevIdx = safeIdx - 1;
    const prevQ = questions[prevIdx];
    const prevAns = answers[prevQ.id] ?? "";
    const matchesPreset = prevQ.options.some((o) => o.label === prevAns);
    setFreeText(matchesPreset ? "" : prevAns);
    setStepIdx(prevIdx);
  };

  if (minimized) {
    return (
      <div className="shrink-0 border-t border-divider bg-bg-secondary px-4 py-2">
        <div className="mx-auto flex w-full max-w-xl items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setMinimized(false)}
            aria-label="Show follow-up questions"
            className="flex min-h-11 flex-1 items-center gap-2 rounded-[var(--radius-xl)] bg-bg px-3.5 text-left transition-colors hover:bg-bg-soft"
          >
            <span
              aria-hidden="true"
              className="h-2 w-2 shrink-0 rounded-full border border-inverse bg-brand"
            />
            <span className="truncate font-mono text-label-s uppercase text-fg">
              QUESTIONS {safeIdx + 1}/{questions.length}
            </span>
          </button>
          <button
            type="button"
            onClick={onDismiss}
            className="min-h-11 min-w-11 shrink-0 rounded-[var(--radius-pill)] px-3 font-mono text-label-s uppercase text-fg-subtle hover:bg-bg-tint hover:text-fg"
          >
            SKIP
          </button>
        </div>
      </div>
    );
  }

  return (
    <section
      aria-label="Follow-up questions"
      className="shrink-0 rounded-t-[var(--radius-card)] border-t border-[var(--divider-medium)] bg-bg-secondary px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]"
    >
      <div className="mx-auto flex w-full max-w-xl flex-col gap-3">
        {/* Grab handle + Step header */}
        <div className="flex flex-col gap-2">
          <div
            aria-hidden="true"
            className="mx-auto h-1 w-9 rounded-full bg-[var(--divider-medium)]"
          />

          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-lg)] bg-brand px-2 py-0.5 font-mono text-label-s uppercase text-[var(--text-on-brand)]">
                QUESTION {safeIdx + 1}/{questions.length}
              </span>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setMinimized(true)}
                className="min-h-11 min-w-11 rounded-[var(--radius-pill)] px-3 font-mono text-label-s uppercase text-fg-subtle hover:bg-bg-tint hover:text-fg"
              >
                HIDE
              </button>
              <button
                type="button"
                onClick={onDismiss}
                className="min-h-11 min-w-11 rounded-[var(--radius-pill)] px-3 font-mono text-label-s uppercase text-fg-subtle hover:bg-bg-tint hover:text-fg"
              >
                SKIP
              </button>
            </div>
          </div>

          {questions.length > 1 ? (
            <div className="flex items-center gap-1.5">
              {questions.map((q, idx) => (
                <span
                  key={q.id}
                  aria-hidden="true"
                  className={[
                    "h-1 flex-1 rounded-full",
                    idx < safeIdx
                      ? "bg-inverse"
                      : idx === safeIdx
                        ? "border border-inverse bg-brand"
                        : "bg-bg-soft",
                  ].join(" ")}
                />
              ))}
            </div>
          ) : null}
        </div>

        {/* Current Question */}
        <p className="font-display text-lead font-normal leading-[1.35] text-fg">
          {current.question}
        </p>

        {/* Grounded Multiple-Choice Options */}
        <div className="flex max-h-48 flex-col gap-1.5 overflow-y-auto">
          {current.options.map((opt) => {
            const isSelected = answers[current.id] === opt.label;
            return (
              <button
                key={opt.id}
                type="button"
                disabled={disabled}
                onClick={() => commitAnswer(opt.label)}
                className={[
                  "min-h-11 w-full rounded-[var(--radius-xl)] border px-3.5 py-2.5 text-left transition-colors duration-[var(--duration)]",
                  "disabled:cursor-not-allowed disabled:opacity-50",
                  isSelected
                    ? "border-inverse bg-brand text-[var(--text-on-brand)]"
                    : "border-divider bg-bg text-fg hover:bg-bg-tint",
                ].join(" ")}
              >
                <span className="block text-[14px] font-medium leading-[1.35]">
                  {opt.label}
                </span>
                {opt.hint ? (
                  <span className="mt-0.5 block text-[12px] leading-[1.3] text-fg-subtle">
                    {opt.hint}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>

        {/* Free-text field + Back / Next controls */}
        <div className="flex items-center gap-2">
          {safeIdx > 0 ? (
            <button
              type="button"
              disabled={disabled}
              onClick={handleBack}
              className="min-h-11 shrink-0 rounded-[var(--radius-xl)] border border-divider bg-bg px-3 font-mono text-label-s uppercase text-fg-subtle hover:bg-bg-tint hover:text-fg disabled:opacity-50"
            >
              BACK
            </button>
          ) : null}

          <div className="flex min-h-11 flex-1 items-center gap-1.5 rounded-[var(--radius-2xl)] border border-[var(--divider-medium)] bg-bg py-0.5 pl-3 pr-0.5 focus-within:border-[var(--divider-strong)]">
            <input
              type="text"
              value={freeText}
              disabled={disabled}
              onChange={(e) => setFreeText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && freeText.trim()) {
                  e.preventDefault();
                  commitAnswer(freeText);
                }
              }}
              placeholder="Or type your own answer..."
              aria-label="Custom answer"
              className="min-w-0 flex-1 bg-transparent py-1.5 text-sm text-fg placeholder:text-fg-muted focus:outline-none"
            />
            <button
              type="button"
              disabled={disabled || !freeText.trim()}
              onClick={() => commitAnswer(freeText)}
              className="min-h-11 min-w-11 shrink-0 rounded-[var(--radius-pill)] bg-inverse px-3.5 font-mono text-label-s uppercase text-fg-inverse transition-opacity disabled:cursor-not-allowed disabled:opacity-35"
            >
              {isLast ? "SEND" : "NEXT"}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
