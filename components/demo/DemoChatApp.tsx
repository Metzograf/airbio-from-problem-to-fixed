"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type {
  WizardCompletedItem,
  WizardStepPayload,
} from "@/lib/demo-wizards";
import {
  createSynchronouslyResumedAudioContext,
  startWavRecorder,
  type WavRecorderSession,
} from "@/lib/audio-wav";
import {
  Composer,
  type ComposerSuggestions,
  type InlineBanner,
  type PendingImage,
  type VoiceState,
} from "@/components/demo/Composer";
import {
  MessageThread,
  resolveLiveGuestStatusView,
  type DemoChatMessage,
  type LiveGuestStatusInfo,
} from "@/components/demo/MessageThread";
import {
  QuestionBottomSheet,
  type DiagnosticQuestion,
} from "@/components/demo/QuestionBottomSheet";
import type { PendingHandoverPrompt } from "@/components/demo/HandoverPromptCard";
import {
  SupportHistorySidebar,
  type GuestHistoryStatus,
  type GuestSupportHistoryItem,
} from "@/components/demo/SupportHistorySidebar";
import type {
  GuestProgressState,
  ParallelTicket,
  ProblemPatternId,
} from "@/lib/playbooks";
import {
  toGuestStatusView,
  type GuestViewCaseInput,
} from "@/lib/guest-status-view";
import { useVisualViewport } from "@/components/demo/useVisualViewport";
import {
  createGuestSessionId,
  isGuestSessionId,
} from "@/components/demo/guest-session-id";
import type { AccessCredentialItem } from "@/lib/guest-credentials";
import { trackChatEvent } from "@/lib/client-analytics";
import type { ChatInputMethod } from "@/lib/chat-analytics";

/** Starter pills on an empty thread. Each one matches a guided check in lib/demo-wizards.ts. */
const STARTER_PROMPTS = [
  "The heating does not work",
  "There is no hot water",
  "The door does not open",
  "The Wi-Fi is not working",
  "I would like a late check-out",
];

export interface QuickPromptItem {
  id: string;
  step: number;
  time: string;
  text: string;
}

export interface DebugCaseOption {
  id: string;
  title: string;
  unitName: string;
  messages: QuickPromptItem[];
}

interface DemoChatAppProps {
  initialSessionId?: string;
  propertyLabel: string;
  /** Apartment this session is bound to (stay view -> Support). */
  unitId?: string;
  debugMode?: boolean;
  debugCases?: DebugCaseOption[];
  /** Preselected case in the debug panel (from `/demo?case=Sxx`). */
  initialDebugCaseId?: string;
}

interface ChatApiResponse {
  reply: string;
  language: "en" | "de";
  sources: string[];
  handover: boolean;
  dispatchApproved?: boolean;
  liveCase?: {
    createdAt: number;
    causeFoundAt?: number;
    dispatchedAt?: number;
    repairedAt?: number;
    guestConfirmedAt?: number;
    lastGuestUpdateAt: number;
    updateIntervalMin: number;
    patternId?: ProblemPatternId;
    patternLabel: string;
    tickets: ParallelTicket[];
    outcomeHeadline?: string;
    customSubline?: string;
    customRightNow?: string;
    handover?: boolean;
    dispatchApproved?: boolean;
    progress?: GuestProgressState | null;
  } | null;
  wizard?: WizardStepPayload | null;
  wizardCompletedSummary?: WizardCompletedItem[] | null;
  confidence?: number;
  confidenceThreshold?: number;
  askHandoverConfirmation?: boolean;
  handoverSummary?: string;
  followUpQuestions?: DiagnosticQuestion[];
  provider?: "gemini" | "grounded-fallback";
  /** Guest-friendly source labels (optional; preferred over `sources`). */
  guestSources?: string[];
  /** True when the reply is a danger / 112 reply (optional). */
  safety?: boolean;
  /** Verified guest credentials (Wi-Fi password, lock codes) rendered as custom cards. */
  credentials?: AccessCredentialItem[];
  error?: string;
}

/**
 * Chat times use the clock of the apartment (Europe/Berlin), the same clock as the
 * status card, whatever time zone the phone of the guest uses.
 */
function nowTimeLabel(): string {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: "Europe/Berlin",
    }).format(new Date());
  } catch {
    return "NOW";
  }
}

/** Assistant message from a chat API reply (sources, language, safety). */
function assistantMessageFrom(
  id: string,
  data: ChatApiResponse
): DemoChatMessage {
  return {
    id,
    role: "assistant",
    text: data.reply,
    sources: data.sources,
    guestSources: Array.isArray(data.guestSources)
      ? data.guestSources
      : undefined,
    language: data.language === "de" || data.language === "en" ? data.language : undefined,
    safety: data.safety === true ? true : undefined,
    credentials:
      Array.isArray(data.credentials) && data.credentials.length > 0
        ? data.credentials
        : undefined,
    handover: data.handover,
    wizardCompletedSummary: data.wizardCompletedSummary ?? null,
    timestamp: nowTimeLabel(),
  };
}

async function downscaleImageToDataUrl(file: File): Promise<PendingImage> {
  const MAX_DIMENSION = 1600;
  const objectUrl = URL.createObjectURL(file);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("IMAGE_DECODE_FAILED"));
      el.src = objectUrl;
    });

    const scale = Math.min(
      1,
      MAX_DIMENSION / Math.max(img.naturalWidth || 1, img.naturalHeight || 1)
    );
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("CANVAS_UNAVAILABLE");
    }
    ctx.drawImage(img, 0, 0, width, height);

    const dataUrl = canvas.toDataURL("image/jpeg", 0.82);
    const approxKb = Math.max(1, Math.round((dataUrl.length * 0.75) / 1024));
    const sizeLabel =
      approxKb >= 1024
        ? `${(approxKb / 1024).toFixed(1)} MB`
        : `${approxKb} KB`;

    return {
      dataUrl,
      name: file.name || "photo.jpg",
      sizeLabel,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

const SESSIONS_INDEX_KEY = "arbio:guest-sessions-index";

function createSessionId(): string {
  return createGuestSessionId();
}

function getStorageKey(sessionId: string): string {
  return `arbio:guest-session:${sessionId}`;
}

function deriveHistoryEntry(
  sid: string,
  messages: DemoChatMessage[],
  liveStatus: LiveGuestStatusInfo | null | undefined,
  fallbackUpdatedAt: number
): GuestSupportHistoryItem {
  const firstUserMsg = messages.find((m) => m.role === "user")?.text?.trim();
  const lastMsg = messages[messages.length - 1];

  const guestView =
    liveStatus && (liveStatus.handedOver || liveStatus.dispatchApproved)
      ? liveStatus.caseSnapshot
        ? toGuestStatusView(liveStatus.caseSnapshot)
        : null
      : null;

  // The first guest message names the request. Internal plan names
  // (patternLabel, e.g. a triage plan) are never shown to guests.
  const firstLine = firstUserMsg?.replace(/\s+/g, " ").trim() ?? "";
  const rawTitle = firstLine
    ? firstLine.length > 38
      ? `${firstLine.slice(0, 38).trimEnd()}...`
      : firstLine
    : liveStatus?.handedOver
      ? "Support request"
      : "New support request";

  const preview = guestView
    ? guestView.headline
    : lastMsg?.text
      ? lastMsg.text
      : "Write a message, photo, or voice note";

  let status: GuestHistoryStatus = "draft";
  if (guestView) {
    if (guestView.step === 5) status = "resolved";
    else if (guestView.step === 4) status = "confirm";
    else if (guestView.isLate) status = "late";
    else status = "active";
  } else if (liveStatus?.handedOver) {
    status = "active";
  } else if (messages.length > 0) {
    status = "answered";
  }

  return {
    sessionId: sid,
    title: rawTitle,
    preview,
    updatedAt: fallbackUpdatedAt,
    timeLabel: lastMsg?.timestamp || nowTimeLabel(),
    status,
    messageCount: messages.length,
  };
}

function readAllGuestHistoryFromStorage(
  currentSessionId: string,
  currentMessages: DemoChatMessage[],
  currentLiveStatus: LiveGuestStatusInfo | null
): GuestSupportHistoryItem[] {
  if (typeof window === "undefined") return [];

  const knownIds = new Set<string>([currentSessionId]);
  const storedUpdatedMap = new Map<string, number>();

  try {
    const rawIdx = window.localStorage.getItem(SESSIONS_INDEX_KEY);
    if (rawIdx) {
      const parsed = JSON.parse(rawIdx) as Array<{
        sessionId: string;
        updatedAt: number;
      }>;
      if (Array.isArray(parsed)) {
        for (const row of parsed) {
          if (row?.sessionId) {
            knownIds.add(row.sessionId);
            storedUpdatedMap.set(row.sessionId, row.updatedAt || 0);
          }
        }
      }
    }

    // Backfill any existing arbio:guest-session:* keys in localStorage
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (key && key.startsWith("arbio:guest-session:")) {
        const sid = key.replace("arbio:guest-session:", "").trim();
        if (sid) knownIds.add(sid);
      }
    }
  } catch {
    // ignore storage errors
  }

  const entries: GuestSupportHistoryItem[] = [];
  let orderFallback = 1;

  for (const sid of knownIds) {
    if (sid === currentSessionId) {
      entries.push(
        deriveHistoryEntry(
          sid,
          currentMessages,
          currentLiveStatus,
          storedUpdatedMap.get(sid) || Date.now()
        )
      );
      continue;
    }

    try {
      const raw = window.localStorage.getItem(getStorageKey(sid));
      if (!raw) continue;
      const parsed = JSON.parse(raw) as {
        messages?: DemoChatMessage[];
        liveStatus?: LiveGuestStatusInfo | null;
        updatedAt?: number;
      };
      const msgs = Array.isArray(parsed.messages) ? parsed.messages : [];
      // Skip abandoned empty sessions that are not the current session
      if (msgs.length === 0 && !parsed.liveStatus?.handedOver) continue;

      entries.push(
        deriveHistoryEntry(
          sid,
          msgs,
          parsed.liveStatus ?? null,
          parsed.updatedAt ?? storedUpdatedMap.get(sid) ?? orderFallback++
        )
      );
    } catch {
      // ignore malformed entry
    }
  }

  entries.sort((a, b) => b.updatedAt - a.updatedAt);
  return entries;
}

