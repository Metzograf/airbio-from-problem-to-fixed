"use client";

/**
 * Live team inbox (bare `/company` and `/company/<sessionId>`): every guest
 * session started in `/guest` appears here, behind operator access. The
 * predefined single-case inbox for `/company?case=Sxx` is
 * components/CompanyCaseWorkspace.tsx.
 *
 * Learned memory is operator-side only: notes are shown here with their exact
 * source, edits to tickets create proposed notes, and nothing from memory is
 * sent to guests.
 */

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type {
  CaseSeverity,
  LiveCaseState,
  LivePendingGuestDraft,
} from "@/lib/live-demo-store";
import type {
  ArbioTeam,
  ParallelTicket,
  TicketStatus,
  TicketTrack,
} from "@/lib/playbooks";
import { ownerForTeamAt } from "@/lib/playbooks";
import type { LearnedMemoryEntry } from "@/lib/learning-memory";
import { toGuestStatusView } from "@/lib/guest-status-view";
import { GuestProgressCard } from "@/components/GuestProgressCard";
import { CaseClosureCard } from "@/components/CaseClosureCard";
import { evaluateCaseClosure, type ClosureStatus } from "@/lib/case-closure";
import { evaluateAttention, type AttentionItem } from "@/lib/case-attention";
import {
  Badge,
  Button,
  Card,
  OwnerChip,
  TrackLabel,
  type StatusTone,
} from "@/components/ui";
import { FullTicketModal } from "@/components/FullTicketModal";
import {
  ALL_TEAMS,
  ROLES,
  categorizeCasesForRole,
  departmentHasTask,
  formatBookingChannel,
  formatIntakeSource,
  isSpecialistRole,
  topPriorityCaseForRole,
  type RoleView,
} from "@/lib/role-views";

const SEVERITY_RANK: Record<CaseSeverity, number> = {
  urgent: 0,
  high: 1,
  medium: 2,
  low: 3,
  unclear: 4,
};

const STATUS_BADGE_MAP: Record<
  TicketStatus,
  { label: string; tone: StatusTone }
> = {
  queued: { label: "DRAFT", tone: "low" },
  in_progress: { label: "IN PROGRESS", tone: "high" },
  waiting_external: { label: "WAITING", tone: "medium" },
  blocked: { label: "BLOCKED", tone: "urgent" },
  done: { label: "DONE", tone: "done" },
};

/**
 * Preset department updates for the S01 heating case (Lindenhof Loft 31)
 * only. Every line restates a fact from data/ (events, people.json, unit and
 * property notes) or HOW_WE_WORK; nothing beyond that. Other units get no
 * presets, because a preset written for one case would put wrong facts into
 * another. Guest Experience is Mon–Fri only (people.json), so it has no
 * Saturday preset.
 */
const S01_UNIT_NAME = "Lindenhof Loft 31";
/**
 * Each preset that restates a timeline event is offered only after that
 * event was applied to the case (`requiresEventId`, ids from lib/playbooks.ts
 * S01 events), so a preset never reveals what happens later. Presets without
 * it restate facts known from the start (heater in the unit, no free Berlin
 * unit for the night of 28.11. in reservations).
 */
interface QuickReplyPreset {
  text: string;
  requiresEventId?: string;
}

const S01_QUICK_REPLIES_BY_TEAM: Record<ArbioTeam, QuickReplyPreset[]> = {
  "Property Management": [
    {
      text: "Electric heater from the hallway cupboard handed over (one heater in the flat).",
    },
    {
      text: "Haustechnik Kowalczyk can come today at 16:00 with the weekend surcharge (180 EUR call-out plus hours), or Monday 08:00.",
      requiresEventId: "ev-s01-1140",
    },
    {
      text: "Ignition electrode broken, part arrives Monday. No safe temporary fix.",
      requiresEventId: "ev-s01-1645",
    },
    {
      text: "Owner out of office until Monday. Owner wants a call before any repair over 300 EUR.",
      requiresEventId: "ev-s01-1210",
    },
  ],
  "Central Ops": [{ text: "Availability check: no free Berlin unit for tonight." }],
  "Guest Communication": [
    {
      // A visit exists only once the technician offered one (11:40).
      text: "Visit announced to the guest. Nobody enters if the guest says no (HOW_WE_WORK 7.4).",
      requiresEventId: "ev-s01-1140",
    },
  ],
  "Guest Experience": [],
};

function s01PresetsFor(team: ArbioTeam, appliedEventIds: string[]): string[] {
  return (S01_QUICK_REPLIES_BY_TEAM[team] ?? [])
    .filter(
      (p) => !p.requiresEventId || appliedEventIds.includes(p.requiresEventId)
    )
    .map((p) => p.text);
}

function safeSeverity(severity: CaseSeverity | undefined): CaseSeverity {
  return severity && severity in SEVERITY_RANK ? severity : "unclear";
}

/**
 * Reset marker. RESET CASE on /company/<id> navigates to /company, which
 * mounts a new inbox instance; the marker carries "do not open another case"
 * and the reset notice across that remount. Short-lived, per tab.
 */
const RESET_MARKER_KEY = "arbio:company:reset-notice";
const RESET_MARKER_MAX_AGE_MS = 60_000;

function writeResetMarker(caseLabel: string): void {
  try {
    window.sessionStorage.setItem(
      RESET_MARKER_KEY,
      JSON.stringify({ caseLabel, at: Date.now() })
    );
  } catch {
    // storage unavailable: the in-memory guard still covers this instance
  }
}

function readResetMarker(): { caseLabel: string } | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(RESET_MARKER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { caseLabel?: unknown; at?: unknown };
    if (
      typeof parsed.caseLabel !== "string" ||
      typeof parsed.at !== "number" ||
      Date.now() - parsed.at > RESET_MARKER_MAX_AGE_MS
    ) {
      window.sessionStorage.removeItem(RESET_MARKER_KEY);
      return null;
    }
    return { caseLabel: parsed.caseLabel };
  } catch {
    return null;
  }
}

function clearResetMarker(): void {
  try {
    window.sessionStorage.removeItem(RESET_MARKER_KEY);
  } catch {
    // ignore storage errors
  }
}

/** Emergency plan after a safety report (HOW_WE_WORK 11). */
/** Epoch ms of a Berlin "HH:MM" from today (live chat timestamps carry no date). */
function berlinTodayMs(hhmm: string, nowMs: number): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return null;
  const nowLabel = berlinTimeOf(nowMs);
  const [nh, nm] = nowLabel.split(":").map(Number);
  const diffMin = nh * 60 + nm - (Number(m[1]) * 60 + Number(m[2]));
  return nowMs - (diffMin < 0 ? diffMin + 24 * 60 : diffMin) * 60_000;
}

/**
 * Oldest guest message nobody has answered yet. Before the handover an
 * automatic reply counts as an answer, after it only the team does.
 */
function liveGuestWaitingSince(c: LiveCaseState, nowMs: number): number | null {
  let since: string | null = null;
  let handedOver = false;
  for (const m of c.messages) {
    if (m.handover) handedOver = true;
    if (m.role === "user") {
      if (since === null) since = m.timestamp;
    } else if (m.role === "team" || (m.role === "assistant" && !handedOver && !m.handover)) {
      since = null;
    }
  }
  return since ? berlinTodayMs(since, nowMs) : null;
}

/** Live case view for the shared closure rule and attention checks. */
function liveClosureAndAttention(
  c: LiveCaseState,
  signals: AttentionItem[],
  nowMs: number
): { closure: ClosureStatus; attention: AttentionItem[] } {
  const closure = evaluateCaseClosure({
    tickets: c.tickets,
    dispatched: c.dispatchApproved,
    guestConfirmed: c.guestConfirmedAt !== undefined,
    guestToldFixed: Boolean(c.progress?.awaitingGuestConfirmation),
  });
  const attention = [
    ...evaluateAttention({
      tickets: c.tickets,
      dispatched: c.dispatchApproved,
      severity: c.severity,
      nowMs,
      guestWaitingSinceMs: c.handover ? liveGuestWaitingSince(c, nowMs) : null,
      emergency: isEmergencyCase(c),
      lastGuestUpdateMs: c.lastGuestUpdateAt,
      settled: c.resolved || c.guestConfirmedAt !== undefined,
      formatTime: berlinTimeOf,
    }),
    ...signals,
  ];
  return { closure, attention };
}

function isEmergencyCase(c: LiveCaseState): boolean {
  return c.patternId === "safety_emergency" || Boolean(c.safetyEscalatedAt);
}

/** Berlin HH:MM for an epoch ms value. */
function berlinTimeOf(ms: number): string {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      timeZone: "Europe/Berlin",
    }).format(new Date(ms));
  } catch {
    return "";
  }
}

/**
 * Data-backed event as listed by /api/live-cases. `requiresEventIds` comes
 * from the playbook event metadata: the event only applies after those
 * events were applied (the server answers 409 otherwise).
 */
type CaseEventOption = {
  id: string;
  timeShort: string;
  label: string;
  requiresEventIds?: string[];
  /** Operator reason shown while required events are missing. */
  requiresNote?: string;
  answersGuestMessageAt?: string;
  /** Server view: already applied / required ids not applied yet. */
  applied?: boolean;
  missingEventIds?: string[];
};

/**
 * Team of each person, from data/people.json (`parent` team id). Used to
 * label a guest draft by the team of the person who wrote it, which can
 * differ from the team of the ticket (for example a Central Ops ticket after
 * the Saturday shift of Felix Brandt, when Guest Communication carries it).
 */
const TEAM_BY_PERSON: Record<string, ArbioTeam> = {
  "Lena Hartmann": "Guest Communication",
  "Tomás Ribeiro": "Guest Communication",
  "Aylin Demir": "Guest Communication",
  "Marek Nowak": "Guest Communication",
  "Jonas Albrecht": "Property Management",
  "Sophie Wendt": "Property Management",
  "Katharina Gruber": "Property Management",
  "Stefan Huber": "Property Management",
  "Priya Menon": "Guest Experience",
  "Felix Brandt": "Central Ops",
};

function teamForPerson(name: string | undefined): ArbioTeam | undefined {
  if (!name) return undefined;
  const trimmed = name.trim();
  if (TEAM_BY_PERSON[trimmed]) return TEAM_BY_PERSON[trimmed];
  // Owners can carry a suffix such as "Priya Menon (Mon–Fri)".
  const match = Object.keys(TEAM_BY_PERSON).find((person) =>
    trimmed.startsWith(person)
  );
  return match ? TEAM_BY_PERSON[match] : undefined;
}

function teamInitials(team: ArbioTeam | undefined): string {
  return ROLES.find((r) => r.id === team)?.initials ?? "OPS";
}

/**
 * One-sentence operator problem statement for the case headline. Uses the
 * latest safety check summary when present (a factual 1-sentence summary of
 * the guest report), otherwise the plan summary or first/latest guest message.
 * Never invents facts.
 */
function operatorProblemSentence(c: LiveCaseState): string {
  const lastCheck = c.safetyChecks?.[c.safetyChecks.length - 1];
  if (lastCheck?.summary && lastCheck.summary.trim()) {
    return lastCheck.summary.trim();
  }
  const explicit = c.planSummary?.trim();
  if (explicit) return explicit;
  const guestMsgs = c.messages.filter((m) => m.role === "user");
  if (guestMsgs.length > 0) {
    return guestMsgs[0].text.trim();
  }
  return c.patternLabel;
}

function SeverityDot({ severity }: { severity: CaseSeverity }) {
  const styles: Record<CaseSeverity, string> = {
    urgent: "bg-[var(--status-urgent-fg)]",
    high: "bg-[var(--status-high-fg)]",
    medium: "bg-[var(--text-subtle)]",
    low: "border border-[var(--divider-emphasis)] bg-transparent",
    unclear: "border border-[var(--divider-emphasis)] bg-transparent",
  };

  const known = safeSeverity(severity);
  return (
    <span
      aria-label={known}
      title={known.toUpperCase()}
      className={`inline-block h-2 w-2 shrink-0 rounded-full ${styles[known]}`}
    />
  );
}

function CollapsibleCategory({
  label,
  items,
  selectedId,
  defaultOpen,
  highlightCount = false,
  onSelect,
}: {
  label: string;
  items: LiveCaseState[];
  selectedId: string | null;
  defaultOpen: boolean;
  highlightCount?: boolean;
  onSelect: (id: string) => void;
}) {
  const [open, setOpen] = useState(defaultOpen);

  // Auto-expand category when the selected/deep-linked case lives inside it
  useEffect(() => {
    if (
      selectedId &&
      items.some((i) => i.sessionId === selectedId || i.id === selectedId)
    ) {
      setOpen(true);
    }
  }, [selectedId, items]);

  return (
    <div className="flex flex-col gap-1">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-2 rounded-[var(--radius-lg)] px-2 py-1.5 text-left transition-colors hover:bg-bg-tint cursor-pointer"
      >
        <span className="flex items-center gap-1.5 font-mono text-label-s uppercase text-fg-muted">
          <svg
            width="10"
            height="10"
            viewBox="0 0 10 10"
            fill="none"
            aria-hidden="true"
            className={`transition-transform duration-[var(--duration)] ${open ? "rotate-90" : ""}`}
          >
            <path
              d="M3.25 2L6.75 5L3.25 8"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <span>{label}</span>
        </span>
        <span
          className={[
            "rounded-[var(--radius-pill)] px-1.5 py-0.5 font-mono text-label-s tabular-nums",
            highlightCount && items.length > 0
              ? "bg-brand text-[var(--text-on-brand)]"
              : "text-fg-muted",
          ].join(" ")}
        >
          {items.length}
        </span>
      </button>

      {open ? (
        items.length === 0 ? (
          <p className="px-3 py-1 text-xs text-fg-muted">Empty</p>
        ) : (
          <div className="flex flex-col gap-1">
            {items.map((item) => {
              const isSelected =
                item.sessionId === selectedId || item.id === selectedId;
              const latestGuestMsg =
                item.messages
                  .filter((m) => m.role === "user")
                  .slice(-1)[0]?.text ?? item.patternLabel;

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelect(item.sessionId)}
                  aria-current={isSelected ? "true" : undefined}
                  className={[
                    "flex w-full items-start gap-2.5 rounded-[var(--radius-xl)] border px-3 py-2.5 text-left transition-colors cursor-pointer",
                    isSelected
                      ? "border-[var(--divider-medium)] bg-bg text-fg"
                      : "border-transparent text-fg-subtle hover:bg-bg-tint hover:text-fg",
                  ].join(" ")}
                >
                  <div className="pt-1.5">
                    <SeverityDot severity={item.severity} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-medium text-fg">
                        {item.unitName}
                      </span>
                      <span className="font-mono text-label-s tabular-nums text-fg-muted shrink-0">
                        {item.messages.slice(-1)[0]?.timestamp ?? ""}
                      </span>
                    </div>
                    {isEmergencyCase(item) ? (
                      <span className="mt-0.5 block font-mono text-label-s uppercase text-[var(--status-urgent-fg)]">
                        EMERGENCY
                      </span>
                    ) : null}
                    <p className="mt-0.5 truncate text-xs text-fg-subtle">
                      {item.guestName} · {latestGuestMsg}
                    </p>
                    <span className="mt-1 block font-mono text-[10px] uppercase text-fg-muted">
                      {formatIntakeSource(item.intakeChannel).badge}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )
      ) : null}
    </div>
  );
}

/** Current wall-clock HH:MM in Europe/Berlin (the live roster clock). */
function berlinHHMM(date: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      timeZone: "Europe/Berlin",
    }).format(date);
  } catch {
    return "";
  }
}

/**
 * Owner for a new or moved ticket: the person on shift now, from the
 * Saturday roster in lib/playbooks.ts `ownerForTeamAt` (people.json).
 */
function shiftOwnerFor(team: ArbioTeam, city: string | undefined): string {
  return ownerForTeamAt(team, city ?? null, berlinHHMM()).owner;
}

