"use client";

import type {
  ChatAnalyticsEventInput,
  ChatChannel,
  ChatEventName,
} from "@/lib/chat-analytics";

const ENDPOINT = "/api/analytics/events";
const FLUSH_INTERVAL_MS = 2000;
const MAX_BATCH_SIZE = 10;
const MAX_QUEUE_SIZE = 100;

let queue: ChatAnalyticsEventInput[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let lifecycleBound = false;

function currentViewport(): { viewportWidth: number; isMobile: boolean } {
  if (typeof window === "undefined") {
    return { viewportWidth: 0, isMobile: false };
  }
  const width = Math.max(0, Math.round(window.innerWidth || 0));
  return {
    viewportWidth: width,
    isMobile: width > 0 && width < 768,
  };
}

function generateEventId(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
  } catch {
    // fallback below
  }
  return `evt-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

function flushWithBeacon(): void {
  if (queue.length === 0 || typeof navigator === "undefined") return;
  const batch = queue.splice(0, 50);
  const payload = JSON.stringify({ events: batch });
  try {
    if (typeof navigator.sendBeacon === "function") {
      const blob = new Blob([payload], { type: "application/json" });
      if (navigator.sendBeacon(ENDPOINT, blob)) {
        return;
      }
    }
  } catch {
    // fall through to keepalive fetch
  }
  try {
    void fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: payload,
      keepalive: true,
    }).catch(() => {});
  } catch {
    // ignore
  }
}

export function flushChatAnalytics(): void {
  if (flushTimer !== null) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (queue.length === 0 || typeof fetch === "undefined") return;
  const batch = queue.splice(0, 50);
  try {
    void fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ events: batch }),
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Analytics must never interrupt chat UX.
  }
}

function bindPageLifecycle(): void {
  if (lifecycleBound || typeof window === "undefined") return;
  lifecycleBound = true;
  window.addEventListener("pagehide", () => flushWithBeacon());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      flushWithBeacon();
    }
  });
}

/**
 * Queues a client-side chat usability event for batched delivery to
 * `/api/analytics/events` (which forwards to ClickHouse).
 */
export function trackChatEvent(
  eventName: ChatEventName,
  fields: Omit<ChatAnalyticsEventInput, "eventName" | "eventId" | "eventTime"> & {
    channel?: ChatChannel;
  }
): void {
  if (typeof window === "undefined") return;
  bindPageLifecycle();

  const viewport = currentViewport();
  const event: ChatAnalyticsEventInput = {
    eventId: generateEventId(),
    eventTime: new Date().toISOString(),
    eventName,
    viewportWidth: viewport.viewportWidth,
    isMobile: viewport.isMobile,
    ...fields,
  };

  if (queue.length >= MAX_QUEUE_SIZE) {
    queue.shift();
  }
  queue.push(event);

  if (queue.length >= MAX_BATCH_SIZE) {
    flushChatAnalytics();
    return;
  }

  if (flushTimer === null) {
    flushTimer = setTimeout(() => {
      flushChatAnalytics();
    }, FLUSH_INTERVAL_MS);
  }
}
