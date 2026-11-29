/**
 * One closure rule for both modes (predefined case store and live sessions).
 *
 * HOW_WE_WORK Rules, "When a case is done": only when the fix is confirmed and
 * the guest has been told. A refund alone does not close a case.
 * HOW_WE_WORK 7.6: the repair job is closed only after the fix is confirmed.
 *
 * - The fix counts as confirmed when every guest-visible repair ticket (not a
 *   Plan B) is done. Cases without a repair track use their bridge tickets.
 *   A guest confirmation alone does not mark repair work done: the team does.
 * - The guest counts as told when the guest confirmed the fix, or when an
 *   approved update said it is fixed (`awaitingGuestConfirmation`).
 * - Internal tickets (owner, compensation, approvals) never block closure and
 *   never close it. They are listed as follow-ups.
 */
import {
  isGuestVisibleTicket,
  type ParallelTicket,
  type TicketStatus,
} from "@/lib/playbooks";

export const CLOSURE_RULE_SOURCE = "HOW_WE_WORK Rules: When a case is done";

export interface ClosureBlocker {
  id: string;
  /** Short team-facing line. */
  label: string;
  ticketId?: string;
}

export interface ClosureStatus {
  canClose: boolean;
  /** True once the guest confirmed, even if repair work is still open. */
  guestConfirmed: boolean;
  blockers: ClosureBlocker[];
  /** Open internal tickets that do not block closure. */
  followUps: ParallelTicket[];
  source: string;
}

export interface ClosureInput {
  tickets: ParallelTicket[];
  /** False while the plan still waits for "Approve & dispatch all". */
  dispatched: boolean;
  guestConfirmed: boolean;
  /** An approved guest update said the problem is fixed. */
  guestToldFixed: boolean;
}

const STATUS_WORDS: Record<TicketStatus, string> = {
  queued: "not started",
  in_progress: "in progress",
  waiting_external: "waiting on a partner",
  blocked: "blocked",
  done: "done",
};

/** The tickets whose completion means "the fix is confirmed". */
export function fixTickets(tickets: ParallelTicket[]): ParallelTicket[] {
  const guestVisible = tickets.filter((t) => isGuestVisibleTicket(t) && !t.isPlanB);
  const repair = guestVisible.filter((t) => t.track === "repair");
  if (repair.length > 0) return repair;
  return guestVisible.filter((t) => t.track === "bridge");
}

export function evaluateCaseClosure(input: ClosureInput): ClosureStatus {
  const { tickets, dispatched, guestConfirmed, guestToldFixed } = input;
  const blockers: ClosureBlocker[] = [];

  if (tickets.length === 0) {
    blockers.push({ id: "no-plan", label: "No plan yet: nothing has been handed to a team." });
  } else if (!dispatched) {
    blockers.push({ id: "not-dispatched", label: "The plan has not been dispatched to the teams." });
  }

  const fix = fixTickets(tickets);
  for (const t of fix) {
    if (t.status !== "done") {
      blockers.push({
        id: `fix-${t.id}`,
        ticketId: t.id,
        label: `${t.title} (${t.team}) is ${STATUS_WORDS[t.status]}.`,
      });
    }
  }

  if (!guestConfirmed && !guestToldFixed) {
    blockers.push({ id: "guest-not-told", label: "The guest has not been told that it is fixed." });
  }

  const followUps = tickets.filter((t) => !isGuestVisibleTicket(t) && t.status !== "done");

  return {
    canClose: blockers.length === 0,
    guestConfirmed,
    blockers,
    followUps,
    source: CLOSURE_RULE_SOURCE,
  };
}
