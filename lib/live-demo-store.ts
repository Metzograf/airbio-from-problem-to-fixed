import {
  formatReservationPartySize,
  formatReservationStayDates,
  loadActiveReservationForUnit,
} from "@/lib/data";
import {
  createPatternBlueprint,
  syncGuestProgressFromTicketUpdate,
  type ArbioTeam,
  type GuestProgressState,
  type ParallelTicket,
  type ProblemPatternId,
  type TicketStatus,
  type TicketTrack,
} from "@/lib/playbooks";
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
  /** Person who wrote a team message. Unset for guest and AI messages. */
  author?: string;
}

/**
 * Guest-facing team messages go out through Guest Communication.
 * Lena Hartmann is that desk in data/people.json and in the company inbox.
 */
const GUEST_DESK_AUTHOR = "Lena Hartmann";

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
  planUpdatedReason?: string;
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

function nowHHMM(): string {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date());
  } catch {
    return "NOW";
  }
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

function classifySeverity(text: string, handover: boolean): CaseSeverity {
  const lower = text.toLowerCase();
  if (
    /(f\.?\s?28|f\.?\s?29|no heating|heizung|gas smell|gasgeruch|smoke|fire|feuer|water leak|wasserleck|locked out|not open|tür geht nicht|bed bug|bettwanze|asthma|mould|schimmel|child|kind|son|sohn|baby|15 degrees)/i.test(
      lower
    )
  ) {
    return "urgent";
  }
  if (
    /(wifi|wi-fi|wlan|internet|cold shower|kalt|hot water|warmwasser|not clean|dirty|nicht sauber|dreckig|smoke detector|rauchmelder|piept|broken|defekt)/i.test(
      lower
    )
  ) {
    return "high";
  }
  if (
    /(check-out|checkout|late|early|extend|verlängern|stay longer|parking|parkplatz|cot|babybett|dog|hund|pet|invoice|rechnung)/i.test(
      lower
    )
  ) {
    return "medium";
  }
  if (
    /(luggage|gepäck|sunday|sonntag|trash|müll|quiet|ruhezeit|airport|flughafen|bike|fahrrad)/i.test(
      lower
    )
  ) {
    return "low";
  }
  return "unclear";
}

function formatGuestSafeDraft(
  department: ArbioTeam,
  internalReply: string,
  ticket: ParallelTicket
): { draft: string; targetStep: number; targetTimeWindow?: string } {
  const lower = internalReply.toLowerCase();

  if (
    lower.includes("heater") &&
    (lower.includes("deliver") ||
      lower.includes("dropped") ||
      lower.includes("brought"))
  ) {
    return {
      draft:
        "Good news: a second portable heater has been delivered for the bedroom. We are continuing to coordinate the heating specialist visit in parallel and will share the confirmed time window shortly.",
      targetStep: 2,
      targetTimeWindow: "TODAY · HEATER DELIVERED",
    };
  }

  if (
    lower.includes("16:00") ||
    lower.includes("technician") ||
    lower.includes("kowalczyk") ||
    lower.includes("slot")
  ) {
    return {
      draft:
        "A heating specialist is confirmed for today between 16:00 and 16:30. Please let us know if that time works for entry, as nobody will enter the apartment without your confirmation.",
      targetStep: 2,
      targetTimeWindow: "TODAY 16:00–16:30",
    };
  }

  if (
    lower.includes("monday") ||
    lower.includes("part") ||
    lower.includes("backup") ||
    lower.includes("move") ||
    lower.includes("17:30")
  ) {
    return {
      draft:
        "The specialist inspected the heating unit and a replacement part is needed, arriving Monday. Because we prepared an alternative in parallel, we have a warm apartment ready for you today from 17:30 at no extra cost. Would you like us to move your stay there?",
      targetStep: 2,
      targetTimeWindow: "MOVE READY 17:30",
    };
  }

  const isPrimaryRepairTicket =
    ticket.track === "repair" && !ticket.isPlanB && ticket.guestVisible !== false;

  if (
    isPrimaryRepairTicket &&
    (lower.includes("settled") ||
      lower.includes("resolved") ||
      lower.includes("fixed") ||
      lower.includes("restored") ||
      lower.includes("done"))
  ) {
    return {
      draft:
        "Everything should now be warm and comfortable again. Please let us know if everything is good so we can close your case.",
      targetStep: 3,
      targetTimeWindow: "READY TO CONFIRM",
    };
  }

  const cleaned = internalReply
    .replace(/€\s*\d+(?:[.,]\d+)?/gi, "")
    .replace(/\beur\s*\d+(?:[.,]\d+)?\b/gi, "")
    .replace(/\b\d+(?:[.,]\d+)?\s*eur\b/gi, "")
    .replace(/surcharge/gi, "")
    .replace(
      /frau weiß|frau weiss|lindenhof grundbesitz|kowalczyk|hv brandl/gi,
      "our local partner"
    )
    .replace(/\s{2,}/g, " ")
    .trim();

  return {
    draft: `Quick update on your stay: ${cleaned || ticket.guestMilestoneEffect}. We will keep you updated here.`,
    targetStep: 2,
    targetTimeWindow: "UPDATED NOW",
  };
}

