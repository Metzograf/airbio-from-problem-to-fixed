"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type {
  CaseSeverity,
  LiveCaseState,
  LiveChatMessage,
} from "@/lib/live-demo-store";
import type { ArbioTeam, TicketStatus } from "@/lib/playbooks";
import type { ClosureStatus } from "@/lib/case-closure";
import type { AttentionItem } from "@/lib/case-attention";
import { CaseClosureCard } from "@/components/CaseClosureCard";
import {
  ALL_TEAMS,
  formatBookingChannel,
  formatIntakeSource,
  isSpecialistRole,
  type RoleView,
} from "@/lib/role-views";
import {
  Badge,
  Button,
  buttonClasses,
  OwnerChip,
  TrackLabel,
  type StatusTone,
} from "@/components/ui";

type ModalTab = "trades" | "chat" | "closure";
type TradeFilter = "ALL" | ArbioTeam;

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

const TEAM_SHORT_LABEL: Record<ArbioTeam, string> = {
  "Guest Communication": "GUEST COMM",
  "Property Management": "PROPERTY MGMT",
  "Central Ops": "CENTRAL OPS",
  "Guest Experience": "GUEST EXP",
};

export interface FullTicketModalProps {
  open: boolean;
  onClose: () => void;
  liveCase: LiveCaseState;
  problemHeadline: string;
  chatMessages: LiveChatMessage[];
  roleView: RoleView;
  canSendToGuest: boolean;
  closure: ClosureStatus;
  attention: AttentionItem[];
  busy: boolean;
  onSubmitDepartmentReply: (
    ticketId: string,
    internalReply: string
  ) => Promise<boolean> | void;
  onSendDirectGuestMessage: (text: string) => Promise<boolean> | void;
  onSetTicketStatus: (ticketId: string, status: TicketStatus) => void;
  onOpenPhoto?: (dataUrl: string) => void;
}

