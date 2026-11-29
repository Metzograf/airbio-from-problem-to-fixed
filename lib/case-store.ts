"use client";

import { useSyncExternalStore } from "react";
import type { CaseInterpretation, HandoverReason } from "@/lib/schemas";
import type { AccessCredentialItem } from "@/lib/guest-credentials";
import {
  applyOperationalEvent,
  syncGuestProgressFromTicketUpdate,
  type ArbioTeam,
  type GuestProgressState,
  type OperationalEvent,
  type ParallelTicket,
  type TicketStatus,
} from "@/lib/playbooks";
import {
  formatGuestSafeDraft,
  isPastTimeWindow,
  stripPastTimes,
} from "@/lib/guest-safe-draft";

export interface HandoverEvent {
  caseId: string;
  time: string;
  reason: HandoverReason | null;
  sources: string[];
  lastGuestMessage: string;
}

export interface PendingGuestUpdate {
  id: string;
  ticketId: string;
  department: ArbioTeam;
  author: string;
  internalReply: string;
  guestMessageDraft: string;
  targetStep: number;
  targetTimeWindow?: string;
  createdAt: string;
}

export interface ApprovedGuestMessage {
  id: string;
  text: string;
  time: string;
  fromDepartment: ArbioTeam;
}

export type InterpretationStatus = "idle" | "pending" | "ready" | "unavailable";

/** Who wrote a message of the simulated conversation (predefined mode). */
export type SimulatedMessageRole = "guest" | "assistant" | "team";

/** Where a simulated message came from. */
export type SimulatedMessageSource =
  | "guest_chip"
  | "guest_composer"
  | "guest_confirmation"
  | "auto_reply"
  | "handover_intro"
  | "operational_event"
  | "company_reply"
  | "approved_update";

/**
 * One message of the simulated conversation after the data history
 * (predefined mode, /guest?case=Sxx and /company?pre=1&case=Sxx). The data
 * history itself (`bundle.initialMessages`) is not stored here.
 */
export interface SimulatedMessage {
  id: string;
  role: SimulatedMessageRole;
  /**
   * Internal sender label: "Guest", "Auto-reply" or a staff name such as
   * "Lena Hartmann". The guest view maps it to a guest-safe label.
   */
  senderLabel: string;
  body: string;
  /** Simulated time, ISO 8601 with the Europe/Berlin offset (+01:00 in November). */
  timeIso: string;
  source: SimulatedMessageSource;
  /** Verified guest credentials (Wi-Fi password, lock codes) rendered as custom cards. */
  credentials?: AccessCredentialItem[];
  /** Scripted guest message (chip) this message was sent from. */
  chipId?: string;
  /** Operational event that posted this message. */
  eventId?: string;
}

/** "scripted": data history plus chips; "empty": the chat starts empty. */
export type SimulationMode = "scripted" | "empty";

export interface StoredCaseState {
  handover: HandoverEvent | null;
  interpretation: CaseInterpretation | null;
  interpretationSource: "gemini" | "fixture" | null;
  /**
   * Request status for /api/interpret, so several views of the same case do
   * not fire duplicate calls. Optional for backward compatibility; a missing
   * value means "idle". Not persisted: a page reload starts again at "idle".
   */
  interpretationStatus?: InterpretationStatus;
  /** True once human agent steps in and activates parallel tickets + progress card */
  planActivated: boolean;
  /** True once Guest Communication approves dispatching the auto-generated tickets */
  dispatchApproved: boolean;
  tickets: ParallelTicket[];
  progress: GuestProgressState | null;
  appliedEventIds: string[];
  guestConfirmed: boolean;
  pendingGuestUpdates: PendingGuestUpdate[];
  approvedGuestMessages: ApprovedGuestMessage[];
  /** Simulated clock of the case (ISO, Europe/Berlin offset). Only moves forward. */
  clockIso?: string;
  /** Simulated conversation after the data history, in the order it happened. */
  simulatedMessages?: SimulatedMessage[];
  /** Ids of scripted guest messages (chips) already sent. */
  sentChipIds?: string[];
  simulationMode?: SimulationMode;
  /** Number of simulated messages that existed when the case was handed over. */
  handoverAfterMessageCount?: number;
  /** Number of simulated messages that existed when the plan was activated. */
  planActivatedAfterMessageCount?: number;
}

const store = new Map<string, StoredCaseState>();
const listeners = new Set<() => void>();

