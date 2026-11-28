"use client";

import { useCallback, useEffect, useRef, useState } from "react";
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
  type InlineBanner,
  type PendingImage,
  type VoiceState,
} from "@/components/demo/Composer";
import {
  MessageThread,
  type DemoChatMessage,
} from "@/components/demo/MessageThread";
import { useVisualViewport } from "@/components/demo/useVisualViewport";

export interface QuickPromptItem {
  id: string;
  step: number;
  time: string;
  text: string;
}

interface DemoChatAppProps {
  propertyLabel: string;
  knowledgeCount: number;
  showQuickPrompts?: boolean;
  quickPrompts?: QuickPromptItem[];
}

interface ChatApiResponse {
  reply: string;
  language: "en" | "de";
  sources: string[];
  handover: boolean;
  wizard?: WizardStepPayload | null;
  wizardCompletedSummary?: WizardCompletedItem[] | null;
  provider?: "gemini" | "grounded-fallback";
  error?: string;
}

function nowTimeLabel(): string {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date());
  } catch {
    return "NOW";
  }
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

export function DemoChatApp({
  propertyLabel,
  showQuickPrompts = false,
  quickPrompts = [],
}: DemoChatAppProps) {
  const shellRef = useRef<HTMLDivElement | null>(null);
  useVisualViewport(shellRef);

  const [messages, setMessages] = useState<DemoChatMessage[]>([]);
  const [quickDrawerOpen, setQuickDrawerOpen] = useState(showQuickPrompts);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const seenTeamMsgIdsRef = useRef<Set<string>>(new Set());
  // Last live-case version seen by the poll. Sent as `ifUpdatedAt` on reset,
  // so a reset does not wipe changes the team made in /company meanwhile.
  const liveUpdatedAtRef = useRef<string | null>(null);

  // Poll /api/live-cases every 2s so replies approved in /company arrive live in /demo.
  // The effect only depends on whether a conversation exists, so the interval
  // starts once and is not torn down and recreated on every new message.
  const hasConversation = messages.length > 0;
  useEffect(() => {
    if (!hasConversation) return;
    let active = true;

    const poll = async () => {
      try {
        const res = await fetch("/api/live-cases", { cache: "no-store" });
        if (!res.ok || !active) return;
        const data = (await res.json()) as {
          liveCase?: {
            updatedAt?: string;
            approvedTeamMessages?: Array<{
              id: string;
              text: string;
              timestamp: string;
            }>;
          } | null;
        };
        liveUpdatedAtRef.current = data.liveCase?.updatedAt ?? null;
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
            ...fresh.map((m) => ({
              id: m.id,
              role: "team" as const,
              text: m.text,
              timestamp: m.timestamp,
              handover: false,
              sources: [],
            })),
          ]);
        }
      } catch {
        // Ignore transient poll errors
      }
    };

    const interval = setInterval(() => void poll(), 2000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [hasConversation]);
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

  const [voiceState, setVoiceState] = useState<VoiceState>("idle");
  const [voiceElapsedSec, setVoiceElapsedSec] = useState(0);
  const [voiceLevel, setVoiceLevel] = useState(0);
  const recorderRef = useRef<WavRecorderSession | null>(null);

  const [banner, setBanner] = useState<InlineBanner | null>(null);

  const transcribeBlob = useCallback(async (blob: Blob) => {
    setVoiceState("transcribing");
    setVoiceLevel(0);

    try {
      const formData = new FormData();
      formData.append("audio", blob, "recording.wav");
      formData.append("language", "any");

      const res = await fetch("/api/demo/transcribe", {
        method: "POST",
        body: formData,
      });

      const data = (await res.json()) as {
        text?: string;
        empty?: boolean;
        error?: string;
        code?: string;
      };

      if (!res.ok) {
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
        setBanner({
          tone: "info",
          label: "NO SPEECH DETECTED",
          message:
            "No speech was detected. Try speaking again or type your message.",
        });
        setVoiceState("idle");
        return;
      }

      setInputText((prev) =>
        prev.trim().length > 0 ? `${prev.trim()} ${transcript}` : transcript
      );
      setBanner(null);
      setVoiceState("idle");
    } catch {
      setBanner({
        tone: "warning",
        label: "VOICE ERROR",
        message:
          "Could not reach the voice transcription endpoint. You can continue by typing or attaching a photo.",
      });
      setVoiceState("idle");
    }
  }, []);

  const handleStartVoice = async () => {
    setBanner(null);

    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== "function"
    ) {
      setBanner({
        tone: "warning",
        label: "MIC UNAVAILABLE",
        message:
          "Microphone access is unavailable in this browser. You can continue by typing or attaching a photo.",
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

    try {
      const session = await startWavRecorder({
        audioContext,
        onLevel: (level) => setVoiceLevel(level),
        onElapsedSeconds: (sec) => setVoiceElapsedSec(sec),
        onAutoStop: (blob) => {
          recorderRef.current = null;
          void transcribeBlob(blob);
        },
      });
      recorderRef.current = session;
      setVoiceState("recording");
    } catch (err) {
      try {
        if (audioContext.state !== "closed") {
          void audioContext.close().catch(() => {});
        }
      } catch {
        // ignore close failure
      }

      const errName =
        err instanceof DOMException || err instanceof Error ? err.name : "";
      const message =
        errName === "NotAllowedError" || errName === "PermissionDeniedError"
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

  const handleStopVoice = async () => {
    const session = recorderRef.current;
    if (!session) {
      setVoiceState("idle");
      return;
    }
    recorderRef.current = null;
    try {
      const blob = await session.stop();
      await transcribeBlob(blob);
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
    const session = recorderRef.current;
    recorderRef.current = null;
    if (session) {
      try {
        await session.cancel();
      } catch {
        // ignore cancel errors
      }
    }
    setVoiceElapsedSec(0);
    setVoiceLevel(0);
    setVoiceState("idle");
  };

  const handleSelectImageFile = async (file: File) => {
    setBanner(null);

    if (!file.type.startsWith("image/")) {
      setBanner({
        tone: "warning",
        label: "INVALID FILE",
        message: "Please choose an image file (JPEG, PNG, or WebP).",
      });
      return;
    }

    if (file.size > 15 * 1024 * 1024) {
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
    } catch {
      setBanner({
        tone: "warning",
        label: "IMAGE ERROR",
        message: "Could not read that image. Please try another photo.",
      });
    }
  };

  const handleSend = async () => {
    const trimmed = inputText.trim();
    const attached = pendingImage;
    if (!trimmed && !attached) return;

    setBanner(null);
    setActiveWizard(null);
    setWizardHistory([]);
    setWizardPendingOptionId(null);

    const userMsg: DemoChatMessage = {
      id: `user-${Date.now()}`,
      role: "user",
      text: trimmed,
      imageDataUrl: attached?.dataUrl,
      timestamp: nowTimeLabel(),
    };

    const nextMessages = [...messages, userMsg];
    setMessages(nextMessages);
    setInputText("");
    setPendingImage(null);
    setIsLoading(true);

    try {
      const res = await fetch("/api/demo/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: nextMessages.map((m) => ({
            id: m.id,
            role: m.role,
            text: m.text,
            hasImage: Boolean(m.imageDataUrl),
          })),
          message: trimmed,
          imageDataUrl: attached?.dataUrl,
        }),
      });

      // Check 413 before parsing: a platform body-size limit can answer with a
      // non-JSON page, which would otherwise surface as a generic error.
      if (res.status === 413) {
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

      const assistantMsg: DemoChatMessage = {
        id: `assistant-${Date.now()}`,
        role: "assistant",
        text: data.reply,
        sources: data.sources,
        handover: data.handover,
        wizardCompletedSummary: data.wizardCompletedSummary ?? null,
        timestamp: nowTimeLabel(),
      };

      setMessages((prev) => [...prev, assistantMsg]);
      if (data.wizard) {
        setActiveWizard(data.wizard);
        setWizardHistory([]);
      }
    } catch {
      setBanner({
        tone: "warning",
        label: "SEND FAILED",
        message: "Could not send your message. Please try again.",
      });
    } finally {
      setIsLoading(false);
    }
  };

  const handleSelectWizardOption = async (optionId: string) => {
    if (!activeWizard || isLoading) return;

    const chosenOption = activeWizard.options.find((o) => o.id === optionId);
    const currentWizard = activeWizard;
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

      const data = (await res.json()) as ChatApiResponse;
      if (!res.ok) {
        throw new Error(data.error || "WIZARD_STEP_FAILED");
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `assistant-wiz-${Date.now()}`,
          role: "assistant",
          text: data.reply,
          sources: data.sources,
          handover: data.handover,
          wizardCompletedSummary: data.wizardCompletedSummary ?? null,
          timestamp: nowTimeLabel(),
        },
      ]);

      if (data.wizard) {
        setWizardHistory((prev) => [...prev, currentWizard]);
        setActiveWizard(data.wizard);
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

  const handleWizardBack = () => {
    if (wizardHistory.length === 0) return;
    const previous = wizardHistory[wizardHistory.length - 1];
    setWizardHistory((prev) => prev.slice(0, -1));
    setActiveWizard(previous);
    setWizardPendingOptionId(null);
  };

  const handleWizardSkip = () => {
    setActiveWizard(null);
    setWizardHistory([]);
    setWizardPendingOptionId(null);
  };

  const handleResetChat = async () => {
    // Guarded reset: with a known version the server answers 409 if the team
    // changed the case since the last poll. Then nothing is cleared here and
    // a calm notice explains why; the next tap uses the fresh version.
    const ifUpdatedAt = liveUpdatedAtRef.current;
    try {
      const res = await fetch("/api/live-cases", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          ifUpdatedAt ? { action: "reset", ifUpdatedAt } : { action: "reset" }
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
            "This case changed a moment ago. Tap New chat again to clear it.",
        });
        return;
      }
    } catch {
      // Network error: clear locally as before.
    }
    liveUpdatedAtRef.current = null;
    if (recorderRef.current) {
      void recorderRef.current.cancel().catch(() => {});
      recorderRef.current = null;
    }
    setMessages([]);
    seenTeamMsgIdsRef.current.clear();
    setInputText("");
    setPendingImage(null);
    setActiveWizard(null);
    setWizardHistory([]);
    setWizardPendingOptionId(null);
    setVoiceState("idle");
    setVoiceElapsedSec(0);
    setVoiceLevel(0);
    setBanner(null);
  };

  return (
    <div
      ref={shellRef}
      style={{
        height: "var(--vv-height, 100dvh)",
        top: "var(--vv-offset-top, 0px)",
      }}
      className="fixed inset-x-0 flex w-full flex-col overflow-x-hidden bg-bg text-fg"
    >
      {/* Minimal Editorial Arbio Header */}
      <header className="shrink-0 border-b border-divider bg-bg px-5 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3">
        <div className="mx-auto flex w-full max-w-xl items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/arbio-logo.svg"
              alt="Arbio"
              className="h-5 w-auto shrink-0"
            />
            <span
              aria-hidden="true"
              className="h-4 w-px shrink-0 bg-divider"
            />
            <span className="truncate font-mono text-label-s uppercase text-fg-muted">
              {propertyLabel}
            </span>
          </div>

          {messages.length > 0 ? (
            <button
              type="button"
              onClick={() => void handleResetChat()}
              className="min-h-11 min-w-11 shrink-0 rounded-[var(--radius-pill)] bg-bg-secondary px-3.5 font-mono text-label-s uppercase text-fg-subtle transition-colors duration-[var(--duration)] hover:bg-bg-soft hover:text-fg"
            >
              NEW CHAT
            </button>
          ) : (
            <span className="inline-flex min-h-11 items-center gap-1.5 font-mono text-label-s uppercase text-fg-muted">
              <span
                aria-hidden="true"
                className="h-2 w-2 rounded-full bg-brand border border-inverse"
              />
              ONLINE
            </span>
          )}
        </div>
      </header>

      <MessageThread
        messages={messages}
        propertyLabel={propertyLabel}
        activeWizard={activeWizard}
        wizardPendingOptionId={wizardPendingOptionId}
        canWizardGoBack={wizardHistory.length > 0}
        isLoading={isLoading}
        onSelectWizardOption={handleSelectWizardOption}
        onWizardBack={handleWizardBack}
        onWizardSkip={handleWizardSkip}
      />

      {showQuickPrompts && quickPrompts.length > 0 ? (
        <div className="shrink-0 border-t border-divider bg-bg-secondary px-4 py-2">
          <div className="mx-auto flex w-full max-w-xl flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-label-s uppercase text-fg-muted">
                QUICK PROMPTS ({quickPrompts.length})
              </span>
              <button
                type="button"
                onClick={() => setQuickDrawerOpen((prev) => !prev)}
                className="min-h-11 rounded-[var(--radius-pill)] px-3 font-mono text-label-s uppercase text-fg-subtle hover:bg-bg-tint hover:text-fg"
              >
                {quickDrawerOpen ? "HIDE" : "SHOW"}
              </button>
            </div>
            {quickDrawerOpen ? (
              <div className="flex max-h-40 flex-col gap-1.5 overflow-y-auto pb-1">
                {quickPrompts.map((item) => (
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
                        if (typeof navigator !== "undefined" && navigator.clipboard) {
                          void navigator.clipboard.writeText(item.text).catch(() => {});
                        }
                        setCopiedId(item.id);
                        setTimeout(() => setCopiedId(null), 1200);
                      }}
                      className="min-h-11 shrink-0 rounded-[var(--radius-lg)] bg-bg-secondary px-3 font-mono text-label-s uppercase text-fg-subtle hover:bg-bg-soft hover:text-fg"
                    >
                      {copiedId === item.id ? "COPIED" : "COPY"}
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      <Composer
        value={inputText}
        onChange={setInputText}
        onSend={handleSend}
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
      />
    </div>
  );
}
