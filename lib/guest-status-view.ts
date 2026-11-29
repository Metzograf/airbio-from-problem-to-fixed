import type {
  GuestProgressState,
  ParallelTicket,
  ProblemPatternId,
} from "@/lib/playbooks";

export type GuestBadgeTone = "neutral" | "active" | "late" | "done";
export type GuestTimelineItemState = "done" | "active" | "open" | "late";
export type GuestActionIntent = "call" | "request_call" | "ask" | "confirm" | "not_yet";

export interface GuestTimelineRow {
  label: string;
  state: GuestTimelineItemState;
  right: string;
}

export interface GuestActionButton {
  label: string;
  kind: "primary" | "secondary";
  intent: GuestActionIntent;
  href?: string;
}

/**
 * The ticket fields a guest view may read. `ParallelTicket` is assignable to
 * it, and `toGuestSafeLiveCase` (lib/live-demo-store.ts) produces exactly
 * this shape: no owner, team, detail, rule, notes or due labels.
 */
export interface GuestViewTicket {
  id: string;
  track: ParallelTicket["track"];
  status: ParallelTicket["status"];
  title?: string;
  guestMilestoneEffect?: string;
  guestVisible?: boolean;
  internalOnly?: boolean;
  team?: ParallelTicket["team"];
  guestText?: string;
  guestAction?: string;
  windowLabel?: string;
  isPlanB?: boolean;
  planBText?: string;
  /** Operator-side only (never in the guest payload): drives the `isLate` flag. */
  dueAt?: string;
}

export interface GuestStatusView {
  step: 1 | 2 | 3 | 4 | 5;
  badge: {
    text: string;
    tone: GuestBadgeTone;
  };
  nextUpdateLabel: string;
  headline: string;
  subline: string;
  rightNow?: string;
  timeline: GuestTimelineRow[];
  planB?: string;
  actions: GuestActionButton[];
  /** Night hint from data/people.json (Guest Communication team availability). */
  nightNote?: string;
  /**
   * True for a safety emergency (gas smell, smoke, fire, water from the
   * ceiling; pattern `safety_emergency`, HOW_WE_WORK 11). The card shows the
   * emergency flow and "call 112 if anyone is in danger" first.
   */
  safety?: boolean;
  stickyText: string;
  /** Operator-only flags surfaced in /company so the team sees delays */
  isLate: boolean;
  isUpdateOverdue: boolean;
}

export interface GuestViewCaseInput {
  createdAt: number;
  causeFoundAt?: number;
  dispatchedAt?: number;
  repairedAt?: number;
  guestConfirmedAt?: number;
  lastGuestUpdateAt: number;
  updateIntervalMin: number;
  dispatchApproved: boolean;
  patternId?: ProblemPatternId;
  patternLabel: string;
  tickets: GuestViewTicket[];
  outcomeHeadline?: string;
  customSubline?: string;
  customRightNow?: string;
}

/**
 * All guest-facing clock times are Europe/Berlin (the case city clock and the
 * Guest Communication roster), never the server or browser time zone.
 */
const GUEST_TIME_ZONE = "Europe/Berlin";

/** HOW_WE_WORK 11.1; 112 is in the fire safety rules of every building (properties.json). */
const SAFETY_RIGHT_NOW = "If anyone is in danger, call 112 now.";

function formatClockHHMM(ms: number): string {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      timeZone: GUEST_TIME_ZONE,
    }).format(new Date(ms));
  } catch {
    return "NOW";
  }
}

function berlinHourAndWeekday(ms: number): { hour: number; weekday: string } {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      hourCycle: "h23",
      weekday: "short",
      timeZone: GUEST_TIME_ZONE,
    }).formatToParts(new Date(ms));
    const hour = Number(parts.find((p) => p.type === "hour")?.value ?? "12");
    const weekday = parts.find((p) => p.type === "weekday")?.value ?? "";
    return { hour, weekday };
  } catch {
    return { hour: 12, weekday: "" };
  }
}

/** 23:00 to 07:00 Berlin time. */
function isNightShift(ms: number): boolean {
  const { hour } = berlinHourAndWeekday(ms);
  return hour >= 23 || hour < 7;
}

