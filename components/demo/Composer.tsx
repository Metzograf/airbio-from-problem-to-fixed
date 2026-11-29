"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

export type VoiceState = "idle" | "requesting" | "recording" | "transcribing";

export interface InlineBanner {
  tone: "info" | "warning";
  label: string;
  message: string;
}

export interface PendingImage {
  dataUrl: string;
  name: string;
  sizeLabel: string;
}

export interface ComposerSuggestion {
  id: string;
  label: string;
  hint?: string;
}

/** Single-line pills above the composer. Used for starters and wizard answers. */
export interface ComposerSuggestions {
  /** Changes whenever the set changes, so the pills animate in again. */
  key: string;
  title?: string;
  meta?: string;
  items: ComposerSuggestion[];
  pendingId?: string | null;
  onSelect: (id: string) => void;
  onBack?: () => void;
  onSkip?: () => void;
}

interface ComposerProps {
  value: string;
  onChange: (next: string) => void;
  onSend: () => void;
  disabled: boolean;
  pendingImage: PendingImage | null;
  onSelectImageFile: (file: File) => void;
  onRemoveImage: () => void;
  voiceState: VoiceState;
  voiceElapsedSec: number;
  voiceLevel: number;
  onStartVoice: () => void;
  onStopVoice: () => void;
  onCancelVoice: () => void;
  banner: InlineBanner | null;
  onDismissBanner: () => void;
  suggestions?: ComposerSuggestions | null;
}

const BUTTON = 44;
const MAX_TEXTAREA = 132;
const WAVE_BARS = 40;

