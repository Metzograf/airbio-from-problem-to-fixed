import {
  createPatternBlueprint,
  syncGuestProgressFromTicketUpdate,
  type ArbioTeam,
  type GuestProgressState,
  type ParallelTicket,
  type TicketStatus,
} from "@/lib/playbooks";

export interface LiveChatMessage {
  id: string;
  role: "user" | "assistant" | "team";
  text: string;
  hasImage?: boolean;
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
  createdAt: string;
}

export interface LiveCaseState {
  id: string;
  unitName: string;
  cityName: string;
  guestName: string;
  channelName: string;
  patternLabel: string;
  severity: "urgent" | "high" | "medium" | "low";
  scope: "reservation" | "unit" | "building";
  messages: LiveChatMessage[];
  handover: boolean;
  planActivated: boolean;
  dispatchApproved: boolean;
  tickets: ParallelTicket[];
  progress: GuestProgressState | null;
  pendingGuestUpdates: LivePendingGuestDraft[];
  approvedTeamMessages: LiveChatMessage[];
  updatedAt: string;
}

const GLOBAL_KEY = "__arbioLiveDemoCaseStore__";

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

function getStoreContainer(): { current: LiveCaseState | null } {
  const g = globalThis as Record<string, unknown>;
  if (!g[GLOBAL_KEY]) {
    g[GLOBAL_KEY] = { current: null };
  }
  return g[GLOBAL_KEY] as { current: LiveCaseState | null };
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

  if (
    lower.includes("settled") ||
    lower.includes("resolved") ||
    lower.includes("fixed") ||
    lower.includes("restored") ||
    lower.includes("done")
  ) {
    return {
      draft:
        "Everything should now be warm and comfortable again. Please let us know if everything is good so we can close your case.",
      targetStep: 3,
      targetTimeWindow: "READY TO CONFIRM",
    };
  }

  const cleaned = internalReply
    .replace(/\b\d+\s*eur\b/gi, "")
    .replace(/surcharge/gi, "")
    .replace(
      /frau weiß|lindenhof grundbesitz|kowalczyk|hv brandl/gi,
      "our local partner"
    )
    .replace(/\s{2,}/g, " ")
    .trim();

  return {
    draft: `Quick update on your stay: ${cleaned || ticket.guestMilestoneEffect}. We will keep you updated here.`,
    targetStep: department === "Central Ops" ? 2 : 2,
    targetTimeWindow: "UPDATED NOW",
  };
}

export function getLiveCase(): LiveCaseState | null {
  return getStoreContainer().current;
}

export function resetLiveCase(): void {
  getStoreContainer().current = null;
}

