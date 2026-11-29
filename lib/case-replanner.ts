import {
  PLAYBOOK_DIRECTORY,
  createPatternBlueprint,
  detectSafetySignal,
  isGuestVisibleTicket,
  type OperationalEvent,
  type ParallelTicket,
} from "@/lib/playbooks";
import { formatGuestSafeDraft } from "@/lib/guest-safe-draft";
import type {
  CaseReplanPayload,
  CaseSeverity,
  LiveCaseState,
} from "@/lib/live-demo-store";

/*
 * Deterministic case replanner (merge decision 3).
 *
 * A guest follow-up in an active case never rewrites the plan and never calls
 * a language model. It may only:
 * - change the status, due label and notes (`adaptedReason`) of tickets that
 *   already exist, based on rules in HOW_WE_WORK.md and facts in data/;
 * - raise the case severity;
 * - add ONE guest message DRAFT, built by lib/guest-safe-draft, which Guest
 *   Communication approves or edits in /company before the guest sees it.
 * The immediate chat reply is a fixed acknowledgement with no times, no
 * offers and no promises. The guest card changes only when a draft is
 * approved (lib/live-demo-store.ts).
 *
 * Operational events (the S01 / S04 / S09 timelines from data/situations.json,
 * mirrored in lib/playbooks.ts) go through the playbook reducer via
 * `listDataBackedEvents` + `applyLiveOperationalEvent` in the store.
 */

export type FollowUpKind =
  /** Someone may be in danger (gas smell, smoke, fire, water from the ceiling): HOW_WE_WORK 11. */
  | "safety_danger"
  | "health_concern"
  | "move_or_refund"
  | "problem_back"
  | "entry_confirmation"
  | "accept_offer"
  | "status_question"
  | "other";

export interface CaseReplanResult extends CaseReplanPayload {
  provider: "deterministic";
  followUpKind: FollowUpKind;
}

const COMPENSATION_RULE = "HOW_WE_WORK Rules that hold for most cases (Compensation)";

const HEALTH_RE =
  /\b(sick|ill|krank|runny nose|fever|fieber|erkältet|erkaeltet|cough|husten|asthma|vomit\w*|breathing)\b/i;
const MOVE_OR_REFUND_RE =
  /\b(hotel|move us|move to|want to move|wants to move|another (apartment|flat|place)|andere wohnung|umziehen|umzug|money back|refund|erstattung|geld zurück|geld zurueck|cancel\w*|stornier\w*)\b/i;
const PROBLEM_BACK_RE =
  /\b(again|wieder|still (cold|not|broken|no)|immer noch|not resolved|nicht gelöst|nicht geloest|stopped again|is back)\b/i;
const TIME_RE = /\b([01]?\d|2[0-3]):[0-5]\d\b/;
const AGREE_RE =
  /\b(works|passt|ok|okay|fine|good|we will be|we'll be|wir sind|i will be|i'll be|yes|ja|gerne|einverstanden)\b/i;
const ACCEPT_RE = /^\s*(yes|ja|ok|okay|gerne|einverstanden)\b[\s\w,.]{0,30}$/i;
const QUESTION_RE =
  /\?|\b(any news|update|when|how long|wann|wie lange|neuigkeiten|status)\b/i;

/** Classifies a guest follow-up. Order matters: safety and money first. */
export function classifyFollowUp(message: string, tickets: ParallelTicket[] = []): FollowUpKind {
  const text = message.trim();
  if (!text) return "other";
  if (detectSafetySignal(text) === "danger") return "safety_danger";
  if (HEALTH_RE.test(text)) return "health_concern";
  if (MOVE_OR_REFUND_RE.test(text)) return "move_or_refund";
  if (PROBLEM_BACK_RE.test(text)) return "problem_back";
  if (TIME_RE.test(text) && AGREE_RE.test(text)) return "entry_confirmation";
  if (ACCEPT_RE.test(text)) {
    const relocation = findRelocationTicket(tickets);
    // Only an option Guest Communication actually offered (held and approved) can be accepted.
    if (relocation && relocation.status === "done") return "accept_offer";
    return "other";
  }
  if (QUESTION_RE.test(text)) return "status_question";
  return "other";
}

/**
 * Whether a guest message in an existing session should go through the
 * replanner instead of a first-turn chat answer.
 */
