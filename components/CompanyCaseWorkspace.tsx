"use client";

/**
 * Predefined team inbox (`/company?case=Sxx` or `?pre=1`): one situation from
 * data/, the case interpretation from /api/interpret, draft sub-tickets from
 * the pattern blueprint and a guest draft that is only sent after an agent
 * approves it. State lives in lib/case-store and is shared with the guest
 * simulator (`/guest?case=Sxx`). The live multi-session inbox is
 * components/CompanyInboxWorkspace.tsx.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { evaluateCaseClosure } from "@/lib/case-closure";
import { evaluateAttention, type AttentionItem } from "@/lib/case-attention";
import { CaseClosureCard } from "@/components/CaseClosureCard";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { CaseSummary, ConversationMessage } from "@/lib/data";
import type { CaseInterpretation, TaskItem } from "@/lib/schemas";
import type { LivePendingGuestDraft } from "@/lib/live-demo-store";
import {
  activateParallelPlan,
  addMinutesToSimulatedIso,
  approveAllTicketsDispatch,
  approveGuestUpdateDraft,
  dismissGuestUpdateDraft,
  appendTeamGuestMessage,
  getCaseStoreState,
  getSimulatedClockIso,
  initSimulatedClock,
  markInterpretationPending,
  markInterpretationUnavailable,
  nextSimulatedReplyIso,
  recordCaseInterpretation,
  simulatedTimeLabel,
  submitDepartmentReply,
  updateTicketStatusInStore,
  useCaseStore,
  type SimulatedMessage,
  type StoredCaseState,
} from "@/lib/case-store";
import {
  createPatternBlueprint,
  type ArbioTeam,
  type GuestProgressState,
  type ParallelTicket,
  type TicketStatus,
} from "@/lib/playbooks";
import {
  Badge,
  Button,
  Card,
  ChannelBadge,
  GUEST_ROADMAP_STEPS,
  OwnerChip,
  TrackLabel,
  type StatusTone,
} from "@/components/ui";

type InboxBucket = "new" | "in_progress" | "resolved" | "archived";
type RoleView = "All Roles" | ArbioTeam;

const ROLES: RoleView[] = [
  "All Roles",
  "Guest Communication",
  "Property Management",
  "Central Ops",
  "Guest Experience",
];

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
 * Preset department updates for the S01 heating case only. Every line restates
 * a fact from data/ (events, people.json, unit notes) or HOW_WE_WORK; nothing
 * beyond that. Other cases get no presets, because a preset written for one
 * case would put wrong facts into another.
 * Guest Experience is Mon–Fri only (people.json), so it has no Saturday preset.
 */
const S01_CASE_ID = "S01";

/**
 * A preset that restates a scripted event is only offered once that event
 * was applied (`requiresEventId`), so it never reveals what happens later.
 * Presets without it restate facts that are known from the start
 * (reservations: no free Berlin unit for the night of 28.11.).
 */
interface QuickReplyPreset {
  text: string;
  requiresEventId?: string;
}

const S01_QUICK_REPLIES_BY_TEAM: Record<ArbioTeam, QuickReplyPreset[]> = {
  "Property Management": [
    {
      text: "Haustechnik Kowalczyk can come today at 16:00 with the weekend surcharge (180 EUR call-out plus hours), or Monday 08:00 at the normal rate.",
      requiresEventId: "ev-s01-1140",
    },
    {
      text: "Owner out of office until Monday 30 November. Owner wants a call before any repair over 300 EUR.",
      requiresEventId: "ev-s01-1210",
    },
    {
      text: "Ignition electrode broken, part arrives Monday. No safe temporary fix.",
      requiresEventId: "ev-s01-1645",
    },
  ],
  "Central Ops": [{ text: "Availability check: no free Berlin unit for tonight." }],
  "Guest Communication": [],
  "Guest Experience": [],
};

function presetsFor(
  caseId: string,
  team: ArbioTeam,
  appliedEventIds: string[]
): string[] {
  if (caseId !== S01_CASE_ID) return [];
  return (S01_QUICK_REPLIES_BY_TEAM[team] ?? [])
    .filter(
      (p) => !p.requiresEventId || appliedEventIds.includes(p.requiresEventId)
    )
    .map((p) => p.text);
}

/** Simulated day of the predefined cases (Saturday 28.11.2026, Berlin). */
const SIMULATED_DAY = "2026-11-28";

/**
 * Inbox bucket of a predefined case, from its stored state. "Resolved" uses
 * the shared closure rule (lib/case-closure.ts), the same as live sessions:
 * a guest confirmation with repair work still open stays in progress.
 */
function bucketOf(state: StoredCaseState): InboxBucket {
  const closed = evaluateCaseClosure({
    tickets: state.tickets,
    dispatched: state.dispatchApproved,
    guestConfirmed: state.guestConfirmed,
    guestToldFixed: Boolean(state.progress?.awaitingGuestConfirmation),
  }).canClose;
  if (closed) return "resolved";
  if (state.handover || state.planActivated || state.dispatchApproved) {
    return "in_progress";
  }
  return "new";
}

/** Chat label time: "HH:MM", with the date when it is not the simulated day. */
function chatTimeLabel(iso: string): string {
  const time = simulatedTimeLabel(iso);
  if (iso.startsWith(SIMULATED_DAY) || !/^\d{4}-\d{2}-\d{2}T/.test(iso)) {
    return time;
  }
  return `${iso.slice(8, 10)}.${iso.slice(5, 7)}. ${time}`;
}

type Severity = CaseInterpretation["severity"];

/**
 * Severity dot. `null` means no triage exists yet: situations.json carries no
 * priority, so severity only comes from a case interpretation (or the live
 * case object). Without one the dot is an empty ring, not an invented level.
 */
