"use client";

import { useCallback, useEffect, useRef, useState } from "react";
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
  type GuestStatusView,
  type GuestViewCaseInput,
} from "@/lib/guest-status-view";
import type { GuestProgressState } from "@/lib/playbooks";
import type { AccessCredentialItem } from "@/lib/guest-credentials";
import { AccessCredentialList } from "@/components/ui";

export interface DemoChatMessage {
  id: string;
  /** "team" = a message written or approved by a person in /company. */
  role: "user" | "assistant" | "team";
  text: string;
  imageDataUrl?: string;
  /** Structured verified-guest credentials (Wi-Fi password, lock codes). */
  credentials?: AccessCredentialItem[];
  /** Raw source references from the API (kept for /company and debugging). */
  sources?: string[];
  /**
   * Guest-friendly source labels from the chat API, when it sends them.
   * Preferred over `sources` for the pills under a reply.
   */
  guestSources?: string[];
  /** Language of the reply as reported by the chat API. */
  language?: "en" | "de";
  /** True for a danger / 112 reply. Such replies are never hidden. */
  safety?: boolean;
  handover?: boolean;
  failed?: boolean;
  timestamp: string;
  /** Set when a person on the Arbio team wrote the message. Unset means the AI assistant. */
  author?: string;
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
  /** Shows the knowledge sources under AI replies. Only for ?debug=true. */
  showSources?: boolean;
  liveStatus?: LiveGuestStatusInfo | null;
  /** Pre-derived status view (when shared with the chat header). */
  guestView?: GuestStatusView | null;
  /** Incremented by the header status label to jump to the inline ticket card. */
  statusJumpTick?: number;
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
    trimmed.length > 0 &&
    !HIDDEN_META_SOURCES.has(trimmed) &&
    !INTERNAL_SOURCE_PREFIXES.some((prefix) =>
      trimmed.toUpperCase().startsWith(prefix.toUpperCase())
    )
  );
}

/**
 * Raw data references ("Lindenhof Loft 31 unit data: wifiDetails") carry
 * field names. Guests see the kind of document only, never the field.
 */
const FIELD_REFERENCE =
  /^.+? (unit data|house rules|check-in step|access info): .+$/i;
const FIELD_REFERENCE_LABEL: Record<string, string> = {
  "unit data": "Apartment info",
  "house rules": "House rules",
  "check-in step": "Check-in guide",
  "access info": "Check-in guide",
};

function toGuestSourceLabel(source: string): string | null {
  const trimmed = source.trim();
  if (!isGuestVisibleSource(trimmed)) return null;
  const field = FIELD_REFERENCE.exec(trimmed);
  if (field) {
    return FIELD_REFERENCE_LABEL[field[1].toLowerCase()] ?? null;
  }
  // A bare field name (camelCase or dotted path) is never a guest label.
  if (/^[a-z]+[A-Z.][A-Za-z.]*$/.test(trimmed)) return null;
  return trimmed;
}

export function guestSourceLabelsFor(msg: DemoChatMessage): string[] {
  const raw = Array.isArray(msg.guestSources) ? msg.guestSources : msg.sources ?? [];
  const labels = raw
    .map((s) => (typeof s === "string" ? toGuestSourceLabel(s) : null))
    .filter((s): s is string => Boolean(s));
  return [...new Set(labels)];
}

/** Danger replies point to 112 (HOW_WE_WORK 11.1). */
export function isSafetyReply(msg: {
  role: DemoChatMessage["role"];
  text: string;
  sources?: string[];
  safety?: boolean;
}): boolean {
  if (msg.role === "user") return false;
  if (msg.safety) return true;
  if ((msg.sources ?? []).some((s) => /^HOW_WE_WORK 11(\.|\b)/.test(s.trim()))) {
    return true;
  }
  return /(^|\D)112(\D|$)/.test(msg.text ?? "");
}

const SAFETY_HINT = {
  en: "If anyone is in danger, please call 112 now.",
  de: "Wenn jemand in Gefahr ist, ruf bitte sofort die 112 an.",
} as const;

export function resolveLiveGuestStatusView(
  liveStatus: LiveGuestStatusInfo | null | undefined,
  nowMs: number
): GuestStatusView | null {
  if (!liveStatus?.handedOver && !liveStatus?.dispatchApproved) {
    return null;
  }
  if (liveStatus.caseSnapshot) {
    return toGuestStatusView(liveStatus.caseSnapshot, nowMs);
  }
  if (liveStatus.progress) {
    return fromLegacyProgressState(liveStatus.progress, nowMs);
  }
  return toGuestStatusView(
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
  );
}

