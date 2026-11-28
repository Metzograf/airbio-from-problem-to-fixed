"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { CaseSummary } from "@/lib/data";
import {
  activateParallelPlan,
  approveAllTicketsDispatch,
  approveGuestUpdateDraft,
  dismissGuestUpdateDraft,
  dispatchOperationalEvent,
  submitDepartmentReply,
  updateTicketStatusInStore,
  useCaseStore,
  type PendingGuestUpdate,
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

type NavSection =
  | "all_cases"
  | "guest_comm"
  | "property_mgmt"
  | "central_ops"
  | "guest_exp";

const NAV_ITEMS: Array<{
  id: NavSection;
  label: string;
  teamFilter?: ArbioTeam;
}> = [
  { id: "all_cases", label: "All Problems" },
  {
    id: "guest_comm",
    label: "Guest Communication",
  },
  {
    id: "property_mgmt",
    label: "Property Management",
    teamFilter: "Property Management",
  },
  { id: "central_ops", label: "Central Ops", teamFilter: "Central Ops" },
  {
    id: "guest_exp",
    label: "Guest Experience",
    teamFilter: "Guest Experience",
  },
];

const STATUS_BADGE_MAP: Record<
  TicketStatus,
  { label: string; tone: StatusTone }
> = {
  queued: { label: "DRAFT", tone: "low" },
  in_progress: { label: "IN PROGRESS", tone: "high" },
  waiting_external: { label: "WAITING EXTERNAL", tone: "medium" },
  blocked: { label: "BLOCKED", tone: "urgent" },
  done: { label: "DONE", tone: "done" },
};

const QUICK_REPLIES_BY_TEAM: Record<ArbioTeam, string[]> = {
  "Property Management": [
    "Delivered second portable heater to Loft 31.",
    "Haustechnik Kowalczyk confirmed 16:00 today (180 EUR weekend surcharge).",
    "Ignition electrode broken, part arrives Monday. Recommend activating backup flat at 17:30.",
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

export interface CompanyWorkspaceProps {
  cases: CaseSummary[];
  caseId: string;
  caseTitle: string;
  whatIsGoingOn: string;
  guestFirstName: string;
  unitName: string;
  cityName: string;
}

function PendingDraftCard({
  draft,
  onApprove,
  onDismiss,
}: {
  draft: PendingGuestUpdate;
  onApprove: (editedText: string) => void;
  onDismiss: () => void;
}) {
  const [text, setText] = useState(draft.guestMessageDraft);

  return (
    <Card
      surface="default"
      density="compact"
      accentChanged
      className="flex flex-col gap-3"
    >
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 flex-wrap">
          <Badge variant="brand">GUEST DRAFT READY</Badge>
          <span className="font-mono text-label-s uppercase text-fg-muted">
            FROM {draft.department} · {draft.author} · {draft.createdAt}
          </span>
        </div>
        {draft.targetTimeWindow ? (
          <Badge variant="inverse">
            CARD STATUS: {draft.targetTimeWindow}
          </Badge>
        ) : null}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="rounded-[var(--radius-xl)] bg-bg-secondary p-3">
          <span className="font-mono text-label-s uppercase text-fg-muted">
            RAW DEPARTMENT REPLY (INTERNAL)
          </span>
          <p className="mt-1.5 text-sm leading-[21px] text-fg-subtle">
            {draft.internalReply}
          </p>
        </div>

        <div className="flex flex-col gap-1.5">
          <label
            htmlFor={`draft-${draft.id}`}
            className="font-mono text-label-s uppercase text-fg-muted"
          >
            AUTO-FORMATTED GUEST MESSAGE (EDITABLE)
          </label>
          <textarea
            id={`draft-${draft.id}`}
            rows={3}
            value={text}
            onChange={(e) => setText(e.target.value)}
            className="w-full rounded-[var(--radius-xl)] border border-divider bg-bg p-3 text-sm leading-[21px] text-fg focus:border-[var(--divider-strong)] focus:outline-none"
          />
        </div>
      </div>

      <div className="flex items-center justify-end gap-2">
        <Button variant="tertiary" size="sm" onClick={onDismiss}>
          Dismiss
        </Button>
        <Button
          variant="highlight"
          size="sm"
          onClick={() => onApprove(text)}
          disabled={!text.trim()}
        >
          Approve & send to guest
        </Button>
      </div>
    </Card>
  );
}

function TicketItemCard({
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
  const [replyOpen, setReplyOpen] = useState(false);
  const [replyText, setReplyText] = useState("");
  const statusMeta = STATUS_BADGE_MAP[ticket.status];
  const presets = QUICK_REPLIES_BY_TEAM[ticket.team] ?? [];

  function handleSendReply() {
    if (!replyText.trim()) return;
    onSubmitReply(replyText.trim());
    setReplyText("");
    setReplyOpen(false);
  }

  return (
    <Card
      surface="default"
      density="compact"
      accentChanged={Boolean(ticket.adaptedReason)}
      className="flex flex-col gap-3"
    >
      <div className="flex items-start justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 flex-wrap">
          <TrackLabel track={ticket.track} />
          <Badge variant="status" status={statusMeta.tone}>
            {statusMeta.label}
          </Badge>
        </div>
        <span className="font-mono text-label-s uppercase tabular-nums text-fg-muted">
          {ticket.dueLabel}
        </span>
      </div>

      <div>
        <h3 className="font-display text-lead font-normal text-fg">
          {ticket.title}
        </h3>
        <p className="mt-1 text-sm leading-[21px] text-fg-subtle">
          {ticket.detail}
        </p>
      </div>

      {ticket.adaptedReason ? (
        <div className="rounded-[var(--radius-lg)] bg-brand px-3 py-1.5 font-mono text-label-s uppercase text-[var(--text-on-brand)]">
          {ticket.adaptedReason}
        </div>
      ) : null}

      {ticket.internalNote ? (
        <div className="rounded-[var(--radius-lg)] bg-bg-secondary px-3 py-2">
          <span className="font-mono text-label-s uppercase text-fg-muted">
            INTERNAL ONLY · HIDDEN FROM GUEST
          </span>
          <p className="mt-0.5 text-xs leading-4 text-fg-subtle">
            {ticket.internalNote}
          </p>
        </div>
      ) : null}

      <div className="flex items-center justify-between gap-2 border-t border-divider pt-2.5 flex-wrap">
        <OwnerChip team={ticket.team} name={ticket.owner} />
        <Badge variant="neutral">{ticket.rule}</Badge>
      </div>

      <div className="flex items-center justify-between gap-2 pt-1 flex-wrap">
        <span className="font-mono text-label-s uppercase text-fg-muted">
          GUEST CARD: {ticket.guestMilestoneEffect}
        </span>
        <div className="flex items-center gap-1.5 flex-wrap">
          {dispatchApproved ? (
            <Button
              variant="tertiary"
              size="sm"
              onClick={() => setReplyOpen((prev) => !prev)}
            >
              {replyOpen ? "Close reply" : "Department reply"}
            </Button>
          ) : null}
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

      {/* Department Reply Composer -> creates Guest-safe draft for GC approval */}
      {replyOpen ? (
        <div className="mt-1 flex flex-col gap-2 rounded-[var(--radius-xl)] bg-bg-secondary p-3">
          <span className="font-mono text-label-s uppercase text-fg-muted">
            REPLY AS {ticket.team} ({ticket.owner})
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
              placeholder="Write internal update for Guest Communication..."
              className="flex-1 rounded-[var(--radius-lg)] border border-divider bg-bg p-2.5 text-sm text-fg placeholder:text-fg-muted focus:border-[var(--divider-strong)] focus:outline-none"
            />
            <Button
              variant="highlight"
              size="sm"
              onClick={handleSendReply}
              disabled={!replyText.trim()}
            >
              Send to GC
            </Button>
          </div>
        </div>
      ) : null}
    </Card>
  );
}

export function CompanyWorkspace({
  cases,
  caseId,
  caseTitle,
  whatIsGoingOn,
  guestFirstName,
  unitName,
  cityName,
}: CompanyWorkspaceProps) {
  const router = useRouter();
  const stored = useCaseStore(caseId);
  const [section, setSection] = useState<NavSection>("guest_comm");
  const [scopeFilter, setScopeFilter] = useState<"all" | "bridge" | "repair">(
    "all"
  );

  const blueprint = useMemo(
    () =>
      createPatternBlueprint(
        caseId,
        caseTitle,
        whatIsGoingOn,
        guestFirstName,
        unitName
      ),
    [caseId, caseTitle, whatIsGoingOn, guestFirstName, unitName]
  );

  function handleActivateDraftPlan() {
    const initialProgress: GuestProgressState = {
      ...blueprint.initialProgress,
      reportedTime: "07:48",
      lastUpdatedAt: "09:04",
    };
    activateParallelPlan(caseId, blueprint.initialTickets, initialProgress, false);
  }

  const activeNav = NAV_ITEMS.find((n) => n.id === section) ?? NAV_ITEMS[1];

  const roleTickets = activeNav.teamFilter
    ? stored.tickets.filter((t) => t.team === activeNav.teamFilter)
    : stored.tickets;

  const filteredTickets =
    scopeFilter === "all"
      ? roleTickets
      : roleTickets.filter((t) => t.track === scopeFilter);

  const bridgeTickets = filteredTickets.filter((t) => t.track === "bridge");
  const repairTickets = filteredTickets.filter((t) => t.track === "repair");
  const remainingEvents = blueprint.operationalEvents.filter(
    (ev) => !stored.appliedEventIds.includes(ev.id)
  );

  const doneCount = stored.tickets.filter((t) => t.status === "done").length;
  const awaitingApprovalCount =
    (stored.planActivated && !stored.dispatchApproved
      ? stored.tickets.length
      : 0) + stored.pendingGuestUpdates.length;

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-1 bg-bg">
      {/* LEFT ARBIO PORTAL SIDEBAR */}
      <aside className="hidden md:flex w-[248px] shrink-0 flex-col justify-between border-r border-divider bg-bg-secondary/60 px-4 py-5">
        <div className="flex flex-col gap-6">
          <div className="flex items-center gap-2 px-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/arbio-logo.svg" alt="Arbio" className="h-5 w-auto" />
            <Badge variant="neutral">OPS</Badge>
          </div>

          <nav aria-label="Operations departments" className="flex flex-col gap-1">
            {NAV_ITEMS.map((item) => {
              const isActive = item.id === section;
              const badgeCount =
                item.id === "all_cases"
                  ? cases.length
                  : item.id === "guest_comm"
                    ? awaitingApprovalCount
                    : item.teamFilter
                      ? stored.tickets.filter((t) => t.team === item.teamFilter)
                          .length
                      : 0;

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  className={[
                    "flex w-full items-center justify-between gap-2.5 rounded-[var(--radius-xl)] px-3 py-2.5 text-left text-sm transition-colors duration-[var(--duration)] cursor-pointer",
                    isActive
                      ? "bg-bg text-fg font-medium"
                      : "text-fg-subtle hover:bg-bg-tint hover:text-fg",
                  ].join(" ")}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <span
                      aria-hidden="true"
                      className={[
                        "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full font-mono text-label-s uppercase",
                        isActive
                          ? "bg-inverse text-fg-inverse"
                          : "bg-bg-soft text-fg-subtle",
                      ].join(" ")}
                    >
                      {item.label.slice(0, 1)}
                    </span>
                    <span className="truncate">{item.label}</span>
                  </span>
                  {badgeCount > 0 ? (
                    <span
                      className={[
                        "rounded-[var(--radius-pill)] px-2 py-0.5 font-mono text-label-s tabular-nums",
                        item.id === "guest_comm" && awaitingApprovalCount > 0
                          ? "bg-brand text-[var(--text-on-brand)]"
                          : "bg-bg-secondary text-fg-muted",
                      ].join(" ")}
                    >
                      {badgeCount}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="flex flex-col gap-2 border-t border-divider pt-4">
          <Link
            href={`/guest?case=${encodeURIComponent(caseId)}`}
            className="flex items-center justify-between rounded-[var(--radius-xl)] border border-divider bg-bg px-3 py-2.5 font-mono text-label-s uppercase text-fg hover:bg-bg-tint"
          >
            <span>GUEST VIEW</span>
            <span>{caseId}</span>
          </Link>
          <Link
            href="/demo"
            className="flex items-center justify-between rounded-[var(--radius-xl)] border border-divider bg-bg px-3 py-2.5 font-mono text-label-s uppercase text-fg-subtle hover:bg-bg-tint hover:text-fg"
          >
            <span>MOBILE DEMO</span>
            <span>/DEMO</span>
          </Link>
        </div>
      </aside>

      {/* MAIN OPERATIONS CANVAS */}
      <main className="flex min-w-0 flex-1 flex-col gap-6 bg-bg px-6 py-6 lg:px-8">
        {/* Page Heading + Portal-style Filter Pills */}
        <div className="flex flex-col gap-4">
          <div className="flex items-start justify-between gap-4 flex-wrap">
            <div>
              <h1 className="font-display text-h1 font-normal text-fg">
                {section === "all_cases"
                  ? "Operations Inbox"
                  : activeNav.label}
              </h1>
              <p className="mt-1 text-sm text-fg-subtle">
                {section === "all_cases"
                  ? "All incoming guest problems across Berlin and Vienna in one operational hub."
                  : `${caseId} · ${unitName} (${cityName}) — ${caseTitle}`}
              </p>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <span className="inline-flex h-9 items-center rounded-[var(--radius-pill)] border border-divider bg-bg px-3.5 font-mono text-label-s uppercase text-fg-subtle">
                SAT 28 NOV 2026
              </span>
              <span className="inline-flex h-9 items-center rounded-[var(--radius-pill)] border border-divider bg-bg px-3.5 font-mono text-label-s uppercase text-fg-subtle">
                {cityName}
              </span>
              {(["all", "bridge", "repair"] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setScopeFilter(tab)}
                  className={[
                    "inline-flex h-9 items-center rounded-[var(--radius-pill)] px-3.5 font-mono text-label-s uppercase transition-colors cursor-pointer",
                    scopeFilter === tab
                      ? "bg-inverse text-fg-inverse"
                      : "border border-divider bg-bg text-fg-subtle hover:bg-bg-tint",
                  ].join(" ")}
                >
                  {tab}
                </button>
              ))}
            </div>
          </div>

          {/* TOP HERO: 2x2 KPI Grid Left + Dark Arbio Summary Card Right (matching Portal Screenshots) */}
          <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] gap-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-[var(--radius-card)] border border-divider bg-bg p-5">
                <span className="font-mono text-label-s uppercase text-fg-muted">
                  OPEN CASES
                </span>
                <p className="mt-2 font-display text-h1 font-normal tabular-nums text-fg">
                  {cases.length}
                </p>
                <span className="font-mono text-label-s uppercase text-fg-subtle">
                  BERLIN & VIENNA
                </span>
              </div>

              <div className="rounded-[var(--radius-card)] border border-divider bg-bg p-5">
                <span className="font-mono text-label-s uppercase text-fg-muted">
                  AWAITING APPROVAL
                </span>
                <p className="mt-2 font-display text-h1 font-normal tabular-nums text-fg">
                  {awaitingApprovalCount}
                </p>
                <span className="font-mono text-label-s uppercase text-fg-subtle">
                  GUEST COMM GATE
                </span>
              </div>

              <div className="rounded-[var(--radius-card)] border border-divider bg-bg p-5">
                <span className="font-mono text-label-s uppercase text-fg-muted">
                  PARALLEL TICKETS
                </span>
                <p className="mt-2 font-display text-h1 font-normal tabular-nums text-fg">
                  {doneCount}/{stored.tickets.length}
                </p>
                <span className="font-mono text-label-s uppercase text-fg-subtle">
                  {stored.dispatchApproved ? "DISPATCHED" : "DRAFT QUEUE"}
                </span>
              </div>

              <div className="rounded-[var(--radius-card)] border border-divider bg-bg p-5">
                <span className="font-mono text-label-s uppercase text-fg-muted">
                  GUEST SEES
                </span>
                <p className="mt-2 font-display text-h3 font-normal text-fg">
                  {stored.progress
                    ? GUEST_ROADMAP_STEPS[stored.progress.currentStep]
                    : "Not escalated"}
                </p>
                <span className="font-mono text-label-s uppercase text-fg-subtle">
                  {stored.progress
                    ? `STEP ${Math.min(stored.progress.currentStep + 1, 5)} OF 5`
                    : "WAITING"}
                </span>
              </div>
            </div>

            {/* Dark Arbio Summary Card ("At a glance") */}
            <div className="flex flex-col justify-between gap-4 rounded-[var(--radius-card)] bg-inverse p-6 text-fg-inverse">
              <div className="flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-brand font-mono text-label-s text-[var(--text-on-brand)]">
                      A
                    </span>
                    <span className="font-display text-lead font-normal">
                      {caseId} · {blueprint.patternLabel}. At a glance.
                    </span>
                  </div>
                  <Badge variant="brand">
                    {blueprint.severity.toUpperCase()}
                  </Badge>
                </div>

                <dl className="grid grid-cols-[110px_1fr] gap-y-2 gap-x-3 text-sm leading-[20px]">
                  <dt className="text-fg-muted">Status</dt>
                  <dd>
                    {!stored.planActivated
                      ? `${guestFirstName} in ${unitName} needs a parallel Bridge + Repair plan.`
                      : !stored.dispatchApproved
                        ? `${stored.tickets.length} tickets auto-created from known playbook, ready for Guest Communication approval.`
                        : stored.progress?.guestStatusLine}
                  </dd>

                  <dt className="text-fg-muted">Why</dt>
                  <dd className="opacity-85">
                    Scope: {blueprint.scope}. {whatIsGoingOn.slice(0, 145)}...
                  </dd>

                  <dt className="text-fg-muted">Arbio takes care</dt>
                  <dd className="opacity-85">
                    Bridge comfort runs in parallel with permanent repair.
                    Department replies convert into guest-safe drafts for 1-click
                    approval.
                  </dd>
                </dl>
              </div>

              <div className="flex items-center justify-between gap-2 rounded-[var(--radius-xl)] bg-[var(--color-dark-60)] px-3.5 py-2.5 flex-wrap">
                <span className="font-mono text-label-s uppercase opacity-80">
                  {!stored.planActivated
                    ? "PLAYBOOK RECOGNIZED"
                    : !stored.dispatchApproved
                      ? "APPROVAL REQUIRED TO DISPATCH"
                      : stored.pendingGuestUpdates.length > 0
                        ? `${stored.pendingGuestUpdates.length} GUEST DRAFT READY`
                        : "ALL DEPARTMENTS SYNCED"}
                </span>

                <div className="flex items-center gap-2">
                  {!stored.planActivated ? (
                    <Button
                      variant="highlight"
                      size="sm"
                      onClick={handleActivateDraftPlan}
                    >
                      Generate draft tickets
                    </Button>
                  ) : !stored.dispatchApproved ? (
                    <Button
                      variant="highlight"
                      size="sm"
                      onClick={() => approveAllTicketsDispatch(caseId)}
                    >
                      Approve & dispatch ({stored.tickets.length})
                    </Button>
                  ) : remainingEvents.length > 0 ? (
                    <Button
                      variant="highlight"
                      size="sm"
                      onClick={() =>
                        dispatchOperationalEvent(caseId, remainingEvents[0])
                      }
                    >
                      Next event: {remainingEvents[0].timeShort}
                    </Button>
                  ) : (
                    <Badge variant="brand">ALL EVENTS REPLAYED</Badge>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* ALL CASES INBOX TABLE VIEW */}
        {section === "all_cases" ? (
          <Card surface="default" density="compact" className="overflow-x-auto">
            <div className="mb-3 flex items-center justify-between">
              <span className="font-mono text-label-m uppercase text-fg-muted">
                ALL INCOMING PROBLEMS ({cases.length})
              </span>
              <span className="font-mono text-label-s uppercase text-fg-muted">
                SELECT A CASE TO OPEN WORKSPACE
              </span>
            </div>
            <table className="w-full min-w-[680px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-divider font-mono text-label-s uppercase text-fg-muted">
                  <th className="py-2.5 pr-4 font-normal">Case</th>
                  <th className="py-2.5 pr-4 font-normal">Problem</th>
                  <th className="py-2.5 pr-4 font-normal">Unit</th>
                  <th className="py-2.5 pr-4 font-normal">Guest</th>
                  <th className="py-2.5 font-normal">Channel</th>
                </tr>
              </thead>
              <tbody>
                {cases.map((c) => {
                  const isCurrent = c.id === caseId;
                  return (
                    <tr
                      key={c.id}
                      onClick={() => {
                        router.push(`/company?case=${encodeURIComponent(c.id)}`);
                        setSection("guest_comm");
                      }}
                      className={[
                        "border-b border-divider last:border-b-0 cursor-pointer transition-colors",
                        isCurrent ? "bg-bg-secondary" : "hover:bg-bg-tint",
                      ].join(" ")}
                    >
                      <td className="py-3 pr-4 font-mono text-label-m uppercase">
                        <span className="inline-flex items-center gap-2">
                          {isCurrent ? (
                            <span className="h-2 w-2 rounded-full bg-brand border border-inverse" />
                          ) : null}
                          {c.id}
                        </span>
                      </td>
                      <td className="py-3 pr-4 font-medium text-fg">
                        {c.title}
                      </td>
                      <td className="py-3 pr-4 text-fg-subtle">{c.unitName}</td>
                      <td className="py-3 pr-4 text-fg-subtle">{c.guestName}</td>
                      <td className="py-3">
                        <ChannelBadge channel={c.channelName} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Card>
        ) : (
          <>
            {/* PENDING GUEST MESSAGE DRAFTS (from department replies) */}
            {stored.pendingGuestUpdates.length > 0 ? (
              <section className="flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-label-m uppercase text-fg-muted">
                    GUEST COMMUNICATION APPROVAL QUEUE (
                    {stored.pendingGuestUpdates.length})
                  </span>
                  <span className="font-mono text-label-s uppercase text-fg-muted">
                    APPROVING UPDATES GUEST CARD & CHAT LIVE
                  </span>
                </div>
                {stored.pendingGuestUpdates.map((draft) => (
                  <PendingDraftCard
                    key={draft.id}
                    draft={draft}
                    onApprove={(edited) =>
                      approveGuestUpdateDraft(caseId, draft.id, edited)
                    }
                    onDismiss={() => dismissGuestUpdateDraft(caseId, draft.id)}
                  />
                ))}
              </section>
            ) : null}

            {/* PARALLEL TICKET TRACKS */}
            {!stored.planActivated ? (
              <Card
                surface="secondary"
                density="default"
                className="flex flex-col items-start gap-2"
              >
                <span className="font-mono text-label-m uppercase text-fg-muted">
                  {caseId} · AUTO-TRIAGE READY
                </span>
                <h2 className="font-display text-h2 font-normal text-fg">
                  Known playbook: {blueprint.patternLabel}
                </h2>
                <p className="max-w-2xl text-sm leading-[21px] text-fg-subtle">
                  Generate the {blueprint.initialTickets.length} parallel draft
                  tickets across departments, review them as Guest Communication,
                  and approve dispatch with one click.
                </p>
                <div className="pt-2">
                  <Button
                    variant="highlight"
                    size="sm"
                    onClick={handleActivateDraftPlan}
                  >
                    Generate draft tickets
                  </Button>
                </div>
              </Card>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
                <section className="flex flex-col gap-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <TrackLabel track="bridge" />
                      <span className="font-mono text-label-s uppercase text-fg-muted">
                        GUEST COMFORT FIRST
                      </span>
                    </div>
                    <span className="font-mono text-label-s uppercase tabular-nums text-fg-muted">
                      {bridgeTickets.length} TICKETS
                    </span>
                  </div>
                  {bridgeTickets.length === 0 ? (
                    <Card surface="secondary" density="compact">
                      <p className="text-sm text-fg-subtle">
                        No bridge tickets in {activeNav.label}.
                      </p>
                    </Card>
                  ) : (
                    bridgeTickets.map((ticket) => (
                      <TicketItemCard
                        key={ticket.id}
                        ticket={ticket}
                        dispatchApproved={stored.dispatchApproved}
                        onSetStatus={(status) =>
                          updateTicketStatusInStore(caseId, ticket.id, status)
                        }
                        onSubmitReply={(replyText) =>
                          submitDepartmentReply(caseId, ticket.id, replyText)
                        }
                      />
                    ))
                  )}
                </section>

                <section className="flex flex-col gap-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <TrackLabel track="repair" />
                      <span className="font-mono text-label-s uppercase text-fg-muted">
                        PERMANENT FIX
                      </span>
                    </div>
                    <span className="font-mono text-label-s uppercase tabular-nums text-fg-muted">
                      {repairTickets.length} TICKETS
                    </span>
                  </div>
                  {repairTickets.length === 0 ? (
                    <Card surface="secondary" density="compact">
                      <p className="text-sm text-fg-subtle">
                        No repair tickets in {activeNav.label}.
                      </p>
                    </Card>
                  ) : (
                    repairTickets.map((ticket) => (
                      <TicketItemCard
                        key={ticket.id}
                        ticket={ticket}
                        dispatchApproved={stored.dispatchApproved}
                        onSetStatus={(status) =>
                          updateTicketStatusInStore(caseId, ticket.id, status)
                        }
                        onSubmitReply={(replyText) =>
                          submitDepartmentReply(caseId, ticket.id, replyText)
                        }
                      />
                    ))
                  )}
                </section>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}
