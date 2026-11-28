import {
  formatReservationPartySize,
  formatReservationStayDates,
  loadActiveReservationForUnit,
} from "@/lib/data";
import {
  applyOperationalEvent,
  createPatternBlueprint,
  isGuestVisibleTicket,
  isInternalTicket,
  syncGuestProgressFromTicketUpdate,
  type ArbioTeam,
  type GuestProgressState,
  type OperationalEvent,
  type ParallelTicket,
  type PatternBlueprint,
  type ProblemPatternId,
  type TicketStatus,
  type TicketTrack,
} from "@/lib/playbooks";
import {
  formatGuestSafeDraft,
  isConfirmedWindowLabel,
  isGuestSafeFreeText,
} from "@/lib/guest-safe-draft";
import type { GuestViewTicket } from "@/lib/guest-status-view";
import {
  applyLearnedTicketPatterns,
  deleteLearnedEntry,
  learnFromOperationalUpdate,
  learnFromTicketAddition,
  learnFromTicketDeletion,
  learnFromTicketEdit,
  learnFromTicketReplace,
  resolveUnitByHint,
} from "@/lib/learning-memory";

/*
 * Live demo store: one case per guest session, shared by /guest/[sessionId]
 * (guest phone) and /company (operator inbox).
 *
 * Known limitations (deliberate, demo only, no persistence is built):
 * - The state lives in module memory on `globalThis` (a Map by sessionId, at
 *   most 100 sessions). On a serverless host every instance has its own copy
 *   and a cold start empties it. It only behaves as one shared store on a
 *   single long-running Node process (`next dev` / `next start`). Real use
 *   needs a shared store (KV / database).
 * - Guests reach only their own session through the API, and only through
 *   `toGuestSafeLiveCase` (a whitelist). Operator reads and writes need
 *   operator auth (lib/operator-auth.ts, enforced in app/api/live-cases).
 * - Reset can be guarded with `ifUpdatedAt` per session (see
 *   `resetLiveCase`), so a stale tab cannot wipe a newer conversation.
 *
 * Clock: the scenario is the simulated Saturday 28.11.2026 (SITUATIONS.md
 * snapshot; the playbooks use that day's rosters from data/people.json).
 * Displayed times are the real wall-clock HH:MM in Europe/Berlin (24 h), so
 * the live guest sees the time on their own phone, and Guest Communication
 * owners are picked from the Saturday roster for that hour. `updatedAt` and
 * the `...At` millisecond fields stay real machine values for polling.
 * Only the Guest Communication ticket owners follow the clock. Every other
 * name in the plan (property management on call, Central Ops, technician) is
 * the Saturday roster from people.json for the unit's city, whatever the real
 * day or hour is.
 */
export const LIVE_TIME_ZONE = "Europe/Berlin";
const DEFAULT_LIVE_UNIT_NAME = "Lindenhof Loft 31";
const MAX_SESSIONS = 100;
const MAX_MESSAGES = 80;
/**
 * Image memory budget. A guest photo is a base64 data URL of up to ~2.2 MB
 * (the chat route's limit). Each session keeps only its last 2 photos (the
 * operator needs the latest evidence, not the history), and all sessions
 * together keep at most 24 MB of photo data: above that, photos are dropped
 * from the least recently updated sessions first. The message itself stays
 * (with `hasImage`), so the thread still shows that a photo was sent.
 */
const MAX_IMAGES_PER_SESSION = 2;
const MAX_TOTAL_IMAGE_CHARS = 24 * 1024 * 1024;
/** Sequential case ids are operator-facing only and never valid as a session id. */
const CASE_ID_RE = /^CASE-\d+$/i;

export type CaseSeverity = "urgent" | "high" | "medium" | "low" | "unclear";

export interface LiveChatMessage {
  id: string;
  role: "user" | "assistant" | "team";
  text: string;
  hasImage?: boolean;
  imageDataUrl?: string;
  timestamp: string;
  handover?: boolean;
  sources?: string[];
}

export interface LivePendingGuestDraft {
  id: string;
  ticketId: string;
  department: ArbioTeam;
  author: string;
  internalReply: string;
  guestMessageDraft: string;
  targetStep: number;
  targetTimeWindow?: string;
  learnedEntryId?: string;
  createdAt: string;
}

export interface LiveCaseState {
  id: string;
  sessionId: string;
  createdAt: number;
  /** Set only when the playbook starts at step 1 ("cause found") or later. */
  causeFoundAt?: number;
  dispatchedAt?: number;
  repairedAt?: number;
  guestConfirmedAt?: number;
  lastGuestUpdateAt: number;
  updateIntervalMin: number;
  unitId?: string;
  unitName: string;
  cityName: string;
  reservationId: string;
  guestName: string;
  guestFirstName: string;
  stayDatesLabel: string;
  partySizeLabel: string;
  nightlyRateEur?: number;
  channelName: string;
  patternId: ProblemPatternId;
  patternLabel: string;
  severity: CaseSeverity;
  scope: "reservation" | "unit" | "building";
  messages: LiveChatMessage[];
  handover: boolean;
  planActivated: boolean;
  dispatchApproved: boolean;
  resolved: boolean;
  tickets: ParallelTicket[];
  appliedLearnings?: string[];
  /** Data-backed timeline events already applied (each applies once). */
  appliedEventIds?: string[];
  /** Operator-only: why the plan last changed. */
  planUpdatedReason?: string;
  /** Guest-facing overrides. Only set from text Guest Communication approved. */
  outcomeHeadline?: string;
  customSubline?: string;
  customRightNow?: string;
  progress: GuestProgressState | null;
  pendingGuestUpdates: LivePendingGuestDraft[];
  approvedTeamMessages: LiveChatMessage[];
  updatedAt: string;
}

const GLOBAL_KEY = "__arbioLiveMultiCaseStore__";

interface StoreContainer {
  cases: Map<string, LiveCaseState>;
  counter: number;
}

// ---------------------------------------------------------------------------
// Clock and roster
// ---------------------------------------------------------------------------

/** Wall-clock HH:MM in Europe/Berlin, 24 h (never "24:05"). */
export function nowHHMM(date: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      timeZone: LIVE_TIME_ZONE,
    }).format(date);
  } catch {
    return "NOW";
  }
}

/**
 * Guest Communication person on shift for a Berlin HH:MM, from the Saturday
 * roster in data/people.json: Lena Hartmann 07:00 to 15:00, Tomás Ribeiro
 * 15:00 to 23:00, Marek Nowak night phone 23:00 to 07:00.
 */
export function guestCommunicationOnShift(hhmm: string): string {
  const hour = Number.parseInt(hhmm.slice(0, 2), 10);
  if (Number.isNaN(hour)) return "Lena Hartmann";
  if (hour >= 7 && hour < 15) return "Lena Hartmann";
  if (hour >= 15 && hour < 23) return "Tomás Ribeiro";
  return "Marek Nowak";
}

export function withShiftOwners(tickets: ParallelTicket[], hhmm: string): ParallelTicket[] {
  const onShift = guestCommunicationOnShift(hhmm);
  return tickets.map((t) =>
    t.team === "Guest Communication" ? { ...t, owner: onShift } : t
  );
}