const EMPTY_STATE: StoredCaseState = {
  handover: null,
  interpretation: null,
  interpretationSource: null,
  interpretationStatus: "idle",
  planActivated: false,
  dispatchApproved: false,
  tickets: [],
  progress: null,
  appliedEventIds: [],
  guestConfirmed: false,
  pendingGuestUpdates: [],
  approvedGuestMessages: [],
  simulatedMessages: [],
  sentChipIds: [],
  simulationMode: "scripted",
};

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

// ---------------------------------------------------------------------------
// Simulated clock helpers (all times Europe/Berlin, ISO strings with offset)
// ---------------------------------------------------------------------------

const ISO_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?([+-]\d{2}:\d{2}|Z)?$/;

/** Simulated day of the predefined cases (Saturday 28.11.2026, Berlin). */
const SIMULATED_DAY = "2026-11-28";
const BERLIN_OFFSET = "+01:00";

/** "HH:MM" of a simulated ISO time, read from the string (Berlin wall time). */
export function simulatedTimeLabel(iso: string): string {
  const m = iso.match(ISO_RE);
  return m ? `${m[4]}:${m[5]}` : iso;
}

/** Turns "HH:MM" (on the simulated day) or an ISO string into an ISO string. */
function toSimulatedIso(time: string): string {
  if (ISO_RE.test(time)) return time;
  if (/^\d{2}:\d{2}$/.test(time)) {
    return `${SIMULATED_DAY}T${time}:00${BERLIN_OFFSET}`;
  }
  return time;
}