/**
 * The night phone is staffed 23:00 to 07:00 on the nights that start on
 * Friday, Saturday and Sunday (data/people.json, Marek Nowak: "Night phone
 * 23:00 to 07:00, Fri to Sun"). After midnight the night belongs to the day
 * before, so Sat, Sun and Mon mornings count.
 */
function isNightLineStaffed(ms: number): boolean {
  const { hour, weekday } = berlinHourAndWeekday(ms);
  if (hour >= 23) return ["Fri", "Sat", "Sun"].includes(weekday);
  if (hour < 7) return ["Sat", "Sun", "Mon"].includes(weekday);
  return false;
}

function isTicketGuestVisible(ticket: GuestViewTicket): boolean {
  if (ticket.guestVisible === false) return false;
  if (ticket.internalOnly) return false;
  if (ticket.track === "comms" || ticket.track === "internal") return false;
  if (ticket.team === "Guest Experience") return false;
  const lower = (ticket.title ?? "").toLowerCase();
  if (
    lower.includes("owner") ||
    lower.includes("grundbesitz") ||
    lower.includes("keep guest updated") ||
    lower.includes("stay adjustment")
  ) {
    return false;
  }
  return true;
}

interface DomainLabels {
  safety?: boolean;
  step3Label: string;
  step4Label: string;
  activeBadge: string;
  tonightHeadline: string;
  fixedHeadline: string;
  confirmYesLabel: string;
}

function resolveDomainLabels(
  patternId?: ProblemPatternId,
  patternLabel = ""
): DomainLabels {
  const lower = patternLabel.toLowerCase();
  // Safety first: a gas smell in a wifi session must not keep the wifi labels.
  if (patternId === "safety_emergency" || (!patternId && (lower.includes("emergency plan") || lower.includes("your safety")))) {
    return {
      safety: true,
      step3Label: "Help on the way",
      step4Label: "Safe again",
      activeBadge: "Urgent",
      tonightHeadline: "If anyone is in danger, call 112 now. Our team is on it.",
      fixedHeadline: "Our team reports that everything is safe again.",
      confirmYesLabel: "Yes, all safe",
    };
  }
  if (
    patternId === "heating_unit_failure" ||
    patternId === "building_utility_outage" ||
    lower.includes("heating") ||
    lower.includes("warmth")
  ) {
    return {
      step3Label: "Help on the way",
      step4Label: "Heating repaired",
      activeBadge: "On the way",
      tonightHeadline: "We are working on your heating.",
      fixedHeadline: "Our team reports your heating works again.",
      confirmYesLabel: "Yes, it's warm",
    };
  }
  if (
    patternId === "connectivity_outage" ||
    lower.includes("connection") ||
    lower.includes("wi-fi")
  ) {
    return {
      step3Label: "Help on the way",
      step4Label: "Wi-Fi restored",
      activeBadge: "On the way",
      tonightHeadline: "We are working on your connection.",
      fixedHeadline: "Our team reports your Wi-Fi works again.",
      confirmYesLabel: "Yes, it works",
    };
  }
  if (
    patternId === "appliance_or_fixture_issue" ||
    lower.includes("appliance") ||
    lower.includes("repair plan")
  ) {
    return {
      step3Label: "Help on the way",
      step4Label: "Repair done",
      activeBadge: "On the way",
      tonightHeadline: "We are arranging the repair.",
      fixedHeadline: "Our team reports the repair is done.",
      confirmYesLabel: "Yes, it works",
    };
  }
  if (lower.includes("access") || lower.includes("lock") || lower.includes("key")) {
    return {
      step3Label: "Help on the way",
      step4Label: "Access restored",
      activeBadge: "On the way",
      tonightHeadline: "We are working on your access.",
      fixedHeadline: "Our team reports your door access works again.",
      confirmYesLabel: "Yes, I'm inside",
    };
  }
  return {
    step3Label: "Help on the way",
    step4Label: "Issue resolved",
    activeBadge: "On the way",
    tonightHeadline: "We are taking care of your request.",
    fixedHeadline: "Our team reports this is resolved.",
    confirmYesLabel: "Yes, all good",
  };
}