function CollapsibleSubTicket({
  ticket,
  cityName,
  dispatchApproved,
  presets,
  defaultExpanded = false,
  onSetStatus,
  onSubmitReply,
  onEditTicket,
  onDeleteTicket,
}: {
  ticket: ParallelTicket;
  /** City of the case, for the on-call owner when the team changes. */
  cityName?: string;
  dispatchApproved: boolean;
  presets: string[];
  defaultExpanded?: boolean;
  onSetStatus: (status: TicketStatus) => void;
  onSubmitReply: (replyText: string) => void;
  onEditTicket: (patch: {
    title: string;
    detail: string;
    track: TicketTrack;
    team: ArbioTeam;
    owner: string;
    dueLabel: string;
  }) => void;
  onDeleteTicket: () => void;
}) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [editTitle, setEditTitle] = useState(ticket.title);
  const [editDetail, setEditDetail] = useState(ticket.detail);
  const [editTrack, setEditTrack] = useState<TicketTrack>(ticket.track);
  const [editTeam, setEditTeam] = useState<ArbioTeam>(ticket.team);
  const [editOwner, setEditOwner] = useState(ticket.owner);
  const [editDue, setEditDue] = useState(ticket.dueLabel);
  const [replyText, setReplyText] = useState("");
  const statusMeta = STATUS_BADGE_MAP[ticket.status];

  useEffect(() => {
    if (!confirmDelete) return;
    const t = setTimeout(() => setConfirmDelete(false), 4000);
    return () => clearTimeout(t);
  }, [confirmDelete]);

  function openEditor() {
    setEditTitle(ticket.title);
    setEditDetail(ticket.detail);
    setEditTrack(ticket.track);
    setEditTeam(ticket.team);
    setEditOwner(ticket.owner);
    setEditDue(ticket.dueLabel);
    setConfirmDelete(false);
    setEditing(true);
  }

  return (
    <div
      className={[
        "bg-bg transition-colors",
        ticket.adaptedReason ? "border-l-[3px] border-l-brand" : "",
      ].join(" ")}
    >
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-bg-tint focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--divider-strong)] cursor-pointer"
      >
        <div className="flex min-w-0 items-center gap-3">
          <TrackLabel track={ticket.track} />
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-fg">
              {ticket.title}
            </p>
            <p className="mt-0.5 truncate font-mono text-label-s uppercase text-fg-muted">
              {ticket.team} · {ticket.owner} · {ticket.dueLabel}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2.5">
          <Badge variant="status" status={statusMeta.tone}>
            {statusMeta.label}
          </Badge>
          <svg
            width="12"
            height="12"
            viewBox="0 0 12 12"
            fill="none"
            aria-hidden="true"
            className={`text-fg-muted transition-transform duration-[var(--duration)] ${expanded ? "rotate-90" : ""}`}
          >
            <path
              d="M4.25 2.5L7.75 6L4.25 9.5"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </div>
      </button>

      {expanded ? (
        <div className="flex flex-col gap-3 border-t border-divider px-4 py-3.5">
          {editing ? (
            <div className="flex flex-col gap-2.5 rounded-[var(--radius-xl)] bg-bg-secondary p-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <select
                  value={editTrack}
                  onChange={(e) => setEditTrack(e.target.value as TicketTrack)}
                  className="h-9 rounded-[var(--radius-lg)] border border-divider bg-bg px-2.5 text-xs text-fg focus:border-[var(--divider-strong)] focus:outline-none"
                >
                  <option value="bridge">BRIDGE</option>
                  <option value="repair">REPAIR</option>
                  <option value="comms">COMMS</option>
                  <option value="internal">INTERNAL</option>
                </select>

                <select
                  value={editTeam}
                  onChange={(e) => {
                    const nextTeam = e.target.value as ArbioTeam;
                    setEditTeam(nextTeam);
                    setEditOwner(shiftOwnerFor(nextTeam, cityName));
                  }}
                  className="h-9 rounded-[var(--radius-lg)] border border-divider bg-bg px-2.5 text-xs text-fg focus:border-[var(--divider-strong)] focus:outline-none"
                >
                  {ALL_TEAMS.map((tm) => (
                    <option key={tm} value={tm}>
                      {tm}
                    </option>
                  ))}
                </select>

                <input
                  type="text"
                  value={editDue}
                  onChange={(e) => setEditDue(e.target.value)}
                  placeholder="Due (e.g. BY 11:00)"
                  className="h-9 rounded-[var(--radius-lg)] border border-divider bg-bg px-2.5 text-xs text-fg focus:border-[var(--divider-strong)] focus:outline-none"
                />
              </div>

              <input
                type="text"
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                placeholder="Ticket title"
                className="h-9 rounded-[var(--radius-lg)] border border-divider bg-bg px-3 text-sm text-fg focus:border-[var(--divider-strong)] focus:outline-none"
              />

              <textarea
                rows={2}
                value={editDetail}
                onChange={(e) => setEditDetail(e.target.value)}
                placeholder="Ticket details"
                className="rounded-[var(--radius-lg)] border border-divider bg-bg p-2.5 text-sm text-fg focus:border-[var(--divider-strong)] focus:outline-none"
              />

              <div className="flex items-center justify-between gap-2 pt-1">
                <Button
                  variant={confirmDelete ? "primary" : "tertiary"}
                  size="sm"
                  onBlur={() => setConfirmDelete(false)}
                  onClick={() => {
                    if (!confirmDelete) {
                      setConfirmDelete(true);
                      return;
                    }
                    setConfirmDelete(false);
                    setEditing(false);
                    onDeleteTicket();
                  }}
                >
                  {confirmDelete ? "Confirm delete" : "Delete"}
                </Button>
                <div className="flex items-center gap-1.5">
                  <Button
                    variant="tertiary"
                    size="sm"
                    onClick={() => setEditing(false)}
                  >
                    Cancel
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={!editTitle.trim()}
                    onClick={() => {
                      onEditTicket({
                        title: editTitle.trim(),
                        detail: editDetail.trim(),
                        track: editTrack,
                        team: editTeam,
                        owner: editOwner.trim() || shiftOwnerFor(editTeam, cityName),
                        dueLabel: editDue.trim() || "TODAY",
                      });
                      setEditing(false);
                    }}
                  >
                    Save
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <>
              <p className="text-sm leading-[21px] text-fg-subtle">
                {ticket.detail}
              </p>

              {ticket.adaptedReason ? (
                <div className="rounded-[var(--radius-lg)] bg-brand px-3 py-1.5 text-xs text-[var(--text-on-brand)]">
                  {ticket.adaptedReason}
                </div>
              ) : null}

              {ticket.internalNote ? (
                <div className="rounded-[var(--radius-lg)] bg-bg-secondary px-3 py-2">
                  <span className="font-mono text-label-s uppercase text-fg-muted">
                    INTERNAL ONLY
                  </span>
                  <p className="mt-0.5 text-xs leading-4 text-fg-subtle">
                    {ticket.internalNote}
                  </p>
                </div>
              ) : null}

              <div className="flex items-center justify-between gap-2 flex-wrap">
                <OwnerChip team={ticket.team} name={ticket.owner} />
                <Badge variant="neutral">{ticket.rule}</Badge>
              </div>

              {dispatchApproved ? (
                <div className="flex flex-col gap-2 rounded-[var(--radius-xl)] bg-bg-secondary p-3">
                  <span className="font-mono text-label-s uppercase text-fg-muted">
                    TEAM UPDATE
                  </span>
                  {presets.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {presets.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setReplyText(preset)}
                          className="rounded-[var(--radius-lg)] bg-bg px-2.5 py-1 text-left text-xs text-fg-subtle hover:bg-bg-tint hover:text-fg cursor-pointer"
                        >
                          {preset}
                        </button>
                      ))}
                    </div>
                  ) : null}
                  <div className="flex items-end gap-2">
                    <textarea
                      rows={2}
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                      placeholder="Write update for Guest Communication..."
                      className="flex-1 rounded-[var(--radius-lg)] border border-divider bg-bg p-2 text-sm text-fg placeholder:text-fg-muted focus:border-[var(--divider-strong)] focus:outline-none"
                    />
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={!replyText.trim()}
                      onClick={() => {
                        if (!replyText.trim()) return;
                        onSubmitReply(replyText.trim());
                        setReplyText("");
                      }}
                    >
                      Send to GC
                    </Button>
                  </div>
                </div>
              ) : null}

              <div className="flex items-center justify-between gap-2">
                <Button variant="tertiary" size="sm" onClick={openEditor}>
                  Edit / Move team
                </Button>
                {ticket.status !== "done" ? (
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => onSetStatus("done")}
                  >
                    Mark done
                  </Button>
                ) : (
                  <Button
                    variant="tertiary"
                    size="sm"
                    onClick={() => onSetStatus("in_progress")}
                  >
                    Reopen
                  </Button>
                )}
              </div>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Exact source of a learned note, in its original spelling (not uppercased),
 * e.g. `cleaning_and_repairs #31360996` or a knowledge entry title, plus any
 * related sources. A wording suggestion is shown for operators to adapt by
 * hand; it is never sent to a guest automatically.
 */
function MemorySourceLine({ entry }: { entry: LearnedMemoryEntry }) {
  const related = (entry.relatedSources ?? []).filter(
    (src) => src && src !== entry.sourceCitation
  );
  return (
    <div className="flex flex-col gap-1">
      <p className="flex flex-wrap items-baseline gap-1.5 text-xs leading-4 text-fg-muted">
        <span className="font-mono text-label-s uppercase">SOURCE</span>
        <span className="break-all text-fg-subtle">
          {entry.sourceCitation || "No source"}
        </span>
      </p>
      {related.length > 0 ? (
        <p className="flex flex-wrap items-baseline gap-1.5 text-xs leading-4 text-fg-muted">
          <span className="font-mono text-label-s uppercase">ALSO SEE</span>
          <span className="break-all text-fg-subtle">{related.join("; ")}</span>
        </p>
      ) : null}
      {entry.operatorSuggestion ? (
        <p className="flex flex-wrap items-baseline gap-1.5 text-xs leading-4 text-fg-muted">
          <span className="font-mono text-label-s uppercase">PAST WORDING</span>
          <span className="text-fg-subtle">{entry.operatorSuggestion}</span>
        </p>
      ) : null}
    </div>
  );
}

function PendingGuestDraftItem({
  draft,
  canApprove,
  dispatchApproved,
  onApprove,
  onDismiss,
}: {
  draft: LivePendingGuestDraft;
  canApprove: boolean;
  /**
   * A guest update is only sent after "Approve & dispatch all": until then no
   * team has started, so the update could promise work that is not happening.
   * The direct reply box stays open for anything the guest needs now.
   */
  dispatchApproved: boolean;
  onApprove: (text: string) => void;
  onDismiss: () => void;
}) {
  const authorTeam =
    draft.authorTeam ?? teamForPerson(draft.author) ?? draft.department;
  const ticketTeamDiffers = draft.department !== authorTeam;
  const [text, setText] = useState(draft.guestMessageDraft);
  const [confirmDismiss, setConfirmDismiss] = useState(false);

  useEffect(() => {
    if (!confirmDismiss) return;
    const t = setTimeout(() => setConfirmDismiss(false), 4000);
    return () => clearTimeout(t);
  }, [confirmDismiss]);

  return (
    <div className="flex flex-col gap-2 rounded-[var(--radius-xl)] border border-[var(--divider-medium)] bg-bg p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <Badge variant="brand">DRAFT · {teamInitials(authorTeam)}</Badge>
          {ticketTeamDiffers ? (
            <span
              className="font-mono text-label-s uppercase text-fg-muted"
              title={`Ticket of ${draft.department}, written by ${authorTeam}`}
            >
              {teamInitials(draft.department)} TICKET
            </span>
          ) : null}
        </div>
        <span className="font-mono text-label-s uppercase text-fg-muted tabular-nums">
          {draft.createdAt}
        </span>
      </div>
      {draft.internalReply ? (
        <div className="rounded-[var(--radius-lg)] bg-bg-secondary px-2.5 py-1.5">
          <span className="block font-mono text-label-s uppercase text-fg-muted">
            INTERNAL NOTE · {draft.author}
          </span>
          <p className="mt-0.5 text-xs leading-4 text-fg-subtle">
            {draft.internalReply}
          </p>
        </div>
      ) : null}
      <textarea
        rows={3}
        value={text}
        disabled={!canApprove}
        onChange={(e) => setText(e.target.value)}
        className="w-full rounded-[var(--radius-lg)] border border-divider bg-bg-secondary p-2 text-xs leading-5 text-fg focus:border-[var(--divider-strong)] focus:bg-bg focus:outline-none disabled:opacity-60"
      />
      {canApprove && !dispatchApproved ? (
        <p className="text-xs leading-4 text-fg-muted">
          Sent after Approve &amp; dispatch all, so the update matches work the
          teams have started. For anything urgent, reply directly below.
        </p>
      ) : null}
      <div className="flex items-center justify-end gap-1.5">
        {canApprove ? (
          <>
            <Button
              variant={confirmDismiss ? "primary" : "tertiary"}
              size="sm"
              onBlur={() => setConfirmDismiss(false)}
              onClick={() => {
                if (!confirmDismiss) {
                  setConfirmDismiss(true);
                  return;
                }
                setConfirmDismiss(false);
                onDismiss();
              }}
            >
              {confirmDismiss ? "Confirm dismiss" : "Dismiss"}
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={!text.trim() || !dispatchApproved}
              title={
                dispatchApproved
                  ? undefined
                  : "Approve & dispatch all first"
              }
              onClick={() => onApprove(text)}
            >
              {dispatchApproved ? "Approve & send" : "Dispatch first"}
            </Button>
          </>
        ) : (
          <span className="font-mono text-label-s uppercase text-fg-muted">
            GC APPROVAL NEEDED
          </span>
        )}
      </div>
    </div>
  );
}

export interface CompanyInboxWorkspaceProps {
  initialSessionId?: string;
  /**
   * Only passed in development without ARBIO_OPERATOR_TOKEN. With a
   * configured secret the HttpOnly session cookie authorizes every request,
   * so no token is handed to the page.
   */
  operatorToken?: string;
  requiresOperatorUnlock?: boolean;
  /** Production without ARBIO_OPERATOR_TOKEN: access fails closed. */
  operatorAccessUnavailable?: boolean;
}

