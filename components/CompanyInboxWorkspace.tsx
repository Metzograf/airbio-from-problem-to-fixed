"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { CaseSummary, ConversationMessage } from "@/lib/data";
import type { CaseInterpretation, TaskItem } from "@/lib/schemas";
import type {
  LiveCaseState,
  LivePendingGuestDraft,
} from "@/lib/live-demo-store";
import {
  activateParallelPlan,
  approveAllTicketsDispatch,
  approveGuestUpdateDraft,
  dismissGuestUpdateDraft,
  appendTeamGuestMessage,
  getCaseStoreState,
  markInterpretationPending,
  markInterpretationUnavailable,
  recordCaseInterpretation,
  submitDepartmentReply,
  updateTicketStatusInStore,
  useCaseStore,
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
  buttonClasses,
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
const S01_UNIT_NAME = "Lindenhof Loft 31";
const S01_QUICK_REPLIES_BY_TEAM: Record<ArbioTeam, string[]> = {
  "Property Management": [
    "Haustechnik Kowalczyk can come today at 16:00 with the weekend surcharge (180 EUR call-out plus hours), or Monday 08:00 at the normal rate.",
    "Ignition electrode broken, part arrives Monday. No safe temporary fix.",
    "Owner out of office until Monday 30 November. Owner wants a call before any repair over 300 EUR.",
  ],
  "Central Ops": ["Availability check: no free Berlin unit for tonight."],
  "Guest Communication": [],
  "Guest Experience": [],
};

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

  const source = p.source === "gemini" ? "gemini" : "fixture";
  // The offline fixture describes S01. Never show it on another case.
  if (source === "fixture" && caseId !== S01_CASE_ID) {
    return {
      kind: "unavailable",
      reason: "The offline sample interpretation covers S01 only.",
    };
  }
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

export interface CompanyInboxWorkspaceProps {
  mode: "live" | "predefined";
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
}

export function CompanyInboxWorkspace({
  mode,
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
}: CompanyInboxWorkspaceProps) {
  const router = useRouter();
  const [bucket, setBucket] = useState<InboxBucket>("new");
  const [roleView, setRoleView] = useState<RoleView>("Guest Communication");
  const [liveCase, setLiveCase] = useState<LiveCaseState | null>(null);
  const [busy, setBusy] = useState(false);
  const [directChatInput, setDirectChatInput] = useState("");
  const [liveNotice, setLiveNotice] = useState<{
    label: string;
    text: string;
  } | null>(null);
  const [predefinedLocalMsgs, setPredefinedLocalMsgs] = useState<
    Array<{ id: string; role: "user" | "assistant" | "team"; text: string; timestamp: string }>
  >(() =>
    initialPredefinedMessages.slice(-8).map((m) => ({
      id: m.id,
      role: m.isIncoming ? "user" : m.isAutomation ? "assistant" : "team",
      text: m.body,
      timestamp: m.date.slice(11, 16),
    }))
  );

  // Store for predefined mode
  const storedPre = useCaseStore(selectedCaseId);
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

  // Case interpretation request state (predefined mode only; the live case
  // from /demo has no case id in data/ to interpret against).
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
    if (mode !== "predefined") return;
    if (storedPre.interpretation) return;
    // Only from "idle": pending is running (maybe started by /guest), and
    // unavailable waits for an explicit "Try again".
    if (interpretationStatus !== "idle") return;
    void requestInterpretation(selectedCaseId, initialPredefinedMessages);
  }, [
    mode,
    selectedCaseId,
    storedPre.interpretation,
    interpretationStatus,
    initialPredefinedMessages,
  ]);

  function handleUseInterpretationDraft(text: string) {
    setDirectChatInput(text);
    replyInputRef.current?.focus();
  }

  // Sync predefined messages when switching cases
  useEffect(() => {
    setPredefinedLocalMsgs(
      initialPredefinedMessages.slice(-8).map((m) => ({
        id: m.id,
        role: m.isIncoming ? "user" : m.isAutomation ? "assistant" : "team",
        text: m.body,
        timestamp: m.date.slice(11, 16),
      }))
    );
  }, [selectedCaseId, initialPredefinedMessages]);

  // Poll /api/live-cases in live mode
  const fetchLive = useCallback(async () => {
    if (mode !== "live") return;
    try {
      const res = await fetch("/api/live-cases", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { liveCase: LiveCaseState | null };
      setLiveCase(data.liveCase);
    } catch {
      // ignore transient errors
    }
  }, [mode]);

  useEffect(() => {
    if (mode !== "live") return;
    void fetchLive();
    const interval = setInterval(() => void fetchLive(), 2000);
    return () => clearInterval(interval);
  }, [mode, fetchLive]);

  async function postLiveAction(payload: Record<string, unknown>) {
    setBusy(true);
    try {
      const res = await fetch("/api/live-cases", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        const data = (await res.json()) as { liveCase: LiveCaseState | null };
        setLiveCase(data.liveCase);
      }
    } finally {
      setBusy(false);
    }
  }

  // Unified case projection for both LIVE and PREDEFINED modes
  const activePlanActivated =
    mode === "live"
      ? Boolean(liveCase?.planActivated)
      : storedPre.planActivated;
  const activeDispatchApproved =
    mode === "live"
      ? Boolean(liveCase?.dispatchApproved)
      : storedPre.dispatchApproved;
  const activeTickets =
    mode === "live" ? (liveCase?.tickets ?? []) : storedPre.tickets;
  const activeProgress =
    mode === "live" ? (liveCase?.progress ?? null) : storedPre.progress;
  const activePendingDrafts =
    mode === "live"
      ? (liveCase?.pendingGuestUpdates ?? [])
      : storedPre.pendingGuestUpdates;
  // Severity: situations.json has no priority field, so it is never derived
  // from the case id. Predefined cases use the stored interpretation; the live
  // case uses the severity its store reports. Otherwise: triage pending.
  const activeSeverity: Severity | null =
    mode === "live"
      ? (liveCase?.severity ?? null)
      : (storedPre.interpretation?.severity ?? null);
  const presetsEnabled =
    mode === "live"
      ? liveCase?.unitName === S01_UNIT_NAME
      : selectedCaseId === S01_CASE_ID;
  const activePatternLabel =
    mode === "live"
      ? (liveCase?.patternLabel ?? "Incoming Guest Case")
      : blueprint.patternLabel;

  const activeMessages =
    mode === "live"
      ? (liveCase?.messages ?? [])
      : [
          ...predefinedLocalMsgs,
          ...storedPre.approvedGuestMessages.map((m) => ({
            id: m.id,
            role: "team" as const,
            text: m.text,
            timestamp: m.time,
          })),
        ];

  const visibleTickets =
    roleView === "All Roles" || roleView === "Guest Communication"
      ? activeTickets
      : activeTickets.filter((t) => t.team === roleView);

  // Determine which bucket the current case belongs to
  const currentBucket: InboxBucket = activeProgress?.currentStep === 4
    ? "resolved"
    : activeDispatchApproved
      ? "in_progress"
      : "new";

  const bucketCounts = {
    new:
      mode === "live"
        ? liveCase && currentBucket === "new"
          ? 1
          : 0
        : currentBucket === "new"
          ? cases.length
          : Math.max(0, cases.length - 1),
    in_progress:
      mode === "live"
        ? liveCase && currentBucket === "in_progress"
          ? 1
          : 0
        : currentBucket === "in_progress"
          ? 1
          : 0,
    resolved:
      mode === "live"
        ? liveCase && currentBucket === "resolved"
          ? 1
          : 0
        : currentBucket === "resolved"
          ? 1
          : 0,
    archived: 0,
  };

  function handleGenerateDrafts() {
    if (mode === "live") {
      void postLiveAction({ action: "generate_plan" });
    } else {
      // Times come from the case conversation in data/, not fixed S01 values:
      // first guest message today = reported, latest team message = updated.
      const todays = initialPredefinedMessages.filter((m) =>
        m.date.startsWith("2026-11-28")
      );
      const firstGuest = todays.find((m) => m.isIncoming);
      const lastTeam = [...todays]
        .reverse()
        .find((m) => !m.isIncoming && !m.isAutomation);
      const reportedTime = firstGuest
        ? firstGuest.date.slice(11, 16)
        : (todays[0]?.date.slice(11, 16) ?? "");
      const initialProgress: GuestProgressState = {
        ...blueprint.initialProgress,
        reportedTime,
        lastUpdatedAt: lastTeam ? lastTeam.date.slice(11, 16) : reportedTime,
      };
      activateParallelPlan(
        selectedCaseId,
        blueprint.initialTickets,
        initialProgress,
        false
      );
    }
  }

  function handleApproveDispatch() {
    if (mode === "live") {
      void postLiveAction({ action: "approve_dispatch" });
    } else {
      approveAllTicketsDispatch(selectedCaseId);
    }
    setBucket("in_progress");
  }

  function handleDirectSend() {
    const trimmed = directChatInput.trim();
    if (!trimmed) return;
    setDirectChatInput("");

    if (mode === "live") {
      void postLiveAction({ action: "send_team_message", text: trimmed });
    } else {
      // Stored in lib/case-store, so the /guest view renders it as a team
      // message. The company chat shows it from the same store entry
      // (approvedGuestMessages), so it is not added locally as well.
      appendTeamGuestMessage(selectedCaseId, trimmed, nextSimulatedTime());
    }
  }

  /**
   * Time for a team reply in predefined mode, on the simulated day: one
   * minute after the latest message of 28.11. known here, so the guest chat
   * keeps its order. Wall-clock time only when the case has no message that
   * day.
   */
  function nextSimulatedTime(): string {
    const times = [
      ...initialPredefinedMessages
        .filter((m) => m.date.startsWith("2026-11-28"))
        .map((m) => m.date.slice(11, 16)),
      ...storedPre.approvedGuestMessages.map((m) => m.time),
    ].filter((t) => /^\d{2}:\d{2}$/.test(t));
    if (times.length === 0) {
      return new Intl.DateTimeFormat("en-GB", {
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date());
    }
    const latest = times.sort().at(-1) as string;
    const total = Math.min(
      Number(latest.slice(0, 2)) * 60 + Number(latest.slice(3, 5)) + 1,
      23 * 60 + 59
    );
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
  }

  /**
   * Guarded live reset: sends the version this view last saw. If /demo or
   * another tab changed the case since, the server answers 409; nothing is
   * reset, a calm notice explains it, and the latest version is loaded.
   */
  async function handleLiveReset() {
    if (!liveCase) return;
    setBusy(true);
    setLiveNotice(null);
    try {
      const res = await fetch("/api/live-cases", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "reset",
          ifUpdatedAt: liveCase.updatedAt,
        }),
      });
      if (res.status === 409) {
        setLiveNotice({
          label: "CASE CHANGED",
          text: "The case changed since you loaded it. The latest version is shown now. Reset again if you still want to clear it.",
        });
        await fetchLive();
        return;
      }
      if (res.ok) {
        const data = (await res.json()) as { liveCase: LiveCaseState | null };
        setLiveCase(data.liveCase);
      }
    } catch {
      setLiveNotice({
        label: "RESET FAILED",
        text: "The reset did not go through. Please try again.",
      });
    } finally {
      setBusy(false);
    }
  }

  const hasActiveCase = mode === "predefined" || Boolean(liveCase);

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-1 bg-bg">
      {/* LEFT SIDEBAR: INBOX BUCKETS (New / In Progress / Resolved / Archived) */}
      <aside className="hidden md:flex w-[256px] shrink-0 flex-col justify-between border-r border-divider bg-bg-secondary/60 px-4 py-5">
        <div className="flex flex-col gap-5">
          <div className="flex items-center justify-between px-2">
            <div className="flex items-center gap-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/arbio-logo.svg" alt="Arbio" className="h-5 w-auto" />
              <Badge variant={mode === "live" ? "brand" : "neutral"}>
                {mode === "live" ? "LIVE" : "PRE"}
              </Badge>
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
              {mode === "live" ? (
                liveCase ? (
                  <div className="flex items-start gap-2.5 rounded-[var(--radius-xl)] bg-bg p-3">
                    <div className="pt-1">
                      <SeverityDot severity={liveCase.severity} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-fg">
                        {liveCase.id} · {liveCase.unitName}
                      </p>
                      <p className="mt-0.5 truncate text-xs text-fg-subtle">
                        {liveCase.messages.filter((m) => m.role === "user").slice(-1)[0]?.text ??
                          liveCase.patternLabel}
                      </p>
                    </div>
                  </div>
                ) : (
                  <p className="px-2 text-xs text-fg-muted">
                    Waiting for live case from /demo
                  </p>
                )
              ) : (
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
              )}
            </div>
          ) : null}
        </div>

        <div className="flex flex-col gap-1.5 border-t border-divider pt-4">
          <Link
            href="/demo"
            className="flex items-center justify-between rounded-[var(--radius-xl)] border border-divider bg-bg px-3 py-2 font-mono text-label-s uppercase text-fg hover:bg-bg-tint"
          >
            <span>MOBILE DEMO</span>
            <span>/DEMO</span>
          </Link>
          <Link
            href={
              mode === "live"
                ? `/company?pre=1&case=${encodeURIComponent(selectedCaseId)}`
                : "/company"
            }
            className="flex items-center justify-between rounded-[var(--radius-xl)] border border-divider bg-bg px-3 py-2 font-mono text-label-s uppercase text-fg-subtle hover:bg-bg-tint hover:text-fg"
          >
            <span>{mode === "live" ? "PREDEFINED" : "LIVE MODE"}</span>
            <span>{mode === "live" ? "?PRE=1" : "LIVE"}</span>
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

          {mode === "live" && liveCase ? (
            <Button
              variant="tertiary"
              size="sm"
              disabled={busy}
              onClick={() => void handleLiveReset()}
            >
              Reset live
            </Button>
          ) : null}
        </div>

        {mode === "live" && liveNotice ? (
          <div
            role="status"
            className="flex items-start justify-between gap-3 border-b border-divider bg-bg-secondary px-6 py-2.5"
          >
            <div className="flex min-w-0 flex-col gap-1">
              <span className="font-mono text-label-s uppercase text-fg-muted">
                {liveNotice.label}
              </span>
              <p className="text-sm leading-[20px] text-fg-subtle">
                {liveNotice.text}
              </p>
            </div>
            <Button
              variant="tertiary"
              size="sm"
              onClick={() => setLiveNotice(null)}
            >
              Dismiss
            </Button>
          </div>
        ) : null}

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
        ) : !hasActiveCase ? (
          <main className="flex flex-1 items-center justify-center p-8">
            <Card
              surface="secondary"
              density="default"
              className="flex max-w-lg flex-col items-center gap-3 py-12 text-center"
            >
              <h2 className="font-display text-h2 font-normal text-fg">
                Waiting for live messages from /demo
              </h2>
              <p className="text-sm leading-[21px] text-fg-subtle">
                Open /demo on your phone or in a second tab. As soon as a guest
                writes or escalates, the case appears here with its traffic-light
                priority, draft sub-tickets, and live chat.
              </p>
              <div className="flex items-center gap-2 pt-2">
                <Link
                  href="/demo?demo=1"
                  className={buttonClasses({ variant: "highlight", size: "sm" })}
                >
                  Open /demo?demo=1
                </Link>
                <Link
                  href={`/company?pre=1&case=${encodeURIComponent(selectedCaseId)}`}
                  className={buttonClasses({ variant: "tertiary", size: "sm" })}
                >
                  Open predefined cases
                </Link>
              </div>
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
                      {mode === "live"
                        ? `${liveCase?.id} · ${liveCase?.unitName}`
                        : `${selectedCaseId} · ${unitName}`}
                    </h1>
                    <p className="text-sm text-fg-subtle">
                      {mode === "live"
                        ? `${liveCase?.guestName} · ${liveCase?.cityName}`
                        : `${guestName} · ${cityName} — ${caseTitle}`}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <ChannelBadge
                    channel={mode === "live" ? "direct" : channelName}
                  />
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
                    {activeTickets.filter((t) => t.status === "done").length}/
                    {activeTickets.length} DONE
                  </span>
                </div>

                <p className="text-sm leading-[21px] opacity-85">
                  {activeProgress?.guestStatusLine ??
                    (mode === "live"
                      ? liveCase?.messages
                          .filter((m) => m.role === "user")
                          .slice(-1)[0]?.text
                      : whatIsGoingOn)}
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
                      disabled={busy}
                      onClick={handleGenerateDrafts}
                    >
                      Generate draft tickets
                    </Button>
                  ) : !activeDispatchApproved ? (
                    <Button
                      variant="highlight"
                      size="sm"
                      disabled={busy}
                      onClick={handleApproveDispatch}
                    >
                      Approve & dispatch all
                    </Button>
                  ) : (
                    <Badge variant="brand">ACTIVE</Badge>
                  )}
                </div>
              </div>

              {/* Case interpretation from /api/interpret (predefined cases) */}
              {mode === "predefined" ? (
                <InterpretationPanel
                  caseId={selectedCaseId}
                  interpretation={storedPre.interpretation}
                  source={storedPre.interpretationSource}
                  fetchState={interpretFetchState}
                  onRequest={() =>
                    void requestInterpretation(
                      selectedCaseId,
                      initialPredefinedMessages
                    )
                  }
                  onUseDraft={handleUseInterpretationDraft}
                />
              ) : null}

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
                      presets={
                        presetsEnabled
                          ? (S01_QUICK_REPLIES_BY_TEAM[ticket.team] ?? [])
                          : []
                      }
                      onSetStatus={(status) =>
                        mode === "live"
                          ? void postLiveAction({
                              action: "update_ticket",
                              ticketId: ticket.id,
                              status,
                            })
                          : updateTicketStatusInStore(
                              selectedCaseId,
                              ticket.id,
                              status
                            )
                      }
                      onSubmitReply={(internalReply) =>
                        mode === "live"
                          ? void postLiveAction({
                              action: "department_reply",
                              ticketId: ticket.id,
                              internalReply,
                            })
                          : submitDepartmentReply(
                              selectedCaseId,
                              ticket.id,
                              internalReply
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
                        mode === "live"
                          ? void postLiveAction({
                              action: "approve_draft",
                              draftId: draft.id,
                              editedText: edited,
                            })
                          : approveGuestUpdateDraft(
                              selectedCaseId,
                              draft.id,
                              edited
                            )
                      }
                      onDismiss={() =>
                        mode === "live"
                          ? void postLiveAction({
                              action: "dismiss_draft",
                              draftId: draft.id,
                            })
                          : dismissGuestUpdateDraft(selectedCaseId, draft.id)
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
                            ? `TEAM · ${m.timestamp}`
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
                    disabled={!directChatInput.trim() || busy}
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
