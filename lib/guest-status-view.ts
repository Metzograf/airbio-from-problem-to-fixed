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
  tickets: ParallelTicket[];
  outcomeHeadline?: string;
  customSubline?: string;
  customRightNow?: string;
}

/** Real night-phone number from data/people.json (Marek Nowak, 23:00 to 07:00) */
const ARBIO_NIGHT_PHONE_E164 = "+493023125192";

function formatClockHHMM(ms: number): string {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(ms));
  } catch {
    return "NOW";
  }
}

function isNightShift(ms: number): boolean {
  const h = new Date(ms).getHours();
  return h >= 23 || h < 7;
}

function isTicketGuestVisible(ticket: ParallelTicket): boolean {
  if (ticket.guestVisible === false) return false;
  if (ticket.track === "comms" || ticket.track === "internal") return false;
  const lower = ticket.title.toLowerCase();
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
  step3Label: string;
  step4Label: string;
  activeBadge: string;
  tonightHeadline: string;
  fixedHeadline: string;
  confirmYesLabel: string;
  lateNoun: string;
  stickyNoun: string;
  thingNoun: string;
}

function resolveDomainLabels(
  patternId?: ProblemPatternId,
  patternLabel = ""
): DomainLabels {
  const lower = patternLabel.toLowerCase();
  if (
    patternId === "heating_unit_failure" ||
    patternId === "building_utility_outage" ||
    lower.includes("heating") ||
    lower.includes("warmth")
  ) {
    return {
      step3Label: "Warmth on the way",
      step4Label: "Heating repaired",
      activeBadge: "Help on the way",
      tonightHeadline: "You'll be warm tonight.",
      fixedHeadline: "Your heating works again.",
      confirmYesLabel: "Yes, it's warm",
      lateNoun: "the heater",
      stickyNoun: "heater",
      thingNoun: "the boiler",
    };
  }
  if (
    patternId === "connectivity_outage" ||
    lower.includes("connection") ||
    lower.includes("wi-fi")
  ) {
    return {
      step3Label: "Connection on the way",
      step4Label: "Wi-Fi restored",
      activeBadge: "Help on the way",
      tonightHeadline: "You'll be back online shortly.",
      fixedHeadline: "Your Wi-Fi works again.",
      confirmYesLabel: "Yes, it works",
      lateNoun: "backup Wi-Fi",
      stickyNoun: "backup Wi-Fi",
      thingNoun: "the router line",
    };
  }
  if (
    patternId === "appliance_or_fixture_issue" ||
    lower.includes("appliance") ||
    lower.includes("repair plan")
  ) {
    return {
      step3Label: "Support on the way",
      step4Label: "Appliance repaired",
      activeBadge: "Help on the way",
      tonightHeadline: "We're sorting out the repair today.",
      fixedHeadline: "Everything works again.",
      confirmYesLabel: "Yes, it works",
      lateNoun: "our repair update",
      stickyNoun: "update",
      thingNoun: "the appliance",
    };
  }
  if (lower.includes("access") || lower.includes("lock") || lower.includes("key")) {
    return {
      step3Label: "Access on the way",
      step4Label: "Access restored",
      activeBadge: "Access on the way",
      tonightHeadline: "We're getting you inside right now.",
      fixedHeadline: "Your door access works again.",
      confirmYesLabel: "Yes, I'm inside",
      lateNoun: "on-site help",
      stickyNoun: "access help",
      thingNoun: "the lock",
    };
  }
  return {
    step3Label: "Help on the way",
    step4Label: "Issue resolved",
    activeBadge: "Help on the way",
    tonightHeadline: "We're taking care of your stay today.",
    fixedHeadline: "Everything should be resolved now.",
    confirmYesLabel: "Yes, all good",
    lateNoun: "our on-site support",
    stickyNoun: "update",
    thingNoun: "the issue",
  };
}

/**
 * Pure derivation function: computes the guest-facing Variant A Status Card
 * strictly from the case + sub-tickets and `nowMs` (zero internal leaks, zero past open times).
 */
