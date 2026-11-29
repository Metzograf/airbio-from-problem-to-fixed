"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import type {
  ConversationMessage,
  GuestCaseBundle,
  UpcomingGuestMessage,
} from "@/lib/data";
import type { AutoReplyObject, CaseInterpretation } from "@/lib/schemas";
import type { AccessCredentialItem } from "@/lib/guest-credentials";
import {
  activateParallelPlan,
  addMinutesToSimulatedIso,
  appendSimulatedMessage,
  confirmGuestResolution,
  dispatchOperationalEvent,
  getCaseStoreState,
  getSimulatedClockIso,
  initSimulatedClock,
  isScriptedChipAvailable,
  markInterpretationPending,
  markInterpretationUnavailable,
  missingRequiredEventIds,
  recordCaseInterpretation,
  recordHandoverEvent,
  simulatedTimeLabel,
  startSimulation,
  useCaseStore,
  type SimulatedMessage,
  type StoredCaseState,
} from "@/lib/case-store";
import {
  cityForUnit,
  createPatternBlueprint,
  ownerForTeamAt,
  type CaseCity,
  type GuestProgressState,
  type OperationalEvent,
} from "@/lib/playbooks";
import {
  AccessCredentialList,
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
      credentials?: AccessCredentialItem[];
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

/** Simulated day of the predefined cases (Saturday 28.11.2026, Berlin). */
const SIMULATED_DAY = "2026-11-28";

/**
 * Clock start of the "Empty" mode: just before the first Saturday guest
 * message in the data (S01 07:48).
 */
const EMPTY_START_ISO = "2026-11-28T07:45:00+01:00";

/**
 * Reads date and time from the ISO string itself. All data times carry the
 * Europe/Berlin offset, so the wall time in the string is Berlin time.
 */
function parseIsoParts(iso: string) {
  const match = iso.match(
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::\d{2})?([+-]\d{2}:\d{2}|Z)?/
  );
  if (!match) {
    return {
      dateKey: iso.slice(0, 10),
      time: iso,
      dayLabel: iso.slice(0, 10),
      clockLabel: iso,
    };
  }
  const [, y, m, d, hh, mm] = match;
  // Weekday of a calendar date; UTC so the device time zone plays no role.
  const wd = WEEKDAYS[new Date(Date.UTC(Number(y), Number(m) - 1, Number(d))).getUTCDay()];
  const mon = MONTHS[Number(m) - 1] ?? m;
  return {
    dateKey: `${y}-${m}-${d}`,
    time: `${hh}:${mm}`,
    dayLabel: `${wd} ${d} ${mon} ${y}`,
    clockLabel: `${wd} ${d} ${mon} ${y} · ${hh}:${mm}`,
  };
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

/**
 * Scenario branches from situations.json ("If he is offered less than he
 * asked: ...") describe a condition, not words the guest writes. They are
 * not offered as guest messages.
 */
function isScenarioText(text: string): boolean {
  return /^\s*if\b/i.test(text);
}

/**
 * Guest Communication person on shift at a simulated time (people.json via
 * ownerForTeamAt in lib/playbooks.ts): Lena before 15:00, Tomás 15:00–23:00.
 */
function guestCommSpeakerAt(city: CaseCity | null, hhmm: string): string {
  return ownerForTeamAt("Guest Communication", city, hhmm).owner || TEAM_SENDER;
}

function toConversationMessage(
  m: SimulatedMessage,
  bundle: GuestCaseBundle
): ConversationMessage {
  return {
    id: m.id,
    conversationId: bundle.reservation.resourceId,
    body: m.body,
    isIncoming: m.role === "guest",
    isSeen: true,
    status: "sent",
    communicationType: bundle.reservation.channelName,
    isAutomation: m.role === "assistant",
    date: m.timeIso,
    sentBy:
      m.role === "guest"
        ? null
        : m.role === "assistant"
          ? "Auto-reply"
          : m.senderLabel,
  };
}

/** Data history (unless the chat started empty) plus the simulated conversation. */
function historyFor(
  state: StoredCaseState,
  bundle: GuestCaseBundle
): ConversationMessage[] {
  const base =
    (state.simulationMode ?? "scripted") === "empty" ? [] : bundle.initialMessages;
  return [
    ...base,
    ...(state.simulatedMessages ?? []).map((m) => toConversationMessage(m, bundle)),
  ];
}

/**
 * Builds the chat from lib/case-store, so leaving and re-opening /guest (or
 * a change made in /company) shows the same conversation. The handover
 * divider and the roadmap card sit where they happened, by message count.
 */
function buildFeed(state: StoredCaseState, bundle: GuestCaseBundle): FeedItem[] {
  const base =
    (state.simulationMode ?? "scripted") === "empty" ? [] : bundle.initialMessages;
  const sim = state.simulatedMessages ?? [];
  const items: FeedItem[] = base.map((message) => ({
    kind: "message",
    id: message.id,
    message,
  }));

  const handoverAt = state.handover
    ? Math.min(state.handoverAfterMessageCount ?? sim.length, sim.length)
    : -1;
  const roadmapAt =
    state.planActivated && state.progress
      ? Math.min(state.planActivatedAfterMessageCount ?? sim.length, sim.length)
      : -1;
  const handoverTime = state.handover?.time ?? "";

  const pushMarkers = (index: number) => {
    if (index === handoverAt) {
      items.push({
        kind: "handover_divider",
        id: "handover-divider",
        timeIso: handoverTime,
        label: `Handed to team · ${simulatedTimeLabel(handoverTime)}`,
      });
    }
    if (index === roadmapAt) {
      items.push({ kind: "roadmap_card", id: "roadmap-card" });
    }
  };

  sim.forEach((m, index) => {
    pushMarkers(index);
    items.push({
      kind: "message",
      id: m.id,
      message: toConversationMessage(m, bundle),
      credentials: m.credentials,
    });
  });
  pushMarkers(sim.length);
  return items;
}

/** First guest message of the simulated day: the "Reported" time. */
function firstGuestTimeToday(history: ConversationMessage[]): string | null {
  const first = history.find(
    (m) => m.sentBy === null && m.date.startsWith(SIMULATED_DAY)
  );
  return first ? parseIsoParts(first.date).time : null;
}

export function GuestChatWorkspace({ bundle }: GuestChatWorkspaceProps) {
  const caseId = bundle.caseId;
  const storedCase = useCaseStore(caseId);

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
  const city = useMemo(
    () => cityForUnit(bundle.unit.profile.name),
    [bundle.unit.profile.name]
  );

  // First visit: the simulated clock starts at the scenario start.
  useEffect(() => {
    initSimulatedClock(caseId, bundle.startClockIso);
  }, [caseId, bundle.startClockIso]);

  const mode = storedCase.simulationMode ?? "scripted";
  const clockIso =
    getSimulatedClockIso(storedCase) ??
    (mode === "empty" ? EMPTY_START_ISO : bundle.startClockIso);
  const feed = useMemo(() => buildFeed(storedCase, bundle), [storedCase, bundle]);

  const chipPool =
    mode === "empty" ? bundle.allGuestMessagesFromEmpty : bundle.upcomingGuestMessages;
  const sentChipIds = storedCase.sentChipIds ?? [];
  const availableChipCount = chipPool.filter(
    (c) =>
      !sentChipIds.includes(c.id) &&
      !isScenarioText(c.text) &&
      isScriptedChipAvailable(storedCase, c.at)
  ).length;
  const remainingChips: UpcomingGuestMessage[] = chipPool.filter(
    (c) => !sentChipIds.includes(c.id) && !isScenarioText(c.text)
  );

  const [draft, setDraft] = useState("");
  const [isPending, setIsPending] = useState(false);
  const [typingLabel, setTypingLabel] = useState<"ai" | "human">("ai");
  const [typingName, setTypingName] = useState("Lena");
  const [error, setError] = useState<string | null>(null);
  const [roadmapExpanded, setRoadmapExpanded] = useState(false);

  const listEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [feed.length, isPending, storedCase.progress?.updateCount]);

  async function triggerHumanTakeoverAndPlan(handoverTimeIso: string) {
    // The Guest Communication person on shift steps in and activates the
    // parallel plan.
    const humanTimeIso = addMinutesToSimulatedIso(handoverTimeIso, 2);
    const humanTimeShort = simulatedTimeLabel(humanTimeIso);
    const speaker = guestCommSpeakerAt(city, humanTimeShort);
    setTypingName(speaker === TEAM_SENDER ? "Arbio team" : speaker.split(/\s+/)[0]);
    setTypingLabel("human");
    setIsPending(true);
    await new Promise((resolve) => setTimeout(resolve, 900));

    const before = getCaseStoreState(caseId);
    const history = historyFor(before, bundle);

    // The intro is signed by the shift person at the simulated time.
    const speakerBlueprint = createPatternBlueprint(
      bundle.caseId,
      bundle.title,
      bundle.whatIsGoingOn,
      bundle.reservation.guest.firstName,
      bundle.unit.profile.name,
      {
        speakerFirstName:
          speaker === TEAM_SENDER ? undefined : speaker.split(/\s+/)[0],
      }
    );

    const intro: SimulatedMessage = {
      id: `team-intro-${Date.now()}`,
      role: "team",
      // The Emergency Plan intro is signed "the Arbio team", without a name.
      senderLabel:
        speakerBlueprint.patternId === "safety_emergency" ? TEAM_SENDER : speaker,
      body: speakerBlueprint.humanIntroMessage,
      timeIso: humanTimeIso,
      source: "handover_intro",
    };
    appendSimulatedMessage(caseId, intro);

    const initialProgress: GuestProgressState = {
      ...speakerBlueprint.initialProgress,
      reportedTime: firstGuestTimeToday(history) ?? humanTimeShort,
      // A cause is only stamped when the plan knows one (S01: the reset did
      // not hold); generic plans start at "Reported" without a time.
      causeFoundTime: speakerBlueprint.initialProgress.causeFoundTime
        ? `TODAY ${humanTimeShort}`
        : undefined,
      lastUpdatedAt: humanTimeShort,
    };

    activateParallelPlan(
      caseId,
      speakerBlueprint.initialTickets,
      initialProgress
    );

    setIsPending(false);

    // Run /api/interpret in the background for the company view. Status is
    // shared through lib/case-store: if /company already started or finished
    // a request for this case, markInterpretationPending returns false and no
    // second call is made. Every started request ends in
    // recordCaseInterpretation or markInterpretationUnavailable (including
    // unavailable responses, errors and the timeout abort).
    void runBackgroundInterpretation([
      ...history,
      toConversationMessage(intro, bundle),
    ]);
  }

  async function runBackgroundInterpretation(history: ConversationMessage[]) {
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
      if (!usable) {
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
    if (!chipId) setDraft("");

    // Read the store at call time, not a value captured by an older render.
    const before = getCaseStoreState(caseId);
    if (chipId && !isScriptedChipAvailable(before, targetTimeIso)) return;
    const priorHistory = historyFor(before, bundle);
    const handedOver = Boolean(before.handover || before.planActivated);

    appendSimulatedMessage(caseId, {
      id: `guest-${Date.now()}`,
      role: "guest",
      senderLabel: "Guest",
      body: trimmed,
      timeIso: targetTimeIso,
      source: chipId ? "guest_chip" : "guest_composer",
      chipId,
    });

    // Once handed over, the AI assistant stays silent
    if (handedOver) {
      try {
        await fetch("/api/auto-reply", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            caseId,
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
          caseId,
          messages: priorHistory,
          newMessage: trimmed,
          alreadyHandedOver: false,
        }),
      });

      if (!res.ok) {
        throw new Error(`Auto-reply failed with status ${res.status}`);
      }

      const data = (await res.json()) as AutoReplyObject & {
        credentials?: AccessCredentialItem[];
      };

      const elapsed = Date.now() - startedAt;
      if (elapsed < minDelayMs) {
        await new Promise((resolve) =>
          setTimeout(resolve, minDelayMs - elapsed)
        );
      }

      const replyTimeIso = addMinutesToSimulatedIso(targetTimeIso, 1);

      if (data.reply && data.reply.trim().length > 0) {
        appendSimulatedMessage(caseId, {
          id: `auto-${Date.now()}`,
          role: "assistant",
          senderLabel: "Auto-reply",
          body: data.reply.trim(),
          timeIso: replyTimeIso,
          source: "auto_reply",
          credentials:
            Array.isArray(data.credentials) && data.credentials.length > 0
              ? data.credentials
              : undefined,
        });
      }

      const now = getCaseStoreState(caseId);
      if (data.handover && !now.handover && !now.planActivated) {
        recordHandoverEvent({
          caseId,
          time: replyTimeIso,
          reason: data.handoverReason,
          sources: data.sources,
          lastGuestMessage: trimmed,
        });
        setIsPending(false);
        // A person steps in right after escalation and starts the plan.
        await triggerHumanTakeoverAndPlan(replyTimeIso);
        return;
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

  /** Short reason why an event cannot be replayed yet, or null. */
  function eventBlockReason(ev: OperationalEvent): string | null {
    if (!storedCase.dispatchApproved) {
      return "Needs \"Approve & dispatch all\" in the company view first.";
    }
    const missing = missingRequiredEventIds(storedCase, ev);
    if (missing.length > 0) {
      if (ev.requiresNote) return ev.requiresNote;
      const times = missing.map(
        (id) =>
          blueprint.operationalEvents.find((e) => e.id === id)?.timeShort ?? id
      );
      return `Replay the ${times.join(" and ")} event first.`;
    }
    const answersAt = ev.answersGuestMessageAt;
    if (answersAt) {
      const history = historyFor(storedCase, bundle);
      const sent = history.some(
        (m) => m.sentBy === null && parseIsoParts(m.date).time === answersAt
      );
      const scripted =
        chipPool.some((c) => parseIsoParts(c.at).time === answersAt) ||
        bundle.initialMessages.some(
          (m) => m.sentBy === null && parseIsoParts(m.date).time === answersAt
        );
      if (scripted && !sent) {
        const chip = chipPool.find((c) => parseIsoParts(c.at).time === answersAt);
        if (chip && !isScriptedChipAvailable(storedCase, chip.at)) {
          return `Answers the ${answersAt} guest message, which was skipped.`;
        }
        return `Answers the ${answersAt} guest message. Send it first.`;
      }
    }
    return null;
  }

  function handleTriggerOperationalEvent(ev: OperationalEvent) {
    if (!storedCase.planActivated || isPending) return;
    if (eventBlockReason(ev)) return;
    // lib/case-store sends it at the event time or the later clock and takes
    // out clock times that have passed by then (message and guest card).
    const teamMessage = ev.teamMessage
      ? {
          senderLabel:
            ev.teamMessageAuthor ?? guestCommSpeakerAt(city, ev.timeShort),
          body: ev.teamMessage,
        }
      : undefined;
    dispatchOperationalEvent(caseId, ev, teamMessage);
  }

  function handleConfirmResolved() {
    const nextIso = addMinutesToSimulatedIso(clockIso, 1);
    const nextShort = simulatedTimeLabel(nextIso);
    appendSimulatedMessage(caseId, {
      id: `guest-confirm-${Date.now()}`,
      role: "guest",
      senderLabel: "Guest",
      body: "Confirmed, everything is fine now. Thank you for taking care of this.",
      timeIso: nextIso,
      source: "guest_confirmation",
    });
    confirmGuestResolution(caseId, nextShort);
  }

  function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!draft.trim() || isPending) return;
    void sendGuestMessage(draft, addMinutesToSimulatedIso(clockIso, 1));
  }

  function handleComposerKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (draft.trim() && !isPending) {
        void sendGuestMessage(draft, addMinutesToSimulatedIso(clockIso, 1));
      }
    }
  }

  function resetLocalState() {
    setDraft("");
    setIsPending(false);
    setError(null);
    setRoadmapExpanded(false);
  }

  function handleReset() {
    startSimulation(caseId, "scripted", bundle.startClockIso);
    resetLocalState();
  }

  function handleStartEmpty() {
    startSimulation(caseId, "empty", EMPTY_START_ISO);
    resetLocalState();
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
      <div className="grid grid-cols-1 lg:grid-cols-[390px_320px] gap-6 items-start">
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
                    {item.credentials && item.credentials.length > 0 ? (
                      <div className="max-w-[82%]">
                        <AccessCredentialList items={item.credentials} />
                      </div>
                    ) : null}
                  </div>
                );
              })
            )}

            {/* Natural Typing Indicator (AI or Lena human takeover) */}
            {isPending ? (
              <div
                aria-label={
                  typingLabel === "human"
                    ? `${typingName} is typing`
                    : "Arbio Assistant is typing"
                }
                className="flex flex-col items-start gap-1"
              >
                <div className="flex items-center gap-1.5 px-0.5">
                  <span className="font-mono text-label-s uppercase text-[var(--text-subtle)]">
                    {typingLabel === "human"
                      ? typingName === TEAM_SENDER
                        ? TEAM_SENDER
                        : `${typingName} · Arbio team`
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
                {storedCase.tickets.length > 0 ? (
                  <Badge variant="brand">
                    {doneTicketsCount}/{storedCase.tickets.length} DONE
                  </Badge>
                ) : null}
              </div>
              <p className="text-xs leading-4 text-[var(--text-subtle)]">
                {storedCase.tickets.length === 0
                  ? "No tickets yet."
                  : storedCase.dispatchApproved
                    ? `${storedCase.tickets.length} parallel tasks dispatched across teams. Updates sync live to the guest card.`
                    : `${storedCase.tickets.length} draft tickets wait for approval in the company view.`}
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
              {blueprint.operationalEvents.length === 0 ? (
                <p className="text-xs leading-4 text-[var(--text-subtle)]">
                  No scripted events for this case.
                </p>
              ) : remainingOpEvents.length === 0 ? (
                <p className="text-xs leading-4 text-[var(--text-subtle)]">
                  All operational events replayed. Confirm resolved on the guest
                  card to finish the journey.
                </p>
              ) : (
                <div className="flex flex-col gap-2">
                  {remainingOpEvents.map((ev) => {
                    const blockedReason = eventBlockReason(ev);
                    return (
                      <SuggestionChip
                        key={ev.id}
                        meta={ev.timeShort}
                        disabled={isPending || blockedReason !== null}
                        title={blockedReason ?? undefined}
                        onClick={() => handleTriggerOperationalEvent(ev)}
                      >
                        <span className="block font-medium">
                          {ev.label.replace(/^\d{2}:\d{2}\s*·\s*/, "")}
                        </span>
                        <span className="block text-[var(--text-subtle)]">
                          {ev.description}
                        </span>
                        {blockedReason ? (
                          <span className="block text-xs leading-4 text-[var(--text-muted)] mt-1">
                            {blockedReason}
                          </span>
                        ) : null}
                      </SuggestionChip>
                    );
                  })}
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
                {availableChipCount}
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
                  // Older than the simulated clock: skipped, so the chat
                  // stays in time order.
                  const skipped = !isScriptedChipAvailable(storedCase, chip.at);
                  return (
                    <SuggestionChip
                      key={chip.id}
                      meta={`${chipTime.dayLabel.slice(0, 10)} · ${chipTime.time}${skipped ? " · SKIPPED" : ""}`}
                      disabled={isPending || skipped}
                      title={skipped ? "Earlier than the current time" : undefined}
                      onClick={() =>
                        void sendGuestMessage(chip.text, chip.at, chip.id)
                      }
                    >
                      <span className="block">{chip.text}</span>
                      {skipped ? (
                        <span className="block text-xs leading-4 text-[var(--text-muted)] mt-1">
                          Earlier than the current time.
                        </span>
                      ) : null}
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
