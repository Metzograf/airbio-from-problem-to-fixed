"use client";

import { useEffect, useRef } from "react";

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
}

function formatTimer(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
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
}: ComposerProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
  }, [value]);

  const canSend =
    !disabled &&
    voiceState === "idle" &&
    (value.trim().length > 0 || pendingImage !== null);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const isCoarsePointer =
      typeof window !== "undefined" &&
      window.matchMedia &&
      window.matchMedia("(pointer: coarse)").matches;

    if (event.key === "Enter" && !event.shiftKey && !isCoarsePointer) {
      event.preventDefault();
      if (canSend) {
        onSend();
      }
    }
  };

  const levelBars = [0.25, 0.55, 0.9, 1, 0.72, 0.4];

  return (
    <div className="shrink-0 bg-bg px-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))]">
      <div className="mx-auto flex w-full max-w-xl flex-col gap-2.5">
        {banner ? (
          <div
            role="status"
            aria-live="polite"
            className={[
              "flex items-center justify-between gap-2 rounded-[var(--radius-2xl)] px-4 py-2.5",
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

        {pendingImage ? (
          <div className="flex items-center justify-between gap-3 rounded-[var(--radius-2xl)] bg-bg-secondary p-2.5 pl-3">
            <div className="flex min-w-0 items-center gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={pendingImage.dataUrl}
                alt="Selected preview"
                className="h-12 w-12 shrink-0 rounded-[var(--radius-xl)] bg-bg-soft object-cover"
              />
              <div className="min-w-0">
                <p className="truncate text-[14px] font-medium text-fg">
                  {pendingImage.name}
                </p>
                <p className="mt-0.5 font-mono text-label-s uppercase text-fg-muted">
                  PHOTO READY · {pendingImage.sizeLabel}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onRemoveImage}
              aria-label="Remove attached photo"
              className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-[var(--radius-pill)] bg-bg text-fg-subtle transition-colors hover:bg-bg-soft hover:text-fg"
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 16 16"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M4 4L12 12M12 4L4 12"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          </div>
        ) : null}

        {voiceState === "recording" ? (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center justify-between gap-2 rounded-[var(--radius-3xl)] bg-bg-secondary px-4 py-2.5"
          >
            <div className="flex min-w-0 items-center gap-3">
              <span
                aria-hidden="true"
                className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full border border-inverse bg-brand"
              />
              <div className="min-w-0">
                <span className="block font-mono text-label-s uppercase text-fg">
                  RECORDING
                </span>
                <span className="font-mono text-[13px] tabular-nums text-fg-subtle">
                  {formatTimer(voiceElapsedSec)}
                </span>
              </div>
              <div aria-hidden="true" className="ml-1 flex h-6 items-end gap-1">
                {levelBars.map((weight, idx) => {
                  const scaled = Math.max(
                    0.18,
                    Math.min(1, voiceLevel * weight + 0.12)
                  );
                  return (
                    <span
                      key={idx}
                      style={{ height: `${Math.round(scaled * 22)}px` }}
                      className="w-1 rounded-full bg-fg transition-[height] duration-75"
                    />
                  );
                })}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={onCancelVoice}
                className="min-h-11 rounded-[var(--radius-pill)] bg-bg px-3.5 font-mono text-label-s uppercase text-fg-subtle transition-colors hover:bg-bg-soft hover:text-fg"
              >
                CANCEL
              </button>
              <button
                type="button"
                onClick={onStopVoice}
                className="min-h-11 rounded-[var(--radius-pill)] bg-brand px-4 font-mono text-label-s uppercase text-[var(--text-on-brand)] transition-opacity hover:opacity-90"
              >
                DONE
              </button>
            </div>
          </div>
        ) : null}

        {voiceState === "requesting" || voiceState === "transcribing" ? (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center justify-between gap-2 rounded-[var(--radius-2xl)] bg-bg-secondary px-4 py-3"
          >
            <span className="font-mono text-label-s uppercase text-fg">
              {voiceState === "requesting" ? "OPENING MIC" : "TRANSCRIBING"}
            </span>
            <span className="text-[13px] text-fg-subtle">
              {voiceState === "requesting"
                ? "Waiting for microphone permission."
                : "Converting speech to text."}
            </span>
          </div>
        ) : null}

        {/* Unified White Capsule Composer with crisp brand-conform outline */}
        <div className="flex items-end gap-1 rounded-[var(--radius-3xl)] border border-[var(--divider-medium)] bg-bg p-1.5 transition-colors duration-[var(--duration)] focus-within:border-[var(--divider-strong)]">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="sr-only"
            aria-label="Upload photo"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) {
                onSelectImageFile(file);
              }
              event.target.value = "";
            }}
          />

          <button
            type="button"
            disabled={disabled || voiceState !== "idle"}
            onClick={() => fileInputRef.current?.click()}
            aria-label="Attach photo"
            title="Attach photo"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[var(--radius-pill)] text-fg-subtle transition-colors duration-[var(--duration)] hover:bg-bg-tint hover:text-fg disabled:cursor-not-allowed disabled:opacity-35"
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 20 20"
              fill="none"
              aria-hidden="true"
            >
              <rect
                x="2.75"
                y="4.25"
                width="14.5"
                height="11.5"
                rx="2.5"
                stroke="currentColor"
                strokeWidth="1.5"
              />
              <circle cx="7.25" cy="8.25" r="1.25" fill="currentColor" />
              <path
                d="M4.5 14L8.2 10.3L10.8 12.9L13 10.7L15.5 13.2"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>

          <div className="min-w-0 flex-1 py-1.5 px-1">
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
              disabled={disabled || voiceState === "recording"}
              placeholder="Write a message..."
              className="block max-h-32 w-full resize-none bg-transparent py-1 text-base leading-[1.4] text-fg placeholder:text-fg-muted focus:outline-none disabled:opacity-50"
            />
          </div>

          <button
            type="button"
            disabled={
              disabled ||
              voiceState === "requesting" ||
              voiceState === "transcribing"
            }
            onClick={voiceState === "recording" ? onStopVoice : onStartVoice}
            aria-label={
              voiceState === "recording" ? "Stop voice input" : "Voice input"
            }
            title={
              voiceState === "recording" ? "Stop voice input" : "Voice input"
            }
            className={[
              "flex h-11 w-11 shrink-0 items-center justify-center rounded-[var(--radius-pill)] transition-colors duration-[var(--duration)] disabled:cursor-not-allowed disabled:opacity-35",
              voiceState === "recording"
                ? "bg-inverse text-fg-inverse"
                : "text-fg-subtle hover:bg-bg-tint hover:text-fg",
            ].join(" ")}
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 20 20"
              fill="none"
              aria-hidden="true"
            >
              <rect
                x="7.25"
                y="2.75"
                width="5.5"
                height="9.5"
                rx="2.75"
                stroke="currentColor"
                strokeWidth="1.5"
              />
              <path
                d="M4.5 9.75C4.5 12.7876 6.96243 15.25 10 15.25C13.0376 15.25 15.5 12.7876 15.5 9.75"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
              <path
                d="M10 15.25V17.75"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
          </button>

          {/* Brand Lime Send Button */}
          <button
            type="button"
            disabled={!canSend}
            onClick={onSend}
            aria-label="Send message"
            title="Send message"
            className={[
              "flex h-11 w-11 shrink-0 items-center justify-center rounded-[var(--radius-pill)] bg-brand text-[var(--text-on-brand)] transition-all duration-[var(--duration)]",
              canSend
                ? "opacity-100 hover:opacity-90 active:scale-95 cursor-pointer"
                : "opacity-45 cursor-not-allowed",
            ].join(" ")}
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 18 18"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M9 14.25V3.75M9 3.75L4.5 8.25M9 3.75L13.5 8.25"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        </div>
      </div>
    </div>
  );
}