export function toGuestStatusView(
  input: GuestViewCaseInput,
  nowMs: number = Date.now()
): GuestStatusView {
  const domain = resolveDomainLabels(input.patternId, input.patternLabel);
  const reportedClock = formatClockHHMM(input.createdAt);
  const causeFoundClock = formatClockHHMM(input.causeFoundAt ?? input.createdAt);

  // Next update calculation (never shows a timestamp in the past to the guest)
  const intervalMs = Math.max(5, input.updateIntervalMin || 30) * 60_000;
  const nextUpdateTargetMs = (input.lastGuestUpdateAt || input.createdAt) + intervalMs;
  const isUpdateOverdue =
    !input.guestConfirmedAt && !input.repairedAt && nextUpdateTargetMs <= nowMs;
  const nextUpdateClock = formatClockHHMM(nextUpdateTargetMs);
  const nextUpdateLabel = isUpdateOverdue
    ? "NEXT UPDATE IN A FEW MIN"
    : `NEXT UPDATE ${nextUpdateClock}`;
  const nextUpdateProse = isUpdateOverdue ? "in a few minutes" : `by ${nextUpdateClock}`;

  // Filter strictly to guest-visible tickets
  const visibleTickets = input.tickets.filter(isTicketGuestVisible);
  const planBTicket = visibleTickets.find((t) => t.isPlanB);
  const bridgeTickets = visibleTickets.filter(
    (t) => t.track === "bridge" && !t.isPlanB
  );
  const repairTickets = visibleTickets.filter((t) => t.track === "repair");

  const openBridge = bridgeTickets.find((t) => t.status !== "done");
  const doneBridge = bridgeTickets.find((t) => t.status === "done");
  const primaryRepair =
    repairTickets.find((t) => t.status !== "done") ?? repairTickets[0];

  // Action buttons for steps 1..3 (uses real night phone only 23:00-07:00; daytime requests callback via chat)
  const activeStepActions: GuestActionButton[] = isNightShift(nowMs)
    ? [
        {
          label: "Call night line",
          kind: "primary",
          intent: "call",
          href: `tel:${ARBIO_NIGHT_PHONE_E164}`,
        },
        { label: "Ask a question", kind: "secondary", intent: "ask" },
      ]
    : [
        { label: "Request a call", kind: "primary", intent: "request_call" },
        { label: "Ask a question", kind: "secondary", intent: "ask" },
      ];

  // ── STEP 5: Guest confirmed (done, card collapses cleanly) ───────────────
  if (input.guestConfirmedAt) {
    const confirmedClock = formatClockHHMM(input.guestConfirmedAt);
    const repairedClock = formatClockHHMM(
      input.repairedAt ?? input.guestConfirmedAt
    );
    return {
      step: 5,
      badge: { text: "Confirmed", tone: "done" },
      nextUpdateLabel: `CLOSED ${confirmedClock}`,
      headline: input.outcomeHeadline || "All done. Enjoy your stay.",
      subline: "Thank you for confirming that everything is comfortable.",
      timeline: [
        { label: "Reported", state: "done", right: reportedClock },
        { label: "Cause found", state: "done", right: causeFoundClock },
        {
          label: domain.step3Label,
          state: "done",
          right: formatClockHHMM(input.dispatchedAt ?? input.createdAt),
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

  // ── STEP 4 DONE, STEP 5 AWAITING GUEST CONFIRMATION ──────────────────────
  if (input.repairedAt) {
    const repairedClock = formatClockHHMM(input.repairedAt);
    return {
      step: 4,
      badge: { text: "Ready to confirm", tone: "active" },
      nextUpdateLabel: "AWAITING YOUR CHECK",
      headline: input.outcomeHeadline || domain.fixedHeadline,
      subline:
        "Please let us know if everything feels good now so we can close your request.",
      timeline: [
        { label: "Reported", state: "done", right: reportedClock },
        { label: "Cause found", state: "done", right: causeFoundClock },
        {
          label: domain.step3Label,
          state: "done",
          right: formatClockHHMM(input.dispatchedAt ?? input.createdAt),
        },
        { label: domain.step4Label, state: "done", right: repairedClock },
        { label: "Confirmed by you", state: "active", right: "AWAITING YOU" },
      ],
      actions: [
        { label: domain.confirmYesLabel, kind: "primary", intent: "confirm" },
        { label: "Not yet", kind: "secondary", intent: "not_yet" },
      ],
      stickyText: `${domain.fixedHeadline.replace(/\.$/, "")} · please confirm`,
      isLate: false,
      isUpdateOverdue: false,
    };
  }

  // ── STEP 2 ACTIVE: Handed over to team, awaiting GC plan approval ────────
  if (!input.dispatchApproved) {
    return {
      step: 2,
      badge: { text: "Team notified", tone: "active" },
      nextUpdateLabel,
      headline:
        input.outcomeHeadline ||
        `We're on it. You'll hear from us ${nextUpdateProse}.`,
      subline:
        "Our team is reviewing your apartment details and arranging immediate support with a confirmed time window.",
      timeline: [
        { label: "Reported", state: "done", right: reportedClock },
        {
          label: "Cause found",
          state: "active",
          right: isUpdateOverdue ? "SOON" : `UNTIL ~${nextUpdateClock}`,
        },
        {
          label: domain.step3Label,
          state: "open",
          right: "TIME BEING CONFIRMED",
        },
        {
          label: domain.step4Label,
          state: "open",
          right: "TIME BEING CONFIRMED",
        },
        { label: "Confirmed by you", state: "open", right: "" },
      ],
      actions: activeStepActions,
      stickyText: `Team notified · update ${nextUpdateProse}`,
      isLate: false,
      isUpdateOverdue,
    };
  }

  // ── STEP 3 ACTIVE: Plan approved & underway (Bridge + Repair) ────────────
  let isLate = false;
  let step3Right = "IN PROGRESS";
  let bridgeSentence = "";
  let stickyRight = isUpdateOverdue ? "update soon" : `update ${nextUpdateClock}`;

  if (openBridge) {
    const dueMs = openBridge.dueAt ? Date.parse(openBridge.dueAt) : NaN;
    if (!Number.isNaN(dueMs)) {
      const diffMin = Math.round((dueMs - nowMs) / 60_000);
      if (diffMin < 0) {
        isLate = true;
        step3Right = "RUNNING LATE";
        const recoveryClock = formatClockHHMM(nowMs + 15 * 60_000);
        bridgeSentence = `New time by ${recoveryClock}.`;
        stickyRight = `new time by ${recoveryClock}`;
      } else {
        const roundedMin = Math.max(5, Math.ceil(diffMin / 5) * 5);
        const dueClock = formatClockHHMM(dueMs);
        step3Right = `UNTIL ~${dueClock}`;
        const label = openBridge.guestText || "Immediate help";
        if (roundedMin < 60) {
          bridgeSentence = `${label} arrives in about ${roundedMin} min.`;
          stickyRight = `${domain.stickyNoun} in ~${roundedMin} min`;
        } else {
          bridgeSentence = `${label} arrives today around ${dueClock}.`;
          stickyRight = `${domain.stickyNoun} ~${dueClock}`;
        }
      }
    } else {
      step3Right = "TIME BEING CONFIRMED";
      bridgeSentence = `We'll confirm the delivery time ${nextUpdateProse}.`;
    }
  } else if (doneBridge) {
    step3Right = formatClockHHMM(input.dispatchedAt ?? nowMs);
  }

  // Repair timing (Step 4 preview)
  let step4Right = "TIME BEING CONFIRMED";
  let repairSentence = "";
  if (primaryRepair) {
    if (primaryRepair.status === "done") {
      step4Right = formatClockHHMM(nowMs);
    } else if (primaryRepair.windowLabel) {
      step4Right = primaryRepair.windowLabel.toUpperCase();
      repairSentence = `A specialist repairs ${primaryRepair.guestText || domain.thingNoun} (${primaryRepair.windowLabel.toLowerCase()}).`;
    } else {
      step4Right = "TIME BEING CONFIRMED";
      repairSentence = `We'll confirm the repair slot ${nextUpdateProse}.`;
    }
  }

  const subline =
    input.customSubline?.trim() ||
    [bridgeSentence, repairSentence].filter(Boolean).join(" ").trim();

  // Right now action (custom override from re-plan, or earliest visible ticket with guestAction while step < 4)
  const rightNowTicket = visibleTickets.find(
    (t) => Boolean(t.guestAction) && t.status !== "done"
  );
  const rightNow = input.customRightNow?.trim() || rightNowTicket?.guestAction;

  // Plan B line (shown only when isPlanB exists and step < 4)
  const planB = planBTicket?.planBText
    ? planBTicket.planBText
    : planBTicket
      ? "Plan B: An alternative apartment is held for you if needed tonight."
      : undefined;

  // Headline per Spec 4.3
  let headline = domain.tonightHeadline;
  if (input.outcomeHeadline) {
    headline = input.outcomeHeadline;
  } else if (isLate) {
    headline = `Sorry, ${domain.lateNoun} is running late.`;
  } else if (!openBridge && !doneBridge && primaryRepair?.windowLabel) {
    headline = `Your ${domain.thingNoun.replace(/^the\s+/i, "")} will be fixed ${primaryRepair.windowLabel.toLowerCase()}.`;
  }

  const step3State: GuestTimelineItemState = isLate
    ? "late"
    : !openBridge && doneBridge
      ? "done"
      : "active";

  const step4State: GuestTimelineItemState =
    !isLate && !openBridge && doneBridge ? "active" : "open";

  return {
    step: 3,
    badge: isLate
      ? { text: "Running late", tone: "late" }
      : { text: domain.activeBadge, tone: "active" },
    nextUpdateLabel,
    headline,
    subline:
      subline || `We'll share the next confirmed time window ${nextUpdateProse}.`,
    rightNow,
    timeline: [
      { label: "Reported", state: "done", right: reportedClock },
      { label: "Cause found", state: "done", right: causeFoundClock },
      { label: domain.step3Label, state: step3State, right: step3Right },
      { label: domain.step4Label, state: step4State, right: step4Right },
      { label: "Confirmed by you", state: "open", right: "" },
    ],
    planB,
    actions: activeStepActions,
    stickyText: isLate
      ? `Running late · ${stickyRight}`
      : `${domain.activeBadge} · ${stickyRight}`,
    isLate,
    isUpdateOverdue,
  };
}

/**
 * Adapter for legacy scenario views that only pass a `GuestProgressState`.
 */
export function fromLegacyProgressState(
  progress: GuestProgressState,
  nowMs: number = Date.now()
): GuestStatusView {
  const domain = resolveDomainLabels(progress.patternId, progress.patternLabel);
  const nextClock = formatClockHHMM(nowMs + 25 * 60_000);

  if (progress.currentStep >= 4) {
    return {
      step: 5,
      badge: { text: "Confirmed", tone: "done" },
      nextUpdateLabel: progress.confirmedTime ?? "CLOSED",
      headline: "All done. Enjoy your stay.",
      subline: "Thank you for confirming that everything is comfortable.",
      timeline: [
        { label: "Reported", state: "done", right: progress.reportedTime },
        {
          label: "Cause found",
          state: "done",
          right: progress.causeFoundTime ?? progress.reportedTime,
        },
        {
          label: domain.step3Label,
          state: "done",
          right: progress.helpOnTheWayTime ?? "DONE",
        },
        {
          label: domain.step4Label,
          state: "done",
          right: progress.fixedTime ?? "DONE",
        },
        {
          label: "Confirmed by you",
          state: "done",
          right: progress.confirmedTime ?? "DONE",
        },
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
        {
          label: "Cause found",
          state: "done",
          right: progress.causeFoundTime ?? progress.reportedTime,
        },
        {
          label: domain.step3Label,
          state: "done",
          right: progress.helpOnTheWayTime ?? "DONE",
        },
        {
          label: domain.step4Label,
          state: "done",
          right: progress.fixedTime ?? "DONE",
        },
        { label: "Confirmed by you", state: "active", right: "AWAITING YOU" },
      ],
      actions: [
        { label: domain.confirmYesLabel, kind: "primary", intent: "confirm" },
        { label: "Not yet", kind: "secondary", intent: "not_yet" },
      ],
      stickyText: `${domain.fixedHeadline.replace(/\.$/, "")} · please confirm`,
      isLate: false,
      isUpdateOverdue: false,
    };
  }

  return {
    step: 3,
    badge: { text: domain.activeBadge, tone: "active" },
    nextUpdateLabel: `NEXT UPDATE ${nextClock}`,
    headline: domain.tonightHeadline,
    subline: progress.guestStatusLine,
    rightNow: progress.nowCardBody,
    timeline: [
      { label: "Reported", state: "done", right: progress.reportedTime },
      {
        label: "Cause found",
        state: "done",
        right: progress.causeFoundTime ?? progress.reportedTime,
      },
      {
        label: domain.step3Label,
        state: "active",
        right: progress.helpOnTheWayTime ?? `UNTIL ~${nextClock}`,
      },
      {
        label: domain.step4Label,
        state: "open",
        right: "TIME BEING CONFIRMED",
      },
      { label: "Confirmed by you", state: "open", right: "" },
    ],
    actions: [
      { label: "Request a call", kind: "primary", intent: "request_call" },
      { label: "Ask a question", kind: "secondary", intent: "ask" },
    ],
    stickyText: `${domain.activeBadge} · update ${nextClock}`,
    isLate: false,
    isUpdateOverdue: false,
  };
}
