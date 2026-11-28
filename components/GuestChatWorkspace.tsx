"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import type {
  ConversationMessage,
  GuestCaseBundle,
  UpcomingGuestMessage,
} from "@/lib/data";
import type { AutoReplyObject, CaseInterpretation } from "@/lib/schemas";
import {
  activateParallelPlan,
  clearCaseStore,
  confirmGuestResolution,
  dispatchOperationalEvent,
  markInterpretationPending,
  markInterpretationUnavailable,
  recordCaseInterpretation,
  recordHandoverEvent,
  useCaseStore,
} from "@/lib/case-store";
import {
  createPatternBlueprint,
  type GuestProgressState,
  type OperationalEvent,
} from "@/lib/playbooks";
import {
  Badge,
  Button,
  ChannelBadge,
  Field,
  GUEST_ROADMAP_STEPS,
  Message,
  SuggestionChip,
} from "@/components/ui";
import { GuestProgressCard } from "@/components/GuestProgressCard";

type FeedItem =
  | {
      kind: "message";
      id: string;
      message: ConversationMessage;
    }
  | {
      kind: "handover_divider";
      id: string;
      timeIso: string;
      label: string;
    }
  | {
      kind: "roadmap_card";
      id: string;
    };

export interface GuestChatWorkspaceProps {
  bundle: GuestCaseBundle;
}

const WEEKDAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
const MONTHS = [
  "JAN",
  "FEB",
  "MAR",
  "APR",
  "MAY",
  "JUN",
  "JUL",
  "AUG",
  "SEP",
  "OCT",
  "NOV",
  "DEC",
];

function parseIsoParts(iso: string) {
  const match = iso.match(
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::\d{2})?([+-]\d{2}:\d{2}|Z)?/
  );
  if (!match) {
    return {
      dateKey: iso.slice(0, 10),
      time: "08:00",
      dayLabel: iso.slice(0, 10),
      clockLabel: iso,
    };
  }
  const [, y, m, d, hh, mm] = match;
  const dt = new Date(Number(y), Number(m) - 1, Number(d));
  const wd = WEEKDAYS[dt.getDay()];
  const mon = MONTHS[Number(m) - 1] ?? m;
  return {
    dateKey: `${y}-${m}-${d}`,
    time: `${hh}:${mm}`,
    dayLabel: `${wd} ${d} ${mon} ${y}`,
    clockLabel: `${wd} ${d} ${mon} ${y} · ${hh}:${mm}`,
  };
}

