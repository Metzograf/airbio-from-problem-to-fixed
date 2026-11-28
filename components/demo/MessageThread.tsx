"use client";

import { useEffect, useRef, useState } from "react";
import type {
  WizardCompletedItem,
  WizardStepPayload,
} from "@/lib/demo-wizards";
import {
  CompletedWizardSummary,
  InlineWizardCard,
} from "@/components/demo/InlineWizardCard";
import {
  HandoverPromptCard,
  type PendingHandoverPrompt,
} from "@/components/demo/HandoverPromptCard";
import { GuestProgressCard } from "@/components/GuestProgressCard";
import {
  fromLegacyProgressState,
  toGuestStatusView,
  type GuestViewCaseInput,
} from "@/lib/guest-status-view";
import type { GuestProgressState } from "@/lib/playbooks";

export interface DemoChatMessage {
  id: string;
  /** "team" = a message written or approved by a person in /company. */
  role: "user" | "assistant" | "team";
  text: string;
  imageDataUrl?: string;
  sources?: string[];
  handover?: boolean;
  failed?: boolean;
  timestamp: string;
  wizardCompletedSummary?: WizardCompletedItem[] | null;
}

export interface LiveGuestStatusInfo {
  handedOver: boolean;
  dispatchApproved: boolean;
  progress: GuestProgressState | null;
  caseSnapshot?: GuestViewCaseInput | null;
}

interface MessageThreadProps {
  messages: DemoChatMessage[];
  propertyLabel: string;
  activeWizard: WizardStepPayload | null;
  wizardPendingOptionId: string | null;
  canWizardGoBack: boolean;
  isLoading: boolean;
  liveStatus?: LiveGuestStatusInfo | null;
  pendingHandover?: PendingHandoverPrompt | null;
  escalatingHandover?: boolean;
  onConfirmHandover?: () => void;
  onDismissHandover?: () => void;
  confirmingResolved?: boolean;
  onConfirmResolved?: () => void;
  onNotYet?: () => void;
  onAskQuestion?: () => void;
  onRequestCall?: () => void;
  onRetryMessage?: (messageId: string) => void;
  onSelectWizardOption: (optionId: string) => void;
  onWizardBack: () => void;
  onWizardSkip: () => void;
}

const HIDDEN_META_SOURCES = new Set(["What the automatic replies answer"]);

/**
 * Sources stay in the API response and in /company, but internal references
 * are not shown to guests: HOW_WE_WORK sections (internal process), learned
 * operator memory (`LEARNED:`) and repair-log records (`cleaning_and_repairs`).
 * Guests only see published knowledge titles.
 */
const INTERNAL_SOURCE_PREFIXES = [
  "HOW_WE_WORK",
  "LEARNED",
  "cleaning_and_repairs",
] as const;

function isGuestVisibleSource(source: string): boolean {
  const trimmed = source.trim();
  return (
    !HIDDEN_META_SOURCES.has(trimmed) &&
    !INTERNAL_SOURCE_PREFIXES.some((prefix) =>
      trimmed.toUpperCase().startsWith(prefix.toUpperCase())
    )
  );
}

