"use client";

import { useSyncExternalStore } from "react";
import type { CaseInterpretation, HandoverReason } from "@/lib/schemas";
import {
  applyOperationalEvent,
  syncGuestProgressFromTicketUpdate,
  type ArbioTeam,
  type GuestProgressState,
  type OperationalEvent,
  type ParallelTicket,
  type TicketStatus,
} from "@/lib/playbooks";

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

export interface StoredCaseState {
  handover: HandoverEvent | null;
  interpretation: CaseInterpretation | null;
  interpretationSource: "gemini" | "fixture" | null;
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
  clockIso?: string;
}

const store = new Map<string, StoredCaseState>();
const listeners = new Set<() => void>();

const EMPTY_STATE: StoredCaseState = {
  handover: null,
  interpretation: null,
  interpretationSource: null,
  planActivated: false,
  dispatchApproved: false,
  tickets: [],
  progress: null,
  appliedEventIds: [],
  guestConfirmed: false,
  pendingGuestUpdates: [],
  approvedGuestMessages: [],
};

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

/**
 * Strips internal operational friction (costs, surcharges, owner names, team names)
 * and rewrites a department's raw internal reply into a calm, guest-safe draft
 * for Guest Communication to approve.
 */
function formatGuestSafeDraft(
  department: ArbioTeam,
  internalReply: string,
  ticket: ParallelTicket
): { draft: string; targetStep: number; targetTimeWindow?: string } {
  const lower = internalReply.toLowerCase();

  if (lower.includes("heater") && (lower.includes("deliver") || lower.includes("dropped") || lower.includes("brought"))) {
    return {
      draft:
        "Good news: a second portable heater has been delivered for the bedroom. We are continuing to coordinate the heating specialist visit in parallel and will share the confirmed time window shortly.",
      targetStep: 2,
      targetTimeWindow: "TODAY · HEATER DELIVERED",
    };
  }

  if (lower.includes("16:00") || lower.includes("technician") || lower.includes("kowalczyk") || lower.includes("slot")) {
    return {
      draft:
        "A heating specialist is confirmed for today between 16:00 and 16:30. Please let us know if that time works for entry, as nobody will enter the apartment without your confirmation.",
      targetStep: 2,
      targetTimeWindow: "TODAY 16:00–16:30",
    };
  }

  if (lower.includes("monday") || lower.includes("part") || lower.includes("backup") || lower.includes("move") || lower.includes("17:30")) {
    return {
      draft:
        "The specialist inspected the heating unit and a replacement part is needed, arriving Monday. Because we prepared an alternative in parallel, we have a warm apartment ready for you today from 17:30 at no extra cost. Would you like us to move your stay there?",
      targetStep: 2,
      targetTimeWindow: "MOVE READY 17:30",
    };
  }

  if (lower.includes("settled") || lower.includes("resolved") || lower.includes("fixed") || lower.includes("restored") || lower.includes("done")) {
    return {
      draft:
        "Everything should now be warm and comfortable again. Whenever you have checked, please tap Confirm resolved on your status card so we know all is well.",
      targetStep: 3,
      targetTimeWindow: "READY TO CONFIRM",
    };
  }

  // Generic clean translation without exposing internal notes/costs
  const cleaned = internalReply
    .replace(/\b\d+\s*eur\b/gi, "")
    .replace(/surcharge/gi, "")
    .replace(/frau weiß|lindenhof grundbesitz|kowalczyk|hv brandl/gi, "our local partner")
    .replace(/\s{2,}/g, " ")
    .trim();

  return {
    draft: `Quick update on your stay: ${cleaned || ticket.guestMilestoneEffect}. Your status card has been updated and we will keep you posted.`,
    targetStep: department === "Central Ops" ? 2 : 2,
    targetTimeWindow: "UPDATED NOW",
  };
}

export function recordHandoverEvent(event: HandoverEvent): void {
  const existing = store.get(event.caseId) ?? EMPTY_STATE;
  store.set(event.caseId, {
    ...existing,
    handover: event,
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
  });
  emit();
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
    progress,
    appliedEventIds: [],
    guestConfirmed: false,
    pendingGuestUpdates: [],
    approvedGuestMessages: [],
  });
  emit();
}