function addMinutesIso(iso: string, minutes: number): string {
  const match = iso.match(
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})([+-]\d{2}:\d{2}|Z)?$/
  );
  if (!match) return iso;
  const [, y, m, d, hh, mm, ss, tz] = match;
  const base = Date.UTC(
    Number(y),
    Number(m) - 1,
    Number(d),
    Number(hh),
    Number(mm) + minutes,
    Number(ss)
  );
  const next = new Date(base);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${next.getUTCFullYear()}-${pad(next.getUTCMonth() + 1)}-${pad(
    next.getUTCDate()
  )}T${pad(next.getUTCHours())}:${pad(next.getUTCMinutes())}:${pad(
    next.getUTCSeconds()
  )}${tz ?? "+01:00"}`;
}

function formatStayDates(arrival: string, departure: string): string {
  const fmt = (ymd: string) => {
    const [, m, d] = ymd.split("-");
    const mon = MONTHS[Number(m) - 1] ?? m;
    return `${d} ${mon.charAt(0)}${mon.slice(1).toLowerCase()}`;
  };
  return `${fmt(arrival)} – ${fmt(departure)}`;
}

/** Sender for team messages from /company. No internal team names for guests. */
const TEAM_SENDER = "Arbio team";

/** Abort a hanging background interpretation so the case does not stay pending. */
const INTERPRET_TIMEOUT_MS = 45_000;

function mapSenderAndVariant(msg: ConversationMessage): {
  variant: "guest" | "ai" | "team";
  sender: string;
} {
  if (msg.sentBy === null) {
    return { variant: "guest", sender: "You" };
  }
  if (msg.sentBy === TEAM_SENDER) {
    return { variant: "team", sender: TEAM_SENDER };
  }
  if (
    msg.isAutomation ||
    msg.sentBy === "Auto-reply" ||
    msg.sentBy.toLowerCase().includes("automatic")
  ) {
    return { variant: "ai", sender: "Arbio Assistant" };
  }
  const firstName = msg.sentBy.trim().split(/\s+/)[0] || "Team";
  return { variant: "team", sender: `${firstName} · Arbio team` };
}

function buildInitialFeed(messages: ConversationMessage[]): FeedItem[] {
  return messages.map((message) => ({
    kind: "message",
    id: message.id,
    message,
  }));
}

export function GuestChatWorkspace({ bundle }: GuestChatWorkspaceProps) {
  const storedCase = useCaseStore(bundle.caseId);

  const blueprint = useMemo(
    () =>
      createPatternBlueprint(
        bundle.caseId,
        bundle.title,
        bundle.whatIsGoingOn,
        bundle.reservation.guest.firstName,
        bundle.unit.profile.name
      ),
    [bundle]
  );

  const [clockIso, setClockIso] = useState(bundle.startClockIso);
  const [feed, setFeed] = useState<FeedItem[]>(() => {
    const base = buildInitialFeed(bundle.initialMessages);
    if (storedCase.planActivated && storedCase.progress) {
      return [
        ...base,
        {
          kind: "handover_divider",
          id: "restored-handover",
          timeIso: storedCase.handover?.time ?? bundle.startClockIso,
          label: `Handed to team · ${parseIsoParts(storedCase.handover?.time ?? bundle.startClockIso).time}`,
        },
        {
          kind: "message",
          id: "restored-lena",
          message: {
            id: "restored-lena",
            conversationId: bundle.reservation.resourceId,
            body: blueprint.humanIntroMessage,
            isIncoming: false,
            isSeen: true,
            status: "sent",
            communicationType: bundle.reservation.channelName,
            isAutomation: false,
            date: storedCase.handover?.time ?? bundle.startClockIso,
            sentBy: "Lena Hartmann",
          },
        },
        { kind: "roadmap_card", id: "restored-roadmap" },
        // Team messages from /company (approvedGuestMessages) are added by
        // the effect below, the single path that also prevents duplicates.
      ];
    }
    return base;
  });
  const [remainingChips, setRemainingChips] = useState<UpcomingGuestMessage[]>(
    bundle.upcomingGuestMessages
  );
  const [draft, setDraft] = useState("");
  const [isPending, setIsPending] = useState(false);
  const [typingLabel, setTypingLabel] = useState<"ai" | "human">("ai");
  const [error, setError] = useState<string | null>(null);
  const [handedOver, setHandedOver] = useState(
    Boolean(storedCase.handover || storedCase.planActivated)
  );
  const [reportedTime, setReportedTime] = useState<string>(() => {
    const firstGuest = bundle.initialMessages.find(
      (m) => m.sentBy === null && m.date.startsWith("2026-11-28")
    );
    return firstGuest ? parseIsoParts(firstGuest.date).time : "08:00";
  });
  const [roadmapExpanded, setRoadmapExpanded] = useState(false);

  const listEndRef = useRef<HTMLDivElement | null>(null);

  // Team messages sent or approved in /company (predefined mode) live in
  // lib/case-store. Append each one to the chat once, keyed by its store id,
  // on mount and whenever the store changes.
  useEffect(() => {
    const approved = storedCase.approvedGuestMessages;
    if (approved.length === 0) return;
    setFeed((prev) => {
      const ids = new Set(prev.map((item) => item.id));
      const missing = approved.filter((m) => !ids.has(m.id));
      if (missing.length === 0) return prev;
      return [
        ...prev,
        ...missing.map((m) => ({
          kind: "message" as const,
          id: m.id,
          message: {
            id: m.id,
            conversationId: bundle.reservation.resourceId,
            body: m.text,
            isIncoming: false,
            isSeen: true,
            status: "sent",
            communicationType: bundle.reservation.channelName,
            isAutomation: false,
            date: /^\d{2}:\d{2}$/.test(m.time)
              ? `2026-11-28T${m.time}:00+01:00`
              : bundle.startClockIso,
            sentBy: TEAM_SENDER,
          },
        })),
      ];
    });
  }, [
    storedCase.approvedGuestMessages,
    bundle.reservation.resourceId,
    bundle.reservation.channelName,
    bundle.startClockIso,
  ]);

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [feed.length, isPending, storedCase.progress?.updateCount]);

  function getHistoryMessages(items: FeedItem[]): ConversationMessage[] {
    return items
      .filter(
        (item): item is Extract<FeedItem, { kind: "message" }> =>
          item.kind === "message"
      )
      .map((item) => item.message);
  }

  async function triggerHumanTakeoverAndPlan(
    handoverTimeIso: string,
    fullHistory: ConversationMessage[]
  ) {
    // Human (Lena) steps in, cannot fix boiler remotely, and activates parallel company plan
    setTypingLabel("human");
    setIsPending(true);
    await new Promise((resolve) => setTimeout(resolve, 900));

    const humanTimeIso = addMinutesIso(handoverTimeIso, 2);
    const humanTimeShort = parseIsoParts(humanTimeIso).time;
    setClockIso(humanTimeIso);

    const lenaMsg: ConversationMessage = {
      id: `team-lena-${Date.now()}`,
      conversationId: bundle.reservation.resourceId,
      body: blueprint.humanIntroMessage,
      isIncoming: false,
      isSeen: true,
      status: "sent",
      communicationType: bundle.reservation.channelName,
      isAutomation: false,
      date: humanTimeIso,
      sentBy: "Lena Hartmann",
    };

    const initialProgress: GuestProgressState = {
      ...blueprint.initialProgress,
      reportedTime,
      causeFoundTime: `TODAY ${humanTimeShort}`,
      lastUpdatedAt: humanTimeShort,
    };

    activateParallelPlan(
      bundle.caseId,
      blueprint.initialTickets,
      initialProgress
    );

    setFeed((prev) => [
      ...prev,
      { kind: "message", id: lenaMsg.id, message: lenaMsg },
      { kind: "roadmap_card", id: `roadmap-${Date.now()}` },
    ]);

    setIsPending(false);

    // Run /api/interpret in the background for the company view. Status is
    // shared through lib/case-store: if /company already started or finished
    // a request for this case, markInterpretationPending returns false and no
    // second call is made. Every started request ends in
    // recordCaseInterpretation or markInterpretationUnavailable (including
    // unavailable responses, errors and the timeout abort).
    void runBackgroundInterpretation([...fullHistory, lenaMsg]);
  }

  async function runBackgroundInterpretation(history: ConversationMessage[]) {
    const caseId = bundle.caseId;
    if (!markInterpretationPending(caseId)) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), INTERPRET_TIMEOUT_MS);
    try {
      const res = await fetch("/api/interpret", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({ caseId, messages: history }),
      });
      const raw: unknown = res.ok ? await res.json() : null;
      // Record only a real interpretation for this case. An unavailable
      // response (`available: false`, e.g. no model key for this case) marks
      // the case unavailable; the company view shows its neutral state. The
      // S01 fixture is never stored for another case.
      const result =
        raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
      const usable =
        result !== null &&
        result.available !== false &&
        result.source !== "unavailable" &&
        Boolean(result.interpretation) &&
        typeof result.interpretation === "object" &&
        (typeof result.caseId !== "string" || result.caseId === caseId);
      const source = result?.source === "gemini" ? "gemini" : "fixture";
      if (!usable || (source === "fixture" && caseId !== "S01")) {
        markInterpretationUnavailable(caseId);
        return;
      }
      recordCaseInterpretation(
        caseId,
        result.interpretation as CaseInterpretation,
        source
      );
    } catch (err) {
      console.warn("[guest-view] Background /api/interpret failed:", err);
      markInterpretationUnavailable(caseId);
    } finally {
      clearTimeout(timeout);
    }
  }

  async function sendGuestMessage(
    text: string,
    targetTimeIso: string,
    chipId?: string
  ) {
    const trimmed = text.trim();
    if (!trimmed || isPending) return;

    setError(null);
    setClockIso(targetTimeIso);

    if (chipId) {
      setRemainingChips((prev) => prev.filter((c) => c.id !== chipId));
    } else {
      setDraft("");
    }

    const guestMsg: ConversationMessage = {
      id: `guest-${Date.now()}`,
      conversationId: bundle.reservation.resourceId,
      body: trimmed,
      isIncoming: true,
      isSeen: true,
      status: "sent",
      communicationType: bundle.reservation.channelName,
      isAutomation: false,
      date: targetTimeIso,
      sentBy: null,
    };

    const priorHistory = getHistoryMessages(feed);
    const updatedHistory = [...priorHistory, guestMsg];

    if (
      !bundle.initialMessages.some(
        (m) => m.sentBy === null && m.date.startsWith("2026-11-28")
      ) &&
      priorHistory.filter(
        (m) => m.sentBy === null && m.date.startsWith("2026-11-28")
      ).length === 0
    ) {
      setReportedTime(parseIsoParts(targetTimeIso).time);
    }

    setFeed((prev) => [
      ...prev,
      { kind: "message", id: guestMsg.id, message: guestMsg },
    ]);

    // Once handed over, AI assistant stays silent
    if (handedOver) {
      try {
        await fetch("/api/auto-reply", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            caseId: bundle.caseId,
            messages: priorHistory,
            newMessage: trimmed,
            alreadyHandedOver: true,
          }),
        });
      } catch {
        // Silent after handover
      }
      return;
    }

    setTypingLabel("ai");
    setIsPending(true);
    const startedAt = Date.now();
    const minDelayMs = 750;

    try {
      const res = await fetch("/api/auto-reply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caseId: bundle.caseId,
          messages: priorHistory,
          newMessage: trimmed,
          alreadyHandedOver: false,
        }),
      });

      if (!res.ok) {
        throw new Error(`Auto-reply failed with status ${res.status}`);
      }

      const data = (await res.json()) as AutoReplyObject;

      const elapsed = Date.now() - startedAt;
      if (elapsed < minDelayMs) {
        await new Promise((resolve) =>
          setTimeout(resolve, minDelayMs - elapsed)
        );
      }

      const replyTimeIso = addMinutesIso(targetTimeIso, 1);
      setClockIso(replyTimeIso);
      const replyTimeShort = parseIsoParts(replyTimeIso).time;

      const nextItems: FeedItem[] = [];
      let fullHistoryAfterReply = updatedHistory;

      if (data.reply && data.reply.trim().length > 0) {
        const aiMsg: ConversationMessage = {
          id: `auto-${Date.now()}`,
          conversationId: bundle.reservation.resourceId,
          body: data.reply.trim(),
          isIncoming: false,
          isSeen: true,
          status: "sent",
          communicationType: bundle.reservation.channelName,
          isAutomation: true,
          date: replyTimeIso,
          sentBy: "Auto-reply",
        };
        nextItems.push({ kind: "message", id: aiMsg.id, message: aiMsg });
        fullHistoryAfterReply = [...updatedHistory, aiMsg];
      }

      if (data.handover && !handedOver) {
        setHandedOver(true);

        nextItems.push({
          kind: "handover_divider",
          id: `handover-div-${Date.now()}`,
          timeIso: replyTimeIso,
          label: `Handed to team · ${replyTimeShort}`,
        });

        recordHandoverEvent({
          caseId: bundle.caseId,
          time: replyTimeIso,
          reason: data.handoverReason,
          sources: data.sources,
          lastGuestMessage: trimmed,
        });

        setFeed((prev) => [...prev, ...nextItems]);
        setIsPending(false);

        // Human steps in right after escalation and launches parallel plan + Progress Card
        await triggerHumanTakeoverAndPlan(replyTimeIso, fullHistoryAfterReply);
        return;
      }

      if (nextItems.length > 0) {
        setFeed((prev) => [...prev, ...nextItems]);
      }
      setIsPending(false);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not send message. Please try again."
      );
      setIsPending(false);
    }
  }

  function handleTriggerOperationalEvent(ev: OperationalEvent) {
    if (!storedCase.planActivated || isPending) return;
    setClockIso(ev.at);
    dispatchOperationalEvent(bundle.caseId, ev);

    if (ev.teamMessage) {
      const teamMsg: ConversationMessage = {
        id: `op-msg-${ev.id}`,
        conversationId: bundle.reservation.resourceId,
        body: ev.teamMessage,
        isIncoming: false,
        isSeen: true,
        status: "sent",
        communicationType: bundle.reservation.channelName,
        isAutomation: false,
        date: ev.at,
        sentBy: "Lena Hartmann",
      };
      setFeed((prev) => [
        ...prev,
        { kind: "message", id: teamMsg.id, message: teamMsg },
      ]);
    }
  }

  function handleConfirmResolved() {
    const nextIso = addMinutesIso(clockIso, 1);
    const nextShort = parseIsoParts(nextIso).time;
    setClockIso(nextIso);
    confirmGuestResolution(bundle.caseId, nextShort);

    const confirmMsg: ConversationMessage = {
      id: `guest-confirm-${Date.now()}`,
      conversationId: bundle.reservation.resourceId,
      body: "Confirmed, everything is fine now. Thank you for taking care of this.",
      isIncoming: true,
      isSeen: true,
      status: "sent",
      communicationType: bundle.reservation.channelName,
      isAutomation: false,
      date: nextIso,
      sentBy: null,
    };

    setFeed((prev) => [
      ...prev,
      { kind: "message", id: confirmMsg.id, message: confirmMsg },
    ]);
  }

  function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!draft.trim() || isPending) return;
    const nextTime = addMinutesIso(clockIso, 1);
    void sendGuestMessage(draft, nextTime);
  }

  function handleComposerKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (draft.trim() && !isPending) {
        const nextTime = addMinutesIso(clockIso, 1);
        void sendGuestMessage(draft, nextTime);
      }
    }
  }

  function handleReset() {
    clearCaseStore(bundle.caseId);
    setClockIso(bundle.startClockIso);
    setFeed(buildInitialFeed(bundle.initialMessages));
    setRemainingChips(bundle.upcomingGuestMessages);
    setDraft("");
    setIsPending(false);
    setError(null);
    setHandedOver(false);
    setRoadmapExpanded(false);
    const firstGuest = bundle.initialMessages.find(
      (m) => m.sentBy === null && m.date.startsWith("2026-11-28")
    );
    setReportedTime(
      firstGuest ? parseIsoParts(firstGuest.date).time : "08:00"
    );
  }

  function handleStartEmpty() {
    clearCaseStore(bundle.caseId);
    setClockIso("2026-11-28T07:45:00+01:00");
    setFeed([]);
    setRemainingChips(bundle.allGuestMessagesFromEmpty);
    setDraft("");
    setIsPending(false);
    setError(null);
    setHandedOver(false);
    setRoadmapExpanded(false);
    setReportedTime("07:45");
  }

  const clockParts = parseIsoParts(clockIso);
  const activeProgress = storedCase.progress;
  const activeStepTitle = activeProgress
    ? GUEST_ROADMAP_STEPS[activeProgress.currentStep] ?? "Cause found"
    : "Cause found";
  const remainingOpEvents = blueprint.operationalEvents.filter(
    (ev) => !storedCase.appliedEventIds.includes(ev.id)
  );
  const doneTicketsCount = storedCase.tickets.filter(
    (t) => t.status === "done"
  ).length;

  return (
    <main className="mx-auto flex w-full max-w-[1440px] flex-1 items-start justify-center px-6 py-6">
      <div className="grid grid-cols-1 lg:grid-cols-[390px_320px] xl:grid-cols-[320px_390px_320px] gap-6 items-start">
        {/* Symmetric left spacer on xl screens so the 390px phone stays centred */}
        <div className="hidden xl:block" aria-hidden="true" />

        {/* CENTRED PHONE FRAME (390 x 844) */}
        <section
          aria-label="Guest chat"
          className="flex h-[844px] w-[390px] flex-col overflow-hidden rounded-[var(--radius-3xl)] border border-[var(--divider-subtle)] bg-[var(--bg-default)]"
        >
          {/* 1. Phone Header */}
          <div className="shrink-0 border-b border-[var(--divider-subtle)] bg-[var(--bg-default)] px-5 py-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h1 className="font-display text-h3 font-normal text-[var(--text-default)] truncate">
                  {bundle.unit.profile.name}
                </h1>
                <p className="text-xs leading-4 tabular-nums text-[var(--text-muted)] mt-1">
                  {formatStayDates(
                    bundle.reservation.arrivalDate,
                    bundle.reservation.departureDate
                  )}{" "}
                  · {bundle.reservation.guest.fullName}
                </p>
              </div>
              <ChannelBadge channel={bundle.reservation.channelName} />
            </div>
          </div>

          {/* Pinned Compact Roadmap Strip (live synced with background tickets) */}
          {activeProgress ? (
            <div className="shrink-0 border-b border-[var(--divider-subtle)] bg-[var(--bg-secondary)]">
              <button
                type="button"
                onClick={() => setRoadmapExpanded((prev) => !prev)}
                aria-expanded={roadmapExpanded}
                className="flex w-full items-center justify-between gap-2 px-5 py-2.5 text-left cursor-pointer hover:bg-[var(--bg-tint)] transition-colors duration-[var(--duration)] ease-[var(--ease)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--divider-strong)]"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    aria-hidden="true"
                    className={[
                      "h-2.5 w-2.5 rounded-full shrink-0",
                      activeProgress.currentStep === 4
                        ? "bg-[var(--bg-inverse)]"
                        : "bg-[var(--bg-highlight)] border border-[var(--text-default)]",
                    ].join(" ")}
                  />
                  <span className="text-xs leading-4 font-medium text-[var(--text-default)] truncate">
                    {activeStepTitle}
                  </span>
                  <span className="font-mono text-label-s uppercase text-[var(--text-muted)] shrink-0">
                    · STEP {Math.min(activeProgress.currentStep + 1, 5)}/5
                  </span>
                </div>
                <span className="font-mono text-label-s uppercase text-[var(--text-subtle)] shrink-0">
                  {roadmapExpanded ? "HIDE" : "DETAILS"}
                </span>
              </button>

              {roadmapExpanded ? (
                <div className="border-t border-[var(--divider-subtle)] bg-[var(--bg-default)] px-4 py-3 max-h-[520px] overflow-y-auto">
                  <GuestProgressCard
                    progress={activeProgress}
                    onConfirmResolved={handleConfirmResolved}
                    compact
                  />
                </div>
              ) : null}
            </div>
          ) : null}

          {/* 2. Scrollable Message List */}
          <div
            role="log"
            aria-live="polite"
            aria-label="Conversation messages"
            className="flex-1 overflow-y-auto px-4 py-4 flex flex-col gap-3"
          >
            {feed.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center text-center px-6">
                <span className="font-mono text-label-m uppercase text-[var(--text-muted)]">
                  NO MESSAGES YET
                </span>
                <p className="text-sm leading-[21px] text-[var(--text-subtle)] mt-2">
                  Send a message below or pick a scripted guest message from the
                  Simulation panel.
                </p>
              </div>
            ) : (
              feed.map((item, index) => {
                if (item.kind === "handover_divider") {
                  return (
                    <div
                      key={item.id}
                      className="my-2 flex items-center gap-3"
                    >
                      <span
                        aria-hidden="true"
                        className="h-px flex-1 bg-[var(--divider-subtle)]"
                      />
                      <span className="font-mono text-label-s uppercase tabular-nums text-[var(--text-subtle)] text-center">
                        {item.label}
                      </span>
                      <span
                        aria-hidden="true"
                        className="h-px flex-1 bg-[var(--divider-subtle)]"
                      />
                    </div>
                  );
                }

                if (item.kind === "roadmap_card" && activeProgress) {
                  return (
                    <div key={item.id} className="my-1">
                      <GuestProgressCard
                        progress={activeProgress}
                        onConfirmResolved={handleConfirmResolved}
                      />
                    </div>
                  );
                }

                if (item.kind !== "message") return null;

                const parts = parseIsoParts(item.message.date);
                let prevDateKey: string | null = null;
                for (let j = index - 1; j >= 0; j--) {
                  const prev = feed[j];
                  if (prev.kind === "message") {
                    prevDateKey = parseIsoParts(prev.message.date).dateKey;
                    break;
                  }
                }
                const showDayDivider = parts.dateKey !== prevDateKey;
                const { variant, sender } = mapSenderAndVariant(item.message);

                return (
                  <div key={item.id} className="flex flex-col gap-3">
                    {showDayDivider ? (
                      <div className="my-1 flex items-center gap-3">
                        <span
                          aria-hidden="true"
                          className="h-px flex-1 bg-[var(--divider-subtle)]"
                        />
                        <span className="font-mono text-label-s uppercase tabular-nums text-[var(--text-muted)]">
                          {parts.dayLabel}
                        </span>
                        <span
                          aria-hidden="true"
                          className="h-px flex-1 bg-[var(--divider-subtle)]"
                        />
                      </div>
                    ) : null}

                    <Message
                      variant={variant}
                      body={item.message.body}
                      sender={sender}
                      time={parts.time}
                    />
                  </div>
                );
              })
            )}

            {/* Natural Typing Indicator (AI or Lena human takeover) */}
            {isPending ? (
              <div
                aria-label={
                  typingLabel === "human"
                    ? "Lena is typing"
                    : "Arbio Assistant is typing"
                }
                className="flex flex-col items-start gap-1"
              >
                <div className="flex items-center gap-1.5 px-0.5">
                  <span className="font-mono text-label-s uppercase text-[var(--text-subtle)]">
                    {typingLabel === "human"
                      ? "Lena · Arbio team"
                      : "Arbio Assistant"}
                  </span>
                  {typingLabel === "ai" ? (
                    <Badge variant="neutral">AUTO</Badge>
                  ) : null}
                </div>
                <div className="inline-flex items-center gap-1.5 rounded-xl rounded-bl-[var(--radius-md)] border border-[var(--divider-subtle)] bg-[var(--bg-default)] px-4 py-3">
                  <span className="h-1.5 w-1.5 rounded-full bg-[var(--text-muted)] animate-pulse" />
                  <span className="h-1.5 w-1.5 rounded-full bg-[var(--text-muted)] animate-pulse [animation-delay:150ms]" />
                  <span className="h-1.5 w-1.5 rounded-full bg-[var(--text-muted)] animate-pulse [animation-delay:300ms]" />
                </div>
              </div>
            ) : null}

            {/* Inline Error State */}
            {error ? (
              <div
                role="alert"
                className="rounded-xl bg-[var(--status-urgent-bg)] px-3 py-2 text-xs leading-4 text-[var(--status-urgent-fg)]"
              >
                {error}
              </div>
            ) : null}

            <div ref={listEndRef} />
          </div>

          {/* 3. Composer */}
          <form
            onSubmit={handleFormSubmit}
            className="shrink-0 border-t border-[var(--divider-subtle)] bg-[var(--bg-default)] px-4 py-3 flex items-end gap-2"
          >
            <Field
              id="guest-message-input"
              label="Message to Arbio"
              srOnlyLabel
              rows={1}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={handleComposerKeyDown}
              placeholder={
                isPending ? "Waiting for reply..." : "Write a message..."
              }
              disabled={isPending}
            />
            <Button
              type="submit"
              variant="primary"
              size="md"
              disabled={isPending || !draft.trim()}
            >
              Send
            </Button>
          </form>
        </section>

        {/* SIMULATION PANEL (Clearly outside the phone, demo tool) */}
        <aside
          aria-label="Simulation controls"
          className="w-[320px] shrink-0 rounded-card border border-[var(--divider-subtle)] bg-[var(--bg-default)] p-5 flex flex-col gap-4"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <span className="font-mono text-label-s uppercase text-[var(--text-muted)]">
                DEMO TOOL
              </span>
              <h2 className="font-display text-h3 font-normal text-[var(--text-default)] mt-0.5">
                Simulation
              </h2>
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                variant="tertiary"
                size="sm"
                onClick={handleStartEmpty}
                disabled={isPending}
              >
                Empty
              </Button>
              <Button
                variant="tertiary"
                size="sm"
                onClick={handleReset}
                disabled={isPending}
              >
                Reset
              </Button>
            </div>
          </div>

          {/* Simulation Clock */}
          <div className="rounded-xl bg-[var(--bg-secondary)] px-4 py-3">
            <span className="font-mono text-label-s uppercase text-[var(--text-muted)]">
              SIMULATION CLOCK
            </span>
            <p className="font-mono text-label-l uppercase tabular-nums text-[var(--text-default)] mt-1">
              {clockParts.clockLabel}
            </p>
          </div>

          {/* Live Parallel Background Tickets Status (links to Company View) */}
          {storedCase.planActivated ? (
            <div className="rounded-xl border border-[var(--divider-subtle)] bg-[var(--bg-default)] px-4 py-3 flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-label-s uppercase text-[var(--text-muted)]">
                  BACKGROUND TICKETS
                </span>
                <Badge variant="brand">
                  {doneTicketsCount}/{storedCase.tickets.length} DONE
                </Badge>
              </div>
              <p className="text-xs leading-4 text-[var(--text-subtle)]">
                {storedCase.tickets.length} parallel tasks dispatched across
                teams. Updates sync live to the guest card.
              </p>
              <Link
                href={`/company?pre=1&case=${encodeURIComponent(bundle.caseId)}`}
                className="font-mono text-label-s uppercase text-[var(--text-default)] underline underline-offset-4 hover:opacity-75"
              >
                Open company view
              </Link>
            </div>
          ) : null}

          {/* Live Operational Events (available once human activates plan) */}
          {storedCase.planActivated ? (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-label-s uppercase text-[var(--text-muted)]">
                  OPERATIONAL EVENTS
                </span>
                <span className="font-mono text-label-s uppercase tabular-nums text-[var(--text-muted)]">
                  {remainingOpEvents.length}
                </span>
              </div>
              {remainingOpEvents.length === 0 ? (
                <p className="text-xs leading-4 text-[var(--text-subtle)]">
                  All operational events replayed. Confirm resolved on the guest
                  card to finish the journey.
                </p>
              ) : (
                <div className="flex flex-col gap-2">
                  {remainingOpEvents.map((ev) => (
                    <SuggestionChip
                      key={ev.id}
                      meta={ev.timeShort}
                      disabled={isPending}
                      onClick={() => handleTriggerOperationalEvent(ev)}
                    >
                      <span className="block font-medium">
                        {ev.label.replace(/^\d{2}:\d{2}\s*·\s*/, "")}
                      </span>
                      <span className="block text-[var(--text-subtle)]">
                        {ev.description}
                      </span>
                    </SuggestionChip>
                  ))}
                </div>
              )}
            </div>
          ) : null}

          {/* Next Guest Messages */}
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-label-s uppercase text-[var(--text-muted)]">
                NEXT GUEST MESSAGES
              </span>
              <span className="font-mono text-label-s uppercase tabular-nums text-[var(--text-muted)]">
                {remainingChips.length}
              </span>
            </div>

            {remainingChips.length === 0 ? (
              <p className="text-xs leading-4 text-[var(--text-subtle)]">
                All scripted guest messages for {bundle.caseId} have been sent.
              </p>
            ) : (
              <div className="flex flex-col gap-2 max-h-[300px] overflow-y-auto pr-0.5">
                {remainingChips.map((chip) => {
                  const chipTime = parseIsoParts(chip.at);
                  return (
                    <SuggestionChip
                      key={chip.id}
                      meta={`${chipTime.dayLabel.slice(0, 10)} · ${chipTime.time}`}
                      disabled={isPending}
                      onClick={() =>
                        void sendGuestMessage(chip.text, chip.at, chip.id)
                      }
                    >
                      {chip.text}
                    </SuggestionChip>
                  );
                })}
              </div>
            )}
          </div>
        </aside>
      </div>
    </main>
  );
}
