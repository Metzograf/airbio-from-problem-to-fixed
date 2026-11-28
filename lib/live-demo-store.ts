import {
  createPatternBlueprint,
  syncGuestProgressFromTicketUpdate,
  type ArbioTeam,
  type GuestProgressState,
  type ParallelTicket,
  type TicketStatus,
} from "@/lib/playbooks";
import { formatGuestSafeDraft } from "@/lib/guest-safe-draft";

/*
 * Live demo store: ONE global case shared by /demo (guest phone) and /company.
 *
 * Known limitations (deliberate, demo only, no persistence is built):
 * - The state lives in module memory on `globalThis`. On a serverless host
 *   (for example Vercel) every instance has its own copy and a cold start
 *   empties it, so /demo and /company can see different or empty cases. It
 *   only behaves as one shared case on a single long-running Node process
 *   (`next dev` / `next start`). Real use needs a shared store (KV / database).
 * - There is a single case for everyone. Anyone who can reach
 *   /api/live-cases can read it and reset it. Reset requires the explicit
 *   `{ action: "reset" }` payload and can be guarded with `ifUpdatedAt`
 *   (see `resetLiveCase`), but there is no authentication.
 *
 * Clock: the scenario is the simulated Saturday 28.11.2026 (SITUATIONS.md
 * snapshot; the playbooks use that day's rosters from data/people.json).
 * Displayed times are the real wall-clock HH:MM in Europe/Berlin, so the live
 * guest sees the time on their own phone, and Guest Communication owners are
 * picked from the Saturday roster for that hour. `updatedAt` stays a real ISO
 * timestamp because it is only a machine value for polling and sync.
 * Only the Guest Communication ticket owners follow the clock. Every other
 * name in the plan (Sophie Wendt on call, Felix Brandt Sat 09:00 to 17:00,
 * Haustechnik Kowalczyk, Guest Experience off) is the Saturday roster from
 * people.json, whatever the real day or hour is, and is not re-checked
 * against the clock.
 */
export const LIVE_SIMULATED_DATE = "2026-11-28";
const LIVE_TIME_ZONE = "Europe/Berlin";
const LIVE_UNIT_NAME = "Lindenhof Loft 31";
const LIVE_CITY = "Berlin";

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
      hourCycle: "h23",
      timeZone: LIVE_TIME_ZONE,
    }).format(new Date());
  } catch {
    return "NOW";
  }
}

/**
 * Guest Communication person on shift for a Berlin HH:MM, from the Saturday
 * roster in data/people.json: Lena Hartmann 07:00 to 15:00, Tomás Ribeiro
 * 15:00 to 23:00, Marek Nowak night phone 23:00 to 07:00.
 */
function guestCommunicationOnShift(hhmm: string): string {
  const hour = Number.parseInt(hhmm.slice(0, 2), 10);
  if (Number.isNaN(hour)) return "Lena Hartmann";
  if (hour >= 7 && hour < 15) return "Lena Hartmann";
  if (hour >= 15 && hour < 23) return "Tomás Ribeiro";
  return "Marek Nowak";
}

function withShiftOwners(tickets: ParallelTicket[], hhmm: string): ParallelTicket[] {
  const onShift = guestCommunicationOnShift(hhmm);
  return tickets.map((t) =>
    t.team === "Guest Communication" ? { ...t, owner: onShift } : t
  );
}

function getStoreContainer(): { current: LiveCaseState | null } {
  const g = globalThis as Record<string, unknown>;
  if (!g[GLOBAL_KEY]) {
    g[GLOBAL_KEY] = { current: null };
  }
  return g[GLOBAL_KEY] as { current: LiveCaseState | null };
}

export function getLiveCase(): LiveCaseState | null {
  return getStoreContainer().current;
}

/**
 * Clears the single global live case. When `ifUpdatedAt` is given, the reset
 * only happens if the case was not changed since the caller last saw it, so a
 * stale tab cannot wipe a newer conversation. Returns whether it was reset.
 * Without `ifUpdatedAt` it resets unconditionally (old behaviour).
 */
export function resetLiveCase(ifUpdatedAt?: string): boolean {
  const container = getStoreContainer();
  if (
    ifUpdatedAt !== undefined &&
    container.current !== null &&
    container.current.updatedAt !== ifUpdatedAt
  ) {
    return false;
  }
  container.current = null;
  return true;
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

  // "LIVE" is not a known situation id, so the playbook falls back to keyword
  // detection and, when nothing matches safely, to general triage.
  const blueprint = createPatternBlueprint(
    "LIVE",
    combinedText.slice(0, 80),
    combinedText,
    "Guest",
    LIVE_UNIT_NAME
  );

  const shouldActivatePlan = Boolean(existing?.planActivated || params.handover);
  const nextTickets =
    existing?.planActivated
      ? existing.tickets
      : shouldActivatePlan
        ? withShiftOwners(blueprint.initialTickets, time).map((t) => ({
            ...t,
            status: "queued" as const,
          }))
        : [];

  const nextProgress: GuestProgressState | null =
    existing?.progress ??
    (shouldActivatePlan
      ? {
          ...blueprint.initialProgress,
          reportedTime: time,
          causeFoundTime:
            blueprint.initialProgress.currentStep >= 1 ? `TODAY ${time}` : undefined,
          lastUpdatedAt: time,
        }
      : null);

  const nextState: LiveCaseState = {
    id: existing?.id ?? "LIVE-01",
    unitName: LIVE_UNIT_NAME,
    cityName: LIVE_CITY,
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
    tickets: withShiftOwners(blueprint.initialTickets, time).map((t) => ({
      ...t,
      status: "queued" as const,
    })),
    progress: {
      ...blueprint.initialProgress,
      reportedTime: existing.messages[0]?.timestamp ?? time,
      causeFoundTime:
            blueprint.initialProgress.currentStep >= 1 ? `TODAY ${time}` : undefined,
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