function formatTimer(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

let measureCtx: CanvasRenderingContext2D | null = null;
function textWidth(text: string, font: string): number {
  if (!measureCtx) {
    measureCtx = document.createElement("canvas").getContext("2d");
  }
  if (!measureCtx) return 0;
  measureCtx.font = font;
  return measureCtx.measureText(text).width;
}

export function Composer({
  value,
  onChange,
  onSend,
  disabled,
  pendingImage,
  onSelectImageFile,
  onRemoveImage,
  voiceState,
  voiceElapsedSec,
  voiceLevel,
  onStartVoice,
  onStopVoice,
  onCancelVoice,
  banner,
  onDismissBanner,
  suggestions = null,
}: ComposerProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const capsuleRef = useRef<HTMLDivElement | null>(null);
  const plusRef = useRef<HTMLButtonElement | null>(null);
  const fieldRef = useRef<HTMLDivElement | null>(null);
  const actionRef = useRef<HTMLButtonElement | null>(null);
  const flipRef = useRef<DOMRect[] | null>(null);

  const [multiline, setMultiline] = useState(false);
  const [levels, setLevels] = useState<number[]>(() =>
    Array(WAVE_BARS).fill(0.12)
  );

  const recording = voiceState === "recording";
  const voiceBusy = voiceState === "requesting" || voiceState === "transcribing";
  const hasContent = value.trim().length > 0 || pendingImage !== null;
  const canSend = !disabled && voiceState === "idle" && hasContent;

  // One button: mic when empty, send when there is content, check while recording.
  const actionMode: "mic" | "send" | "stop" = recording
    ? "stop"
    : hasContent
      ? "send"
      : "mic";

  // Rolling waveform from the live input level.
  useEffect(() => {
    if (!recording) {
      setLevels(Array(WAVE_BARS).fill(0.12));
      return;
    }
    setLevels((prev) => [
      ...prev.slice(1),
      Math.max(0.12, Math.min(1, voiceLevel * 1.4 + 0.08)),
    ]);
  }, [voiceLevel, recording]);

  // Stack the text above the buttons as soon as it no longer fits on one line beside them.
  useLayoutEffect(() => {
    const capsule = capsuleRef.current;
    const el = textareaRef.current;
    if (!capsule || !el) return;
    const style = getComputedStyle(el);
    const font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const inlineWidth = capsule.clientWidth - 12 - BUTTON * 2 - 4 - 8;
    const width = textWidth(value, font);
    let next = multiline;
    if (recording || voiceBusy || value.length === 0) next = false;
    else if (value.includes("\n")) next = true;
    else if (!multiline && width > inlineWidth - 2) next = true;
    else if (multiline && width < inlineWidth - 24) next = false;

    if (next !== multiline) {
      flipRef.current = [plusRef, fieldRef, actionRef].map(
        (r) => r.current?.getBoundingClientRect() ?? new DOMRect()
      );
      setMultiline(next);
    }
  }, [value, multiline, recording, voiceBusy]);

  // FLIP: animate the buttons and the field from their old spot to the new one.
  useLayoutEffect(() => {
    const before = flipRef.current;
    flipRef.current = null;
    if (!before) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    [plusRef, fieldRef, actionRef].forEach((r, i) => {
      const node = r.current;
      if (!node) return;
      const after = node.getBoundingClientRect();
      const dx = before[i].left - after.left;
      const dy = before[i].top - after.top;
      if (!dx && !dy) return;
      node.animate(
        [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }],
        { duration: 280, easing: "cubic-bezier(.2,.8,.2,1)" }
      );
    });
  }, [multiline]);

  // Grow the textarea smoothly with its content.
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    const previous = el.offsetHeight;
    el.style.height = "auto";
    const target = Math.max(BUTTON, Math.min(el.scrollHeight, MAX_TEXTAREA));
    el.style.overflowY = el.scrollHeight > MAX_TEXTAREA ? "auto" : "hidden";
    el.style.height = `${previous}px`;
    void el.offsetHeight;
    el.style.height = `${target}px`;
  }, [value, multiline]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const isCoarsePointer =
      typeof window !== "undefined" &&
      window.matchMedia &&
      window.matchMedia("(pointer: coarse)").matches;

    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !isCoarsePointer &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      if (canSend) onSend();
    }
  };

  const handleAction = () => {
    if (actionMode === "stop") return onStopVoice();
    if (actionMode === "send") {
      if (canSend) onSend();
      return;
    }
    onStartVoice();
  };

  const handlePlus = () => {
    if (recording) return onCancelVoice();
    fileInputRef.current?.click();
  };

  const actionLabel =
    actionMode === "stop"
      ? "Finish voice input"
      : actionMode === "send"
        ? "Send message"
        : "Voice input";

  const actionDisabled =
    actionMode === "send"
      ? !canSend
      : disabled || voiceBusy;

  const suggestionsDisabled = disabled || voiceState !== "idle";

  return (
    <div
      className="shrink-0 bg-bg px-3 pt-1 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
      onKeyDown={(e) => {
        if (e.key === "Escape" && recording) onCancelVoice();
      }}
    >
      <div className="mx-auto flex w-full max-w-xl flex-col gap-2">
        {banner ? (
          <div
            role="status"
            aria-live="polite"
            className={[
              "composer-rise flex items-center justify-between gap-2 rounded-[var(--radius-2xl)] px-4 py-2.5",
              banner.tone === "warning"
                ? "bg-[var(--status-high-bg)] text-[var(--status-high-fg)]"
                : "bg-bg-secondary text-fg",
            ].join(" ")}
          >
            <div className="min-w-0 flex-1">
              <span className="block font-mono text-label-s uppercase">
                {banner.label}
              </span>
              <p className="mt-0.5 text-[13px] leading-[1.35] break-words">
                {banner.message}
              </p>
            </div>
            <button
              type="button"
              onClick={onDismissBanner}
              aria-label="Dismiss notice"
              className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-[var(--radius-pill)] px-3 font-mono text-label-s uppercase transition-colors hover:bg-bg-tint"
            >
              DISMISS
            </button>
          </div>
        ) : null}

        {suggestions && suggestions.items.length > 0 ? (
          <div
            key={suggestions.key}
            className={[
              "flex flex-col gap-1 transition-opacity duration-[var(--duration)]",
              value.trim().length > 0 ? "opacity-40" : "opacity-100",
            ].join(" ")}
          >
            {suggestions.title || suggestions.onSkip || suggestions.onBack ? (
              <div className="flex items-center justify-between gap-2 px-1.5">
                <span className="truncate font-mono text-label-s uppercase text-fg-muted tabular-nums">
                  {[suggestions.title, suggestions.meta]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                <div className="flex shrink-0 items-center">
                  {suggestions.onBack ? (
                    <button
                      type="button"
                      disabled={suggestionsDisabled}
                      onClick={suggestions.onBack}
                      className="min-h-9 rounded-[var(--radius-pill)] px-2.5 font-mono text-label-s uppercase text-fg-subtle transition-colors hover:bg-bg-tint hover:text-fg disabled:opacity-50"
                    >
                      BACK
                    </button>
                  ) : null}
                  {suggestions.onSkip ? (
                    <button
                      type="button"
                      disabled={suggestionsDisabled}
                      onClick={suggestions.onSkip}
                      className="min-h-9 rounded-[var(--radius-pill)] px-2.5 font-mono text-label-s uppercase text-fg-subtle transition-colors hover:bg-bg-tint hover:text-fg disabled:opacity-50"
                    >
                      SKIP
                    </button>
                  ) : null}
                </div>
              </div>
            ) : null}

            <div
              role="group"
              aria-label={suggestions.title ?? "Suggestions"}
              className="composer-pills -mx-3 flex snap-x snap-mandatory scroll-px-3 gap-2 overflow-x-auto overscroll-x-contain px-3 pb-1"
            >
              {suggestions.items.map((item, idx) => {
                const pending = suggestions.pendingId === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={suggestionsDisabled}
                    onClick={() => suggestions.onSelect(item.id)}
                    title={item.hint}
                    aria-label={
                      item.hint ? `${item.label}. ${item.hint}` : item.label
                    }
                    style={{ animationDelay: `${idx * 50}ms` }}
                    className={[
                      "composer-rise min-h-10 shrink-0 snap-start whitespace-nowrap rounded-[var(--radius-pill)] px-4 text-[14px] leading-none",
                      "transition-[background-color,transform] duration-[var(--duration)] ease-[var(--ease)] active:scale-95",
                      "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--divider-strong)]",
                      "disabled:cursor-not-allowed",
                      pending
                        ? "bg-brand text-[var(--text-on-brand)]"
                        : "bg-bg-secondary text-fg hover:bg-bg-soft disabled:opacity-60",
                    ].join(" ")}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        <div
          ref={capsuleRef}
          className="rounded-[var(--radius-3xl)] border border-[var(--divider-medium)] bg-bg p-1.5 transition-colors duration-[var(--duration)] focus-within:border-[var(--divider-strong)]"
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="sr-only"
            tabIndex={-1}
            aria-label="Upload photo"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) onSelectImageFile(file);
              event.target.value = "";
            }}
          />

          {pendingImage ? (
            <div className="composer-pop relative mt-1 mb-1.5 ml-1.5 h-16 w-16">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={pendingImage.dataUrl}
                alt={`Selected photo, ${pendingImage.sizeLabel}`}
                className="h-full w-full rounded-[var(--radius-xl)] bg-bg-soft object-cover"
              />
              <button
                type="button"
                onClick={onRemoveImage}
                aria-label="Remove attached photo"
                className="absolute -top-2 -right-2 flex h-7 w-7 items-center justify-center rounded-[var(--radius-pill)] bg-inverse text-fg-inverse"
              >
                <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path d="M4 4L12 12M12 4L4 12" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                </svg>
              </button>
            </div>
          ) : null}

          <div
            className="grid grid-cols-[44px_minmax(0,1fr)_44px] items-end gap-x-0.5"
            style={{
              gridTemplateAreas: multiline
                ? '"field field field" "plus . action"'
                : '"plus field action"',
            }}
          >
            <button
              ref={plusRef}
              type="button"
              disabled={disabled || voiceBusy}
              onClick={handlePlus}
              aria-label={recording ? "Cancel voice input" : "Attach photo"}
              title={recording ? "Cancel voice input" : "Attach photo"}
              className="flex h-11 w-11 items-center justify-center rounded-[var(--radius-pill)] text-fg-subtle transition-[background-color,color,transform] duration-[var(--duration)] [grid-area:plus] hover:bg-bg-tint hover:text-fg active:scale-90 disabled:cursor-not-allowed disabled:opacity-35"
            >
              <svg
                width="20"
                height="20"
                viewBox="0 0 20 20"
                fill="none"
                aria-hidden="true"
                className={[
                  "transition-transform duration-300 ease-[cubic-bezier(.34,1.45,.64,1)]",
                  recording ? "rotate-45" : "",
                ].join(" ")}
              >
                <path d="M10 4v12M4 10h12" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              </svg>
            </button>

            <div ref={fieldRef} className="relative min-w-0 [grid-area:field]">
              <label htmlFor="demo-chat-input" className="sr-only">
                Message
              </label>
              <textarea
                ref={textareaRef}
                id="demo-chat-input"
                rows={1}
                value={value}
                onChange={(e) => onChange(e.target.value)}
                onKeyDown={handleKeyDown}
                onPaste={(e) => {
                  const file = Array.from(e.clipboardData?.files ?? []).find(
                    (f) => f.type.startsWith("image/")
                  );
                  if (file) {
                    e.preventDefault();
                    onSelectImageFile(file);
                  }
                }}
                disabled={disabled || recording || voiceBusy}
                placeholder="Message Arbio"
                className={[
                  "block h-11 w-full resize-none overflow-hidden bg-transparent text-base leading-[1.4] text-fg transition-[height] duration-150 ease-[var(--ease)] placeholder:text-fg-muted focus:outline-none",
                  multiline ? "px-2.5 pt-2.5 pb-1" : "px-1 py-[11px]",
                  recording || voiceBusy ? "invisible" : "",
                ].join(" ")}
              />

              {recording || voiceBusy ? (
                <div
                  role="status"
                  aria-live="polite"
                  className="composer-fade absolute inset-0 flex items-center gap-3 px-1"
                >
                  {recording ? (
                    <>
                      <span className="font-mono text-[13px] tabular-nums text-fg-subtle">
                        {formatTimer(voiceElapsedSec)}
                      </span>
                      <span className="sr-only">Recording</span>
                      <div
                        aria-hidden="true"
                        className="flex h-7 min-w-0 flex-1 items-center justify-end gap-[2px] overflow-hidden"
                      >
                        {levels.map((level, idx) => (
                          <span
                            key={idx}
                            style={{ transform: `scaleY(${level})` }}
                            className="h-full w-[2px] shrink-0 rounded-full bg-fg transition-transform duration-100 ease-linear"
                          />
                        ))}
                      </div>
                    </>
                  ) : (
                    <span className="composer-shimmer font-mono text-label-s uppercase text-fg-subtle">
                      {voiceState === "requesting" ? "OPENING MIC" : "TRANSCRIBING"}
                    </span>
                  )}
                </div>
              ) : null}
            </div>

            <button
              ref={actionRef}
              type="button"
              disabled={actionDisabled}
              onClick={handleAction}
              aria-label={actionLabel}
              title={actionLabel}
              data-mode={actionMode}
              className={[
                "relative flex h-11 w-11 items-center justify-center rounded-[var(--radius-pill)] [grid-area:action]",
                "transition-[background-color,color,opacity,transform] duration-200 ease-[var(--ease)] active:scale-90",
                "disabled:cursor-not-allowed",
                actionMode === "send"
                  ? "bg-brand text-[var(--text-on-brand)] disabled:opacity-45"
                  : actionMode === "stop"
                    ? "bg-inverse text-fg-inverse"
                    : "text-fg-subtle hover:bg-bg-tint hover:text-fg disabled:opacity-35",
              ].join(" ")}
            >
              <ActionIcon visible={actionMode === "mic"}>
                <rect x="7.25" y="2.75" width="5.5" height="9.5" rx="2.75" stroke="currentColor" strokeWidth="1.5" />
                <path d="M4.5 9.75a5.5 5.5 0 0 0 11 0M10 15.25v2.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </ActionIcon>
              <ActionIcon visible={actionMode === "send"}>
                <path d="M10 15.5v-11M10 4.5l-5 5M10 4.5l5 5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
              </ActionIcon>
              <ActionIcon visible={actionMode === "stop"}>
                <path d="M4.5 10.5l3.5 3.5 7.5-8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
              </ActionIcon>
            </button>
          </div>
        </div>

        <p className="text-center font-mono text-label-s uppercase text-fg-muted">
          ARBIO AI ASSISTANT
        </p>
      </div>
    </div>
  );
}

function ActionIcon({
  visible,
  children,
}: {
  visible: boolean;
  children: React.ReactNode;
}) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 20 20"
      fill="none"
      aria-hidden="true"
      className={[
        "absolute inset-0 m-auto transition-[opacity,transform] ease-[cubic-bezier(.34,1.45,.64,1)]",
        visible
          ? "scale-100 rotate-0 opacity-100 duration-300"
          : "scale-50 -rotate-45 opacity-0 duration-150",
      ].join(" ")}
    >
      {children}
    </svg>
  );
}
