"use client";

import { useEffect, useState } from "react";

export type GuestHistoryStatus =
  | "active"
  | "confirm"
  | "late"
  | "answered"
  | "resolved"
  | "draft";

export interface GuestSupportHistoryItem {
  sessionId: string;
  title: string;
  preview: string;
  updatedAt: number;
  timeLabel: string;
  status: GuestHistoryStatus;
  messageCount: number;
}

interface SupportHistorySidebarProps {
  open: boolean;
  items: GuestSupportHistoryItem[];
  currentSessionId: string;
  propertyLabel: string;
  onClose: () => void;
  onSelectSession: (sessionId: string) => void;
  onNewRequest: () => void;
  onDeleteSession: (sessionId: string) => void;
}

const STATUS_BADGE: Record<
  GuestHistoryStatus,
  { label: string; dotClass: string; pillClass: string }
> = {
  active: {
    label: "ACTIVE",
    dotClass: "border border-inverse bg-brand",
    pillClass: "bg-brand text-[var(--text-on-brand)]",
  },
  confirm: {
    label: "CONFIRM",
    dotClass: "border border-inverse bg-brand",
    pillClass: "bg-brand text-[var(--text-on-brand)]",
  },
  late: {
    label: "LATE",
    dotClass: "bg-[var(--status-high-fg)]",
    pillClass: "bg-[var(--status-high-bg)] text-[var(--status-high-fg)]",
  },
  answered: {
    label: "ANSWERED",
    dotClass: "bg-[var(--text-muted)]",
    pillClass: "bg-bg-soft text-fg-subtle",
  },
  resolved: {
    label: "RESOLVED",
    dotClass: "bg-inverse",
    pillClass: "bg-bg-soft text-fg-subtle",
  },
  draft: {
    label: "NEW",
    dotClass: "border border-[var(--text-muted)] bg-transparent",
    pillClass: "bg-bg-soft text-fg-muted",
  },
};