export function listLiveCases(): LiveCaseState[] {
  return Array.from(getStoreContainer().cases.values());
}

export function getLiveCase(sessionId?: string): LiveCaseState | null {
  const container = getStoreContainer();
  if (sessionId) {
    return container.cases.get(sessionId) ?? null;
  }
  const all = Array.from(container.cases.values());
  return all.length > 0 ? all[all.length - 1] : null;
}

export function getLiveCaseBySessionId(sessionId: string): LiveCaseState | null {
  if (!sessionId.trim()) return null;
  return getStoreContainer().cases.get(sessionId.trim()) ?? null;
}

export function toGuestSafeLiveCase(liveCase: LiveCaseState | null) {
  if (!liveCase) return null;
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
    tickets: liveCase.tickets
      .filter(
        (t) =>
          t.guestVisible !== false &&
          t.track !== "internal" &&
          t.track !== "comms"
      )
      .map(({ internalNote: _internalNote, ...safeTicket }) => safeTicket),
    outcomeHeadline: liveCase.outcomeHeadline,
    customSubline: liveCase.customSubline,
    customRightNow: liveCase.customRightNow,
    handover: liveCase.handover,
    dispatchApproved: liveCase.dispatchApproved,
    progress: liveCase.progress,
    approvedTeamMessages: liveCase.approvedTeamMessages.map((m) => ({
      id: m.id,
      text: m.text,
      timestamp: m.timestamp,
      author: m.author ?? GUEST_DESK_AUTHOR,
    })),
  };
}

