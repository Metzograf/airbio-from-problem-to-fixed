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
import { formatGuestSafeDraft } from "@/lib/guest-safe-draft";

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
  clockIso?: string;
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
};

function emit() {
  for (const listener of listeners) {
    listener();
  }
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
 * guest's chat, so the /guest view can render it. It is stored with the
 * approved guest messages; nothing is drafted or rewritten. Works before the
 * parallel plan is activated, too.
 */
export function appendTeamGuestMessage(
  caseId: string,
  text: string,
  time: string,
  fromDepartment: ArbioTeam = "Guest Communication"
): void {
  const trimmed = text.trim();
  if (!trimmed) return;
  const existing = store.get(caseId) ?? EMPTY_STATE;
  const message: ApprovedGuestMessage = {
    id: `team-${Date.now()}-${existing.approvedGuestMessages.length}`,
    text: trimmed,
    time,
    fromDepartment,
  };
  store.set(caseId, {
    ...existing,
    approvedGuestMessages: [...existing.approvedGuestMessages, message],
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
    // Messages already shown to the guest cannot be unsent, so they are kept.
    approvedGuestMessages: existing.approvedGuestMessages,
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