/**
 * Pure derivation function: computes the guest-facing status card strictly
 * from the case, its guest-visible tickets and `nowMs`.
 *
 * Guest copy rules (AGENTS.md, FIX_BRIEF):
 * - No estimated arrival times. A time is shown only when a ticket carries a
 *   confirmed `windowLabel` (set when Guest Communication approves a draft
 *   with a confirmed time). `dueAt` only drives the operator `isLate` flag.
 * - No Plan B promise unless the Plan B ticket is held (status done) and has
 *   approved `planBText`.
 * - No staff phone number: data/people.json does not mark any number as
 *   guest-facing, so the guest gets "Request a call" (team), not a tel: link.
 * - All clock times in Europe/Berlin.
 */
export function toGuestStatusView(
  input: GuestViewCaseInput,
  nowMs: number = Date.now()
): GuestStatusView {
  const domain = resolveDomainLabels(input.patternId, input.patternLabel);
  const reportedClock = formatClockHHMM(input.createdAt);
  const causeFound = typeof input.causeFoundAt === "number";
  const causeFoundClock = causeFound ? formatClockHHMM(input.causeFoundAt as number) : "";

  // Next update. `isUpdateOverdue` is an operator flag for every case. The
  // guest sees a clock time only where the data backs a cadence: building
  // emergencies, "update at least every 30 minutes" (HOW_WE_WORK 11.4), and
  // never at night (23:00 to 07:00 messages wait until 07:00, people.json).
  // Everywhere else the card says updates come here, without a time.
  const intervalMs = Math.max(5, input.updateIntervalMin || 30) * 60_000;
  const nextUpdateTargetMs = (input.lastGuestUpdateAt || input.createdAt) + intervalMs;
  const isUpdateOverdue =
    !input.guestConfirmedAt && !input.repairedAt && nextUpdateTargetMs <= nowMs;
  const nextUpdateClock = formatClockHHMM(nextUpdateTargetMs);
  // A safety emergency follows HOW_WE_WORK 11 ("at night or on a weekend"),
  // so its 30 minute cadence also holds at night while the night phone is
  // staffed (people.json, Fri to Sun nights).
  const isSafety = Boolean(domain.safety);
  const cadenceHoldsNow = isSafety
    ? !isNightShift(nowMs) || isNightLineStaffed(nowMs)
    : !isNightShift(nowMs) && !isNightShift(nextUpdateTargetMs);
  const showUpdateClock =
    (input.patternId === "building_utility_outage" || isSafety) &&
    !isUpdateOverdue &&
    cadenceHoldsNow;
  const nextUpdateLabel = showUpdateClock ? `NEXT UPDATE ${nextUpdateClock}` : "UPDATES HERE";
  const nextUpdateProse = showUpdateClock ? `by ${nextUpdateClock}` : "here";

  // Strictly guest-visible tickets
  const visibleTickets = input.tickets.filter(isTicketGuestVisible);
  const planBTicket = visibleTickets.find((t) => t.isPlanB);
  const bridgeTickets = visibleTickets.filter((t) => t.track === "bridge" && !t.isPlanB);
  const repairTickets = visibleTickets.filter((t) => t.track === "repair" && !t.isPlanB);

  const openBridge = bridgeTickets.find((t) => t.status !== "done");
  const doneBridge = bridgeTickets.find((t) => t.status === "done");
  const primaryRepair = repairTickets.find((t) => t.status !== "done") ?? repairTickets[0];

  // Night (23:00 to 07:00 Berlin): messages wait until 07:00 (people.json,
  // guest_comm_de_at); the night phone is staffed Fri to Sun nights.
  const night = isNightShift(nowMs);
  const nightLine = night && isNightLineStaffed(nowMs);
  const activeStepActions: GuestActionButton[] = nightLine
    ? [
        { label: "Request a call", kind: "primary", intent: "request_call" },
        { label: "Ask a question", kind: "secondary", intent: "ask" },
      ]
    : night
      ? [{ label: "Ask a question", kind: "primary", intent: "ask" }]
      : [
          { label: "Request a call", kind: "primary", intent: "request_call" },
          { label: "Ask a question", kind: "secondary", intent: "ask" },
        ];
  const nightNote = night
    ? nightLine
      ? "At night one colleague is on call by phone. Messages are answered from 07:00."
      : "Messages sent at night are answered from 07:00."
    : undefined;

  const causeRow = (fallbackState: GuestTimelineItemState): GuestTimelineRow =>
    causeFound
      ? { label: "Cause found", state: "done", right: causeFoundClock }
      : { label: "Cause found", state: fallbackState, right: "BEING CHECKED" };

  // ── STEP 5: Guest confirmed ──────────────────────────────────────────────
  if (input.guestConfirmedAt) {
    const confirmedClock = formatClockHHMM(input.guestConfirmedAt);
    const repairedClock = formatClockHHMM(input.repairedAt ?? input.guestConfirmedAt);
    return {
      step: 5,
      badge: { text: "Confirmed", tone: "done" },
      nextUpdateLabel: `CLOSED ${confirmedClock}`,
      headline: input.outcomeHeadline || "All done. Enjoy your stay.",
      subline: "Thank you for confirming that everything works.",
      timeline: [
        { label: "Reported", state: "done", right: reportedClock },
        causeFound
          ? { label: "Cause found", state: "done", right: causeFoundClock }
          : { label: "Cause found", state: "done", right: "" },
        {
          label: domain.step3Label,
          state: "done",
          right: input.dispatchedAt ? formatClockHHMM(input.dispatchedAt) : "",
        },
        { label: domain.step4Label, state: "done", right: repairedClock },
        { label: "Confirmed by you", state: "done", right: confirmedClock },
      ],
      actions: [],
      stickyText: "All done · confirmed by you",
      isLate: false,
      isUpdateOverdue: false,
    };
  }

  // ── STEP 4: team reports fixed, awaiting guest confirmation ──────────────
  if (input.repairedAt) {
    const repairedClock = formatClockHHMM(input.repairedAt);
    return {
      step: 4,
      badge: { text: "Ready to confirm", tone: "active" },
      nextUpdateLabel: "AWAITING YOUR CHECK",
      headline: input.outcomeHeadline || domain.fixedHeadline,
      subline:
        "Please let us know whether everything works for you, so we can close your request.",
      timeline: [
        { label: "Reported", state: "done", right: reportedClock },
        causeFound
          ? { label: "Cause found", state: "done", right: causeFoundClock }
          : { label: "Cause found", state: "done", right: "" },
        {
          label: domain.step3Label,
          state: "done",
          right: input.dispatchedAt ? formatClockHHMM(input.dispatchedAt) : "",
        },
        { label: domain.step4Label, state: "done", right: repairedClock },
        { label: "Confirmed by you", state: "active", right: "AWAITING YOU" },
      ],
      actions: [
        { label: domain.confirmYesLabel, kind: "primary", intent: "confirm" },
        { label: "Not yet", kind: "secondary", intent: "not_yet" },
      ],
      stickyText: "Ready to confirm · please check",
      isLate: false,
      isUpdateOverdue: false,
    };
  }

  // ── STEP 2: handed over, awaiting Guest Communication plan approval ──────
  if (!input.dispatchApproved) {
    return {
      step: 2,
      badge: { text: isSafety ? "Urgent" : "Team notified", tone: "active" },
      nextUpdateLabel,
      headline:
        input.outcomeHeadline ||
        (isSafety
          ? "If anyone is in danger, call 112 now."
          : showUpdateClock
            ? `We are on it. You will hear from us ${nextUpdateProse}.`
            : "We are on it. We will update you here."),
      subline: isSafety
        ? `Our team has your message as urgent. You will hear from us ${nextUpdateProse}.`
        : "Our team has your request and will share the next step as soon as it is confirmed.",
      rightNow: isSafety ? SAFETY_RIGHT_NOW : undefined,
      timeline: [
        { label: "Reported", state: "done", right: reportedClock },
        causeRow("active"),
        { label: domain.step3Label, state: "open", right: "TIME BEING CONFIRMED" },
        { label: domain.step4Label, state: "open", right: "TIME BEING CONFIRMED" },
        { label: "Confirmed by you", state: "open", right: "" },
      ],
      actions: activeStepActions,
      nightNote,
      safety: isSafety || undefined,
      stickyText: isSafety
        ? "Urgent · call 112 if anyone is in danger"
        : showUpdateClock
          ? `Team notified · update ${nextUpdateProse}`
          : "Team notified · updates here",
      isLate: false,
      isUpdateOverdue,
    };
  }

  // ── STEP 3: plan approved and underway ───────────────────────────────────
  // Operator flag only: an open guest-visible bridge ticket past its due time.
  const isLate = bridgeTickets.some((t) => {
    if (t.status === "done" || !t.dueAt) return false;
    const dueMs = Date.parse(t.dueAt);
    return !Number.isNaN(dueMs) && dueMs < nowMs;
  });

  let step3Right = "IN PROGRESS";
  let bridgeSentence = "";
  if (openBridge) {
    const label = openBridge.guestText || openBridge.guestMilestoneEffect;
    bridgeSentence = label ? `In progress: ${lowerFirst(label)}.` : "";
  } else if (doneBridge) {
    step3Right = input.dispatchedAt ? formatClockHHMM(input.dispatchedAt) : "DONE";
  }

  let step4Right = "TIME BEING CONFIRMED";
  let repairSentence = "";
  if (primaryRepair) {
    if (primaryRepair.status === "done") {
      step4Right = "DONE";
    } else if (primaryRepair.windowLabel) {
      step4Right = primaryRepair.windowLabel.toUpperCase();
      repairSentence = `Repair visit confirmed: ${lowerFirst(primaryRepair.windowLabel)}.`;
    } else {
      repairSentence = `We will confirm the repair time ${nextUpdateProse}.`;
    }
  }

  const subline =
    input.customSubline?.trim() || [bridgeSentence, repairSentence].filter(Boolean).join(" ").trim();

  const rightNowTicket = visibleTickets.find((t) => Boolean(t.guestAction) && t.status !== "done");
  const rightNow =
    input.customRightNow?.trim() ||
    rightNowTicket?.guestAction ||
    (isSafety ? SAFETY_RIGHT_NOW : undefined);

  // Plan B only once it is held (done) and Guest Communication approved its text.
  const planB =
    planBTicket && planBTicket.status === "done" && planBTicket.planBText
      ? planBTicket.planBText
      : undefined;

  let headline = domain.tonightHeadline;
  if (input.outcomeHeadline) {
    headline = input.outcomeHeadline;
  } else if (primaryRepair?.windowLabel && primaryRepair.status !== "done") {
    headline = `Repair visit confirmed: ${lowerFirst(primaryRepair.windowLabel)}.`;
  }

  const step3State: GuestTimelineItemState = !openBridge && doneBridge ? "done" : "active";
  const step4State: GuestTimelineItemState = !openBridge && doneBridge ? "active" : "open";

  return {
    step: 3,
    badge: { text: domain.activeBadge, tone: "active" },
    nextUpdateLabel,
    headline,
    subline: subline || `We will share the next confirmed step ${nextUpdateProse}.`,
    rightNow,
    timeline: [
      { label: "Reported", state: "done", right: reportedClock },
      causeRow("active"),
      { label: domain.step3Label, state: step3State, right: step3Right },
      { label: domain.step4Label, state: step4State, right: step4Right },
      { label: "Confirmed by you", state: "open", right: "" },
    ],
    planB,
    actions: activeStepActions,
    nightNote,
    safety: isSafety || undefined,
    stickyText: showUpdateClock
      ? `${domain.activeBadge} · update ${nextUpdateClock}`
      : `${domain.activeBadge} · updates here`,
    isLate,
    isUpdateOverdue,
  };
}