function getStoreContainer(): StoreContainer {
  const g = globalThis as Record<string, unknown>;
  if (!g[GLOBAL_KEY]) {
    g[GLOBAL_KEY] = {
      cases: new Map<string, LiveCaseState>(),
      counter: 1,
    };
  }
  return g[GLOBAL_KEY] as StoreContainer;
}

function keepLastImages(messages: LiveChatMessage[], max: number): LiveChatMessage[] {
  let kept = 0;
  const out = [...messages];
  for (let i = out.length - 1; i >= 0; i--) {
    if (!out[i].imageDataUrl) continue;
    if (kept < max) {
      kept++;
    } else {
      const { imageDataUrl: _drop, ...rest } = out[i];
      out[i] = rest;
    }
  }
  return out;
}

function imageChars(c: LiveCaseState): number {
  return c.messages.reduce((n, m) => n + (m.imageDataUrl?.length ?? 0), 0);
}

/**
 * Saves a case as the most recently updated one (Map order = update order),
 * applies the per-session photo limit, evicts the least recently updated
 * sessions above MAX_SESSIONS and enforces the global photo budget.
 */
function saveCase(next: LiveCaseState): LiveCaseState {
  const container = getStoreContainer();
  const stored: LiveCaseState = {
    ...next,
    messages: keepLastImages(next.messages, MAX_IMAGES_PER_SESSION),
  };
  container.cases.delete(stored.sessionId);
  container.cases.set(stored.sessionId, stored);

  while (container.cases.size > MAX_SESSIONS) {
    const oldestKey = container.cases.keys().next().value;
    if (oldestKey === undefined) break;
    container.cases.delete(oldestKey);
  }

  let total = 0;
  for (const c of container.cases.values()) total += imageChars(c);
  if (total > MAX_TOTAL_IMAGE_CHARS) {
    for (const [key, c] of container.cases) {
      if (total <= MAX_TOTAL_IMAGE_CHARS) break;
      if (key === stored.sessionId) continue;
      const chars = imageChars(c);
      if (chars === 0) continue;
      container.cases.set(key, { ...c, messages: keepLastImages(c.messages, 0) });
      total -= chars;
    }
  }
  return container.cases.get(stored.sessionId) ?? stored;
}

/**
 * Keyword triage for the operator inbox order. Whole words only, so "kind
 * regards" or "sonst" do not raise the severity.
 */
function classifySeverity(text: string): CaseSeverity {
  const lower = text.toLowerCase();
  if (
    /(\bf\.?\s?2[89]\b|no heating|keine heizung|gas smell|gasgeruch|\bsmoke\b|\bfire\b|\bfeuer\b|water leak|wasserleck|locked out|ausgesperrt|bed ?bugs?|bettwanze|asthma|mould|mold|schimmel|\bchild\b|\bkind\b|\bson\b|\bsohn\b|\bbaby\b|15 degrees|15 grad)/i.test(
      lower
    )
  ) {
    return "urgent";
  }
  if (
    /(\bwifi\b|wi-fi|\bwlan\b|internet|cold shower|\bkalt\b|hot water|warmwasser|not clean|dirty|nicht sauber|dreckig|smoke detector|rauchmelder|piept|broken|defekt|heizung|heating)/i.test(
      lower
    )
  ) {
    return "high";
  }
  if (
    /(check-out|checkout|late check|early check|extend|verlängern|stay longer|parking|parkplatz|\bcot\b|babybett|\bdog\b|\bhund\b|\bpet\b|invoice|rechnung)/i.test(
      lower
    )
  ) {
    return "medium";
  }
  if (
    /(luggage|gepäck|trash|müll|quiet hours|ruhezeit|airport|flughafen|\bbike\b|fahrrad)/i.test(
      lower
    )
  ) {
    return "low";
  }
  return "unclear";
}

function severityFromBlueprint(
  blueprint: PatternBlueprint,
  text: string
): CaseSeverity {
  const keyword = classifySeverity(text);
  const rank: Record<CaseSeverity, number> = {
    urgent: 0,
    high: 1,
    medium: 2,
    low: 3,
    unclear: 4,
  };
  // Use the stricter of the keyword triage and the playbook severity, but a
  // general triage plan alone does not make a case look urgent.
  if (blueprint.patternId === "general_triage") return keyword;
  return rank[blueprint.severity] < rank[keyword] ? blueprint.severity : keyword;
}

function initialProgressFor(
  blueprint: PatternBlueprint,
  reportedTime: string,
  time: string
): GuestProgressState {
  return {
    ...blueprint.initialProgress,
    reportedTime,
    // "Cause found" only when the playbook itself starts at step 1 or later.
    causeFoundTime:
      blueprint.initialProgress.currentStep >= 1 ? `TODAY ${time}` : undefined,
    lastUpdatedAt: time,
  };
}

function stampTicketDueTimes(
  tickets: ParallelTicket[],
  baseMs: number,
  forceRefreshOffsets = false
): ParallelTicket[] {
  return tickets.map((t) => ({
    ...t,
    dueAt:
      !forceRefreshOffsets && t.dueAt
        ? t.dueAt
        : typeof t.dueOffsetMin === "number"
          ? new Date(baseMs + t.dueOffsetMin * 60_000).toISOString()
          : t.dueAt,
  }));
}

