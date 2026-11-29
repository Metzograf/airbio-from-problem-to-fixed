/**
 * "Needs attention" checks for the team view. Pure and deterministic: no
 * model, no data/ access (client-safe). Data cross-checks that read data/
 * live in lib/data-signals.ts and share the AttentionItem shape.
 *
 * Sources:
 * - HOW_WE_WORK Rules, "How fast": urgent at once, high within 2 hours,
 *   medium the same working day, low within 24 hours.
 * - HOW_WE_WORK 11.4: in a building emergency the guest gets an update at
 *   least every 30 minutes.
 * - Ticket due times (`dueAt`) are set at dispatch from data-backed offsets.
 */
import type { ParallelTicket } from "@/lib/playbooks";

export type AttentionLevel = "urgent" | "warning";

export interface AttentionItem {
  id: string;
  level: AttentionLevel;
  /** Short team-facing line. */
  label: string;
  /** Exact source of the rule or data record behind the check. */
  source: string;
}

export type AttentionSeverity = "urgent" | "high" | "medium" | "low" | "unclear";

export interface AttentionInput {
  tickets: ParallelTicket[];
  dispatched: boolean;
  severity: AttentionSeverity;
  nowMs: number;
  /** Time of the oldest guest message that has no reply after it (team or assistant). */
  guestWaitingSinceMs?: number | null;
  /** True for a safety / building emergency case (HOW_WE_WORK 11). */
  emergency?: boolean;
  /** Last time the guest got an update from the team (emergency cadence). */
  lastGuestUpdateMs?: number | null;
  /** The case is closed or confirmed by the guest: only overdue work is checked. */
  settled?: boolean;
  /** Formats an epoch time as "HH:MM" in the time zone of the case. */
  formatTime: (ms: number) => string;
}

/** Minutes a guest may wait for a first answer, per severity ("How fast"). */
const REPLY_LIMIT_MIN: Record<AttentionSeverity, number | null> = {
  urgent: 5,
  high: 120,
  medium: null,
  low: 24 * 60,
  unclear: 120,
};

const HOW_FAST = "HOW_WE_WORK Rules: How fast";

export function evaluateAttention(input: AttentionInput): AttentionItem[] {
  const items: AttentionItem[] = [];
  const { nowMs, formatTime } = input;

  if (input.dispatched) {
    for (const t of input.tickets) {
      if (t.status === "done" || !t.dueAt) continue;
      const dueMs = Date.parse(t.dueAt);
      if (!Number.isFinite(dueMs) || dueMs > nowMs) continue;
      const lateMin = Math.round((nowMs - dueMs) / 60_000);
      items.push({
        id: `overdue-${t.id}`,
        level: "urgent",
        label: `Overdue since ${formatTime(dueMs)}${lateMin > 0 ? ` (${lateMin} min)` : ""}: ${t.title.replace(/[.…]+$/, "")}. Owner ${t.owner}, ${t.team}.`,
        source: t.rule || "Ticket due time",
      });
    }
  }

  if (!input.settled) {
    const since = input.guestWaitingSinceMs;
    const limit = REPLY_LIMIT_MIN[input.severity];
    if (since != null && limit != null) {
      const waitedMin = Math.floor((nowMs - since) / 60_000);
      if (waitedMin >= limit) {
        items.push({
          id: "guest-waiting",
          level: input.severity === "urgent" ? "urgent" : "warning",
          label: `The guest has waited ${waitedMin} min for an answer (since ${formatTime(since)}). Reply with the next step and when it happens.`,
          source: HOW_FAST,
        });
      }
    }

    if (input.emergency && input.lastGuestUpdateMs != null) {
      const sinceUpdate = Math.floor((nowMs - input.lastGuestUpdateMs) / 60_000);
      if (sinceUpdate >= 30) {
        items.push({
          id: "emergency-cadence",
          level: "urgent",
          label: `No guest update for ${sinceUpdate} min. In an emergency the guest gets an update at least every 30 minutes.`,
          source: "HOW_WE_WORK 11.4",
        });
      }
    }
  }

  return items;
}