export function approveAllTicketsDispatch(caseId: string): void {
  const existing = store.get(caseId);
  if (!existing || !existing.planActivated) return;

  const dispatchedTickets = existing.tickets.map((t) =>
    t.status === "queued"
      ? {
          ...t,
          status: "in_progress" as const,
          adaptedReason: "Approved & dispatched by Guest Communication",
        }
      : t
  );

  const nextProgress: GuestProgressState | null = existing.progress
    ? {
        ...existing.progress,
        currentStep: Math.max(existing.progress.currentStep, 2),
        helpOnTheWayTime: existing.progress.helpOnTheWayTime ?? "DISPATCHED",
        updateCount: existing.progress.updateCount + 1,
        lastUpdatedAt: "NOW",
        lastUpdateNotice: "Team dispatched across parallel tracks",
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
  timeShort: string = "11:40"
): void {
  const existing = store.get(caseId);
  if (!existing || !existing.planActivated) return;

  const ticket = existing.tickets.find((t) => t.id === ticketId);
  if (!ticket || !internalReply.trim()) return;

  const { draft, targetStep, targetTimeWindow } = formatGuestSafeDraft(
    ticket.team,
    internalReply.trim(),
    ticket
  );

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

  const finalText = (editedMessage ?? draft.guestMessageDraft).trim();
  const nextTickets = existing.tickets.map((t) =>
    t.id === draft.ticketId
      ? {
          ...t,
          status:
            draft.targetStep >= 3 ? ("done" as const) : ("in_progress" as const),
          adaptedReason: `Guest update approved & sent (${draft.createdAt})`,
        }
      : t
  );

  const prevWindow = existing.progress.helpOnTheWayTime;
  const windowChanged =
    Boolean(prevWindow) &&
    Boolean(draft.targetTimeWindow) &&
    prevWindow !== draft.targetTimeWindow;

  const nextProgress: GuestProgressState = {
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
      draft.targetStep >= 3
        ? `TODAY ${draft.createdAt}`
        : existing.progress.fixedTime,
    awaitingGuestConfirmation:
      draft.targetStep >= 3
        ? true
        : existing.progress.awaitingGuestConfirmation,
    guestStatusLine: finalText,
    updateCount: existing.progress.updateCount + 1,
    lastUpdatedAt: draft.createdAt,
    lastUpdateNotice: `Update approved & delivered (${draft.createdAt})`,
  };

  const approvedMsg: ApprovedGuestMessage = {
    id: `approved-${Date.now()}`,
    text: finalText,
    time: draft.createdAt,
    fromDepartment: draft.department,
  };

  store.set(caseId, {
    ...existing,
    tickets: nextTickets,
    progress: nextProgress,
    pendingGuestUpdates: existing.pendingGuestUpdates.filter(
      (d) => d.id !== draftId
    ),
    approvedGuestMessages: [...existing.approvedGuestMessages, approvedMsg],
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

export function dispatchOperationalEvent(
  caseId: string,
  event: OperationalEvent
): { tickets: ParallelTicket[]; progress: GuestProgressState } | null {
  const existing = store.get(caseId);
  if (!existing || !existing.progress) return null;
  if (existing.appliedEventIds.includes(event.id)) {
    return { tickets: existing.tickets, progress: existing.progress };
  }

  const next = applyOperationalEvent(event, existing.tickets, existing.progress);
  store.set(caseId, {
    ...existing,
    dispatchApproved: true,
    tickets: next.tickets,
    progress: next.progress,
    appliedEventIds: [...existing.appliedEventIds, event.id],
  });
  emit();
  return next;
}

export function updateTicketStatusInStore(
  caseId: string,
  ticketId: string,
  status: TicketStatus,
  timeShort: string = "14:00"
): void {
  const existing = store.get(caseId);
  if (!existing || !existing.progress) return;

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

  const nextProgress = syncGuestProgressFromTicketUpdate(
    changed,
    updatedTickets,
    existing.progress,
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
    t.track === "bridge" ? { ...t, status: "done" as const } : t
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