/** Internal and comms tickets are never guest-visible, whatever the flag says. */
function normalizeVisibility(ticket: ParallelTicket): ParallelTicket {
  if (ticket.track === "internal" || ticket.track === "comms" || ticket.internalOnly) {
    return { ...ticket, guestVisible: false };
  }
  return ticket;
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export function listLiveCases(): LiveCaseState[] {
  return Array.from(getStoreContainer().cases.values());
}

/**
 * Operator inbox list: every case without photo data (only `hasImage`
 * stays). The selected case is sent separately with its photos.
 */
export function listLiveCaseSummaries(): LiveCaseState[] {
  return listLiveCases().map((c) => ({
    ...c,
    messages: c.messages.map(({ imageDataUrl: _img, ...m }) => m),
  }));
}

/** With a sessionId: that session. Without: the most recently updated case (operator default). */
export function getLiveCase(sessionId?: string): LiveCaseState | null {
  const container = getStoreContainer();
  if (sessionId) {
    return container.cases.get(sessionId) ?? null;
  }
  const all = Array.from(container.cases.values());
  if (all.length === 0) return null;
  return all.reduce((latest, c) => (c.updatedAt > latest.updatedAt ? c : latest));
}

export function getLiveCaseBySessionId(sessionId: string): LiveCaseState | null {
  if (!sessionId.trim()) return null;
  return getStoreContainer().cases.get(sessionId.trim()) ?? null;
}

/**
 * Operator actions address a case by its sessionId only. The sequential
 * `CASE-xx` id is a display label: it is never looked up, so nobody can
 * shadow a case by creating a session named like its id.
 */
function findCase(sessionId: string): LiveCaseState | null {
  const key = sessionId.trim();
  if (!key || CASE_ID_RE.test(key)) return null;
  return getStoreContainer().cases.get(key) ?? null;
}

// ---------------------------------------------------------------------------
// Guest-safe projection (WHITELIST)
// ---------------------------------------------------------------------------

export interface GuestSafeLiveCase {
  createdAt: number;
  causeFoundAt?: number;
  dispatchedAt?: number;
  repairedAt?: number;
  guestConfirmedAt?: number;
  lastGuestUpdateAt: number;
  updateIntervalMin: number;
  patternId: ProblemPatternId;
  patternLabel: string;
  tickets: GuestViewTicket[];
  outcomeHeadline?: string;
  customSubline?: string;
  customRightNow?: string;
  handover: boolean;
  dispatchApproved: boolean;
  resolved: boolean;
  progress: GuestProgressState | null;
  approvedTeamMessages: Array<{ id: string; text: string; timestamp: string }>;
  /** Machine timestamp only, so the guest's own reset can send `ifUpdatedAt`. */
  updatedAt: string;
}

function safeText(text: string | undefined): string | undefined {
  const t = text?.trim();
  return t && isGuestSafeFreeText(t) ? t : undefined;
}

/**
 * Builds a NEW object from an explicit list of guest-safe fields. Nothing is
 * spread from the internal state, so a field added to `LiveCaseState` or
 * `ParallelTicket` later never reaches the guest by accident. Tickets keep
 * only their status and guest wording: no owner, team, title, detail, rule,
 * adaptedReason, internalNote, due label or due time. Free-text guest fields
 * pass `isGuestSafeFreeText` (no staff names, costs, codes, invented promises).
 */
export function toGuestSafeLiveCase(liveCase: LiveCaseState | null): GuestSafeLiveCase | null {
  if (!liveCase) return null;
  const tickets: GuestViewTicket[] = liveCase.tickets
    .filter((t) => isGuestVisibleTicket(t))
    .map((t) => {
      const label =
        safeText(t.guestText) ?? safeText(t.guestMilestoneEffect) ?? "Work on your request";
      const ticket: GuestViewTicket = {
        id: t.id,
        track: t.track,
        status: t.status,
        title: label,
        guestMilestoneEffect: label,
        guestVisible: true,
      };
      const guestText = safeText(t.guestText);
      if (guestText) ticket.guestText = guestText;
      const guestAction = safeText(t.guestAction);
      if (guestAction) ticket.guestAction = guestAction;
      const windowLabel = t.windowLabel?.trim();
      if (windowLabel && isConfirmedWindowLabel(windowLabel)) ticket.windowLabel = windowLabel;
      if (t.isPlanB) ticket.isPlanB = true;
      // A Plan B line only once the option is held (ticket done) and approved.
      const planBText = t.status === "done" ? safeText(t.planBText) : undefined;
      if (planBText) ticket.planBText = planBText;
      return ticket;
    });

  return {
    createdAt: liveCase.createdAt,
    causeFoundAt: liveCase.causeFoundAt,
    dispatchedAt: liveCase.dispatchedAt,
    repairedAt: liveCase.repairedAt,
    guestConfirmedAt: liveCase.guestConfirmedAt,
    lastGuestUpdateAt: liveCase.lastGuestUpdateAt,
    updateIntervalMin: liveCase.updateIntervalMin,
    patternId: liveCase.patternId,
    patternLabel: liveCase.patternLabel,
    tickets,
    outcomeHeadline: safeText(liveCase.outcomeHeadline),
    customSubline: safeText(liveCase.customSubline),
    customRightNow: safeText(liveCase.customRightNow),
    handover: liveCase.handover,
    dispatchApproved: liveCase.dispatchApproved,
    resolved: liveCase.resolved,
    progress: liveCase.progress ? { ...liveCase.progress, guestActiveSteps: liveCase.progress.guestActiveSteps.map((s) => ({ ...s })) } : null,
    approvedTeamMessages: liveCase.approvedTeamMessages.map((m) => ({
      id: m.id,
      text: m.text,
      timestamp: m.timestamp,
    })),
    updatedAt: liveCase.updatedAt,
  };
}

// ---------------------------------------------------------------------------
// Reset
// ---------------------------------------------------------------------------

/** Unconditional reset: one session, or every session when no id is given. */
export function resetLiveCases(sessionId?: string): void {
  const container = getStoreContainer();
  if (sessionId) {
    container.cases.delete(sessionId);
  } else {
    // The counter keeps running: a case id is never reused after a clear.
    container.cases.clear();
  }
}

/**
 * Guarded reset. When `ifUpdatedAt` is given, the case is only cleared if it
 * was not changed since the caller last saw it, so a stale tab cannot wipe a
 * newer conversation. Returns false on such a conflict (the route answers 409).
 * With `sessionId` it guards and clears that session; without it, it guards
 * against the most recent case and clears every session (operator reset).
 * Without `ifUpdatedAt` it resets unconditionally.
 */
export function resetLiveCase(ifUpdatedAt?: string, sessionId?: string): boolean {
  const target = sessionId ? getLiveCaseBySessionId(sessionId) : getLiveCase();
  if (ifUpdatedAt !== undefined && target !== null && target.updatedAt !== ifUpdatedAt) {
    return false;
  }
  resetLiveCases(sessionId);
  return true;
}

// ---------------------------------------------------------------------------
// Guest chat turns
// ---------------------------------------------------------------------------

function blueprintFor(existing: Pick<LiveCaseState, "guestFirstName" | "unitName">, combinedText: string): PatternBlueprint {
  // "LIVE" is not a known situation id, so the playbook falls back to keyword
  // detection and, when nothing matches safely, to general triage.
  return createPatternBlueprint(
    "LIVE",
    combinedText.slice(0, 80),
    combinedText,
    existing.guestFirstName || "Guest",
    existing.unitName
  );
}

/**
 * Tickets the plan would start with for this case (or its current tickets
 * once the plan is active). Used by the replanner as its base.
 */
export function prepareBaseTicketsForCase(
  existing: LiveCaseState,
  extraMessageText = ""
): ParallelTicket[] {
  if (existing.planActivated && existing.tickets.length > 0) {
    return existing.tickets.map((t) => ({ ...t }));
  }
  const combinedText = [...existing.messages.map((m) => m.text), extraMessageText].join(" ");
  const blueprint = blueprintFor(existing, combinedText);
  const learnedResult = applyLearnedTicketPatterns({
    tickets: blueprint.initialTickets.map((t) => ({ ...t })),
    unitId: existing.unitId,
    unitName: existing.unitName,
    patternId: blueprint.patternId,
    messageText: combinedText,
  });
  return withShiftOwners(learnedResult.tickets.map(normalizeVisibility), nowHHMM());
}

export function recordDemoChatTurn(params: {
  sessionId?: string;
  unitName?: string;
  userText: string;
  hasImage?: boolean;
  imageDataUrl?: string;
  assistantReply: string;
  handover: boolean;
  sources: string[];
}): LiveCaseState {
  const container = getStoreContainer();
  const sid = params.sessionId?.trim() ?? "";
  // Every turn belongs to an explicit guest session; no shared fallback
  // session, and never an id from the operator case-id space.
  if (!sid) throw new Error("recordDemoChatTurn requires a sessionId.");
  if (CASE_ID_RE.test(sid)) throw new Error("Session id must not look like a case id.");
  const nowMs = Date.now();
  const time = nowHHMM();
  const existing = container.cases.get(sid);

  const userMsg: LiveChatMessage = {
    id: `live-u-${nowMs}`,
    role: "user",
    text: params.userText || "(Photo attached)",
    hasImage: params.hasImage,
    imageDataUrl: params.imageDataUrl,
    timestamp: time,
  };

  const assistantMsg: LiveChatMessage = {
    id: `live-a-${nowMs + 1}`,
    role: "assistant",
    text: params.assistantReply,
    handover: params.handover,
    sources: params.sources,
    timestamp: time,
  };

  const combinedText = [
    ...(existing?.messages.map((m) => m.text) ?? []),
    params.userText,
  ].join(" ");

  // The unit comes from the session (existing case) or the explicit hint the
  // route passes, never from the guest's message text: a guest writing
  // "Studio 11" must not switch the case to another flat.
  const resolvedHierarchy = resolveUnitByHint({
    unitId: existing?.unitId,
    unitName: existing?.unitName || params.unitName || DEFAULT_LIVE_UNIT_NAME,
  });
  const resolvedUnitName = resolvedHierarchy.unit.profile.name;
  const resolvedCityName = resolvedHierarchy.unit.inherited.cityName;

  const activeRsv = loadActiveReservationForUnit(resolvedHierarchy.unitId);
  const guestFullName = existing?.guestName ?? activeRsv?.guest.fullName ?? "Guest";
  const guestFirstName = existing?.guestFirstName ?? activeRsv?.guest.firstName ?? "Guest";
  const reservationId = existing?.reservationId ?? activeRsv?.resourceId ?? "walk-in";
  const stayDatesLabel =
    existing?.stayDatesLabel ??
    (activeRsv ? formatReservationStayDates(activeRsv) : "Current stay");
  const partySizeLabel =
    existing?.partySizeLabel ??
    (activeRsv ? formatReservationPartySize(activeRsv) : "Active stay");
  const nightlyRateEur = existing?.nightlyRateEur ?? activeRsv?.pricing.nightlyRate;
  const channelName = existing?.channelName ?? activeRsv?.channelName ?? "direct";

  const blueprint = blueprintFor(
    { guestFirstName, unitName: resolvedUnitName },
    combinedText
  );

  const isHandedOver = Boolean(existing?.handover || params.handover);
  const shouldActivatePlan = Boolean(existing?.planActivated || isHandedOver);

  let appliedLearnings = existing?.appliedLearnings ?? [];
  let nextTickets: ParallelTicket[] = [];

  if (existing?.planActivated) {
    nextTickets = existing.tickets;
  } else if (shouldActivatePlan) {
    const learnedResult = applyLearnedTicketPatterns({
      tickets: blueprint.initialTickets.map((t) => ({
        ...t,
        status: "queued" as const,
      })),
      unitId: resolvedHierarchy.unitId,
      unitName: resolvedUnitName,
      patternId: blueprint.patternId,
      messageText: combinedText,
    });
    nextTickets = stampTicketDueTimes(
      withShiftOwners(learnedResult.tickets.map(normalizeVisibility), time),
      nowMs
    );
    appliedLearnings = learnedResult.appliedEntries.map((e) => e.title);
  }

  const reopeningResolvedCase = Boolean(existing?.resolved && params.handover);
  const startsAtCauseFound = blueprint.initialProgress.currentStep >= 1;
  const nextProgress: GuestProgressState | null = reopeningResolvedCase
    ? existing?.progress
      ? {
          ...existing.progress,
          currentStep: 2,
          fixedTime: undefined,
          confirmedTime: undefined,
          awaitingGuestConfirmation: false,
          updateCount: existing.progress.updateCount + 1,
          lastUpdatedAt: time,
        }
      : null
    : (existing?.progress ??
      (shouldActivatePlan
        ? initialProgressFor(blueprint, existing?.messages[0]?.timestamp ?? time, time)
        : null));

  const id = existing?.id ?? `CASE-${String(container.counter++).padStart(2, "0")}`;
  const patternId = existing?.planActivated ? existing.patternId : blueprint.patternId;
  const patternLabel = existing?.planActivated ? existing.patternLabel : blueprint.patternLabel;

  const nextState: LiveCaseState = {
    id,
    sessionId: sid,
    createdAt: existing?.createdAt ?? nowMs,
    causeFoundAt:
      existing?.causeFoundAt ??
      (shouldActivatePlan && startsAtCauseFound ? nowMs : undefined),
    dispatchedAt: existing?.dispatchedAt,
    repairedAt: reopeningResolvedCase ? undefined : existing?.repairedAt,
    guestConfirmedAt: reopeningResolvedCase ? undefined : existing?.guestConfirmedAt,
    lastGuestUpdateAt: existing?.lastGuestUpdateAt ?? nowMs,
    updateIntervalMin: existing?.updateIntervalMin ?? 30,
    unitId: resolvedHierarchy.unitId,
    unitName: resolvedUnitName,
    cityName: resolvedCityName,
    reservationId,
    guestName: guestFullName,
    guestFirstName,
    stayDatesLabel,
    partySizeLabel,
    nightlyRateEur,
    channelName,
    patternId,
    patternLabel,
    severity: severityFromBlueprint(blueprint, combinedText),
    scope: existing?.planActivated ? existing.scope : blueprint.scope,
    messages: [...(existing?.messages ?? []), userMsg, assistantMsg].slice(-MAX_MESSAGES),
    handover: isHandedOver,
    planActivated: shouldActivatePlan,
    dispatchApproved: existing?.dispatchApproved ?? false,
    resolved: reopeningResolvedCase ? false : (existing?.resolved ?? false),
    tickets: nextTickets,
    appliedLearnings,
    planUpdatedReason: existing?.planUpdatedReason,
    outcomeHeadline: existing?.outcomeHeadline,
    customSubline: existing?.customSubline,
    customRightNow: existing?.customRightNow,
    progress: nextProgress,
    pendingGuestUpdates: existing?.pendingGuestUpdates ?? [],
    approvedTeamMessages: existing?.approvedTeamMessages ?? [],
    updatedAt: new Date(nowMs).toISOString(),
  };

  return saveCase(nextState);
}

/**
 * Result of the deterministic replanner (lib/case-replanner.ts). It only
 * changes status, due label and notes of existing tickets; guest-facing text
 * is a DRAFT for Guest Communication to approve in /company.
 */
export interface CaseReplanPayload {
  /** Immediate, fixed acknowledgement to the guest (no times, no promises). */
  reply: string;
  language: "en" | "de";
  severity: CaseSeverity;
  /** Operator-only reason shown in /company. */
  planUpdatedReason: string;
  /** Kept for compatibility; the deterministic replanner leaves these empty. */
  outcomeHeadline: string;
  customSubline: string;
  customRightNow: string;
  sources: string[];
  updatedTickets: ParallelTicket[];
  /** Always false from the deterministic replanner: only the team marks a fix. */
  markReadyToConfirm?: boolean;
  /** Re-open a resolved case (guest says the problem is back). */
  reopen?: boolean;
  /** Draft for Guest Communication approval, built by lib/guest-safe-draft. */
  guestDraft?: {
    ticketId: string;
    internalReply: string;
    draft: string;
    targetStep: number;
    targetTimeWindow?: string;
  };
}

export function recordReplannedChatTurn(params: {
  sessionId: string;
  userText: string;
  hasImage?: boolean;
  imageDataUrl?: string;
  replan: CaseReplanPayload;
}): LiveCaseState | null {
  const existing = getStoreContainer().cases.get(params.sessionId);
  if (!existing) return null;

  const nowMs = Date.now();
  const time = nowHHMM();

  const userMsg: LiveChatMessage = {
    id: `live-u-${nowMs}`,
    role: "user",
    text: params.userText || "(Photo attached)",
    hasImage: params.hasImage,
    imageDataUrl: params.imageDataUrl,
    timestamp: time,
  };

  const assistantMsg: LiveChatMessage = {
    id: `live-a-${nowMs + 1}`,
    role: "assistant",
    text: params.replan.reply,
    handover: true,
    sources: params.replan.sources,
    timestamp: time,
  };

  const combinedText = [...existing.messages.map((m) => m.text), params.userText].join(" ");
  const blueprint = blueprintFor(existing, combinedText);

  // Only existing tickets survive (no new tickets from a replan), and internal
  // tickets stay internal.
  const existingIds = new Set(
    (existing.tickets.length > 0 ? existing.tickets : params.replan.updatedTickets).map(
      (t) => t.id
    )
  );
  const normalizedTickets = stampTicketDueTimes(
    params.replan.updatedTickets.filter((t) => existingIds.has(t.id)).map(normalizeVisibility),
    nowMs
  );

  const severityRank: Record<CaseSeverity, number> = {
    urgent: 0,
    high: 1,
    medium: 2,
    low: 3,
    unclear: 4,
  };
  const nextSeverity =
    severityRank[params.replan.severity] < severityRank[existing.severity]
      ? params.replan.severity
      : existing.severity;

  const baseProgress =
    existing.progress ??
    initialProgressFor(blueprint, existing.messages[0]?.timestamp ?? time, time);

  const reopen = Boolean(params.replan.reopen && existing.resolved);
  const pending: LivePendingGuestDraft[] = params.replan.guestDraft
    ? [
        {
          id: `live-draft-${nowMs}`,
          ticketId: params.replan.guestDraft.ticketId,
          department:
            normalizedTickets.find((t) => t.id === params.replan.guestDraft?.ticketId)?.team ??
            "Guest Communication",
          author: guestCommunicationOnShift(time),
          internalReply: params.replan.guestDraft.internalReply,
          guestMessageDraft: params.replan.guestDraft.draft,
          targetStep: params.replan.guestDraft.targetStep,
          targetTimeWindow: params.replan.guestDraft.targetTimeWindow,
          createdAt: time,
        },
        ...existing.pendingGuestUpdates,
      ]
    : existing.pendingGuestUpdates;

  const updated: LiveCaseState = {
    ...existing,
    repairedAt: reopen ? undefined : existing.repairedAt,
    guestConfirmedAt: reopen ? undefined : existing.guestConfirmedAt,
    patternId: existing.planActivated ? existing.patternId : blueprint.patternId,
    patternLabel: existing.planActivated ? existing.patternLabel : blueprint.patternLabel,
    severity: nextSeverity,
    handover: true,
    planActivated: true,
    resolved: reopen ? false : existing.resolved,
    tickets: normalizedTickets,
    planUpdatedReason: params.replan.planUpdatedReason || existing.planUpdatedReason,
    messages: [...existing.messages, userMsg, assistantMsg].slice(-MAX_MESSAGES),
    // The guest card does not change until Guest Communication approves a draft.
    progress: reopen
      ? {
          ...baseProgress,
          currentStep: Math.min(baseProgress.currentStep, 2),
          fixedTime: undefined,
          confirmedTime: undefined,
          awaitingGuestConfirmation: false,
          updateCount: baseProgress.updateCount + 1,
          lastUpdatedAt: time,
        }
      : baseProgress,
    pendingGuestUpdates: pending,
    updatedAt: new Date(nowMs).toISOString(),
  };

  return saveCase(updated);
}

// ---------------------------------------------------------------------------
// Operator actions
// ---------------------------------------------------------------------------

export function generateLivePlanManually(
  caseKey: string,
  handoverSummary?: string
): LiveCaseState | null {
  const existing = findCase(caseKey);
  if (!existing) return null;
  if (existing.planActivated) return existing;

  const nowMs = Date.now();
  const combinedText = [...existing.messages.map((m) => m.text), handoverSummary ?? ""]
    .filter(Boolean)
    .join(" ");
  const blueprint = blueprintFor(existing, combinedText);
  const learnedResult = applyLearnedTicketPatterns({
    tickets: blueprint.initialTickets.map((t) => ({
      ...t,
      status: "queued" as const,
    })),
    unitId: existing.unitId,
    unitName: existing.unitName,
    patternId: blueprint.patternId,
    messageText: combinedText,
  });
  const time = nowHHMM();
  const startsAtCauseFound = blueprint.initialProgress.currentStep >= 1;

  return saveCase({
    ...existing,
    handover: true,
    causeFoundAt: existing.causeFoundAt ?? (startsAtCauseFound ? nowMs : undefined),
    patternId: blueprint.patternId,
    patternLabel: blueprint.patternLabel,
    severity: severityFromBlueprint(blueprint, combinedText),
    scope: blueprint.scope,
    planActivated: true,
    dispatchApproved: false,
    // The guest's own summary is untrusted text: operator-only, never on the card.
    planUpdatedReason: handoverSummary
      ? `Guest confirmed human handover after the chat checks: ${handoverSummary.slice(0, 300)}`
      : existing.planUpdatedReason,
    tickets: stampTicketDueTimes(
      withShiftOwners(learnedResult.tickets.map(normalizeVisibility), time),
      nowMs
    ),
    appliedLearnings: learnedResult.appliedEntries.map((e) => e.title),
    progress: initialProgressFor(blueprint, existing.messages[0]?.timestamp ?? time, time),
    updatedAt: new Date(nowMs).toISOString(),
  });
}

export function approveLiveDispatch(caseKey: string): LiveCaseState | null {
  const existing = findCase(caseKey);
  if (!existing || !existing.planActivated) return existing;

  const nowMs = Date.now();
  const time = nowHHMM();
  return saveCase({
    ...existing,
    dispatchApproved: true,
    dispatchedAt: existing.dispatchedAt ?? nowMs,
    lastGuestUpdateAt: nowMs,
    tickets: existing.tickets.map((t) => {
      // Compensation waits for the fix (HOW_WE_WORK: fix first, compensate second).
      const gatedOnFix =
        t.team === "Guest Experience" ||
        /AFTER FIX/i.test(t.dueLabel) ||
        (t.track === "internal" && t.status === "queued" && /compensat/i.test(t.title));
      const shouldStartNow = t.status === "queued" && !gatedOnFix;
      return {
        ...t,
        status: shouldStartNow ? ("in_progress" as const) : t.status,
        dueAt:
          typeof t.dueOffsetMin === "number"
            ? new Date(nowMs + t.dueOffsetMin * 60_000).toISOString()
            : t.dueAt,
        adaptedReason: shouldStartNow
          ? `Approved & dispatched by Guest Communication (${time})`
          : t.adaptedReason,
      };
    }),
    progress: existing.progress
      ? {
          ...existing.progress,
          currentStep: Math.max(existing.progress.currentStep, 2),
          helpOnTheWayTime: `TODAY ${time}`,
          updateCount: existing.progress.updateCount + 1,
          lastUpdatedAt: time,
          lastUpdateNotice: "Team dispatched across parallel tracks",
        }
      : null,
    updatedAt: new Date(nowMs).toISOString(),
  });
}

/**
 * A department reports back. The reply stays internal; the guest text is a
 * draft from lib/guest-safe-draft (no words of the reply are copied) that
 * Guest Communication approves or edits before anything reaches the guest.
 */
export function submitLiveDepartmentReply(
  caseKey: string,
  ticketId: string,
  rawInternalReply: string
): LiveCaseState | null {
  const existing = findCase(caseKey);
  const internalReply = rawInternalReply.trim();
  if (!existing) return null;

  const ticket = existing.tickets.find((t) => t.id === ticketId);
  if (!ticket || !internalReply) return existing;

  const time = nowHHMM();
  const { draft, targetStep, targetTimeWindow } = formatGuestSafeDraft(
    ticket.team,
    internalReply,
    ticket
  );

  const guestMsgText = existing.messages
    .filter((m) => m.role === "user")
    .map((m) => m.text)
    .join(" ");
  const distilled = learnFromOperationalUpdate({
    caseId: existing.id,
    unitName: existing.unitName,
    scope: existing.scope,
    patternId: existing.patternId,
    guestMessagesText: guestMsgText,
    internalNote: internalReply,
    approvedGuestReply: draft,
    autoApprove: false,
  });

  const newDraft: LivePendingGuestDraft = {
    id: `live-draft-${Date.now()}`,
    ticketId,
    department: ticket.team,
    author: ticket.owner,
    internalReply,
    guestMessageDraft: draft,
    targetStep,
    targetTimeWindow,
    learnedEntryId: distilled && distilled.status === "proposed" ? distilled.id : undefined,
    createdAt: time,
  };

  return saveCase({
    ...existing,
    tickets: existing.tickets.map((t) =>
      t.id === ticketId
        ? {
            ...t,
            internalNote: internalReply,
            adaptedReason: `${ticket.team} replied at ${time} (awaiting GC approval)`,
          }
        : t
    ),
    pendingGuestUpdates: [newDraft, ...existing.pendingGuestUpdates],
    updatedAt: new Date().toISOString(),
  });
}

/** "TODAY 16:00" style windows from guest-safe-draft that are confirmed (not offered). */
function confirmedWindowLabel(targetTimeWindow?: string): string | undefined {
  if (!targetTimeWindow) return undefined;
  const m = /^(TODAY|TOMORROW|MON|TUE|WED|THU|FRI|SAT|SUN) ([0-2]\d:[0-5]\d)$/.exec(
    targetTimeWindow
  );
  if (!m) return undefined;
  const day =
    m[1] === "TODAY" ? "Today" : m[1] === "TOMORROW" ? "Tomorrow" : m[1].charAt(0) + m[1].slice(1).toLowerCase();
  return `${day} ${m[2]}`;
}

export function approveLiveGuestDraft(
  caseKey: string,
  draftId: string,
  editedText?: string
): LiveCaseState | null {
  const existing = findCase(caseKey);
  if (!existing || !existing.progress) return existing;

  const draft = existing.pendingGuestUpdates.find((d) => d.id === draftId);
  if (!draft) return existing;

  const nowMs = Date.now();
  const time = nowHHMM();
  const finalText = (editedText ?? draft.guestMessageDraft).trim();
  if (!finalText) return existing;

  const teamMsg: LiveChatMessage = {
    id: `live-team-${nowMs}`,
    role: "team",
    text: finalText,
    timestamp: time,
    sources: [],
  };

  const prevWindow = existing.progress.helpOnTheWayTime;
  const windowChanged =
    Boolean(prevWindow) && Boolean(draft.targetTimeWindow) && prevWindow !== draft.targetTimeWindow;

  const draftTicket = existing.tickets.find((t) => t.id === draft.ticketId);
  const ticketDone = draft.targetStep >= 3;
  const isPrimaryRepairDraft = Boolean(
    draftTicket &&
      draftTicket.track === "repair" &&
      !draftTicket.isPlanB &&
      isGuestVisibleTicket(draftTicket) &&
      ticketDone
  );
  const otherOpenRepairExists = existing.tickets.some(
    (t) =>
      t.id !== draft.ticketId &&
      t.track === "repair" &&
      !t.isPlanB &&
      isGuestVisibleTicket(t) &&
      t.status !== "done"
  );
  const markCaseReadyToConfirm = isPrimaryRepairDraft && !otherOpenRepairExists;
  const effectiveTargetStep = markCaseReadyToConfirm ? 3 : Math.min(draft.targetStep, 2);
  const windowLabel = confirmedWindowLabel(draft.targetTimeWindow);
  const internal = draftTicket ? isInternalTicket(draftTicket) : false;

  const updated: LiveCaseState = {
    ...existing,
    lastGuestUpdateAt: nowMs,
    repairedAt: markCaseReadyToConfirm ? nowMs : existing.repairedAt,
    tickets: existing.tickets.map((t) =>
      t.id === draft.ticketId
        ? {
            ...t,
            status: ticketDone ? ("done" as const) : t.status === "done" ? t.status : ("in_progress" as const),
            windowLabel: windowLabel ?? t.windowLabel,
            adaptedReason: `Guest update approved & sent (${time})`,
          }
        : t
    ),
    progress: internal
      ? {
          ...existing.progress,
          updateCount: existing.progress.updateCount + 1,
          lastUpdatedAt: time,
          lastUpdateNotice: `Update approved & sent (${time})`,
        }
      : {
          ...existing.progress,
          currentStep: Math.max(existing.progress.currentStep, effectiveTargetStep),
          previousHelpWindow: windowChanged ? prevWindow : existing.progress.previousHelpWindow,
          helpOnTheWayTime:
            effectiveTargetStep === 2 && draft.targetTimeWindow
              ? draft.targetTimeWindow
              : existing.progress.helpOnTheWayTime,
          fixedTime: markCaseReadyToConfirm ? `TODAY ${time}` : existing.progress.fixedTime,
          awaitingGuestConfirmation: markCaseReadyToConfirm
            ? true
            : existing.progress.awaitingGuestConfirmation,
          guestStatusLine: finalText,
          updateCount: existing.progress.updateCount + 1,
          lastUpdatedAt: time,
          lastUpdateNotice: `Update approved & sent (${time})`,
        },
    pendingGuestUpdates: existing.pendingGuestUpdates.filter((d) => d.id !== draftId),
    approvedTeamMessages: [...existing.approvedTeamMessages, teamMsg],
    messages: [...existing.messages, teamMsg].slice(-MAX_MESSAGES),
    updatedAt: new Date(nowMs).toISOString(),
  };
  saveCase(updated);

  const wasEditedByHuman =
    typeof editedText === "string" &&
    editedText.trim().length > 0 &&
    editedText.trim() !== draft.guestMessageDraft.trim();

  if (wasEditedByHuman) {
    const guestMsgText = existing.messages
      .filter((m) => m.role === "user")
      .map((m) => m.text)
      .join(" ");
    learnFromOperationalUpdate({
      caseId: existing.id,
      unitName: existing.unitName,
      scope: existing.scope,
      patternId: existing.patternId,
      guestMessagesText: guestMsgText,
      internalNote: draft.internalReply,
      approvedGuestReply: finalText,
      autoApprove: false,
    });
  }

  return updated;
}

export function dismissLiveGuestDraft(caseKey: string, draftId: string): LiveCaseState | null {
  const existing = findCase(caseKey);
  if (!existing) return null;

  const targetDraft = existing.pendingGuestUpdates.find((d) => d.id === draftId);
  if (!targetDraft) return existing;
  if (targetDraft?.learnedEntryId) {
    deleteLearnedEntry(targetDraft.learnedEntryId);
  }

  return saveCase({
    ...existing,
    pendingGuestUpdates: existing.pendingGuestUpdates.filter((d) => d.id !== draftId),
    updatedAt: new Date().toISOString(),
  });
}

export function confirmLiveGuestResolution(caseKey: string): LiveCaseState | null {
  const existing = findCase(caseKey);
  if (!existing || !existing.progress) return existing;

  const nowMs = Date.now();
  const time = nowHHMM();
  const confirmMsg: LiveChatMessage = {
    id: `live-guest-confirm-${nowMs}`,
    role: "user",
    text: "Confirmed, everything is resolved now. Thank you.",
    timestamp: time,
  };

  const replyMsg: LiveChatMessage = {
    id: `live-team-thanks-${nowMs + 1}`,
    role: "team",
    text: "Thank you for confirming. Enjoy the rest of your stay.",
    timestamp: time,
  };

  return saveCase({
    ...existing,
    resolved: true,
    repairedAt: existing.repairedAt ?? nowMs,
    guestConfirmedAt: nowMs,
    lastGuestUpdateAt: nowMs,
    tickets: existing.tickets.map((t) =>
      !t.isPlanB && isGuestVisibleTicket(t) && (t.track === "bridge" || t.track === "repair")
        ? { ...t, status: "done" as const }
        : t
    ),
    progress: {
      ...existing.progress,
      currentStep: 4,
      confirmedTime: `TODAY ${time}`,
      awaitingGuestConfirmation: false,
      nowCardEyebrow: "Confirmed by you",
      nowCardBody: "Thank you for confirming. We hope you enjoy the rest of your stay.",
      guestStatusLine: "Resolved and confirmed by you.",
      guestActiveSteps: existing.progress.guestActiveSteps.map((s) => ({
        ...s,
        state: "done",
      })),
      updateCount: existing.progress.updateCount + 1,
      lastUpdatedAt: time,
      lastUpdateNotice: "Confirmed by you",
    },
    approvedTeamMessages: [...existing.approvedTeamMessages, replyMsg],
    messages: [...existing.messages, confirmMsg, replyMsg].slice(-MAX_MESSAGES),
    updatedAt: new Date(nowMs).toISOString(),
  });
}

export function reopenLiveGuestResolution(caseKey: string): LiveCaseState | null {
  const existing = findCase(caseKey);
  if (!existing || !existing.progress) return existing;

  const nowMs = Date.now();
  const time = nowHHMM();
  const reopenMsg: LiveChatMessage = {
    id: `live-guest-notyet-${nowMs}`,
    role: "user",
    text: "Not yet. The issue is still not resolved on our side.",
    timestamp: time,
  };

  const primaryRepairIdx = existing.tickets.findIndex(
    (t) => t.track === "repair" && !t.isPlanB && isGuestVisibleTicket(t)
  );
  const fallbackBridgeIdx =
    primaryRepairIdx >= 0
      ? -1
      : existing.tickets.findIndex(
          (t) => t.track === "bridge" && !t.isPlanB && isGuestVisibleTicket(t)
        );
  const reopenTargetIdx = primaryRepairIdx >= 0 ? primaryRepairIdx : fallbackBridgeIdx;

  return saveCase({
    ...existing,
    resolved: false,
    repairedAt: undefined,
    guestConfirmedAt: undefined,
    tickets: existing.tickets.map((t, idx) =>
      idx === reopenTargetIdx
        ? {
            ...t,
            status: "in_progress" as const,
            // The job was closed but the problem is still there (HOW_WE_WORK 7, What often goes wrong).
            adaptedReason: `Reopened by guest (${time}): problem still there (HOW_WE_WORK 7, What often goes wrong)`,
          }
        : t
    ),
    progress: {
      ...existing.progress,
      currentStep: 2,
      fixedTime: undefined,
      confirmedTime: undefined,
      awaitingGuestConfirmation: false,
      updateCount: existing.progress.updateCount + 1,
      lastUpdatedAt: time,
    },
    messages: [...existing.messages, reopenMsg].slice(-MAX_MESSAGES),
    updatedAt: new Date(nowMs).toISOString(),
  });
}

export function sendLiveTeamMessage(caseKey: string, rawText: string): LiveCaseState | null {
  const existing = findCase(caseKey);
  const text = rawText.trim();
  if (!existing || !text) return existing;

  const nowMs = Date.now();
  const time = nowHHMM();
  const teamMsg: LiveChatMessage = {
    id: `live-team-direct-${nowMs}`,
    role: "team",
    text,
    timestamp: time,
    sources: [],
  };

  return saveCase({
    ...existing,
    lastGuestUpdateAt: nowMs,
    messages: [...existing.messages, teamMsg].slice(-MAX_MESSAGES),
    approvedTeamMessages: [...existing.approvedTeamMessages, teamMsg],
    updatedAt: new Date(nowMs).toISOString(),
  });
}

export function editLiveTicket(
  caseKey: string,
  ticketId: string,
  patch: {
    title?: string;
    detail?: string;
    track?: TicketTrack;
    team?: ArbioTeam;
    owner?: string;
    dueLabel?: string;
  }
): LiveCaseState | null {
  const existing = findCase(caseKey);
  if (!existing) return null;

  const beforeTicket = existing.tickets.find((t) => t.id === ticketId);

  const updated = saveCase({
    ...existing,
    tickets: existing.tickets.map((t) =>
      t.id === ticketId
        ? normalizeVisibility({
            ...t,
            ...patch,
            adaptedReason: "Edited by Guest Communication",
          })
        : t
    ),
    updatedAt: new Date().toISOString(),
  });

  if (beforeTicket) {
    learnFromTicketEdit({
      caseId: existing.id,
      unitName: existing.unitName,
      scope: existing.scope,
      patternId: existing.patternId,
      messageContext: existing.messages.map((m) => m.text).join(" "),
      beforeTicket,
      patch,
    });
  }

  return updated;
}

export function deleteLiveTicket(caseKey: string, ticketId: string): LiveCaseState | null {
  const existing = findCase(caseKey);
  if (!existing) return null;

  const deletedTicket = existing.tickets.find((t) => t.id === ticketId);

  const updated = saveCase({
    ...existing,
    tickets: existing.tickets.filter((t) => t.id !== ticketId),
    updatedAt: new Date().toISOString(),
  });

  if (deletedTicket) {
    learnFromTicketDeletion({
      caseId: existing.id,
      unitName: existing.unitName,
      scope: existing.scope,
      patternId: existing.patternId,
      messageContext: existing.messages.map((m) => m.text).join(" "),
      deletedTicket,
    });
  }

  return updated;
}

export function addLiveTicket(
  caseKey: string,
  input: {
    title: string;
    detail: string;
    track: TicketTrack;
    team: ArbioTeam;
    owner: string;
    dueLabel: string;
    rule?: string;
  }
): LiveCaseState | null {
  const existing = findCase(caseKey);
  if (!existing) return null;

  const nowMs = Date.now();
  const isGuestFacingTrack = input.track === "bridge" || input.track === "repair";

  // No automatic due time: an operator task gets a time only when someone sets one.
  const newTicket: ParallelTicket = normalizeVisibility({
    id: `tkt-custom-${nowMs}`,
    track: input.track,
    team: input.team,
    owner: input.owner,
    title: input.title.trim(),
    detail: input.detail.trim() || input.title.trim(),
    status: existing.dispatchApproved ? "in_progress" : "queued",
    dueLabel: input.dueLabel.trim() || "TODAY",
    rule: input.rule?.trim() || "Manual addition",
    adaptedReason: "Added by Guest Communication",
    // Never derived from the operator-typed title (it can hold names, codes
    // or times): the guest sees fixed wording until someone writes guestText.
    guestMilestoneEffect: "Work on your request",
    // Operator-typed titles can hold names or costs: the guest card shows the
    // ticket only after its guest wording passes the guest-safe text check.
    guestVisible: isGuestFacingTrack,
  });

  const updated = saveCase({
    ...existing,
    planActivated: true,
    tickets: [...existing.tickets, newTicket],
    updatedAt: new Date(nowMs).toISOString(),
  });

  learnFromTicketAddition({
    caseId: existing.id,
    unitName: existing.unitName,
    scope: existing.scope,
    patternId: existing.patternId,
    messageContext: existing.messages.map((m) => m.text).join(" "),
    addedTicket: {
      title: newTicket.title,
      detail: newTicket.detail,
      track: newTicket.track,
      team: newTicket.team,
      owner: newTicket.owner,
      dueLabel: newTicket.dueLabel,
      rule: newTicket.rule,
    },
  });

  return updated;
}

export function replaceLiveTickets(caseKey: string, tickets: ParallelTicket[]): LiveCaseState | null {
  const existing = findCase(caseKey);
  if (!existing) return null;

  const nowMs = Date.now();
  const stamped = stampTicketDueTimes(tickets.map(normalizeVisibility), nowMs);
  const updated = saveCase({
    ...existing,
    planActivated: true,
    tickets: stamped,
    updatedAt: new Date(nowMs).toISOString(),
  });

  learnFromTicketReplace({
    caseId: existing.id,
    unitName: existing.unitName,
    scope: existing.scope,
    patternId: existing.patternId,
    messageContext: existing.messages.map((m) => m.text).join(" "),
    beforeTickets: existing.tickets,
    afterTickets: stamped,
  });

  return updated;
}

export function updateLiveTicketStatus(
  caseKey: string,
  ticketId: string,
  status: TicketStatus
): LiveCaseState | null {
  const existing = findCase(caseKey);
  if (!existing || !existing.progress) return existing;

  const nowMs = Date.now();
  const time = nowHHMM();
  const nextTickets = existing.tickets.map((t) =>
    t.id === ticketId
      ? {
          ...t,
          status,
          adaptedReason: `Status updated (${status.replace("_", " ")})`,
        }
      : t
  );
  const changed = nextTickets.find((t) => t.id === ticketId);
  if (!changed) return existing;

  // Internal / comms / non-guest-visible ticket updates never touch the guest card.
  if (isInternalTicket(changed)) {
    return saveCase({
      ...existing,
      tickets: nextTickets,
      updatedAt: new Date(nowMs).toISOString(),
    });
  }

  const guestVisibleTickets = nextTickets.filter((t) => isGuestVisibleTicket(t) && !t.isPlanB);
  const allGuestVisibleDone =
    guestVisibleTickets.length > 0 && guestVisibleTickets.every((t) => t.status === "done");

  return saveCase({
    ...existing,
    repairedAt: allGuestVisibleDone
      ? (existing.repairedAt ?? nowMs)
      : status !== "done"
        ? undefined
        : existing.repairedAt,
    resolved: allGuestVisibleDone ? existing.resolved : false,
    tickets: nextTickets,
    progress: syncGuestProgressFromTicketUpdate(changed, nextTickets, existing.progress, time),
    updatedAt: new Date(nowMs).toISOString(),
  });
}

/**
 * Applies a data-backed operational event (SITUATIONS.md / data/situations.json,
 * mirrored in lib/playbooks.ts) to a live case: ticket status, due label and
 * notes change through the playbook reducer. The guest card only changes for
 * guest-relevant events; any team message becomes a pending DRAFT for Guest
 * Communication, never a sent message.
 */
export function applyLiveOperationalEvent(
  caseKey: string,
  event: OperationalEvent
): LiveCaseState | null {
  const existing = findCase(caseKey);
  if (!existing || !existing.progress) return existing;
  // Idempotent: replaying the same event adds no second draft or note.
  if (existing.appliedEventIds?.includes(event.id)) return existing;

  const nowMs = Date.now();
  const time = nowHHMM();
  const { tickets, progress } = applyOperationalEvent(event, existing.tickets, existing.progress);
  const draftTicket =
    tickets.find((t) => t.track === "repair" && isGuestVisibleTicket(t)) ??
    tickets.find((t) => isGuestVisibleTicket(t));
  const pending: LivePendingGuestDraft[] =
    event.teamMessage && draftTicket
      ? [
          {
            id: `live-draft-${nowMs}`,
            ticketId: draftTicket.id,
            department: "Guest Communication",
            author: guestCommunicationOnShift(time),
            // Operator hint: the timeline is the SITUATIONS.md scenario day,
            // while the live clock and chat times are real Berlin time.
            internalReply: `Scenario event ${event.timeShort} (SITUATIONS.md, Sat 28.11.); times in this draft are scenario times, the live clock is real Berlin time (now ${time}). Check before approving. ${event.description}`,
            guestMessageDraft: event.teamMessage,
            targetStep: Math.min(progress.currentStep, 2),
            targetTimeWindow: progress.helpOnTheWayTime,
            createdAt: time,
          },
          ...existing.pendingGuestUpdates,
        ]
      : existing.pendingGuestUpdates;

  return saveCase({
    ...existing,
    tickets,
    // The guest card does not change here: the guest hears about the event
    // only through the draft, once Guest Communication approves it.
    progress: { ...existing.progress, lastUpdatedAt: time },
    planUpdatedReason: `${event.label} (scenario time)`,
    pendingGuestUpdates: pending,
    appliedEventIds: [...(existing.appliedEventIds ?? []), event.id],
    updatedAt: new Date(nowMs).toISOString(),
  });
}