export function shouldReplanExistingCase(
  existingCase: LiveCaseState | null,
  message: string
): boolean {
  if (!existingCase) return false;
  const trimmed = message.trim();
  if (!trimmed) return false;

  if (existingCase.resolved) {
    return detectSafetySignal(trimmed) === "danger" || PROBLEM_BACK_RE.test(trimmed) || HEALTH_RE.test(trimmed) || /\b(cold|kalt|leak|gas|smoke|fire|locked out|ausgesperrt|broken|defekt|emergency|notfall|help|hilfe)\b/i.test(trimmed);
  }
  if (existingCase.planActivated || existingCase.handover) return true;

  // Still in the chat checks: only acute escalations jump to the case plan.
  if (existingCase.messages.length >= 2) {
    return HEALTH_RE.test(trimmed) || MOVE_OR_REFUND_RE.test(trimmed);
  }
  return false;
}

function findRelocationTicket(tickets: ParallelTicket[]): ParallelTicket | undefined {
  return (
    tickets.find((t) => t.id === "tkt-bridge-backup" || t.id === "tkt-gen-bridge") ??
    tickets.find(
      (t) => t.team === "Central Ops" && /replacement|availability|another place/i.test(t.title)
    )
  );
}

function findCompensationTicket(tickets: ParallelTicket[]): ParallelTicket | undefined {
  return tickets.find(
    (t) =>
      (t.track === "internal" || t.internalOnly) &&
      (/compensat/i.test(t.title) || t.team === "Guest Experience")
  );
}

function findRepairTicket(tickets: ParallelTicket[]): ParallelTicket | undefined {
  return tickets.find((t) => t.track === "repair" && !t.isPlanB && isGuestVisibleTicket(t));
}

function findCommsTicket(tickets: ParallelTicket[]): ParallelTicket | undefined {
  return (
    tickets.find((t) => t.track === "comms") ??
    tickets.find((t) => t.team === "Guest Communication" && isGuestVisibleTicket(t))
  );
}

/** Untrusted guest text as a short, single-line operator note. */
function snippet(text: string, max = 80): string {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

function clockHHMM(): string {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      timeZone: "Europe/Berlin",
    }).format(new Date());
  } catch {
    return "NOW";
  }
}

function acknowledgement(kind: FollowUpKind, language: "en" | "de"): string {
  // HOW_WE_WORK 11.1: danger first. 112 is the emergency number in the fire
  // safety rules of every building (data/properties.json).
  if (kind === "safety_danger") {
    return language === "de"
      ? "Wenn jemand in Gefahr ist, ruf bitte sofort die 112 an. Ich habe das sofort als dringend an unser Team weitergegeben. Wir melden uns hier bei dir."
      : "If anyone is in danger, please call 112 now. I have passed this to our team right away as urgent. We will update you here.";
  }
  if (language === "de") {
    if (kind === "health_concern") {
      return "Danke, dass du uns Bescheid gibst, und es tut mir leid. Ich habe das sofort als dringend an unser Team weitergegeben. Wir melden uns hier bei dir, sobald der nächste Schritt bestätigt ist.";
    }
    if (kind === "entry_confirmation") {
      return "Danke für deine Bestätigung. Ich habe das an unser Team weitergegeben. Niemand betritt die Wohnung ohne dein Okay.";
    }
    return "Danke, ich habe das sofort an unser Team weitergegeben. Wir melden uns hier bei dir, sobald der nächste Schritt bestätigt ist.";
  }
  if (kind === "health_concern") {
    return "Thank you for telling us, and I am sorry. I have passed this to our team right away as urgent. We will update you here as soon as the next step is confirmed.";
  }
  if (kind === "entry_confirmation") {
    return "Thank you for confirming. I have passed this to our team. Nobody will enter the apartment without your go-ahead.";
  }
  return "Thank you, I have passed this to our team right away. We will update you here as soon as the next step is confirmed.";
}

const SEVERITY_RANK: Record<CaseSeverity, number> = {
  urgent: 0,
  high: 1,
  medium: 2,
  low: 3,
  unclear: 4,
};

function raise(current: CaseSeverity, to: CaseSeverity): CaseSeverity {
  return SEVERITY_RANK[to] < SEVERITY_RANK[current] ? to : current;
}

/**
 * Pure, synchronous replan. `baseTickets` are the case's current tickets (or
 * the plan it would start with). Returns the same tickets with only status,
 * dueLabel and adaptedReason changed, plus at most one guest draft.
 */