export function MessageThread({
  messages,
  activeWizard,
  wizardPendingOptionId,
  canWizardGoBack,
  isLoading,
  liveStatus,
  pendingHandover = null,
  escalatingHandover = false,
  onConfirmHandover,
  onDismissHandover,
  confirmingResolved = false,
  onConfirmResolved,
  onNotYet,
  onAskQuestion,
  onRequestCall,
  onRetryMessage,
  onSelectWizardOption,
  onWizardBack,
  onWizardSkip,
}: MessageThreadProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const statusCardRef = useRef<HTMLDivElement | null>(null);
  const lightboxCloseRef = useRef<HTMLButtonElement | null>(null);
  const [isNearBottom, setIsNearBottom] = useState(true);
  const [lightboxImage, setLightboxImage] = useState<string | null>(null);
  const [cardCollapsed, setCardCollapsed] = useState(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const guestView =
    liveStatus?.handedOver || liveStatus?.dispatchApproved
      ? liveStatus.caseSnapshot
        ? toGuestStatusView(liveStatus.caseSnapshot, nowMs)
        : liveStatus.progress
          ? fromLegacyProgressState(liveStatus.progress, nowMs)
          : toGuestStatusView(
              {
                createdAt: nowMs,
                causeFoundAt: nowMs,
                lastGuestUpdateAt: nowMs,
                updateIntervalMin: 30,
                dispatchApproved: false,
                patternLabel: "Stay Support",
                tickets: [],
              },
              nowMs
            )
      : null;

  const hasLiveStatusCard = Boolean(guestView);

  // Auto-expand status card when guest confirmation is required or a delay happens
  const guestStep = guestView?.step ?? 0;
  const guestLate = Boolean(guestView?.isLate);
  useEffect(() => {
    if (guestStep === 4 || guestLate) {
      setCardCollapsed(false);
    }
  }, [guestStep, guestLate]);

  // Close lightbox on Escape and move focus to the Close button
  useEffect(() => {
    if (!lightboxImage) return;
    lightboxCloseRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setLightboxImage(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lightboxImage]);

  const scrollToBottom = (behavior: ScrollBehavior = "smooth") => {
    bottomRef.current?.scrollIntoView({ behavior, block: "end" });
  };

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setIsNearBottom(distanceFromBottom <= 80);
  };

  useEffect(() => {
    if (isNearBottom) {
      scrollToBottom("smooth");
    }
  }, [
    messages.length,
    activeWizard?.stepId,
    isLoading,
    isNearBottom,
    liveStatus?.dispatchApproved,
    liveStatus?.progress?.updateCount,
  ]);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {/* Spec 2.2: Sticky bar above chat (`● {Badge-Text} · {short next time}`), tapping expands & scrolls to card */}
      {guestView ? (
        <button
          type="button"
          onClick={() => {
            setCardCollapsed(false);
            requestAnimationFrame(() => {
              statusCardRef.current?.scrollIntoView({
                behavior: "smooth",
                block: "nearest",
              });
            });
          }}
          className="shrink-0 border-b border-divider bg-bg-secondary px-4 py-2.5 text-left transition-colors hover:bg-bg-soft"
        >
          <div className="mx-auto flex w-full max-w-xl items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span
                aria-hidden="true"
                className={[
                  "h-2 w-2 shrink-0 rounded-full",
                  guestView.badge.tone === "late"
                    ? "bg-[var(--status-high-fg)]"
                    : guestView.badge.tone === "active"
                      ? "border border-inverse bg-brand"
                      : "bg-inverse",
                ].join(" ")}
              />
              <span className="truncate font-mono text-label-s uppercase text-fg">
                {guestView.stickyText}
              </span>
            </div>
            <span className="shrink-0 font-mono text-label-s uppercase text-fg-muted">
              STATUS
            </span>
          </div>
        </button>
      ) : null}

      <div
        ref={scrollRef}
        onScroll={handleScroll}
        role="log"
        aria-live="polite"
        aria-label="Conversation messages"
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-6"
      >
        <div className="mx-auto flex min-h-full w-full max-w-xl flex-col gap-4">
          {/* Calm Editorial Welcome State when thread is empty */}
          {messages.length === 0 && !isLoading ? (
            <div className="my-auto flex flex-col items-start py-10">
              <h1 className="font-display text-h1 font-normal tracking-tight text-fg">
                How can we help?
              </h1>
              <p className="mt-2.5 max-w-[30ch] text-[15px] leading-[1.5] text-fg-subtle">
                Write a message, share a photo, or speak in English or German.
              </p>
            </div>
          ) : null}

          {messages.map((msg) => {
            const isUser = msg.role === "user";
            const isTeam = msg.role === "team";
            const visibleSources = (msg.sources ?? []).filter(
              isGuestVisibleSource
            );

            return (
              <div
                key={msg.id}
                className={[
                  "flex min-w-0 flex-col gap-1.5",
                  isUser ? "items-end" : "items-start",
                ].join(" ")}
              >
                <div
                  className={[
                    "min-w-0 max-w-[85%] break-words rounded-[var(--radius-card)] px-4 py-3 text-[15px] leading-[1.5]",
                    isUser
                      ? "rounded-br-[var(--radius-md)] bg-inverse text-fg-inverse"
                      : isTeam
                        ? "rounded-bl-[var(--radius-md)] border border-divider bg-bg-raised text-fg"
                        : "rounded-bl-[var(--radius-md)] bg-bg-secondary text-fg",
                  ].join(" ")}
                >
                  {msg.imageDataUrl ? (
                    <button
                      type="button"
                      onClick={() => setLightboxImage(msg.imageDataUrl ?? null)}
                      aria-label="Open attached photo"
                      className="mb-2.5 block w-full overflow-hidden rounded-[var(--radius-xl)] bg-bg-soft text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={msg.imageDataUrl}
                        alt="Guest attachment"
                        className="max-h-64 w-full object-cover"
                      />
                    </button>
                  ) : null}

                  {msg.text ? (
                    <p className="whitespace-pre-wrap break-words">{msg.text}</p>
                  ) : null}

                  {!isUser &&
                  msg.wizardCompletedSummary &&
                  msg.wizardCompletedSummary.length > 0 ? (
                    <CompletedWizardSummary items={msg.wizardCompletedSummary} />
                  ) : null}

                  {!isUser &&
                  ((msg.handover && !hasLiveStatusCard) ||
                    visibleSources.length > 0) ? (
                    <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-divider pt-2.5">
                      {msg.handover && !hasLiveStatusCard ? (
                        <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-pill)] bg-brand px-2.5 py-1 font-mono text-label-s uppercase text-[var(--text-on-brand)]">
                          TEAM NOTIFIED
                        </span>
                      ) : null}
                      {visibleSources.slice(0, 2).map((src) => (
                        <span
                          key={src}
                          className="inline-block max-w-full truncate rounded-[var(--radius-pill)] bg-bg px-2.5 py-1 font-mono text-label-s uppercase text-fg-muted"
                        >
                          {src}
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>

                {msg.failed ? (
                  <div className="flex items-center gap-2 px-1">
                    <span className="font-mono text-label-s uppercase text-[var(--status-urgent-fg)]">
                      NOT SENT
                    </span>
                    {onRetryMessage ? (
                      <button
                        type="button"
                        disabled={isLoading}
                        onClick={() => onRetryMessage(msg.id)}
                        className="min-h-11 rounded-[var(--radius-pill)] bg-bg-secondary px-3 font-mono text-label-s uppercase text-fg transition-colors hover:bg-bg-soft disabled:opacity-50"
                      >
                        RETRY
                      </button>
                    ) : null}
                  </div>
                ) : (
                  <span className="px-1 font-mono text-label-s uppercase tabular-nums text-fg-muted">
                    {isUser
                      ? msg.timestamp
                      : isTeam
                        ? `ARBIO TEAM · ${msg.timestamp}`
                        : `ARBIO · ${msg.timestamp}`}
                  </span>
                )}
              </div>
            );
          })}

          {/* Variant A Live Guest Status Card (purely derived from case + sub-tickets) */}
          {guestView ? (
            <div ref={statusCardRef} className="w-full">
              <GuestProgressCard
                view={guestView}
                collapsed={cardCollapsed}
                onToggleCollapsed={() => setCardCollapsed((prev) => !prev)}
                confirmingResolved={confirmingResolved}
                onConfirmResolved={onConfirmResolved}
                onNotYet={onNotYet}
                onAskQuestion={onAskQuestion}
                onRequestCall={onRequestCall}
              />
            </div>
          ) : null}

          {/* Custom Handover Confirmation Card when LLM confidence >= threshold */}
          {!guestView && pendingHandover && onConfirmHandover && onDismissHandover ? (
            <div className="w-full">
              <HandoverPromptCard
                prompt={pendingHandover}
                busy={escalatingHandover}
                onConfirmHandover={onConfirmHandover}
                onDismiss={onDismissHandover}
              />
            </div>
          ) : null}

          {activeWizard ? (
            <div className="w-full">
              <InlineWizardCard
                wizard={activeWizard}
                disabled={isLoading}
                canGoBack={canWizardGoBack}
                selectedOptionId={wizardPendingOptionId}
                onSelectOption={onSelectWizardOption}
                onBack={onWizardBack}
                onSkip={onWizardSkip}
              />
            </div>
          ) : null}

          {isLoading ? (
            <div className="flex flex-col items-start gap-1">
              <div
                role="status"
                aria-live="polite"
                aria-label="Arbio is replying"
                className="inline-flex items-center gap-1.5 rounded-[var(--radius-card)] rounded-bl-[var(--radius-md)] bg-bg-secondary px-4 py-3.5"
              >
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-fg-muted" />
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-fg-muted [animation-delay:150ms]" />
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-fg-muted [animation-delay:300ms]" />
              </div>
            </div>
          ) : null}

          <div ref={bottomRef} className="h-1 shrink-0" />
        </div>
      </div>

      {!isNearBottom ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center px-4">
          <button
            type="button"
            onClick={() => {
              setIsNearBottom(true);
              scrollToBottom("smooth");
            }}
            className="pointer-events-auto min-h-11 rounded-[var(--radius-pill)] bg-inverse px-4 font-mono text-label-s uppercase text-fg-inverse transition-opacity hover:opacity-90"
          >
            LATEST
          </button>
        </div>
      ) : null}

      {lightboxImage ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Expanded attachment"
          className="fixed inset-0 z-50 flex flex-col bg-[var(--color-overlay)] p-4"
          onClick={() => setLightboxImage(null)}
        >
          <div className="flex justify-end pt-[env(safe-area-inset-top)]">
            <button
              ref={lightboxCloseRef}
              type="button"
              onClick={() => setLightboxImage(null)}
              className="min-h-11 min-w-11 rounded-[var(--radius-pill)] bg-bg px-4 font-mono text-label-s uppercase text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
            >
              CLOSE
            </button>
          </div>
          <div
            className="flex min-h-0 flex-1 items-center justify-center py-4"
            onClick={(e) => e.stopPropagation()}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={lightboxImage}
              alt="Expanded guest attachment"
              className="max-h-full max-w-full rounded-[var(--radius-card)] bg-bg object-contain"
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}
