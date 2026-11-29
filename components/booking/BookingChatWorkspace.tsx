"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createGuestSessionId } from "@/components/demo/guest-session-id";
import {
  toGuestStatusView,
  type GuestViewCaseInput,
} from "@/lib/guest-status-view";
import {
  bookingStatusFingerprint,
  parseBookingConfirmationReply,
} from "@/lib/booking-status";
import { trackChatEvent } from "@/lib/client-analytics";

interface BookingChatWorkspaceProps {
  sessionId: string;
  unitId: string;
  unitName: string;
  cityName: string;
  stayDates?: string;
  guestName?: string;
  bookingRef?: string;
}

interface BookingMessage {
  id: string;
  sender: "guest" | "arbio";
  senderLabel: string;
  text: string;
  timestamp: string;
  imageUrl?: string;
  imageAlt?: string;
  imageCaption?: string;
  isStatusSnapshot?: boolean;
}

interface GuestSafeCasePayload extends GuestViewCaseInput {
  handover: boolean;
  dispatchApproved: boolean;
  resolved: boolean;
  approvedTeamMessages?: Array<{
    id: string;
    text: string;
    timestamp: string;
    author?: string;
  }>;
  updatedAt?: string;
}

function nowBerlinHHMM(): string {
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

async function downscalePhotoToJpegDataUrl(file: File): Promise<string> {
  const bitmapUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not read image."));
      el.src = bitmapUrl;
    });
    const maxEdge = 1600;
    const scale = Math.min(1, maxEdge / Math.max(img.width, img.height, 1));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas unavailable.");
    ctx.drawImage(img, 0, 0, width, height);
    return canvas.toDataURL("image/jpeg", 0.82);
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}

