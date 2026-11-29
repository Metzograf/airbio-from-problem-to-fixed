import type {
  CaseSeverity,
  IntakeChannel,
  LiveCaseState,
} from "@/lib/live-demo-store";
import type { ArbioTeam } from "@/lib/playbooks";

export type RoleView =
  | "Guest Communication"
  | "Property Management"
  | "Central Ops"
  | "Guest Experience"
  | "All Roles";

export type SpecialistRole =
  | "Property Management"
  | "Central Ops"
  | "Guest Experience";

export interface RoleMeta {
  id: RoleView;
  initials: string;
  /** Shift / roster summary from data/people.json. */
  subtitle: string;
  /** Short focus line for the role's workspace header. */
  focusLabel: string;
  /** Calm empty-state explanation when the department has no open orders. */
  emptyTitle: string;
  emptyBody: string;
}

/**
 * Subtitles follow data/people.json. Guest Experience works Mon–Fri only, so
 * it is marked as such rather than shown as reachable on the weekend.
 */
export const ROLES: RoleMeta[] = [
  {
    id: "Guest Communication",
    initials: "GC",
    subtitle: "Lena Hartmann 07–15 · Tomás Ribeiro 15–23",
    focusLabel: "TRIAGE & GUESTS",
    emptyTitle: "Pick a case from the list",
    emptyBody:
      "Cases are sorted by severity, urgent first. Within the same severity, the guest who has waited longest is on top.",
  },
  {
    id: "Property Management",
    initials: "PM",
    subtitle: "Sophie Wendt",
    focusLabel: "FIELD & REPAIRS",
    emptyTitle: "No open field orders",
    emptyBody:
      "Cases appear here once Guest Communication dispatches a repair, on-site visit, or owner step for Property Management.",
  },
  {
    id: "Central Ops",
    initials: "CO",
    subtitle: "Felix Brandt",
    focusLabel: "CALENDAR & MOVES",
    emptyTitle: "No open calendar orders",
    emptyBody:
      "Cases appear here once Guest Communication dispatches an availability check, booking move, or calendar block for Central Ops.",
  },
  {
    id: "Guest Experience",
    initials: "GE",
    subtitle: "Priya Menon · Mon–Fri",
    focusLabel: "COMPENSATION & REVIEW",
    emptyTitle: "No open experience cases",
    emptyBody:
      "Cases appear here once Guest Communication dispatches a compensation, refund, or escalation step for Guest Experience.",
  },
  {
    id: "All Roles",
    initials: "OP",
    subtitle: "Full operations",
    focusLabel: "ALL DEPARTMENTS",
    emptyTitle: "Pick a case from the list",
    emptyBody:
      "Showing all cases across every department, sorted by severity and wait time.",
  },
];

export const ALL_TEAMS: ArbioTeam[] = [
  "Guest Communication",
  "Property Management",
  "Central Ops",
  "Guest Experience",
];

const SEVERITY_RANK: Record<CaseSeverity, number> = {
  urgent: 0,
  high: 1,
  medium: 2,
  low: 3,
  unclear: 4,
};

export function isSpecialistRole(role: RoleView): role is SpecialistRole {
  return (
    role === "Property Management" ||
    role === "Central Ops" ||
    role === "Guest Experience"
  );
}

/**
 * Whether a case belongs in the sidebar for `role`.
 * - Guest Communication and All Roles see all cases (triage, inbox, active, resolved).
 * - Specialist departments (Property Management, Central Ops, Guest Experience)
 *   only see cases that have been dispatched (or resolved) AND contain at least
 *   one step assigned to their department.
 */
export function departmentHasTask(
  c: Pick<LiveCaseState, "dispatchApproved" | "resolved" | "tickets">,
  role: RoleView
): boolean {
  if (!isSpecialistRole(role)) return true;
  if (!c.dispatchApproved && !c.resolved) return false;
  return c.tickets.some((t) => t.team === role);
}

/**
 * Whether a specialist department still has at least one open (non-done) step
 * on an active dispatched case.
 */
