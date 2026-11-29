import { evaluateCaseClosure } from "@/lib/case-closure";
import {
  formatReservationPartySize,
  formatReservationStayDates,
  loadActiveReservationForUnit,
  loadUnitWithInheritance,
} from "@/lib/data";
import { buildSectionPlan, matchPlanSection } from "@/lib/section-plan";
import {
  applyOperationalEvent,
  cityForUnit,
  createPatternBlueprint,
  heatingTypeFromTechnical,
  type HeatingType,
  detectSafetySignal,
  guestPatternLabel,
  isGuestVisibleTicket,
  isInternalTicket,
  ownerForTeamAt,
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
  isPastTimeWindow,
  stripPastTimes,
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
 * Guest Communication and Central Ops ticket owners follow the clock
 * (`ownerForTeamAt` in lib/playbooks.ts): Lena 07:00 to 15:00, Tomás 15:00 to
 * 23:00, Marek 23:00 to 07:00; Felix (Central Ops) 09:00 to 17:00, outside
 * these hours Guest Communication carries his tickets. Owners are re-checked
 * on every store write and on operator reads (`refreshLiveShiftOwners`), so
 * a shift change moves the tickets. Property Management on call and the
 * technician are the Saturday roster for the unit's city, whatever the real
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

export interface LiveSafetyCheck {
  at: string;
  verdict: "danger" | "urgent" | "access" | "clear";
  /** Model probability (0 to 1), or null when the keywords decided alone. */
  probability: number | null;
  source: "rules" | "model" | "fallback";
  category: string | null;
  summary: string | null;
  matches: string[];
}

export interface LiveChatMessage {
  id: string;
  role: "user" | "assistant" | "team";
  text: string;
  hasImage?: boolean;
  imageDataUrl?: string;
  timestamp: string;
  handover?: boolean;
  sources?: string[];
  /** Person who wrote a team message. Unset for guest and AI messages. */
  author?: string;
}

export interface LivePendingGuestDraft {
  id: string;
  ticketId: string;
  /** Team of the ticket the draft belongs to. */
  department: ArbioTeam;
  author: string;
  /**
   * Team of `author`, which can differ from `department` (a replanner or
   * event draft on a Property Management ticket is written by Guest
   * Communication).
   */
  authorTeam?: ArbioTeam;
  internalReply: string;
  guestMessageDraft: string;
  targetStep: number;
  targetTimeWindow?: string;
  learnedEntryId?: string;
  createdAt: string;
  /** Set for an event draft whose event established the cause (provider outage, building notice). */
  establishesCause?: boolean;
  /** The draft withdraws a time the guest was told (lib/guest-safe-draft RETRACTION). */
  retractsWindow?: boolean;
  /**
   * Who wrote the guest wording: "model" (lib/guest-draft-writer, checked)
   * or "rules" (lib/guest-safe-draft). Either way it is a draft that Guest
   * Communication can edit before approving.
   */
  draftSource?: "model" | "rules";
  /** The rule-based draft, kept when the model wording replaced it. */
  ruleDraft?: string;
  /** Operator-only: why the model wording was not used. */
  draftNote?: string;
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
  /**
   * Where the ticket plan came from: "rules" (playbooks and HOW_WE_WORK
   * steps, lib/section-plan.ts) or "model" (Gemini, lib/live-plan.ts, with
   * its citations checked). Missing means "rules".
   */
  planSource?: "rules" | "model";
  /** Model id of a model plan. */
  planModel?: string;
  /** Model plan steps whose citation did not pass the check. */
  planCitationIssues?: number;
  /** Operator-only: safety checks of the last guest messages (lib/safety-assessor.ts), newest last. */
  safetyChecks?: LiveSafetyCheck[];
  /**
   * Operator-only one-line plan summary (set when a plan starts or switches).
   * Never overwritten by guest drafts; the plan card shows this, not the
   * last message to the guest.
   */
  planSummary?: string;
  /** When a safety report switched the case to the emergency plan (HOW_WE_WORK 11). */
  safetyEscalatedAt?: number;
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
  /**
   * Unit a guest session was started for (apartment list -> stay view ->
   * Support). Set once, before the first message; never changed afterwards.
   */
  sessionUnits?: Map<string, string>;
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
  return ownerForTeamAt("Guest Communication", "Berlin", hhmm).owner;
}

const SHIFT_TEAMS: ReadonlySet<ArbioTeam> = new Set(["Guest Communication", "Central Ops"]);

/** Owner and team of one roster ticket at `hhmm`; other tickets come back unchanged. */
function shiftTicket(t: ParallelTicket, hhmm: string, city: string | undefined): ParallelTicket {
  const planned = t.plannedTeam ?? t.team;
  if (!SHIFT_TEAMS.has(planned)) return t;
  const shift = ownerForTeamAt(planned, city, hhmm);
  const carried = shift.team !== planned;
  const next: ParallelTicket = {
    ...t,
    owner: shift.owner,
    team: shift.team,
    shiftOwned: true,
  };
  if (carried) {
    next.plannedTeam = planned;
    if (shift.note && !(t.internalNote ?? "").includes(shift.note)) {
      next.internalNote = t.internalNote ? `${shift.note} ${t.internalNote}` : shift.note;
    }
  } else {
    delete next.plannedTeam;
  }
  return next;
}

/**
 * Assigns the roster owner for `hhmm` to every Guest Communication and
 * Central Ops ticket that an operator did not assign by hand
 * (`shiftOwned !== false`). Outside Central Ops hours (Sat 09:00 to 17:00)
 * its tickets move to Guest Communication, with the reason in the note.
 * `city` is optional for backward compatibility (Berlin roster).
 */
function withShiftOwners(
  tickets: ParallelTicket[],
  hhmm: string,
  city?: string
): ParallelTicket[] {
  return tickets.map((t) => (t.shiftOwned === false ? t : shiftTicket(t, hhmm, city)));
}

/**
 * Re-check of roster owners at a store write: only tickets that follow the
 * roster (`shiftOwned === true`). A ticket whose owner changes gets a short
 * operator note, so the handover at 15:00, 17:00 or 23:00 is visible.
 */
function refreshShiftOwners(
  tickets: ParallelTicket[],
  hhmm: string,
  city: string | undefined
): { tickets: ParallelTicket[]; changed: boolean } {
  let changed = false;
  const next = tickets.map((t) => {
    if (t.shiftOwned !== true) return t;
    const shifted = shiftTicket(t, hhmm, city);
    if (shifted.owner === t.owner && shifted.team === t.team) return t;
    changed = true;
    const carriedNote =
      shifted.team !== (shifted.plannedTeam ?? shifted.team)
        ? ` ${shifted.plannedTeam} is off shift; ${shifted.team} carries this ticket.`
        : "";
    return {
      ...shifted,
      adaptedReason: `Shift change (${hhmm}): ${shifted.owner} owns this now (roster, people.json).${carriedNote}`,
    };
  });
  return { tickets: changed ? next : tickets, changed };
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
    // Owners follow the roster: a write after 15:00, 17:00 or 23:00 moves them.
    tickets: refreshShiftOwners(next.tickets, nowHHMM(), next.cityName).tickets,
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
 * Operator reads: re-checks roster owners of every case against the clock
 * (a shift can change between two writes). Does not touch `updatedAt`, so a
 * guarded reset or a guest poll is not affected.
 */
export function refreshLiveShiftOwners(): void {
  const container = getStoreContainer();
  const time = nowHHMM();
  for (const [key, c] of container.cases) {
    const { tickets, changed } = refreshShiftOwners(c.tickets, time, c.cityName);
    if (changed) container.cases.set(key, { ...c, tickets });
  }
}

const SEVERITY_RANK: Record<CaseSeverity, number> = {
  urgent: 0,
  high: 1,
  medium: 2,
  low: 3,
  unclear: 4,
};

/** The stricter of two severities. */
function stricterSeverity(a: CaseSeverity, b: CaseSeverity): CaseSeverity {
  return SEVERITY_RANK[a] <= SEVERITY_RANK[b] ? a : b;
}

/**
 * Guest-written text only (user messages, plus an optional new message).
 * Assistant replies are left out on purpose: they ask "is anyone in
 * danger?" or name the emergency number, which must not make a case urgent.
 */
function guestOnlyText(messages: LiveChatMessage[], extra = ""): string {
  return [...messages.filter((m) => m.role === "user").map((m) => m.text), extra]
    .filter(Boolean)
    .join(" ");
}

/**
 * Keyword triage for the operator inbox order. Whole words only, so "kind
 * regards" or "sonst" do not raise the severity. Pass guest text only.
 * Any safety signal (lib/keyword-match.ts guard: gas smell in any wording,
 * smoke, fire, leaks, locked out, "immediate danger") is urgent first.
 */
function classifySeverity(text: string): CaseSeverity {
  if (detectSafetySignal(text)) return "urgent";
  const lower = text.toLowerCase();
  // Guest stands at the door and cannot get in (HOW_WE_WORK 6): urgent.
  if (
    /(locked out|can'?t get in|cannot get in|keypad|blinks red|blinkt rot|code (?:does ?n[o']t|doesn't|geht nicht|funktioniert nicht)|(?:stehe|stehen) vor der t[üu]r|kommen? nicht (?:rein|in die wohnung)|porte ne s'ouvre pas|no podemos entrar)/i.test(
      lower
    )
  ) {
    return "urgent";
  }
  if (
    /(\bf\.?\s?2[89]\b|no heating|keine heizung|bed ?bugs?|bettwanze|asthma|mould|mold|schimmel|15 degrees|15 grad)/i.test(
      lower
    )
  ) {
    return "urgent";
  }
  // A child is a reason for urgency only together with cold, illness or
  // injury ("the flat is cold and we have a baby"); a request for a baby cot
  // is a normal stay request (HOW_WE_WORK 5).
  if (
    /(\bchild\b|\bkind\b|\bson\b|\bsohn\b|\bbaby\b)/i.test(lower) &&
    /(\bcold\b|\bkalt\b|freez\w*|heating|heizung|\bsick\b|\bill\b|krank|fever|fieber|hurt|verletzt|no water|kein wasser)/i.test(lower)
  ) {
    return "urgent";
  }
  if (
    /(\bwifi\b|wi-fi|\bwlan\b|internet|cold shower|\bkalt\b|hot water|warmwasser|not clean|dirty|nicht sauber|dreckig|smoke detector|rauchmelder|piept|broken|defekt|heizung|heating|leak\w*|dripping|tropft|eau chaude|chauffage|agua caliente|acqua calda|beds? (?:are |is )?not made|not made up|other guests|previous guests?|not cleaned|air ?con\w*|klimaanlage)/i.test(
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
  guestText: string
): CaseSeverity {
  const keyword = classifySeverity(guestText);
  // Use the stricter of the keyword triage and the playbook severity, but a
  // general triage plan alone does not make a case look urgent.
  if (blueprint.patternId === "general_triage") return keyword;
  return stricterSeverity(blueprint.severity, keyword);
}

/**
 * Past-time rule for guest drafts (lib/guest-safe-draft.ts `stripPastTimes`):
 * the live case clock is the real Berlin time, so a draft may only hold a
 * clock time that is still ahead today. A past time is replaced by "we will
 * share the time with you as soon as it is confirmed", the time window falls
 * back to "CONFIRMING TIME", and the operator gets a hint.
 */
function guardDraftTimes(
  draft: string,
  targetTimeWindow: string | undefined,
  time: string
): { draft: string; targetTimeWindow: string | undefined; hint: string } {
  const stripped = stripPastTimes(draft, time);
  const windowPast = isPastTimeWindow(targetTimeWindow, time);
  const removed = [...stripped.removedTimes];
  return {
    draft: stripped.text,
    targetTimeWindow: windowPast ? "CONFIRMING TIME" : targetTimeWindow,
    hint:
      stripped.changed || windowPast
        ? ` Past time${removed.length > 1 ? "s" : ""} ${removed.length ? removed.join(", ") : "in the time window"} taken out of the guest draft: the live clock is ${time} Berlin time. Add a confirmed future time by editing the draft if there is one.`
        : "",
  };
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

/**
 * Minutes until a ticket is due, for tickets whose plan gives only a label.
 * Without a due time a silent team never shows up as overdue in NEEDS
 * ATTENTION (lib/case-attention.ts). Sources:
 * - The label itself: "AT ONCE" / "WITHIN 5 MIN" (HOW_WE_WORK 11.1, 11.3),
 *   "FEW MINUTES" (11.2), "WITHIN 2 H" / "WITHIN n MIN|H".
 * - Otherwise HOW_WE_WORK Rules, "How fast": urgent at once (5 min, the same
 *   limit case-attention uses for a first answer), high within 2 hours,
 *   medium the same working day (here 6 hours), low within 24 hours. A later
 *   step ("THEN") gets twice the time of a first step.
 * Conditional steps ("IF ...", "AFTER FIX ...") and internal follow-ups get
 * no due time: they may never be needed.
 */
const HOW_FAST_MIN: Record<CaseSeverity, number> = {
  urgent: 5,
  high: 120,
  medium: 6 * 60,
  low: 24 * 60,
  unclear: 120,
};

export function dueOffsetForTicket(t: ParallelTicket, severity: CaseSeverity): number | undefined {
  if (typeof t.dueOffsetMin === "number") return t.dueOffsetMin;
  const label = (t.dueLabel ?? "").toUpperCase().trim();
  if (/^(IF\b|AFTER\b)|AFTER FIX/.test(label)) return undefined;
  if (t.track === "internal" || t.internalOnly) return undefined;
  if (/AT ONCE|IMMEDIATELY|NOW\b/.test(label)) return 5;
  if (/FEW MINUTES/.test(label)) return 10;
  const within = /WITHIN\s+(\d+)\s*(MIN|H)/.exec(label);
  if (within) return Number(within[1]) * (within[2] === "H" ? 60 : 1);
  if (/SAME DAY/.test(label)) return HOW_FAST_MIN.medium;
  const base = HOW_FAST_MIN[severity] ?? HOW_FAST_MIN.unclear;
  return /THEN/.test(label) ? base * 2 : base;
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
  approvedTeamMessages: Array<{ id: string; text: string; timestamp: string; author?: string }>;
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
    // The guest sees a plain name, never the operator plan name.
    patternLabel: guestPatternLabel(liveCase.patternId),
    tickets,
    outcomeHeadline: safeText(liveCase.outcomeHeadline),
    customSubline: safeText(liveCase.customSubline),
    customRightNow: safeText(liveCase.customRightNow),
    handover: liveCase.handover,
    dispatchApproved: liveCase.dispatchApproved,
    resolved: liveCase.resolved,
    progress: liveCase.progress ? { ...liveCase.progress, patternLabel: guestPatternLabel(liveCase.progress.patternId), guestActiveSteps: liveCase.progress.guestActiveSteps.map((s) => ({ ...s })) } : null,
    approvedTeamMessages: liveCase.approvedTeamMessages.map((m) => ({
      id: m.id,
      text: m.text,
      timestamp: m.timestamp,
      // Guests see the first name only ("Lena"), as in the chat UI.
      author: m.author ? m.author.trim().split(/\s+/)[0] : m.author,
    })),
    updatedAt: liveCase.updatedAt,
  };
}

// ---------------------------------------------------------------------------
// Reset
// ---------------------------------------------------------------------------

/** Unconditional reset: one session, or every session when no id is given. */
function sessionUnitMap(): Map<string, string> {
  const container = getStoreContainer();
  if (!container.sessionUnits) container.sessionUnits = new Map();
  return container.sessionUnits;
}

/**
 * Binds a guest session to the unit it was started for. A session that is
 * already bound, or already has a case, keeps its unit: the binding is made
 * once when the guest opens Support from the stay view.
 */
export function bindLiveSessionUnit(sessionId: string, unitId: string): string {
  const map = sessionUnitMap();
  const existingCase = getStoreContainer().cases.get(sessionId);
  const current = existingCase?.unitId ?? map.get(sessionId);
  if (current) return current;
  map.set(sessionId, unitId);
  return unitId;
}

/** Unit of a guest session: its case, else the binding, else null. */
export function liveSessionUnitId(sessionId: string): string | null {
  const existingCase = getStoreContainer().cases.get(sessionId);
  return existingCase?.unitId ?? sessionUnitMap().get(sessionId) ?? null;
}

/** Keeps the safety check of the latest guest message on the case (team view only). */
export function recordLiveSafetyCheck(sessionId: string, check: Omit<LiveSafetyCheck, "at">): void {
  const existing = getStoreContainer().cases.get(sessionId);
  if (!existing) return;
  saveCase({
    ...existing,
    safetyChecks: [...(existing.safetyChecks ?? []), { ...check, at: nowHHMM() }].slice(-5),
  });
}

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

/**
 * Playbook for a live case from GUEST text only. "LIVE" is not a known
 * situation id, so the playbook falls back to keyword detection (a danger
 * signal first, HOW_WE_WORK 11) and, when nothing matches safely, to general
 * triage. Assistant replies are not passed: the building check asks "is
 * anyone in danger?", which must not pick the emergency plan.
 */
/** Heating type of a unit from its data (lib/playbooks heatingTypeFromTechnical). */
function heatingTypeOfUnit(unitId: string | undefined): HeatingType | null {
  if (!unitId) return null;
  try {
    return heatingTypeFromTechnical(loadUnitWithInheritance(unitId).profile.technical);
  } catch {
    return null;
  }
}

/**
 * Rule-based plan for a live case. The playbook comes from the guest text
 * and the unit's own data (heating type). When no specific playbook fits,
 * the tickets come from the steps of the HOW_WE_WORK section that fits the
 * request (lib/section-plan.ts), so every section is planned by its rules
 * and nothing is written per case. The model plan (lib/live-plan.ts) can
 * replace this plan before dispatch.
 */
/** Single-concern plan: a playbook, else the HOW_WE_WORK section that fits. */
function singleBlueprintFor(
  existing: Pick<LiveCaseState, "guestFirstName" | "unitName"> &
    Partial<Pick<LiveCaseState, "unitId" | "cityName">>,
  guestText: string
): PatternBlueprint & { concernKey: string | null } {
  const blueprint = createPatternBlueprint(
    "LIVE",
    guestText.slice(0, 80),
    guestText,
    existing.guestFirstName || "Guest",
    existing.unitName,
    { heatingType: heatingTypeOfUnit(existing.unitId) }
  );
  if (blueprint.patternId !== "general_triage") {
    return { ...blueprint, concernKey: blueprint.patternId };
  }
  const section = matchPlanSection(guestText);
  if (!section) return { ...blueprint, concernKey: null };
  const hhmm = nowHHMM();
  const city = existing.cityName ?? cityForUnit(existing.unitName);
  const offDuty = new Set<ArbioTeam>(
    (["Guest Experience", "Central Ops"] as ArbioTeam[]).filter(
      (team) => !ownerForTeamAt(team, city, hhmm).onShift
    )
  );
  const plan = buildSectionPlan(
    section,
    (team) => ownerForTeamAt(team, city, hhmm).owner,
    // Central Ops off shift is carried by the roster (withShiftOwners); only
    // Guest Experience is handed to Guest Communication here.
    new Set([...offDuty].filter((t) => t === "Guest Experience"))
  );
  if (plan.tickets.length === 0) return { ...blueprint, concernKey: null };
  return {
    ...blueprint,
    patternLabel: plan.title,
    initialTickets: plan.tickets,
    operatorSummary: plan.summary,
    concernKey: `section-${section.id}`,
  };
}

/**
 * Parts of a guest message that may each be a request of their own
 * ("the heating is cold and the wifi keeps dropping", "... Also, can I check
 * out at 13:00?"). Only used to find further requests; the full text still
 * decides the main plan.
 */
function concernFragments(guestText: string): string[] {
  return guestText
    .split(/(?<=[.!?])\s+|\s+(?:and also|and|also|plus|außerdem|und auch|und|et aussi|et|y también|y)\s+|,\s*(?:also|and|außerdem)\s+/i)
    .map((f) => f.trim())
    .filter((f) => f.length >= 8);
}

const SEVERITY_ORDER = { urgent: 0, high: 1, medium: 2, low: 3 } as const;

/**
 * Rule-based plan for a live case. The playbook comes from the guest text
 * and the unit's own data (heating type). When no specific playbook fits,
 * the tickets come from the steps of the HOW_WE_WORK section that fits the
 * request (lib/section-plan.ts), so every section is planned by its rules
 * and nothing is written per case. The model plan (lib/live-plan.ts) can
 * replace this plan before dispatch.
 *
 * One message can hold several requests. Each part of the message that
 * fits another playbook or section adds that plan's tickets (marked
 * "Further request"), so no team is left out because the guest wrote two
 * things at once. The most severe request leads the guest card. In a safety
 * emergency the other requests become one internal follow-up ticket.
 */
function blueprintFor(
  existing: Pick<LiveCaseState, "guestFirstName" | "unitName"> &
    Partial<Pick<LiveCaseState, "unitId" | "cityName">>,
  guestText: string
): PatternBlueprint {
  const whole = singleBlueprintFor(existing, guestText);
  const parts = concernFragments(guestText)
    .map((f) => ({ text: f, plan: singleBlueprintFor(existing, f) }))
    .filter((p) => p.plan.concernKey !== null);
  const byKey = new Map<string, { text: string; plan: ReturnType<typeof singleBlueprintFor> }>();
  if (whole.concernKey) byKey.set(whole.concernKey, { text: guestText, plan: whole });
  for (const p of parts) if (!byKey.has(p.plan.concernKey as string)) byKey.set(p.plan.concernKey as string, p);
  if (byKey.size <= 1) {
    const { concernKey: _k, ...rest } = whole.concernKey || parts.length === 0 ? whole : parts[0].plan;
    return rest;
  }

  const concerns = [...byKey.values()].sort(
    (a, b) => SEVERITY_ORDER[a.plan.severity] - SEVERITY_ORDER[b.plan.severity]
  );
  const [lead, ...others] = concerns;
  const { concernKey: _lead, ...leadPlan } = lead.plan;

  if (leadPlan.patternId === "safety_emergency") {
    const labels = others.map((o) => o.plan.patternLabel).join("; ");
    return {
      ...leadPlan,
      initialTickets: [
        ...leadPlan.initialTickets,
        {
          id: "tkt-further-requests",
          track: "internal",
          team: "Guest Communication",
          owner: leadPlan.initialTickets.find((t) => t.team === "Guest Communication")?.owner ?? "",
          title: `Further request in the same message: ${labels}`,
          detail: `The guest also wrote: "${others.map((o) => o.text).join(" / ").slice(0, 300)}". Pick this up once the emergency is contained (HOW_WE_WORK 11.1: safety first).`,
          status: "queued",
          dueLabel: "AFTER SAFETY",
          rule: "HOW_WE_WORK 11.1",
          guestMilestoneEffect: "Internal step (hidden from guest)",
          internalOnly: true,
          guestVisible: false,
        },
      ],
    };
  }

  const extraTickets: ParallelTicket[] = [];
  others.forEach((o, i) => {
    for (const t of o.plan.initialTickets) {
      extraTickets.push({
        ...t,
        id: `c${i + 2}-${t.id}`,
        title: `Further request (${o.plan.patternLabel}): ${t.title}`,
        status: t.status === "done" ? t.status : "queued",
        internalNote: [`Further request in the same message: "${o.text.slice(0, 160)}".`, t.internalNote]
          .filter(Boolean)
          .join(" "),
      });
    }
  });
  return {
    ...leadPlan,
    initialTickets: [...leadPlan.initialTickets, ...extraTickets],
    operatorSummary: `${leadPlan.operatorSummary ?? leadPlan.patternLabel}. Further request${others.length > 1 ? "s" : ""}: ${others
      .map((o) => o.plan.patternLabel)
      .join("; ")}.`,
  };
}

function planSummaryFor(blueprint: PatternBlueprint): string {
  return blueprint.operatorSummary ?? `${blueprint.patternLabel}: ${blueprint.initialProgress.guestStatusLine}`;
}

/** Untrusted guest text as a short, single-line operator note. */
function noteSnippet(text: string, max = 80): string {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

/**
 * True when a new guest message reports danger in a case that runs another
 * plan (a gas smell in a wifi case): the case must switch to the emergency
 * plan instead of keeping the old one.
 */
function needsSafetyEscalation(existing: LiveCaseState | undefined | null, userText: string): boolean {
  if (!existing || !existing.planActivated) return false;
  if (existing.patternId === "safety_emergency") return false;
  return detectSafetySignal(userText) === "danger";
}

/**
 * Switches an active case to the HOW_WE_WORK 11 emergency plan. The safety
 * tickets come first and start queued until Guest Communication approves the
 * new plan (the guest card shows the emergency flow right away: "call 112 if
 * anyone is in danger"). The old plan's open tickets stay for the operator,
 * paused and hidden from the guest, so nothing of it is lost. Nothing of the
 * old flow (connection, heating, cause found) stays on the guest card.
 */
function escalateToSafetyPlan(
  existing: LiveCaseState,
  userText: string,
  nowMs: number,
  time: string
): Partial<LiveCaseState> {
  const blueprint = blueprintFor(existing, userText);
  const safety =
    blueprint.patternId === "safety_emergency"
      ? blueprint
      : blueprintFor(existing, "immediate danger");
  const safetyTickets = stampTicketDueTimes(
    withShiftOwners(
      safety.initialTickets.map((t) => normalizeVisibility({ ...t, status: "queued" as const })),
      time,
      existing.cityName
    ),
    nowMs
  );
  const paused = existing.tickets.map((t) =>
    t.status === "done"
      ? { ...t, guestVisible: false }
      : {
          ...t,
          status: "blocked" as const,
          guestVisible: false,
          adaptedReason: `Paused at ${time}: safety report takes priority (HOW_WE_WORK 11.1). Pick this up again once the emergency is contained.`,
        }
  );
  return {
    patternId: safety.patternId,
    patternLabel: safety.patternLabel,
    severity: "urgent",
    scope: safety.scope,
    tickets: [...safetyTickets, ...paused],
    causeFoundAt: undefined,
    dispatchApproved: false,
    dispatchedAt: undefined,
    repairedAt: undefined,
    guestConfirmedAt: undefined,
    resolved: false,
    handover: true,
    planActivated: true,
    lastGuestUpdateAt: nowMs,
    updateIntervalMin: 30,
    safetyEscalatedAt: nowMs,
    planSummary: planSummaryFor(safety),
    planUpdatedReason: `Safety report at ${time} ("${noteSnippet(userText)}"): plan switched from ${existing.patternLabel} to the ${safety.patternLabel} (HOW_WE_WORK 11.1). Ask whether anyone is in danger, call the Property Management lead on duty, first message within 5 minutes (11.3). Approve and dispatch the new plan.`,
    progress: {
      ...safety.initialProgress,
      reportedTime: time,
      causeFoundTime: undefined,
      updateCount: (existing.progress?.updateCount ?? 0) + 1,
      lastUpdatedAt: time,
      lastUpdateNotice: "Urgent: safety report",
    },
  };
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
  const blueprint = blueprintFor(existing, guestOnlyText(existing.messages, extraMessageText));
  const learnedResult = applyLearnedTicketPatterns({
    tickets: blueprint.initialTickets.map((t) => ({ ...t })),
    unitId: existing.unitId,
    unitName: existing.unitName,
    patternId: blueprint.patternId,
    messageText: combinedText,
  });
  return withShiftOwners(learnedResult.tickets.map(normalizeVisibility), nowHHMM(), existing.cityName);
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
  const guestText = guestOnlyText(existing?.messages ?? [], params.userText);

  // The unit comes from the session (existing case) or the explicit hint the
  // route passes, never from the guest's message text: a guest writing
  // "Studio 11" must not switch the case to another flat.
  const resolvedHierarchy = resolveUnitByHint({
    unitId: existing?.unitId ?? (params.sessionId ? sessionUnitMap().get(params.sessionId) : undefined),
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
    {
      guestFirstName,
      unitName: resolvedUnitName,
      unitId: resolvedHierarchy.unitId,
      cityName: resolvedCityName,
    },
    guestText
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
      withShiftOwners(learnedResult.tickets.map(normalizeVisibility), time, resolvedCityName),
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
    // Severity never drops within a session.
    severity: existing
      ? stricterSeverity(existing.severity, severityFromBlueprint(blueprint, guestText))
      : severityFromBlueprint(blueprint, guestText),
    scope: existing?.planActivated ? existing.scope : blueprint.scope,
    messages: [...(existing?.messages ?? []), userMsg, assistantMsg].slice(-MAX_MESSAGES),
    handover: isHandedOver,
    planActivated: shouldActivatePlan,
    dispatchApproved: existing?.dispatchApproved ?? false,
    resolved: reopeningResolvedCase ? false : (existing?.resolved ?? false),
    tickets: nextTickets,
    appliedLearnings,
    planUpdatedReason: existing?.planUpdatedReason,
    planSummary: existing?.planActivated
      ? existing.planSummary
      : shouldActivatePlan
        ? planSummaryFor(blueprint)
        : undefined,
    safetyEscalatedAt: existing?.safetyEscalatedAt,
    outcomeHeadline: existing?.outcomeHeadline,
    customSubline: existing?.customSubline,
    customRightNow: existing?.customRightNow,
    progress: nextProgress,
    pendingGuestUpdates: existing?.pendingGuestUpdates ?? [],
    approvedTeamMessages: existing?.approvedTeamMessages ?? [],
    updatedAt: new Date(nowMs).toISOString(),
  };

  // A danger report in a case that already runs another plan switches it
  // to the emergency plan (HOW_WE_WORK 11.1) instead of keeping the old one.
  if (existing && needsSafetyEscalation(existing, params.userText)) {
    return saveCase({
      ...nextState,
      ...escalateToSafetyPlan(existing, params.userText, nowMs, time),
    });
  }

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
  /**
   * The follow-up reports danger (gas smell, smoke, fire, water from the
   * ceiling): the store switches the case to the HOW_WE_WORK 11 emergency
   * plan instead of replanning the old tickets.
   */
  escalateToSafety?: boolean;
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

  const blueprint = blueprintFor(existing, guestOnlyText(existing.messages, params.userText));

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

  const nextSeverity = stricterSeverity(
    stricterSeverity(params.replan.severity, existing.severity),
    classifySeverity(params.userText)
  );

  const baseProgress =
    existing.progress ??
    initialProgressFor(blueprint, existing.messages[0]?.timestamp ?? time, time);

  const reopen = Boolean(params.replan.reopen && existing.resolved);
  const guarded = params.replan.guestDraft
    ? guardDraftTimes(
        params.replan.guestDraft.draft,
        params.replan.guestDraft.targetTimeWindow,
        time
      )
    : undefined;
  const pending: LivePendingGuestDraft[] = params.replan.guestDraft && guarded
    ? [
        {
          id: `live-draft-${nowMs}`,
          ticketId: params.replan.guestDraft.ticketId,
          department:
            normalizedTickets.find((t) => t.id === params.replan.guestDraft?.ticketId)?.team ??
            "Guest Communication",
          author: guestCommunicationOnShift(time),
          authorTeam: "Guest Communication",
          internalReply: `${params.replan.guestDraft.internalReply}${guarded.hint}`.trim(),
          guestMessageDraft: guarded.draft,
          targetStep: params.replan.guestDraft.targetStep,
          targetTimeWindow: guarded.targetTimeWindow,
          createdAt: time,
        },
        ...existing.pendingGuestUpdates,
      ]
    : existing.pendingGuestUpdates;

  // Danger in a case that runs another plan: switch to the emergency plan
  // (HOW_WE_WORK 11.1). The replanner's ticket changes for the old plan are
  // not applied; its old tickets are paused inside the escalation.
  if (
    (params.replan.escalateToSafety || detectSafetySignal(params.userText) === "danger") &&
    existing.patternId !== "safety_emergency"
  ) {
    const base: LiveCaseState = existing.planActivated
      ? existing
      : { ...existing, planActivated: true, tickets: [] };
    return saveCase({
      ...existing,
      ...escalateToSafetyPlan(base, params.userText, nowMs, time),
      messages: [...existing.messages, userMsg, assistantMsg].slice(-MAX_MESSAGES),
      pendingGuestUpdates: existing.pendingGuestUpdates,
      updatedAt: new Date(nowMs).toISOString(),
    });
  }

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
    planSummary: existing.planActivated ? existing.planSummary : planSummaryFor(blueprint),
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

/**
 * Fingerprint of a plan the team has not touched: ticket ids, statuses and
 * titles. A model plan replaces the rule plan only while this is unchanged.
 */
export function livePlanSignature(liveCase: LiveCaseState): string {
  return liveCase.tickets.map((t) => `${t.id}|${t.status}|${t.title}`).join("\n");
}

/** True when a model plan may still replace the plan of this case. */
export function canReplaceWithModelPlan(liveCase: LiveCaseState | null): boolean {
  return Boolean(
    liveCase &&
      liveCase.planActivated &&
      !liveCase.dispatchApproved &&
      liveCase.planSource !== "model" &&
      // The HOW_WE_WORK 11 emergency plan is fixed on purpose.
      liveCase.patternId !== "safety_emergency" &&
      !liveCase.safetyEscalatedAt
  );
}

export interface ModelPlanInput {
  tickets: ParallelTicket[];
  model: string;
  summary: string;
  caseType: string;
  severity: "urgent" | "high" | "medium" | "low";
  scope: "reservation" | "unit" | "building";
  citationIssues: number;
  /** livePlanSignature at the time the model call started. */
  basedOnSignature: string;
}

/**
 * Replaces the rule plan with a model plan (lib/live-plan.ts). Refused when
 * the plan was dispatched, edited or switched in the meantime: the team's
 * work and the emergency plan always win. Returns null when refused.
 */
export function applyModelPlan(caseKey: string, input: ModelPlanInput): LiveCaseState | null {
  const existing = findCase(caseKey);
  if (!existing || !canReplaceWithModelPlan(existing)) return null;
  if (livePlanSignature(existing) !== input.basedOnSignature) return null;
  if (input.tickets.length === 0) return null;

  const nowMs = Date.now();
  const time = nowHHMM();
  const tickets = stampTicketDueTimes(
    withShiftOwners(input.tickets.map(normalizeVisibility), time, existing.cityName),
    nowMs,
    true
  );
  return saveCase({
    ...existing,
    tickets,
    planSource: "model",
    planModel: input.model,
    planCitationIssues: input.citationIssues,
    patternLabel: input.caseType.slice(0, 80) || existing.patternLabel,
    severity: stricterSeverity(existing.severity, input.severity),
    scope: input.scope,
    planSummary: input.summary.replace(/\s+/g, " ").slice(0, 300),
    planUpdatedReason: `Plan made by ${input.model} from HOW_WE_WORK and the data of ${existing.unitName} (${tickets.length} steps${
      input.citationIssues > 0 ? `, ${input.citationIssues} with an unverified source` : ", every source checked"
    }). Review it, then approve and dispatch.`,
    updatedAt: new Date(nowMs).toISOString(),
  });
}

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
  // The handover summary is the guest's own summary, so it counts as guest text.
  const guestText = guestOnlyText(existing.messages, handoverSummary ?? "");
  const blueprint = blueprintFor(existing, guestText);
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
    severity: stricterSeverity(existing.severity, severityFromBlueprint(blueprint, guestText)),
    scope: blueprint.scope,
    planActivated: true,
    planSummary: planSummaryFor(blueprint),
    dispatchApproved: false,
    // The guest's own summary is untrusted text: operator-only, never on the card.
    planUpdatedReason: handoverSummary
      ? `Guest confirmed human handover after the chat checks: ${handoverSummary.slice(0, 300)}`
      : existing.planUpdatedReason,
    tickets: stampTicketDueTimes(
      withShiftOwners(learnedResult.tickets.map(normalizeVisibility), time, existing.cityName),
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
      // "If that fails ...", "If there is still no way in ...": only when needed.
      const conditional = /^IF\b/i.test(t.dueLabel ?? "");
      const shouldStartNow = t.status === "queued" && !gatedOnFix && !conditional;
      return {
        ...t,
        status: shouldStartNow ? ("in_progress" as const) : t.status,
        dueOffsetMin: dueOffsetForTicket(t, existing.severity),
        dueAt: (() => {
          const offset = dueOffsetForTicket(t, existing.severity);
          return typeof offset === "number"
            ? new Date(nowMs + offset * 60_000).toISOString()
            : t.dueAt;
        })(),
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
  const formatted = formatGuestSafeDraft(ticket.team, internalReply, ticket);
  const targetStep = formatted.targetStep;
  // "Technician can come today 16:00" sent at 23:40 must not reach the guest.
  const timeGuard = guardDraftTimes(formatted.draft, formatted.targetTimeWindow, time);
  const draft = timeGuard.draft;
  const targetTimeWindow = timeGuard.targetTimeWindow;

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
    authorTeam: ticket.team,
    internalReply: `${internalReply}${timeGuard.hint}${
      formatted.retractsWindow
        ? ` The guest was told ${ticket.windowLabel}. This draft withdraws that time; send it before anything else.`
        : ""
    }`,
    guestMessageDraft: draft,
    targetStep,
    targetTimeWindow,
    learnedEntryId: distilled && distilled.status === "proposed" ? distilled.id : undefined,
    createdAt: time,
    draftSource: "rules",
    ...(formatted.retractsWindow ? { retractsWindow: true } : {}),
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

/**
 * Replaces the wording of a pending draft with the checked model wording
 * (lib/guest-draft-writer). The rule draft is kept so Guest Communication can
 * switch back; the time guard runs again on the new text.
 */
export function applyModelGuestDraft(
  caseKey: string,
  draftId: string,
  text: string
): LiveCaseState | null {
  const existing = findCase(caseKey);
  if (!existing) return null;
  const draft = existing.pendingGuestUpdates.find((d) => d.id === draftId);
  if (!draft || !text.trim()) return existing;
  const guarded = guardDraftTimes(text.trim(), draft.targetTimeWindow, nowHHMM());
  return saveCase({
    ...existing,
    pendingGuestUpdates: existing.pendingGuestUpdates.map((d) =>
      d.id === draftId
        ? {
            ...d,
            guestMessageDraft: guarded.draft,
            ruleDraft: d.guestMessageDraft,
            draftSource: "model" as const,
            draftNote: undefined,
          }
        : d
    ),
    updatedAt: new Date().toISOString(),
  });
}

/** Keeps the rule draft and records why (operator-only note). */
export function noteRuleGuestDraft(
  caseKey: string,
  draftId: string,
  reason: string
): LiveCaseState | null {
  const existing = findCase(caseKey);
  if (!existing) return null;
  if (!existing.pendingGuestUpdates.some((d) => d.id === draftId)) return existing;
  return saveCase({
    ...existing,
    pendingGuestUpdates: existing.pendingGuestUpdates.map((d) =>
      d.id === draftId ? { ...d, draftSource: "rules" as const, draftNote: reason } : d
    ),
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
  // A draft written earlier can hold a time that has passed by now: an
  // unedited draft is checked again at approval. Text the operator edited is
  // their own decision.
  const edited = typeof editedText === "string" && editedText.trim().length > 0;
  const approvalGuard = edited
    ? undefined
    : guardDraftTimes(draft.guestMessageDraft, draft.targetTimeWindow, time);
  const finalText = (edited ? (editedText as string) : (approvalGuard?.draft ?? draft.guestMessageDraft)).trim();
  if (!finalText) return existing;
  const draftWindow = approvalGuard ? approvalGuard.targetTimeWindow : draft.targetTimeWindow;

  const teamMsg: LiveChatMessage = {
    id: `live-team-${nowMs}`,
    role: "team",
    text: finalText,
    timestamp: time,
    sources: [],
    author: guestCommunicationOnShift(time),
  };

  const prevWindow = existing.progress.helpOnTheWayTime;
  const windowChanged =
    Boolean(prevWindow) && Boolean(draftWindow) && prevWindow !== draftWindow;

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
  const windowLabel = confirmedWindowLabel(draftWindow);
  const internal = draftTicket ? isInternalTicket(draftTicket) : false;
  // "Cause found" only when the approved message carries an event that
  // established the cause (provider outage, building notice).
  const causeNow = Boolean(draft.establishesCause) && existing.causeFoundAt === undefined;

  const updated: LiveCaseState = {
    ...existing,
    causeFoundAt: causeNow ? nowMs : existing.causeFoundAt,
    lastGuestUpdateAt: nowMs,
    repairedAt: markCaseReadyToConfirm ? nowMs : existing.repairedAt,
    tickets: existing.tickets.map((t) =>
      t.id === draft.ticketId
        ? {
            ...t,
            status: ticketDone ? ("done" as const) : t.status === "done" ? t.status : ("in_progress" as const),
            // A withdrawn visit leaves no confirmed time behind.
            windowLabel: draft.retractsWindow ? undefined : (windowLabel ?? t.windowLabel),
            adaptedReason: draft.retractsWindow
              ? `Time ${t.windowLabel ?? ""} withdrawn and the guest told (${time})`.replace("  ", " ")
              : `Guest update approved & sent (${time})`,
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
          causeFoundTime: causeNow ? `TODAY ${time}` : existing.progress.causeFoundTime,
          previousHelpWindow: windowChanged ? prevWindow : existing.progress.previousHelpWindow,
          helpOnTheWayTime:
            effectiveTargetStep === 2 && draftWindow
              ? draftWindow
              : existing.progress.helpOnTheWayTime,
          fixedTime: markCaseReadyToConfirm ? `TODAY ${time}` : existing.progress.fixedTime,
          awaitingGuestConfirmation: markCaseReadyToConfirm
            ? true
            : existing.progress.awaitingGuestConfirmation,
          // guestStatusLine stays the plan's own status line: the approved
          // message is in the chat (approvedTeamMessages) and must not
          // replace the plan summary on the operator card.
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
    author: guestCommunicationOnShift(time),
  };

  const confirmedTickets = existing.tickets.map((t) =>
    !t.isPlanB && isGuestVisibleTicket(t) && t.track === "bridge"
      ? { ...t, status: "done" as const }
      : t
  );
  // Resolved only when the shared closure rule holds; otherwise the case stays
  // in progress until the team closes the open repair work.
  const closure = evaluateCaseClosure({
    tickets: confirmedTickets,
    dispatched: existing.dispatchApproved,
    guestConfirmed: true,
    guestToldFixed: true,
  });

  return saveCase({
    ...existing,
    resolved: closure.canClose,
    repairedAt: existing.repairedAt ?? nowMs,
    guestConfirmedAt: nowMs,
    lastGuestUpdateAt: nowMs,
    // Same rule as the predefined store (lib/case-store.ts): the guest's
    // confirmation ends the bridge work. Repair tickets are closed by the team
    // that did the repair (HOW_WE_WORK 7.6), so an open one stays open and
    // shows up as a closure blocker (lib/case-closure.ts).
    tickets: confirmedTickets,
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
    author: guestCommunicationOnShift(time),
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
            // An owner or team set by hand no longer follows the roster.
            ...(patch.owner !== undefined || patch.team !== undefined
              ? { shiftOwned: false, plannedTeam: undefined }
              : {}),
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
    // A guest who already confirmed plus the last repair ticket done closes the case.
    resolved: allGuestVisibleDone
      ? existing.resolved || existing.guestConfirmedAt !== undefined
      : false,
    tickets: nextTickets,
    progress: syncGuestProgressFromTicketUpdate(changed, nextTickets, existing.progress, time),
    updatedAt: new Date(nowMs).toISOString(),
  });
}

/**
 * Event ids an event needs before it can be applied (`requiresEventIds`)
 * that this case has not applied yet. Empty when the event may be applied.
 */
export function missingRequiredEvents(
  liveCase: Pick<LiveCaseState, "appliedEventIds">,
  event: OperationalEvent
): string[] {
  const applied = new Set(liveCase.appliedEventIds ?? []);
  return (event.requiresEventIds ?? []).filter((id) => !applied.has(id));
}

/**
 * Applies a data-backed operational event (SITUATIONS.md / data/situations.json,
 * mirrored in lib/playbooks.ts) to a live case: ticket status, due label and
 * notes change through the playbook reducer. The guest card only changes for
 * guest-relevant events; any team message becomes a pending DRAFT for Guest
 * Communication, never a sent message.
 *
 * - An event whose `requiresEventIds` are not applied yet changes nothing
 *   (the route answers 409 with `missingRequiredEvents`).
 * - The draft passes the past-time rule against the real Berlin clock: the
 *   11:40 offer replayed at 23:40 does not draft "today at 16:00".
 * - An event that establishes the cause marks its draft, and "Cause found"
 *   gets its time when Guest Communication approves that draft.
 */
export function applyLiveOperationalEvent(
  caseKey: string,
  event: OperationalEvent
): LiveCaseState | null {
  const existing = findCase(caseKey);
  if (!existing || !existing.progress) return existing;
  // Idempotent: replaying the same event adds no second draft or note.
  if (existing.appliedEventIds?.includes(event.id)) return existing;
  if (missingRequiredEvents(existing, event).length > 0) return existing;

  const nowMs = Date.now();
  const time = nowHHMM();
  const { tickets, progress } = applyOperationalEvent(event, existing.tickets, existing.progress);
  const draftTicket =
    tickets.find((t) => t.track === "repair" && isGuestVisibleTicket(t)) ??
    tickets.find((t) => isGuestVisibleTicket(t));
  const establishesCause =
    Boolean(progress.causeFoundTime) &&
    progress.causeFoundTime !== existing.progress.causeFoundTime;
  const guarded = event.teamMessage
    ? guardDraftTimes(event.teamMessage, progress.helpOnTheWayTime, time)
    : undefined;
  const pending: LivePendingGuestDraft[] =
    event.teamMessage && guarded && draftTicket
      ? [
          {
            id: `live-draft-${nowMs}`,
            ticketId: draftTicket.id,
            department: "Guest Communication",
            author: guestCommunicationOnShift(time),
            authorTeam: "Guest Communication",
            // Operator hint: the timeline is the SITUATIONS.md scenario day,
            // while the live clock and chat times are real Berlin time.
            internalReply: `Scenario event ${event.timeShort} (SITUATIONS.md, Sat 28.11.); times in this draft are scenario times, the live clock is real Berlin time (now ${time}). Check before approving. ${event.description}${guarded.hint}`,
            guestMessageDraft: guarded.draft,
            targetStep: Math.min(progress.currentStep, 2),
            targetTimeWindow: guarded.targetTimeWindow,
            createdAt: time,
            establishesCause: establishesCause || undefined,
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