export function BookingChatWorkspace({
  sessionId,
  unitId,
  unitName,
  cityName,
  stayDates,
  guestName,
  bookingRef,
}: BookingChatWorkspaceProps) {
  const router = useRouter();
  const [messages, setMessages] = useState<BookingMessage[]>([
    {
      id: "booking-welcome",
      sender: "arbio",
      senderLabel: "Arbio",
      text: `Hello${guestName ? ` ${guestName.split(" ")[0]}` : ""}. You are messaging Arbio for ${unitName} via Booking.com. Write here if anything in the apartment needs attention.`,
      timestamp: nowBerlinHHMM(),
    },
  ]);
  const [input, setInput] = useState("");
  const [pendingPhoto, setPendingPhoto] = useState<{
    dataUrl: string;
    name: string;
  } | null>(null);
  const [sending, setSending] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  const currentStepRef = useRef<number>(0);
  const lastFingerprintRef = useRef<string | null>(null);
  const seenTeamIdsRef = useRef<Set<string>>(new Set());
  const createdBlobUrlsRef = useRef<string[]>([]);
  const threadEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Clean up object URLs on unmount
  useEffect(() => {
    trackChatEvent("chat_session_opened", {
      sessionId,
      channel: "bookingcom",
      unitId,
    });
    return () => {
      for (const url of createdBlobUrlsRef.current) {
        URL.revokeObjectURL(url);
      }
    };
  }, [sessionId, unitId]);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  /**
   * Fetches a frozen PNG snapshot for the current status so earlier status
   * images in the chat history remain unchanged when newer updates arrive.
   */
  const appendStatusSnapshot = useCallback(
    async (liveCase: GuestSafeCasePayload) => {
      if (!liveCase.handover && liveCase.tickets.length === 0) return;

      const view = toGuestStatusView(liveCase);
      currentStepRef.current = view.step;
      const fp = bookingStatusFingerprint(view);
      if (fp === lastFingerprintRef.current) return;
      lastFingerprintRef.current = fp;

      const apiUrl = `/api/booking/status-image?sessionId=${encodeURIComponent(sessionId)}&v=${Date.now()}`;
      let frozenUrl = apiUrl;
      try {
        const res = await fetch(apiUrl, { cache: "no-store" });
        if (res.ok) {
          const blob = await res.blob();
          frozenUrl = URL.createObjectURL(blob);
          createdBlobUrlsRef.current.push(frozenUrl);
        }
      } catch {
        // Fall back to direct URL if blob fetch fails
      }

      const statusMsg: BookingMessage = {
        id: `booking-status-${Date.now()}-${view.step}`,
        sender: "arbio",
        senderLabel: "Arbio",
        text: "",
        timestamp: nowBerlinHHMM(),
        imageUrl: frozenUrl,
        imageAlt: `Stay status update: ${view.badge.text} — ${view.headline}`,
        isStatusSnapshot: true,
      };

      setMessages((prev) => [...prev, statusMsg]);
    },
    [sessionId]
  );

  const syncFromLiveCase = useCallback(
    async (liveCase: GuestSafeCasePayload | null) => {
      if (!liveCase) return;

      // Append any newly approved team messages from /company
      if (Array.isArray(liveCase.approvedTeamMessages)) {
        const freshTeam: BookingMessage[] = [];
        for (const msg of liveCase.approvedTeamMessages) {
          if (seenTeamIdsRef.current.has(msg.id)) continue;
          seenTeamIdsRef.current.add(msg.id);
          freshTeam.push({
            id: msg.id,
            sender: "arbio",
            senderLabel: msg.author ? `Arbio · ${msg.author}` : "Arbio",
            text: msg.text,
            timestamp: msg.timestamp || nowBerlinHHMM(),
          });
        }
        if (freshTeam.length > 0) {
          setMessages((prev) => [...prev, ...freshTeam]);
        }
      }

      await appendStatusSnapshot(liveCase);
    },
    [appendStatusSnapshot]
  );

  // Poll /api/live-cases for operator updates from /company
  useEffect(() => {
    let active = true;

    const poll = async () => {
      try {
        const res = await fetch(
          `/api/live-cases?sessionId=${encodeURIComponent(sessionId)}`,
          { cache: "no-store" }
        );
        if (!res.ok || !active) return;
        const data = (await res.json()) as {
          liveCase?: GuestSafeCasePayload | null;
        };
        if (active && data.liveCase) {
          await syncFromLiveCase(data.liveCase);
        }
      } catch {
        // Ignore transient poll errors
      }
    };

    void poll();
    const timer = setInterval(() => {
      void poll();
    }, 2500);

    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [sessionId, syncFromLiveCase]);

  const handlePhotoPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setErrorText(null);
    try {
      const dataUrl = await downscalePhotoToJpegDataUrl(file);
      setPendingPhoto({ dataUrl, name: file.name });
      trackChatEvent("chat_photo_attached", {
        sessionId,
        channel: "bookingcom",
        unitId,
        hasImage: true,
        metadata: {
          original_kb: Math.round(file.size / 1024),
          compressed_kb: Math.max(1, Math.round((dataUrl.length * 0.75) / 1024)),
        },
      });
    } catch {
      trackChatEvent("chat_photo_rejected", {
        sessionId,
        channel: "bookingcom",
        unitId,
        errorCode: "decode_error",
      });
      setErrorText("Could not attach this photo. Try a JPEG or PNG image.");
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = input.trim();
    if ((!text && !pendingPhoto) || sending) return;

    setErrorText(null);
    setSending(true);
    const attached = pendingPhoto;
    setInput("");
    setPendingPhoto(null);

    const userMsg: BookingMessage = {
      id: `booking-guest-${Date.now()}`,
      sender: "guest",
      senderLabel: "You",
      text: text || "Sent a photo.",
      timestamp: nowBerlinHHMM(),
      imageUrl: attached?.dataUrl,
      imageAlt: attached?.name ?? "Guest photo",
    };

    const nextMessages = [...messages, userMsg];
    trackChatEvent("chat_message_sent", {
      sessionId,
      channel: "bookingcom",
      unitId,
      inputMethod: attached && text ? "text_photo" : attached ? "photo" : "text",
      messageChars: text.length,
      hasImage: Boolean(attached),
      turnIndex: nextMessages.filter((m) => m.sender === "guest").length,
    });
    setMessages(nextMessages);

    try {
      // Plain-text confirmation handling at Step 4 (Booking.com has no buttons)
      if (currentStepRef.current === 4 && text && !attached) {
        const confirmationIntent = parseBookingConfirmationReply(text);
        if (confirmationIntent === "confirm") {
          const confirmRes = await fetch("/api/live-cases", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "guest_confirm",
              caseKey: sessionId,
            }),
          });
          if (confirmRes.ok) {
            trackChatEvent("chat_resolution_confirmed", {
              sessionId,
              channel: "bookingcom",
              unitId,
            });
            const payload = (await confirmRes.json()) as {
              liveCase?: GuestSafeCasePayload | null;
            };
            if (payload.liveCase) {
              await syncFromLiveCase(payload.liveCase);
            }
            return;
          }
        } else if (confirmationIntent === "not_yet") {
          trackChatEvent("chat_resolution_not_yet", {
            sessionId,
            channel: "bookingcom",
            unitId,
          });
          await fetch("/api/live-cases", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "guest_not_yet",
              caseKey: sessionId,
            }),
          });
        }
      }

      // Build prior conversation history (matching /api/demo/chat RequestSchema)
      const historyPayload = messages
        .filter((m) => m.id !== "booking-welcome" && !m.isStatusSnapshot)
        .map((m) => ({
          id: m.id,
          role: m.sender === "guest" ? ("user" as const) : ("assistant" as const),
          text: m.text,
          ...(m.imageUrl ? { hasImage: true } : {}),
        }));

      const res = await fetch("/api/demo/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          intakeChannel: "bookingcom",
          messages: historyPayload,
          message: text,
          ...(attached ? { imageDataUrl: attached.dataUrl } : {}),
        }),
      });

      const data = (await res.json()) as {
        reply?: string;
        liveCase?: GuestSafeCasePayload | null;
        error?: string;
      };

      if (!res.ok) {
        trackChatEvent("chat_message_failed", {
          sessionId,
          channel: "bookingcom",
          unitId,
          statusCode: res.status,
          errorCode: "SEND_FAILED",
          hasImage: Boolean(attached),
        });
        setErrorText(data.error ?? "Message could not be sent.");
        return;
      }

      if (data.reply) {
        setMessages((prev) => [
          ...prev,
          {
            id: `booking-reply-${Date.now()}`,
            sender: "arbio",
            senderLabel: "Arbio",
            text: data.reply as string,
            timestamp: nowBerlinHHMM(),
          },
        ]);
      }

      if (data.liveCase) {
        await syncFromLiveCase(data.liveCase);
      }
    } catch {
      setErrorText("Network error. Please try again.");
    } finally {
      setSending(false);
    }
  };

  const handleNewChat = () => {
    const freshId = createGuestSessionId();
    router.push(`/booking/${freshId}?unit=${encodeURIComponent(unitId)}`);
  };

  const canSend = !sending && (input.trim().length > 0 || pendingPhoto !== null);

  return (
    <div className="flex min-h-dvh flex-col bg-bg text-[var(--booking-text)]">
      {/* Booking.com top navigation bar */}
      <header className="sticky top-0 z-10 bg-[var(--booking-header-bg)] text-[var(--booking-header-fg)] pt-[env(safe-area-inset-top)]">
        <div className="mx-auto grid h-14 w-full max-w-xl grid-cols-[44px_1fr_80px] items-center px-2">
          <Link
            href="/stays"
            aria-label="Back to apartments"
            className="inline-flex h-10 w-10 items-center justify-center rounded-full text-[var(--booking-header-fg)] transition-opacity hover:opacity-80"
          >
            <svg
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.25"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M15 18l-6-6 6-6" />
            </svg>
          </Link>

          <div className="min-w-0 text-center">
            <h1 className="truncate text-[16px] font-semibold leading-5 tracking-[-0.01em] text-[var(--booking-header-fg)]">
              {unitName}
            </h1>
            <p className="truncate text-[11px] leading-3.5 text-[var(--booking-header-fg)]/75">
              Booking.com
              {bookingRef ? ` · ${bookingRef}` : cityName ? ` · ${cityName}` : ""}
              {stayDates ? ` · ${stayDates}` : ""}
            </p>
          </div>

          <div className="flex items-center justify-end gap-0.5">
            <Link
              href="/company"
              aria-label="Open team inbox"
              title="Team inbox"
              className="inline-flex h-10 w-10 items-center justify-center rounded-full text-[var(--booking-header-fg)] transition-opacity hover:opacity-80"
            >
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                <path d="M3 3v5h5" />
                <path d="M12 7v5l3 2" />
              </svg>
            </Link>
            <button
              type="button"
              onClick={handleNewChat}
              aria-label="Start new chat"
              title="New chat"
              className="inline-flex h-10 w-10 items-center justify-center rounded-full text-[var(--booking-header-fg)] transition-opacity hover:opacity-80 cursor-pointer"
            >
              <svg
                width="22"
                height="22"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M12 5v14" />
                <path d="M5 12h14" />
              </svg>
            </button>
          </div>
        </div>
      </header>

      {/* Booking.com message thread */}
      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-3 px-4 py-4">
        {messages.map((msg) => {
          const isGuest = msg.sender === "guest";
          const showAuthor = !isGuest && msg.senderLabel !== "Arbio";
          return (
            <div
              key={msg.id}
              className={`flex flex-col gap-1 ${
                isGuest ? "items-end" : "items-start"
              }`}
            >
              {showAuthor ? (
                <span className="px-1 text-[11px] font-medium text-fg-muted">
                  {msg.senderLabel}
                </span>
              ) : null}

              <div
                className={[
                  "flex flex-col gap-2.5 rounded-[18px] text-[15px] leading-[1.45] text-[var(--booking-text)]",
                  msg.isStatusSnapshot
                    ? "w-full max-w-[88%] p-2.5"
                    : "max-w-[84%] px-4 py-3",
                  isGuest
                    ? "bg-[var(--booking-bubble-out)]"
                    : "bg-[var(--booking-bubble-in)]",
                ].join(" ")}
              >
                {msg.text ? (
                  <p className="whitespace-pre-line">{msg.text}</p>
                ) : null}

                {msg.imageUrl ? (
                  <div className="flex flex-col gap-1.5">
                    <button
                      type="button"
                      onClick={() => setLightboxUrl(msg.imageUrl ?? null)}
                      className="block w-full overflow-hidden rounded-[12px] bg-bg text-left cursor-pointer"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={msg.imageUrl}
                        alt={msg.imageAlt ?? "Chat image"}
                        className="block h-auto w-full"
                      />
                    </button>
                    {msg.imageCaption ? (
                      <span className="text-[11px] font-medium text-fg-subtle">
                        {msg.imageCaption}
                      </span>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>
          );
        })}

        {sending ? (
          <div className="flex items-start">
            <div
              aria-label="Typing"
              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--booking-bubble-in)] px-4 py-3.5"
            >
              <span
                className="booking-dot h-2 w-2 rounded-full bg-[var(--booking-dot)]"
                style={{ animationDelay: "0ms" }}
              />
              <span
                className="booking-dot h-2 w-2 rounded-full bg-[var(--booking-dot)]"
                style={{ animationDelay: "180ms" }}
              />
              <span
                className="booking-dot h-2 w-2 rounded-full bg-[var(--booking-dot)]"
                style={{ animationDelay: "360ms" }}
              />
            </div>
          </div>
        ) : null}

        <div ref={threadEndRef} />
      </main>

      {/* Booking.com pill composer */}
      <footer className="sticky bottom-0 bg-bg pb-[max(1rem,env(safe-area-inset-bottom))] pt-2">
        <form
          onSubmit={handleSend}
          className="mx-auto flex w-full max-w-xl flex-col gap-2 px-4"
        >
          {errorText ? (
            <p className="px-2 text-xs leading-4 text-[var(--status-urgent-fg)]">
              {errorText}
            </p>
          ) : null}

          {pendingPhoto ? (
            <div className="flex items-center justify-between gap-3 rounded-[16px] bg-[var(--booking-bubble-in)] px-3 py-2">
              <div className="flex min-w-0 items-center gap-2.5">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={pendingPhoto.dataUrl}
                  alt={pendingPhoto.name}
                  className="h-9 w-9 rounded-[10px] object-cover"
                />
                <span className="truncate text-xs leading-4 text-[var(--booking-text)]">
                  {pendingPhoto.name}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setPendingPhoto(null)}
                className="text-xs font-medium text-fg-subtle hover:text-fg cursor-pointer"
              >
                Remove
              </button>
            </div>
          ) : null}

          <div className="flex items-center gap-2 rounded-full border border-[var(--booking-input-border)] bg-bg py-1.5 pl-2.5 pr-1.5 transition-colors focus-within:border-[var(--booking-accent)]">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={handlePhotoPick}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={sending}
              aria-label="Attach photo"
              title="Attach photo"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--booking-placeholder)] transition-colors hover:bg-[var(--booking-bubble-in)] hover:text-[var(--booking-text)] disabled:opacity-40 cursor-pointer"
            >
              <svg
                width="19"
                height="19"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <rect x="3" y="5" width="18" height="14" rx="2" />
                <circle cx="8.5" cy="10.5" r="1.5" />
                <path d="M21 15l-5-5L5 21" />
              </svg>
            </button>

            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask anything..."
              disabled={sending}
              className="h-9 min-w-0 flex-1 bg-transparent text-[15px] leading-5 text-[var(--booking-text)] placeholder:text-[var(--booking-placeholder)] focus:outline-none"
            />

            <button
              type="submit"
              disabled={!canSend}
              aria-label="Send message"
              className={[
                "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors",
                canSend
                  ? "bg-[var(--booking-accent)] text-[var(--booking-header-fg)] hover:bg-[var(--booking-header-bg)] cursor-pointer"
                  : "bg-[var(--booking-send-idle-bg)] text-[var(--booking-send-idle-fg)] cursor-not-allowed",
              ].join(" ")}
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M12 19V5" />
                <path d="M5 12l7-7 7 7" />
              </svg>
            </button>
          </div>
        </form>
      </footer>

      {/* Lightbox for inspecting a status PNG */}
      {lightboxUrl ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Status image preview"
          onClick={() => setLightboxUrl(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-bg/95 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-w-2xl flex-col gap-3 rounded-[18px] border border-divider bg-bg p-4"
          >
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-medium text-fg-subtle">
                Status image
              </span>
              <button
                type="button"
                onClick={() => setLightboxUrl(null)}
                className="text-xs font-medium text-[var(--booking-accent)] hover:underline cursor-pointer"
              >
                Close
              </button>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={lightboxUrl}
              alt="Full size status image"
              className="max-h-[75vh] w-auto rounded-[12px] border border-divider bg-bg"
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}