export function FullTicketModal({
  open,
  onClose,
  liveCase,
  problemHeadline,
  chatMessages,
  roleView,
  canSendToGuest,
  closure,
  attention,
  busy,
  onSubmitDepartmentReply,
  onSendDirectGuestMessage,
  onSetTicketStatus,
  onOpenPhoto,
}: FullTicketModalProps) {
  const [activeTab, setActiveTab] = useState<ModalTab>("trades");
  const [tradeFilter, setTradeFilter] = useState<TradeFilter>("ALL");
  const [noteText, setNoteText] = useState("");
  const [selectedTicketId, setSelectedTicketId] = useState<string>("");
  const [guestReplyText, setGuestReplyText] = useState("");
  const [localNotice, setLocalNotice] = useState<string | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);

  // Reset modal state when opened or when switching cases
  useEffect(() => {
    if (!open) return;
    setActiveTab("trades");
    setTradeFilter("ALL");
    setNoteText("");
    setGuestReplyText("");
    setLocalNotice(null);
    closeBtnRef.current?.focus();
  }, [open, liveCase.id]);

  // Escape key closes modal
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const filteredTickets = useMemo(() => {
    if (tradeFilter === "ALL") return liveCase.tickets;
    return liveCase.tickets.filter((t) => t.team === tradeFilter);
  }, [liveCase.tickets, tradeFilter]);

  // Default ticket target for the missing-info note bar
  const defaultNoteTicketId = useMemo(() => {
    if (isSpecialistRole(roleView)) {
      const ownOpen = liveCase.tickets.find(
        (t) => t.team === roleView && t.status !== "done"
      );
      if (ownOpen) return ownOpen.id;
      const ownAny = liveCase.tickets.find((t) => t.team === roleView);
      if (ownAny) return ownAny.id;
    }
    if (filteredTickets.length > 0) return filteredTickets[0].id;
    return liveCase.tickets[0]?.id ?? "";
  }, [liveCase.tickets, filteredTickets, roleView]);

  const effectiveNoteTicketId =
    liveCase.tickets.some((t) => t.id === selectedTicketId)
      ? selectedTicketId
      : defaultNoteTicketId;

  if (!open) return null;

  const intake = formatIntakeSource(liveCase.intakeChannel);
  const bookingChannel = formatBookingChannel(liveCase.channelName);
  const severity: CaseSeverity = liveCase.severity ?? "unclear";
  const showSeverityBadge = severity === "urgent" || severity === "high";

  async function handleSendNote() {
    const trimmed = noteText.trim();
    if (!trimmed || !effectiveNoteTicketId || busy) return;
    const result = await onSubmitDepartmentReply(effectiveNoteTicketId, trimmed);
    if (result !== false) {
      setNoteText("");
      setLocalNotice("Note sent to Guest Communication.");
    }
  }

  async function handleSendGuestReply() {
    const trimmed = guestReplyText.trim();
    if (!trimmed || !canSendToGuest || busy) return;
    const result = await onSendDirectGuestMessage(trimmed);
    if (result !== false) {
      setGuestReplyText("");
      setLocalNotice("Message sent to guest.");
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Full ticket ${liveCase.id}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--color-overlay)] p-4 sm:p-6"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-[var(--radius-2xl)] border border-divider bg-bg text-fg"
        onClick={(e) => e.stopPropagation()}
      >
        {/* MODAL HEADER */}
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-divider px-6 py-4">
          <div className="flex min-w-0 flex-col gap-2">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-mono text-label-s uppercase text-fg-muted">
                {liveCase.id} · FULL TICKET
              </span>
              {showSeverityBadge ? (
                <Badge variant="status" status={severity}>
                  {severity}
                </Badge>
              ) : null}
              <Badge variant="neutral">{intake.badge}</Badge>
              {liveCase.resolved ? (
                <Badge variant="status" status="done">
                  RESOLVED
                </Badge>
              ) : liveCase.dispatchApproved ? (
                <Badge variant="neutral">IN PROGRESS</Badge>
              ) : (
                <Badge variant="neutral">NEEDS REVIEW</Badge>
              )}
            </div>
            <h2 className="font-display text-h3 font-normal text-fg">
              {problemHeadline}
            </h2>
          </div>

          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            className={buttonClasses({ variant: "tertiary", size: "sm" })}
          >
            Close
          </button>
        </div>

        {/* FULL CONTEXT STRIP */}
        <dl className="grid shrink-0 grid-cols-2 gap-x-5 gap-y-2.5 border-b border-divider bg-bg-secondary/60 px-6 py-3 sm:grid-cols-5">
          <div className="min-w-0">
            <dt className="font-mono text-label-s uppercase text-fg-muted">
              APARTMENT
            </dt>
            <dd className="truncate text-xs font-medium text-fg">
              {liveCase.unitName}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="font-mono text-label-s uppercase text-fg-muted">
              ADDRESS
            </dt>
            <dd className="truncate text-xs text-fg">
              {liveCase.unitAddress || liveCase.cityName}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="font-mono text-label-s uppercase text-fg-muted">
              GUEST
            </dt>
            <dd className="truncate text-xs text-fg">{liveCase.guestName}</dd>
            <dd className="truncate text-[11px] text-fg-muted">
              {liveCase.partySizeLabel}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="font-mono text-label-s uppercase text-fg-muted">
              STAY
            </dt>
            <dd className="truncate text-xs text-fg">
              {liveCase.stayDatesLabel}
            </dd>
            <dd className="truncate font-mono text-[11px] text-fg-muted">
              {liveCase.reservationId}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="font-mono text-label-s uppercase text-fg-muted">
              SOURCE
            </dt>
            <dd className="truncate text-xs font-medium text-fg">
              {intake.label}
            </dd>
            <dd className="truncate text-[11px] text-fg-muted">
              Booked: {bookingChannel}
            </dd>
          </div>
        </dl>

        {/* TABS */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-divider px-6 py-2.5">
          <div className="flex items-center gap-1.5" role="tablist">
            {(
              [
                {
                  id: "trades" as const,
                  label: `TRADES & STEPS (${liveCase.tickets.length})`,
                },
                {
                  id: "chat" as const,
                  label: `GUEST CHAT (${chatMessages.length})`,
                },
                {
                  id: "closure" as const,
                  label: "CLOSURE",
                },
              ] as const
            ).map((tab) => {
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setActiveTab(tab.id)}
                  className={[
                    "rounded-[var(--radius-lg)] px-3 py-1.5 font-mono text-label-s uppercase transition-colors cursor-pointer",
                    selected
                      ? "bg-inverse text-fg-inverse"
                      : "bg-bg-secondary text-fg-subtle hover:bg-bg-soft hover:text-fg",
                  ].join(" ")}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {localNotice ? (
            <span className="font-mono text-label-s uppercase text-fg-subtle">
              {localNotice}
            </span>
          ) : null}
        </div>

        {/* SCROLLABLE BODY */}
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 py-4">
          {activeTab === "trades" ? (
            <>
              {/* Interactive Trades / Departments ("Gewerke") Filter Bar */}
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setTradeFilter("ALL")}
                  className={[
                    "rounded-[var(--radius-pill)] px-3 py-1.5 font-mono text-label-s uppercase transition-colors cursor-pointer",
                    tradeFilter === "ALL"
                      ? "bg-brand text-[var(--text-on-brand)]"
                      : "bg-bg-secondary text-fg-subtle hover:bg-bg-soft hover:text-fg",
                  ].join(" ")}
                >
                  ALL ({liveCase.tickets.length})
                </button>
                {ALL_TEAMS.map((team) => {
                  const teamTickets = liveCase.tickets.filter(
                    (t) => t.team === team
                  );
                  const doneCount = teamTickets.filter(
                    (t) => t.status === "done"
                  ).length;
                  const selected = tradeFilter === team;
                  return (
                    <button
                      key={team}
                      type="button"
                      onClick={() => setTradeFilter(team)}
                      className={[
                        "rounded-[var(--radius-pill)] px-3 py-1.5 font-mono text-label-s uppercase tabular-nums transition-colors cursor-pointer",
                        selected
                          ? "bg-brand text-[var(--text-on-brand)]"
                          : teamTickets.length > 0
                            ? "bg-bg-secondary text-fg hover:bg-bg-soft"
                            : "bg-bg-secondary/50 text-fg-muted hover:bg-bg-soft hover:text-fg-subtle",
                      ].join(" ")}
                    >
                      {TEAM_SHORT_LABEL[team]} ({doneCount}/{teamTickets.length})
                    </button>
                  );
                })}
              </div>

              {/* Steps for Selected Trade */}
              {filteredTickets.length === 0 ? (
                <div className="rounded-[var(--radius-xl)] bg-bg-secondary px-4 py-6 text-center">
                  <p className="font-mono text-label-s uppercase text-fg-muted">
                    NO STEPS ASSIGNED
                  </p>
                  <p className="mt-1 text-sm text-fg-subtle">
                    {tradeFilter === "ALL"
                      ? "No plan steps exist yet for this case."
                      : `${tradeFilter} has no steps on this case.`}
                  </p>
                </div>
              ) : (
                <div className="flex flex-col gap-2.5">
                  {filteredTickets.map((ticket) => {
                    const statusMeta = STATUS_BADGE_MAP[ticket.status];
                    return (
                      <div
                        key={ticket.id}
                        className={[
                          "flex flex-col gap-2.5 rounded-[var(--radius-xl)] border border-divider bg-bg p-4",
                          ticket.adaptedReason
                            ? "border-l-[3px] border-l-brand"
                            : "",
                        ].join(" ")}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex min-w-0 items-center gap-2.5">
                            <TrackLabel track={ticket.track} />
                            <div className="min-w-0">
                              <p className="text-sm font-medium text-fg">
                                {ticket.title}
                              </p>
                              <p className="mt-0.5 font-mono text-label-s uppercase text-fg-muted">
                                {ticket.team} · {ticket.owner} · {ticket.dueLabel}
                              </p>
                            </div>
                          </div>
                          <Badge variant="status" status={statusMeta.tone}>
                            {statusMeta.label}
                          </Badge>
                        </div>

                        <p className="text-sm leading-[20px] text-fg-subtle">
                          {ticket.detail}
                        </p>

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
                          <div className="flex items-center gap-2 flex-wrap">
                            <OwnerChip team={ticket.team} name={ticket.owner} />
                            <Badge variant="neutral">{ticket.rule}</Badge>
                          </div>
                          {liveCase.dispatchApproved ? (
                            ticket.status !== "done" ? (
                              <Button
                                variant="tertiary"
                                size="sm"
                                disabled={busy}
                                onClick={() =>
                                  onSetTicketStatus(ticket.id, "done")
                                }
                              >
                                Mark done
                              </Button>
                            ) : (
                              <Button
                                variant="tertiary"
                                size="sm"
                                disabled={busy}
                                onClick={() =>
                                  onSetTicketStatus(ticket.id, "in_progress")
                                }
                              >
                                Reopen
                              </Button>
                            )
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          ) : activeTab === "chat" ? (
            <div className="flex flex-col gap-3">
              {chatMessages.map((m) => {
                const isGuest = m.role === "user";
                return (
                  <div
                    key={m.id}
                    className={`flex flex-col gap-1 ${isGuest ? "items-start" : "items-end"}`}
                  >
                    <div
                      className={[
                        "max-w-[85%] rounded-[var(--radius-xl)] px-3.5 py-2.5 text-sm leading-[20px]",
                        isGuest
                          ? "border border-divider bg-bg text-fg"
                          : m.role === "team"
                            ? "bg-inverse text-fg-inverse"
                            : "bg-bg-secondary text-fg-subtle",
                      ].join(" ")}
                    >
                      {m.imageDataUrl ? (
                        <button
                          type="button"
                          onClick={() => onOpenPhoto?.(m.imageDataUrl!)}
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

              {canSendToGuest ? (
                <div className="mt-2 flex items-end gap-2 rounded-[var(--radius-xl)] border border-[var(--divider-medium)] bg-bg p-2">
                  <textarea
                    rows={2}
                    value={guestReplyText}
                    onChange={(e) => setGuestReplyText(e.target.value)}
                    placeholder="Reply directly to guest..."
                    className="flex-1 resize-none bg-transparent px-1.5 py-1 text-sm text-fg placeholder:text-fg-muted focus:outline-none"
                  />
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={!guestReplyText.trim() || busy}
                    onClick={() => void handleSendGuestReply()}
                  >
                    Send to guest
                  </Button>
                </div>
              ) : (
                <p className="pt-2 text-center font-mono text-label-s uppercase text-fg-muted">
                  GC SENDS REPLIES TO GUESTS
                </p>
              )}
            </div>
          ) : (
            <CaseClosureCard closure={closure} attention={attention} />
          )}
        </div>

        {/* PERSISTENT FOOTER: WRITE A NOTE IF SOMETHING IS MISSING */}
        {liveCase.tickets.length > 0 ? (
          <div className="shrink-0 border-t border-divider bg-bg-secondary px-6 py-3.5">
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="font-mono text-label-s uppercase text-fg-muted">
                  MISSING INFO OR TEAM NOTE
                </span>
                <select
                  aria-label="Target step for note"
                  value={effectiveNoteTicketId}
                  onChange={(e) => setSelectedTicketId(e.target.value)}
                  className="h-7 max-w-[320px] rounded-[var(--radius-md)] border border-divider bg-bg px-2 text-xs text-fg focus:border-[var(--divider-strong)] focus:outline-none"
                >
                  {liveCase.tickets.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.team} — {t.title}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex items-end gap-2">
                <textarea
                  rows={2}
                  value={noteText}
                  onChange={(e) => setNoteText(e.target.value)}
                  placeholder="Write what is missing or send an update to Guest Communication..."
                  className="flex-1 resize-none rounded-[var(--radius-lg)] border border-divider bg-bg px-3 py-2 text-sm text-fg placeholder:text-fg-muted focus:border-[var(--divider-strong)] focus:outline-none"
                />
                <Button
                  variant="primary"
                  size="sm"
                  disabled={!noteText.trim() || !effectiveNoteTicketId || busy}
                  onClick={() => void handleSendNote()}
                >
                  Send to GC
                </Button>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