export function SupportHistorySidebar({
  open,
  items,
  currentSessionId,
  propertyLabel,
  onClose,
  onSelectSession,
  onNewRequest,
  onDeleteSession,
}: SupportHistorySidebarProps) {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    if (!confirmDeleteId) return;
    const t = setTimeout(() => setConfirmDeleteId(null), 3500);
    return () => clearTimeout(t);
  }, [confirmDeleteId]);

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

  const activeItems = items.filter(
    (item) => item.status !== "resolved" || item.sessionId === currentSessionId
  );
  const resolvedItems = items.filter(
    (item) => item.status === "resolved" && item.sessionId !== currentSessionId
  );

  const renderRow = (item: GuestSupportHistoryItem) => {
    const isCurrent = item.sessionId === currentSessionId;
    const meta = STATUS_BADGE[item.status];
    const isConfirmingDelete = confirmDeleteId === item.sessionId;

    return (
      <div
        key={item.sessionId}
        className={[
          "group flex items-stretch gap-1 rounded-[var(--radius-xl)] border transition-colors",
          isCurrent
            ? "border-[var(--divider-medium)] bg-bg text-fg"
            : "border-transparent text-fg-subtle hover:bg-bg-tint hover:text-fg",
        ].join(" ")}
      >
        <button
          type="button"
          onClick={() => {
            onSelectSession(item.sessionId);
            onClose();
          }}
          aria-current={isCurrent ? "page" : undefined}
          className="flex min-h-14 min-w-0 flex-1 flex-col justify-center gap-1 py-2.5 pl-3 pr-1.5 text-left cursor-pointer"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="flex min-w-0 items-center gap-2">
              <span
                aria-hidden="true"
                className={`h-2 w-2 shrink-0 rounded-full ${meta.dotClass}`}
              />
              <span className="truncate text-[13px] font-medium text-fg">
                {item.title}
              </span>
            </span>
            <span className="shrink-0 font-mono text-label-s uppercase tabular-nums text-fg-muted">
              {item.timeLabel}
            </span>
          </div>

          <div className="flex items-center justify-between gap-2 pl-4">
            <span className="truncate text-xs text-fg-subtle">
              {item.preview}
            </span>
            <span
              className={`shrink-0 rounded-[var(--radius-lg)] px-1.5 py-0.5 font-mono text-label-s uppercase ${meta.pillClass}`}
            >
              {meta.label}
            </span>
          </div>
        </button>

        {items.length > 1 ? (
          <button
            type="button"
            onBlur={() => setConfirmDeleteId(null)}
            onClick={() => {
              if (!isConfirmingDelete) {
                setConfirmDeleteId(item.sessionId);
                return;
              }
              setConfirmDeleteId(null);
              onDeleteSession(item.sessionId);
            }}
            aria-label={
              isConfirmingDelete ? "Confirm remove request" : "Remove request"
            }
            title={isConfirmingDelete ? "Tap again to remove" : "Remove"}
            className={[
              "my-auto mr-1 flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-[var(--radius-lg)] px-2 font-mono text-label-s uppercase transition-colors cursor-pointer",
              isConfirmingDelete
                ? "bg-inverse text-fg-inverse"
                : "text-fg-subtle hover:bg-bg-soft hover:text-fg pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 pointer-fine:focus-visible:opacity-100",
            ].join(" ")}
          >
            {isConfirmingDelete ? (
              "REMOVE"
            ) : (
              <span aria-hidden="true" className="text-[16px] leading-none">
                ×
              </span>
            )}
          </button>
        ) : null}
      </div>
    );
  };

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between bg-bg-secondary px-3.5 pt-[max(0.875rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]">
      <div className="flex min-h-0 flex-1 flex-col gap-3">
        {/* Top Row: Title + Mobile Close */}
        <div className="flex items-center justify-between gap-2 px-1">
          <div>
            <span className="block font-mono text-label-s uppercase text-fg">
              SUPPORT HISTORY
            </span>
            <span className="mt-0.5 block truncate font-mono text-label-s uppercase text-fg-muted">
              {propertyLabel}
            </span>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close support history"
            className="flex min-h-11 min-w-11 items-center justify-center rounded-[var(--radius-pill)] bg-bg px-3 font-mono text-label-s uppercase text-fg-subtle transition-colors hover:bg-bg-soft hover:text-fg lg:hidden"
          >
            CLOSE
          </button>
        </div>

        {/* Primary New Support Request CTA */}
        <button
          type="button"
          onClick={() => {
            onNewRequest();
            onClose();
          }}
          className="flex min-h-11 w-full items-center justify-center gap-2 rounded-[var(--radius-lg)] bg-inverse px-4 font-mono text-label-m uppercase text-fg-inverse transition-colors hover:bg-[var(--color-dark-80)] cursor-pointer"
        >
          <span>+ NEW REQUEST</span>
        </button>

        {/* Scrollable History List */}
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pr-0.5">
          <div className="flex flex-col gap-1">
            <span className="px-2 py-1 font-mono text-label-s uppercase text-fg-muted">
              OPEN & RECENT ({activeItems.length})
            </span>
            {activeItems.length === 0 ? (
              <p className="px-2 py-2 text-xs text-fg-muted">
                No active support requests yet.
              </p>
            ) : (
              activeItems.map(renderRow)
            )}
          </div>

          {resolvedItems.length > 0 ? (
            <div className="flex flex-col gap-1 border-t border-divider pt-2.5">
              <span className="px-2 py-1 font-mono text-label-s uppercase text-fg-muted">
                RESOLVED ({resolvedItems.length})
              </span>
              {resolvedItems.map(renderRow)}
            </div>
          ) : null}
        </div>
      </div>

      <div className="shrink-0 border-t border-divider pt-3 px-1">
        <p className="text-xs leading-4 text-fg-muted">
          Each support request keeps its own live status and message thread.
        </p>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop persistent/collapsible sidebar */}
      <aside
        aria-label="Support history"
        className={[
          "hidden shrink-0 border-r border-divider bg-bg-secondary lg:block lg:w-[288px]",
        ].join(" ")}
      >
        {sidebarContent}
      </aside>

      {/* Mobile slide-over drawer */}
      {open ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Support history"
          className="fixed inset-0 z-40 flex lg:hidden"
        >
          <div className="h-full w-[85vw] max-w-[310px] shrink-0 border-r border-divider bg-bg-secondary">
            {sidebarContent}
          </div>
          <button
            type="button"
            aria-label="Close support history backdrop"
            onClick={onClose}
            className="flex-1 bg-[var(--color-overlay)]"
          />
        </div>
      ) : null}
    </>
  );
}