export function resetLiveCases(sessionId?: string): void {
  const container = getStoreContainer();
  if (sessionId) {
    container.cases.delete(sessionId);
  } else {
    container.cases.clear();
    container.counter = 1;
  }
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

export function prepareBaseTicketsForCase(
  existing: LiveCaseState,
  extraMessageText = ""
): ParallelTicket[] {
  if (existing.planActivated && existing.tickets.length > 0) {
    return existing.tickets;
  }
  const combinedText = [
    ...existing.messages.map((m) => m.text),
    extraMessageText,
  ].join(" ");
  const blueprint = createPatternBlueprint(
    "LIVE",
    combinedText.slice(0, 80),
    combinedText,
    existing.guestFirstName || "Anna",
    existing.unitName
  );
  const learnedResult = applyLearnedTicketPatterns({
    tickets: blueprint.initialTickets.map((t) => ({ ...t })),
    unitId: existing.unitId ?? "unt-a80ad179fd0b",
    unitName: existing.unitName,
    patternId: blueprint.patternId,
    messageText: combinedText,
  });
  return learnedResult.tickets;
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
  const sid = params.sessionId?.trim() || "default-session";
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

  const resolvedHierarchy = resolveUnitByHint({
    unitId: existing?.unitId,
    unitName: params.unitName || existing?.unitName,
    messageText: combinedText,
  });
  const resolvedUnitName = resolvedHierarchy.unit.profile.name;
  const resolvedCityName = resolvedHierarchy.unit.inherited.cityName;

  const activeRsv = loadActiveReservationForUnit(resolvedHierarchy.unitId);
  const guestFullName =
    existing?.guestName ?? activeRsv?.guest.fullName ?? "Guest";
  const guestFirstName =
    existing?.guestFirstName ?? activeRsv?.guest.firstName ?? "Guest";
  const reservationId =
    existing?.reservationId ?? activeRsv?.resourceId ?? "walk-in";
  const stayDatesLabel =
    existing?.stayDatesLabel ??
    (activeRsv ? formatReservationStayDates(activeRsv) : "Current stay");
  const partySizeLabel =
    existing?.partySizeLabel ??
    (activeRsv
      ? formatReservationPartySize(activeRsv)
      : "Active stay");
  const nightlyRateEur =
    existing?.nightlyRateEur ?? activeRsv?.pricing.nightlyRate;
  const channelName =
    existing?.channelName ?? activeRsv?.channelName ?? "direct";

  const blueprint = createPatternBlueprint(
    "LIVE",
    combinedText.slice(0, 80),
    combinedText,
    guestFirstName,
    resolvedUnitName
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
    nextTickets = stampTicketDueTimes(learnedResult.tickets, nowMs);
    appliedLearnings = learnedResult.appliedEntries.map((e) => e.title);
  }

  const reopeningResolvedCase = Boolean(existing?.resolved && params.handover);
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
        ? {
            ...blueprint.initialProgress,
            reportedTime: existing?.messages[0]?.timestamp ?? time,
            causeFoundTime: `TODAY ${time}`,
            lastUpdatedAt: time,
          }
        : null));

  const id =
    existing?.id ?? `CASE-${String(container.counter++).padStart(2, "0")}`;

  const nextState: LiveCaseState = {
    id,
    sessionId: sid,
    createdAt: existing?.createdAt ?? nowMs,
    causeFoundAt:
      existing?.causeFoundAt ?? (shouldActivatePlan ? nowMs : undefined),
    dispatchedAt: existing?.dispatchedAt,
    repairedAt: reopeningResolvedCase ? undefined : existing?.repairedAt,
    guestConfirmedAt: reopeningResolvedCase
      ? undefined
      : existing?.guestConfirmedAt,
    lastGuestUpdateAt: nowMs,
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
    patternId: blueprint.patternId,
    patternLabel: blueprint.patternLabel,
    severity: classifySeverity(combinedText, isHandedOver),
    scope: blueprint.scope,
    messages: [...(existing?.messages ?? []), userMsg, assistantMsg].slice(-80),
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

  if (!container.cases.has(sid) && container.cases.size >= 100) {
    const oldestKey = container.cases.keys().next().value;
    if (oldestKey) container.cases.delete(oldestKey);
  }
  container.cases.set(sid, nextState);
  return nextState;
}

export interface CaseReplanPayload {
  reply: string;
  language: "en" | "de";
  severity: CaseSeverity;
  planUpdatedReason: string;
  outcomeHeadline: string;
  customSubline: string;
  customRightNow: string;
  sources: string[];
  updatedTickets: ParallelTicket[];
  markReadyToConfirm?: boolean;
}