export function recordDemoChatTurn(params: {
  userText: string;
  hasImage?: boolean;
  assistantReply: string;
  handover: boolean;
  sources: string[];
}): LiveCaseState {
  const container = getStoreContainer();
  const time = nowHHMM();
  const existing = container.current;

  const userMsg: LiveChatMessage = {
    id: `live-u-${Date.now()}`,
    role: "user",
    text: params.userText || "(Photo attached)",
    hasImage: params.hasImage,
    timestamp: time,
  };

  const assistantMsg: LiveChatMessage = {
    id: `live-a-${Date.now() + 1}`,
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

  const blueprint = createPatternBlueprint(
    "LIVE",
    combinedText.slice(0, 80),
    combinedText,
    "Guest",
    "Lindenhof Loft 31"
  );

  const shouldActivatePlan = Boolean(existing?.planActivated || params.handover);
  const nextTickets =
    existing?.planActivated
      ? existing.tickets
      : shouldActivatePlan
        ? blueprint.initialTickets.map((t) => ({ ...t, status: "queued" as const }))
        : [];

  const nextProgress: GuestProgressState | null =
    existing?.progress ??
    (shouldActivatePlan
      ? {
          ...blueprint.initialProgress,
          reportedTime: time,
          causeFoundTime: `TODAY ${time}`,
          lastUpdatedAt: time,
        }
      : null);

  const nextState: LiveCaseState = {
    id: existing?.id ?? "LIVE-01",
    unitName: "Lindenhof Loft 31",
    cityName: "Berlin",
    guestName: "Live Demo Guest",
    channelName: "direct",
    patternLabel: blueprint.patternLabel,
    severity: blueprint.severity,
    scope: blueprint.scope,
    messages: [...(existing?.messages ?? []), userMsg, assistantMsg],
    handover: Boolean(existing?.handover || params.handover),
    planActivated: shouldActivatePlan,
    dispatchApproved: existing?.dispatchApproved ?? false,
    tickets: nextTickets,
    progress: nextProgress,
    pendingGuestUpdates: existing?.pendingGuestUpdates ?? [],
    approvedTeamMessages: existing?.approvedTeamMessages ?? [],
    updatedAt: new Date().toISOString(),
  };

  container.current = nextState;
  return nextState;
}

export function generateLivePlanManually(): LiveCaseState | null {
  const container = getStoreContainer();
  const existing = container.current;
  if (!existing) return null;
  if (existing.planActivated) return existing;

  const combinedText = existing.messages.map((m) => m.text).join(" ");
  const blueprint = createPatternBlueprint(
    "LIVE",
    combinedText.slice(0, 80),
    combinedText,
    "Guest",
    existing.unitName
  );
  const time = nowHHMM();

  container.current = {
    ...existing,
    patternLabel: blueprint.patternLabel,
    severity: blueprint.severity,
    scope: blueprint.scope,
    planActivated: true,
    dispatchApproved: false,
    tickets: blueprint.initialTickets.map((t) => ({
      ...t,
      status: "queued" as const,
    })),
    progress: {
      ...blueprint.initialProgress,
      reportedTime: existing.messages[0]?.timestamp ?? time,
      causeFoundTime: `TODAY ${time}`,
      lastUpdatedAt: time,
    },
    updatedAt: new Date().toISOString(),
  };
  return container.current;
}

export function approveLiveDispatch(): LiveCaseState | null {
  const container = getStoreContainer();
  const existing = container.current;
  if (!existing || !existing.planActivated) return existing;

  const time = nowHHMM();
  container.current = {
    ...existing,
    dispatchApproved: true,
    tickets: existing.tickets.map((t) =>
      t.status === "queued"
        ? {
            ...t,
            status: "in_progress" as const,
            adaptedReason: `Approved & dispatched by Guest Communication (${time})`,
          }
        : t
    ),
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
    updatedAt: new Date().toISOString(),
  };
  return container.current;
}

export function submitLiveDepartmentReply(
  ticketId: string,
  internalReply: string
): LiveCaseState | null {
  const container = getStoreContainer();
  const existing = container.current;
  if (!existing) return null;

  const ticket = existing.tickets.find((t) => t.id === ticketId);
  if (!ticket || !internalReply.trim()) return existing;

  const time = nowHHMM();
  const { draft, targetStep, targetTimeWindow } = formatGuestSafeDraft(
    ticket.team,
    internalReply.trim(),
    ticket
  );

  const newDraft: LivePendingGuestDraft = {
    id: `live-draft-${Date.now()}`,
    ticketId,
    department: ticket.team,
    author: ticket.owner,
    internalReply: internalReply.trim(),
    guestMessageDraft: draft,
    targetStep,
    targetTimeWindow,
    createdAt: time,
  };

  container.current = {
    ...existing,
    tickets: existing.tickets.map((t) =>
      t.id === ticketId
        ? {
            ...t,
            internalNote: internalReply.trim(),
            adaptedReason: `${ticket.team} replied at ${time} (awaiting GC approval)`,
          }
        : t
    ),
    pendingGuestUpdates: [newDraft, ...existing.pendingGuestUpdates],
    updatedAt: new Date().toISOString(),
  };
  return container.current;
}

export function approveLiveGuestDraft(
  draftId: string,
  editedText?: string
): LiveCaseState | null {
  const container = getStoreContainer();
  const existing = container.current;
  if (!existing || !existing.progress) return existing;

  const draft = existing.pendingGuestUpdates.find((d) => d.id === draftId);
  if (!draft) return existing;

  const time = nowHHMM();
  const finalText = (editedText ?? draft.guestMessageDraft).trim();

  const teamMsg: LiveChatMessage = {
    id: `live-team-${Date.now()}`,
    role: "team",
    text: finalText,
    timestamp: time,
    sources: [],
  };

  const prevWindow = existing.progress.helpOnTheWayTime;
  const windowChanged =
    Boolean(prevWindow) &&
    Boolean(draft.targetTimeWindow) &&
    prevWindow !== draft.targetTimeWindow;

  container.current = {
    ...existing,
    tickets: existing.tickets.map((t) =>
      t.id === draft.ticketId
        ? {
            ...t,
            status:
              draft.targetStep >= 3
                ? ("done" as const)
                : ("in_progress" as const),
            adaptedReason: `Guest update approved & sent (${time})`,
          }
        : t
    ),
    progress: {
      ...existing.progress,
      currentStep: Math.max(existing.progress.currentStep, draft.targetStep),
      previousHelpWindow: windowChanged
        ? prevWindow
        : existing.progress.previousHelpWindow,
      helpOnTheWayTime:
        draft.targetStep === 2 && draft.targetTimeWindow
          ? draft.targetTimeWindow
          : existing.progress.helpOnTheWayTime,
      fixedTime:
        draft.targetStep >= 3 ? `TODAY ${time}` : existing.progress.fixedTime,
      awaitingGuestConfirmation:
        draft.targetStep >= 3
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
    updatedAt: new Date().toISOString(),
  };
  return container.current;
}

export function dismissLiveGuestDraft(draftId: string): LiveCaseState | null {
  const container = getStoreContainer();
  const existing = container.current;
  if (!existing) return null;

  container.current = {
    ...existing,
    pendingGuestUpdates: existing.pendingGuestUpdates.filter(
      (d) => d.id !== draftId
    ),
    updatedAt: new Date().toISOString(),
  };
  return container.current;
}

export function sendLiveTeamMessage(text: string): LiveCaseState | null {
  const container = getStoreContainer();
  const existing = container.current;
  if (!existing || !text.trim()) return existing;

  const time = nowHHMM();
  const teamMsg: LiveChatMessage = {
    id: `live-team-direct-${Date.now()}`,
    role: "team",
    text: text.trim(),
    timestamp: time,
    sources: [],
  };

  container.current = {
    ...existing,
    messages: [...existing.messages, teamMsg],
    approvedTeamMessages: [...existing.approvedTeamMessages, teamMsg],
    updatedAt: new Date().toISOString(),
  };
  return container.current;
}

export function updateLiveTicketStatus(
  ticketId: string,
  status: TicketStatus
): LiveCaseState | null {
  const container = getStoreContainer();
  const existing = container.current;
  if (!existing || !existing.progress) return existing;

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

  container.current = {
    ...existing,
    tickets: nextTickets,
    progress: syncGuestProgressFromTicketUpdate(
      changed,
      nextTickets,
      existing.progress,
      time
    ),
    updatedAt: new Date().toISOString(),
  };
  return container.current;
}
