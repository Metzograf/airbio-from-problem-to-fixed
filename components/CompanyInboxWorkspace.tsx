"use client";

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
import type { LearnedMemoryEntry } from "@/lib/learning-memory";
import { toGuestStatusView } from "@/lib/guest-status-view";
import { GuestProgressCard } from "@/components/GuestProgressCard";
import {
  Badge,
  Button,
  Card,
  OwnerChip,
  TrackLabel,
  type StatusTone,
} from "@/components/ui";

type RoleView =
  | "Guest Communication"
  | "Property Management"
  | "Central Ops"
  | "Guest Experience"
  | "All Roles";

const ROLES: Array<{ id: RoleView; initials: string; subtitle: string }> = [
  { id: "Guest Communication", initials: "GC", subtitle: "Lena Hartmann" },
  { id: "Property Management", initials: "PM", subtitle: "Sophie Wendt" },
  { id: "Central Ops", initials: "CO", subtitle: "Felix Brandt" },
  { id: "Guest Experience", initials: "GE", subtitle: "Priya Menon" },
  { id: "All Roles", initials: "OP", subtitle: "Full operations" },
];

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

function sortByPriorityThenFCFS(list: LiveCaseState[]): LiveCaseState[] {
  return [...list].sort((a, b) => {
    const rankDiff = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (rankDiff !== 0) return rankDiff;
    return a.createdAt - b.createdAt;
  });
}