function SeverityDot({ severity }: { severity: Severity | null }) {
  if (!severity) {
    return (
      <span
        role="img"
        aria-label="Triage pending"
        title="Triage pending"
        className="inline-block h-2.5 w-2.5 shrink-0 rounded-full border border-[var(--divider-strong)] bg-bg"
      />
    );
  }

  const colorClass =
    severity === "urgent"
      ? "bg-[var(--status-urgent-fg)]"
      : severity === "high"
        ? "bg-[var(--status-high-fg)]"
        : "bg-[var(--text-muted)]";

  return (
    <span
      role="img"
      aria-label={`Severity ${severity}`}
      title={severity.toUpperCase()}
      className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${colorClass}`}
    />
  );
}

function SeverityBadge({ severity }: { severity: Severity | null }) {
  if (!severity) {
    return <Badge variant="neutral">TRIAGE PENDING</Badge>;
  }
  return (
    <Badge variant="status" status={severity}>
      {severity}
    </Badge>
  );
}

function CollapsibleSubTicket({
  ticket,
  dispatchApproved,
  presets,
  onSetStatus,
  onSubmitReply,
}: {
  ticket: ParallelTicket;
  dispatchApproved: boolean;
  presets: string[];
  onSetStatus: (status: TicketStatus) => void;
  onSubmitReply: (replyText: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [replyText, setReplyText] = useState("");
  const statusMeta = STATUS_BADGE_MAP[ticket.status];

  return (
    <div
      className={[
        "rounded-[var(--radius-xl)] border border-divider bg-bg transition-colors",
        ticket.adaptedReason ? "border-l-[3px] border-l-brand" : "",
      ].join(" ")}
    >
      {/* Compact Header Row — click to expand */}
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left cursor-pointer hover:bg-bg-tint rounded-[var(--radius-xl)]"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <TrackLabel track={ticket.track} />
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-fg">
              {ticket.title}
            </p>
            <p className="mt-0.5 truncate text-xs leading-4 text-fg-muted">
              {ticket.team} · {ticket.owner} · {ticket.dueLabel}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Badge variant="status" status={statusMeta.tone}>
            {statusMeta.label}
          </Badge>
          <span className="font-mono text-label-s uppercase text-fg-muted">
            {expanded ? "HIDE" : "OPEN"}
          </span>
        </div>
      </button>

      {/* Expanded Details + Department Reply */}
      {expanded ? (
        <div className="flex flex-col gap-3 border-t border-divider px-4 py-3.5">
          <p className="text-sm leading-[21px] text-fg-subtle">
            {ticket.detail}
          </p>

          {ticket.adaptedReason ? (
            <div className="rounded-[var(--radius-lg)] bg-brand px-3 py-1.5 text-xs leading-4 text-[var(--text-on-brand)]">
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
                  variant="highlight"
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

          <div className="flex items-center justify-end gap-2">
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
        </div>
      ) : null}
    </div>
  );
}

function PendingGuestDraftItem({
  draft,
  onApprove,
  onDismiss,
}: {
  draft: LivePendingGuestDraft;
  onApprove: (text: string) => void;
  onDismiss: () => void;
}) {
  const [text, setText] = useState(draft.guestMessageDraft);
  return (
    <div className="flex flex-col gap-2 rounded-[var(--radius-xl)] border border-[var(--divider-medium)] bg-bg p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Badge variant="brand">GUEST DRAFT</Badge>
          <span className="truncate text-xs text-fg-subtle">
            from {draft.department}
          </span>
        </div>
        <span className="font-mono text-label-s uppercase text-fg-muted tabular-nums">
          {draft.createdAt}
        </span>
      </div>
      <textarea
        rows={3}
        value={text}
        onChange={(e) => setText(e.target.value)}
        className="w-full rounded-[var(--radius-lg)] border border-divider bg-bg-secondary p-2 text-xs leading-5 text-fg focus:border-[var(--divider-strong)] focus:bg-bg focus:outline-none"
      />
      <div className="flex items-center justify-end gap-1.5">
        <Button variant="tertiary" size="sm" onClick={onDismiss}>
          Dismiss
        </Button>
        <Button
          variant="highlight"
          size="sm"
          disabled={!text.trim()}
          onClick={() => onApprove(text)}
        >
          Approve & send
        </Button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Case interpretation (/api/interpret)                                */
/* ------------------------------------------------------------------ */

/** What the interpretation panel shows while no interpretation is stored. */
type InterpretFetchState =
  | { state: "loading" }
  | { state: "unavailable"; reason: string | null }
  | { state: "error"; reason: string | null };

/**
 * Request status lives in lib/case-store (`interpretationStatus`), shared by
 * /guest and /company: `markInterpretationPending` dedupes, so a request the
 * guest view started shows as loading here and is not sent twice. Case-store
 * has no field for why a request failed, so this display-only map keeps that
 * detail. It is written before `markInterpretationUnavailable` emits, so the
 * re-render reads it. Requests started by the guest view have no detail and
 * show the generic unavailable text.
 * Everything is in memory: a full page reload starts at "idle" again, so the
 * next visit to a case triggers a new /api/interpret call.
 */
const interpretFailureDetail = new Map<
  string,
  { state: "unavailable" | "error"; reason: string | null }
>();

/** Abort a hanging model call so the case does not stay "pending". */
const INTERPRET_TIMEOUT_MS = 45_000;

function failInterpretation(
  caseId: string,
  state: "unavailable" | "error",
  reason: string | null
): void {
  interpretFailureDetail.set(caseId, { state, reason });
  markInterpretationUnavailable(caseId);
}

/**
 * Calls /api/interpret for one case. Module-level on purpose: it writes only
 * to lib/case-store (and the detail map), never to component state, so a
 * request that settles after its component unmounted still updates the view
 * that is mounted now. Every started request ends in
 * `recordCaseInterpretation` or `markInterpretationUnavailable`.
 */
async function requestInterpretation(
  caseId: string,
  history: ConversationMessage[]
): Promise<void> {
  if (!markInterpretationPending(caseId)) return;
  interpretFailureDetail.delete(caseId);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), INTERPRET_TIMEOUT_MS);
  try {
    const res = await fetch("/api/interpret", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        caseId,
        messages: history.map((m) => ({
          date: m.date,
          isIncoming: m.isIncoming,
          isAutomation: m.isAutomation,
          sentBy: m.sentBy,
          body: m.body,
        })),
      }),
    });
    let payload: unknown = null;
    try {
      payload = await res.json();
    } catch {
      payload = null;
    }
    const result = readInterpretPayload(payload, caseId);
    if (result.kind === "ok") {
      recordCaseInterpretation(caseId, result.interpretation, result.source);
    } else if (
      res.ok ||
      (payload as { available?: unknown } | null)?.available === false
    ) {
      failInterpretation(caseId, "unavailable", result.reason);
    } else {
      failInterpretation(
        caseId,
        "error",
        result.reason ?? `Request failed with status ${res.status}.`
      );
    }
  } catch {
    failInterpretation(
      caseId,
      "error",
      controller.signal.aborted ? "The request timed out." : null
    );
  } finally {
    clearTimeout(timeout);
  }
}

/** Prefix the interpret route adds to rules that cite no known source. */
const UNVERIFIED_RULE_PREFIX = "Unverified source:";

const SEVERITIES: readonly Severity[] = ["urgent", "high", "medium", "low"];
const SCOPES: readonly CaseInterpretation["scope"][] = [
  "reservation",
  "unit",
  "building",
];

function toStringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter(
        (v): v is string => typeof v === "string" && v.trim().length > 0
      )
    : [];
}

function toTaskList(value: unknown): TaskItem[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((raw): TaskItem[] => {
    if (!raw || typeof raw !== "object") return [];
    const t = raw as Record<string, unknown>;
    if (typeof t.action !== "string" || !t.action.trim()) return [];
    return [
      {
        action: t.action,
        team: typeof t.team === "string" ? t.team : "",
        person: typeof t.person === "string" ? t.person : null,
        dueInMinutes: typeof t.dueInMinutes === "number" ? t.dueInMinutes : 0,
        rule: typeof t.rule === "string" ? t.rule : "",
      },
    ];
  });
}

/** Lenient structural check, so schema additions do not blank the panel. */
function normalizeInterpretation(value: unknown): CaseInterpretation | null {
  if (!value || typeof value !== "object") return null;
  const o = value as Record<string, unknown>;
  if (typeof o.summary !== "string") return null;
  if (!SEVERITIES.includes(o.severity as Severity)) return null;
  if (!SCOPES.includes(o.scope as CaseInterpretation["scope"])) return null;
  return {
    caseType: typeof o.caseType === "string" ? o.caseType : "",
    severity: o.severity as Severity,
    scope: o.scope as CaseInterpretation["scope"],
    summary: o.summary,
    alreadyTried: toStringList(o.alreadyTried),
    escalate: o.escalate === true,
    escalationReasons: toStringList(o.escalationReasons),
    missingInfo: toStringList(o.missingInfo),
    mitigate: toTaskList(o.mitigate),
    repair: toTaskList(o.repair),
    guestMessageDraft:
      typeof o.guestMessageDraft === "string" ? o.guestMessageDraft : "",
  };
}

/**
 * Reads an /api/interpret response defensively. Matches InterpretResponse in
 * lib/schemas.ts (`available: true` with an interpretation, or
 * `available: false` with `reason` and a short English `message`) and also
 * tolerates other "unavailable" flags (`ok:false`, `unavailable:true`,
 * `status:"unavailable"`, `source:"unavailable"`, or no interpretation).
 */
function readInterpretPayload(
  payload: unknown,
  caseId: string
):
  | {
      kind: "ok";
      interpretation: CaseInterpretation;
      source: "gemini" | "fixture";
    }
  | { kind: "unavailable"; reason: string | null } {
  if (!payload || typeof payload !== "object") {
    return { kind: "unavailable", reason: null };
  }
  const p = payload as Record<string, unknown>;
  const reason =
    [p.message, p.reason, p.error].find(
      (v): v is string => typeof v === "string" && v.trim().length > 0
    ) ?? null;

  if (
    p.ok === false ||
    p.available === false ||
    p.unavailable === true ||
    p.status === "unavailable" ||
    p.source === "unavailable"
  ) {
    return { kind: "unavailable", reason };
  }

  // A response for another case (stale request) is not shown.
  if (typeof p.caseId === "string" && p.caseId !== caseId) {
    return { kind: "unavailable", reason: null };
  }

  const interpretation = normalizeInterpretation(p.interpretation);
  if (!interpretation) return { kind: "unavailable", reason };

  // Offline interpretations are served per case (the caseId check above keeps
  // the sample of one case off another case).
  const source = p.source === "gemini" ? "gemini" : "fixture";
  return { kind: "ok", interpretation, source };
}

function InterpretationList({
  label,
  items,
  empty,
}: {
  label: string;
  items: string[];
  empty: string;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="font-mono text-label-s uppercase text-fg-muted">
        {label}
      </span>
      {items.length === 0 ? (
        <p className="text-xs leading-4 text-fg-muted">{empty}</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {items.map((item, idx) => (
            <li
              key={`${idx}-${item}`}
              className="flex items-start gap-2 text-sm leading-[20px] text-fg"
            >
              <span
                aria-hidden="true"
                className="mt-2 h-1 w-1 shrink-0 rounded-full bg-[var(--text-muted)]"
              />
              <span>{item}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function InterpretationPanel({
  caseId,
  interpretation,
  source,
  fetchState,
  onRequest,
  onUseDraft,
}: {
  caseId: string;
  interpretation: CaseInterpretation | null;
  source: "gemini" | "fixture" | null;
  fetchState: InterpretFetchState | undefined;
  onRequest: () => void;
  onUseDraft: (text: string) => void;
}) {
  const [draftText, setDraftText] = useState(
    interpretation?.guestMessageDraft ?? ""
  );
  const [draftMoved, setDraftMoved] = useState(false);

  // Reset the editable draft whenever a new interpretation arrives.
  useEffect(() => {
    setDraftText(interpretation?.guestMessageDraft ?? "");
    setDraftMoved(false);
  }, [interpretation, caseId]);

  const header = (
    <div className="flex items-center justify-between gap-2 flex-wrap">
      <h2 className="font-display text-h3 font-normal text-fg">
        Case interpretation
      </h2>
      {interpretation ? (
        <Badge variant="neutral">
          {source === "gemini" ? "GEMINI" : "OFFLINE SAMPLE"}
        </Badge>
      ) : null}
    </div>
  );

  if (!interpretation) {
    const state = fetchState?.state;
    return (
      <section
        aria-label="Case interpretation"
        aria-busy={state === "loading"}
        className="flex flex-col gap-3 rounded-[var(--radius-card)] bg-bg-secondary p-5"
      >
        {header}
        {state === "loading" ? (
          <div className="flex items-center gap-2" role="status">
            <span className="h-1.5 w-1.5 rounded-full bg-[var(--text-muted)] animate-pulse" />
            <span className="h-1.5 w-1.5 rounded-full bg-[var(--text-muted)] animate-pulse [animation-delay:150ms]" />
            <span className="h-1.5 w-1.5 rounded-full bg-[var(--text-muted)] animate-pulse [animation-delay:300ms]" />
            <span className="text-sm text-fg-subtle">
              Reading the conversation and case data.
            </span>
          </div>
        ) : state === "unavailable" || state === "error" ? (
          <div className="flex flex-col gap-2">
            <Badge variant="neutral" className="self-start">
              UNAVAILABLE
            </Badge>
            <p className="text-sm leading-[21px] text-fg-subtle">
              {state === "unavailable"
                ? "There is no automated interpretation for this case right now. Triage it from the conversation and HOW_WE_WORK."
                : "The interpretation could not be loaded. Triage it from the conversation and HOW_WE_WORK, or try again."}
            </p>
            {fetchState?.reason ? (
              <p className="text-xs leading-4 text-fg-muted">
                {fetchState.reason}
              </p>
            ) : null}
            <div>
              <Button variant="tertiary" size="sm" onClick={onRequest}>
                Try again
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <p className="text-sm leading-[21px] text-fg-subtle">
              No interpretation yet for this case.
            </p>
            <Button variant="tertiary" size="sm" onClick={onRequest}>
              Interpret case
            </Button>
          </div>
        )}
      </section>
    );
  }

  const citations: Array<TaskItem & { track: "bridge" | "repair" }> = [
    ...interpretation.mitigate.map((t) => ({ ...t, track: "bridge" as const })),
    ...interpretation.repair.map((t) => ({ ...t, track: "repair" as const })),
  ];

  return (
    <section
      aria-label="Case interpretation"
      className="flex flex-col gap-4 rounded-[var(--radius-card)] bg-bg-secondary p-5"
    >
      {header}

      <div className="flex flex-col gap-1.5">
        {interpretation.caseType ? (
          <p className="text-sm font-medium text-fg">
            {interpretation.caseType}
          </p>
        ) : null}
        <p className="text-sm leading-[21px] text-fg-subtle">
          {interpretation.summary}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-2">
            <span className="font-mono text-label-s uppercase text-fg-muted">
              ESCALATION
            </span>
            <Badge
              variant={interpretation.escalate ? "status" : "neutral"}
              status="high"
            >
              {interpretation.escalate ? "ESCALATE" : "NO ESCALATION"}
            </Badge>
          </div>
          <InterpretationList
            label="Reasons"
            items={interpretation.escalationReasons}
            empty="No escalation reasons given."
          />
        </div>
        <InterpretationList
          label="Missing info"
          items={interpretation.missingInfo}
          empty="Nothing listed as missing."
        />
      </div>

      {interpretation.alreadyTried.length > 0 ? (
        <InterpretationList
          label="Already tried"
          items={interpretation.alreadyTried}
          empty=""
        />
      ) : null}

      <div className="flex flex-col gap-2">
        <span className="font-mono text-label-s uppercase text-fg-muted">
          Rule citations
        </span>
        {citations.length === 0 ? (
          <p className="text-xs leading-4 text-fg-muted">
            No actions with cited rules.
          </p>
        ) : (
          <ul className="flex flex-col divide-y divide-[var(--divider-subtle)] rounded-[var(--radius-xl)] bg-bg">
            {citations.map((task, idx) => {
              const unverified = task.rule.startsWith(UNVERIFIED_RULE_PREFIX);
              const ruleText = unverified
                ? task.rule.slice(UNVERIFIED_RULE_PREFIX.length)
                : task.rule;
              // One line per cited source, original casing, so knowledge
              // titles stay exact (e.g. "Gastherme Vaillant ecoTEC: reset
              // and error codes; HOW_WE_WORK 7.3" becomes two lines).
              const sourceParts = ruleText
                .split(";")
                .map((part) => part.trim())
                .filter(Boolean);
              return (
                <li
                  key={`${task.track}-${idx}`}
                  className="flex flex-col gap-1.5 px-3.5 py-2.5"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-2">
                      <TrackLabel track={task.track} className="shrink-0" />
                      <p className="min-w-0 text-sm leading-[20px] text-fg">
                        {task.action}
                      </p>
                    </div>
                    {sourceParts.length === 0 ? (
                      <Badge variant="status" status="high" className="shrink-0">
                        NO SOURCE
                      </Badge>
                    ) : unverified ? (
                      <Badge variant="status" status="high" className="shrink-0">
                        UNVERIFIED
                      </Badge>
                    ) : null}
                  </div>
                  {sourceParts.length > 0 ? (
                    <ul className="flex flex-col gap-0.5">
                      {sourceParts.map((part, partIdx) => (
                        <li
                          key={`${partIdx}-${part}`}
                          className={[
                            "break-words text-xs leading-4",
                            unverified
                              ? "text-[var(--status-high-fg)]"
                              : "text-fg-muted",
                          ].join(" ")}
                        >
                          {unverified ? "Unverified source: " : "Source: "}
                          {part}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {task.team || task.person ? (
                    <p className="text-xs leading-4 text-fg-muted">
                      {[task.team, task.person].filter(Boolean).join(" · ")}
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {interpretation.guestMessageDraft.trim() ? (
        <div className="flex flex-col gap-2 rounded-[var(--radius-xl)] border border-[var(--divider-medium)] bg-bg p-3">
          <div className="flex items-center justify-between gap-2">
            <Badge variant="brand">GUEST DRAFT</Badge>
            <span className="font-mono text-label-s uppercase text-fg-muted">
              NOT SENT
            </span>
          </div>
          <textarea
            rows={4}
            value={draftText}
            onChange={(e) => {
              setDraftText(e.target.value);
              setDraftMoved(false);
            }}
            aria-label="Guest message draft"
            className="w-full rounded-[var(--radius-lg)] border border-divider bg-bg-secondary p-2 text-sm leading-5 text-fg focus:border-[var(--divider-strong)] focus:bg-bg focus:outline-none"
          />
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <p className="text-xs leading-4 text-fg-muted">
              {draftMoved
                ? "Draft is in the reply box. Review it there and send it yourself."
                : "Suggested draft. Nothing reaches the guest until you send it from the reply box."}
            </p>
            <Button
              variant="secondary"
              size="sm"
              disabled={!draftText.trim()}
              onClick={() => {
                onUseDraft(draftText.trim());
                setDraftMoved(true);
              }}
            >
              Use as reply
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  );
}

export interface CompanyCaseWorkspaceProps {
  cases: CaseSummary[];
  selectedCaseId: string;
  caseTitle: string;
  whatIsGoingOn: string;
  guestName: string;
  guestFirstName: string;
  unitName: string;
  cityName: string;
  channelName: string;
  initialPredefinedMessages: ConversationMessage[];
  /** Simulation start of the case (bundle.startClockIso), Berlin offset. */
  startClockIso?: string;
  /** Cross-checks over data/ for this unit (lib/data-signals.ts), team-only. */
  dataSignals?: AttentionItem[];
}

/** Simulation start used by lib/data (SIMULATION_START_ISO). */
const DEFAULT_START_CLOCK_ISO = "2026-11-28T08:00:00+01:00";

/** Shape of one chat row in the company view. */
interface CompanyChatRow {
  id: string;
  role: "user" | "assistant" | "team";
  text: string;
  timestamp: string;
  /** Staff name for team rows (internal view), when known. */
  sender?: string;
}

function rowFromData(m: ConversationMessage): CompanyChatRow {
  const role = m.isIncoming ? "user" : m.isAutomation ? "assistant" : "team";
  return {
    id: m.id,
    role,
    text: m.body,
    timestamp: chatTimeLabel(m.date),
    sender:
      role === "team" && m.sentBy && !/automatic/i.test(m.sentBy)
        ? m.sentBy
        : undefined,
  };
}

function rowFromSimulated(m: SimulatedMessage): CompanyChatRow {
  return {
    id: m.id,
    role: m.role === "guest" ? "user" : m.role === "assistant" ? "assistant" : "team",
    text: m.body,
    timestamp: chatTimeLabel(m.timeIso),
    sender: m.role === "team" && m.senderLabel !== "Arbio team" ? m.senderLabel : undefined,
  };
}

/** "HH:MM" in Europe/Berlin for an epoch time. */
function berlinClock(ms: number): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Berlin",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(ms));
}

/**
 * Time of the oldest guest message that nobody has answered yet. Before the
 * handover an automatic reply counts as an answer; after it only the team.
 */
function guestWaitingSince(state: StoredCaseState): number | null {
  const msgs = state.simulatedMessages ?? [];
  let since: number | null = null;
  for (const m of msgs) {
    const ms = Date.parse(m.timeIso);
    if (!Number.isFinite(ms)) continue;
    if (m.role === "guest") {
      if (since === null && m.source !== "guest_confirmation") since = ms;
    } else if (m.role === "team" || (m.role === "assistant" && !state.handover)) {
      since = null;
    }
  }
  return since;
}

/** Time of the last message the team (not the automatic reply) sent the guest. */
function lastTeamMessageMs(state: StoredCaseState): number | null {
  const team = (state.simulatedMessages ?? []).filter((m) => m.role === "team");
  const last = team[team.length - 1];
  const ms = last ? Date.parse(last.timeIso) : NaN;
  return Number.isFinite(ms) ? ms : null;
}

/** Data history plus the simulated conversation, as sent to /api/interpret. */
function interpretHistory(
  state: StoredCaseState,
  initial: ConversationMessage[]
): ConversationMessage[] {
  const base = (state.simulationMode ?? "scripted") === "empty" ? [] : initial;
  const conversationId = initial[0]?.conversationId ?? "";
  const channel = initial[0]?.communicationType ?? "";
  return [
    ...base,
    ...(state.simulatedMessages ?? []).map((m) => ({
      id: m.id,
      conversationId,
      body: m.body,
      isIncoming: m.role === "guest",
      isSeen: true,
      status: "sent",
      communicationType: channel,
      isAutomation: m.role === "assistant",
      date: m.timeIso,
      sentBy:
        m.role === "guest" ? null : m.role === "assistant" ? "Auto-reply" : m.senderLabel,
    })),
  ];
}

export function CompanyCaseWorkspace({
  cases,
  selectedCaseId,
  caseTitle,
  whatIsGoingOn,
  guestName,
  guestFirstName,
  unitName,
  cityName,
  channelName,
  initialPredefinedMessages,
  startClockIso = DEFAULT_START_CLOCK_ISO,
  dataSignals = [],
}: CompanyCaseWorkspaceProps) {
  const router = useRouter();
  const [roleView, setRoleView] = useState<RoleView>("Guest Communication");
  const [directChatInput, setDirectChatInput] = useState("");

  // Store for predefined mode
  const storedPre = useCaseStore(selectedCaseId);
  const [bucket, setBucket] = useState<InboxBucket>(() =>
    bucketOf(getCaseStoreState(selectedCaseId))
  );

  /**
   * Clock fallback when the case has no simulated clock yet (company view
   * opened first): the simulation start, or one minute after the latest data
   * message of the simulated day if that is later. Never the wall clock.
   */
  const fallbackClockIso = useMemo(() => {
    const latestToday = initialPredefinedMessages
      .filter((m) => m.date.startsWith(SIMULATED_DAY))
      .map((m) => m.date)
      .sort((a, b) => Date.parse(a) - Date.parse(b))
      .at(-1);
    if (!latestToday) return startClockIso;
    const afterLatest = addMinutesToSimulatedIso(latestToday, 1);
    return Date.parse(afterLatest) > Date.parse(startClockIso)
      ? afterLatest
      : startClockIso;
  }, [initialPredefinedMessages, startClockIso]);

  // First visit: the simulated clock starts here, shared with /guest.
  useEffect(() => {
    initSimulatedClock(selectedCaseId, fallbackClockIso);
  }, [selectedCaseId, fallbackClockIso]);

  /** Current simulated time "HH:MM" of the case. */
  function currentSimTime(): string {
    return simulatedTimeLabel(
      getSimulatedClockIso(getCaseStoreState(selectedCaseId)) ?? fallbackClockIso
    );
  }
  const blueprint = useMemo(
    () =>
      createPatternBlueprint(
        selectedCaseId,
        caseTitle,
        whatIsGoingOn,
        guestFirstName,
        unitName
      ),
    [selectedCaseId, caseTitle, whatIsGoingOn, guestFirstName, unitName]
  );

  // Case interpretation request state.
  const replyInputRef = useRef<HTMLTextAreaElement | null>(null);
  const interpretationStatus = storedPre.interpretationStatus ?? "idle";
  const interpretFetchState: InterpretFetchState | undefined =
    interpretationStatus === "pending"
      ? { state: "loading" }
      : interpretationStatus === "unavailable"
        ? (interpretFailureDetail.get(selectedCaseId) ?? {
            state: "unavailable",
            reason: null,
          })
        : undefined;

  // A new request (possibly started by /guest) makes an older failure detail
  // stale, so it is dropped once the case is pending again.
  useEffect(() => {
    if (interpretationStatus === "pending") {
      interpretFailureDetail.delete(selectedCaseId);
    }
  }, [interpretationStatus, selectedCaseId]);

  // Interpret the selected case once per session if nothing is stored yet.
  // The guest view stores an interpretation after handover; this covers cases
  // opened directly in the company view.
  useEffect(() => {
    if (storedPre.interpretation) return;
    // Only from "idle": pending is running (maybe started by /guest), and
    // unavailable waits for an explicit "Try again".
    if (interpretationStatus !== "idle") return;
    void requestInterpretation(
      selectedCaseId,
      interpretHistory(getCaseStoreState(selectedCaseId), initialPredefinedMessages)
    );
  }, [
    selectedCaseId,
    storedPre.interpretation,
    interpretationStatus,
    initialPredefinedMessages,
  ]);

  function handleUseInterpretationDraft(text: string) {
    setDirectChatInput(text);
    replyInputRef.current?.focus();
  }

  const activePlanActivated = storedPre.planActivated;
  const activeDispatchApproved = storedPre.dispatchApproved;
  const activeTickets = storedPre.tickets;
  const activeProgress = storedPre.progress;
  const activePendingDrafts = storedPre.pendingGuestUpdates;
  // Severity: situations.json has no priority field, so it is never derived
  // from the case id. It comes from the stored interpretation, otherwise the
  // dot shows "triage pending".
  const activeSeverity: Severity | null =
    storedPre.interpretation?.severity ?? null;
  const activePatternLabel = blueprint.patternLabel;

  // Chat column: the last data messages (unless the simulation started
  // empty) plus the simulated conversation from lib/case-store (guest
  // messages, auto-replies, handover intro, event messages, team replies and
  // approved updates). Each store message appears once, by id.
  const activeMessages: CompanyChatRow[] = [
    ...((storedPre.simulationMode ?? "scripted") === "empty"
      ? []
      : initialPredefinedMessages.slice(-8).map(rowFromData)),
    ...(storedPre.simulatedMessages ?? []).map(rowFromSimulated),
  ];

  const visibleTickets =
    roleView === "All Roles" || roleView === "Guest Communication"
      ? activeTickets
      : activeTickets.filter((t) => t.team === roleView);

  // One closure rule for both modes (lib/case-closure.ts) and the
  // "needs attention" checks on the simulated case clock.
  const closureStatus = evaluateCaseClosure({
    tickets: activeTickets,
    dispatched: activeDispatchApproved,
    guestConfirmed: storedPre.guestConfirmed,
    guestToldFixed: Boolean(activeProgress?.awaitingGuestConfirmation),
  });
  const simulatedNowIso =
    getSimulatedClockIso(storedPre) ?? fallbackClockIso;
  const attentionItems: AttentionItem[] = [
    ...evaluateAttention({
      tickets: activeTickets,
      dispatched: activeDispatchApproved,
      severity: activeSeverity ?? "unclear",
      nowMs: Date.parse(simulatedNowIso),
      guestWaitingSinceMs: guestWaitingSince(storedPre),
      emergency: blueprint.patternId === "safety_emergency",
      lastGuestUpdateMs: lastTeamMessageMs(storedPre),
      settled: storedPre.guestConfirmed,
      formatTime: berlinClock,
    }),
    ...dataSignals,
  ];

  // Bucket of every case from its stored state: a handed-over case is in
  // progress, a case the guest confirmed is resolved.
  const currentBucket: InboxBucket = bucketOf(storedPre);
  const bucketCounts: Record<InboxBucket, number> = {
    new: 0,
    in_progress: 0,
    resolved: 0,
    archived: 0,
  };
  for (const c of cases) {
    const b = c.id === selectedCaseId ? currentBucket : bucketOf(getCaseStoreState(c.id));
    bucketCounts[b] += 1;
  }

  // Follow the selected case when it moves to another bucket.
  useEffect(() => {
    setBucket(currentBucket);
  }, [currentBucket, selectedCaseId]);

  function handleGenerateDrafts() {
    // Times come from the conversation (data plus simulated messages) and the
    // simulated clock, not fixed S01 values: first guest message of the
    // simulated day = reported, the clock = updated.
    const history = interpretHistory(
      getCaseStoreState(selectedCaseId),
      initialPredefinedMessages
    );
    const now = currentSimTime();
    const firstGuest = history.find(
      (m) => m.isIncoming && m.date.startsWith(SIMULATED_DAY)
    );
    const reportedTime = firstGuest ? simulatedTimeLabel(firstGuest.date) : now;
    const initialProgress: GuestProgressState = {
      ...blueprint.initialProgress,
      reportedTime,
      // Only a plan that knows the cause stamps it, at the simulated time.
      causeFoundTime: blueprint.initialProgress.causeFoundTime
        ? `TODAY ${now}`
        : undefined,
      lastUpdatedAt: now,
    };
    activateParallelPlan(
      selectedCaseId,
      blueprint.initialTickets,
      initialProgress,
      false
    );
  }

  function handleApproveDispatch() {
    approveAllTicketsDispatch(selectedCaseId);
    setBucket("in_progress");
  }

  function handleDirectSend() {
    const trimmed = directChatInput.trim();
    if (!trimmed) return;
    setDirectChatInput("");
    // Stored in lib/case-store (simulated conversation), so both views render
    // it once. Time: the case's simulated clock, at least one minute after
    // the latest simulated message; never the wall clock.
    appendTeamGuestMessage(
      selectedCaseId,
      trimmed,
      nextSimulatedReplyIso(selectedCaseId, fallbackClockIso)
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-1 bg-bg">
      {/* LEFT SIDEBAR: INBOX BUCKETS (New / In Progress / Resolved / Archived) */}
      <aside className="hidden md:flex w-[256px] shrink-0 flex-col justify-between border-r border-divider bg-bg-secondary/60 px-4 py-5">
        <div className="flex flex-col gap-5">
          <div className="flex items-center justify-between px-2">
            <div className="flex items-center gap-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/arbio-logo.svg" alt="Arbio" className="h-5 w-auto" />
              <Badge variant="neutral">PRE</Badge>
            </div>
          </div>

          <nav aria-label="Case inbox status" className="flex flex-col gap-1">
            {(
              [
                { id: "new", label: "New cases" },
                { id: "in_progress", label: "In progress" },
                { id: "resolved", label: "Resolved" },
                { id: "archived", label: "Archived" },
              ] as const
            ).map((item) => {
              const isActive = bucket === item.id;
              const count = bucketCounts[item.id];
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setBucket(item.id)}
                  className={[
                    "flex w-full items-center justify-between gap-2 rounded-[var(--radius-xl)] px-3 py-2.5 text-left text-sm transition-colors cursor-pointer",
                    isActive
                      ? "bg-bg font-medium text-fg"
                      : "text-fg-subtle hover:bg-bg-tint hover:text-fg",
                  ].join(" ")}
                >
                  <span>{item.label}</span>
                  {count > 0 ? (
                    <span
                      className={[
                        "rounded-[var(--radius-pill)] px-2 py-0.5 font-mono text-label-s tabular-nums",
                        item.id === "new" && count > 0
                          ? "bg-brand text-[var(--text-on-brand)]"
                          : "bg-bg-secondary text-fg-muted",
                      ].join(" ")}
                    >
                      {count}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>

          {/* Compact Case List with Traffic-Light Severity Dots */}
          {bucket !== "archived" ? (
            <div className="flex flex-col gap-1.5 border-t border-divider pt-4">
                <div className="flex max-h-[340px] flex-col gap-1 overflow-y-auto pr-0.5">
                  {cases.map((c) => {
                    const isSelected = c.id === selectedCaseId;
                    const sev: Severity | null = isSelected
                      ? activeSeverity
                      : (getCaseStoreState(c.id).interpretation?.severity ??
                        null);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() =>
                          router.push(`/company?pre=1&case=${encodeURIComponent(c.id)}`)
                        }
                        className={[
                          "flex w-full items-start gap-2.5 rounded-[var(--radius-xl)] px-3 py-2.5 text-left transition-colors cursor-pointer",
                          isSelected
                            ? "bg-bg text-fg"
                            : "text-fg-subtle hover:bg-bg-tint hover:text-fg",
                        ].join(" ")}
                      >
                        <div className="pt-1.5">
                          <SeverityDot severity={sev} />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-medium text-fg">
                            {c.id} · {c.unitName}
                          </p>
                          <p className="truncate text-xs text-fg-subtle">
                            {c.title}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
            </div>
          ) : null}
        </div>

        <div className="flex flex-col gap-1.5 border-t border-divider pt-4">
          <Link
            href="/stays"
            className="flex items-center justify-between rounded-[var(--radius-xl)] border border-divider bg-bg px-3 py-2 font-mono text-label-s uppercase text-fg hover:bg-bg-tint"
          >
            <span>LIVE GUEST</span>
            <span>/STAYS</span>
          </Link>
          <Link
            href="/company"
            className="flex items-center justify-between rounded-[var(--radius-xl)] border border-divider bg-bg px-3 py-2 font-mono text-label-s uppercase text-fg-subtle hover:bg-bg-tint hover:text-fg"
          >
            <span>LIVE INBOX</span>
            <span>/COMPANY</span>
          </Link>
        </div>
      </aside>

      {/* MAIN AREA: TOP ROLE SELECTOR + 2-COLUMN OPERATOR / CHAT SPLIT */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Role Bar */}
        <div className="flex items-center justify-between gap-4 border-b border-divider bg-bg px-6 py-3 flex-wrap">
          <div className="flex items-center gap-2 flex-wrap">
            {ROLES.map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRoleView(r)}
                className={[
                  "inline-flex h-8 items-center rounded-[var(--radius-pill)] px-3 font-mono text-label-s uppercase transition-colors cursor-pointer",
                  roleView === r
                    ? "bg-inverse text-fg-inverse"
                    : "border border-divider bg-bg text-fg-subtle hover:bg-bg-tint hover:text-fg",
                ].join(" ")}
              >
                {r}
              </button>
            ))}
          </div>
        </div>

        {bucket === "archived" ? (
          <main className="flex flex-1 items-center justify-center p-8">
            <Card
              surface="secondary"
              density="default"
              className="max-w-md text-center"
            >
              <h2 className="font-display text-h3 font-normal text-fg">
                No archived cases
              </h2>
              <p className="mt-1.5 text-sm text-fg-subtle">
                Closed and archived cases are hidden from the active inbox.
              </p>
            </Card>
          </main>
        ) : (
          /* 2-COLUMN SPLIT: LEFT OPERATOR ROOM + RIGHT LIVE CHAT & STATUS */
          <div className="grid min-h-0 flex-1 grid-cols-1 xl:grid-cols-[minmax(0,1fr)_380px]">
            {/* LEFT: OPERATOR ROOM (Summary + Next Step Sub-Tickets) */}
            <main className="flex min-w-0 flex-col gap-5 p-6">
              {/* Case Title Row with Traffic-Light Dot */}
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-3">
                  <SeverityDot severity={activeSeverity} />
                  <div>
                    <h1 className="font-display text-h2 font-normal text-fg">
                      {`${selectedCaseId} · ${unitName}`}
                    </h1>
                    <p className="text-sm text-fg-subtle">
                      {`${guestName} · ${cityName} — ${caseTitle}`}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <ChannelBadge channel={channelName} />
                  <SeverityBadge severity={activeSeverity} />
                </div>
              </div>

              {/* Dark Arbio Summary Card */}
              <div className="flex flex-col gap-4 rounded-[var(--radius-card)] bg-inverse p-5 text-fg-inverse">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-brand font-mono text-label-s text-[var(--text-on-brand)]">
                      A
                    </span>
                    <span className="font-display text-lead font-normal">
                      {activePatternLabel}
                    </span>
                  </div>
                  <span className="font-mono text-label-s uppercase opacity-75">
                    {activeTickets.length === 0
                      ? "NO TICKETS YET"
                      : `${activeTickets.filter((t) => t.status === "done").length}/${activeTickets.length} DONE`}
                  </span>
                </div>

                <p className="text-sm leading-[21px] opacity-85">
                  {activeProgress?.guestStatusLine ?? whatIsGoingOn}
                </p>

                <div className="flex items-center justify-between gap-2 rounded-[var(--radius-xl)] bg-[var(--color-dark-60)] px-3.5 py-2.5 flex-wrap">
                  <span className="text-sm leading-[21px] opacity-80">
                    {!activePlanActivated
                      ? "Next step: generate sub-tickets."
                      : !activeDispatchApproved
                        ? `${activeTickets.length} sub-tickets ready for approval.`
                        : "Dispatched to departments."}
                  </span>
                  {!activePlanActivated ? (
                    <Button
                      variant="highlight"
                      size="sm"
                      onClick={handleGenerateDrafts}
                    >
                      Generate draft tickets
                    </Button>
                  ) : !activeDispatchApproved ? (
                    <Button
                      variant="highlight"
                      size="sm"
                      onClick={handleApproveDispatch}
                    >
                      Approve & dispatch all
                    </Button>
                  ) : (
                    <Badge variant="brand">ACTIVE</Badge>
                  )}
                </div>
              </div>

              <CaseClosureCard closure={closureStatus} attention={attentionItems} />

              {/* Case interpretation from /api/interpret (predefined cases) */}
              <InterpretationPanel
                  caseId={selectedCaseId}
                  interpretation={storedPre.interpretation}
                  source={storedPre.interpretationSource}
                  fetchState={interpretFetchState}
                  onRequest={() =>
                    void requestInterpretation(
                      selectedCaseId,
                      interpretHistory(
                        getCaseStoreState(selectedCaseId),
                        initialPredefinedMessages
                      )
                    )
                  }
                  onUseDraft={handleUseInterpretationDraft}
                />

              {/* Sub-Tickets List (Collapsible Drafts / Active Tasks) */}
              {activePlanActivated ? (
                <section className="flex flex-col gap-2.5">
                  <div className="flex items-center justify-between">
                    <h2 className="font-display text-h3 font-normal text-fg">
                      Sub-tickets ({visibleTickets.length})
                    </h2>
                    <span className="text-xs leading-4 text-fg-muted">
                      Select a ticket to expand or reply.
                    </span>
                  </div>
                  {visibleTickets.map((ticket) => (
                    <CollapsibleSubTicket
                      key={ticket.id}
                      ticket={ticket}
                      dispatchApproved={activeDispatchApproved}
                      presets={presetsFor(
                        selectedCaseId,
                        ticket.team,
                        storedPre.appliedEventIds
                      )}
                      onSetStatus={(status) =>
                        updateTicketStatusInStore(
                          selectedCaseId,
                          ticket.id,
                          status,
                          currentSimTime()
                        )
                      }
                      onSubmitReply={(internalReply) =>
                        submitDepartmentReply(
                          selectedCaseId,
                          ticket.id,
                          internalReply,
                          currentSimTime()
                        )
                      }
                    />
                  ))}
                </section>
              ) : null}
            </main>

            {/* RIGHT COLUMN: GUEST STATUS OVERVIEW + LIVE CHAT & APPROVALS */}
            <aside className="flex flex-col border-t xl:border-t-0 xl:border-l border-divider bg-bg-secondary/40">
              {/* Compact Guest Status Strip */}
              <div className="border-b border-divider bg-bg px-5 py-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-display text-lead font-normal text-fg">
                    Guest chat & status
                  </span>
                  <Badge variant={activeProgress ? "brand" : "neutral"}>
                    {activeProgress
                      ? `STEP ${Math.min(activeProgress.currentStep + 1, 5)}/5`
                      : "OPEN"}
                  </Badge>
                </div>
                {activeProgress ? (
                  <p className="mt-1 text-xs leading-4 text-fg-subtle">
                    {GUEST_ROADMAP_STEPS[activeProgress.currentStep]}
                  </p>
                ) : null}
                {activeProgress ? (
                  <div className="mt-3 flex items-center gap-1.5">
                    {GUEST_ROADMAP_STEPS.map((step, idx) => (
                      <div
                        key={step}
                        title={step}
                        className={[
                          "h-1.5 flex-1 rounded-full",
                          idx < activeProgress.currentStep
                            ? "bg-inverse"
                            : idx === activeProgress.currentStep
                              ? "bg-brand border border-inverse"
                              : "bg-bg-soft",
                        ].join(" ")}
                      />
                    ))}
                  </div>
                ) : null}
              </div>

              {/* Pending Guest Drafts waiting for Guest Comm approval */}
              {activePendingDrafts.length > 0 ? (
                <div className="flex flex-col gap-2.5 border-b border-divider bg-bg-secondary p-4">
                  {activePendingDrafts.map((draft) => (
                    <PendingGuestDraftItem
                      key={draft.id}
                      draft={draft}
                      onApprove={(edited) =>
                        approveGuestUpdateDraft(
                          selectedCaseId,
                          draft.id,
                          edited
                        )
                      }
                      onDismiss={() =>
                        dismissGuestUpdateDraft(selectedCaseId, draft.id)
                      }
                    />
                  ))}
                </div>
              ) : null}

              {/* Scrollable Guest Chat History */}
              <div className="flex flex-1 flex-col gap-2.5 overflow-y-auto p-4 max-h-[520px]">
                {activeMessages.map((m) => {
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
                        {m.text}
                      </div>
                      <span className="font-mono text-label-s uppercase tabular-nums text-fg-muted">
                        {isGuest
                          ? `GUEST · ${m.timestamp}`
                          : m.role === "team"
                            ? `${m.sender ? m.sender.split(/\s+/)[0] : "TEAM"} · ${m.timestamp}`
                            : `AUTO · ${m.timestamp}`}
                      </span>
                    </div>
                  );
                })}
              </div>

              {/* Direct Operator Reply Box */}
              <div className="border-t border-divider bg-bg p-3">
                <div className="flex items-end gap-2 rounded-[var(--radius-2xl)] border border-[var(--divider-medium)] bg-bg p-1.5 pl-3 focus-within:border-[var(--divider-strong)]">
                  <textarea
                    ref={replyInputRef}
                    rows={1}
                    aria-label="Reply to guest"
                    value={directChatInput}
                    onChange={(e) => setDirectChatInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        handleDirectSend();
                      }
                    }}
                    placeholder="Reply directly to guest..."
                    className="flex-1 resize-none bg-transparent py-1.5 text-sm text-fg placeholder:text-fg-muted focus:outline-none"
                  />
                  <Button
                    variant="highlight"
                    size="sm"
                    disabled={!directChatInput.trim()}
                    onClick={handleDirectSend}
                  >
                    Send
                  </Button>
                </div>
              </div>
            </aside>
          </div>
        )}
      </div>
    </div>
  );
}