export function departmentHasOpenTask(
  c: Pick<LiveCaseState, "dispatchApproved" | "resolved" | "tickets">,
  role: RoleView
): boolean {
  if (!isSpecialistRole(role)) return !c.resolved;
  if (!c.dispatchApproved || c.resolved) return false;
  return c.tickets.some((t) => t.team === role && t.status !== "done");
}

function severityRank(severity: CaseSeverity | undefined): number {
  return severity && severity in SEVERITY_RANK
    ? SEVERITY_RANK[severity]
    : SEVERITY_RANK.unclear;
}

export function sortCasesByPriorityThenFCFS(
  list: LiveCaseState[]
): LiveCaseState[] {
  return [...list].sort((a, b) => {
    const rankDiff = severityRank(a.severity) - severityRank(b.severity);
    if (rankDiff !== 0) return rankDiff;
    return a.createdAt - b.createdAt;
  });
}

export interface RoleCategorizedCases {
  aiHandled: LiveCaseState[];
  newCases: LiveCaseState[];
  inProgress: LiveCaseState[];
  resolved: LiveCaseState[];
  /** Specialist-only: dispatched cases with at least one open step for this team. */
  assigned: LiveCaseState[];
  /** Specialist-only: cases where this team's steps are done or the case is resolved. */
  completed: LiveCaseState[];
}

export function categorizeCasesForRole(
  list: LiveCaseState[],
  role: RoleView
): RoleCategorizedCases {
  if (isSpecialistRole(role)) {
    const visible = list.filter((c) => departmentHasTask(c, role));
    const assigned = sortCasesByPriorityThenFCFS(
      visible.filter((c) => departmentHasOpenTask(c, role))
    );
    const completed = sortCasesByPriorityThenFCFS(
      visible.filter((c) => !departmentHasOpenTask(c, role))
    );
    return {
      aiHandled: [],
      newCases: [],
      inProgress: assigned,
      resolved: completed,
      assigned,
      completed,
    };
  }

  const aiHandled = sortCasesByPriorityThenFCFS(
    list.filter((c) => !c.handover && !c.planActivated && !c.resolved)
  );
  const newCases = sortCasesByPriorityThenFCFS(
    list.filter(
      (c) => (c.handover || c.planActivated) && !c.dispatchApproved && !c.resolved
    )
  );
  const inProgress = sortCasesByPriorityThenFCFS(
    list.filter((c) => c.dispatchApproved && !c.resolved)
  );
  const resolved = sortCasesByPriorityThenFCFS(list.filter((c) => c.resolved));

  return {
    aiHandled,
    newCases,
    inProgress,
    resolved,
    assigned: [],
    completed: [],
  };
}

export function topPriorityCaseForRole(
  list: LiveCaseState[],
  role: RoleView
): LiveCaseState | null {
  const c = categorizeCasesForRole(list, role);
  if (isSpecialistRole(role)) {
    return c.assigned[0] ?? c.completed[0] ?? null;
  }
  return (
    c.newCases[0] ?? c.inProgress[0] ?? c.aiHandled[0] ?? c.resolved[0] ?? null
  );
}

export interface IntakeSourceDisplay {
  /** Monospace uppercase badge label (max 3 words). */
  badge: string;
  /** Readable label for context strips. */
  label: string;
  /** Route or channel hint. */
  pathHint: string;
}

export function formatIntakeSource(
  intakeChannel: IntakeChannel | undefined
): IntakeSourceDisplay {
  if (intakeChannel === "bookingcom") {
    return {
      badge: "BOOKING.COM",
      label: "Booking.com",
      pathHint: "Via /booking",
    };
  }
  return {
    badge: "ARBIO /GUEST",
    label: "Arbio /guest",
    pathHint: "Internal guest chat",
  };
}

const BOOKING_CHANNEL_LABELS: Record<string, string> = {
  airbnbOfficial: "Airbnb",
  bookingcom: "Booking.com",
  expedia: "Expedia",
  homeaway: "Vrbo",
  direct: "Direct",
  phone: "Phone",
};

export function formatBookingChannel(channelName: string | undefined): string {
  if (!channelName) return "Direct";
  return BOOKING_CHANNEL_LABELS[channelName] ?? channelName;
}