export function replanTicketsForFollowUp(params: {
  existingCase: LiveCaseState;
  baseTickets: ParallelTicket[];
  guestMessage: string;
  detectedLanguage: "en" | "de";
}): CaseReplanResult {
  const { existingCase, guestMessage, detectedLanguage } = params;
  const time = clockHHMM();
  const dispatched = existingCase.dispatchApproved;
  const tickets = params.baseTickets.map((t) => ({
    ...t,
    // A plan that was never approved stays queued until Guest Communication dispatches it.
    status: existingCase.planActivated ? t.status : ("queued" as const),
  }));
  const kind = classifyFollowUp(guestMessage, tickets);
  const quoted = `"${snippet(guestMessage)}"`;

  const relocation = findRelocationTicket(tickets);
  const compensation = findCompensationTicket(tickets);
  const repair = findRepairTicket(tickets);
  const comms = findCommsTicket(tickets);

  let severity: CaseSeverity = existingCase.severity;
  let planUpdatedReason = `Guest follow-up at ${time}: ${quoted}. No plan change.`;
  let sources: string[] = ["HOW_WE_WORK Rules that hold for most cases (Hand over to a team, not a person)"];
  let reopen = false;
  let escalateToSafety = false;
  let guestDraft: CaseReplanPayload["guestDraft"];

  const startIfDispatched = (t: ParallelTicket) => {
    if (dispatched && t.status !== "done") t.status = "in_progress";
  };
  const draftFor = (ticket: ParallelTicket | undefined, internalReply: string) => {
    if (!ticket) return undefined;
    const d = formatGuestSafeDraft(ticket.team, internalReply, ticket);
    return {
      ticketId: ticket.id,
      internalReply,
      draft: d.draft,
      targetStep: d.targetStep,
      targetTimeWindow: d.targetTimeWindow,
    };
  };

  switch (kind) {
    case "safety_danger": {
      // The store switches the case to the emergency plan (HOW_WE_WORK 11);
      // the old plan's tickets are paused there, not replanned here.
      const wasUrgent = severity === "urgent";
      severity = "urgent";
      escalateToSafety = existingCase.patternId !== "safety_emergency";
      reopen = existingCase.resolved;
      sources = ["HOW_WE_WORK 11.1", "HOW_WE_WORK 11.3"];
      const changes = [
        wasUrgent ? "" : "severity raised to urgent",
        escalateToSafety ? "plan switched to the emergency plan" : "",
      ].filter(Boolean);
      planUpdatedReason = `Guest reports a possible danger at ${time} (${quoted})${changes.length ? `; ${changes.join(", ")}` : "; already on the emergency plan"} (HOW_WE_WORK 11.1).`;
      break;
    }

    case "health_concern": {
      const wasUrgent = severity === "urgent";
      const relocationWasAtOnce = relocation?.dueLabel === "AT ONCE";
      severity = "urgent";
      sources = ["HOW_WE_WORK 10.2", "HOW_WE_WORK 10.3", "HOW_WE_WORK 10.4", "HOW_WE_WORK 10.5"];
      if (relocation) {
        startIfDispatched(relocation);
        relocation.dueLabel = "AT ONCE";
        relocation.adaptedReason = `Guest reports a health concern at ${time} (${quoted}). A move is needed if the flat is not usable (10.2): search in 10.3 order, hold before any offer (10.4), offer one option (10.5).`;
        guestDraft = draftFor(relocation, "Relocation check: availability of another apartment.");
      } else if (comms) {
        comms.adaptedReason = `Guest reports a health concern at ${time} (${quoted}). Urgent: answer at once (Rules that hold for most cases, How fast).`;
        guestDraft = draftFor(comms, "");
      }
      // Only name what actually changed in this turn.
      const changes = [
        wasUrgent ? "" : "severity raised to urgent",
        relocation && !relocationWasAtOnce ? "the replacement check moved to AT ONCE" : "",
      ].filter(Boolean);
      planUpdatedReason = `Guest reported a health concern at ${time}${changes.length ? `; ${changes.join(" and ")}` : "; no plan change (already urgent)"}.`;
      break;
    }

    case "move_or_refund": {
      const severityBefore = severity;
      const relocationWasAtOnce = relocation?.dueLabel === "AT ONCE";
      const compensationWasQueued = compensation?.status === "queued";
      severity = raise(severity, "high");
      sources = ["HOW_WE_WORK 10.3", "HOW_WE_WORK 10.4", "HOW_WE_WORK 10.5", COMPENSATION_RULE];
      if (relocation) {
        startIfDispatched(relocation);
        relocation.dueLabel = "AT ONCE";
        relocation.adaptedReason = `Guest asks to move or get money back at ${time} (${quoted}). Guest Communication answers with one held option or, if no flat is free, free cancellation of the unused nights (HOW_WE_WORK 10, What often goes wrong). Hold before offering (10.4).`;
        guestDraft = draftFor(relocation, "Relocation check: availability of another apartment.");
      }
      if (compensation) {
        if (compensation.status === "queued") compensation.status = "in_progress";
        compensation.adaptedReason = `Guest asked about money at ${time}. Fix first, compensate second: Guest Communication decides within its limits after the fix or move; above them Guest Experience (Mon to Fri).`;
      }
      if (!relocation && comms) {
        comms.adaptedReason = `Guest asks to move or get money back at ${time} (${quoted}). No replacement check in this plan: Guest Communication decides the next step.`;
        guestDraft = draftFor(comms, "");
      }
      const changes = [
        severity !== severityBefore ? `severity raised to ${severity}` : "",
        relocation && !relocationWasAtOnce ? "replacement check moved to AT ONCE" : "",
        compensation && compensationWasQueued ? "compensation review opened (decided after the fix)" : "",
      ].filter(Boolean);
      planUpdatedReason = `Guest asked to move or get money back at ${time}${changes.length ? `; ${changes.join("; ")}` : "; no plan change"}.`;
      break;
    }

    case "problem_back": {
      severity = raise(severity, "high");
      sources = ["HOW_WE_WORK 7 (What often goes wrong)"];
      reopen = existingCase.resolved;
      if (repair) {
        if (repair.status === "done" || dispatched) repair.status = "in_progress";
        repair.adaptedReason = `Guest reports the problem is back at ${time} (${quoted}): the job was closed but the problem is still there (HOW_WE_WORK 7, What often goes wrong).`;
        guestDraft = draftFor(repair, "");
      } else if (comms) {
        comms.adaptedReason = `Guest reports the problem is back at ${time} (${quoted}).`;
        guestDraft = draftFor(comms, "");
      }
      planUpdatedReason = `Guest reports the problem is back at ${time}${reopen ? "; case reopened" : ""}.`;
      break;
    }

    case "entry_confirmation": {
      sources = ["HOW_WE_WORK 7.4"];
      const target = repair ?? comms;
      if (target) {
        target.adaptedReason = `Guest agrees to entry (${quoted}) at ${time}. Visits are announced; nobody enters without the guest's go-ahead (7.4).`;
      }
      planUpdatedReason = `Guest confirmed entry at ${time}. No status change.`;
      break;
    }

    case "accept_offer": {
      sources = ["HOW_WE_WORK 10.5"];
      if (relocation) {
        relocation.adaptedReason = `Guest accepts the offered option at ${time}. Guest Communication confirms the details with the guest (10.5).`;
      }
      planUpdatedReason = `Guest accepted the offered option at ${time}. The case stays open until the move is confirmed.`;
      break;
    }

    case "status_question":
    case "other":
    default: {
      if (comms) {
        comms.adaptedReason = `Guest follow-up at ${time}: ${quoted}. Reply with the confirmed status; never ask the guest to wait without saying until when (HOW_WE_WORK 9, What often goes wrong).`;
      }
      sources = ["HOW_WE_WORK 9 (What often goes wrong)"];
      break;
    }
  }

  return {
    reply: acknowledgement(kind, detectedLanguage),
    language: detectedLanguage,
    severity,
    planUpdatedReason,
    outcomeHeadline: "",
    customSubline: "",
    customRightNow: "",
    sources,
    updatedTickets: tickets,
    // Only Guest Communication marks a fix; a guest "yes" never closes a case.
    markReadyToConfirm: false,
    reopen,
    escalateToSafety: escalateToSafety || undefined,
    guestDraft,
    provider: "deterministic",
    followUpKind: kind,
  };
}

/**
 * Data-backed operational events for a live case: the timeline of the known
 * situation that uses the same unit and the same playbook (S01 Loft 31
 * heating, S04 Balcony 21 building heating, S09 Kanalblick wifi). Other cases
 * get none, because no outcome for them is in the data.
 */
export function listDataBackedEvents(
  liveCase: Pick<LiveCaseState, "patternId" | "unitName" | "guestFirstName">
): OperationalEvent[] {
  const entry = Object.entries(PLAYBOOK_DIRECTORY.knownSituations).find(
    ([, s]) => s.unitName === liveCase.unitName && s.pattern === liveCase.patternId
  );
  if (!entry) return [];
  const [situationId] = entry;
  return createPatternBlueprint(
    situationId,
    "",
    "",
    liveCase.guestFirstName || "Guest",
    liveCase.unitName
  ).operationalEvents;
}

export function findDataBackedEvent(
  liveCase: Pick<LiveCaseState, "patternId" | "unitName" | "guestFirstName">,
  eventId: string
): OperationalEvent | undefined {
  return listDataBackedEvents(liveCase).find((e) => e.id === eventId);
}