export function DemoChatApp({
  initialSessionId,
  propertyLabel,
  unitId,
  debugMode = false,
  debugCases = [],
  initialDebugCaseId,
}: DemoChatAppProps) {
  const router = useRouter();
  const shellRef = useRef<HTMLDivElement | null>(null);
  useVisualViewport(shellRef);

  const [sessionId] = useState<string>(
    () => {
      const given = initialSessionId?.trim() ?? "";
      return isGuestSessionId(given) ? given : createSessionId();
    }
  );
  const [messages, setMessages] = useState<DemoChatMessage[]>([]);
  const [liveStatus, setLiveStatus] = useState<LiveGuestStatusInfo | null>(
    null
  );
  const messagesRef = useRef<DemoChatMessage[]>(messages);
  messagesRef.current = messages;
  const liveStatusRef = useRef<LiveGuestStatusInfo | null>(liveStatus);
  liveStatusRef.current = liveStatus;
  const [hydrated, setHydrated] = useState(false);
  const [selectedDebugCaseId, setSelectedDebugCaseId] = useState<string>(
    () =>
      (initialDebugCaseId &&
      debugCases.some((c) => c.id === initialDebugCaseId)
        ? initialDebugCaseId
        : debugCases[0]?.id) ?? "S01"
  );
  const [quickDrawerOpen, setQuickDrawerOpen] = useState(debugMode);
  const [historyDrawerOpen, setHistoryDrawerOpen] = useState(false);
  const [historyItems, setHistoryItems] = useState<GuestSupportHistoryItem[]>(
    []
  );
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmingResolved, setConfirmingResolved] = useState(false);
  const seenTeamMsgIdsRef = useRef<Set<string>>(new Set());
  // Last version of this session's live case seen by the poll. Sent as
  // `ifUpdatedAt` when the guest removes the request, so a removal does not
  // wipe changes the team made in /company meanwhile.
  const liveUpdatedAtRef = useRef<string | null>(null);

  const [inputText, setInputText] = useState("");
  const [pendingImage, setPendingImage] = useState<PendingImage | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const [activeWizard, setActiveWizard] = useState<WizardStepPayload | null>(
    null
  );
  const [wizardHistory, setWizardHistory] = useState<WizardStepPayload[]>([]);
  const [wizardPendingOptionId, setWizardPendingOptionId] = useState<
    string | null
  >(null);

  const [activeQuestions, setActiveQuestions] = useState<DiagnosticQuestion[]>(
    []
  );
  const [diagnosticConfidence, setDiagnosticConfidence] = useState<
    number | undefined
  >(undefined);
  const [diagnosticThreshold, setDiagnosticThreshold] = useState<
    number | undefined
  >(undefined);
  const [pendingHandover, setPendingHandover] =
    useState<PendingHandoverPrompt | null>(null);
  // HIDE on the question sheet: persisted with the session so a reload keeps
  // it hidden. While hidden the composer stays available for free text.
  const [questionsMinimized, setQuestionsMinimized] = useState(false);
  const [escalatingHandover, setEscalatingHandover] = useState(false);

  // 1. Hydrate session from localStorage on mount so reload preserves messages, status, Q&A sheet, and handover prompt
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(getStorageKey(sessionId));
      if (raw) {
        const parsed = JSON.parse(raw) as {
          messages?: DemoChatMessage[];
          liveStatus?: LiveGuestStatusInfo | null;
          activeWizard?: WizardStepPayload | null;
          wizardHistory?: WizardStepPayload[];
          activeQuestions?: DiagnosticQuestion[];
          diagnosticConfidence?: number;
          diagnosticThreshold?: number;
          pendingHandover?: PendingHandoverPrompt | null;
          questionsMinimized?: boolean;
        };
        if (Array.isArray(parsed.messages)) {
          setMessages(parsed.messages);
          for (const m of parsed.messages) {
            seenTeamMsgIdsRef.current.add(m.id);
          }
        }
        if (parsed.liveStatus) {
          setLiveStatus(parsed.liveStatus);
        }
        if (parsed.activeWizard) {
          setActiveWizard(parsed.activeWizard);
        }
        if (Array.isArray(parsed.wizardHistory)) {
          setWizardHistory(parsed.wizardHistory);
        }
        if (Array.isArray(parsed.activeQuestions)) {
          setActiveQuestions(parsed.activeQuestions);
        }
        if (typeof parsed.diagnosticConfidence === "number") {
          setDiagnosticConfidence(parsed.diagnosticConfidence);
        }
        if (typeof parsed.diagnosticThreshold === "number") {
          setDiagnosticThreshold(parsed.diagnosticThreshold);
        }
        if (parsed.pendingHandover) {
          setPendingHandover(parsed.pendingHandover);
        }
        if (parsed.questionsMinimized === true) {
          setQuestionsMinimized(true);
        }
      }
      window.localStorage.setItem("arbio:last-guest-session", sessionId);
    } catch {
      // ignore storage errors
    } finally {
      setHydrated(true);
    }
  }, [sessionId]);

  // 2. Persist messages, liveStatus, Q&A sheet, handover prompt, and update Support History index
  useEffect(() => {
    if (!hydrated) return;
    try {
      const updatedAt = Date.now();
      const payload = {
        messages,
        liveStatus,
        activeWizard,
        wizardHistory,
        activeQuestions,
        diagnosticConfidence,
        diagnosticThreshold,
        pendingHandover,
        questionsMinimized,
        updatedAt,
      };
      try {
        window.localStorage.setItem(
          getStorageKey(sessionId),
          JSON.stringify(payload)
        );
      } catch {
        const compactMessages = messages.map(
          ({ imageDataUrl: _img, ...rest }) => rest
        );
        window.localStorage.setItem(
          getStorageKey(sessionId),
          JSON.stringify({ ...payload, messages: compactMessages })
        );
      }
      const nextHistory = readAllGuestHistoryFromStorage(
        sessionId,
        messages,
        liveStatus
      );
      setHistoryItems(nextHistory);
      window.localStorage.setItem(
        SESSIONS_INDEX_KEY,
        JSON.stringify(
          nextHistory.map((h) => ({
            sessionId: h.sessionId,
            updatedAt: h.updatedAt,
          }))
        )
      );
    } catch {
      // ignore quota / storage errors
    }
  }, [
    hydrated,
    sessionId,
    messages,
    liveStatus,
    activeWizard,
    wizardHistory,
    activeQuestions,
    diagnosticConfidence,
    diagnosticThreshold,
    pendingHandover,
    questionsMinimized,
  ]);

  const activeDebugCase =
    debugCases.find((c) => c.id === selectedDebugCaseId) ?? debugCases[0] ?? null;

  // Poll /api/live-cases for this sessionId so replies approved in /company arrive live in /guest
  useEffect(() => {
    if (!hydrated) return;
    let active = true;

    const poll = async () => {
      try {
        const res = await fetch(
          `/api/live-cases?sessionId=${encodeURIComponent(sessionId)}`,
          { cache: "no-store" }
        );
        if (!res.ok || !active) return;
        const data = (await res.json()) as {
          cases?: Array<{
            sessionId: string;
            createdAt: number;
            causeFoundAt?: number;
            dispatchedAt?: number;
            repairedAt?: number;
            guestConfirmedAt?: number;
            lastGuestUpdateAt: number;
            updateIntervalMin: number;
            patternId?: ProblemPatternId;
            patternLabel: string;
            tickets: ParallelTicket[];
            outcomeHeadline?: string;
            customSubline?: string;
            customRightNow?: string;
            handover?: boolean;
            dispatchApproved?: boolean;
            progress?: GuestProgressState | null;
          }>;
          liveCase?: {
            updatedAt?: string;
            createdAt: number;
            causeFoundAt?: number;
            dispatchedAt?: number;
            repairedAt?: number;
            guestConfirmedAt?: number;
            lastGuestUpdateAt: number;
            updateIntervalMin: number;
            patternId?: ProblemPatternId;
            patternLabel: string;
            tickets: ParallelTicket[];
            outcomeHeadline?: string;
            customSubline?: string;
            customRightNow?: string;
            handover?: boolean;
            dispatchApproved?: boolean;
            progress?: GuestProgressState | null;
            approvedTeamMessages?: Array<{
              id: string;
              text: string;
              timestamp: string;
              author?: string;
            }>;
          } | null;
        };

        // Keep other background guest requests in localStorage synced with live server status
        if (Array.isArray(data.cases) && active) {
          let backgroundChanged = false;
          for (const remoteCase of data.cases) {
            if (remoteCase.sessionId === sessionId) continue;
            try {
              const key = getStorageKey(remoteCase.sessionId);
              const existingRaw = window.localStorage.getItem(key);
              if (!existingRaw) continue;
              const parsed = JSON.parse(existingRaw) as {
                messages?: DemoChatMessage[];
                liveStatus?: LiveGuestStatusInfo | null;
                activeWizard?: WizardStepPayload | null;
                wizardHistory?: WizardStepPayload[];
                updatedAt?: number;
              };
              const nextSnap: GuestViewCaseInput = {
                createdAt: remoteCase.createdAt,
                causeFoundAt: remoteCase.causeFoundAt,
                dispatchedAt: remoteCase.dispatchedAt,
                repairedAt: remoteCase.repairedAt,
                guestConfirmedAt: remoteCase.guestConfirmedAt,
                lastGuestUpdateAt: remoteCase.lastGuestUpdateAt,
                updateIntervalMin: remoteCase.updateIntervalMin,
                dispatchApproved: Boolean(remoteCase.dispatchApproved),
                patternId: remoteCase.patternId,
                patternLabel: remoteCase.patternLabel,
                tickets: remoteCase.tickets ?? [],
                outcomeHeadline: remoteCase.outcomeHeadline,
                customSubline: remoteCase.customSubline,
                customRightNow: remoteCase.customRightNow,
              };
              const prevSnapJson = JSON.stringify(
                parsed.liveStatus?.caseSnapshot ?? null
              );
              if (prevSnapJson !== JSON.stringify(nextSnap)) {
                window.localStorage.setItem(
                  key,
                  JSON.stringify({
                    ...parsed,
                    liveStatus: {
                      handedOver: Boolean(remoteCase.handover),
                      dispatchApproved: Boolean(remoteCase.dispatchApproved),
                      progress: remoteCase.progress ?? null,
                      caseSnapshot: nextSnap,
                    },
                  })
                );
                backgroundChanged = true;
              }
            } catch {
              // ignore storage sync error
            }
          }
          if (backgroundChanged) {
            setHistoryItems(
              readAllGuestHistoryFromStorage(
                sessionId,
                messagesRef.current,
                liveStatusRef.current
              )
            );
          }
        }
        if (active) {
          liveUpdatedAtRef.current = data.liveCase?.updatedAt ?? null;
        }
        if (data.liveCase && active) {
          const lc = data.liveCase;
          const nextLiveStatus: LiveGuestStatusInfo = {
            handedOver: Boolean(lc.handover),
            dispatchApproved: Boolean(lc.dispatchApproved),
            progress: lc.progress ?? null,
            caseSnapshot: {
              createdAt: lc.createdAt,
              causeFoundAt: lc.causeFoundAt,
              dispatchedAt: lc.dispatchedAt,
              repairedAt: lc.repairedAt,
              guestConfirmedAt: lc.guestConfirmedAt,
              lastGuestUpdateAt: lc.lastGuestUpdateAt,
              updateIntervalMin: lc.updateIntervalMin,
              dispatchApproved: Boolean(lc.dispatchApproved),
              patternId: lc.patternId,
              patternLabel: lc.patternLabel,
              tickets: lc.tickets ?? [],
              outcomeHeadline: lc.outcomeHeadline,
              customSubline: lc.customSubline,
              customRightNow: lc.customRightNow,
            },
          };
          setLiveStatus((prev) =>
            JSON.stringify(prev) === JSON.stringify(nextLiveStatus)
              ? prev
              : nextLiveStatus
          );
        }
        const approved = data.liveCase?.approvedTeamMessages ?? [];
        const fresh = approved.filter(
          (m) => !seenTeamMsgIdsRef.current.has(m.id)
        );
        if (fresh.length > 0 && active) {
          for (const m of fresh) {
            seenTeamMsgIdsRef.current.add(m.id);
          }
          setMessages((prev) => [
            ...prev,
            // Approved in /company by a person: shown as ARBIO TEAM, not as
            // an automatic reply.
            ...fresh.map((m) => ({
              id: m.id,
              role: "team" as const,
              text: m.text,
              timestamp: m.timestamp,
              handover: false,
              sources: [],
              author: m.author,
            })),
          ]);
        }
      } catch {
        // Ignore transient poll errors
      }
    };

    void poll();
    const interval = setInterval(() => void poll(), 2000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [hydrated, sessionId]);

  const [voiceState, setVoiceState] = useState<VoiceState>("idle");
  const [voiceElapsedSec, setVoiceElapsedSec] = useState(0);
  const [voiceLevel, setVoiceLevel] = useState(0);
  const recorderRef = useRef<WavRecorderSession | null>(null);
  const voiceBaseTextRef = useRef<string>("");
  const voiceUsedForDraftRef = useRef<boolean>(false);
  const lastTurnSentAtRef = useRef<number | null>(null);
  const sessionOpenedTrackedRef = useRef<boolean>(false);
  const activeStreamIdRef = useRef<string | null>(null);
  const streamChainRef = useRef<Promise<void>>(Promise.resolve());
  const streamFailedRef = useRef<boolean>(false);

  const [banner, setBanner] = useState<InlineBanner | null>(null);

  useEffect(() => {
    if (!hydrated || sessionOpenedTrackedRef.current) return;
    sessionOpenedTrackedRef.current = true;
    trackChatEvent("chat_session_opened", {
      sessionId,
      channel: "arbio_guest",
      unitId: unitId ?? "",
      turnIndex: messagesRef.current.filter((m) => m.role === "user").length,
      metadata: {
        debug_mode: debugMode,
        existing_messages: messagesRef.current.length,
      },
    });
  }, [hydrated, sessionId, unitId, debugMode]);

  const transcribeBlob = useCallback(
    async (blob: Blob, baseTextPrefix?: string) => {
      setVoiceState("transcribing");
      setVoiceLevel(0);

      try {
        // Send raw binary WAV directly without multipart/form-data overhead
        const res = await fetch("/api/demo/transcribe?language=any", {
          method: "POST",
          headers: { "Content-Type": "audio/wav" },
          body: blob,
        });

        const data = (await res.json()) as {
          text?: string;
          empty?: boolean;
          error?: string;
          code?: string;
        };

        if (!res.ok) {
          trackChatEvent("chat_voice_error", {
            sessionId,
            channel: "arbio_guest",
            unitId: unitId ?? "",
            statusCode: res.status,
            errorCode: data.code === "MISSING_API_KEY" ? "missing_api_key" : "transcribe_failed",
            metadata: { mode: "fallback_wav" },
          });
          setBanner({
            tone: "warning",
            label:
              data.code === "MISSING_API_KEY"
                ? "VOICE NOT CONFIGURED"
                : "VOICE ERROR",
            message:
              data.error ||
              "Voice transcription is unavailable. You can continue by typing or attaching a photo.",
          });
          setVoiceState("idle");
          return;
        }

        const transcript = (data.text ?? "").trim();
        if (!transcript) {
          trackChatEvent("chat_voice_completed", {
            sessionId,
            channel: "arbio_guest",
            unitId: unitId ?? "",
            messageChars: 0,
            metadata: { mode: "fallback_wav", empty_transcript: true },
          });
          setBanner({
            tone: "info",
            label: "NO SPEECH DETECTED",
            message:
              "No speech was detected. Try speaking again or type your message.",
          });
          setVoiceState("idle");
          return;
        }

        const prefix =
          typeof baseTextPrefix === "string"
            ? baseTextPrefix
            : voiceBaseTextRef.current;
        voiceUsedForDraftRef.current = true;
        trackChatEvent("chat_voice_completed", {
          sessionId,
          channel: "arbio_guest",
          unitId: unitId ?? "",
          messageChars: transcript.length,
          metadata: { mode: "fallback_wav", empty_transcript: false },
        });
        setInputText(prefix.length > 0 ? `${prefix} ${transcript}` : transcript);
        setBanner(null);
        setVoiceState("idle");
      } catch {
        trackChatEvent("chat_voice_error", {
          sessionId,
          channel: "arbio_guest",
          unitId: unitId ?? "",
          errorCode: "network_error",
          metadata: { mode: "fallback_wav" },
        });
        setBanner({
          tone: "warning",
          label: "VOICE ERROR",
          message:
            "Could not reach the voice transcription endpoint. You can continue by typing or attaching a photo.",
        });
        setVoiceState("idle");
      }
    },
    [sessionId, unitId]
  );

  const handleStartVoice = async () => {
    setBanner(null);

    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== "function"
    ) {
      const insecureHttp =
        typeof window !== "undefined" && !window.isSecureContext;
      trackChatEvent("chat_voice_error", {
        sessionId,
        channel: "arbio_guest",
        unitId: unitId ?? "",
        errorCode: insecureHttp ? "https_required" : "mic_unavailable",
      });
      setBanner({
        tone: "warning",
        label: insecureHttp ? "HTTPS REQUIRED" : "MIC UNAVAILABLE",
        message: insecureHttp
          ? "Mobile browsers block microphone access over plain HTTP. Open this page via HTTPS or localhost to use voice input."
          : "Microphone access is unavailable in this browser. You can continue by typing or attaching a photo.",
      });
      return;
    }

    let audioContext: AudioContext;
    try {
      audioContext = createSynchronouslyResumedAudioContext();
    } catch {
      setBanner({
        tone: "warning",
        label: "MIC UNAVAILABLE",
        message:
          "Audio recording is not supported in this browser. You can continue by typing or attaching a photo.",
      });
      return;
    }

    setVoiceState("requesting");
    setVoiceElapsedSec(0);
    setVoiceLevel(0);
    voiceBaseTextRef.current = inputText.trim();
    activeStreamIdRef.current = null;
    streamFailedRef.current = false;

    // Warm up Gradium live PCM stream in parallel with microphone permission
    const startStreamPromise = (async () => {
      try {
        const res = await fetch(
          "/api/demo/transcribe/stream?action=start&language=any",
          { method: "POST" }
        );
        if (!res.ok) {
          streamFailedRef.current = true;
          return;
        }
        const data = (await res.json()) as { streamId?: string };
        if (data.streamId) {
          activeStreamIdRef.current = data.streamId;
        } else {
          streamFailedRef.current = true;
        }
      } catch {
        streamFailedRef.current = true;
      }
    })();
    streamChainRef.current = startStreamPromise;

    const enqueueStreamChunk = (pcm16Bytes: Uint8Array) => {
      streamChainRef.current = streamChainRef.current.then(async () => {
        const sid = activeStreamIdRef.current;
        if (!sid || streamFailedRef.current) return;
        try {
          const bodyBuf = pcm16Bytes.buffer.slice(
            pcm16Bytes.byteOffset,
            pcm16Bytes.byteOffset + pcm16Bytes.byteLength
          ) as ArrayBuffer;
          const res = await fetch(
            `/api/demo/transcribe/stream?action=chunk&streamId=${encodeURIComponent(
              sid
            )}`,
            {
              method: "POST",
              headers: { "Content-Type": "application/octet-stream" },
              body: bodyBuf,
            }
          );
          if (!res.ok) {
            streamFailedRef.current = true;
            return;
          }
          const data = (await res.json()) as { text?: string };
          const partial = (data.text ?? "").trim();
          if (partial) {
            const prefix = voiceBaseTextRef.current;
            setInputText(prefix.length > 0 ? `${prefix} ${partial}` : partial);
          }
        } catch {
          streamFailedRef.current = true;
        }
      });
    };

    try {
      const session = await startWavRecorder({
        audioContext,
        onLevel: (level) => setVoiceLevel(level),
        onElapsedSeconds: (sec) => setVoiceElapsedSec(sec),
        onPcmChunk: enqueueStreamChunk,
        onAutoStop: (blob) => {
          recorderRef.current = null;
          void finalizeVoiceRecording(blob);
        },
      });
      recorderRef.current = session;
      setVoiceState("recording");
      trackChatEvent("chat_voice_started", {
        sessionId,
        channel: "arbio_guest",
        unitId: unitId ?? "",
      });
    } catch (err) {
      // Clean up pre-warmed stream if mic permission was denied
      void startStreamPromise.then(() => {
        const sid = activeStreamIdRef.current;
        activeStreamIdRef.current = null;
        if (sid) {
          void fetch(
            `/api/demo/transcribe/stream?action=cancel&streamId=${encodeURIComponent(
              sid
            )}`,
            { method: "POST" }
          ).catch(() => {});
        }
      });
      try {
        if (audioContext.state !== "closed") {
          void audioContext.close().catch(() => {});
        }
      } catch {
        // ignore close failure
      }

      const errName =
        err instanceof DOMException || err instanceof Error ? err.name : "";
      const denied =
        errName === "NotAllowedError" || errName === "PermissionDeniedError";
      trackChatEvent("chat_voice_error", {
        sessionId,
        channel: "arbio_guest",
        unitId: unitId ?? "",
        errorCode: denied ? "mic_denied" : "mic_unavailable",
      });
      const message = denied
        ? "Microphone permission was denied. You can continue by typing or attaching a photo."
        : "Microphone access is unavailable. You can continue by typing or attaching a photo.";

      setBanner({
        tone: "warning",
        label: "MIC UNAVAILABLE",
        message,
      });
      setVoiceState("idle");
    }
  };

  const finalizeVoiceRecording = async (fallbackBlob: Blob) => {
    setVoiceState("transcribing");
    setVoiceLevel(0);
    const prefix = voiceBaseTextRef.current;

    await streamChainRef.current;
    const sid = activeStreamIdRef.current;
    activeStreamIdRef.current = null;

    if (sid && !streamFailedRef.current) {
      try {
        const res = await fetch(
          `/api/demo/transcribe/stream?action=finish&streamId=${encodeURIComponent(
            sid
          )}`,
          { method: "POST" }
        );
        if (res.ok) {
          const data = (await res.json()) as { text?: string };
          const transcript = (data.text ?? "").trim();
          if (!transcript) {
            trackChatEvent("chat_voice_completed", {
              sessionId,
              channel: "arbio_guest",
              unitId: unitId ?? "",
              messageChars: 0,
              metadata: {
                mode: "stream",
                empty_transcript: true,
                duration_sec: voiceElapsedSec,
              },
            });
            setInputText(prefix);
            setBanner({
              tone: "info",
              label: "NO SPEECH DETECTED",
              message:
                "No speech was detected. Try speaking again or type your message.",
            });
          } else {
            voiceUsedForDraftRef.current = true;
            trackChatEvent("chat_voice_completed", {
              sessionId,
              channel: "arbio_guest",
              unitId: unitId ?? "",
              messageChars: transcript.length,
              metadata: {
                mode: "stream",
                empty_transcript: false,
                duration_sec: voiceElapsedSec,
              },
            });
            setInputText(
              prefix.length > 0 ? `${prefix} ${transcript}` : transcript
            );
            setBanner(null);
          }
          setVoiceState("idle");
          return;
        }
        void fetch(
          `/api/demo/transcribe/stream?action=cancel&streamId=${encodeURIComponent(
            sid
          )}`,
          { method: "POST" }
        ).catch(() => {});
      } catch {
        void fetch(
          `/api/demo/transcribe/stream?action=cancel&streamId=${encodeURIComponent(
            sid
          )}`,
          { method: "POST" }
        ).catch(() => {});
        // Fall through to single-shot WAV fallback
      }
    }

    await transcribeBlob(fallbackBlob, prefix);
  };

  const handleStopVoice = async () => {
    const session = recorderRef.current;
    if (!session) {
      setVoiceState("idle");
      return;
    }
    recorderRef.current = null;
    try {
      const blob = await session.stop();
      await finalizeVoiceRecording(blob);
    } catch {
      setBanner({
        tone: "warning",
        label: "VOICE ERROR",
        message:
          "Could not finalize the recording. You can continue by typing or attaching a photo.",
      });
      setVoiceState("idle");
    }
  };

  const handleCancelVoice = async () => {
    trackChatEvent("chat_voice_cancelled", {
      sessionId,
      channel: "arbio_guest",
      unitId: unitId ?? "",
      metadata: { duration_sec: voiceElapsedSec },
    });
    const session = recorderRef.current;
    recorderRef.current = null;
    const sid = activeStreamIdRef.current;
    activeStreamIdRef.current = null;
    streamFailedRef.current = true;
    if (sid) {
      void fetch(
        `/api/demo/transcribe/stream?action=cancel&streamId=${encodeURIComponent(
          sid
        )}`,
        { method: "POST" }
      ).catch(() => {});
    }
    if (session) {
      try {
        await session.cancel();
      } catch {
        // ignore cancel errors
      }
    }
    setInputText(voiceBaseTextRef.current);
    setVoiceElapsedSec(0);
    setVoiceLevel(0);
    setVoiceState("idle");
  };

  const handleSelectImageFile = async (file: File) => {
    setBanner(null);

    if (!file.type.startsWith("image/")) {
      trackChatEvent("chat_photo_rejected", {
        sessionId,
        channel: "arbio_guest",
        unitId: unitId ?? "",
        errorCode: "invalid_type",
      });
      setBanner({
        tone: "warning",
        label: "INVALID FILE",
        message: "Please choose an image file (JPEG, PNG, or WebP).",
      });
      return;
    }

    if (file.size > 15 * 1024 * 1024) {
      trackChatEvent("chat_photo_rejected", {
        sessionId,
        channel: "arbio_guest",
        unitId: unitId ?? "",
        errorCode: "too_large",
        metadata: { file_size_kb: Math.round(file.size / 1024) },
      });
      setBanner({
        tone: "warning",
        label: "FILE TOO LARGE",
        message: "Please choose an image smaller than 15 MB.",
      });
      return;
    }

    try {
      const prepared = await downscaleImageToDataUrl(file);
      setPendingImage(prepared);
      trackChatEvent("chat_photo_attached", {
        sessionId,
        channel: "arbio_guest",
        unitId: unitId ?? "",
        hasImage: true,
        metadata: {
          original_kb: Math.round(file.size / 1024),
          compressed_kb: Math.max(1, Math.round((prepared.dataUrl.length * 0.75) / 1024)),
        },
      });
    } catch {
      trackChatEvent("chat_photo_rejected", {
        sessionId,
        channel: "arbio_guest",
        unitId: unitId ?? "",
        errorCode: "decode_error",
      });
      setBanner({
        tone: "warning",
        label: "IMAGE ERROR",
        message: "Could not read that image. Please try another photo.",
      });
    }
  };

  const sendPayload = async (
    targetMsg: DemoChatMessage,
    historyForRequest: DemoChatMessage[]
  ) => {
    setBanner(null);
    setActiveWizard(null);
    setWizardHistory([]);
    setWizardPendingOptionId(null);
    setActiveQuestions([]);
    setQuestionsMinimized(false);
    setPendingHandover(null);
    setIsLoading(true);

    try {
      const res = await fetch("/api/demo/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          intakeChannel: "arbio_guest",
          messages: historyForRequest.map((m) => ({
            id: m.id,
            role: m.role,
            text: m.text,
            hasImage: Boolean(m.imageDataUrl),
          })),
          message: targetMsg.text,
          imageDataUrl: targetMsg.imageDataUrl,
        }),
      });

      // Check 413 before parsing: a platform body-size limit can answer with a
      // non-JSON page, which would otherwise surface as a generic error.
      if (res.status === 413) {
        trackChatEvent("chat_message_failed", {
          sessionId,
          channel: "arbio_guest",
          unitId: unitId ?? "",
          statusCode: 413,
          errorCode: "PHOTO_TOO_LARGE",
          hasImage: Boolean(targetMsg.imageDataUrl),
        });
        setMessages((prev) =>
          prev.map((m) => (m.id === targetMsg.id ? { ...m, failed: true } : m))
        );
        setBanner({
          tone: "warning",
          label: "PHOTO TOO LARGE",
          message: "The photo could not be sent. Please try a smaller photo.",
        });
        return;
      }
      const data = (await res.json()) as ChatApiResponse;
      if (!res.ok) {
        throw new Error(data.error || "CHAT_REQUEST_FAILED");
      }

      const assistantMsg = assistantMessageFrom(
        `assistant-${Date.now()}`,
        data
      );

      setMessages((prev) => [
        ...prev.map((m) =>
          m.id === targetMsg.id ? { ...m, failed: false } : m
        ),
        assistantMsg,
      ]);
      if (data.liveCase) {
        const lc = data.liveCase;
        setLiveStatus({
          handedOver: Boolean(lc.handover ?? data.handover),
          dispatchApproved: Boolean(
            lc.dispatchApproved ?? data.dispatchApproved
          ),
          progress: lc.progress ?? null,
          caseSnapshot: {
            createdAt: lc.createdAt,
            causeFoundAt: lc.causeFoundAt,
            dispatchedAt: lc.dispatchedAt,
            repairedAt: lc.repairedAt,
            guestConfirmedAt: lc.guestConfirmedAt,
            lastGuestUpdateAt: lc.lastGuestUpdateAt,
            updateIntervalMin: lc.updateIntervalMin,
            dispatchApproved: Boolean(lc.dispatchApproved),
            patternId: lc.patternId,
            patternLabel: lc.patternLabel,
            tickets: lc.tickets ?? [],
            outcomeHeadline: lc.outcomeHeadline,
            customSubline: lc.customSubline,
            customRightNow: lc.customRightNow,
          },
        });
      } else if (data.handover) {
        setLiveStatus((prev) => ({
          handedOver: true,
          dispatchApproved: prev?.dispatchApproved ?? false,
          progress: prev?.progress ?? null,
          caseSnapshot: prev?.caseSnapshot ?? null,
        }));
      }
      setDiagnosticConfidence(data.confidence);
      setDiagnosticThreshold(data.confidenceThreshold);

      if (data.followUpQuestions && data.followUpQuestions.length > 0) {
        setActiveQuestions(data.followUpQuestions);
        // New questions open the sheet again.
        setQuestionsMinimized(false);
        trackChatEvent("chat_qa_sheet_shown", {
          sessionId,
          channel: "arbio_guest",
          unitId: unitId ?? "",
          followUpCount: data.followUpQuestions.length,
          metadata:
            typeof data.confidence === "number"
              ? { confidence: data.confidence }
              : undefined,
        });
      } else {
        setActiveQuestions([]);
      }

      if (data.askHandoverConfirmation) {
        setPendingHandover({
          summary: data.handoverSummary || targetMsg.text,
          confidence: data.confidence ?? 0.85,
          confidenceThreshold: data.confidenceThreshold ?? 0.75,
        });
        trackChatEvent("chat_handover_prompt_shown", {
          sessionId,
          channel: "arbio_guest",
          unitId: unitId ?? "",
          metadata:
            typeof data.confidence === "number"
              ? { confidence: data.confidence }
              : undefined,
        });
      }

      if (data.wizard) {
        setActiveWizard(data.wizard);
        setWizardHistory([]);
        trackChatEvent("chat_wizard_shown", {
          sessionId,
          channel: "arbio_guest",
          unitId: unitId ?? "",
          hasWizard: true,
          wizardId: data.wizard.wizardId,
          wizardStep: data.wizard.stepId,
          metadata: {
            step_index: data.wizard.stepIndex,
            total_steps: data.wizard.totalSteps,
          },
        });
      }
    } catch {
      trackChatEvent("chat_message_failed", {
        sessionId,
        channel: "arbio_guest",
        unitId: unitId ?? "",
        errorCode: "SEND_FAILED",
        hasImage: Boolean(targetMsg.imageDataUrl),
      });
      setMessages((prev) =>
        prev.map((m) => (m.id === targetMsg.id ? { ...m, failed: true } : m))
      );
      setBanner({
        tone: "warning",
        label: "SEND FAILED",
        message: "Could not send your message. Tap Retry to try again.",
      });
    } finally {
      setIsLoading(false);
    }
  };

  const handleSubmitSheetAnswers = async (formattedText: string) => {
    const trimmed = formattedText.trim();
    if (!trimmed || isLoading) return;
    const questionCount = activeQuestions.length;
    setActiveQuestions([]);
    const userMsg: DemoChatMessage = {
      id: `user-qa-${Date.now()}`,
      role: "user",
      text: trimmed,
      timestamp: nowTimeLabel(),
    };
    const nextMessages = [...messages, userMsg];
    trackChatEvent("chat_qa_sheet_submitted", {
      sessionId,
      channel: "arbio_guest",
      unitId: unitId ?? "",
      inputMethod: "qa_sheet",
      messageChars: trimmed.length,
      followUpCount: questionCount,
      turnIndex: nextMessages.filter((m) => m.role === "user").length,
    });
    trackChatEvent("chat_message_sent", {
      sessionId,
      channel: "arbio_guest",
      unitId: unitId ?? "",
      inputMethod: "qa_sheet",
      messageChars: trimmed.length,
      turnIndex: nextMessages.filter((m) => m.role === "user").length,
    });
    setMessages(nextMessages);
    await sendPayload(userMsg, nextMessages);
  };

  const handleConfirmHandover = async () => {
    if (escalatingHandover) return;
    setEscalatingHandover(true);
    setBanner(null);
    const summaryText = pendingHandover?.summary;
    try {
      const res = await fetch("/api/live-cases", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "guest_escalate",
          caseKey: sessionId,
          summary: summaryText,
        }),
      });
      if (!res.ok) {
        throw new Error("HANDOVER_FAILED");
      }
      const data = (await res.json()) as {
        liveCase?: {
          createdAt: number;
          causeFoundAt?: number;
          dispatchedAt?: number;
          repairedAt?: number;
          guestConfirmedAt?: number;
          lastGuestUpdateAt: number;
          updateIntervalMin: number;
          patternId?: ProblemPatternId;
          patternLabel: string;
          tickets: ParallelTicket[];
          outcomeHeadline?: string;
          customSubline?: string;
          customRightNow?: string;
          handover?: boolean;
          dispatchApproved?: boolean;
          progress?: GuestProgressState | null;
        } | null;
      };
      setPendingHandover(null);
      trackChatEvent("chat_handover_confirmed", {
        sessionId,
        channel: "arbio_guest",
        unitId: unitId ?? "",
        handover: true,
      });
      if (data.liveCase) {
        const lc = data.liveCase;
        setLiveStatus({
          handedOver: true,
          dispatchApproved: Boolean(lc.dispatchApproved),
          progress: lc.progress ?? null,
          caseSnapshot: {
            createdAt: lc.createdAt,
            causeFoundAt: lc.causeFoundAt,
            dispatchedAt: lc.dispatchedAt,
            repairedAt: lc.repairedAt,
            guestConfirmedAt: lc.guestConfirmedAt,
            lastGuestUpdateAt: lc.lastGuestUpdateAt,
            updateIntervalMin: lc.updateIntervalMin,
            dispatchApproved: Boolean(lc.dispatchApproved),
            patternId: lc.patternId,
            patternLabel: lc.patternLabel,
            tickets: lc.tickets ?? [],
            outcomeHeadline: lc.outcomeHeadline,
            customSubline: lc.customSubline,
            customRightNow: lc.customRightNow,
          },
        });
      } else {
        setLiveStatus((prev) => ({
          handedOver: true,
          dispatchApproved: prev?.dispatchApproved ?? false,
          progress: prev?.progress ?? null,
          caseSnapshot: prev?.caseSnapshot ?? null,
        }));
      }
    } catch {
      trackChatEvent("chat_handover_failed", {
        sessionId,
        channel: "arbio_guest",
        unitId: unitId ?? "",
        errorCode: "HANDOVER_FAILED",
      });
      setBanner({
        tone: "warning",
        label: "FORWARD FAILED",
        message: "Could not forward your request. Please try again.",
      });
    } finally {
      setEscalatingHandover(false);
    }
  };

  const handleSend = async (
    overrideText?: string,
    explicitMethod?: ChatInputMethod
  ) => {
    const trimmed = (overrideText ?? inputText).trim();
    const attached = overrideText === undefined ? pendingImage : null;
    if (!trimmed && !attached) return;

    const nowMs = Date.now();
    const sincePrevMs =
      lastTurnSentAtRef.current !== null
        ? Math.max(0, nowMs - lastTurnSentAtRef.current)
        : 0;
    lastTurnSentAtRef.current = nowMs;

    const inputMethod: ChatInputMethod =
      explicitMethod ??
      (voiceUsedForDraftRef.current
        ? "voice"
        : attached && trimmed
          ? "text_photo"
          : attached
            ? "photo"
            : "text");
    voiceUsedForDraftRef.current = false;

    const userMsg: DemoChatMessage = {
      id: `user-${nowMs}`,
      role: "user",
      text: trimmed,
      imageDataUrl: attached?.dataUrl,
      timestamp: nowTimeLabel(),
    };

    const nextMessages = [...messages, userMsg];
    trackChatEvent("chat_message_sent", {
      sessionId,
      channel: "arbio_guest",
      unitId: unitId ?? "",
      inputMethod,
      messageChars: trimmed.length,
      hasImage: Boolean(attached),
      turnIndex: nextMessages.filter((m) => m.role === "user").length,
      metadata:
        sincePrevMs > 0 ? { time_since_prev_turn_ms: sincePrevMs } : undefined,
    });
    setMessages(nextMessages);
    if (overrideText === undefined) {
      setInputText("");
      setPendingImage(null);
    }
    await sendPayload(userMsg, nextMessages);
  };

  const handleRetryMessage = async (messageId: string) => {
    if (isLoading) return;
    const target = messages.find((m) => m.id === messageId && m.failed);
    if (!target) return;
    trackChatEvent("chat_message_retried", {
      sessionId,
      channel: "arbio_guest",
      unitId: unitId ?? "",
      inputMethod: "retry",
      messageChars: target.text.length,
      hasImage: Boolean(target.imageDataUrl),
    });
    const cleared = messages.map((m) =>
      m.id === messageId ? { ...m, failed: false } : m
    );
    setMessages(cleared);
    await sendPayload(target, cleared);
  };

  const handleSelectWizardOption = async (optionId: string) => {
    if (!activeWizard || isLoading) return;

    const chosenOption = activeWizard.options.find((o) => o.id === optionId);
    const currentWizard = activeWizard;
    trackChatEvent("chat_wizard_option_selected", {
      sessionId,
      channel: "arbio_guest",
      unitId: unitId ?? "",
      inputMethod: "wizard_option",
      hasWizard: true,
      wizardId: currentWizard.wizardId,
      wizardStep: currentWizard.stepId,
      metadata: {
        option_id: optionId,
        step_index: currentWizard.stepIndex,
        total_steps: currentWizard.totalSteps,
      },
    });
    setWizardPendingOptionId(optionId);
    setIsLoading(true);
    setBanner(null);

    const nextMessages: DemoChatMessage[] = chosenOption
      ? [
          ...messages,
          {
            id: `user-wiz-${Date.now()}`,
            role: "user",
            text: chosenOption.label,
            timestamp: nowTimeLabel(),
          },
        ]
      : messages;

    if (chosenOption) {
      setMessages(nextMessages);
    }

    try {
      const res = await fetch("/api/demo/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          intakeChannel: "arbio_guest",
          messages: nextMessages.map((m) => ({
            id: m.id,
            role: m.role,
            text: m.text,
            hasImage: Boolean(m.imageDataUrl),
          })),
          message: chosenOption?.label ?? optionId,
          wizardAnswer: {
            wizardId: currentWizard.wizardId,
            stepId: currentWizard.stepId,
            optionId,
            answers: currentWizard.answers,
            language: currentWizard.language,
          },
        }),
      });

      if (res.status === 413) {
        setBanner({
          tone: "warning",
          label: "REQUEST TOO LARGE",
          message: "Your selection could not be sent. Please try again.",
        });
        return;
      }
      const data = (await res.json()) as ChatApiResponse;
      if (!res.ok) {
        throw new Error(data.error || "WIZARD_STEP_FAILED");
      }

      setMessages((prev) => [
        ...prev,
        assistantMessageFrom(`assistant-wiz-${Date.now()}`, data),
      ]);
      if (data.liveCase) {
        const lc = data.liveCase;
        setLiveStatus({
          handedOver: Boolean(lc.handover ?? data.handover),
          dispatchApproved: Boolean(
            lc.dispatchApproved ?? data.dispatchApproved
          ),
          progress: lc.progress ?? null,
          caseSnapshot: {
            createdAt: lc.createdAt,
            causeFoundAt: lc.causeFoundAt,
            dispatchedAt: lc.dispatchedAt,
            repairedAt: lc.repairedAt,
            guestConfirmedAt: lc.guestConfirmedAt,
            lastGuestUpdateAt: lc.lastGuestUpdateAt,
            updateIntervalMin: lc.updateIntervalMin,
            dispatchApproved: Boolean(lc.dispatchApproved),
            patternId: lc.patternId,
            patternLabel: lc.patternLabel,
            tickets: lc.tickets ?? [],
            outcomeHeadline: lc.outcomeHeadline,
            customSubline: lc.customSubline,
            customRightNow: lc.customRightNow,
          },
        });
      } else if (data.handover) {
        setLiveStatus((prev) => ({
          handedOver: true,
          dispatchApproved: prev?.dispatchApproved ?? false,
          progress: prev?.progress ?? null,
          caseSnapshot: prev?.caseSnapshot ?? null,
        }));
      }

      if (data.wizard) {
        setWizardHistory((prev) => [...prev, currentWizard]);
        setActiveWizard(data.wizard);
        trackChatEvent("chat_wizard_shown", {
          sessionId,
          channel: "arbio_guest",
          unitId: unitId ?? "",
          hasWizard: true,
          wizardId: data.wizard.wizardId,
          wizardStep: data.wizard.stepId,
          metadata: {
            step_index: data.wizard.stepIndex,
            total_steps: data.wizard.totalSteps,
          },
        });
      } else {
        setActiveWizard(null);
        setWizardHistory([]);
      }
    } catch {
      setBanner({
        tone: "warning",
        label: "STEP FAILED",
        message: "Could not submit your selection. Please try again.",
      });
    } finally {
      setWizardPendingOptionId(null);
      setIsLoading(false);
    }
  };

  // Pills above the composer: wizard answers while a check runs, starters on an empty thread.
  const composerSuggestions: ComposerSuggestions | null = activeWizard
    ? {
        key: `${activeWizard.wizardId}-${activeWizard.stepId}`,
        title: activeWizard.title,
        meta: `STEP ${Math.min(activeWizard.stepIndex + 1, activeWizard.totalSteps)}/${activeWizard.totalSteps}`,
        items: activeWizard.options.map((o) => ({
          id: o.id,
          label: o.label,
          hint: o.hint,
        })),
        pendingId: wizardPendingOptionId,
        onSelect: (id) => void handleSelectWizardOption(id),
        onBack: wizardHistory.length > 0 ? handleWizardBack : undefined,
        onSkip: handleWizardSkip,
      }
    : messages.length === 0 && !isLoading
      ? {
          key: "starters",
          items: STARTER_PROMPTS.map((label) => ({ id: label, label })),
          onSelect: (label) => {
            trackChatEvent("chat_starter_clicked", {
              sessionId,
              channel: "arbio_guest",
              unitId: unitId ?? "",
              inputMethod: "starter",
              messageChars: label.length,
              metadata: { starter_label: label },
            });
            void handleSend(label, "starter");
          },
        }
      : null;

  function handleWizardBack() {
    if (wizardHistory.length === 0) return;
    if (activeWizard) {
      trackChatEvent("chat_wizard_back_clicked", {
        sessionId,
        channel: "arbio_guest",
        unitId: unitId ?? "",
        hasWizard: true,
        wizardId: activeWizard.wizardId,
        wizardStep: activeWizard.stepId,
        metadata: { step_index: activeWizard.stepIndex },
      });
    }
    const previous = wizardHistory[wizardHistory.length - 1];
    setWizardHistory((prev) => prev.slice(0, -1));
    setActiveWizard(previous);
    setWizardPendingOptionId(null);
  }

  function handleWizardSkip() {
    if (activeWizard) {
      trackChatEvent("chat_wizard_skipped", {
        sessionId,
        channel: "arbio_guest",
        unitId: unitId ?? "",
        hasWizard: true,
        wizardId: activeWizard.wizardId,
        wizardStep: activeWizard.stepId,
        metadata: {
          step_index: activeWizard.stepIndex,
          total_steps: activeWizard.totalSteps,
        },
      });
    }
    setActiveWizard(null);
    setWizardHistory([]);
    setWizardPendingOptionId(null);
  }

  const handleConfirmResolved = async () => {
    if (confirmingResolved) return;
    setConfirmingResolved(true);
    setBanner(null);
    try {
      const res = await fetch("/api/live-cases", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "guest_confirm",
          caseKey: sessionId,
        }),
      });
      if (!res.ok) {
        throw new Error("CONFIRM_FAILED");
      }
      const data = (await res.json()) as {
        liveCase?: {
          createdAt: number;
          causeFoundAt?: number;
          dispatchedAt?: number;
          repairedAt?: number;
          guestConfirmedAt?: number;
          lastGuestUpdateAt: number;
          updateIntervalMin: number;
          patternId?: ProblemPatternId;
          patternLabel: string;
          tickets: ParallelTicket[];
          outcomeHeadline?: string;
          customSubline?: string;
          customRightNow?: string;
          handover?: boolean;
          dispatchApproved?: boolean;
          progress?: GuestProgressState | null;
        } | null;
      };
      if (data.liveCase) {
        const lc = data.liveCase;
        setLiveStatus({
          handedOver: Boolean(lc.handover),
          dispatchApproved: Boolean(lc.dispatchApproved),
          progress: lc.progress ?? null,
          caseSnapshot: {
            createdAt: lc.createdAt,
            causeFoundAt: lc.causeFoundAt,
            dispatchedAt: lc.dispatchedAt,
            repairedAt: lc.repairedAt,
            guestConfirmedAt: lc.guestConfirmedAt,
            lastGuestUpdateAt: lc.lastGuestUpdateAt,
            updateIntervalMin: lc.updateIntervalMin,
            dispatchApproved: Boolean(lc.dispatchApproved),
            patternId: lc.patternId,
            patternLabel: lc.patternLabel,
            tickets: lc.tickets ?? [],
            outcomeHeadline: lc.outcomeHeadline,
            customSubline: lc.customSubline,
            customRightNow: lc.customRightNow,
          },
        });
      }
      setMessages((prev) => [
        ...prev,
        {
          id: `user-confirm-${Date.now()}`,
          role: "user",
          text: "Confirmed, everything is resolved and comfortable now. Thank you.",
          timestamp: nowTimeLabel(),
        },
      ]);
      trackChatEvent("chat_resolution_confirmed", {
        sessionId,
        channel: "arbio_guest",
        unitId: unitId ?? "",
      });
    } catch {
      setBanner({
        tone: "warning",
        label: "CONFIRM FAILED",
        message: "Could not save your confirmation. Please try again.",
      });
    } finally {
      setConfirmingResolved(false);
    }
  };

  const handleNotYetResolved = async () => {
    if (confirmingResolved) return;
    setConfirmingResolved(true);
    setBanner(null);
    try {
      const res = await fetch("/api/live-cases", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "guest_not_yet",
          caseKey: sessionId,
        }),
      });
      if (!res.ok) {
        throw new Error("NOT_YET_FAILED");
      }
      const data = (await res.json()) as {
        liveCase?: {
          createdAt: number;
          causeFoundAt?: number;
          dispatchedAt?: number;
          repairedAt?: number;
          guestConfirmedAt?: number;
          lastGuestUpdateAt: number;
          updateIntervalMin: number;
          patternId?: ProblemPatternId;
          patternLabel: string;
          tickets: ParallelTicket[];
          outcomeHeadline?: string;
          customSubline?: string;
          customRightNow?: string;
          handover?: boolean;
          dispatchApproved?: boolean;
          progress?: GuestProgressState | null;
        } | null;
      };
      if (data.liveCase) {
        const lc = data.liveCase;
        setLiveStatus({
          handedOver: Boolean(lc.handover),
          dispatchApproved: Boolean(lc.dispatchApproved),
          progress: lc.progress ?? null,
          caseSnapshot: {
            createdAt: lc.createdAt,
            causeFoundAt: lc.causeFoundAt,
            dispatchedAt: lc.dispatchedAt,
            repairedAt: lc.repairedAt,
            guestConfirmedAt: lc.guestConfirmedAt,
            lastGuestUpdateAt: lc.lastGuestUpdateAt,
            updateIntervalMin: lc.updateIntervalMin,
            dispatchApproved: Boolean(lc.dispatchApproved),
            patternId: lc.patternId,
            patternLabel: lc.patternLabel,
            tickets: lc.tickets ?? [],
            outcomeHeadline: lc.outcomeHeadline,
            customSubline: lc.customSubline,
            customRightNow: lc.customRightNow,
          },
        });
      }
      setMessages((prev) => [
        ...prev,
        {
          id: `user-notyet-${Date.now()}`,
          role: "user",
          text: "Not yet — the issue is still not resolved on our side.",
          timestamp: nowTimeLabel(),
        },
      ]);
      trackChatEvent("chat_resolution_not_yet", {
        sessionId,
        channel: "arbio_guest",
        unitId: unitId ?? "",
      });
    } catch {
      setBanner({
        tone: "warning",
        label: "UPDATE FAILED",
        message: "Could not send your status update. Please try again.",
      });
    } finally {
      setConfirmingResolved(false);
    }
  };

  const focusComposer = (prefill?: string) => {
    if (prefill) {
      setInputText(prefill);
    }
    const el = document.getElementById(
      "demo-chat-input"
    ) as HTMLTextAreaElement | null;
    el?.focus();
  };

  const navigateToSession = (targetSessionId: string) => {
    if (targetSessionId === sessionId) return;
    trackChatEvent("chat_history_switched", {
      sessionId,
      channel: "arbio_guest",
      unitId: unitId ?? "",
    });
    if (recorderRef.current) {
      void recorderRef.current.cancel().catch(() => {});
      recorderRef.current = null;
    }
    router.push(
      debugMode
        ? `/guest/${encodeURIComponent(targetSessionId)}?debug=true`
        : `/guest/${encodeURIComponent(targetSessionId)}`
    );
  };

  const handleNewRequest = () => {
    trackChatEvent("chat_new_request_clicked", {
      sessionId,
      channel: "arbio_guest",
      unitId: unitId ?? "",
    });
    // If the current session is already an empty draft, just focus the composer
    if (messages.length === 0 && !liveStatus?.handedOver) {
      focusComposer();
      return;
    }
    if (recorderRef.current) {
      void recorderRef.current.cancel().catch(() => {});
      recorderRef.current = null;
    }
    const nextId = createSessionId();
    // A new request stays with the same apartment.
    const params = new URLSearchParams();
    if (debugMode) params.set("debug", "true");
    if (unitId) params.set("unit", unitId);
    const query = params.toString();
    router.push(query ? `/guest/${nextId}?${query}` : `/guest/${nextId}`);
  };

  const handleDeleteSession = async (targetSessionId: string) => {
    // Guarded reset for the open request: with a known version the server
    // answers 409 if the team changed the case since the last poll. Then
    // nothing is removed and a calm notice explains why; the next tap uses
    // the fresh version. Other requests in the list have no known version
    // here, so they are reset without the guard.
    const isCurrent = targetSessionId === sessionId;
    const ifUpdatedAt = isCurrent ? liveUpdatedAtRef.current : null;
    try {
      const res = await fetch("/api/live-cases", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          ifUpdatedAt
            ? { action: "reset", sessionId: targetSessionId, ifUpdatedAt }
            : { action: "reset", sessionId: targetSessionId }
        ),
      });
      if (res.status === 409) {
        try {
          const data = (await res.json()) as {
            liveCase?: { updatedAt?: string } | null;
          };
          liveUpdatedAtRef.current = data.liveCase?.updatedAt ?? null;
        } catch {
          liveUpdatedAtRef.current = null;
        }
        setBanner({
          tone: "info",
          label: "CASE CHANGED",
          message:
            "This case changed a moment ago. Tap remove again to clear it.",
        });
        return;
      }
    } catch {
      // Network error: remove locally as before.
    }
    if (isCurrent) {
      liveUpdatedAtRef.current = null;
    }
    try {
      window.localStorage.removeItem(getStorageKey(targetSessionId));
      const remaining = historyItems.filter(
        (item) => item.sessionId !== targetSessionId
      );
      window.localStorage.setItem(
        SESSIONS_INDEX_KEY,
        JSON.stringify(
          remaining.map((h) => ({
            sessionId: h.sessionId,
            updatedAt: h.updatedAt,
          }))
        )
      );
      setHistoryItems(remaining);
      if (targetSessionId === sessionId) {
        const nextTarget = remaining[0]?.sessionId ?? createSessionId();
        navigateToSession(nextTarget);
      }
    } catch {
      // ignore storage errors
    }
  };

  const activeHistoryCount = historyItems.filter(
    (item) => item.status === "active" || item.status === "confirm" || item.status === "late"
  ).length;

  const [statusNowMs, setStatusNowMs] = useState<number>(() => Date.now());
  const [statusJumpTick, setStatusJumpTick] = useState(0);

  useEffect(() => {
    const t = setInterval(() => setStatusNowMs(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const guestView = resolveLiveGuestStatusView(liveStatus, statusNowMs);
  const statusIsDone = guestView?.step === 5;
  const statusIsSafety = Boolean(guestView?.safety);
  const statusIsLate = guestView?.badge.tone === "late";

  return (
    <div
      ref={shellRef}
      style={{
        height: "var(--vv-height, 100dvh)",
        top: "var(--vv-offset-top, 0px)",
      }}
      className="fixed inset-x-0 flex w-full overflow-x-hidden bg-bg text-fg"
    >
      {debugMode ? (
        <SupportHistorySidebar
          open={historyDrawerOpen}
          items={historyItems}
          currentSessionId={sessionId}
          propertyLabel={propertyLabel}
          onClose={() => setHistoryDrawerOpen(false)}
          onSelectSession={navigateToSession}
          onNewRequest={handleNewRequest}
          onDeleteSession={(id) => void handleDeleteSession(id)}
        />
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Minimal Editorial Arbio Header — consistent with /stays/[unitId] */}
        <header className="shrink-0 border-b border-divider bg-bg px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 sm:px-5">
          <div className="mx-auto flex w-full max-w-xl items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              {debugMode ? (
                <button
                  type="button"
                  onClick={() => {
                    setHistoryDrawerOpen(true);
                    trackChatEvent("chat_history_opened", {
                      sessionId,
                      channel: "arbio_guest",
                      unitId: unitId ?? "",
                      metadata: { history_count: historyItems.length },
                    });
                  }}
                  aria-label="Open support history"
                  className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-[var(--radius-pill)] bg-bg-secondary text-fg transition-colors hover:bg-bg-soft lg:hidden"
                >
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 18 18"
                    fill="none"
                    aria-hidden="true"
                  >
                    <path
                      d="M3 5H15M3 9H15M3 13H11"
                      stroke="currentColor"
                      strokeWidth="1.6"
                      strokeLinecap="round"
                    />
                  </svg>
                  {activeHistoryCount > 0 ? (
                    <span className="absolute -right-0.5 -top-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full border border-inverse bg-brand px-1 font-mono text-[10px] leading-none text-[var(--text-on-brand)]">
                      {activeHistoryCount}
                    </span>
                  ) : null}
                </button>
              ) : null}

              {unitId ? (
                <Link
                  href={`/stays/${unitId}`}
                  aria-label={`Back to your stay at ${propertyLabel}`}
                  className="inline-flex min-h-11 min-w-0 items-center gap-2 font-mono text-label-m uppercase text-fg transition-colors hover:text-fg-subtle"
                >
                  <span aria-hidden="true" className="text-fg-subtle">←</span>
                  <span className="truncate">{propertyLabel}</span>
                </Link>
              ) : (
                <span className="inline-flex min-h-11 min-w-0 items-center truncate font-mono text-label-m uppercase text-fg-muted">
                  {propertyLabel}
                </span>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-3">
              {guestView ? (
                <button
                  type="button"
                  onClick={() => setStatusJumpTick((n) => n + 1)}
                  aria-label={`Jump to case status: ${guestView.badge.text}`}
                  className={[
                    "inline-flex min-h-11 shrink-0 items-center gap-2 font-mono text-label-s uppercase transition-colors cursor-pointer",
                    statusIsSafety
                      ? "text-[var(--status-urgent-fg)]"
                      : statusIsDone
                        ? "text-[var(--status-done-fg)]"
                        : "text-fg-subtle hover:text-fg",
                  ].join(" ")}
                >
                  <span
                    aria-hidden="true"
                    className={[
                      "h-2 w-2 shrink-0 rounded-full",
                      statusIsSafety
                        ? "status-dot-breathe bg-[var(--status-urgent-fg)]"
                        : statusIsDone
                          ? "bg-[var(--status-done-fg)]"
                          : statusIsLate
                            ? "status-dot-breathe bg-[var(--status-high-fg)]"
                            : "status-dot-breathe border border-inverse bg-brand",
                    ].join(" ")}
                  />
                  <span>{guestView.badge.text}</span>
                </button>
              ) : null}

              {debugMode ? (
                <button
                  type="button"
                  onClick={handleNewRequest}
                  className="min-h-11 shrink-0 rounded-[var(--radius-pill)] bg-bg-secondary px-3.5 font-mono text-label-s uppercase text-fg transition-colors duration-[var(--duration)] hover:bg-bg-soft lg:hidden"
                >
                  + NEW REQUEST
                </button>
              ) : null}
            </div>
          </div>
        </header>

      <MessageThread
        messages={messages}
        propertyLabel={propertyLabel}
        activeWizard={null}
        wizardPendingOptionId={wizardPendingOptionId}
        canWizardGoBack={wizardHistory.length > 0}
        isLoading={isLoading}
        showSources={debugMode}
        liveStatus={liveStatus}
        guestView={guestView}
        statusJumpTick={statusJumpTick}
        pendingHandover={pendingHandover}
        escalatingHandover={escalatingHandover}
        onConfirmHandover={handleConfirmHandover}
        onDismissHandover={() => setPendingHandover(null)}
        confirmingResolved={confirmingResolved}
        onConfirmResolved={handleConfirmResolved}
        onNotYet={handleNotYetResolved}
        onAskQuestion={() => focusComposer()}
        onRequestCall={() =>
          focusComposer(
            "Could someone please call me briefly about my apartment?"
          )
        }
        onRetryMessage={handleRetryMessage}
        onSelectWizardOption={handleSelectWizardOption}
        onWizardBack={handleWizardBack}
        onWizardSkip={handleWizardSkip}
      />

      {debugMode && debugCases.length > 0 ? (
        <div className="shrink-0 border-t border-divider bg-bg-secondary px-4 py-2">
          <div className="mx-auto flex w-full max-w-xl flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <label
                  htmlFor="debug-case-select"
                  className="shrink-0 font-mono text-label-s uppercase text-fg-muted"
                >
                  DEBUG
                </label>
                <select
                  id="debug-case-select"
                  value={selectedDebugCaseId}
                  onChange={(e) => setSelectedDebugCaseId(e.target.value)}
                  className="min-h-11 min-w-0 flex-1 truncate rounded-[var(--radius-lg)] border border-divider bg-bg px-2.5 text-[13px] text-fg focus:border-[var(--divider-strong)] focus:outline-none"
                >
                  {debugCases.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.id} · {c.title}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                onClick={() => setQuickDrawerOpen((prev) => !prev)}
                className="min-h-11 shrink-0 rounded-[var(--radius-pill)] px-3 font-mono text-label-s uppercase text-fg-subtle hover:bg-bg-tint hover:text-fg"
              >
                {quickDrawerOpen ? "HIDE" : "SHOW"}
              </button>
            </div>
            {quickDrawerOpen && activeDebugCase ? (
              <div className="flex max-h-40 flex-col gap-1.5 overflow-y-auto pb-1">
                {activeDebugCase.messages.length === 0 ? (
                  <p className="px-1 py-2 text-xs text-fg-muted">
                    No scripted guest messages for {activeDebugCase.id}.
                  </p>
                ) : (
                  activeDebugCase.messages.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center gap-1.5 rounded-[var(--radius-xl)] bg-bg p-1.5 pl-3"
                    >
                      <button
                        type="button"
                        onClick={() => setInputText(item.text)}
                        className="min-h-11 min-w-0 flex-1 text-left"
                      >
                        <span className="block font-mono text-label-s uppercase text-fg-muted tabular-nums">
                          STEP {item.step} · {item.time}
                        </span>
                        <span className="block truncate text-[13px] text-fg">
                          {item.text}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (
                            typeof navigator !== "undefined" &&
                            navigator.clipboard
                          ) {
                            void navigator.clipboard
                              .writeText(item.text)
                              .catch(() => {});
                          }
                          setCopiedId(item.id);
                          setTimeout(() => setCopiedId(null), 1200);
                        }}
                        className="min-h-11 shrink-0 rounded-[var(--radius-lg)] bg-bg-secondary px-3 font-mono text-label-s uppercase text-fg-subtle hover:bg-bg-soft hover:text-fg"
                      >
                        {copiedId === item.id ? "COPIED" : "COPY"}
                      </button>
                    </div>
                  ))
                )}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

        {activeQuestions.length > 0 ? (
          <QuestionBottomSheet
            key={activeQuestions.map((q) => q.id).join("-")}
            questions={activeQuestions}
            confidence={diagnosticConfidence}
            confidenceThreshold={diagnosticThreshold}
            disabled={isLoading}
            minimized={questionsMinimized}
            onMinimizedChange={(next) => {
              setQuestionsMinimized(next);
              trackChatEvent(
                next ? "chat_qa_sheet_minimized" : "chat_qa_sheet_expanded",
                {
                  sessionId,
                  channel: "arbio_guest",
                  unitId: unitId ?? "",
                  followUpCount: activeQuestions.length,
                }
              );
            }}
            onSubmitAnswers={(formatted) =>
              void handleSubmitSheetAnswers(formatted)
            }
            onDismiss={() => {
              trackChatEvent("chat_qa_sheet_minimized", {
                sessionId,
                channel: "arbio_guest",
                unitId: unitId ?? "",
                followUpCount: activeQuestions.length,
                metadata: { dismissed: true },
              });
              setActiveQuestions([]);
              setQuestionsMinimized(false);
            }}
          />
        ) : null}
        {/* The composer is always there unless the open question sheet
            takes its place (the sheet has its own free-text field). */}
        {activeQuestions.length > 0 && !questionsMinimized ? null : (
          <Composer
            value={inputText}
            onChange={setInputText}
            onSend={() => void handleSend()}
            disabled={isLoading}
            pendingImage={pendingImage}
            onSelectImageFile={handleSelectImageFile}
            onRemoveImage={() => setPendingImage(null)}
            voiceState={voiceState}
            voiceElapsedSec={voiceElapsedSec}
            voiceLevel={voiceLevel}
            onStartVoice={handleStartVoice}
            onStopVoice={handleStopVoice}
            onCancelVoice={handleCancelVoice}
            banner={banner}
            onDismissBanner={() => setBanner(null)}
            suggestions={composerSuggestions}
          />
        )}
      </div>
    </div>
  );
}