function SeverityDot({ severity }: { severity: CaseSeverity }) {
  const styles: Record<CaseSeverity, string> = {
    urgent: "bg-[var(--status-urgent-fg)]",
    high: "bg-[var(--status-high-fg)]",
    medium: "bg-[var(--status-medium-dot)]",
    low: "border-2 border-[var(--text-muted)] bg-transparent",
    unclear: "bg-[var(--text-muted)]",
  };

  return (
    <span
      aria-label={severity}
      title={severity.toUpperCase()}
      className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${styles[severity]}`}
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
                        {item.id} · {item.guestName} · {item.unitName}
                      </span>
                      <span className="font-mono text-label-s tabular-nums text-fg-muted shrink-0">
                        {item.messages.slice(-1)[0]?.timestamp ?? ""}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-xs text-fg-subtle">
                      {latestGuestMsg}
                    </p>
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

const DEFAULT_OWNER_BY_TEAM: Record<ArbioTeam, string> = {
  "Guest Communication": "Lena Hartmann",
  "Property Management": "Sophie Wendt",
  "Central Ops": "Felix Brandt",
  "Guest Experience": "Priya Menon",
};

const ALL_TEAMS: ArbioTeam[] = [
  "Guest Communication",
  "Property Management",
  "Central Ops",
  "Guest Experience",
];

function CollapsibleSubTicket({
  ticket,
  dispatchApproved,
  onSetStatus,
  onSubmitReply,
  onEditTicket,
  onDeleteTicket,
}: {
  ticket: ParallelTicket;
  dispatchApproved: boolean;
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
  const [expanded, setExpanded] = useState(false);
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
  const presets = QUICK_REPLIES_BY_TEAM[ticket.team] ?? [];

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
        "rounded-[var(--radius-xl)] border border-divider bg-bg transition-colors",
        ticket.adaptedReason ? "border-l-[3px] border-l-brand" : "",
      ].join(" ")}
    >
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
            <p className="mt-0.5 truncate font-mono text-label-s uppercase text-fg-muted">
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
                    setEditOwner(DEFAULT_OWNER_BY_TEAM[nextTeam]);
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
                        owner: editOwner.trim() || DEFAULT_OWNER_BY_TEAM[editTeam],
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

function PendingGuestDraftItem({
  draft,
  canApprove,
  onApprove,
  onDismiss,
}: {
  draft: LivePendingGuestDraft;
  canApprove: boolean;
  onApprove: (text: string) => void;
  onDismiss: () => void;
}) {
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
        <Badge variant="brand">
          DRAFT · {ROLES.find((r) => r.id === draft.department)?.initials ?? "OPS"}
        </Badge>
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
              disabled={!text.trim()}
              onClick={() => onApprove(text)}
            >
              Approve & send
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
  operatorToken?: string;
  requiresOperatorUnlock?: boolean;
}

export function CompanyInboxWorkspace({
  initialSessionId,
  operatorToken: initialOperatorToken,
  requiresOperatorUnlock = false,
}: CompanyInboxWorkspaceProps = {}) {
  const router = useRouter();
  const [operatorToken, setOperatorToken] = useState<string>(
    initialOperatorToken ?? ""
  );
  const [locked, setLocked] = useState<boolean>(
    requiresOperatorUnlock && !initialOperatorToken
  );
  const [unlockInput, setUnlockInput] = useState("");
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [allCases, setAllCases] = useState<LiveCaseState[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(
    initialSessionId ?? null
  );
  const [roleView, setRoleView] = useState<RoleView>("Guest Communication");
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);

  // Restore saved role from localStorage on reload
  // Restore saved role & persisted chat collapse preferences from localStorage on reload
  const [chatOpen, setChatOpen] = useState(true);
  const [operatorCardCollapsed, setOperatorCardCollapsed] = useState(false);

  useEffect(() => {
    try {
      const savedRole = window.localStorage.getItem("arbio:company:role");
      if (savedRole && ROLES.some((r) => r.id === savedRole)) {
        setRoleView(savedRole as RoleView);
      }
      const savedChatOpen = window.localStorage.getItem(
        "arbio:company:chat-open"
      );
      if (savedChatOpen === "false") {
        setChatOpen(false);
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
    setAccountMenuOpen(false);
    if (rolePopoverRef.current?.matches(":popover-open")) {
      rolePopoverRef.current.hidePopover();
    }
    try {
      window.localStorage.setItem("arbio:company:role", nextRole);
    } catch {
      // ignore storage errors
    }
  };

  const handleSelectCase = (sessionId: string) => {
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
  const [missingSessionNotice, setMissingSessionNotice] = useState<
    string | null
  >(null);
  const [lightboxImage, setLightboxImage] = useState<string | null>(null);
  const [directChatInput, setDirectChatInput] = useState("");
  const [refinePrompt, setRefinePrompt] = useState("");
  const [refining, setRefining] = useState(false);
  const [proposal, setProposal] = useState<{
    changeSummary: string;
    proposedTickets: ParallelTicket[];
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
  const [ruleAutoHandover, setRuleAutoHandover] = useState(false);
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

  const fetchCases = useCallback(async () => {
    if (locked) return;
    try {
      const res = await fetch("/api/live-cases?scope=operator", {
        cache: "no-store",
        headers: operatorHeaders,
      });
      if (!res.ok) return;
      const data = (await res.json()) as { cases?: LiveCaseState[] };
      const list = data.cases ?? [];
      setAllCases(list);
      setSelectedSessionId((prev) => {
        if (
          prev &&
          list.some((c) => c.sessionId === prev || c.id === prev)
        ) {
          return prev;
        }
        if (
          initialSessionId &&
          list.length > 0 &&
          !list.some(
            (c) =>
              c.sessionId === initialSessionId || c.id === initialSessionId
          )
        ) {
          setMissingSessionNotice(
            `Session ${initialSessionId} is no longer active. Showing latest case.`
          );
          return list[0]?.sessionId ?? null;
        }
        return initialSessionId ?? list[0]?.sessionId ?? null;
      });
    } catch {
      // ignore transient errors
    }
  }, [initialSessionId, locked, operatorHeaders]);

  useEffect(() => {
    void fetchCases();
    const interval = setInterval(() => void fetchCases(), 2000);
    return () => clearInterval(interval);
  }, [fetchCases]);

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
    if (!confirmClearMemory) return;
    const t = setTimeout(() => setConfirmClearMemory(false), 4000);
    return () => clearTimeout(t);
  }, [confirmClearMemory]);

  useEffect(() => {
    if (!feedback || feedback.tone !== "info") return;
    const t = setTimeout(() => setFeedback(null), 3500);
    return () => clearTimeout(t);
  }, [feedback]);

  async function postAction(
    payload: Record<string, unknown>,
    successMessage?: string
  ): Promise<boolean> {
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
      if (!res.ok) {
        setFeedback({
          tone: "warning",
          message: "Action could not be saved. Please try again.",
        });
        return false;
      }
      const data = (await res.json()) as { cases?: LiveCaseState[] };
      if (data.cases) {
        setAllCases(data.cases);
      }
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

  // Categorize & sort: Priority (Urgent -> High -> Medium -> Low -> Unclear), then FCFS (createdAt asc)
  const categorized = useMemo(() => {
    const aiHandled = sortByPriorityThenFCFS(
      filteredCases.filter((c) => !c.handover && !c.planActivated && !c.resolved)
    );
    const newCases = sortByPriorityThenFCFS(
      filteredCases.filter(
        (c) => (c.handover || c.planActivated) && !c.dispatchApproved && !c.resolved
      )
    );
    const inProgress = sortByPriorityThenFCFS(
      filteredCases.filter((c) => c.dispatchApproved && !c.resolved)
    );
    const resolved = sortByPriorityThenFCFS(
      filteredCases.filter((c) => c.resolved)
    );
    return { newCases, inProgress, aiHandled, resolved };
  }, [filteredCases]);

  const activeCase =
    allCases.find(
      (c) => c.sessionId === selectedSessionId || c.id === selectedSessionId
    ) ??
    categorized.newCases[0] ??
    categorized.inProgress[0] ??
    categorized.aiHandled[0] ??
    categorized.resolved[0] ??
    null;

  // Reset case-scoped draft/proposal inputs whenever switching cases to prevent cross-case overwrites
  const activeCaseId = activeCase?.id ?? null;
  useEffect(() => {
    setProposal(null);
    setRefinePrompt("");
    setAddingTicket(false);
    setNewTitle("");
    setNewDetail("");
    setDirectChatInput("");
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

  async function handleRefineSubmit() {
    if (!activeCase || !refinePrompt.trim() || refining) return;
    setRefining(true);
    setFeedback(null);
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
      };
      setProposal(data);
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

  async function handleDirectSend() {
    if (!activeCase || !directChatInput.trim() || !canSendToGuest) return;
    const text = directChatInput.trim();
    const ok = await postAction(
      {
        action: "send_team_message",
        caseKey: activeCase.id,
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
        setUnlockError("Invalid operator token.");
        return;
      }
      const data = (await res.json()) as { operatorToken?: string };
      if (data.operatorToken) {
        setOperatorToken(data.operatorToken);
      }
      setUnlockInput("");
      setLocked(false);
    } catch {
      setUnlockError("Could not verify operator token.");
    } finally {
      setBusy(false);
    }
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

          {/* Priority Legend */}
          <div
            className="flex flex-wrap items-center gap-x-2.5 gap-y-1 px-1 text-[10px] font-mono uppercase text-fg-muted"
            aria-label="Priority legend"
          >
            <span className="inline-flex items-center gap-1">
              <SeverityDot severity="urgent" /> Urgent
            </span>
            <span className="inline-flex items-center gap-1">
              <SeverityDot severity="high" /> High
            </span>
            <span className="inline-flex items-center gap-1">
              <SeverityDot severity="medium" /> Med
            </span>
            <span className="inline-flex items-center gap-1">
              <SeverityDot severity="low" /> Low
            </span>
            <span className="inline-flex items-center gap-1">
              <SeverityDot severity="unclear" /> Unclear
            </span>
          </div>

          {/* Collapsible Categories with Priority + FCFS Sorted Chats */}
          <div className="flex flex-1 flex-col gap-3 overflow-y-auto pr-0.5">
            <CollapsibleCategory
              label="New Cases"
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
              label="AI Handled"
              items={categorized.aiHandled}
              selectedId={activeCase?.sessionId ?? null}
              defaultOpen={false}
              onSelect={handleSelectCase}
            />

            <CollapsibleCategory
              label="Resolved"
              items={categorized.resolved}
              selectedId={activeCase?.sessionId ?? null}
              defaultOpen={false}
              onSelect={handleSelectCase}
            />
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
                "flex w-full items-center justify-between rounded-[var(--radius-lg)] px-2.5 py-2 font-mono text-label-s uppercase transition-colors cursor-pointer",
                confirmClearAll
                  ? "bg-inverse text-fg-inverse"
                  : "text-fg-muted hover:bg-bg-tint hover:text-fg",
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
                : "/guest"
            }
            className="flex items-center justify-between rounded-[var(--radius-lg)] border border-divider bg-bg px-3 py-2 font-mono text-label-s uppercase text-fg-subtle hover:bg-bg-tint hover:text-fg"
          >
            <span>GUEST CHAT</span>
            <span className="truncate max-w-[110px]">
              {activeCase ? activeCase.sessionId : "/GUEST"}
            </span>
          </Link>
        </div>
      </aside>

      {/* MAIN AREA: 2-COLUMN OPERATOR ROOM + RIGHT LIVE GUEST CHAT */}
      {!activeCase && !memoryDrawerOpen ? (
        <main className="flex flex-1 items-center justify-center p-8">
          <Card
            surface="secondary"
            density="default"
            className="flex max-w-lg flex-col items-center gap-3 py-12 text-center"
          >
            <h1 className="font-display text-h2 font-normal text-fg">
              Waiting for guest chats
            </h1>
            <p className="text-sm leading-[21px] text-fg-subtle">
              Every conversation started in /guest appears here automatically.
              AI-resolved chats stay tucked under AI Handled; escalated cases
              land in New Cases sorted by priority.
            </p>
            <div className="flex items-center gap-2 pt-2">
              <Link href="/guest">
                <Button variant="highlight" size="sm">
                  Open /guest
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
                Hierarchical rules distilled from past repairs and human decisions across units, buildings, and equipment.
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
                      "All learned rules deleted."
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
                      "Default seed rules restored."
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
                No learned lessons stored
              </p>
              <p className="text-xs leading-5 text-fg-subtle">
                All learned rules have been deleted. New lessons will be captured automatically when operators edit sub-tickets or send verified updates.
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
                            ? "PROPOSED RULE"
                            : "ACTIVE RULE"}
                        </Badge>
                        <Badge variant="neutral">
                          {entry.scopeType.toUpperCase()} RULE
                        </Badge>
                        <span className="font-mono text-label-s uppercase text-fg-muted">
                          {entry.scopeLabel} · {entry.sourceCitation}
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
                          aria-label="Rule title"
                          className="h-9 rounded-[var(--radius-lg)] border border-divider bg-bg px-3 text-sm text-fg focus:border-[var(--divider-strong)] focus:outline-none"
                        />
                        <textarea
                          rows={2}
                          value={editRuleSummary}
                          onChange={(e) => setEditRuleSummary(e.target.value)}
                          aria-label="Rule content"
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
                                "Learned rule updated."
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
                                "Learned rule deleted."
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
                                  "Rule approved for AI replies and ticket routing."
                                )
                              }
                            >
                              Approve rule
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
                                  "Rule paused."
                                )
                              }
                            >
                              Pause rule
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
          <main className="flex min-w-0 flex-col gap-5 p-6 xl:h-full xl:overflow-y-auto">
            {missingSessionNotice ? (
              <div
                role="status"
                className="flex items-center justify-between gap-2 rounded-[var(--radius-xl)] border border-divider bg-bg-secondary px-3.5 py-2 text-xs text-fg-subtle"
              >
                <span>{missingSessionNotice}</span>
                <button
                  type="button"
                  onClick={() => setMissingSessionNotice(null)}
                  className="font-mono text-label-s uppercase text-fg-muted hover:text-fg cursor-pointer"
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
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-3">
                <SeverityDot severity={activeCase.severity} />
                <div>
                  <h1 className="font-display text-h2 font-normal text-fg">
                    {activeCase.id} · {activeCase.unitName}
                  </h1>
                  <p className="text-sm text-fg-subtle">
                    {activeCase.guestName} · {activeCase.reservationId} ·{" "}
                    {activeCase.stayDatesLabel} · {activeCase.partySizeLabel} ·{" "}
                    {activeCase.cityName}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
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
                {!activeCase.handover && !activeCase.planActivated ? (
                  <Badge variant="neutral">AI HANDLED</Badge>
                ) : null}
                <Badge
                  variant="status"
                  status={
                    activeCase.severity === "unclear"
                      ? "low"
                      : activeCase.severity
                  }
                >
                  {activeCase.severity}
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
                    {activeCase.patternLabel}
                  </span>
                </div>
                <span className="font-mono text-label-s uppercase opacity-75 tabular-nums">
                  {activeCase.tickets.filter((t) => t.status === "done").length}
                  /{activeCase.tickets.length} DONE
                </span>
              </div>

              <p className="text-sm leading-[21px] opacity-85">
                {activeCase.customSubline ??
                  activeCase.progress?.guestStatusLine ??
                  activeCase.messages
                    .filter((m) => m.role === "user")
                    .slice(-1)[0]?.text ??
                  "Conversation active."}
              </p>

              {activeCase.planUpdatedReason ? (
                <div className="rounded-[var(--radius-lg)] bg-brand px-3 py-2 text-xs leading-4 text-[var(--text-on-brand)]">
                  <span className="font-mono text-label-s uppercase">
                    PLAN UPDATED:{" "}
                  </span>
                  <span>{activeCase.planUpdatedReason}</span>
                </div>
              ) : null}

              {activeCase.appliedLearnings &&
              activeCase.appliedLearnings.length > 0 ? (
                <div className="flex items-center justify-between gap-2 rounded-[var(--radius-lg)] bg-[var(--color-dark-60)] px-3 py-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Badge variant="brand">APPLIED MEMORY</Badge>
                    <span className="truncate text-xs opacity-90">
                      {activeCase.appliedLearnings[0]}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setMemoryDrawerOpen(true)}
                    className="shrink-0 font-mono text-label-s uppercase underline opacity-85 hover:opacity-100 cursor-pointer"
                  >
                    VIEW RULES
                  </button>
                </div>
              ) : null}

              <div className="flex items-center justify-between gap-2 rounded-[var(--radius-xl)] bg-[var(--color-dark-60)] px-3.5 py-2.5 flex-wrap">
                <span className="font-mono text-label-s uppercase opacity-80">
                  {!activeCase.planActivated
                    ? "AI ASSISTANT"
                    : !activeCase.dispatchApproved
                      ? "READY FOR APPROVAL"
                      : "DISPATCHED"}
                </span>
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
                            caseKey: activeCase.id,
                          },
                          "Draft sub-tickets generated."
                        )
                      }
                    >
                      Create tickets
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
                            caseKey: activeCase.id,
                          },
                          "Sub-tickets dispatched to departments."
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
                  <Badge variant="brand">IN PROGRESS</Badge>
                )}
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
                      {addingRule ? "CANCEL" : "ADD RULE"}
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
                              ? `Learned rules for ${activeCase.unitName} deleted.`
                              : "All learned rules deleted."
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
                            "Default seed rules restored."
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
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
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

                      <label className="flex items-center gap-2 rounded-[var(--radius-lg)] border border-divider bg-bg px-3 text-xs text-fg">
                        <input
                          type="checkbox"
                          checked={!ruleAutoHandover}
                          onChange={(e) =>
                            setRuleAutoHandover(!e.target.checked)
                          }
                        />
                        <span>Answer automatically without handover</span>
                      </label>
                    </div>

                    <input
                      type="text"
                      value={ruleTitle}
                      onChange={(e) => setRuleTitle(e.target.value)}
                      placeholder="Short rule title (e.g. Central heating work until Monday)"
                      className="h-9 rounded-[var(--radius-lg)] border border-divider bg-bg px-3 text-sm text-fg focus:border-[var(--divider-strong)] focus:outline-none"
                    />

                    <textarea
                      rows={2}
                      value={ruleSummary}
                      onChange={(e) => setRuleSummary(e.target.value)}
                      placeholder="Guest-safe answer or verified fact for future chats in this scope..."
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
                              replyEn: ruleSummary.trim(),
                              handover: ruleAutoHandover,
                              caseId: activeCase.id,
                            },
                            "Learned rule saved and active."
                          );
                          setRuleTitle("");
                          setRuleSummary("");
                          setAddingRule(false);
                        }}
                      >
                        Save rule
                      </Button>
                    </div>
                  </div>
                ) : null}

                {learnedEntries.length === 0 ? (
                  <p className="text-xs text-fg-muted">
                    No learned rules recorded for this scope yet. Edit a ticket or submit a department update to teach the system.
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
                                  ? "PROPOSED RULE"
                                  : `${entry.scopeType.toUpperCase()} RULE`}
                              </Badge>
                              <span className="font-mono text-label-s uppercase text-fg-muted">
                                {entry.scopeLabel} · {entry.sourceCitation}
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
                                aria-label="Rule title"
                                className="h-9 rounded-[var(--radius-lg)] border border-divider bg-bg px-3 text-sm text-fg focus:border-[var(--divider-strong)] focus:outline-none"
                              />
                              <textarea
                                rows={2}
                                value={editRuleSummary}
                                onChange={(e) =>
                                  setEditRuleSummary(e.target.value)
                                }
                                aria-label="Rule content"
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
                                      "Learned rule updated."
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
                                      "Learned rule deleted."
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
                                        "Rule approved for automated replies."
                                      )
                                    }
                                  >
                                    Approve rule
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
                                        "Rule moved back to review."
                                      )
                                    }
                                  >
                                    Pause rule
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

            {/* Collapsible Sub-Tickets + AI Refine + Manual Add */}
            {activeCase.planActivated ? (
              <section className="flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="font-display text-h3 font-normal text-fg">
                      Sub-tickets ({visibleTickets.length})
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
                  <Button
                    variant="tertiary"
                    size="sm"
                    onClick={() => setAddingTicket((prev) => !prev)}
                  >
                    {addingTicket ? "Cancel" : "+ Add sub-ticket"}
                  </Button>
                </div>

                {/* Iterative AI Prompt Bar to adjust or regenerate ticket draft */}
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
                    placeholder="Refine plan with prompt (e.g. add hotel voucher for Guest Experience, move heater to Central Ops)..."
                    className="flex-1 bg-transparent py-1.5 text-sm text-fg placeholder:text-fg-muted focus:outline-none"
                  />
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={!refinePrompt.trim() || refining}
                    onClick={() => void handleRefineSubmit()}
                  >
                    {refining ? "Refining..." : "Refine plan"}
                  </Button>
                </div>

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
                                caseKey: activeCase.id,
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
                            caseKey: activeCase.id,
                            ticket: {
                              title: newTitle.trim(),
                              detail: newDetail.trim(),
                              track: newTrack,
                              team: newTeam,
                              owner: DEFAULT_OWNER_BY_TEAM[newTeam],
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

                {visibleTickets.map((ticket) => (
                  <CollapsibleSubTicket
                    key={ticket.id}
                    ticket={ticket}
                    dispatchApproved={activeCase.dispatchApproved}
                    onSetStatus={(status) =>
                      void postAction({
                        action: "update_ticket",
                        caseKey: activeCase.id,
                        ticketId: ticket.id,
                        status,
                      })
                    }
                    onSubmitReply={(internalReply) =>
                      void postAction(
                        {
                          action: "department_reply",
                          caseKey: activeCase.id,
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
                          caseKey: activeCase.id,
                          ticketId: ticket.id,
                          patch,
                        },
                        "Sub-ticket updated."
                      )
                    }
                    onDeleteTicket={() =>
                      void postAction(
                        {
                          action: "delete_ticket",
                          caseKey: activeCase.id,
                          ticketId: ticket.id,
                        },
                        "Sub-ticket deleted."
                      )
                    }
                  />
                ))}
              </section>
            ) : null}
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
                      onApprove={(edited) =>
                        void postAction(
                          {
                            action: "approve_draft",
                            caseKey: activeCase.id,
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
                            caseKey: activeCase.id,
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
                {activeCase.messages.map((m) => {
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