export function MessageThread({
  messages,
  activeWizard,
  wizardPendingOptionId,
  canWizardGoBack,
  isLoading,
  showSources = false,
  liveStatus,
  guestView: providedGuestView,
  statusJumpTick = 0,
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
  const lastMsgRef = useRef<HTMLDivElement | null>(null);
  const statusCardRef = useRef<HTMLDivElement | null>(null);
  const lightboxCloseRef = useRef<HTMLButtonElement | null>(null);
  const [isNearBottom, setIsNearBottom] = useState(true);
  const isNearBottomRef = useRef(true);
  const [lightboxImage, setLightboxImage] = useState<string | null>(null);
  // Inline status card starts expanded inside the thread so the guest sees
  // progress directly in the conversation without a separate top bar.
  const [cardCollapsed, setCardCollapsed] = useState(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const prevLastIdRef = useRef<string | null>(null);
  const didInitialScrollRef = useRef(false);

  useEffect(() => {
    if (providedGuestView !== undefined) return;
    const t = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(t);
  }, [providedGuestView]);

  const guestView =
    providedGuestView !== undefined
      ? providedGuestView
      : resolveLiveGuestStatusView(liveStatus, nowMs);

  const hasLiveStatusCard = Boolean(guestView);

  // The latest danger reply decides the 112 hint and its language. The hint
  // sits above the thread and never collapses.
  const latestSafety = [...messages].reverse().find(isSafetyReply) ?? null;
  const viewSafety = Boolean(guestView?.safety);
  const safetyActive = Boolean(latestSafety) || viewSafety;
  const safetyLanguage: "en" | "de" =
    latestSafety?.language ??
    (latestSafety && /\bdie 112\b|\bruf\b/i.test(latestSafety.text) ? "de" : "en");

  // Auto-expand when the guest must confirm or a delay appears.
  const guestStep = guestView?.step ?? 0;
  const guestLate = Boolean(guestView?.isLate);
  useEffect(() => {
    if (guestStep === 4 || guestLate) {
      setCardCollapsed(false);
    }
  }, [guestStep, guestLate]);

  // Header status label click: expand and scroll smoothly to the inline card.
  useEffect(() => {
    if (statusJumpTick <= 0) return;
    setCardCollapsed(false);
    requestAnimationFrame(() => {
      statusCardRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
    });
  }, [statusJumpTick]);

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

  /**
   * Scroll target is the newest message, not the bottom of whatever follows
   * it: when a tall wizard card follows the reply, the reply stays in view.
   */
  const scrollToLatest = useCallback((behavior: ScrollBehavior = "smooth") => {
    const container = scrollRef.current;
    if (!container) return;
    const maxTop = container.scrollHeight - container.clientHeight;
    let target = maxTop;
    const lastEl = lastMsgRef.current;
    if (lastEl) {
      const offset =
        lastEl.getBoundingClientRect().top -
        container.getBoundingClientRect().top +
        container.scrollTop -
        12;
      target = Math.min(maxTop, Math.max(0, offset));
    }
    container.scrollTo({ top: target, behavior });
  }, []);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const near = distanceFromBottom <= 80;
    isNearBottomRef.current = near;
    setIsNearBottom(near);
  };

  const lastMessage = messages[messages.length - 1] ?? null;
  const lastMessageId = lastMessage?.id ?? null;

  // New message: replies to an action of the guest, safety replies and
  // messages of the guest always scroll into view. Team messages that arrive
  // while the guest reads older messages show the LATEST button instead.
  useEffect(() => {
    const prevId = prevLastIdRef.current;
    prevLastIdRef.current = lastMessageId;
    if (!lastMessage) return;

    if (!didInitialScrollRef.current) {
      didInitialScrollRef.current = true;
      requestAnimationFrame(() => scrollToLatest("auto"));
      return;
    }
    if (lastMessageId === prevId) return;

    const safety = isSafetyReply(lastMessage);
    const force = lastMessage.role !== "team" || safety;
    if (force || isNearBottomRef.current) {
      isNearBottomRef.current = true;
      setIsNearBottom(true);
      requestAnimationFrame(() => scrollToLatest("smooth"));
    }
    // Runs per new message id only; the other values are read fresh.
  }, [lastMessageId]);

  // Wizard steps, the typing indicator, the handover prompt and the inline
  // status card follow the newest message: keep them in view while near bottom.
  useEffect(() => {
    if (isNearBottomRef.current) {
      requestAnimationFrame(() => {
        if (guestView && statusCardRef.current) {
          statusCardRef.current.scrollIntoView({
            behavior: "smooth",
            block: "end",
          });
        } else {
          scrollToLatest("smooth");
        }
      });
    }
  }, [
    activeWizard?.stepId,
    isLoading,
    pendingHandover,
    guestView?.step,
    guestView?.badge.text,
    scrollToLatest,
  ]);

  // The thread area shrinks when the keyboard opens. Keep the newest message
  // in view instead of hiding it.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      if (isNearBottomRef.current) {
        scrollToLatest("auto");
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [scrollToLatest]);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {/* 112 hint: stays visible above the thread once a danger reply came in. */}
      {safetyActive ? (
        <div
          role="note"
          className="shrink-0 border-b border-divider bg-[var(--status-urgent-bg)] px-4 py-2.5"
        >
          <div className="mx-auto flex w-full max-w-xl items-center gap-2.5">
            <span className="shrink-0 font-mono text-label-s uppercase text-[var(--status-urgent-fg)]">
              CALL 112
            </span>
            <p className="min-w-0 text-[13px] leading-[1.4] text-fg">
              {SAFETY_HINT[safetyLanguage]}
            </p>
          </div>
        </div>
      ) : null}

      <div
        ref={scrollRef}
        onScroll={handleScroll}
        role="log"
        aria-live="polite"
        aria-label="Conversation messages"
        className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-6"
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

          {messages.map((msg, idx) => {
            const isUser = msg.role === "user";
            const isTeam = msg.role === "team";
            const isSafety = isSafetyReply(msg);
            const isLastMsg = idx === messages.length - 1;
            const visibleSources =
              isUser || !showSources ? [] : guestSourceLabelsFor(msg);

            return (
              <div
                key={msg.id}
                ref={isLastMsg ? lastMsgRef : undefined}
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
                      : isSafety
                        ? "rounded-bl-[var(--radius-md)] bg-[var(--status-urgent-bg)] text-fg"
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
                  msg.credentials &&
                  msg.credentials.length > 0 ? (
                    <AccessCredentialList
                      items={msg.credentials}
                      className="mt-2.5"
                    />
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
                      {/* Source titles are sentence-case text, not mono labels:
                          titles can be longer than a three-word label. */}
                      {visibleSources.slice(0, 2).map((src) => (
                        <span
                          key={src}
                          className="inline-block max-w-full truncate rounded-[var(--radius-pill)] bg-bg px-2.5 py-1 text-xs leading-4 text-fg-muted"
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
                  <MessageByline
                    isUser={isUser}
                    isTeam={isTeam}
                    author={msg.author}
                    timestamp={msg.timestamp}
                  />
                )}
              </div>
            );
          })}

          {/* Inline Live Case Status Card inside the conversation thread */}
          {guestView ? (
            <div
              ref={statusCardRef}
              id="guest-status-card"
              className="flex w-full scroll-mt-4 flex-col gap-1.5"
            >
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
              <span className="px-1 text-[12px] leading-4 text-fg-muted">
                Case status · Live updates in this chat
              </span>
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

          <div className="h-1 shrink-0" />
        </div>
      </div>

      {!isNearBottom ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center px-4">
          <button
            type="button"
            onClick={() => {
              isNearBottomRef.current = true;
              setIsNearBottom(true);
              scrollToLatest("smooth");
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

function firstName(fullName: string): string {
  return fullName.trim().split(/\s+/)[0] ?? fullName;
}

/** Who wrote a message: the AI assistant, or a named person on the team. */
function MessageByline({
  isUser,
  isTeam,
  author,
  timestamp,
}: {
  isUser: boolean;
  isTeam: boolean;
  author?: string;
  timestamp: string;
}) {
  if (isUser) {
    return (
      <span className="px-1 text-[12px] leading-4 tabular-nums text-fg-muted">
        {timestamp}
      </span>
    );
  }

  if (isTeam && !author) {
    return (
      <span className="px-1 text-[12px] leading-4 tabular-nums text-fg-muted">
        <span className="font-medium text-fg">Arbio team</span> · {timestamp}
      </span>
    );
  }

  if (author) {
    return (
      <span className="flex items-center gap-1.5 px-1 text-[12px] leading-4 tabular-nums">
        <span
          aria-hidden="true"
          className="flex h-4 w-4 items-center justify-center rounded-full bg-inverse text-[9px] font-medium leading-none text-fg-inverse"
        >
          {firstName(author).charAt(0)}
        </span>
        <span className="font-medium text-fg">{firstName(author)}</span>
        <span className="text-fg-muted">Arbio team · {timestamp}</span>
      </span>
    );
  }

  return (
    <span className="flex items-center gap-1.5 px-1 text-[12px] leading-4 tabular-nums text-fg-muted">
      <svg
        width="12"
        height="12"
        viewBox="0 0 12 12"
        fill="none"
        aria-hidden="true"
        className="text-fg-subtle"
      >
        <path
          d="M6 1v2.2M6 8.8V11M1 6h2.2M8.8 6H11M2.6 2.6l1.5 1.5M7.9 7.9l1.5 1.5M2.6 9.4l1.5-1.5M7.9 4.1l1.5-1.5"
          stroke="currentColor"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
      </svg>
      <span>Arbio AI Assistant · {timestamp}</span>
    </span>
  );
}
