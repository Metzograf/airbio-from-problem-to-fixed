"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type {
  LiveCaseState,
  LivePendingGuestDraft,
} from "@/lib/live-demo-store";
import type { ArbioTeam, ParallelTicket, TicketStatus } from "@/lib/playbooks";
import {
  Badge,
  Button,
  Card,
  GUEST_ROADMAP_STEPS,
  OwnerChip,
  TrackLabel,
  type StatusTone,
} from "@/components/ui";

type NavSection =
  | "guest_comm"
  | "property_mgmt"
  | "central_ops"
  | "guest_exp";

const NAV_ITEMS: Array<{
  id: NavSection;
  label: string;
  teamFilter?: ArbioTeam;
}> = [
  { id: "guest_comm", label: "Guest Communication" },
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

function LiveDraftApprovalCard({
  draft,
  onApprove,
  onDismiss,
}: {
  draft: LivePendingGuestDraft;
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
            htmlFor={`live-draft-${draft.id}`}
            className="font-mono text-label-s uppercase text-fg-muted"
          >
            AUTO-FORMATTED GUEST MESSAGE (EDITABLE)
          </label>
          <textarea
            id={`live-draft-${draft.id}`}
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
          Approve & send to /demo
        </Button>
      </div>
    </Card>
  );
}

function LiveTicketCard({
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
              onClick={() => {
                if (!replyText.trim()) return;
                onSubmitReply(replyText.trim());
                setReplyText("");
                setReplyOpen(false);
              }}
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

export function CompanyLiveWorkspace({
  operatorToken,
}: {
  operatorToken?: string;
} = {}) {
  const [liveCase, setLiveCase] = useState<LiveCaseState | null>(null);
  const [section, setSection] = useState<NavSection>("guest_comm");
  const [busy, setBusy] = useState(false);

  const fetchLive = useCallback(async () => {
    try {
      const res = await fetch("/api/live-cases?scope=operator", {
        cache: "no-store",
        headers: operatorToken
          ? { "x-arbio-operator-token": operatorToken }
          : undefined,
      });
      if (!res.ok) return;
      const data = (await res.json()) as { liveCase: LiveCaseState | null };
      setLiveCase(data.liveCase);
    } catch {
      // ignore transient errors
    }
  }, [operatorToken]);

  useEffect(() => {
    void fetchLive();
    const interval = setInterval(() => void fetchLive(), 2000);
    return () => clearInterval(interval);
  }, [fetchLive]);

  async function postAction(payload: Record<string, unknown>) {
    setBusy(true);
    try {
      const res = await fetch("/api/live-cases", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(operatorToken ? { "x-arbio-operator-token": operatorToken } : {}),
        },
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

  const activeNav = NAV_ITEMS.find((n) => n.id === section) ?? NAV_ITEMS[0];
  const tickets = liveCase?.tickets ?? [];
  const filteredTickets = activeNav.teamFilter
    ? tickets.filter((t) => t.team === activeNav.teamFilter)
    : tickets;
  const bridgeTickets = filteredTickets.filter((t) => t.track === "bridge");
  const repairTickets = filteredTickets.filter((t) => t.track === "repair");

  const doneCount = tickets.filter((t) => t.status === "done").length;
  const awaitingApprovalCount =
    (liveCase?.planActivated && !liveCase.dispatchApproved
      ? tickets.length
      : 0) + (liveCase?.pendingGuestUpdates.length ?? 0);

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-1 bg-bg">
      {/* LEFT ARBIO PORTAL SIDEBAR */}
      <aside className="hidden md:flex w-[248px] shrink-0 flex-col justify-between border-r border-divider bg-bg-secondary/60 px-4 py-5">
        <div className="flex flex-col gap-6">
          <div className="flex items-center gap-2 px-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/arbio-logo.svg" alt="Arbio" className="h-5 w-auto" />
            <Badge variant="brand">LIVE</Badge>
          </div>

          <nav
            aria-label="Operations departments"
            className="flex flex-col gap-1"
          >
            {NAV_ITEMS.map((item) => {
              const isActive = item.id === section;
              const badgeCount =
                item.id === "guest_comm"
                  ? awaitingApprovalCount
                  : item.teamFilter
                    ? tickets.filter((t) => t.team === item.teamFilter).length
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
            href="/demo"
            className="flex items-center justify-between rounded-[var(--radius-xl)] border border-divider bg-bg px-3 py-2.5 font-mono text-label-s uppercase text-fg hover:bg-bg-tint"
          >
            <span>MOBILE DEMO</span>
            <span>/DEMO</span>
          </Link>
          <Link
            href="/demo?demo=1"
            className="flex items-center justify-between rounded-[var(--radius-xl)] border border-divider bg-bg px-3 py-2.5 font-mono text-label-s uppercase text-fg-subtle hover:bg-bg-tint hover:text-fg"
          >
            <span>QUICK PROMPTS</span>
            <span>?DEMO=1</span>
          </Link>
          <Link
            href="/company?pre=1"
            className="flex items-center justify-between rounded-[var(--radius-xl)] border border-divider bg-bg px-3 py-2.5 font-mono text-label-s uppercase text-fg-subtle hover:bg-bg-tint hover:text-fg"
          >
            <span>PREDEFINED CASES</span>
            <span>?PRE=1</span>
          </Link>
        </div>
      </aside>

      {/* MAIN LIVE CANVAS */}
      <main className="flex min-w-0 flex-1 flex-col gap-6 bg-bg px-6 py-6 lg:px-8">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <div className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full border border-inverse bg-brand animate-pulse" />
              <span className="font-mono text-label-s uppercase text-fg-muted">
                LIVE SYNC FROM /DEMO
              </span>
            </div>
            <h1 className="mt-1 font-display text-h1 font-normal text-fg">
              {activeNav.label}
            </h1>
            <p className="mt-1 text-sm text-fg-subtle">
              {liveCase
                ? `${liveCase.id} · ${liveCase.unitName} (${liveCase.cityName}) · ${liveCase.messages.length} live messages`
                : "Messages typed or spoken in /demo appear here automatically in real time."}
            </p>
          </div>

          <div className="flex items-center gap-2">
            {liveCase ? (
              <Button
                variant="tertiary"
                size="sm"
                disabled={busy}
                onClick={() => void postAction({ action: "reset" })}
              >
                Reset live session
              </Button>
            ) : null}
            <Link href="/company?pre=1">
              <Button variant="tertiary" size="sm">
                Predefined cases
              </Button>
            </Link>
          </div>
        </div>

        {!liveCase ? (
          <Card
            surface="secondary"
            density="default"
            className="my-8 mx-auto flex w-full max-w-xl flex-col items-center gap-3 py-14 text-center"
          >
            <span className="font-mono text-label-m uppercase text-fg-muted">
              WAITING FOR LIVE CHAT
            </span>
            <h2 className="font-display text-h2 font-normal text-fg">
              No live messages from /demo yet
            </h2>
            <p className="max-w-md text-sm leading-[21px] text-fg-subtle">
              Open /demo on your phone or in another tab and send a message by
              text, voice, or photo. It will stream into this operations view
              within 2 seconds.
            </p>
            <div className="flex items-center gap-2 pt-2 flex-wrap justify-center">
              <Link href="/demo">
                <Button variant="highlight" size="sm">
                  Open /demo
                </Button>
              </Link>
              <Link href="/demo?demo=1">
                <Button variant="tertiary" size="sm">
                  Open /demo?demo=1 (with quick prompts)
                </Button>
              </Link>
            </div>
          </Card>
        ) : (
          <>
            {/* 2x2 KPI Grid + Dark Arbio Summary Card */}
            <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] gap-4">
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-[var(--radius-card)] border border-divider bg-bg p-5">
                  <span className="font-mono text-label-s uppercase text-fg-muted">
                    LIVE MESSAGES
                  </span>
                  <p className="mt-2 font-display text-h1 font-normal tabular-nums text-fg">
                    {liveCase.messages.length}
                  </p>
                  <span className="font-mono text-label-s uppercase text-fg-subtle">
                    FROM /DEMO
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
                    {doneCount}/{tickets.length}
                  </p>
                  <span className="font-mono text-label-s uppercase text-fg-subtle">
                    {liveCase.dispatchApproved ? "DISPATCHED" : "DRAFT QUEUE"}
                  </span>
                </div>

                <div className="rounded-[var(--radius-card)] border border-divider bg-bg p-5">
                  <span className="font-mono text-label-s uppercase text-fg-muted">
                    GUEST SEES
                  </span>
                  <p className="mt-2 font-display text-h3 font-normal text-fg">
                    {liveCase.progress
                      ? GUEST_ROADMAP_STEPS[liveCase.progress.currentStep]
                      : liveCase.handover
                        ? "Escalated"
                        : "Auto-reply"}
                  </p>
                  <span className="font-mono text-label-s uppercase text-fg-subtle">
                    {liveCase.progress
                      ? `STEP ${Math.min(liveCase.progress.currentStep + 1, 5)} OF 5`
                      : "ACTIVE"}
                  </span>
                </div>
              </div>

              {/* Dark Arbio Summary Card */}
              <div className="flex flex-col justify-between gap-4 rounded-[var(--radius-card)] bg-inverse p-6 text-fg-inverse">
                <div className="flex flex-col gap-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-brand font-mono text-label-s text-[var(--text-on-brand)]">
                        A
                      </span>
                      <span className="font-display text-lead font-normal">
                        {liveCase.id} · {liveCase.patternLabel}. At a glance.
                      </span>
                    </div>
                    <Badge variant="brand">
                      {liveCase.severity.toUpperCase()}
                    </Badge>
                  </div>

                  <dl className="grid grid-cols-[110px_1fr] gap-y-2 gap-x-3 text-sm leading-[20px]">
                    <dt className="text-fg-muted">Latest guest</dt>
                    <dd className="line-clamp-2">
                      {liveCase.messages
                        .filter((m) => m.role === "user")
                        .slice(-1)[0]?.text ?? "—"}
                    </dd>

                    <dt className="text-fg-muted">State</dt>
                    <dd className="opacity-85">
                      {!liveCase.planActivated
                        ? "Auto-reply handling guest chat. You can generate draft tickets anytime."
                        : !liveCase.dispatchApproved
                          ? `${tickets.length} draft tickets created from playbook. Ready for Guest Communication approval.`
                          : "Tickets dispatched in parallel across departments."}
                    </dd>
                  </dl>
                </div>

                <div className="flex items-center justify-between gap-2 rounded-[var(--radius-xl)] bg-[var(--color-dark-60)] px-3.5 py-2.5 flex-wrap">
                  <span className="font-mono text-label-s uppercase opacity-80">
                    {!liveCase.planActivated
                      ? "LIVE STREAM ACTIVE"
                      : !liveCase.dispatchApproved
                        ? "APPROVAL REQUIRED TO DISPATCH"
                        : `${liveCase.pendingGuestUpdates.length} DRAFT PENDING`}
                  </span>

                  {!liveCase.planActivated ? (
                    <Button
                      variant="highlight"
                      size="sm"
                      disabled={busy}
                      onClick={() =>
                        void postAction({ action: "generate_plan" })
                      }
                    >
                      Generate draft tickets
                    </Button>
                  ) : !liveCase.dispatchApproved ? (
                    <Button
                      variant="highlight"
                      size="sm"
                      disabled={busy}
                      onClick={() =>
                        void postAction({ action: "approve_dispatch" })
                      }
                    >
                      Approve & dispatch ({tickets.length})
                    </Button>
                  ) : (
                    <Badge variant="brand">DISPATCHED</Badge>
                  )}
                </div>
              </div>
            </div>

            {/* LIVE CHAT TRANSCRIPT FROM /DEMO */}
            <Card surface="secondary" density="compact" className="flex flex-col gap-2.5">
              <span className="font-mono text-label-s uppercase text-fg-muted">
                LIVE CONVERSATION FROM /DEMO ({liveCase.messages.length})
              </span>
              <div className="flex max-h-52 flex-col gap-2 overflow-y-auto pr-1">
                {liveCase.messages.map((m) => (
                  <div
                    key={m.id}
                    className="flex items-baseline justify-between gap-3 rounded-[var(--radius-lg)] bg-bg px-3 py-2 text-sm"
                  >
                    <div className="min-w-0 flex-1">
                      <span className="mr-2 font-mono text-label-s uppercase text-fg-muted">
                        {m.role === "user"
                          ? "GUEST"
                          : m.role === "team"
                            ? "ARBIO TEAM"
                            : "AUTO"}
                      </span>
                      <span className="text-fg">{m.text}</span>
                    </div>
                    <span className="font-mono text-label-s uppercase tabular-nums text-fg-muted shrink-0">
                      {m.timestamp}
                    </span>
                  </div>
                ))}
              </div>
            </Card>

            {/* PENDING GUEST MESSAGE DRAFTS (from department replies -> back to /demo!) */}
            {liveCase.pendingGuestUpdates.length > 0 ? (
              <section className="flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-label-m uppercase text-fg-muted">
                    GUEST COMMUNICATION APPROVAL QUEUE (
                    {liveCase.pendingGuestUpdates.length})
                  </span>
                  <span className="font-mono text-label-s uppercase text-fg-muted">
                    APPROVING SENDS MESSAGE LIVE TO /DEMO
                  </span>
                </div>
                {liveCase.pendingGuestUpdates.map((draft) => (
                  <LiveDraftApprovalCard
                    key={draft.id}
                    draft={draft}
                    onApprove={(edited) =>
                      void postAction({
                        action: "approve_draft",
                        draftId: draft.id,
                        editedText: edited,
                      })
                    }
                    onDismiss={() =>
                      void postAction({
                        action: "dismiss_draft",
                        draftId: draft.id,
                      })
                    }
                  />
                ))}
              </section>
            ) : null}

            {/* PARALLEL TICKETS */}
            {liveCase.planActivated ? (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
                <section className="flex flex-col gap-3">
                  <div className="flex items-center justify-between">
                    <TrackLabel track="bridge" />
                    <span className="font-mono text-label-s uppercase tabular-nums text-fg-muted">
                      {bridgeTickets.length} TICKETS
                    </span>
                  </div>
                  {bridgeTickets.map((ticket) => (
                    <LiveTicketCard
                      key={ticket.id}
                      ticket={ticket}
                      dispatchApproved={liveCase.dispatchApproved}
                      onSetStatus={(status) =>
                        void postAction({
                          action: "update_ticket",
                          ticketId: ticket.id,
                          status,
                        })
                      }
                      onSubmitReply={(internalReply) =>
                        void postAction({
                          action: "department_reply",
                          ticketId: ticket.id,
                          internalReply,
                        })
                      }
                    />
                  ))}
                </section>

                <section className="flex flex-col gap-3">
                  <div className="flex items-center justify-between">
                    <TrackLabel track="repair" />
                    <span className="font-mono text-label-s uppercase tabular-nums text-fg-muted">
                      {repairTickets.length} TICKETS
                    </span>
                  </div>
                  {repairTickets.map((ticket) => (
                    <LiveTicketCard
                      key={ticket.id}
                      ticket={ticket}
                      dispatchApproved={liveCase.dispatchApproved}
                      onSetStatus={(status) =>
                        void postAction({
                          action: "update_ticket",
                          ticketId: ticket.id,
                          status,
                        })
                      }
                      onSubmitReply={(internalReply) =>
                        void postAction({
                          action: "department_reply",
                          ticketId: ticket.id,
                          internalReply,
                        })
                      }
                    />
                  ))}
                </section>
              </div>
            ) : null}
          </>
        )}
      </main>
    </div>
  );
}
