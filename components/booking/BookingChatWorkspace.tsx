"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChannelBadge } from "@/components/ui";
import { createGuestSessionId } from "@/components/demo/guest-session-id";
import {
  toGuestStatusView,
  type GuestViewCaseInput,
} from "@/lib/guest-status-view";
import {
  bookingStatusFingerprint,
  buildBookingStatusText,
  parseBookingConfirmationReply,
} from "@/lib/booking-status";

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
    return () => {
      for (const url of createdBlobUrlsRef.current) {
        URL.revokeObjectURL(url);
      }
    };
  }, []);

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
        text: buildBookingStatusText(view),
        timestamp: nowBerlinHHMM(),
        imageUrl: frozenUrl,
        imageAlt: `Stay status update: ${view.badge.text} — ${view.headline}`,
        imageCaption: `STEP ${view.step}/5`,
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
    } catch {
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
            const payload = (await confirmRes.json()) as {
              liveCase?: GuestSafeCasePayload | null;
            };
            if (payload.liveCase) {
              await syncFromLiveCase(payload.liveCase);
            }
            return;
          }
        } else if (confirmationIntent === "not_yet") {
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

  return (
    <div className="flex min-h-dvh flex-col bg-bg text-fg">
      {/* Top Booking.com-style channel bar */}
      <header className="sticky top-0 z-10 border-b border-divider bg-bg pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex w-full max-w-2xl items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0 flex flex-col gap-0.5">
            <div className="flex items-center gap-2">
              <ChannelBadge channel="bookingcom" />
              {bookingRef ? (
                <span className="truncate font-mono text-label-s uppercase text-fg-muted">
                  REF {bookingRef}
                </span>
              ) : null}
            </div>
            <h1 className="truncate font-display text-h3 font-normal text-fg">
              {unitName}
            </h1>
            <p className="truncate text-xs leading-4 text-fg-subtle">
              {cityName}
              {stayDates ? ` · ${stayDates}` : ""}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <Link
              href="/company"
              className="inline-flex min-h-9 items-center rounded-[var(--radius-lg)] border border-divider bg-bg px-2.5 font-mono text-label-s uppercase text-fg-subtle transition-colors hover:bg-bg-tint hover:text-fg"
            >
              TEAM INBOX
            </Link>
            <button
              type="button"
              onClick={handleNewChat}
              className="inline-flex min-h-9 items-center rounded-[var(--radius-lg)] bg-bg-raised px-2.5 font-mono text-label-s uppercase text-fg transition-colors hover:bg-bg-soft cursor-pointer"
            >
              NEW CHAT
            </button>
          </div>
        </div>

        {/* Channel limitation notice */}
        <div className="border-t border-divider bg-bg-secondary">
          <div className="mx-auto flex w-full max-w-2xl items-center justify-between gap-2 px-4 py-1.5">
            <span className="font-mono text-label-s uppercase text-fg-muted">
              TEXT AND IMAGES
            </span>
            <span className="text-xs leading-4 text-fg-subtle">
              Status updates arrive as text and static PNG cards
            </span>
          </div>
        </div>
      </header>

      {/* Plain message thread */}
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-3 px-4 py-5">
        {messages.map((msg) => {
          const isGuest = msg.sender === "guest";
          return (
            <div
              key={msg.id}
              className={`flex flex-col gap-1 ${
                isGuest ? "items-end" : "items-start"
              }`}
            >
              <div className="flex items-center gap-2 px-1">
                <span className="font-mono text-label-s uppercase text-fg-muted">
                  {msg.senderLabel}
                </span>
                <span className="font-mono text-label-s uppercase tabular-nums text-fg-muted">
                  {msg.timestamp}
                </span>
              </div>

              <div
                className={[
                  "flex max-w-[88%] flex-col gap-2.5 rounded-[var(--radius-xl)] px-3.5 py-2.5 text-sm leading-5 sm:max-w-[78%]",
                  isGuest
                    ? "bg-inverse text-fg-inverse"
                    : "border border-divider bg-bg-raised text-fg",
                ].join(" ")}
              >
                <p className="whitespace-pre-line">{msg.text}</p>

                {msg.imageUrl ? (
                  <div className="flex flex-col gap-1.5">
                    <button
                      type="button"
                      onClick={() => setLightboxUrl(msg.imageUrl ?? null)}
                      className="overflow-hidden rounded-[var(--radius-lg)] border border-divider bg-bg text-left cursor-pointer"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={msg.imageUrl}
                        alt={msg.imageAlt ?? "Chat image"}
                        className="block h-auto w-full max-w-[360px]"
                      />
                    </button>
                    {msg.imageCaption ? (
                      <span
                        className={`font-mono text-label-s uppercase ${
                          isGuest ? "text-fg-inverse/70" : "text-fg-muted"
                        }`}
                      >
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
          <div className="flex items-center gap-2 px-1 font-mono text-label-s uppercase text-fg-muted">
            REPLYING...
          </div>
        ) : null}

        <div ref={threadEndRef} />
      </main>

      {/* Plain Booking.com composer: text + optional photo only */}
      <footer className="sticky bottom-0 border-t border-divider bg-bg pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <form
          onSubmit={handleSend}
          className="mx-auto flex w-full max-w-2xl flex-col gap-2 px-4 pt-3"
        >
          {errorText ? (
            <p className="text-xs leading-4 text-[var(--status-urgent-fg)]">
              {errorText}
            </p>
          ) : null}

          {pendingPhoto ? (
            <div className="flex items-center justify-between gap-3 rounded-[var(--radius-lg)] border border-divider bg-bg-raised px-3 py-2">
              <div className="flex min-w-0 items-center gap-2.5">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={pendingPhoto.dataUrl}
                  alt={pendingPhoto.name}
                  className="h-9 w-9 rounded-[var(--radius-md)] object-cover"
                />
                <span className="truncate text-xs leading-4 text-fg">
                  {pendingPhoto.name}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setPendingPhoto(null)}
                className="font-mono text-label-s uppercase text-fg-muted hover:text-fg cursor-pointer"
              >
                REMOVE
              </button>
            </div>
          ) : null}

          <div className="flex items-end gap-2">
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
              className="inline-flex h-11 shrink-0 items-center justify-center rounded-[var(--radius-lg)] border border-divider bg-bg px-3 font-mono text-label-s uppercase text-fg transition-colors hover:bg-bg-tint disabled:opacity-50 cursor-pointer"
            >
              PHOTO
            </button>

            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Write a message on Booking.com..."
              disabled={sending}
              className="h-11 min-w-0 flex-1 rounded-[var(--radius-lg)] border border-divider bg-bg px-3.5 text-sm leading-5 text-fg placeholder:text-fg-muted focus:border-[var(--divider-strong)] focus:outline-none"
            />

            <button
              type="submit"
              disabled={sending || (!input.trim() && !pendingPhoto)}
              className="inline-flex h-11 shrink-0 items-center justify-center rounded-[var(--radius-lg)] bg-inverse px-4 font-mono text-label-m uppercase text-fg-inverse transition-colors hover:bg-[var(--color-dark-80)] disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
            >
              SEND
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
            className="flex max-w-2xl flex-col gap-3 rounded-card border border-divider bg-bg-raised p-4"
          >
            <div className="flex items-center justify-between gap-3">
              <span className="font-mono text-label-s uppercase text-fg-muted">
                STATUS IMAGE
              </span>
              <button
                type="button"
                onClick={() => setLightboxUrl(null)}
                className="font-mono text-label-s uppercase text-fg hover:text-fg-subtle cursor-pointer"
              >
                CLOSE
              </button>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={lightboxUrl}
              alt="Full size status image"
              className="max-h-[75vh] w-auto rounded-[var(--radius-lg)] border border-divider bg-bg"
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}