function lowerFirst(text: string): string {
  const t = text.trim();
  if (!t) return t;
  // Keep acronyms and names ("Wi-Fi", "Today") readable: only lower a plain first word.
  return /^[A-Z][a-z]/.test(t) ? t.charAt(0).toLowerCase() + t.slice(1) : t;
}

/**
 * Adapter for predefined scenario views that only pass a `GuestProgressState`
 * (the playbook card). It reads the playbook's own guest wording and invents
 * no times: without a confirmed time it says the time is being confirmed.
 */
export function fromLegacyProgressState(
  progress: GuestProgressState,
  _nowMs: number = Date.now()
): GuestStatusView {
  const domain = resolveDomainLabels(progress.patternId, progress.patternLabel);
  // "Cause found" is done only when a cause time was recorded (the playbook
  // or an event established it). Moving to step 2 or later alone (dispatch,
  // a triage plan) does not mean a cause is known, so no time is invented.
  const causeFound = Boolean(progress.causeFoundTime);
  const causeRight = progress.causeFoundTime ?? "BEING CHECKED";
  const closedCauseRow: GuestTimelineRow = causeFound
    ? { label: "Cause found", state: "done", right: causeRight }
    : { label: "Cause found", state: "done", right: "" };

  if (progress.currentStep >= 4) {
    return {
      step: 5,
      badge: { text: "Confirmed", tone: "done" },
      nextUpdateLabel: progress.confirmedTime ?? "CLOSED",
      headline: "All done. Enjoy your stay.",
      subline: "Thank you for confirming that everything works.",
      timeline: [
        { label: "Reported", state: "done", right: progress.reportedTime },
        closedCauseRow,
        { label: domain.step3Label, state: "done", right: progress.helpOnTheWayTime ?? "DONE" },
        { label: domain.step4Label, state: "done", right: progress.fixedTime ?? "DONE" },
        { label: "Confirmed by you", state: "done", right: progress.confirmedTime ?? "DONE" },
      ],
      actions: [],
      stickyText: "All done · confirmed by you",
      isLate: false,
      isUpdateOverdue: false,
    };
  }

  if (progress.awaitingGuestConfirmation || progress.currentStep === 3) {
    return {
      step: 4,
      badge: { text: "Ready to confirm", tone: "active" },
      nextUpdateLabel: "AWAITING YOUR CHECK",
      headline: domain.fixedHeadline,
      subline: progress.guestStatusLine,
      timeline: [
        { label: "Reported", state: "done", right: progress.reportedTime },
        closedCauseRow,
        { label: domain.step3Label, state: "done", right: progress.helpOnTheWayTime ?? "DONE" },
        { label: domain.step4Label, state: "done", right: progress.fixedTime ?? "DONE" },
        { label: "Confirmed by you", state: "active", right: "AWAITING YOU" },
      ],
      actions: [
        { label: domain.confirmYesLabel, kind: "primary", intent: "confirm" },
        { label: "Not yet", kind: "secondary", intent: "not_yet" },
      ],
      stickyText: "Ready to confirm · please check",
      isLate: false,
      isUpdateOverdue: false,
    };
  }

  return {
    step: 3,
    badge: { text: domain.activeBadge, tone: "active" },
    nextUpdateLabel: progress.lastUpdatedAt ? `UPDATED ${progress.lastUpdatedAt}` : "UPDATES HERE",
    headline: domain.tonightHeadline,
    subline: progress.guestStatusLine,
    rightNow: progress.nowCardBody,
    timeline: [
      { label: "Reported", state: "done", right: progress.reportedTime },
      { label: "Cause found", state: causeFound ? "done" : "active", right: causeRight },
      {
        label: domain.step3Label,
        state: progress.currentStep >= 2 ? "active" : "open",
        right: progress.helpOnTheWayTime ?? "TIME BEING CONFIRMED",
      },
      { label: domain.step4Label, state: "open", right: "TIME BEING CONFIRMED" },
      { label: "Confirmed by you", state: "open", right: "" },
    ],
    actions: [
      { label: "Request a call", kind: "primary", intent: "request_call" },
      { label: "Ask a question", kind: "secondary", intent: "ask" },
    ],
    safety: domain.safety || undefined,
    stickyText: `${domain.activeBadge} · updates here`,
    isLate: false,
    isUpdateOverdue: false,
  };
}