export function CompanyInboxWorkspace({
  initialSessionId,
  operatorToken: initialOperatorToken,
  requiresOperatorUnlock = false,
  operatorAccessUnavailable = false,
}: CompanyInboxWorkspaceProps = {}) {
  const router = useRouter();
  const [operatorToken, setOperatorToken] = useState<string>(
    initialOperatorToken ?? ""
  );
  const [locked, setLocked] = useState<boolean>(
    operatorAccessUnavailable || (requiresOperatorUnlock && !initialOperatorToken)
  );
  const [unlockInput, setUnlockInput] = useState("");
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [allCases, setAllCases] = useState<LiveCaseState[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(
    initialSessionId ?? null
  );
  const [roleView, setRoleView] = useState<RoleView>("Guest Communication");
  const roleViewRef = useRef<RoleView>("Guest Communication");
  roleViewRef.current = roleView;
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [fullTicketOpen, setFullTicketOpen] = useState(false);

  // Restore saved role & persisted chat collapse preferences from localStorage on reload.
  // Chat history starts collapsed by default so the main case plan has full width.
  const [chatOpen, setChatOpen] = useState(false);
  const [operatorCardCollapsed, setOperatorCardCollapsed] = useState(false);
  const [debugToolsOpen, setDebugToolsOpen] = useState(false);
  const [showCaseEvents, setShowCaseEvents] = useState(false);
  const [refineOpen, setRefineOpen] = useState(false);

  useEffect(() => {
    try {
      const savedRole = window.localStorage.getItem("arbio:company:role");
      if (savedRole && ROLES.some((r) => r.id === savedRole)) {
        setRoleView(savedRole as RoleView);
      }
      const savedChatOpen = window.localStorage.getItem(
        "arbio:company:chat-open"
      );
      if (savedChatOpen === "true") {
        setChatOpen(true);
      }
      const savedCardCollapsed = window.localStorage.getItem(
        "arbio:company:status-card-collapsed"
      );
      if (savedCardCollapsed === "true") {
        setOperatorCardCollapsed(true);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const handleToggleChatOpen = () => {
    setChatOpen((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem("arbio:company:chat-open", String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const handleToggleOperatorCardCollapsed = () => {
    setOperatorCardCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(
          "arbio:company:status-card-collapsed",
          String(next)
        );
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const handleRoleChange = (nextRole: RoleView) => {
    setRoleView(nextRole);
    roleViewRef.current = nextRole;
    setAccountMenuOpen(false);
    setFullTicketOpen(false);
    if (rolePopoverRef.current?.matches(":popover-open")) {
      rolePopoverRef.current.hidePopover();
    }
    try {
      window.localStorage.setItem("arbio:company:role", nextRole);
    } catch {
      // ignore storage errors
    }

    // If the currently open case has no task for the newly selected department,
    // switch to that department's top order or clear selection so the sidebar
    // and main view always stay in sync.
    const current = selectedSessionIdRef.current
      ? allCases.find(
          (c) =>
            c.sessionId === selectedSessionIdRef.current ||
            c.id === selectedSessionIdRef.current
        )
      : null;
    if (current && !departmentHasTask(current, nextRole)) {
      const next = topPriorityCaseForRole(allCases, nextRole);
      if (next) {
        selectedSessionIdRef.current = next.sessionId;
        setSelectedSessionId(next.sessionId);
        router.replace(`/company/${encodeURIComponent(next.sessionId)}`, {
          scroll: false,
        });
      } else {
        selectedSessionIdRef.current = null;
        setSelectedSessionId(null);
        router.replace("/company", { scroll: false });
      }
    }
  };

  const handleSelectCase = (sessionId: string) => {
    autoSelectAllowedRef.current = false;
    setListNotice(null);
    clearResetMarker();
    selectedSessionIdRef.current = sessionId;
    setSelectedSessionId(sessionId);
    router.replace(`/company/${encodeURIComponent(sessionId)}`, {
      scroll: false,
    });
  };
  const [busy, setBusy] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [feedback, setFeedback] = useState<{
    tone: "info" | "warning";
    message: string;
  } | null>(null);
  // True once the first operator payload arrived, so "case not in the
  // inbox" is never shown before the list loaded.
  const [casesLoaded, setCasesLoaded] = useState(false);
  // Bare /company only: the first payload may open the top-priority case.
  // After that (and always with a deep link) the selection only changes when
  // the operator picks a case: a vanished case is never replaced silently by
  // a case of another guest.
  // A reset marker from the previous instance (RESET CASE, then remount on
  // /company) also turns auto-select off.
  const autoSelectAllowedRef = useRef<boolean | null>(null);
  if (autoSelectAllowedRef.current === null) {
    autoSelectAllowedRef.current = !initialSessionId && !readResetMarker();
  }
  // Calm notice in the case list area after a reset; stays until dismissed
  // or until the operator opens a case.
  const [listNotice, setListNotice] = useState<string | null>(null);
  useEffect(() => {
    const marker = readResetMarker();
    if (!marker) return;
    autoSelectAllowedRef.current = false;
    setListNotice(`${marker.caseLabel} reset. Pick the next case from the list.`);
    clearResetMarker();
  }, []);
  const [caseNotice, setCaseNotice] = useState<{
    label: string;
    text: string;
  } | null>(null);
  const [confirmResetCase, setConfirmResetCase] = useState(false);
  // Data-backed timeline events (data/situations.json) for the selected case,
  // as listed by /api/live-cases. Applying one updates status, due label and
  // notes of existing tickets; guest text only ever arrives as a draft.
  // Stored with the session they belong to, so they render with the first
  // payload for that case and never leak into another case.
  const [eventsForCase, setEventsForCase] = useState<{
    sessionId: string;
    events: CaseEventOption[];
    /** Cross-checks over data/ for the unit of the case (lib/data-signals.ts). */
    signals?: AttentionItem[];
  } | null>(null);
  // Full record of the selected case (GET ?sessionId= / action responses).
  // The cases list may omit heavy fields such as photo data, so guest photos
  // are only read from this record.
  const [selectedLiveCase, setSelectedLiveCase] =
    useState<LiveCaseState | null>(null);
  const selectedSessionIdRef = useRef<string | null>(initialSessionId ?? null);
  selectedSessionIdRef.current = selectedSessionId;
  const [lightboxImage, setLightboxImage] = useState<string | null>(null);
  const [directChatInput, setDirectChatInput] = useState("");
  const directInputRef = useRef<HTMLTextAreaElement | null>(null);
  const [refinePrompt, setRefinePrompt] = useState("");
  const [refining, setRefining] = useState(false);
  const [proposal, setProposal] = useState<{
    changeSummary: string;
    proposedTickets: ParallelTicket[];
  } | null>(null);
  // Operator-requested web search (lib/tavily-search via /api/live-cases/refine).
  // Unverified web content: shown here only, never merged into tickets or sent
  // to a guest.
  const [webSearchResult, setWebSearchResult] = useState<{
    used: boolean;
    query: string;
    answer?: string;
    snippets: Array<{ title: string; url: string; content: string }>;
    label?: string;
  } | null>(null);
  const [addingTicket, setAddingTicket] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newDetail, setNewDetail] = useState("");
  const [newTrack, setNewTrack] = useState<TicketTrack>("bridge");
  const [newTeam, setNewTeam] = useState<ArbioTeam>("Property Management");
  const [newDue, setNewDue] = useState("TODAY");
  const [learnedEntries, setLearnedEntries] = useState<LearnedMemoryEntry[]>([]);
  const [memoryDrawerOpen, setMemoryDrawerOpen] = useState(false);
  const [memoryFilterUnitOnly, setMemoryFilterUnitOnly] = useState(true);
  const [confirmClearMemory, setConfirmClearMemory] = useState(false);
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [editRuleTitle, setEditRuleTitle] = useState("");
  const [editRuleSummary, setEditRuleSummary] = useState("");
  const [addingRule, setAddingRule] = useState(false);
  const [ruleScope, setRuleScope] = useState<"unit" | "building" | "equipment">("building");
  const [ruleTitle, setRuleTitle] = useState("");
  const [ruleSummary, setRuleSummary] = useState("");
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const rolePopoverId = useId();
  const roleTriggerRef = useRef<HTMLButtonElement | null>(null);
  const rolePopoverRef = useRef<HTMLDivElement | null>(null);
  const chatBottomRef = useRef<HTMLDivElement | null>(null);
  const lightboxCloseRef = useRef<HTMLButtonElement | null>(null);

  const updateRolePopoverFallbackPosition = useCallback(() => {
    if (
      typeof CSS !== "undefined" &&
      CSS.supports("position-area: block-end")
    ) {
      return;
    }
    const trigger = roleTriggerRef.current;
    const panel = rolePopoverRef.current;
    if (!trigger || !panel) return;
    const rect = trigger.getBoundingClientRect();
    const panelWidth = panel.offsetWidth || 240;
    const panelHeight = panel.offsetHeight || 260;
    const gap = 8;
    const left = Math.max(
      gap,
      Math.min(rect.right - panelWidth, window.innerWidth - panelWidth - gap)
    );
    const fitsBelow =
      rect.bottom + gap + panelHeight <= window.innerHeight - gap;
    const top = fitsBelow
      ? rect.bottom + gap
      : Math.max(gap, rect.top - gap - panelHeight);
    panel.style.setProperty("--popover-top", `${top}px`);
    panel.style.setProperty("--popover-left", `${left}px`);
  }, []);

  const operatorHeaders = useMemo(
    () =>
      operatorToken
        ? ({ "x-arbio-operator-token": operatorToken } as Record<string, string>)
        : ({} as Record<string, string>),
    [operatorToken]
  );

  const fetchLearning = useCallback(async (unitFilter?: string) => {
    if (locked) return;
    try {
      const qs = unitFilter
        ? `?unitName=${encodeURIComponent(unitFilter)}`
        : "";
      const res = await fetch(`/api/learning${qs}`, {
        cache: "no-store",
        headers: operatorHeaders,
      });
      if (!res.ok) return;
      const data = (await res.json()) as { entries?: LearnedMemoryEntry[] };
      setLearnedEntries(data.entries ?? []);
    } catch {
      // ignore transient errors
    }
  }, [locked, operatorHeaders]);

  async function postLearningAction(
    payload: Record<string, unknown>,
    notice?: string
  ) {
    setBusy(true);
    try {
      const res = await fetch("/api/learning", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...operatorHeaders,
        },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        await fetchLearning(
          memoryFilterUnitOnly && activeCase ? activeCase.unitName : undefined
        );
        if (notice) {
          setFeedback({ tone: "info", message: notice });
        }
      }
    } finally {
      setBusy(false);
    }
  }

  const pollSeqRef = useRef(0);
  const mutationVersionRef = useRef(0);
  const inFlightMutationsRef = useRef(0);
  const pollAbortRef = useRef<AbortController | null>(null);

  const fetchCases = useCallback(async () => {
    if (locked || inFlightMutationsRef.current > 0) return;
    pollAbortRef.current?.abort();
    const controller = new AbortController();
    pollAbortRef.current = controller;
    const seq = ++pollSeqRef.current;
    const versionAtStart = mutationVersionRef.current;
    try {
      const selected = selectedSessionIdRef.current;
      const res = await fetch(
        selected
          ? `/api/live-cases?scope=operator&sessionId=${encodeURIComponent(selected)}`
          : "/api/live-cases?scope=operator",
        {
          cache: "no-store",
          headers: operatorHeaders,
          signal: controller.signal,
        }
      );
      if (!res.ok) return;
      const data = (await res.json()) as {
        cases?: LiveCaseState[];
        liveCase?: LiveCaseState | null;
        availableEvents?: CaseEventOption[];
        dataSignals?: AttentionItem[];
      };
      // Drop stale poll responses if a newer poll started or a mutation
      // ran while this request was in flight.
      if (
        seq !== pollSeqRef.current ||
        versionAtStart !== mutationVersionRef.current ||
        inFlightMutationsRef.current > 0
      ) {
        return;
      }
      const list = data.cases ?? [];
      setAllCases(list);
      setCasesLoaded(true);
      // Without a selection the server answers with its most recent case;
      // keep its record and events keyed by session, they are used only if
      // that case is (or becomes) the open one.
      if (data.liveCase && (!selected || data.liveCase.sessionId === selected)) {
        setEventsForCase({
          sessionId: data.liveCase.sessionId,
          events: data.availableEvents ?? [],
          signals: data.dataSignals ?? [],
        });
        setSelectedLiveCase(data.liveCase);
      }
      if (
        !selected &&
        autoSelectAllowedRef.current === true &&
        list.length > 0 &&
        !readResetMarker()
      ) {
        autoSelectAllowedRef.current = false;
        const top = topPriorityCaseForRole(list, roleViewRef.current);
        if (top) {
          selectedSessionIdRef.current = top.sessionId;
          setSelectedSessionId(top.sessionId);
        }
      }
    } catch {
      // ignore aborted or transient errors
    }
  }, [locked, operatorHeaders]);

  useEffect(() => {
    void fetchCases();
    const interval = setInterval(() => void fetchCases(), 2000);
    return () => {
      clearInterval(interval);
      pollAbortRef.current?.abort();
    };
  }, [fetchCases]);

  // Load the full record and its case events as soon as a case is opened,
  // instead of waiting for the next poll.
  useEffect(() => {
    if (selectedSessionId) void fetchCases();
  }, [selectedSessionId, fetchCases]);

  useEffect(() => {
    if (!accountMenuOpen) return;
    window.addEventListener("resize", updateRolePopoverFallbackPosition);
    return () => {
      window.removeEventListener("resize", updateRolePopoverFallbackPosition);
    };
  }, [accountMenuOpen, updateRolePopoverFallbackPosition]);

  useEffect(() => {
    if (!lightboxImage) return;
    lightboxCloseRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setLightboxImage(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lightboxImage]);

  useEffect(() => {
    if (!confirmClearAll) return;
    const t = setTimeout(() => setConfirmClearAll(false), 4000);
    return () => clearTimeout(t);
  }, [confirmClearAll]);

  useEffect(() => {
    if (!confirmResetCase) return;
    const t = setTimeout(() => setConfirmResetCase(false), 4000);
    return () => clearTimeout(t);
  }, [confirmResetCase]);

  useEffect(() => {
    if (!confirmClearMemory) return;
    const t = setTimeout(() => setConfirmClearMemory(false), 4000);
    return () => clearTimeout(t);
  }, [confirmClearMemory]);

  useEffect(() => {
    if (!feedback || feedback.tone !== "info") return;
    const t = setTimeout(() => setFeedback(null), 3500);
    return () => clearTimeout(t);
  }, [feedback]);

  /** Applies an operator payload (cases list, full case, its events). */
  function applyOperatorPayload(data: {
    cases?: LiveCaseState[];
    liveCase?: LiveCaseState | null;
    availableEvents?: CaseEventOption[];
    dataSignals?: AttentionItem[];
  }) {
    if (data.cases) {
      setAllCases(data.cases);
    }
    if (
      data.liveCase &&
      data.liveCase.sessionId === selectedSessionIdRef.current
    ) {
      setSelectedLiveCase(data.liveCase);
      if (data.availableEvents) {
        setEventsForCase({
          sessionId: data.liveCase.sessionId,
          events: data.availableEvents,
          signals: data.dataSignals ?? [],
        });
      }
    }
  }

  async function postAction(
    payload: Record<string, unknown>,
    successMessage?: string
  ): Promise<boolean> {
    inFlightMutationsRef.current += 1;
    mutationVersionRef.current += 1;
    pollAbortRef.current?.abort();
    setBusy(true);
    try {
      const res = await fetch("/api/live-cases", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...operatorHeaders,
        },
        body: JSON.stringify(payload),
      });
      let data: {
        error?: string;
        cases?: LiveCaseState[];
        liveCase?: LiveCaseState | null;
        availableEvents?: CaseEventOption[];
        dataSignals?: AttentionItem[];
      } = {};
      try {
        data = (await res.json()) as typeof data;
      } catch {
        data = {};
      }
      if (!res.ok) {
        // 400/404/409 carry a short reason (for example an event that needs
        // an earlier one) and often the current case: show both calmly.
        applyOperatorPayload(data);
        const reason =
          typeof data.error === "string" && data.error.trim()
            ? data.error.trim()
            : "Action could not be saved. Please try again.";
        if (payload.action === "apply_event") {
          setCaseNotice({ label: "EVENT NOT APPLIED", text: reason });
        } else {
          setFeedback({ tone: "warning", message: reason });
        }
        return false;
      }
      applyOperatorPayload(data);
      if (successMessage) {
        setFeedback({ tone: "info", message: successMessage });
      }
      return true;
    } catch {
      setFeedback({
        tone: "warning",
        message: "Connection failed. Please try again.",
      });
      return false;
    } finally {
      inFlightMutationsRef.current = Math.max(0, inFlightMutationsRef.current - 1);
      mutationVersionRef.current += 1;
      setBusy(false);
    }
  }

  // Filter cases by search query before categorizing
  const filteredCases = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return allCases;
    return allCases.filter((c) => {
      const latest = c.messages.slice(-1)[0]?.text ?? "";
      return (
        c.id.toLowerCase().includes(q) ||
        c.sessionId.toLowerCase().includes(q) ||
        c.unitName.toLowerCase().includes(q) ||
        c.guestName.toLowerCase().includes(q) ||
        c.patternLabel.toLowerCase().includes(q) ||
        c.severity.toLowerCase().includes(q) ||
        latest.toLowerCase().includes(q)
      );
    });
  }, [allCases, searchQuery]);

  // Categorize & sort by role: specialist departments only see cases where
  // they actually have a dispatched/resolved task.
  const categorized = useMemo(
    () => categorizeCasesForRole(filteredCases, roleView),
    [filteredCases, roleView]
  );

  const isSpecialist = isSpecialistRole(roleView);

  // Only the case the operator selected, and only if it belongs to the active
  // department's queue. No fallback to another case: if the selected session
  // was reset or cleared, the inbox shows the list and an empty state.
  const rawActiveCase =
    (selectedSessionId
      ? allCases.find(
          (c) => c.sessionId === selectedSessionId || c.id === selectedSessionId
        )
      : undefined) ?? null;
  const activeCase =
    rawActiveCase && departmentHasTask(rawActiveCase, roleView)
      ? rawActiveCase
      : null;
  const selectedCaseMissing =
    casesLoaded && Boolean(selectedSessionId) && !rawActiveCase;

  const availableEvents: CaseEventOption[] =
    activeCase && eventsForCase?.sessionId === activeCase.sessionId
      ? eventsForCase.events
      : [];
  const activeDataSignals: AttentionItem[] =
    activeCase && eventsForCase?.sessionId === activeCase.sessionId
      ? (eventsForCase.signals ?? [])
      : [];

  // Reset case-scoped draft/proposal inputs whenever switching cases to prevent cross-case overwrites
  const activeCaseId = activeCase?.id ?? null;
  useEffect(() => {
    setProposal(null);
    setWebSearchResult(null);
    setRefinePrompt("");
    setAddingTicket(false);
    setNewTitle("");
    setNewDetail("");
    setDirectChatInput("");
    setCaseNotice(null);
  }, [activeCaseId]);

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const activeUnitFilter =
    memoryFilterUnitOnly && activeCase ? activeCase.unitName : undefined;

  useEffect(() => {
    void fetchLearning(activeUnitFilter);
    const interval = setInterval(() => void fetchLearning(activeUnitFilter), 3000);
    return () => clearInterval(interval);
  }, [fetchLearning, activeUnitFilter]);
  // Chat history with photos: from the full selected record when it matches
  // the open case, otherwise the list entry (which may carry no photo data).
  const activeChatMessages =
    activeCase && selectedLiveCase?.sessionId === activeCase.sessionId
      ? selectedLiveCase.messages
      : (activeCase?.messages ?? []);
  const activeMsgCount = activeCase?.messages.length ?? 0;
  useEffect(() => {
    chatBottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [activeCaseId, activeMsgCount]);

  const activeRoleMeta =
    ROLES.find((r) => r.id === roleView) ?? ROLES[0];

  const canSendToGuest =
    roleView === "Guest Communication" || roleView === "All Roles";

  const isFilteredByRole = !canSendToGuest;

  const visibleTickets = activeCase
    ? canSendToGuest
      ? activeCase.tickets
      : activeCase.tickets.filter((t) => t.team === roleView)
    : [];

  const activeGuestView = useMemo(() => {
    if (!activeCase || (!activeCase.handover && !activeCase.planActivated)) {
      return null;
    }
    return toGuestStatusView(
      {
        createdAt: activeCase.createdAt,
        causeFoundAt: activeCase.causeFoundAt,
        dispatchedAt: activeCase.dispatchedAt,
        repairedAt: activeCase.repairedAt,
        guestConfirmedAt: activeCase.guestConfirmedAt,
        lastGuestUpdateAt: activeCase.lastGuestUpdateAt,
        updateIntervalMin: activeCase.updateIntervalMin,
        dispatchApproved: activeCase.dispatchApproved,
        patternId: activeCase.patternId,
        patternLabel: activeCase.patternLabel,
        tickets: activeCase.tickets,
        outcomeHeadline: activeCase.outcomeHeadline,
        customSubline: activeCase.customSubline,
        customRightNow: activeCase.customRightNow,
      },
      nowMs
    );
  }, [activeCase, nowMs]);

  async function handleRefineSubmit(withWebSearch = false) {
    if (!activeCase || !refinePrompt.trim() || refining) return;
    setRefining(true);
    setFeedback(null);
    if (withWebSearch) setWebSearchResult(null);
    try {
      const baseTickets = proposal?.proposedTickets ?? activeCase.tickets;
      const res = await fetch("/api/live-cases/refine", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...operatorHeaders,
        },
        body: JSON.stringify({
          instruction: refinePrompt.trim(),
          currentTickets: baseTickets,
          caseSummary: `${activeCase.id} · ${activeCase.unitName} · ${activeCase.patternLabel}`,
          unitName: activeCase.unitName,
          // Explicit operator action only. The query is built server-side from
          // the operator's instruction and scrubbed of personal data.
          ...(withWebSearch ? { webSearch: true } : {}),
        }),
      });
      if (!res.ok) {
        setFeedback({
          tone: "warning",
          message: "Could not refine the plan. Please try again.",
        });
        return;
      }
      const data = (await res.json()) as {
        changeSummary: string;
        proposedTickets: ParallelTicket[];
        webSearch?: {
          used: boolean;
          query: string;
          answer?: string;
          snippets: Array<{ title: string; url: string; content: string }>;
          label?: string;
        };
      };
      setProposal({
        changeSummary: data.changeSummary,
        proposedTickets: data.proposedTickets,
      });
      if (withWebSearch) {
        setWebSearchResult(
          data.webSearch ?? { used: false, query: "", snippets: [] }
        );
      }
      setRefinePrompt("");
    } catch {
      setFeedback({
        tone: "warning",
        message: "Refine request failed. Please try again.",
      });
    } finally {
      setRefining(false);
    }
  }

  /**
   * Guarded reset of the open case: sends the version this view last saw. If
   * the guest or another tab changed the case since, the server answers 409;
   * nothing is reset, a calm notice explains it, and the latest version is
   * loaded.
   */
  async function handleResetCase() {
    if (!activeCase) return;
    const resetLabel = activeCase.id;
    inFlightMutationsRef.current += 1;
    mutationVersionRef.current += 1;
    pollAbortRef.current?.abort();
    let released = false;
    const releaseMutation = () => {
      if (released) return;
      released = true;
      inFlightMutationsRef.current = Math.max(0, inFlightMutationsRef.current - 1);
      mutationVersionRef.current += 1;
    };
    setBusy(true);
    setCaseNotice(null);
    try {
      const res = await fetch("/api/live-cases", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...operatorHeaders,
        },
        body: JSON.stringify({
          action: "reset",
          sessionId: activeCase.sessionId,
          ifUpdatedAt: activeCase.updatedAt,
        }),
      });
      if (res.status === 409) {
        setCaseNotice({
          label: "CASE CHANGED",
          text: "The case changed since you loaded it. The latest version is shown now. Reset again if you still want to clear it.",
        });
        releaseMutation();
        await fetchCases();
        return;
      }
      if (!res.ok) {
        setCaseNotice({
          label: "RESET FAILED",
          text: "The reset did not go through. Please try again.",
        });
        return;
      }
      const data = (await res.json()) as { cases?: LiveCaseState[] };
      // The reset case is gone. Close it and show the list: never open
      // a case of another guest in its place.
      autoSelectAllowedRef.current = false;
      selectedSessionIdRef.current = null;
      setSelectedSessionId(null);
      setSelectedLiveCase(null);
      setEventsForCase(null);
      // /company is another route: the inbox mounts again there and reads
      // this marker, so it neither opens another case nor loses the notice.
      writeResetMarker(resetLabel);
      setListNotice(`${resetLabel} reset. Pick the next case from the list.`);
      router.replace("/company", { scroll: false });
      if (data.cases) {
        setAllCases(data.cases);
      } else {
        releaseMutation();
        await fetchCases();
      }
    } catch {
      setCaseNotice({
        label: "RESET FAILED",
        text: "The reset did not go through. Please try again.",
      });
    } finally {
      releaseMutation();
      setBusy(false);
    }
  }

  async function handleDirectSend() {
    if (!activeCase || !directChatInput.trim() || !canSendToGuest) return;
    const text = directChatInput.trim();
    const ok = await postAction(
      {
        action: "send_team_message",
        caseKey: activeCase.sessionId,
        text,
      },
      "Message sent to guest."
    );
    if (ok) {
      setDirectChatInput("");
    }
  }

  async function handleOperatorUnlock() {
    if (!unlockInput.trim()) return;
    setBusy(true);
    setUnlockError(null);
    try {
      const res = await fetch("/api/operator-session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ secret: unlockInput.trim() }),
      });
      if (!res.ok) {
        setUnlockError(
          res.status === 503
            ? "Operator access is not configured on this server."
            : res.status === 429
              ? "Too many attempts. Please wait a moment and try again."
              : "Invalid operator token."
        );
        return;
      }
      setUnlockInput("");
      setLocked(false);
    } catch {
      setUnlockError("Could not verify operator token.");
    } finally {
      setBusy(false);
    }
  }

  if (locked && operatorAccessUnavailable) {
    return (
      <div className="flex min-h-screen w-full items-center justify-center bg-bg p-8 text-fg">
        <Card surface="secondary" density="default" className="flex w-full max-w-md flex-col gap-3">
          <span className="font-mono text-label-s uppercase text-fg-muted">
            OPERATOR ACCESS
          </span>
          <h1 className="font-display text-h3 font-normal text-fg">
            Operator access is not configured
          </h1>
          <p className="text-sm leading-[21px] text-fg-subtle">
            Set ARBIO_OPERATOR_TOKEN on the server to open the live inbox. The
            predefined cases stay available.
          </p>
          <div className="flex justify-end">
            <Link href="/company?case=S01">
              <Button variant="tertiary" size="sm">
                Open predefined cases
              </Button>
            </Link>
          </div>
        </Card>
      </div>
    );
  }

  if (locked) {
    return (
      <div className="flex min-h-screen w-full items-center justify-center bg-bg p-8 text-fg">
        <Card surface="secondary" density="default" className="flex w-full max-w-md flex-col gap-3">
          <span className="font-mono text-label-s uppercase text-fg-muted">
            OPERATOR ACCESS
          </span>
          <h1 className="font-display text-h3 font-normal text-fg">
            Enter operator token
          </h1>
          <input
            type="password"
            value={unlockInput}
            onChange={(e) => setUnlockInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void handleOperatorUnlock();
              }
            }}
            placeholder="ARBIO_OPERATOR_TOKEN"
            className="h-10 rounded-[var(--radius-lg)] border border-divider bg-bg px-3 text-sm text-fg focus:border-[var(--divider-strong)] focus:outline-none"
          />
          {unlockError ? (
            <p className="text-xs text-[var(--status-high-fg)]">{unlockError}</p>
          ) : null}
          <div className="flex justify-end">
            <Button
              variant="highlight"
              size="sm"
              disabled={!unlockInput.trim() || busy}
              onClick={() => void handleOperatorUnlock()}
            >
              Unlock workspace
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen xl:h-screen xl:overflow-hidden w-full bg-bg text-fg">
      {/* LEFT SIDEBAR: ACCOUNT ROLE DROPDOWN + COLLAPSIBLE INBOX CATEGORIES */}
      <aside className="flex w-[280px] shrink-0 flex-col justify-between border-r border-divider bg-bg-secondary/60 px-3.5 py-4 xl:h-full min-h-0">
        <div className="flex flex-1 flex-col gap-3 min-h-0">
          {/* Top-left: Arbio Logo + Account Icon Dropdown for Role Switching */}
          <div className="flex items-center justify-between gap-2 px-1">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/arbio-logo.svg" alt="Arbio" className="h-5 w-auto" />

            <div className="relative">
              <button
                ref={roleTriggerRef}
                type="button"
                popoverTarget={rolePopoverId}
                aria-expanded={accountMenuOpen}
                aria-label="Switch role"
                title={`Role: ${roleView}`}
                className="flex h-9 items-center gap-2 rounded-[var(--radius-pill)] border border-divider bg-bg px-2 pr-2.5 transition-colors hover:bg-bg-tint cursor-pointer"
              >
                <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-inverse font-mono text-label-s text-fg-inverse">
                  {activeRoleMeta.initials}
                </span>
                <svg
                  width="10"
                  height="10"
                  viewBox="0 0 10 10"
                  fill="none"
                  aria-hidden="true"
                  className={`text-fg-muted transition-transform duration-[var(--duration)] ${accountMenuOpen ? "rotate-180" : ""}`}
                >
                  <path
                    d="M2.5 3.75L5 6.25L7.5 3.75"
                    stroke="currentColor"
                    strokeWidth="1.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>

              <div
                ref={rolePopoverRef}
                id={rolePopoverId}
                popover="auto"
                role="group"
                aria-label="Switch role"
                onToggle={(e) => {
                  const isOpen = e.newState === "open";
                  setAccountMenuOpen(isOpen);
                  if (isOpen) {
                    updateRolePopoverFallbackPosition();
                  }
                }}
                className="anchored-role-popover w-60 rounded-[var(--radius-xl)] border border-divider bg-bg p-1.5 text-fg"
              >
                <div className="px-2.5 py-1.5 font-mono text-label-s uppercase text-fg-muted">
                  SWITCH ROLE
                </div>
                {ROLES.map((r) => {
                  const selected = r.id === roleView;
                  return (
                    <button
                      key={r.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => handleRoleChange(r.id)}
                      className={[
                        "flex w-full items-center gap-2.5 rounded-[var(--radius-lg)] px-2.5 py-2 text-left transition-colors cursor-pointer",
                        selected
                          ? "bg-bg-secondary text-fg"
                          : "text-fg-subtle hover:bg-bg-tint hover:text-fg",
                      ].join(" ")}
                    >
                      <span
                        className={[
                          "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full font-mono text-label-s",
                          selected
                            ? "bg-brand text-[var(--text-on-brand)]"
                            : "bg-bg-soft text-fg-subtle",
                        ].join(" ")}
                      >
                        {r.initials}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-medium text-fg">
                          {r.id}
                        </p>
                        <p className="truncate text-[11px] text-fg-muted">
                          {r.subtitle}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 px-1">
            <span className="font-mono text-label-s uppercase text-fg-muted">
              {roleView}
            </span>
          </div>

          {/* Inbox Search */}
          <div className="px-0.5">
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter cases..."
              aria-label="Filter cases"
              className="h-9 w-full rounded-[var(--radius-lg)] border border-divider bg-bg px-2.5 text-xs text-fg placeholder:text-fg-muted focus:border-[var(--divider-strong)] focus:outline-none"
            />
          </div>

          {/* Collapsible Categories: specialist departments see only their orders */}
          <div className="flex flex-1 flex-col gap-2.5 overflow-y-auto pr-0.5">
            {isSpecialist ? (
              <>
                <CollapsibleCategory
                  label="Open orders"
                  items={categorized.assigned}
                  selectedId={activeCase?.sessionId ?? null}
                  defaultOpen
                  highlightCount
                  onSelect={handleSelectCase}
                />

                <CollapsibleCategory
                  label="Completed"
                  items={categorized.completed}
                  selectedId={activeCase?.sessionId ?? null}
                  defaultOpen={false}
                  onSelect={handleSelectCase}
                />
              </>
            ) : (
              <>
                <div className="border-b border-divider pb-2">
                  <CollapsibleCategory
                    label="AI Handled"
                    items={categorized.aiHandled}
                    selectedId={activeCase?.sessionId ?? null}
                    defaultOpen={false}
                    onSelect={handleSelectCase}
                  />
                </div>

                <CollapsibleCategory
                  label="Inbox"
                  items={categorized.newCases}
                  selectedId={activeCase?.sessionId ?? null}
                  defaultOpen
                  highlightCount
                  onSelect={handleSelectCase}
                />

                <CollapsibleCategory
                  label="In Progress"
                  items={categorized.inProgress}
                  selectedId={activeCase?.sessionId ?? null}
                  defaultOpen
                  onSelect={handleSelectCase}
                />

                <CollapsibleCategory
                  label="Resolved"
                  items={categorized.resolved}
                  selectedId={activeCase?.sessionId ?? null}
                  defaultOpen={false}
                  onSelect={handleSelectCase}
                />
              </>
            )}
          </div>
        </div>

        {/* Footer Controls */}
        <div className="flex shrink-0 flex-col gap-1.5 border-t border-divider pt-3">
          <button
            type="button"
            onClick={() => setMemoryDrawerOpen((prev) => !prev)}
            className={[
              "flex w-full items-center justify-between rounded-[var(--radius-lg)] border px-3 py-2 font-mono text-label-s uppercase transition-colors cursor-pointer",
              memoryDrawerOpen
                ? "border-[var(--divider-strong)] bg-inverse text-fg-inverse"
                : "border-divider bg-bg text-fg hover:bg-bg-tint",
            ].join(" ")}
          >
            <span>LEARNED MEMORY</span>
            <span
              className={[
                "rounded-[var(--radius-pill)] px-1.5 py-0.5 tabular-nums",
                learnedEntries.some((e) => e.status === "proposed")
                  ? "bg-brand text-[var(--text-on-brand)]"
                  : "opacity-80",
              ].join(" ")}
            >
              {learnedEntries.length}
            </span>
          </button>

          {/* Collapsible Debug Tools: Reset, Clear, Guest Chat, Case Events, Gemini Plan */}
          <button
            type="button"
            onClick={() => setDebugToolsOpen((prev) => !prev)}
            aria-expanded={debugToolsOpen}
            className="flex w-full items-center justify-between rounded-[var(--radius-lg)] px-2.5 py-1.5 font-mono text-label-s uppercase text-fg-muted transition-colors hover:bg-bg-tint hover:text-fg cursor-pointer"
          >
            <span className="flex items-center gap-1.5">
              <svg
                width="10"
                height="10"
                viewBox="0 0 10 10"
                fill="none"
                aria-hidden="true"
                className={`transition-transform duration-[var(--duration)] ${debugToolsOpen ? "rotate-90" : ""}`}
              >
                <path
                  d="M3.25 2L6.75 5L3.25 8"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              <span>DEBUG TOOLS</span>
            </span>
          </button>

          {debugToolsOpen ? (
            <div className="flex flex-col gap-1 rounded-[var(--radius-xl)] border border-divider bg-bg p-1.5">
              {activeCase && canSendToGuest ? (
                <button
                  type="button"
                  disabled={busy}
                  onBlur={() => setConfirmResetCase(false)}
                  onClick={() => {
                    if (!confirmResetCase) {
                      setConfirmResetCase(true);
                      return;
                    }
                    setConfirmResetCase(false);
                    void handleResetCase();
                  }}
                  className={[
                    "flex w-full items-center justify-between rounded-[var(--radius-lg)] px-2.5 py-1.5 font-mono text-label-s uppercase transition-colors cursor-pointer",
                    confirmResetCase
                      ? "bg-inverse text-fg-inverse"
                      : "text-fg-subtle hover:bg-bg-tint hover:text-fg",
                  ].join(" ")}
                >
                  <span>
                    {confirmResetCase ? "CONFIRM RESET" : "RESET CASE"}
                  </span>
                  <span>{activeCase.id}</span>
                </button>
              ) : null}

              {activeCase &&
              activeCase.planActivated &&
              !activeCase.dispatchApproved &&
              activeCase.planSource !== "model" &&
              !isEmergencyCase(activeCase) ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void postAction(
                      { action: "model_plan", caseKey: activeCase.sessionId },
                      "Plan generated with Gemini from HOW_WE_WORK and apartment data."
                    )
                  }
                  className="flex w-full items-center justify-between rounded-[var(--radius-lg)] px-2.5 py-1.5 font-mono text-label-s uppercase text-fg-subtle transition-colors hover:bg-bg-tint hover:text-fg disabled:opacity-50 cursor-pointer"
                >
                  <span>PLAN WITH GEMINI</span>
                  <span>AI</span>
                </button>
              ) : null}

              {activeCase && availableEvents.length > 0 ? (
                <button
                  type="button"
                  onClick={() => setShowCaseEvents((prev) => !prev)}
                  className={[
                    "flex w-full items-center justify-between rounded-[var(--radius-lg)] px-2.5 py-1.5 font-mono text-label-s uppercase transition-colors cursor-pointer",
                    showCaseEvents
                      ? "bg-bg-secondary text-fg"
                      : "text-fg-subtle hover:bg-bg-tint hover:text-fg",
                  ].join(" ")}
                >
                  <span>CASE EVENTS</span>
                  <span>{showCaseEvents ? "ON" : availableEvents.length}</span>
                </button>
              ) : null}

              {allCases.length > 0 ? (
                <button
                  type="button"
                  disabled={busy}
                  onBlur={() => setConfirmClearAll(false)}
                  onClick={() => {
                    if (!confirmClearAll) {
                      setConfirmClearAll(true);
                      return;
                    }
                    setConfirmClearAll(false);
                    void postAction({ action: "reset" }, "All chats cleared.");
                  }}
                  className={[
                    "flex w-full items-center justify-between rounded-[var(--radius-lg)] px-2.5 py-1.5 font-mono text-label-s uppercase transition-colors cursor-pointer",
                    confirmClearAll
                      ? "bg-inverse text-fg-inverse"
                      : "text-fg-subtle hover:bg-bg-tint hover:text-fg",
                  ].join(" ")}
                >
                  <span>
                    {confirmClearAll ? "CONFIRM CLEAR" : "CLEAR CHATS"}
                  </span>
                  <span>{allCases.length}</span>
                </button>
              ) : null}

              <Link
                href={
                  activeCase
                    ? `/guest/${encodeURIComponent(activeCase.sessionId)}`
                    : "/stays"
                }
                className="flex items-center justify-between rounded-[var(--radius-lg)] px-2.5 py-1.5 font-mono text-label-s uppercase text-fg-subtle hover:bg-bg-tint hover:text-fg"
              >
                <span>GUEST CHAT</span>
                <span className="truncate max-w-[100px]">
                  {activeCase ? activeCase.sessionId : "/STAYS"}
                </span>
              </Link>
            </div>
          ) : null}
        </div>
      </aside>

      {/* MAIN AREA: 2-COLUMN OPERATOR ROOM + RIGHT LIVE GUEST CHAT */}
      {!activeCase && !memoryDrawerOpen ? (
        <main className="flex flex-1 flex-col items-center justify-center gap-4 p-8">
          {listNotice ? (
            <div
              role="status"
              aria-live="polite"
              className="flex w-full max-w-lg items-center justify-between gap-2 rounded-[var(--radius-xl)] border border-divider bg-bg-secondary px-3.5 py-2 text-xs text-fg"
            >
              <span>{listNotice}</span>
              <button
                type="button"
                onClick={() => setListNotice(null)}
                className="font-mono text-label-s uppercase opacity-80 hover:opacity-100 cursor-pointer"
              >
                DISMISS
              </button>
            </div>
          ) : null}
          {feedback ? (
            <div
              role="status"
              aria-live="polite"
              className={[
                "flex w-full max-w-lg items-center justify-between gap-2 rounded-[var(--radius-xl)] px-3.5 py-2 text-xs",
                feedback.tone === "warning"
                  ? "bg-[var(--status-high-bg)] text-[var(--status-high-fg)]"
                  : "border border-divider bg-bg-secondary text-fg",
              ].join(" ")}
            >
              <span>{feedback.message}</span>
              <button
                type="button"
                onClick={() => setFeedback(null)}
                className="font-mono text-label-s uppercase opacity-80 hover:opacity-100 cursor-pointer"
              >
                DISMISS
              </button>
            </div>
          ) : null}
          {isSpecialist &&
          categorized.assigned.length === 0 &&
          categorized.completed.length === 0 ? (
            <Card
              surface="secondary"
              density="default"
              className="flex max-w-lg flex-col items-center gap-3 py-12 text-center"
            >
              <span className="font-mono text-label-s uppercase text-fg-muted">
                {activeRoleMeta.id} · {activeRoleMeta.focusLabel}
              </span>
              <h1 className="font-display text-h2 font-normal text-fg">
                {activeRoleMeta.emptyTitle}
              </h1>
              <p className="text-sm leading-[21px] text-fg-subtle">
                {activeRoleMeta.emptyBody}
              </p>
              <span className="font-mono text-label-s uppercase text-fg-muted pt-1">
                {activeRoleMeta.subtitle}
              </span>
            </Card>
          ) : allCases.length > 0 || selectedCaseMissing ? (
            <Card
              surface="secondary"
              density="default"
              className="flex max-w-lg flex-col items-center gap-3 py-12 text-center"
            >
              <span className="font-mono text-label-s uppercase text-fg-muted">
                {selectedCaseMissing ? "CASE CLOSED" : "NO CASE OPEN"}
              </span>
              <h1 className="font-display text-h2 font-normal text-fg">
                {selectedCaseMissing
                  ? "This case is no longer in the inbox"
                  : activeRoleMeta.emptyTitle}
              </h1>
              <p className="text-sm leading-[21px] text-fg-subtle">
                {selectedCaseMissing
                  ? `Session ${selectedSessionId} was reset or cleared. No other case was opened in its place. Pick the next case from the list.`
                  : activeRoleMeta.emptyBody}
              </p>
            </Card>
          ) : (
            <Card
              surface="secondary"
              density="default"
              className="flex w-full max-w-2xl flex-col items-center gap-3 py-12 text-center"
            >
              <h1 className="font-display text-h2 font-normal text-fg">
                Waiting for guest chats
              </h1>
              <p className="max-w-md text-sm leading-[21px] text-fg-subtle">
                Every conversation started in /guest appears here automatically.
                AI-resolved chats stay tucked under AI Handled; escalated cases
                land in Inbox sorted by priority.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
                <Link href="/stays">
                  <Button variant="highlight" size="sm">
                    Open apartments
                  </Button>
                </Link>
                <Link href="/guest?debug=true">
                  <Button variant="tertiary" size="sm">
                    Open /guest?debug=true
                  </Button>
                </Link>
                <Button
                  variant="tertiary"
                  size="sm"
                  onClick={() => {
                    setMemoryFilterUnitOnly(false);
                    setMemoryDrawerOpen(true);
                  }}
                >
                  Learned memory ({learnedEntries.length})
                </Button>
              </div>
            </Card>
          )}
        </main>
      ) : !activeCase && memoryDrawerOpen ? (
        <main className="flex flex-1 flex-col gap-5 overflow-y-auto p-6">
          {feedback ? (
            <div
              role="status"
              aria-live="polite"
              className={[
                "flex items-center justify-between gap-2 rounded-[var(--radius-xl)] px-3.5 py-2 text-xs",
                feedback.tone === "warning"
                  ? "bg-[var(--status-high-bg)] text-[var(--status-high-fg)]"
                  : "border border-divider bg-bg-secondary text-fg",
              ].join(" ")}
            >
              <span>{feedback.message}</span>
              <button
                type="button"
                onClick={() => setFeedback(null)}
                className="font-mono text-label-s uppercase opacity-80 hover:opacity-100 cursor-pointer"
              >
                DISMISS
              </button>
            </div>
          ) : null}

          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div>
              <h1 className="font-display text-h2 font-normal text-fg">
                Learned operational memory
              </h1>
              <p className="text-sm text-fg-subtle">
                Operator notes from past repairs and team decisions, each with
                its source. Proposed notes wait for approval. Notes are never
                sent to guests.
              </p>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              {learnedEntries.length > 0 ? (
                <Button
                  variant={confirmClearMemory ? "primary" : "tertiary"}
                  size="sm"
                  disabled={busy}
                  onBlur={() => setConfirmClearMemory(false)}
                  onClick={() => {
                    if (!confirmClearMemory) {
                      setConfirmClearMemory(true);
                      return;
                    }
                    setConfirmClearMemory(false);
                    setEditingRuleId(null);
                    void postLearningAction(
                      { action: "clear_all" },
                      "All learned notes deleted."
                    );
                  }}
                >
                  {confirmClearMemory ? "Confirm clear all" : "Clear all"}
                </Button>
              ) : (
                <Button
                  variant="tertiary"
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    void postLearningAction(
                      { action: "reset_bootstrap" },
                      "Default seed notes restored."
                    )
                  }
                >
                  Restore defaults
                </Button>
              )}
              <Button
                variant="tertiary"
                size="sm"
                onClick={() => setMemoryDrawerOpen(false)}
              >
                Close memory
              </Button>
            </div>
          </div>

          {learnedEntries.length === 0 ? (
            <Card
              surface="secondary"
              density="default"
              className="flex flex-col items-start gap-2"
            >
              <p className="text-sm font-medium text-fg">
                No learned notes stored
              </p>
              <p className="text-xs leading-5 text-fg-subtle">
                Ticket edits and verified team updates create proposed notes
                for review.
              </p>
            </Card>
          ) : (
            <div className="flex flex-col gap-2.5">
              {learnedEntries.map((entry) => {
                const isEditing = editingRuleId === entry.id;
                return (
                  <Card
                    key={entry.id}
                    surface="secondary"
                    density="compact"
                    accentChanged={entry.status === "proposed"}
                    className="flex flex-col gap-2"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2 flex-wrap">
                        <Badge
                          variant={
                            entry.status === "proposed" ? "brand" : "inverse"
                          }
                        >
                          {entry.status === "proposed"
                            ? "PROPOSED NOTE"
                            : "APPROVED NOTE"}
                        </Badge>
                        <Badge variant="neutral">
                          {entry.scopeType.toUpperCase()} NOTE
                        </Badge>
                        <span className="text-xs text-fg-muted">
                          {entry.scopeLabel}
                        </span>
                      </div>
                      <span className="font-mono text-label-s uppercase tabular-nums text-fg-muted">
                        USED {entry.hitCount}X
                      </span>
                    </div>

                    {isEditing ? (
                      <div className="flex flex-col gap-2 pt-1">
                        <input
                          type="text"
                          value={editRuleTitle}
                          onChange={(e) => setEditRuleTitle(e.target.value)}
                          aria-label="Note title"
                          className="h-9 rounded-[var(--radius-lg)] border border-divider bg-bg px-3 text-sm text-fg focus:border-[var(--divider-strong)] focus:outline-none"
                        />
                        <textarea
                          rows={2}
                          value={editRuleSummary}
                          onChange={(e) => setEditRuleSummary(e.target.value)}
                          aria-label="Note content"
                          className="rounded-[var(--radius-lg)] border border-divider bg-bg p-2.5 text-xs leading-5 text-fg focus:border-[var(--divider-strong)] focus:outline-none"
                        />
                        <div className="flex items-center justify-end gap-1.5">
                          <Button
                            variant="tertiary"
                            size="sm"
                            onClick={() => setEditingRuleId(null)}
                          >
                            Cancel
                          </Button>
                          <Button
                            variant="primary"
                            size="sm"
                            disabled={
                              busy ||
                              !editRuleTitle.trim() ||
                              !editRuleSummary.trim()
                            }
                            onClick={() => {
                              void postLearningAction(
                                {
                                  action: "update_entry",
                                  entryId: entry.id,
                                  title: editRuleTitle.trim(),
                                  summary: editRuleSummary.trim(),
                                },
                                "Note updated and moved back to review."
                              );
                              setEditingRuleId(null);
                            }}
                          >
                            Save
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <p className="text-sm font-medium text-fg">
                          {entry.title}
                        </p>
                        <p className="text-xs leading-5 text-fg-subtle">
                          {entry.summary}
                        </p>
                        <MemorySourceLine entry={entry} />
                        <div className="flex items-center justify-end gap-1.5 pt-1">
                          <Button
                            variant="tertiary"
                            size="sm"
                            disabled={busy}
                            onClick={() => {
                              setEditingRuleId(entry.id);
                              setEditRuleTitle(entry.title);
                              setEditRuleSummary(entry.summary);
                            }}
                          >
                            Edit
                          </Button>
                          <Button
                            variant="tertiary"
                            size="sm"
                            disabled={busy}
                            onClick={() =>
                              void postLearningAction(
                                { action: "delete", entryId: entry.id },
                                "Learned note deleted."
                              )
                            }
                          >
                            Delete
                          </Button>
                          {entry.status === "proposed" ? (
                            <Button
                              variant="primary"
                              size="sm"
                              disabled={busy}
                              onClick={() =>
                                void postLearningAction(
                                  {
                                    action: "set_status",
                                    entryId: entry.id,
                                    status: "approved",
                                  },
                                  "Note approved for operator reference. It is not sent to guests."
                                )
                              }
                            >
                              Approve note
                            </Button>
                          ) : (
                            <Button
                              variant="tertiary"
                              size="sm"
                              disabled={busy}
                              onClick={() =>
                                void postLearningAction(
                                  {
                                    action: "set_status",
                                    entryId: entry.id,
                                    status: "proposed",
                                  },
                                  "Note moved back to review."
                                )
                              }
                            >
                              Back to review
                            </Button>
                          )}
                        </div>
                      </>
                    )}
                  </Card>
                );
              })}
            </div>
          )}
        </main>
      ) : activeCase && isSpecialist ? (
        /* SPECIALIST DEPARTMENT VIEW: MINIMAL, ROLE-TAILORED ORDER SURFACE */
        <main className="min-w-0 flex-1 p-6 lg:px-10 lg:py-8 xl:h-full xl:overflow-y-auto">
          <div
            key={`${activeCase.id}-${roleView}`}
            className="case-enter mx-auto flex w-full max-w-[760px] flex-col gap-6"
          >
            {feedback ? (
              <div
                role="status"
                aria-live="polite"
                className={[
                  "flex items-center justify-between gap-2 rounded-[var(--radius-xl)] px-3.5 py-2 text-xs",
                  feedback.tone === "warning"
                    ? "bg-[var(--status-high-bg)] text-[var(--status-high-fg)]"
                    : "border border-divider bg-bg-secondary text-fg",
                ].join(" ")}
              >
                <span>{feedback.message}</span>
                <button
                  type="button"
                  onClick={() => setFeedback(null)}
                  className="font-mono text-label-s uppercase opacity-80 hover:opacity-100 cursor-pointer"
                >
                  DISMISS
                </button>
              </div>
            ) : null}

            {/* ROLE HEADER: CASE ID, ROLE FOCUS, SEVERITY, SOURCE, FULL TICKET MODAL */}
            {(() => {
              const intake = formatIntakeSource(activeCase.intakeChannel);
              const bookingChannel = formatBookingChannel(activeCase.channelName);
              const openCount = visibleTickets.filter(
                (t) => t.status !== "done"
              ).length;
              return (
                <header className="flex flex-col gap-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-label-s uppercase text-fg-muted">
                        {activeCase.id} · {activeRoleMeta.focusLabel}
                      </span>
                      {isEmergencyCase(activeCase) ? (
                        <Badge variant="status" status="urgent">
                          EMERGENCY
                        </Badge>
                      ) : safeSeverity(activeCase.severity) === "urgent" ||
                        safeSeverity(activeCase.severity) === "high" ? (
                        <Badge
                          variant="status"
                          status={
                            safeSeverity(activeCase.severity) as
                              | "urgent"
                              | "high"
                          }
                        >
                          {safeSeverity(activeCase.severity)}
                        </Badge>
                      ) : null}
                      <Badge variant="neutral">{intake.badge}</Badge>
                      {openCount === 0 ? (
                        <Badge variant="status" status="done">
                          DONE
                        </Badge>
                      ) : null}
                    </div>
                    <Button
                      variant="tertiary"
                      size="sm"
                      onClick={() => setFullTicketOpen(true)}
                    >
                      Full ticket
                    </Button>
                  </div>

                  <h1 className="max-w-[42ch] font-display text-h1 font-normal tracking-[-0.015em] leading-[1.2] text-fg">
                    {operatorProblemSentence(activeCase)}
                  </h1>

                  {/* MINIMAL ROLE-SPECIFIC CONTEXT STRIP */}
                  {roleView === "Property Management" ? (
                    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 border-y border-divider py-3.5 sm:grid-cols-3">
                      <div className="flex flex-col gap-0.5 min-w-0">
                        <dt className="font-mono text-label-s uppercase text-fg-muted">
                          APARTMENT
                        </dt>
                        <dd className="truncate text-sm font-medium text-fg">
                          {activeCase.unitName}
                        </dd>
                        <dd className="truncate text-xs text-fg-subtle">
                          {activeCase.unitAddress || activeCase.cityName}
                        </dd>
                      </div>
                      <div className="flex flex-col gap-0.5 min-w-0">
                        <dt className="font-mono text-label-s uppercase text-fg-muted">
                          STAY & OCCUPANCY
                        </dt>
                        <dd className="truncate text-sm text-fg">
                          {activeCase.stayDatesLabel}
                        </dd>
                        <dd className="truncate text-xs text-fg-subtle">
                          {activeCase.partySizeLabel}
                        </dd>
                      </div>
                      <div className="flex flex-col gap-0.5 min-w-0">
                        <dt className="font-mono text-label-s uppercase text-fg-muted">
                          SOURCE
                        </dt>
                        <dd className="truncate text-sm text-fg">
                          {intake.label}
                        </dd>
                        <dd className="truncate text-xs text-fg-subtle">
                          Booked: {bookingChannel}
                        </dd>
                      </div>
                    </dl>
                  ) : roleView === "Central Ops" ? (
                    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 border-y border-divider py-3.5 sm:grid-cols-2 lg:grid-cols-4">
                      <div className="flex flex-col gap-0.5 min-w-0">
                        <dt className="font-mono text-label-s uppercase text-fg-muted">
                          APARTMENT
                        </dt>
                        <dd className="truncate text-sm font-medium text-fg">
                          {activeCase.unitName}
                        </dd>
                        <dd className="truncate text-xs text-fg-subtle">
                          {activeCase.cityName}
                        </dd>
                      </div>
                      <div className="flex flex-col gap-0.5 min-w-0">
                        <dt className="font-mono text-label-s uppercase text-fg-muted">
                          STAY DATES
                        </dt>
                        <dd className="truncate text-sm text-fg">
                          {activeCase.stayDatesLabel}
                        </dd>
                      </div>
                      <div className="flex flex-col gap-0.5 min-w-0">
                        <dt className="font-mono text-label-s uppercase text-fg-muted">
                          PARTY SIZE
                        </dt>
                        <dd className="truncate text-sm text-fg">
                          {activeCase.partySizeLabel}
                        </dd>
                      </div>
                      <div className="flex flex-col gap-0.5 min-w-0">
                        <dt className="font-mono text-label-s uppercase text-fg-muted">
                          BOOKING & SOURCE
                        </dt>
                        <dd className="truncate text-sm text-fg">
                          {intake.label} · {bookingChannel}
                        </dd>
                        <dd className="truncate font-mono text-label-s text-fg-muted">
                          {activeCase.reservationId}
                        </dd>
                      </div>
                    </dl>
                  ) : (
                    /* Guest Experience: Compensation, Refunds & Escalation */
                    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 border-y border-divider py-3.5 sm:grid-cols-2 lg:grid-cols-4">
                      <div className="flex flex-col gap-0.5 min-w-0">
                        <dt className="font-mono text-label-s uppercase text-fg-muted">
                          GUEST
                        </dt>
                        <dd className="truncate text-sm font-medium text-fg">
                          {activeCase.guestName}
                        </dd>
                        <dd className="truncate text-xs text-fg-subtle">
                          {activeCase.partySizeLabel}
                        </dd>
                      </div>
                      <div className="flex flex-col gap-0.5 min-w-0">
                        <dt className="font-mono text-label-s uppercase text-fg-muted">
                          STAY & RATE
                        </dt>
                        <dd className="truncate text-sm text-fg">
                          {activeCase.stayDatesLabel}
                        </dd>
                        <dd className="truncate font-mono text-label-s text-fg-muted">
                          {activeCase.nightlyRateEur
                            ? `EUR ${activeCase.nightlyRateEur} / NIGHT`
                            : activeCase.reservationId}
                        </dd>
                      </div>
                      <div className="flex flex-col gap-0.5 min-w-0">
                        <dt className="font-mono text-label-s uppercase text-fg-muted">
                          APARTMENT
                        </dt>
                        <dd className="truncate text-sm text-fg">
                          {activeCase.unitName}
                        </dd>
                        <dd className="truncate text-xs text-fg-subtle">
                          {activeCase.cityName}
                        </dd>
                      </div>
                      <div className="flex flex-col gap-0.5 min-w-0">
                        <dt className="font-mono text-label-s uppercase text-fg-muted">
                          SOURCE
                        </dt>
                        <dd className="truncate text-sm text-fg">
                          {intake.label}
                        </dd>
                        <dd className="truncate text-xs text-fg-subtle">
                          Booked: {bookingChannel}
                        </dd>
                      </div>
                    </dl>
                  )}
                </header>
              );
            })()}

            {/* SAFETY ALERT (if present) */}
            {activeCase.safetyChecks && activeCase.safetyChecks.length > 0
              ? (() => {
                  const check =
                    activeCase.safetyChecks[activeCase.safetyChecks.length - 1];
                  if (check.verdict === "clear") return null;
                  const pct =
                    check.probability === null
                      ? null
                      : Math.round(check.probability * 100);
                  return (
                    <div
                      role="status"
                      className="flex flex-col gap-1 rounded-[var(--radius-xl)] bg-[var(--status-urgent-bg)] px-4 py-3 text-[var(--status-urgent-fg)]"
                    >
                      <span className="font-mono text-label-s uppercase">
                        {`SAFETY ALERT · ${check.verdict.toUpperCase()}${pct === null ? "" : ` · ${pct}%`}`}
                      </span>
                      <span className="text-xs leading-5">
                        {check.summary ??
                          (check.matches.length > 0
                            ? `Matched: ${check.matches.slice(0, 4).join(", ")}`
                            : "Potential safety risk detected.")}
                      </span>
                    </div>
                  );
                })()
              : null}

            {/* LEARNED MEMORY BANNER FOR PM & GE */}
            {(roleView === "Property Management" ||
              roleView === "Guest Experience") &&
            activeCase.appliedLearnings &&
            activeCase.appliedLearnings.length > 0 ? (
              <div className="flex items-center justify-between gap-2 rounded-[var(--radius-xl)] border border-divider bg-bg-secondary px-3.5 py-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Badge variant="brand">MEMORY</Badge>
                  <span className="truncate text-xs text-fg">
                    {activeCase.appliedLearnings[0]}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setMemoryDrawerOpen(true)}
                  className="shrink-0 font-mono text-label-s uppercase text-fg-subtle underline hover:text-fg cursor-pointer"
                >
                  VIEW NOTES
                </button>
              </div>
            ) : null}

            {/* DEPARTMENT'S OWN TASKS (EXPANDED BY DEFAULT FOR FAST EXECUTION) */}
            <section className="flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <h2 className="font-display text-h3 font-normal text-fg">
                  Your tasks ({visibleTickets.length})
                </h2>
                <span className="font-mono text-label-s uppercase text-fg-muted tabular-nums">
                  {visibleTickets.filter((t) => t.status === "done").length}/
                  {visibleTickets.length} DONE · {activeCase.tickets.length}{" "}
                  TOTAL IN CASE
                </span>
              </div>

              <div className="divide-y divide-divider overflow-hidden rounded-[var(--radius-card)] border border-divider bg-bg">
                {visibleTickets.map((ticket) => (
                  <CollapsibleSubTicket
                    key={ticket.id}
                    ticket={ticket}
                    cityName={activeCase.cityName}
                    dispatchApproved={activeCase.dispatchApproved}
                    defaultExpanded
                    presets={
                      activeCase.unitName === S01_UNIT_NAME
                        ? s01PresetsFor(
                            ticket.team,
                            activeCase.appliedEventIds ?? []
                          )
                        : []
                    }
                    onSetStatus={(status) =>
                      void postAction({
                        action: "update_ticket",
                        caseKey: activeCase.sessionId,
                        ticketId: ticket.id,
                        status,
                      })
                    }
                    onSubmitReply={(internalReply) =>
                      void postAction(
                        {
                          action: "department_reply",
                          caseKey: activeCase.sessionId,
                          ticketId: ticket.id,
                          internalReply,
                        },
                        "Update sent to Guest Communication for review."
                      )
                    }
                    onEditTicket={(patch) =>
                      void postAction(
                        {
                          action: "edit_ticket",
                          caseKey: activeCase.sessionId,
                          ticketId: ticket.id,
                          patch,
                        },
                        "Sub-ticket updated. The change is saved as a proposed memory note for review."
                      )
                    }
                    onDeleteTicket={() =>
                      void postAction(
                        {
                          action: "delete_ticket",
                          caseKey: activeCase.sessionId,
                          ticketId: ticket.id,
                        },
                        "Sub-ticket deleted."
                      )
                    }
                  />
                ))}
              </div>
            </section>

            {/* QUIET FOOTER LINK TO FULL TICKET MODAL */}
            <div className="flex items-center justify-between gap-3 rounded-[var(--radius-xl)] border border-divider bg-bg-secondary/60 px-4 py-3 flex-wrap">
              <div className="min-w-0">
                <p className="text-xs font-medium text-fg">
                  Need context from other teams or missing details?
                </p>
                <p className="text-xs text-fg-muted">
                  Inspect all {activeCase.tickets.length} steps across every
                  department, read the guest chat, or send a note to Guest
                  Communication.
                </p>
              </div>
              <Button
                variant="tertiary"
                size="sm"
                onClick={() => setFullTicketOpen(true)}
              >
                Open full ticket
              </Button>
            </div>
          </div>
        </main>
      ) : activeCase ? (
        <div
          className={[
            "grid min-h-0 flex-1 grid-cols-1 xl:h-full",
            chatOpen
              ? "xl:grid-cols-[minmax(0,1fr)_396px]"
              : "xl:grid-cols-[minmax(0,1fr)_52px]",
          ].join(" ")}
        >
          {/* CENTER: OPERATOR ROOM */}
          <main className="min-w-0 p-6 lg:px-10 lg:py-8 xl:h-full xl:overflow-y-auto">
            <div
              key={activeCase.id}
              className="case-enter mx-auto flex w-full max-w-[840px] flex-col gap-6"
            >
            {feedback ? (
              <div
                role="status"
                aria-live="polite"
                className={[
                  "flex items-center justify-between gap-2 rounded-[var(--radius-xl)] px-3.5 py-2 text-xs",
                  feedback.tone === "warning"
                    ? "bg-[var(--status-high-bg)] text-[var(--status-high-fg)]"
                    : "border border-divider bg-bg-secondary text-fg",
                ].join(" ")}
              >
                <span>{feedback.message}</span>
                <button
                  type="button"
                  onClick={() => setFeedback(null)}
                  className="font-mono text-label-s uppercase opacity-80 hover:opacity-100 cursor-pointer"
                >
                  DISMISS
                </button>
              </div>
            ) : null}

            {caseNotice ? (
              <div
                role="status"
                className="flex items-start justify-between gap-3 rounded-[var(--radius-xl)] border border-divider bg-bg-secondary px-3.5 py-2.5"
              >
                <div className="flex min-w-0 flex-col gap-1">
                  <span className="font-mono text-label-s uppercase text-fg-muted">
                    {caseNotice.label}
                  </span>
                  <p className="text-sm leading-[20px] text-fg-subtle">
                    {caseNotice.text}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setCaseNotice(null)}
                  className="font-mono text-label-s uppercase text-fg-muted hover:text-fg cursor-pointer"
                >
                  DISMISS
                </button>
              </div>
            ) : null}
            {/* 1. CASE HEADER: 1-SENTENCE PROBLEM + KEY CONTEXT */}
            <header className="flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-mono text-label-s uppercase text-fg-muted">
                    {activeCase.id}
                  </span>
                  {isEmergencyCase(activeCase) ? (
                    <Badge variant="status" status="urgent">
                      EMERGENCY
                    </Badge>
                  ) : safeSeverity(activeCase.severity) === "urgent" ||
                    safeSeverity(activeCase.severity) === "high" ? (
                    <Badge
                      variant="status"
                      status={
                        safeSeverity(activeCase.severity) as "urgent" | "high"
                      }
                    >
                      {safeSeverity(activeCase.severity)}
                    </Badge>
                  ) : null}
                  {!activeCase.handover && !activeCase.planActivated ? (
                    <Badge variant="neutral">AI HANDLED</Badge>
                  ) : !activeCase.dispatchApproved ? (
                    <Badge variant="neutral">NEEDS REVIEW</Badge>
                  ) : activeCase.resolved ? (
                    <Badge variant="status" status="done">
                      RESOLVED
                    </Badge>
                  ) : (
                    <Badge variant="neutral">IN PROGRESS</Badge>
                  )}
                  {activeGuestView?.isLate ? (
                    <Badge variant="status" status="high">
                      GUEST DELAY
                    </Badge>
                  ) : null}
                  {activeGuestView?.isUpdateOverdue ? (
                    <Badge variant="status" status="high">
                      UPDATE OVERDUE
                    </Badge>
                  ) : null}
                  <Badge variant="neutral">
                    {formatIntakeSource(activeCase.intakeChannel).badge}
                  </Badge>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    variant="tertiary"
                    size="sm"
                    onClick={() => setFullTicketOpen(true)}
                  >
                    Full ticket
                  </Button>
                  {activeCase.pendingGuestUpdates.length > 0 && !chatOpen ? (
                    <button
                      type="button"
                      onClick={handleToggleChatOpen}
                      className="inline-flex items-center gap-1.5 rounded-[var(--radius-pill)] bg-brand px-2.5 py-1 font-mono text-label-s uppercase text-[var(--text-on-brand)] cursor-pointer"
                    >
                      <span>
                        {activeCase.pendingGuestUpdates.length} GUEST{" "}
                        {activeCase.pendingGuestUpdates.length === 1
                          ? "DRAFT"
                          : "DRAFTS"}
                      </span>
                    </button>
                  ) : null}
                </div>
              </div>

              <h1 className="max-w-[42ch] font-display text-h1 font-normal tracking-[-0.015em] leading-[1.2] text-fg">
                {operatorProblemSentence(activeCase)}
              </h1>

              {/* Architectural Hairline 5-field Context Strip: Apartment, Address, Guest, Stay, Source */}
              <dl className="grid grid-cols-1 gap-x-6 gap-y-3 border-y border-divider py-3.5 sm:grid-cols-2 lg:grid-cols-5">
                <div className="flex flex-col gap-0.5 min-w-0">
                  <dt className="font-mono text-label-s uppercase text-fg-muted">
                    APARTMENT
                  </dt>
                  <dd className="truncate text-sm font-medium text-fg">
                    {activeCase.unitName}
                  </dd>
                </div>
                <div className="flex flex-col gap-0.5 min-w-0">
                  <dt className="font-mono text-label-s uppercase text-fg-muted">
                    ADDRESS
                  </dt>
                  <dd className="truncate text-sm text-fg">
                    {activeCase.unitAddress || activeCase.cityName}
                  </dd>
                </div>
                <div className="flex flex-col gap-0.5 min-w-0">
                  <dt className="font-mono text-label-s uppercase text-fg-muted">
                    GUEST
                  </dt>
                  <dd className="truncate text-sm text-fg">
                    {activeCase.guestName}
                  </dd>
                  <dd className="truncate text-xs text-fg-subtle">
                    {activeCase.partySizeLabel}
                  </dd>
                </div>
                <div className="flex flex-col gap-0.5 min-w-0">
                  <dt className="font-mono text-label-s uppercase text-fg-muted">
                    STAY
                  </dt>
                  <dd className="truncate text-sm text-fg">
                    {activeCase.stayDatesLabel}
                  </dd>
                  <dd className="truncate font-mono text-label-s text-fg-muted">
                    {activeCase.reservationId}
                  </dd>
                </div>
                <div className="flex flex-col gap-0.5 min-w-0">
                  <dt className="font-mono text-label-s uppercase text-fg-muted">
                    SOURCE
                  </dt>
                  <dd className="truncate text-sm font-medium text-fg">
                    {formatIntakeSource(activeCase.intakeChannel).label}
                  </dd>
                  <dd className="truncate text-xs text-fg-subtle">
                    Booked: {formatBookingChannel(activeCase.channelName)}
                  </dd>
                </div>
              </dl>
            </header>

            {/* Only surface safety alerts when a risk was actually detected (never clutter on CLEAR) */}
            {activeCase.safetyChecks && activeCase.safetyChecks.length > 0
              ? (() => {
                  const check =
                    activeCase.safetyChecks[activeCase.safetyChecks.length - 1];
                  if (check.verdict === "clear") return null;
                  const pct =
                    check.probability === null
                      ? null
                      : Math.round(check.probability * 100);
                  return (
                    <div
                      role="status"
                      className="flex flex-col gap-1 rounded-[var(--radius-xl)] bg-[var(--status-urgent-bg)] px-4 py-3 text-[var(--status-urgent-fg)]"
                    >
                      <span className="font-mono text-label-s uppercase">
                        {`SAFETY ALERT · ${check.verdict.toUpperCase()}${pct === null ? "" : ` · ${pct}%`}`}
                      </span>
                      <span className="text-xs leading-5">
                        {check.summary ??
                          (check.matches.length > 0
                            ? `Matched: ${check.matches.slice(0, 4).join(", ")}`
                            : "Potential safety risk detected.")}
                      </span>
                    </div>
                  );
                })()
              : null}

            {isEmergencyCase(activeCase) &&
            activeCase.planActivated &&
            !activeCase.dispatchApproved ? (
              <div
                role="status"
                className="flex flex-col gap-2 rounded-[var(--radius-xl)] bg-[var(--status-urgent-bg)] px-4 py-3 text-[var(--status-urgent-fg)]"
              >
                <span className="font-mono text-label-s uppercase">
                  EMERGENCY FIRST MESSAGE
                </span>
                <p className="text-xs leading-5">
                  Do not wait for dispatch before replying to the guest. Send
                  the first message within 5 minutes saying what happens next
                  (HOW_WE_WORK 11.3)
                  {activeCase.safetyEscalatedAt
                    ? `. Reported at ${berlinTimeOf(activeCase.safetyEscalatedAt)}, due by ${berlinTimeOf(activeCase.safetyEscalatedAt + 5 * 60_000)}.`
                    : "."}
                </p>
                {canSendToGuest ? (
                  <div>
                    <Button
                      variant="tertiary"
                      size="sm"
                      onClick={() => {
                        if (!chatOpen) handleToggleChatOpen();
                        setTimeout(() => directInputRef.current?.focus(), 50);
                      }}
                    >
                      Write first message
                    </Button>
                  </div>
                ) : null}
              </div>
            ) : null}

            {activeCase.planUpdatedReason ? (
              <div className="rounded-[var(--radius-xl)] bg-brand px-3.5 py-2 text-xs leading-4 text-[var(--text-on-brand)]">
                <span className="font-mono text-label-s uppercase">
                  PLAN UPDATED ·{" "}
                </span>
                <span>{activeCase.planUpdatedReason}</span>
              </div>
            ) : null}

            {activeCase.appliedLearnings &&
            activeCase.appliedLearnings.length > 0 ? (
              <div className="flex items-center justify-between gap-2 rounded-[var(--radius-xl)] border border-divider bg-bg-secondary px-3.5 py-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Badge variant="brand">MEMORY</Badge>
                  <span className="truncate text-xs text-fg">
                    {activeCase.appliedLearnings[0]}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setMemoryDrawerOpen(true)}
                  className="shrink-0 font-mono text-label-s uppercase text-fg-subtle underline hover:text-fg cursor-pointer"
                >
                  VIEW NOTES
                </button>
              </div>
            ) : null}

            {/* 2. ACTION PLAN BAR: IMMEDIATELY ABOVE THE PLAN STEPS */}
            <div className="flex flex-col gap-3 rounded-[var(--radius-card)] bg-inverse p-4 text-fg-inverse">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand font-mono text-label-s text-[var(--text-on-brand)]">
                    A
                  </span>
                  <div className="min-w-0">
                    <span className="block truncate font-display text-lead font-normal">
                      {activeCase.patternLabel}
                    </span>
                    <span className="font-mono text-label-s uppercase opacity-70 tabular-nums">
                      {!activeCase.planActivated
                        ? "NO PLAN YET"
                        : !activeCase.dispatchApproved
                          ? `${activeCase.tickets.length} STEPS TO REVIEW`
                          : `${activeCase.tickets.filter((t) => t.status === "done").length}/${activeCase.tickets.length} DONE`}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {!activeCase.planActivated ? (
                    canSendToGuest ? (
                      <Button
                        variant="highlight"
                        size="sm"
                        disabled={busy}
                        onClick={() =>
                          void postAction(
                            {
                              action: "generate_plan",
                              caseKey: activeCase.sessionId,
                            },
                            "Draft plan generated."
                          )
                        }
                      >
                        Create plan
                      </Button>
                    ) : (
                      <span className="font-mono text-label-s uppercase opacity-75">
                        GC APPROVAL NEEDED
                      </span>
                    )
                  ) : !activeCase.dispatchApproved ? (
                    canSendToGuest ? (
                      <Button
                        variant="highlight"
                        size="sm"
                        disabled={busy}
                        onClick={() =>
                          void postAction(
                            {
                              action: "approve_dispatch",
                              caseKey: activeCase.sessionId,
                            },
                            "Plan approved and dispatched to teams."
                          )
                        }
                      >
                        Approve & dispatch all
                      </Button>
                    ) : (
                      <span className="font-mono text-label-s uppercase opacity-75">
                        AWAITING APPROVAL
                      </span>
                    )
                  ) : (
                    <Badge variant="brand">DISPATCHED</Badge>
                  )}
                </div>
              </div>
            </div>

            {/* Learned Memory Panel (Proposed 1-Click Approval + Active Building/Unit/Equipment Rules) */}
            {memoryDrawerOpen ||
            learnedEntries.some((e) => e.status === "proposed") ? (
              <section className="flex flex-col gap-3 rounded-[var(--radius-card)] bg-bg-secondary p-4">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono text-label-m uppercase text-fg">
                      LEARNED MEMORY
                    </span>
                    <Badge variant="neutral">
                      {memoryFilterUnitOnly
                        ? activeCase.unitName
                        : "ALL PROPERTIES"}
                    </Badge>
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmClearMemory(false);
                        setMemoryFilterUnitOnly((prev) => !prev);
                      }}
                      className="rounded-[var(--radius-lg)] bg-bg px-2.5 py-1 font-mono text-label-s uppercase text-fg-subtle hover:bg-bg-tint hover:text-fg cursor-pointer"
                    >
                      {memoryFilterUnitOnly ? "SHOW ALL" : "UNIT ONLY"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setAddingRule((prev) => !prev)}
                      className="rounded-[var(--radius-lg)] bg-bg px-2.5 py-1 font-mono text-label-s uppercase text-fg hover:bg-bg-tint cursor-pointer"
                    >
                      {addingRule ? "CANCEL" : "ADD NOTE"}
                    </button>
                    {learnedEntries.length > 0 ? (
                      <button
                        type="button"
                        disabled={busy}
                        onBlur={() => setConfirmClearMemory(false)}
                        onClick={() => {
                          if (!confirmClearMemory) {
                            setConfirmClearMemory(true);
                            return;
                          }
                          setConfirmClearMemory(false);
                          setEditingRuleId(null);
                          void postLearningAction(
                            memoryFilterUnitOnly
                              ? {
                                  action: "clear_all",
                                  unitName: activeCase.unitName,
                                }
                              : { action: "clear_all" },
                            memoryFilterUnitOnly
                              ? `Learned notes for ${activeCase.unitName} deleted.`
                              : "All learned notes deleted."
                          );
                        }}
                        className={[
                          "rounded-[var(--radius-lg)] px-2.5 py-1 font-mono text-label-s uppercase transition-colors cursor-pointer",
                          confirmClearMemory
                            ? "bg-inverse text-fg-inverse"
                            : "bg-bg text-fg-subtle hover:bg-bg-tint hover:text-fg",
                        ].join(" ")}
                      >
                        {confirmClearMemory ? "CONFIRM CLEAR" : "CLEAR ALL"}
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void postLearningAction(
                            { action: "reset_bootstrap" },
                            "Default seed notes restored."
                          )
                        }
                        className="rounded-[var(--radius-lg)] bg-bg px-2.5 py-1 font-mono text-label-s uppercase text-fg-subtle hover:bg-bg-tint hover:text-fg cursor-pointer"
                      >
                        RESTORE SEED
                      </button>
                    )}
                    {memoryDrawerOpen ? (
                      <button
                        type="button"
                        onClick={() => setMemoryDrawerOpen(false)}
                        className="rounded-[var(--radius-lg)] px-2 py-1 font-mono text-label-s uppercase text-fg-muted hover:text-fg cursor-pointer"
                      >
                        HIDE
                      </button>
                    ) : null}
                  </div>
                </div>

                {addingRule ? (
                  <div className="flex flex-col gap-2.5 rounded-[var(--radius-xl)] border border-divider bg-bg p-3">
                    <div className="grid grid-cols-1 gap-2">
                      <select
                        value={ruleScope}
                        onChange={(e) =>
                          setRuleScope(
                            e.target.value as "unit" | "building" | "equipment"
                          )
                        }
                        className="h-9 rounded-[var(--radius-lg)] border border-divider bg-bg px-2.5 text-xs text-fg focus:border-[var(--divider-strong)] focus:outline-none"
                      >
                        <option value="building">
                          Whole building ({activeCase.unitName})
                        </option>
                        <option value="unit">
                          Only this unit ({activeCase.unitName})
                        </option>
                        <option value="equipment">
                          Same equipment across units
                        </option>
                      </select>

                    </div>

                    <input
                      type="text"
                      value={ruleTitle}
                      onChange={(e) => setRuleTitle(e.target.value)}
                      placeholder="Short note title"
                      className="h-9 rounded-[var(--radius-lg)] border border-divider bg-bg px-3 text-sm text-fg focus:border-[var(--divider-strong)] focus:outline-none"
                    />

                    <textarea
                      rows={2}
                      value={ruleSummary}
                      onChange={(e) => setRuleSummary(e.target.value)}
                      placeholder="Verified fact for operators, with where it comes from..."
                      className="rounded-[var(--radius-lg)] border border-divider bg-bg p-2.5 text-sm text-fg focus:border-[var(--divider-strong)] focus:outline-none"
                    />

                    <div className="flex justify-end">
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={
                          !ruleTitle.trim() || !ruleSummary.trim() || busy
                        }
                        onClick={() => {
                          void postLearningAction(
                            {
                              action: "create_rule",
                              unitName: activeCase.unitName,
                              scopeType: ruleScope,
                              title: ruleTitle.trim(),
                              summary: ruleSummary.trim(),
                              caseId: activeCase.id,
                            },
                            "Note saved for review. It is not sent to guests."
                          );
                          setRuleTitle("");
                          setRuleSummary("");
                          setAddingRule(false);
                        }}
                      >
                        Save note
                      </Button>
                    </div>
                  </div>
                ) : null}

                {learnedEntries.length === 0 ? (
                  <p className="text-xs text-fg-muted">
                    No learned notes for this scope yet. Ticket edits create proposed notes for review.
                  </p>
                ) : (
                  <div className="flex flex-col gap-2">
                    {(memoryDrawerOpen
                      ? learnedEntries
                      : learnedEntries.slice(0, 3)
                    ).map((entry) => {
                      const isEditing = editingRuleId === entry.id;
                      return (
                        <div
                          key={entry.id}
                          className={[
                            "flex flex-col gap-1.5 rounded-[var(--radius-xl)] border border-divider bg-bg p-3",
                            entry.status === "proposed"
                              ? "border-l-[3px] border-l-brand"
                              : "",
                          ].join(" ")}
                        >
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <Badge
                                variant={
                                  entry.status === "proposed"
                                    ? "brand"
                                    : "neutral"
                                }
                              >
                                {entry.status === "proposed"
                                  ? "PROPOSED NOTE"
                                  : `${entry.scopeType.toUpperCase()} NOTE`}
                              </Badge>
                              <span className="text-xs text-fg-muted">
                                {entry.scopeLabel}
                              </span>
                            </div>
                            <span className="font-mono text-label-s uppercase tabular-nums text-fg-muted">
                              USED {entry.hitCount}X
                            </span>
                          </div>

                          {isEditing ? (
                            <div className="flex flex-col gap-2 pt-1">
                              <input
                                type="text"
                                value={editRuleTitle}
                                onChange={(e) =>
                                  setEditRuleTitle(e.target.value)
                                }
                                aria-label="Note title"
                                className="h-9 rounded-[var(--radius-lg)] border border-divider bg-bg px-3 text-sm text-fg focus:border-[var(--divider-strong)] focus:outline-none"
                              />
                              <textarea
                                rows={2}
                                value={editRuleSummary}
                                onChange={(e) =>
                                  setEditRuleSummary(e.target.value)
                                }
                                aria-label="Note content"
                                className="rounded-[var(--radius-lg)] border border-divider bg-bg p-2.5 text-xs leading-5 text-fg focus:border-[var(--divider-strong)] focus:outline-none"
                              />
                              <div className="flex items-center justify-end gap-1.5">
                                <Button
                                  variant="tertiary"
                                  size="sm"
                                  onClick={() => setEditingRuleId(null)}
                                >
                                  Cancel
                                </Button>
                                <Button
                                  variant="primary"
                                  size="sm"
                                  disabled={
                                    busy ||
                                    !editRuleTitle.trim() ||
                                    !editRuleSummary.trim()
                                  }
                                  onClick={() => {
                                    void postLearningAction(
                                      {
                                        action: "update_entry",
                                        entryId: entry.id,
                                        title: editRuleTitle.trim(),
                                        summary: editRuleSummary.trim(),
                                      },
                                      "Note updated and moved back to review."
                                    );
                                    setEditingRuleId(null);
                                  }}
                                >
                                  Save
                                </Button>
                              </div>
                            </div>
                          ) : (
                            <>
                              <p className="text-sm font-medium text-fg">
                                {entry.title}
                              </p>
                              <p className="text-xs leading-5 text-fg-subtle">
                                {entry.summary}
                              </p>
                              <MemorySourceLine entry={entry} />

                              <div className="flex items-center justify-end gap-1.5 pt-0.5">
                                <Button
                                  variant="tertiary"
                                  size="sm"
                                  disabled={busy}
                                  onClick={() => {
                                    setEditingRuleId(entry.id);
                                    setEditRuleTitle(entry.title);
                                    setEditRuleSummary(entry.summary);
                                  }}
                                >
                                  Edit
                                </Button>
                                <Button
                                  variant="tertiary"
                                  size="sm"
                                  disabled={busy}
                                  onClick={() =>
                                    void postLearningAction(
                                      { action: "delete", entryId: entry.id },
                                      "Learned note deleted."
                                    )
                                  }
                                >
                                  Delete
                                </Button>
                                {entry.status === "proposed" ? (
                                  <Button
                                    variant="primary"
                                    size="sm"
                                    disabled={busy}
                                    onClick={() =>
                                      void postLearningAction(
                                        {
                                          action: "set_status",
                                          entryId: entry.id,
                                          status: "approved",
                                        },
                                        "Note approved for operator reference. It is not sent to guests."
                                      )
                                    }
                                  >
                                    Approve note
                                  </Button>
                                ) : (
                                  <Button
                                    variant="tertiary"
                                    size="sm"
                                    disabled={busy}
                                    onClick={() =>
                                      void postLearningAction(
                                        {
                                          action: "set_status",
                                          entryId: entry.id,
                                          status: "proposed",
                                        },
                                        "Note moved back to review."
                                      )
                                    }
                                  >
                                    Back to review
                                  </Button>
                                )}
                              </div>
                            </>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            ) : null}

            {/* 3. PLAN STEPS (SUB-TICKETS) + TOGGLEABLE AI REFINE + MANUAL ADD */}
            {activeCase.planActivated ? (
              <section className="flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="font-display text-h3 font-normal text-fg">
                      Plan steps ({visibleTickets.length})
                    </h2>
                    {isFilteredByRole ? (
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-label-s uppercase text-fg-muted">
                          {visibleTickets.length}/{activeCase.tickets.length} · {roleView}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleRoleChange("All Roles")}
                          className="rounded-[var(--radius-pill)] bg-bg-secondary px-2 py-0.5 font-mono text-label-s uppercase text-fg-subtle hover:bg-bg-soft hover:text-fg cursor-pointer"
                        >
                          SHOW ALL
                        </button>
                      </div>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      variant={refineOpen ? "secondary" : "tertiary"}
                      size="sm"
                      onClick={() => setRefineOpen((prev) => !prev)}
                    >
                      {refineOpen ? "Hide refine" : "Refine plan"}
                    </Button>
                    <Button
                      variant="tertiary"
                      size="sm"
                      onClick={() => setAddingTicket((prev) => !prev)}
                    >
                      {addingTicket ? "Cancel" : "+ Add step"}
                    </Button>
                  </div>
                </div>

                {/* Toggleable AI Prompt Bar to adjust or regenerate ticket draft */}
                {refineOpen || proposal || webSearchResult ? (
                  <div className="flex items-center gap-2 rounded-[var(--radius-2xl)] border border-[var(--divider-medium)] bg-bg p-1.5 pl-3 focus-within:border-[var(--divider-strong)]">
                    <input
                      type="text"
                      value={refinePrompt}
                      onChange={(e) => setRefinePrompt(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void handleRefineSubmit();
                        }
                      }}
                      placeholder="Adjust plan (e.g. move heater ticket to Central Ops, add owner call)..."
                      className="flex-1 bg-transparent py-1.5 text-sm text-fg placeholder:text-fg-muted focus:outline-none"
                    />
                    <Button
                      variant="tertiary"
                      size="sm"
                      disabled={!refinePrompt.trim() || refining}
                      title="Runs a web search for the team only. Results are not checked and never go to the guest."
                      onClick={() => void handleRefineSubmit(true)}
                    >
                      Web search
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={!refinePrompt.trim() || refining}
                      onClick={() => void handleRefineSubmit()}
                    >
                      {refining ? "Refining..." : "Apply"}
                    </Button>
                  </div>
                ) : null}

                {/* Operator-only web search result: unverified, never merged */}
                {webSearchResult ? (
                  <Card
                    surface="secondary"
                    density="compact"
                    className="flex flex-col gap-2.5"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2">
                        <Badge variant="neutral">WEB SEARCH</Badge>
                        <Badge variant="status" status="medium">
                          UNVERIFIED
                        </Badge>
                      </div>
                      <Button
                        variant="tertiary"
                        size="sm"
                        onClick={() => setWebSearchResult(null)}
                      >
                        Close
                      </Button>
                    </div>
                    <p className="text-xs leading-5 text-fg-muted">
                      {webSearchResult.label ?? "Web search (unverified)"}. Web
                      content is not checked against our data. It is not added
                      to tickets and never sent to the guest.
                    </p>
                    {!webSearchResult.used ? (
                      <p className="text-sm text-fg-subtle">
                        No web search ran. Web search needs a search key
                        configured on the server (TAVILY_API_KEY). If the key is
                        set, the search service did not answer; try again.
                      </p>
                    ) : (
                      <>
                        {webSearchResult.answer ? (
                          <p className="text-sm leading-[21px] text-fg">
                            {webSearchResult.answer}
                          </p>
                        ) : null}
                        <ul className="flex flex-col gap-1.5">
                          {webSearchResult.snippets.map((sn, idx) => (
                            <li
                              key={`${idx}-${sn.url}`}
                              className="rounded-[var(--radius-lg)] bg-bg px-3 py-2 text-xs leading-5"
                            >
                              <a
                                href={sn.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="font-medium text-fg underline"
                              >
                                {sn.title || sn.url}
                              </a>
                              <p className="mt-0.5 text-fg-subtle">
                                {sn.content}
                              </p>
                            </li>
                          ))}
                        </ul>
                      </>
                    )}
                  </Card>
                ) : null}

                {/* AI Refinement Proposal Preview (Review -> Apply or keep refining) */}
                {proposal ? (
                  <Card
                    surface="secondary"
                    density="compact"
                    accentChanged
                    className="flex flex-col gap-3"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2">
                        <Badge variant="brand">PROPOSED PLAN UPDATE</Badge>
                        <span className="text-sm text-fg">
                          {proposal.changeSummary}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Button
                          variant="tertiary"
                          size="sm"
                          onClick={() => setProposal(null)}
                        >
                          Discard
                        </Button>
                        <Button
                          variant="primary"
                          size="sm"
                          disabled={busy}
                          onClick={() => {
                            void postAction(
                              {
                                action: "replace_tickets",
                                caseKey: activeCase.sessionId,
                                tickets: proposal.proposedTickets,
                              },
                              "Proposed plan applied."
                            );
                            setProposal(null);
                          }}
                        >
                          Apply proposal ({proposal.proposedTickets.length})
                        </Button>
                      </div>
                    </div>

                    <div className="flex flex-col gap-1.5">
                      {proposal.proposedTickets.map((pt) => (
                        <div
                          key={pt.id}
                          className="flex items-center justify-between gap-2 rounded-[var(--radius-lg)] bg-bg px-3 py-2 text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <TrackLabel track={pt.track} />
                            <span className="truncate font-medium text-fg">
                              {pt.title}
                            </span>
                          </div>
                          <span className="font-mono text-label-s uppercase text-fg-muted shrink-0">
                            {pt.team} · {pt.owner}
                          </span>
                        </div>
                      ))}
                    </div>
                  </Card>
                ) : null}

                {/* Manual "+ Add sub-ticket" Inline Form */}
                {addingTicket ? (
                  <Card
                    surface="secondary"
                    density="compact"
                    className="flex flex-col gap-2.5"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <select
                        value={newTrack}
                        onChange={(e) =>
                          setNewTrack(e.target.value as TicketTrack)
                        }
                        className="h-9 rounded-[var(--radius-lg)] border border-divider bg-bg px-2.5 text-xs text-fg focus:border-[var(--divider-strong)] focus:outline-none"
                      >
                        <option value="bridge">BRIDGE</option>
                        <option value="repair">REPAIR</option>
                        <option value="comms">COMMS</option>
                        <option value="internal">INTERNAL</option>
                      </select>

                      <select
                        value={newTeam}
                        onChange={(e) =>
                          setNewTeam(e.target.value as ArbioTeam)
                        }
                        className="h-9 rounded-[var(--radius-lg)] border border-divider bg-bg px-2.5 text-xs text-fg focus:border-[var(--divider-strong)] focus:outline-none"
                      >
                        {ALL_TEAMS.map((tm) => (
                          <option key={tm} value={tm}>
                            {tm}
                          </option>
                        ))}
                      </select>

                      <input
                        type="text"
                        value={newDue}
                        onChange={(e) => setNewDue(e.target.value)}
                        placeholder="Due (e.g. BY 12:00)"
                        className="h-9 rounded-[var(--radius-lg)] border border-divider bg-bg px-2.5 text-xs text-fg focus:border-[var(--divider-strong)] focus:outline-none"
                      />
                    </div>

                    <input
                      type="text"
                      value={newTitle}
                      onChange={(e) => setNewTitle(e.target.value)}
                      placeholder="New sub-ticket title..."
                      className="h-9 rounded-[var(--radius-lg)] border border-divider bg-bg px-3 text-sm text-fg focus:border-[var(--divider-strong)] focus:outline-none"
                    />

                    <textarea
                      rows={2}
                      value={newDetail}
                      onChange={(e) => setNewDetail(e.target.value)}
                      placeholder="Details for the assigned department..."
                      className="rounded-[var(--radius-lg)] border border-divider bg-bg p-2.5 text-sm text-fg focus:border-[var(--divider-strong)] focus:outline-none"
                    />

                    <div className="flex items-center justify-end gap-1.5">
                      <Button
                        variant="tertiary"
                        size="sm"
                        onClick={() => setAddingTicket(false)}
                      >
                        Cancel
                      </Button>
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={!newTitle.trim() || busy}
                        onClick={() => {
                          void postAction({
                            action: "add_ticket",
                            caseKey: activeCase.sessionId,
                            ticket: {
                              title: newTitle.trim(),
                              detail: newDetail.trim(),
                              track: newTrack,
                              team: newTeam,
                              owner: shiftOwnerFor(newTeam, activeCase.cityName),
                              dueLabel: newDue.trim() || "TODAY",
                            },
                          });
                          setNewTitle("");
                          setNewDetail("");
                          setAddingTicket(false);
                        }}
                      >
                        Add ticket
                      </Button>
                    </div>
                  </Card>
                ) : null}

                {visibleTickets.length > 0 ? (
                  <div className="divide-y divide-divider overflow-hidden rounded-[var(--radius-card)] border border-divider bg-bg">
                    {visibleTickets.map((ticket) => (
                      <CollapsibleSubTicket
                        key={ticket.id}
                        ticket={ticket}
                        cityName={activeCase.cityName}
                        dispatchApproved={activeCase.dispatchApproved}
                        presets={
                          activeCase.unitName === S01_UNIT_NAME
                            ? s01PresetsFor(
                                ticket.team,
                                activeCase.appliedEventIds ?? []
                              )
                            : []
                        }
                        onSetStatus={(status) =>
                          void postAction({
                            action: "update_ticket",
                            caseKey: activeCase.sessionId,
                            ticketId: ticket.id,
                            status,
                          })
                        }
                        onSubmitReply={(internalReply) =>
                          void postAction(
                            {
                              action: "department_reply",
                              caseKey: activeCase.sessionId,
                              ticketId: ticket.id,
                              internalReply,
                            },
                            "Update sent to Guest Communication for review."
                          )
                        }
                        onEditTicket={(patch) =>
                          void postAction(
                            {
                              action: "edit_ticket",
                              caseKey: activeCase.sessionId,
                              ticketId: ticket.id,
                              patch,
                            },
                            "Sub-ticket updated. The change is saved as a proposed memory note for review."
                          )
                        }
                        onDeleteTicket={() =>
                          void postAction(
                            {
                              action: "delete_ticket",
                              caseKey: activeCase.sessionId,
                              ticketId: ticket.id,
                            },
                            "Sub-ticket deleted."
                          )
                        }
                      />
                    ))}
                  </div>
                ) : null}
              </section>
            ) : null}

            {/* 4. CASE CLOSURE & ATTENTION (BELOW THE PLAN) */}
            {(() => {
              const view = liveClosureAndAttention(
                activeCase,
                activeDataSignals,
                nowMs
              );
              return (
                <CaseClosureCard
                  closure={view.closure}
                  attention={view.attention}
                />
              );
            })()}

            {/* 5. DEBUG-TOGGLED CASE EVENTS (data/situations.json) */}
            {showCaseEvents &&
            activeCase.planActivated &&
            availableEvents.length > 0 ? (
              <section className="flex flex-col gap-2.5 rounded-[var(--radius-card)] bg-bg-secondary p-4">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-label-m uppercase text-fg">
                      CASE EVENTS
                    </span>
                    <span className="text-xs text-fg-muted">
                      From data/situations.json
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowCaseEvents(false)}
                    className="font-mono text-label-s uppercase text-fg-muted hover:text-fg cursor-pointer"
                  >
                    HIDE
                  </button>
                </div>
                <div className="flex flex-col gap-1.5">
                  {availableEvents.map((ev) => {
                    const appliedIds = activeCase.appliedEventIds ?? [];
                    const applied = ev.applied ?? appliedIds.includes(ev.id);
                    const missing =
                      ev.missingEventIds ??
                      (ev.requiresEventIds ?? []).filter(
                        (id) => !appliedIds.includes(id)
                      );
                    const missingTimes = missing.map(
                      (id) =>
                        availableEvents.find((e) => e.id === id)?.timeShort ??
                        "an earlier event"
                    );
                    const blockedReason =
                      missing.length > 0
                        ? (ev.requiresNote?.trim() ||
                          `Apply ${missingTimes.join(" and ")} first.`)
                        : null;
                    const disabled = busy || applied || Boolean(blockedReason);
                    return (
                      <button
                        key={ev.id}
                        type="button"
                        disabled={disabled}
                        aria-describedby={
                          blockedReason ? `event-reason-${ev.id}` : undefined
                        }
                        onClick={() =>
                          void postAction(
                            {
                              action: "apply_event",
                              caseKey: activeCase.sessionId,
                              eventId: ev.id,
                            },
                            "Event applied. Tickets updated from data."
                          )
                        }
                        className="flex w-full items-start gap-3 rounded-[var(--radius-lg)] bg-bg px-3 py-2 text-left text-sm text-fg transition-colors hover:bg-bg-tint disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-bg cursor-pointer"
                      >
                        <span className="shrink-0 font-mono text-label-s uppercase tabular-nums text-fg-muted pt-0.5">
                          {ev.timeShort}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block">{ev.label}</span>
                          {blockedReason && !applied ? (
                            <span
                              id={`event-reason-${ev.id}`}
                              className="mt-0.5 block text-xs leading-4 text-fg-muted"
                            >
                              {blockedReason}
                            </span>
                          ) : null}
                        </span>
                        {applied ? (
                          <span className="shrink-0 pt-0.5 font-mono text-label-s uppercase text-fg-muted">
                            APPLIED
                          </span>
                        ) : blockedReason ? (
                          <span className="shrink-0 pt-0.5 font-mono text-label-s uppercase text-fg-muted">
                            NEEDS EARLIER EVENT
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </section>
            ) : null}
            </div>
          </main>

          {/* RIGHT COLUMN: COLLAPSIBLE CHAT HISTORY + LIVE GUEST CARD PREVIEW */}
          {chatOpen ? (
            <aside className="flex flex-col border-t xl:h-full xl:overflow-hidden xl:border-t-0 xl:border-l border-divider bg-bg-secondary/40">
              <div className="shrink-0 border-b border-divider bg-bg px-5 py-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-display text-lead font-normal text-fg">
                    Chat history
                  </span>
                  <button
                    type="button"
                    onClick={handleToggleChatOpen}
                    aria-expanded="true"
                    aria-label="Collapse chat history"
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-[var(--radius-pill)] bg-bg-secondary px-3 font-mono text-label-s uppercase text-fg-subtle transition-colors hover:bg-bg-soft hover:text-fg cursor-pointer"
                  >
                    <span>HIDE</span>
                    <svg
                      width="10"
                      height="10"
                      viewBox="0 0 10 10"
                      fill="none"
                      aria-hidden="true"
                    >
                      <path
                        d="M3.5 2.25L6.5 5L3.5 7.75"
                        stroke="currentColor"
                        strokeWidth="1.4"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </button>
                </div>
              </div>

              {activeCase.pendingGuestUpdates.length > 0 ? (
                <div className="flex shrink-0 max-h-[42%] flex-col gap-2.5 overflow-y-auto border-b border-divider bg-bg-secondary p-4">
                  {activeCase.pendingGuestUpdates.map((draft) => (
                    <PendingGuestDraftItem
                      key={draft.id}
                      draft={draft}
                      canApprove={canSendToGuest}
                      dispatchApproved={activeCase.dispatchApproved}
                      onApprove={(edited) =>
                        void postAction(
                          {
                            action: "approve_draft",
                            caseKey: activeCase.sessionId,
                            draftId: draft.id,
                            editedText: edited,
                          },
                          "Guest update approved and sent."
                        )
                      }
                      onDismiss={() =>
                        void postAction(
                          {
                            action: "dismiss_draft",
                            caseKey: activeCase.sessionId,
                            draftId: draft.id,
                          },
                          "Draft dismissed."
                        )
                      }
                    />
                  ))}
                </div>
              ) : null}

              <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
                {activeChatMessages.map((m) => {
                  const isGuest = m.role === "user";
                  return (
                    <div
                      key={m.id}
                      className={`flex flex-col gap-1 ${isGuest ? "items-start" : "items-end"}`}
                    >
                      <div
                        className={[
                          "max-w-[88%] rounded-[var(--radius-xl)] px-3.5 py-2.5 text-sm leading-[20px]",
                          isGuest
                            ? "bg-bg border border-divider text-fg"
                            : m.role === "team"
                              ? "bg-inverse text-fg-inverse"
                              : "bg-bg-secondary text-fg-subtle",
                        ].join(" ")}
                      >
                        {m.imageDataUrl ? (
                          <button
                            type="button"
                            onClick={() =>
                              setLightboxImage(m.imageDataUrl ?? null)
                            }
                            aria-label="Open guest photo"
                            className="mb-2 block w-full overflow-hidden rounded-[var(--radius-lg)] bg-bg-soft cursor-pointer"
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={m.imageDataUrl}
                              alt="Guest attachment"
                              className="max-h-48 w-full object-cover"
                            />
                          </button>
                        ) : null}
                        {m.text}
                      </div>
                      <span className="font-mono text-label-s uppercase tabular-nums text-fg-muted">
                        {isGuest
                          ? `GUEST · ${m.timestamp}`
                          : m.role === "team"
                            ? `TEAM · ${m.timestamp}`
                            : `AUTO · ${m.timestamp}`}
                      </span>
                    </div>
                  );
                })}

                {/* Live Guest Status Card mirror inside Chat history so operator feels the exact guest view */}
                {activeGuestView ? (
                  <div className="pt-1">
                    <GuestProgressCard
                      view={activeGuestView}
                      previewOnly
                      collapsed={operatorCardCollapsed}
                      onToggleCollapsed={handleToggleOperatorCardCollapsed}
                    />
                  </div>
                ) : null}

                <div ref={chatBottomRef} className="h-1 shrink-0" />
              </div>

              <div className="shrink-0 border-t border-divider bg-bg p-3">
                {canSendToGuest ? (
                  <div className="flex items-end gap-2 rounded-[var(--radius-2xl)] border border-[var(--divider-medium)] bg-bg p-1.5 pl-3 focus-within:border-[var(--divider-strong)]">
                    <textarea
                      ref={directInputRef}
                      rows={1}
                      value={directChatInput}
                      onChange={(e) => setDirectChatInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.shiftKey) {
                          e.preventDefault();
                          void handleDirectSend();
                        }
                      }}
                      placeholder="Reply directly to guest..."
                      className="flex-1 resize-none bg-transparent py-1.5 text-sm text-fg placeholder:text-fg-muted focus:outline-none"
                    />
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={!directChatInput.trim() || busy}
                      onClick={() => void handleDirectSend()}
                    >
                      Send
                    </Button>
                  </div>
                ) : (
                  <p className="py-1.5 text-center font-mono text-label-s uppercase text-fg-muted">
                    GC SENDS REPLIES
                  </p>
                )}
              </div>
            </aside>
          ) : (
            <aside className="flex border-t xl:h-full xl:flex-col xl:items-center xl:border-t-0 xl:border-l border-divider bg-bg">
              <button
                type="button"
                onClick={handleToggleChatOpen}
                aria-expanded="false"
                aria-label="Expand chat history"
                title="Expand chat history"
                className="flex w-full items-center justify-between gap-2 px-5 py-3.5 text-left transition-colors hover:bg-bg-tint xl:h-full xl:w-full xl:flex-col xl:justify-start xl:px-0 xl:py-4 cursor-pointer"
              >
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-bg-secondary text-fg">
                  <svg
                    width="10"
                    height="10"
                    viewBox="0 0 10 10"
                    fill="none"
                    aria-hidden="true"
                  >
                    <path
                      d="M6.5 2.25L3.5 5L6.5 7.75"
                      stroke="currentColor"
                      strokeWidth="1.4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </span>

                {activeCase.pendingGuestUpdates.length > 0 ? (
                  <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-brand px-1.5 font-mono text-label-s text-[var(--text-on-brand)]">
                    {activeCase.pendingGuestUpdates.length}
                  </span>
                ) : null}

                <span className="font-mono text-label-s uppercase text-fg-muted xl:[writing-mode:vertical-rl] xl:rotate-180">
                  CHAT HISTORY ({activeCase.messages.length})
                </span>
              </button>
            </aside>
          )}
        </div>
      ) : null}

      {activeCase
        ? (() => {
            const modalView = liveClosureAndAttention(
              activeCase,
              activeDataSignals,
              nowMs
            );
            return (
              <FullTicketModal
                open={fullTicketOpen}
                onClose={() => setFullTicketOpen(false)}
                liveCase={activeCase}
                problemHeadline={operatorProblemSentence(activeCase)}
                chatMessages={activeChatMessages}
                roleView={roleView}
                canSendToGuest={canSendToGuest}
                closure={modalView.closure}
                attention={modalView.attention}
                busy={busy}
                onSubmitDepartmentReply={(ticketId, internalReply) =>
                  postAction(
                    {
                      action: "department_reply",
                      caseKey: activeCase.sessionId,
                      ticketId,
                      internalReply,
                    },
                    "Update sent to Guest Communication for review."
                  )
                }
                onSendDirectGuestMessage={(text) =>
                  postAction(
                    {
                      action: "send_team_message",
                      caseKey: activeCase.sessionId,
                      text,
                    },
                    "Message sent to guest."
                  )
                }
                onSetTicketStatus={(ticketId, status) =>
                  void postAction({
                    action: "update_ticket",
                    caseKey: activeCase.sessionId,
                    ticketId,
                    status,
                  })
                }
                onOpenPhoto={(dataUrl) => setLightboxImage(dataUrl)}
              />
            );
          })()
        : null}

      {lightboxImage ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Expanded guest attachment"
          className="fixed inset-0 z-50 flex flex-col bg-[var(--color-overlay)] p-6"
          onClick={() => setLightboxImage(null)}
        >
          <div className="flex justify-end">
            <button
              ref={lightboxCloseRef}
              type="button"
              onClick={() => setLightboxImage(null)}
              className="min-h-10 rounded-[var(--radius-pill)] bg-bg px-4 font-mono text-label-s uppercase text-fg cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
            >
              CLOSE
            </button>
          </div>
          <div
            className="flex min-h-0 flex-1 items-center justify-center py-4"
            onClick={(e) => e.stopPropagation()}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={lightboxImage}
              alt="Expanded guest attachment"
              className="max-h-full max-w-full rounded-[var(--radius-card)] bg-bg object-contain"
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}
