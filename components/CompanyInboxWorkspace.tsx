"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { CaseSummary, ConversationMessage } from "@/lib/data";
import type {
  LiveCaseState,
  LivePendingGuestDraft,
} from "@/lib/live-demo-store";
import {
  activateParallelPlan,
  approveAllTicketsDispatch,
  approveGuestUpdateDraft,
  dismissGuestUpdateDraft,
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

const QUICK_REPLIES_BY_TEAM: Record<ArbioTeam, string[]> = {
  "Property Management": [
    "Delivered second portable heater to Loft 31.",
    "Haustechnik Kowalczyk confirmed 16:00 today (180 EUR weekend surcharge).",
    "Ignition electrode broken, part arrives Monday. Backup flat ready at 17:30.",
  ],
  "Central Ops": [
    "Backup apartment in Berlin held and ready for move-in at 17:30.",
    "Relocation completed and new door codes activated.",
  ],
  "Guest Communication": [
    "Confirmed entry window with guest, no entry without approval.",
  ],
  "Guest Experience": [
    "Approved fair partial refund within weekend guidelines.",
  ],
};

function SeverityDot({ severity }: { severity: "urgent" | "high" | "medium" | "low" }) {
  const colorClass =
    severity === "urgent"
      ? "bg-[var(--status-urgent-fg)]"
      : severity === "high"
        ? "bg-[var(--status-high-fg)]"
        : "bg-[var(--text-muted)]";

  return (
    <span
      aria-label={severity}
      title={severity.toUpperCase()}
      className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${colorClass}`}
    />
  );
}

function CollapsibleSubTicket({
  ticket,
  dispatchApproved,
  onSetStatus,
  onSubmitReply,
}: {
  ticket: ParallelTicket;
  dispatchApproved: boolean;
  onSetStatus: (status: TicketStatus) => void;
  onSubmitReply: (replyText: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [replyText, setReplyText] = useState("");
  const statusMeta = STATUS_BADGE_MAP[ticket.status];
  const presets = QUICK_REPLIES_BY_TEAM[ticket.team] ?? [];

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
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left cursor-pointer hover:bg-bg-tint rounded-[var(--radius-xl)]"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <TrackLabel track={ticket.track} />
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-fg">
              {ticket.title}
            </p>
            <p className="mt-0.5 font-mono text-label-s uppercase text-fg-muted truncate">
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
            <div className="rounded-[var(--radius-lg)] bg-brand px-3 py-1.5 font-mono text-label-s uppercase text-[var(--text-on-brand)]">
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
                DEPARTMENT UPDATE ({ticket.team})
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
        <Badge variant="brand">DRAFT FROM {draft.department}</Badge>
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
  const activeSeverity =
    mode === "live" ? (liveCase?.severity ?? "urgent") : blueprint.severity;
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
      const initialProgress: GuestProgressState = {
        ...blueprint.initialProgress,
        reportedTime: "07:48",
        lastUpdatedAt: "09:04",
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
      const now = new Intl.DateTimeFormat("en-GB", {
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date());
      setPredefinedLocalMsgs((prev) => [
        ...prev,
        { id: `op-${Date.now()}`, role: "team", text: trimmed, timestamp: now },
      ]);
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
                    const sev: "urgent" | "high" | "medium" =
                      c.id === "S01" || c.id === "S03" || c.id === "S11"
                        ? "urgent"
                        : c.id === "S02" || c.id === "S04" || c.id === "S09"
                          ? "high"
                          : "medium";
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
            href={mode === "live" ? "/company?pre=1" : "/company"}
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
              onClick={() => void postLiveAction({ action: "reset" })}
            >
              Reset live
            </Button>
          ) : null}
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
                <Link href="/demo?demo=1">
                  <Button variant="highlight" size="sm">
                    Open /demo?demo=1
                  </Button>
                </Link>
                <Link href="/company?pre=1">
                  <Button variant="tertiary" size="sm">
                    Open predefined cases
                  </Button>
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
                  <Badge variant="status" status={activeSeverity}>
                    {activeSeverity}
                  </Badge>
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
                  <span className="font-mono text-label-s uppercase opacity-80">
                    {!activePlanActivated
                      ? "NEXT STEP: GENERATE SUB-TICKETS"
                      : !activeDispatchApproved
                        ? `${activeTickets.length} SUB-TICKETS READY FOR APPROVAL`
                        : "DISPATCHED TO DEPARTMENTS"}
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

              {/* Sub-Tickets List (Collapsible Drafts / Active Tasks) */}
              {activePlanActivated ? (
                <section className="flex flex-col gap-2.5">
                  <div className="flex items-center justify-between">
                    <h2 className="font-display text-h3 font-normal text-fg">
                      Sub-tickets ({visibleTickets.length})
                    </h2>
                    <span className="font-mono text-label-s uppercase text-fg-muted">
                      CLICK ANY TICKET TO EXPAND OR REPLY
                    </span>
                  </div>
                  {visibleTickets.map((ticket) => (
                    <CollapsibleSubTicket
                      key={ticket.id}
                      ticket={ticket}
                      dispatchApproved={activeDispatchApproved}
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
                      ? GUEST_ROADMAP_STEPS[activeProgress.currentStep]
                      : "OPEN"}
                  </Badge>
                </div>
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
                    rows={1}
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