export function recordReplannedChatTurn(params: {
  sessionId: string;
  userText: string;
  hasImage?: boolean;
  imageDataUrl?: string;
  replan: CaseReplanPayload;
}): LiveCaseState | null {
  const container = getStoreContainer();
  const existing = container.cases.get(params.sessionId);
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

  const combinedText = [
    ...existing.messages.map((m) => m.text),
    params.userText,
  ].join(" ");
  const blueprint = createPatternBlueprint(
    "LIVE",
    combinedText.slice(0, 80),
    combinedText,
    existing.guestFirstName,
    existing.unitName
  );

  // Enforce HOW_WE_WORK: Guest Experience compensation stays internal / after fix, never closes case alone
  const normalizedTickets = stampTicketDueTimes(
    params.replan.updatedTickets.map((t) => {
      if (t.team === "Guest Experience") {
        return {
          ...t,
          track: "internal" as const,
          guestVisible: false,
          dueLabel: t.dueLabel || "AFTER FIX CONFIRMED",
        };
      }
      return t;
    }),
    nowMs,
    true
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
      : existing.severity === "unclear"
        ? params.replan.severity
        : existing.severity;

  const baseProgress = existing.progress ?? {
    ...blueprint.initialProgress,
    reportedTime: existing.messages[0]?.timestamp ?? time,
    causeFoundTime: `TODAY ${time}`,
    lastUpdatedAt: time,
  };

  const updated: LiveCaseState = {
    ...existing,
    causeFoundAt: existing.causeFoundAt ?? nowMs,
    dispatchedAt: existing.dispatchedAt,
    repairedAt: params.replan.markReadyToConfirm
      ? nowMs
      : existing.resolved
        ? undefined
        : existing.repairedAt,
    guestConfirmedAt: undefined,
    lastGuestUpdateAt: nowMs,
    patternId: existing.planActivated ? existing.patternId : blueprint.patternId,
    patternLabel: existing.planActivated
      ? existing.patternLabel
      : blueprint.patternLabel,
    severity: nextSeverity,
    handover: true,
    planActivated: true,
    dispatchApproved: existing.dispatchApproved,
    resolved: false,
    tickets: normalizedTickets,
    planUpdatedReason: params.replan.planUpdatedReason,
    outcomeHeadline: params.replan.outcomeHeadline,
    customSubline: params.replan.customSubline,
    customRightNow: params.replan.customRightNow,
    messages: [...existing.messages, userMsg, assistantMsg].slice(-80),
    progress: {
      ...baseProgress,
      currentStep: params.replan.markReadyToConfirm ? 3 : 2,
      awaitingGuestConfirmation: Boolean(params.replan.markReadyToConfirm),
      nowCardBody: params.replan.customRightNow || baseProgress.nowCardBody,
      guestStatusLine:
        params.replan.customSubline || baseProgress.guestStatusLine,
      updateCount: baseProgress.updateCount + 1,
      lastUpdatedAt: time,
      lastUpdateNotice: `Plan updated: ${params.replan.planUpdatedReason}`,
    },
    updatedAt: new Date(nowMs).toISOString(),
  };

  container.cases.set(params.sessionId, updated);
  return updated;
}

function findCase(caseKey: string): LiveCaseState | null {
  const container = getStoreContainer();
  if (container.cases.has(caseKey)) {
    return container.cases.get(caseKey) ?? null;
  }
  for (const c of container.cases.values()) {
    if (c.id === caseKey) return c;
  }
  return null;
}

export function generateLivePlanManually(
  caseKey: string,
  handoverSummary?: string
): LiveCaseState | null {
  const existing = findCase(caseKey);
  if (!existing) return null;
  if (existing.planActivated) return existing;

  const nowMs = Date.now();
  const combinedText = [
    ...existing.messages.map((m) => m.text),
    handoverSummary ?? "",
  ]
    .filter(Boolean)
    .join(" ");
  const blueprint = createPatternBlueprint(
    "LIVE",
    combinedText.slice(0, 80),
    combinedText,
    existing.guestFirstName || "Anna",
    existing.unitName
  );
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

  const updated: LiveCaseState = {
    ...existing,
    handover: true,
    causeFoundAt: existing.causeFoundAt ?? nowMs,
    lastGuestUpdateAt: nowMs,
    patternId: blueprint.patternId,
    patternLabel: blueprint.patternLabel,
    severity: classifySeverity(combinedText, true),
    scope: blueprint.scope,
    planActivated: true,
    dispatchApproved: false,
    planUpdatedReason: handoverSummary
      ? `Guest confirmed human handover after AI diagnostic: ${handoverSummary}`
      : existing.planUpdatedReason,
    tickets: stampTicketDueTimes(learnedResult.tickets, nowMs),
    appliedLearnings: learnedResult.appliedEntries.map((e) => e.title),
    progress: {
      ...blueprint.initialProgress,
      reportedTime: existing.messages[0]?.timestamp ?? time,
      causeFoundTime: `TODAY ${time}`,
      guestStatusLine:
        handoverSummary || blueprint.initialProgress.guestStatusLine,
      lastUpdatedAt: time,
    },
    updatedAt: new Date(nowMs).toISOString(),
  };
  getStoreContainer().cases.set(existing.sessionId, updated);
  return updated;
}

export function approveLiveDispatch(caseKey: string): LiveCaseState | null {
  const existing = findCase(caseKey);
  if (!existing || !existing.planActivated) return existing;

  const nowMs = Date.now();
  const time = nowHHMM();
  const updated: LiveCaseState = {
    ...existing,
    dispatchApproved: true,
    dispatchedAt: existing.dispatchedAt ?? nowMs,
    lastGuestUpdateAt: nowMs,
    tickets: existing.tickets.map((t) => {
      const gatedOnFixConfirmation =
        t.team === "Guest Experience" || t.dueLabel === "AFTER FIX CONFIRMED";
      const shouldStartNow = t.status === "queued" && !gatedOnFixConfirmation;
      return {
        ...t,
        status: shouldStartNow ? ("in_progress" as const) : t.status,
        dueAt:
          typeof t.dueOffsetMin === "number"
            ? new Date(nowMs + t.dueOffsetMin * 60_000).toISOString()
            : t.dueAt,
        adaptedReason: shouldStartNow
          ? `Approved & dispatched (${time})`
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
        }
      : null,
    updatedAt: new Date(nowMs).toISOString(),
  };
  getStoreContainer().cases.set(existing.sessionId, updated);
  return updated;
}

export function submitLiveDepartmentReply(
  caseKey: string,
  ticketId: string,
  internalReply: string
): LiveCaseState | null {
  const existing = findCase(caseKey);
  if (!existing) return null;

  const ticket = existing.tickets.find((t) => t.id === ticketId);
  if (!ticket || !internalReply.trim()) return existing;

  const time = nowHHMM();
  const { draft, targetStep, targetTimeWindow } = formatGuestSafeDraft(
    ticket.team,
    internalReply.trim(),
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
    internalNote: internalReply.trim(),
    approvedGuestReply: draft,
    autoApprove: false,
  });

  const newDraft: LivePendingGuestDraft = {
    id: `live-draft-${Date.now()}`,
    ticketId,
    department: ticket.team,
    author: ticket.owner,
    internalReply: internalReply.trim(),
    guestMessageDraft: draft,
    targetStep,
    targetTimeWindow,
    learnedEntryId:
      distilled && distilled.status === "proposed" ? distilled.id : undefined,
    createdAt: time,
  };

  const updated: LiveCaseState = {
    ...existing,
    tickets: existing.tickets.map((t) =>
      t.id === ticketId
        ? {
            ...t,
            internalNote: internalReply.trim(),
            adaptedReason: `${ticket.team} replied at ${time}`,
          }
        : t
    ),
    pendingGuestUpdates: [newDraft, ...existing.pendingGuestUpdates],
    updatedAt: new Date().toISOString(),
  };
  getStoreContainer().cases.set(existing.sessionId, updated);

  return updated;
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
  const lowerReply = draft.internalReply.toLowerCase();

  const teamMsg: LiveChatMessage = {
    id: `live-team-${nowMs}`,
    role: "team",
    text: finalText,
    timestamp: time,
    sources: [],
    author: GUEST_DESK_AUTHOR,
  };

  const prevWindow = existing.progress.helpOnTheWayTime;
  const windowChanged =
    Boolean(prevWindow) &&
    Boolean(draft.targetTimeWindow) &&
    prevWindow !== draft.targetTimeWindow;

  const heaterDelivered =
    lowerReply.includes("heater") &&
    (lowerReply.includes("deliver") ||
      lowerReply.includes("dropped") ||
      lowerReply.includes("brought"));
  const slot1600 = lowerReply.includes("16:00");
  const partMonday = lowerReply.includes("monday") || lowerReply.includes("part");

  const draftTicket = existing.tickets.find((t) => t.id === draft.ticketId);
  const isPrimaryRepairDraft = Boolean(
    draftTicket &&
      draftTicket.track === "repair" &&
      !draftTicket.isPlanB &&
      draftTicket.guestVisible !== false &&
      draft.targetStep >= 3
  );
  const otherOpenRepairExists = existing.tickets.some(
    (t) =>
      t.id !== draft.ticketId &&
      t.track === "repair" &&
      !t.isPlanB &&
      t.guestVisible !== false &&
      t.status !== "done"
  );
  const markCaseReadyToConfirm = isPrimaryRepairDraft && !otherOpenRepairExists;
  const effectiveTargetStep = markCaseReadyToConfirm ? 3 : 2;

  const updated: LiveCaseState = {
    ...existing,
    lastGuestUpdateAt: nowMs,
    repairedAt: markCaseReadyToConfirm ? nowMs : existing.repairedAt,
    tickets: existing.tickets.map((t) => {
      if (t.id === draft.ticketId) {
        return {
          ...t,
          status:
            isPrimaryRepairDraft || heaterDelivered
              ? ("done" as const)
              : ("in_progress" as const),
          windowLabel: slot1600
            ? "Today 16:00 to 16:30"
            : partMonday
              ? "Mon from 08:00"
              : t.windowLabel,
          adaptedReason: `Guest update approved & sent (${time})`,
        };
      }
      return t;
    }),
    progress: {
      ...existing.progress,
      currentStep: Math.max(existing.progress.currentStep, effectiveTargetStep),
      previousHelpWindow: windowChanged
        ? prevWindow
        : existing.progress.previousHelpWindow,
      helpOnTheWayTime:
        effectiveTargetStep === 2 && draft.targetTimeWindow
          ? draft.targetTimeWindow
          : existing.progress.helpOnTheWayTime,
      fixedTime: markCaseReadyToConfirm
        ? `TODAY ${time}`
        : existing.progress.fixedTime,
      awaitingGuestConfirmation: markCaseReadyToConfirm
        ? true
        : existing.progress.awaitingGuestConfirmation,
      guestStatusLine: finalText,
      updateCount: existing.progress.updateCount + 1,
      lastUpdatedAt: time,
      lastUpdateNotice: `Update approved & sent (${time})`,
    },
    pendingGuestUpdates: existing.pendingGuestUpdates.filter(
      (d) => d.id !== draftId
    ),
    approvedTeamMessages: [...existing.approvedTeamMessages, teamMsg],
    messages: [...existing.messages, teamMsg],
    updatedAt: new Date(nowMs).toISOString(),
  };
  getStoreContainer().cases.set(existing.sessionId, updated);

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

export function dismissLiveGuestDraft(
  caseKey: string,
  draftId: string
): LiveCaseState | null {
  const existing = findCase(caseKey);
  if (!existing) return null;

  const targetDraft = existing.pendingGuestUpdates.find((d) => d.id === draftId);
  if (targetDraft?.learnedEntryId) {
    deleteLearnedEntry(targetDraft.learnedEntryId);
  }

  const updated: LiveCaseState = {
    ...existing,
    pendingGuestUpdates: existing.pendingGuestUpdates.filter(
      (d) => d.id !== draftId
    ),
    updatedAt: new Date().toISOString(),
  };
  getStoreContainer().cases.set(existing.sessionId, updated);
  return updated;
}

export function confirmLiveGuestResolution(
  caseKey: string
): LiveCaseState | null {
  const existing = findCase(caseKey);
  if (!existing || !existing.progress) return existing;

  const nowMs = Date.now();
  const time = nowHHMM();
  const confirmMsg: LiveChatMessage = {
    id: `live-guest-confirm-${nowMs}`,
    role: "user",
    text: "Confirmed, everything is resolved and comfortable now. Thank you.",
    timestamp: time,
  };

  const replyMsg: LiveChatMessage = {
    id: `live-team-thanks-${nowMs + 1}`,
    role: "team",
    text: "Thank you. Enjoy the rest of your stay.",
    timestamp: time,
    author: GUEST_DESK_AUTHOR,
  };

  const updated: LiveCaseState = {
    ...existing,
    resolved: true,
    repairedAt: existing.repairedAt ?? nowMs,
    guestConfirmedAt: nowMs,
    lastGuestUpdateAt: nowMs,
    tickets: existing.tickets.map((t) =>
      !t.isPlanB &&
      t.guestVisible !== false &&
      (t.track === "bridge" || t.track === "repair")
        ? { ...t, status: "done" as const }
        : t
    ),
    progress: {
      ...existing.progress,
      currentStep: 4,
      confirmedTime: `TODAY ${time}`,
      awaitingGuestConfirmation: false,
      nowCardEyebrow: "Confirmed by you",
      nowCardBody:
        "Thank you for confirming. We hope you enjoy the rest of your stay.",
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
    messages: [...existing.messages, confirmMsg, replyMsg],
    updatedAt: new Date(nowMs).toISOString(),
  };
  getStoreContainer().cases.set(existing.sessionId, updated);
  return updated;
}

export function reopenLiveGuestResolution(
  caseKey: string
): LiveCaseState | null {
  const existing = findCase(caseKey);
  if (!existing || !existing.progress) return existing;

  const nowMs = Date.now();
  const time = nowHHMM();
  const reopenMsg: LiveChatMessage = {
    id: `live-guest-notyet-${nowMs}`,
    role: "user",
    text: "Not yet — the issue is still not resolved on our side.",
    timestamp: time,
  };

  const primaryRepairIdx = existing.tickets.findIndex(
    (t) => t.track === "repair" && !t.isPlanB && t.guestVisible !== false
  );
  const fallbackBridgeIdx =
    primaryRepairIdx >= 0
      ? -1
      : existing.tickets.findIndex(
          (t) => t.track === "bridge" && !t.isPlanB && t.guestVisible !== false
        );
  const reopenTargetIdx =
    primaryRepairIdx >= 0 ? primaryRepairIdx : fallbackBridgeIdx;

  const updated: LiveCaseState = {
    ...existing,
    resolved: false,
    repairedAt: undefined,
    guestConfirmedAt: undefined,
    lastGuestUpdateAt: nowMs,
    tickets: existing.tickets.map((t, idx) =>
      idx === reopenTargetIdx
        ? {
            ...t,
            status: "in_progress" as const,
            dueAt: new Date(nowMs + 25 * 60_000).toISOString(),
            adaptedReason: `Reopened by guest (${time})`,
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
    messages: [...existing.messages, reopenMsg],
    updatedAt: new Date(nowMs).toISOString(),
  };
  getStoreContainer().cases.set(existing.sessionId, updated);
  return updated;
}

export function sendLiveTeamMessage(
  caseKey: string,
  text: string
): LiveCaseState | null {
  const existing = findCase(caseKey);
  if (!existing || !text.trim()) return existing;

  const nowMs = Date.now();
  const time = nowHHMM();
  const teamMsg: LiveChatMessage = {
    id: `live-team-direct-${nowMs}`,
    role: "team",
    text: text.trim(),
    timestamp: time,
    sources: [],
    author: GUEST_DESK_AUTHOR,
  };

  const updated: LiveCaseState = {
    ...existing,
    lastGuestUpdateAt: nowMs,
    messages: [...existing.messages, teamMsg],
    approvedTeamMessages: [...existing.approvedTeamMessages, teamMsg],
    updatedAt: new Date(nowMs).toISOString(),
  };
  getStoreContainer().cases.set(existing.sessionId, updated);
  return updated;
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

  const updated: LiveCaseState = {
    ...existing,
    tickets: existing.tickets.map((t) =>
      t.id === ticketId
        ? {
            ...t,
            ...patch,
            guestVisible:
              patch.track === "internal" || patch.track === "comms"
                ? false
                : t.guestVisible,
            adaptedReason: "Edited by Guest Communication",
          }
        : t
    ),
    updatedAt: new Date().toISOString(),
  };
  getStoreContainer().cases.set(existing.sessionId, updated);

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

export function deleteLiveTicket(
  caseKey: string,
  ticketId: string
): LiveCaseState | null {
  const existing = findCase(caseKey);
  if (!existing) return null;

  const deletedTicket = existing.tickets.find((t) => t.id === ticketId);

  const updated: LiveCaseState = {
    ...existing,
    tickets: existing.tickets.filter((t) => t.id !== ticketId),
    updatedAt: new Date().toISOString(),
  };
  getStoreContainer().cases.set(existing.sessionId, updated);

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
  const isGuestFacing = input.track === "bridge" || input.track === "repair";

  const newTicket: ParallelTicket = {
    id: `tkt-custom-${nowMs}`,
    track: input.track,
    team: input.team,
    owner: input.owner,
    title: input.title.trim(),
    detail: input.detail.trim() || input.title.trim(),
    status: existing.dispatchApproved ? "in_progress" : "queued",
    dueLabel: input.dueLabel.trim() || "TODAY",
    dueOffsetMin: isGuestFacing ? 30 : undefined,
    dueAt: isGuestFacing
      ? new Date(nowMs + 30 * 60_000).toISOString()
      : undefined,
    rule: input.rule?.trim() || "Manual addition",
    adaptedReason: "Added by Guest Communication",
    guestMilestoneEffect: input.title.trim(),
    guestVisible: isGuestFacing,
    guestText: isGuestFacing ? input.title.trim() : undefined,
  };

  const updated: LiveCaseState = {
    ...existing,
    planActivated: true,
    tickets: [...existing.tickets, newTicket],
    updatedAt: new Date(nowMs).toISOString(),
  };
  getStoreContainer().cases.set(existing.sessionId, updated);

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

export function replaceLiveTickets(
  caseKey: string,
  tickets: ParallelTicket[]
): LiveCaseState | null {
  const existing = findCase(caseKey);
  if (!existing) return null;

  const nowMs = Date.now();
  const stamped = stampTicketDueTimes(tickets, nowMs);
  const updated: LiveCaseState = {
    ...existing,
    planActivated: true,
    tickets: stamped,
    updatedAt: new Date(nowMs).toISOString(),
  };
  getStoreContainer().cases.set(existing.sessionId, updated);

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

  // Internal/comms/non-guest-visible ticket updates NEVER create noise on the guest card!
  const isInternalOnly =
    changed.guestVisible === false ||
    changed.track === "internal" ||
    changed.track === "comms";
  if (isInternalOnly) {
    const quietUpdate: LiveCaseState = {
      ...existing,
      tickets: nextTickets,
      updatedAt: new Date(nowMs).toISOString(),
    };
    getStoreContainer().cases.set(existing.sessionId, quietUpdate);
    return quietUpdate;
  }

  const guestVisibleTickets = nextTickets.filter(
    (t) =>
      t.guestVisible !== false &&
      t.track !== "internal" &&
      t.track !== "comms" &&
      !t.isPlanB
  );
  const allGuestVisibleDone =
    guestVisibleTickets.length > 0 &&
    guestVisibleTickets.every((t) => t.status === "done");

  const updated: LiveCaseState = {
    ...existing,
    repairedAt: allGuestVisibleDone
      ? existing.repairedAt ?? nowMs
      : status !== "done"
        ? undefined
        : existing.repairedAt,
    resolved: allGuestVisibleDone ? existing.resolved : false,
    tickets: nextTickets,
    progress: syncGuestProgressFromTicketUpdate(
      changed,
      nextTickets,
      existing.progress,
      time
    ),
    updatedAt: new Date(nowMs).toISOString(),
  };
  getStoreContainer().cases.set(existing.sessionId, updated);
  return updated;
}