function isoMs(iso: string): number {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

/** Adds minutes to a simulated ISO time and keeps its offset. */
export function addMinutesToSimulatedIso(iso: string, minutes: number): string {
  const m = iso.match(ISO_RE);
  if (!m) return iso;
  const [, y, mo, d, hh, mm, ss, tz] = m;
  const next = new Date(
    Date.UTC(
      Number(y),
      Number(mo) - 1,
      Number(d),
      Number(hh),
      Number(mm) + minutes,
      Number(ss ?? "0")
    )
  );
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${next.getUTCFullYear()}-${pad(next.getUTCMonth() + 1)}-${pad(
    next.getUTCDate()
  )}T${pad(next.getUTCHours())}:${pad(next.getUTCMinutes())}:${pad(
    next.getUTCSeconds()
  )}${tz ?? BERLIN_OFFSET}`;
}

function laterIso(a: string | undefined, b: string | undefined): string | undefined {
  if (!a) return b;
  if (!b) return a;
  return isoMs(b) > isoMs(a) ? b : a;
}

/**
 * Current simulated time of a case: the stored clock or the latest simulated
 * message, whichever is later. `null` when the case has neither yet.
 */
export function getSimulatedClockIso(state: StoredCaseState): string | null {
  let latest = state.clockIso;
  for (const m of state.simulatedMessages ?? []) {
    latest = laterIso(latest, m.timeIso);
  }
  return latest ?? null;
}

/** Time window shown while a scripted time has already passed. */
const CONFIRMING_TIME = "CONFIRMING TIME";

/**
 * Past-time rule of the live store (`guardDraftTimes` in
 * lib/live-demo-store.ts), against the simulated send clock: a guest draft
 * may only name a clock time that is still ahead, and a past time window
 * falls back to "CONFIRMING TIME".
 */
function guardDraftTimesAt(
  draft: string,
  targetTimeWindow: string | undefined,
  nowHHMM: string
): { draft: string; targetTimeWindow: string | undefined } {
  return {
    draft: stripPastTimes(draft, nowHHMM).text,
    targetTimeWindow: isPastTimeWindow(targetTimeWindow, nowHHMM)
      ? CONFIRMING_TIME
      : targetTimeWindow,
  };
}

/**
 * Applies the same rule to every guest-facing text and window of the
 * progress card (status line, now card, update notice, help window, step
 * windows). Stamps of things that already happened (reported, cause found,
 * fixed, confirmed) and the struck-through previous windows stay.
 */
function guardProgressTimes(
  progress: GuestProgressState,
  nowHHMM: string
): GuestProgressState {
  const text = (value: string) => stripPastTimes(value, nowHHMM).text;
  const windowOf = (value: string | undefined) =>
    isPastTimeWindow(value, nowHHMM) ? CONFIRMING_TIME : value;
  return {
    ...progress,
    helpOnTheWayTime: windowOf(progress.helpOnTheWayTime),
    nowCardEyebrow: text(progress.nowCardEyebrow),
    nowCardBody: text(progress.nowCardBody),
    guestStatusLine: text(progress.guestStatusLine),
    lastUpdateNotice:
      progress.lastUpdateNotice === undefined
        ? undefined
        : text(progress.lastUpdateNotice),
    guestActiveSteps: progress.guestActiveSteps.map((step) => ({
      ...step,
      label: text(step.label),
      timeWindow: windowOf(step.timeWindow),
    })),
  };
}

/** "HH:MM" of the case's simulated clock, or `fallback` without a clock. */
function clockLabelOf(state: StoredCaseState, fallback: string): string {
  const iso = getSimulatedClockIso(state);
  return iso ? simulatedTimeLabel(iso) : fallback;
}

/**
 * Time for the next team message in predefined mode: the simulated clock,
 * but at least one minute after the latest simulated message so the chat
 * keeps its order. `fallbackIso` is used when the case has no clock yet
 * (the company view opened before the guest view); it must come from the
 * case data or the simulation start, never from the wall clock.
 */
export function nextSimulatedReplyIso(caseId: string, fallbackIso: string): string {
  const state = store.get(caseId) ?? EMPTY_STATE;
  const clock = state.clockIso ?? fallbackIso;
  const messages = state.simulatedMessages ?? [];
  const last = messages.reduce<string | undefined>(
    (acc, m) => laterIso(acc, m.timeIso),
    undefined
  );
  const afterLast = last ? addMinutesToSimulatedIso(last, 1) : undefined;
  return laterIso(clock, afterLast) ?? clock;
}

/**
 * Sets the simulated clock when the case has none yet (first visit). Does
 * nothing once a clock exists, so a second view never moves it back.
 */
export function initSimulatedClock(caseId: string, iso: string): void {
  const existing = store.get(caseId) ?? EMPTY_STATE;
  if (existing.clockIso) return;
  store.set(caseId, { ...existing, clockIso: iso });
  emit();
}

/** Moves the simulated clock forward (never back). */
export function advanceSimulatedClock(caseId: string, iso: string): void {
  const existing = store.get(caseId) ?? EMPTY_STATE;
  const next = laterIso(existing.clockIso, iso);
  if (next === existing.clockIso) return;
  store.set(caseId, { ...existing, clockIso: next });
  emit();
}

/**
 * Starts a fresh simulation for a case: clears everything stored for it
 * (plan, tickets, interpretation, conversation) and sets mode and clock.
 */
export function startSimulation(
  caseId: string,
  mode: SimulationMode,
  clockIso: string
): void {
  store.set(caseId, { ...EMPTY_STATE, simulationMode: mode, clockIso });
  emit();
}

/**
 * True when a scripted guest message (chip) at `chipAtIso` can still be sent:
 * not earlier than the case's simulated clock. Scripted guest words belong
 * to their time ("Any news?" at 10:20), so an older chip is skipped rather
 * than moved, and the transcript stays chronological.
 */
export function isScriptedChipAvailable(
  state: StoredCaseState,
  chipAtIso: string
): boolean {
  const clock = getSimulatedClockIso(state);
  return !clock || isoMs(chipAtIso) >= isoMs(clock);
}

/**
 * Appends a message to the simulated conversation (de-duplicated by id),
 * moves the clock forward to its time and records a sent chip. A scripted
 * guest message older than the clock is refused (returns false).
 */
export function appendSimulatedMessage(
  caseId: string,
  message: SimulatedMessage
): boolean {
  const existing = store.get(caseId) ?? EMPTY_STATE;
  const messages = existing.simulatedMessages ?? [];
  if (messages.some((m) => m.id === message.id)) return false;
  if (
    message.source === "guest_chip" &&
    !isScriptedChipAvailable(existing, message.timeIso)
  ) {
    return false;
  }
  const sentChipIds = existing.sentChipIds ?? [];
  store.set(caseId, {
    ...existing,
    simulatedMessages: [...messages, message],
    sentChipIds:
      message.chipId && !sentChipIds.includes(message.chipId)
        ? [...sentChipIds, message.chipId]
        : sentChipIds,
    clockIso: laterIso(existing.clockIso, message.timeIso),
  });
  emit();
  return true;
}

export function recordHandoverEvent(event: HandoverEvent): void {
  const existing = store.get(event.caseId) ?? EMPTY_STATE;
  store.set(event.caseId, {
    ...existing,
    handover: event,
    handoverAfterMessageCount: (existing.simulatedMessages ?? []).length,
  });
  emit();
}

export function recordCaseInterpretation(
  caseId: string,
  interpretation: CaseInterpretation,
  source: "gemini" | "fixture"
): void {
  const existing = store.get(caseId) ?? EMPTY_STATE;
  store.set(caseId, {
    ...existing,
    interpretation,
    interpretationSource: source,
    interpretationStatus: "ready",
  });
  emit();
}

/**
 * Marks an /api/interpret request as started. Returns false when a request is
 * already pending or a result is stored, so the caller can skip a duplicate
 * call. Module-level state: it dedupes within one browser tab only.
 * Callers must end every request they started: `recordCaseInterpretation` on
 * success, and `markInterpretationUnavailable` on failure, timeout or abort
 * (for example in a fetch catch and in an effect cleanup). Otherwise the case
 * stays "pending" and no later request is allowed until a reload.
 */
export function markInterpretationPending(caseId: string): boolean {
  const existing = store.get(caseId) ?? EMPTY_STATE;
  if (
    existing.interpretationStatus === "pending" ||
    existing.interpretationStatus === "ready"
  ) {
    return false;
  }
  store.set(caseId, { ...existing, interpretationStatus: "pending" });
  emit();
  return true;
}

/** Marks an /api/interpret request as failed so a later retry is allowed. */
export function markInterpretationUnavailable(caseId: string): void {
  const existing = store.get(caseId) ?? EMPTY_STATE;
  store.set(caseId, { ...existing, interpretationStatus: "unavailable" });
  emit();
}

/**
 * Appends a message written by the team in /company (predefined mode) to the
 * guest's chat. It goes into the simulated conversation (rendered by both
 * views) and into the approved guest messages, under the same id, so it is
 * shown exactly once. Nothing is drafted or rewritten. Works before the
 * parallel plan is activated, too. `time` is "HH:MM" on the simulated day or
 * a simulated ISO time.
 */
export function appendTeamGuestMessage(
  caseId: string,
  text: string,
  time: string,
  fromDepartment: ArbioTeam = "Guest Communication",
  senderLabel: string = "Arbio team"
): void {
  const trimmed = text.trim();
  if (!trimmed) return;
  const existing = store.get(caseId) ?? EMPTY_STATE;
  const timeIso = toSimulatedIso(time);
  const id = `team-${Date.now()}-${existing.approvedGuestMessages.length}`;
  const message: ApprovedGuestMessage = {
    id,
    text: trimmed,
    time: simulatedTimeLabel(timeIso),
    fromDepartment,
  };
  store.set(caseId, {
    ...existing,
    approvedGuestMessages: [...existing.approvedGuestMessages, message],
    simulatedMessages: [
      ...(existing.simulatedMessages ?? []),
      {
        id,
        role: "team",
        senderLabel,
        body: trimmed,
        timeIso,
        source: "company_reply",
      },
    ],
    clockIso: laterIso(existing.clockIso, timeIso),
  });
  emit();
}

/**
 * Guest-facing card title. Playbook names stay for the team, but the triage
 * plan's name ("Guest Request Triage") is internal, so the guest sees a
 * neutral title instead.
 */
function guestFacingProgress(progress: GuestProgressState): GuestProgressState {
  return progress.patternId === "general_triage"
    ? { ...progress, patternLabel: "Your request" }
    : progress;
}

export function activateParallelPlan(
  caseId: string,
  tickets: ParallelTicket[],
  progress: GuestProgressState,
  autoApproveDispatch: boolean = false
): void {
  const existing = store.get(caseId) ?? EMPTY_STATE;
  store.set(caseId, {
    ...existing,
    planActivated: true,
    dispatchApproved: autoApproveDispatch,
    tickets: autoApproveDispatch
      ? tickets
      : tickets.map((t) => ({ ...t, status: "queued" as const })),
    progress: guestFacingProgress(progress),
    appliedEventIds: [],
    guestConfirmed: false,
    pendingGuestUpdates: [],
    // Messages already shown to the guest cannot be unsent, so they are kept.
    approvedGuestMessages: existing.approvedGuestMessages,
    planActivatedAfterMessageCount: (existing.simulatedMessages ?? []).length,
  });
  emit();
}

export function approveAllTicketsDispatch(caseId: string): void {
  const existing = store.get(caseId);
  if (!existing || !existing.planActivated) return;

  // Due times run on the simulated case clock (data-backed offsets only), so
  // the team view can flag overdue tickets (lib/case-attention.ts).
  const dispatchMs = existing.clockIso ? Date.parse(existing.clockIso) : NaN;
  const dispatchedTickets = existing.tickets.map((t) => {
    const dueAt =
      t.dueAt ??
      (typeof t.dueOffsetMin === "number" && Number.isFinite(dispatchMs)
        ? new Date(dispatchMs + t.dueOffsetMin * 60_000).toISOString()
        : undefined);
    return t.status === "queued"
      ? {
          ...t,
          status: "in_progress" as const,
          adaptedReason: "Approved & dispatched by Guest Communication",
          ...(dueAt ? { dueAt } : {}),
        }
      : dueAt
        ? { ...t, dueAt }
        : t;
  });

  const nextProgress: GuestProgressState | null = existing.progress
    ? {
        ...existing.progress,
        currentStep: Math.max(existing.progress.currentStep, 2),
        helpOnTheWayTime: existing.progress.helpOnTheWayTime ?? "DISPATCHED",
        updateCount: existing.progress.updateCount + 1,
        lastUpdatedAt: clockLabelOf(existing, existing.progress.lastUpdatedAt),
        // Guest-facing: no internal words such as tickets or tracks.
        lastUpdateNotice: "Our team is on it",
      }
    : null;

  store.set(caseId, {
    ...existing,
    dispatchApproved: true,
    tickets: dispatchedTickets,
    progress: nextProgress,
  });
  emit();
}

export function submitDepartmentReply(
  caseId: string,
  ticketId: string,
  internalReply: string,
  timeShortArg?: string
): void {
  const existing = store.get(caseId);
  if (!existing || !existing.planActivated) return;
  // The case's simulated clock, never a fixed scenario time.
  const timeShort =
    timeShortArg ?? clockLabelOf(existing, existing.progress?.lastUpdatedAt ?? "");

  const ticket = existing.tickets.find((t) => t.id === ticketId);
  if (!ticket || !internalReply.trim()) return;

  const formatted = formatGuestSafeDraft(
    ticket.team,
    internalReply.trim(),
    ticket
  );
  const { targetStep } = formatted;
  // A guest draft may only name a clock time (text and window) that is
  // still ahead of the case's simulated clock.
  const guarded = timeShort
    ? guardDraftTimesAt(formatted.draft, formatted.targetTimeWindow, timeShort)
    : { draft: formatted.draft, targetTimeWindow: formatted.targetTimeWindow };
  const draft = guarded.draft;
  const targetTimeWindow = guarded.targetTimeWindow;

  const updatedTickets = existing.tickets.map((t) =>
    t.id === ticketId
      ? {
          ...t,
          internalNote: internalReply.trim(),
          adaptedReason: `${ticket.team} replied at ${timeShort} (awaiting GC approval)`,
        }
      : t
  );

  const newPending: PendingGuestUpdate = {
    id: `draft-${Date.now()}`,
    ticketId,
    department: ticket.team,
    author: ticket.owner,
    internalReply: internalReply.trim(),
    guestMessageDraft: draft,
    targetStep,
    targetTimeWindow,
    createdAt: timeShort,
  };

  store.set(caseId, {
    ...existing,
    tickets: updatedTickets,
    pendingGuestUpdates: [newPending, ...existing.pendingGuestUpdates],
  });
  emit();
}

export function approveGuestUpdateDraft(
  caseId: string,
  draftId: string,
  editedMessage?: string
): void {
  const existing = store.get(caseId);
  if (!existing || !existing.progress) return;

  const draft = existing.pendingGuestUpdates.find((d) => d.id === draftId);
  if (!draft) return;

  // Delivery time: the simulated clock at approval (never before the draft).
  const approvedIso =
    laterIso(getSimulatedClockIso(existing) ?? undefined, toSimulatedIso(draft.createdAt)) ??
    toSimulatedIso(draft.createdAt);
  const approvedAt = simulatedTimeLabel(approvedIso);
  // A draft written earlier can hold a time that has passed by approval: an
  // unedited draft is checked again (the company view sends the textarea
  // text, so "unedited" means equal to the stored draft). Text the operator
  // changed is their own decision. The window is always checked again.
  const edited =
    typeof editedMessage === "string" &&
    editedMessage.trim().length > 0 &&
    editedMessage.trim() !== draft.guestMessageDraft.trim();
  const approvalGuard = guardDraftTimesAt(
    draft.guestMessageDraft,
    draft.targetTimeWindow,
    approvedAt
  );
  const finalText = (
    edited ? (editedMessage as string) : approvalGuard.draft
  ).trim();
  if (!finalText) return;
  const draftWindow = approvalGuard.targetTimeWindow;
  const nextTickets = existing.tickets.map((t) =>
    t.id === draft.ticketId
      ? {
          ...t,
          // A done ticket never moves back to in progress.
          status:
            t.status === "done" || draft.targetStep >= 3
              ? ("done" as const)
              : ("in_progress" as const),
          adaptedReason: `Guest update approved & sent (${approvedAt})`,
        }
      : t
  );

  const prevWindow = existing.progress.helpOnTheWayTime;
  const windowChanged =
    Boolean(prevWindow) &&
    Boolean(draftWindow) &&
    prevWindow !== draftWindow;

  const nextProgress: GuestProgressState = {
    ...existing.progress,
    currentStep: Math.max(existing.progress.currentStep, draft.targetStep),
    previousHelpWindow: windowChanged
      ? prevWindow
      : existing.progress.previousHelpWindow,
    helpOnTheWayTime:
      draft.targetStep === 2 && draftWindow
        ? draftWindow
        : existing.progress.helpOnTheWayTime,
    fixedTime:
      draft.targetStep >= 3
        ? (existing.progress.fixedTime ?? `TODAY ${approvedAt}`)
        : existing.progress.fixedTime,
    awaitingGuestConfirmation:
      draft.targetStep >= 3
        ? true
        : existing.progress.awaitingGuestConfirmation,
    guestStatusLine: finalText,
    updateCount: existing.progress.updateCount + 1,
    lastUpdatedAt: approvedAt,
    // Guest-facing notice: no internal workflow words.
    lastUpdateNotice: "New update from the team",
  };
  // Older card texts and windows may hold a time that has passed by now.
  const guardedProgress: GuestProgressState = {
    ...guardProgressTimes(nextProgress, approvedAt),
    guestStatusLine: finalText,
  };

  const approvedMsg: ApprovedGuestMessage = {
    id: `approved-${Date.now()}`,
    text: finalText,
    time: approvedAt,
    fromDepartment: draft.department,
  };

  store.set(caseId, {
    ...existing,
    tickets: nextTickets,
    progress: guardedProgress,
    pendingGuestUpdates: existing.pendingGuestUpdates.filter(
      (d) => d.id !== draftId
    ),
    approvedGuestMessages: [...existing.approvedGuestMessages, approvedMsg],
    simulatedMessages: [
      ...(existing.simulatedMessages ?? []),
      {
        id: approvedMsg.id,
        role: "team",
        // Guest Communication sends it; the department only wrote the update.
        senderLabel: "Arbio team",
        body: finalText,
        timeIso: approvedIso,
        source: "approved_update",
      },
    ],
    clockIso: laterIso(existing.clockIso, approvedIso),
  });
  emit();
}

export function dismissGuestUpdateDraft(caseId: string, draftId: string): void {
  const existing = store.get(caseId);
  if (!existing) return;
  store.set(caseId, {
    ...existing,
    pendingGuestUpdates: existing.pendingGuestUpdates.filter(
      (d) => d.id !== draftId
    ),
  });
  emit();
}

/** Ids of required events that are not applied yet (empty when none). */
export function missingRequiredEventIds(
  state: StoredCaseState,
  event: OperationalEvent
): string[] {
  const required = event.requiresEventIds ?? [];
  return required.filter((id) => !state.appliedEventIds.includes(id));
}

/**
 * Applies a scripted operational event (predefined mode). Refused (null)
 * while a required event is not applied. With `teamMessage`, the event's
 * guest message is added to the simulated conversation, spoken by the given
 * sender (the shift owner at the event time).
 */
export function dispatchOperationalEvent(
  caseId: string,
  event: OperationalEvent,
  teamMessage?: { senderLabel: string; body: string }
): { tickets: ParallelTicket[]; progress: GuestProgressState } | null {
  const existing = store.get(caseId);
  if (!existing || !existing.progress) return null;
  if (existing.appliedEventIds.includes(event.id)) {
    return { tickets: existing.tickets, progress: existing.progress };
  }
  if (missingRequiredEventIds(existing, event).length > 0) return null;
  // Events assume the teams are working: before Guest Communication approves
  // the draft tickets ("Approve & dispatch all"), nothing is replayed, so the
  // company view never shows "dispatched" over draft tickets.
  if (!existing.dispatchApproved) return null;

  const applied = applyOperationalEvent(event, existing.tickets, existing.progress);
  // Sent when the event is replayed: its scripted time, or the clock if that
  // is already later. Scripted times on the guest card that have passed by
  // then are taken out, as in the chat message.
  const sendIso = laterIso(existing.clockIso, event.at) ?? event.at;
  const sendAt = simulatedTimeLabel(sendIso);
  const next = {
    tickets: applied.tickets,
    progress: guardProgressTimes(
      { ...applied.progress, lastUpdatedAt: sendAt },
      sendAt
    ),
  };
  const messages = existing.simulatedMessages ?? [];
  const messageId = `op-msg-${event.id}`;
  const body = teamMessage
    ? stripPastTimes(teamMessage.body, sendAt).text.trim()
    : undefined;
  store.set(caseId, {
    ...existing,
    tickets: next.tickets,
    progress: next.progress,
    appliedEventIds: [...existing.appliedEventIds, event.id],
    simulatedMessages:
      body && !messages.some((m) => m.id === messageId)
        ? [
            ...messages,
            {
              id: messageId,
              role: "team",
              senderLabel: teamMessage?.senderLabel ?? "Arbio team",
              body,
              timeIso: sendIso,
              source: "operational_event",
              eventId: event.id,
            },
          ]
        : messages,
    clockIso: sendIso,
  });
  emit();
  return next;
}

export function updateTicketStatusInStore(
  caseId: string,
  ticketId: string,
  status: TicketStatus,
  timeShortArg?: string
): void {
  const existing = store.get(caseId);
  if (!existing || !existing.progress) return;
  // The case's simulated clock, never a fixed scenario time.
  const timeShort =
    timeShortArg ?? clockLabelOf(existing, existing.progress.lastUpdatedAt);

  const updatedTickets = existing.tickets.map((t) =>
    t.id === ticketId
      ? {
          ...t,
          status,
          adaptedReason: `Status updated (${status.replace("_", " ")})`,
        }
      : t
  );
  const changed = updatedTickets.find((t) => t.id === ticketId);
  if (!changed) return;

  const nextProgress = guardProgressTimes(
    syncGuestProgressFromTicketUpdate(
      changed,
      updatedTickets,
      existing.progress,
      timeShort
    ),
    timeShort
  );

  store.set(caseId, {
    ...existing,
    tickets: updatedTickets,
    progress: nextProgress,
  });
  emit();
}

export function confirmGuestResolution(
  caseId: string,
  timeShort: string
): void {
  const existing = store.get(caseId);
  if (!existing || !existing.progress) return;

  const nextTickets = existing.tickets.map((t) =>
    // Internal-only tickets (owner, compensation) stay open: a guest
    // confirmation does not settle them ("A refund alone does not close a case").
    t.track === "bridge" && !t.internalOnly ? { ...t, status: "done" as const } : t
  );

  const nextProgress: GuestProgressState = {
    ...existing.progress,
    currentStep: 4,
    confirmedTime: `TODAY ${timeShort}`,
    awaitingGuestConfirmation: false,
    nowCardEyebrow: "Confirmed by you",
    nowCardBody:
      "Thank you for confirming. We hope you enjoy the rest of your stay. Reply anytime if anything else comes up.",
    guestStatusLine: "Resolved and confirmed by you.",
    guestActiveSteps: existing.progress.guestActiveSteps.map((s) => ({
      ...s,
      state: "done",
    })),
    updateCount: existing.progress.updateCount + 1,
    lastUpdatedAt: timeShort,
    lastUpdateNotice: "Confirmed by you",
  };

  store.set(caseId, {
    ...existing,
    tickets: nextTickets,
    progress: nextProgress,
    guestConfirmed: true,
  });
  emit();
}

export function clearCaseStore(caseId: string): void {
  if (store.delete(caseId)) {
    emit();
  }
}

export function getCaseStoreState(caseId: string): StoredCaseState {
  return store.get(caseId) ?? EMPTY_STATE;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useCaseStore(caseId: string): StoredCaseState {
  return useSyncExternalStore(
    subscribe,
    () => getCaseStoreState(caseId),
    () => EMPTY_STATE
  );
}
