"use client";

import { useState, useRef, useEffect } from "react";
import type { ConversationMessage, S01CaseContext } from "@/lib/data";
import type { CaseInterpretation, InterpretResponse, TaskItem } from "@/lib/schemas";
import {
  Badge,
  Button,
  Card,
  GuestRoadmap,
  Message,
  OwnerChip,
  TimelineItem,
  TrackLabel,
  type StatusTone,
} from "@/components/ui";

interface CaseRoadmapWorkspaceProps {
  context: S01CaseContext;
}

const CHANNEL_LABELS: Record<string, string> = {
  airbnbOfficial: "AIRBNB",
  bookingcom: "BOOKING",
  expedia: "EXPEDIA",
  homeaway: "VRBO",
  direct: "DIRECT",
};

function formatTime(iso: string): string {
  const match = iso.match(/T(\d{2}:\d{2})/);
  return match ? match[1] : iso;
}

function formatShortDate(iso: string): string {
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})/);
  if (!match) return iso;
  const [, , month, day, time] = match;
  const months = ["", "JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
  if (month === "11" && day === "28") return `TODAY ${time}`;
  return `${day} ${months[Number(month)] ?? month} ${time}`;
}

function formatDueClock(dueInMinutes: number): string {
  const baseMinutes = 10 * 60; // Fixed now = 10:00
  const total = baseMinutes + dueInMinutes;
  const h = Math.floor(total / 60) % 24;
  const m = total % 60;
  const hh = String(h).padStart(2, "0");
  const mm = String(m).padStart(2, "0");
  return `DUE ${hh}:${mm} (+${dueInMinutes}M)`;
}

function mapSeverityToStatus(severity: CaseInterpretation["severity"]): StatusTone {
  return severity;
}

function mapMessageVariant(msg: ConversationMessage): "guest" | "ai" | "team" {
  if (msg.isIncoming) return "guest";
  if (msg.isAutomation || msg.sentBy === "Auto-reply" || msg.sentBy?.includes("automatic")) {
    return "ai";
  }
  return "team";
}

function TaskCard({
  task,
  track,
}: {
  task: TaskItem;
  track: "bridge" | "repair";
}) {
  return (
    <Card
      surface="default"
      density="compact"
      accentChanged={track === "bridge"}
      className="flex flex-col gap-3"
    >
      <div className="flex items-start justify-between gap-2 flex-wrap">
        <span className="font-mono text-label-s uppercase tabular-nums text-[var(--text-muted)] shrink-0 pt-1">
          {formatDueClock(task.dueInMinutes)}
        </span>
        <Badge variant="neutral">{task.rule}</Badge>
      </div>
      <p className="text-sm leading-[21px] text-[var(--text-default)]">
        {task.action}
      </p>
      <div className="pt-2 border-t border-[var(--divider-subtle)]">
        <OwnerChip team={task.team} name={task.person} />
      </div>
    </Card>
  );
}

export function CaseRoadmapWorkspace({ context }: CaseRoadmapWorkspaceProps) {
  const [messages, setMessages] = useState<ConversationMessage[]>(
    context.conversation.messages
  );
  const [showEarlier, setShowEarlier] = useState(false);
  const [interpretation, setInterpretation] = useState<CaseInterpretation | null>(
    null
  );
  const [sourceMeta, setSourceMeta] = useState<{
    source: "gemini" | "fixture";
    model: string;
    fallbackReason?: string;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draftText, setDraftText] = useState("");
  const [isEditingDraft, setIsEditingDraft] = useState(false);
  const [draftSent, setDraftSent] = useState(false);

  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const todayMessages = messages.filter((m) => m.date.startsWith("2026-11-28"));
  const earlierMessages = messages.filter((m) => !m.date.startsWith("2026-11-28"));
  const visibleMessages = showEarlier ? messages : todayMessages;

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length]);

  const currentStep = draftSent ? 2 : interpretation ? 1 : 0;

  const roadmapStepMeta = {
    0: { time: "TODAY 07:48" },
    ...(interpretation ? { 1: { time: "TODAY 10:00" } } : {}),
    ...(draftSent ? { 2: { time: "TODAY 10:00" } } : {}),
  };

  const nowCard = draftSent
    ? {
        eyebrow: "On the way",
        body: "We are bringing a second portable heater for the roof bedroom and confirming the emergency heating technician arrival window within 30 minutes.",
      }
    : interpretation
      ? {
          eyebrow: "What you can do right now",
          body: "Keep the hallway cupboard electric heater running in the main room. Our team is preparing a second heater and an emergency boiler visit.",
        }
      : {
          eyebrow: "Reported",
          body: "Your message about the F.28 boiler fault has been received. Our Berlin operations team is reviewing the case.",
        };

  async function handleInterpret() {
    setLoading(true);
    setError(null);

    try {
      const res = await fetch("/api/interpret", { method: "POST" });
      if (!res.ok) {
        const text = await res.text();
        throw new Error(text || `Request failed with status ${res.status}`);
      }
      const data = (await res.json()) as InterpretResponse;
      setInterpretation(data.interpretation);
      setDraftText(data.interpretation.guestMessageDraft);
      setDraftSent(false);
      setIsEditingDraft(false);
      setSourceMeta({
        source: data.source,
        model: data.model,
        fallbackReason: data.fallbackReason,
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not interpret case."
      );
    } finally {
      setLoading(false);
    }
  }

  function handleApproveAndSend() {
    if (!draftText.trim() || draftSent) return;

    const newMessage: ConversationMessage = {
      id: `approved-${Date.now()}`,
      conversationId: context.conversation.id,
      body: draftText.trim(),
      isIncoming: false,
      isSeen: true,
      status: "sent",
      communicationType: context.reservation.channelName,
      isAutomation: false,
      date: context.now,
      sentBy: "Lena Hartmann",
    };

    setMessages((prev) => [...prev, newMessage]);
    setDraftSent(true);
    setIsEditingDraft(false);
  }

  const channelLabel =
    CHANNEL_LABELS[context.reservation.channelName] ??
    context.reservation.channelName.toUpperCase();

  return (
    <div className="min-h-screen bg-[var(--bg-default)] text-[var(--text-default)]">
      {/* Top Header */}
      <header className="border-b border-[var(--divider-subtle)] bg-[var(--bg-default)]">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-6 px-6 py-4">
          <div className="flex items-center gap-6 min-w-0">
            <img
              src="/arbio-logo.svg"
              alt="Arbio"
              className="h-5 w-auto shrink-0"
            />
            <span
              aria-hidden="true"
              className="h-5 w-px bg-[var(--divider-subtle)] shrink-0"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-mono text-label-s uppercase text-[var(--text-muted)]">
                  CASE S01
                </span>
                <span className="font-mono text-label-s uppercase text-[var(--text-muted)]">
                  ·
                </span>
                <span className="font-mono text-label-s uppercase tabular-nums text-[var(--text-muted)]">
                  SAT 28 NOV 2026 · 10:00 CET
                </span>
                <Badge variant="neutral">{channelLabel}</Badge>
                {sourceMeta ? (
                  <Badge
                    variant={sourceMeta.source === "gemini" ? "brand" : "neutral"}
                  >
                    {sourceMeta.source === "gemini"
                      ? `GEMINI · ${sourceMeta.model}`
                      : "FIXTURE MODE"}
                  </Badge>
                ) : null}
              </div>
              <h1 className="font-display text-h3 font-normal text-[var(--text-default)] truncate mt-1">
                {context.unit.profile.name} — Heating stops on a cold Saturday
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="hidden xl:flex flex-col items-end">
              <span className="font-mono text-label-s uppercase text-[var(--text-muted)]">
                {context.reservation.resourceId}
              </span>
              <span className="text-sm leading-[21px] text-[var(--text-subtle)]">
                {context.reservation.guest.fullName} ·{" "}
                {context.reservation.guest.composition.adults} adults,{" "}
                {context.reservation.guest.composition.children} child (2y)
              </span>
            </div>
            <Button
              variant={interpretation ? "secondary" : "highlight"}
              onClick={handleInterpret}
              disabled={loading}
            >
              {loading
                ? "Interpreting..."
                : interpretation
                  ? "Re-interpret case"
                  : "Interpret case"}
            </Button>
          </div>
        </div>
      </header>

      {/* Main 3-Column Desktop Layout (1440px) */}
      <main className="mx-auto grid max-w-[1440px] grid-cols-[360px_minmax(0,1fr)_340px] gap-6 px-6 py-6 items-start">
        {/* LEFT: 360px Guest Phone Frame */}
        <section aria-label="Guest view" className="w-[360px] shrink-0">
          <div className="rounded-[var(--radius-3xl)] border border-[var(--divider-subtle)] bg-[var(--bg-default)] overflow-hidden">
            {/* Phone Status / Header */}
            <div className="border-b border-[var(--divider-subtle)] bg-[var(--bg-secondary)] px-4 py-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-label-s uppercase text-[var(--text-muted)]">
                  GUEST VIEW · {channelLabel}
                </span>
                <span className="font-mono text-label-s uppercase tabular-nums text-[var(--text-muted)]">
                  10:00
                </span>
              </div>
              <p className="font-display text-lead font-normal text-[var(--text-default)] mt-0.5">
                {context.unit.profile.name}
              </p>
              <p className="text-xs leading-4 text-[var(--text-subtle)]">
                {context.reservation.guest.fullName} ·{" "}
                {context.reservation.arrivalDate} to{" "}
                {context.reservation.departureDate}
              </p>
            </div>

            {/* Guest Roadmap */}
            <div className="border-b border-[var(--divider-subtle)] px-4 py-4">
              <div className="flex items-center justify-between mb-3">
                <span className="font-mono text-label-m uppercase text-[var(--text-muted)]">
                  CASE ROADMAP
                </span>
                <Badge variant={draftSent ? "status" : "neutral"} status="done">
                  {draftSent
                    ? "STEP 3 OF 5"
                    : interpretation
                      ? "STEP 2 OF 5"
                      : "STEP 1 OF 5"}
                </Badge>
              </div>
              <GuestRoadmap
                currentStep={currentStep}
                stepMeta={roadmapStepMeta}
                nowCard={nowCard}
              />
            </div>

            {/* Guest Chat Thread */}
            <div className="px-4 py-4 bg-[var(--bg-default)]">
              <div className="flex items-center justify-between mb-3">
                <span className="font-mono text-label-m uppercase text-[var(--text-muted)]">
                  CONVERSATION
                </span>
                {earlierMessages.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setShowEarlier((prev) => !prev)}
                    className="font-mono text-label-s uppercase text-[var(--text-subtle)] hover:text-[var(--text-default)] cursor-pointer"
                  >
                    {showEarlier
                      ? "Hide earlier"
                      : `Show ${earlierMessages.length} earlier`}
                  </button>
                ) : null}
              </div>

              <div className="flex flex-col gap-3 max-h-[430px] overflow-y-auto pr-1">
                {visibleMessages.map((msg) => (
                  <Message
                    key={msg.id}
                    variant={mapMessageVariant(msg)}
                    body={msg.body}
                    sender={
                      msg.isIncoming
                        ? context.reservation.guest.firstName
                        : msg.sentBy ?? "Arbio"
                    }
                    time={formatShortDate(msg.date)}
                    channel={channelLabel}
                  />
                ))}
                <div ref={chatEndRef} />
              </div>
            </div>
          </div>
        </section>

        {/* CENTER: Escalation Moment + BRIDGE & REPAIR Tracks */}
        <section aria-label="Escalation and dispatch plan" className="flex flex-col gap-5 min-w-0">
          {error ? (
            <Card
              surface="default"
              density="compact"
              className="bg-[var(--status-urgent-bg)] border-transparent flex items-center justify-between gap-4"
            >
              <div>
                <div className="font-mono text-label-s uppercase text-[var(--status-urgent-fg)]">
                  INTERPRETATION ERROR
                </div>
                <p className="text-sm leading-[21px] text-[var(--status-urgent-fg)] mt-1">
                  {error}
                </p>
              </div>
              <Button variant="tertiary" size="sm" onClick={handleInterpret}>
                Retry
              </Button>
            </Card>
          ) : null}

          {loading ? (
            <Card surface="raised" density="default" className="flex flex-col gap-4">
              <div className="flex items-center justify-between">
                <span className="font-mono text-label-m uppercase text-[var(--text-muted)]">
                  INTERPRETING CASE
                </span>
                <Badge variant="brand">ANALYSING S01</Badge>
              </div>
              <div className="h-6 w-2/3 rounded-lg bg-[var(--bg-soft)] animate-pulse" />
              <div className="h-4 w-full rounded-lg bg-[var(--bg-soft)] animate-pulse" />
              <div className="h-4 w-5/6 rounded-lg bg-[var(--bg-soft)] animate-pulse" />
              <div className="grid grid-cols-2 gap-4 pt-2">
                <div className="h-32 rounded-xl bg-[var(--bg-soft)] animate-pulse" />
                <div className="h-32 rounded-xl bg-[var(--bg-soft)] animate-pulse" />
              </div>
            </Card>
          ) : !interpretation ? (
            /* Empty State before interpretation (DESIGN.md 6.13) */
            <>
              <Card surface="raised" density="default" className="flex flex-col items-start gap-3">
                <span className="font-mono text-label-m uppercase text-[var(--text-muted)]">
                  ESCALATION HANDOVER
                </span>
                <h2 className="font-display text-h2 font-normal text-[var(--text-default)]">
                  Ready to interpret case S01
                </h2>
                <p className="text-sm leading-[21px] text-[var(--text-subtle)] max-w-xl">
                  Run the case interpreter to evaluate the guest transcript, unit boiler history,
                  linked knowledge entries, Saturday duty roster, and HOW_WE_WORK sections 7 and 11
                  using the bridge-before-repair principle.
                </p>
                <div className="pt-1">
                  <Button variant="tertiary" onClick={handleInterpret}>
                    Interpret case
                  </Button>
                </div>
              </Card>

              {/* Context Snapshot loaded from data/ */}
              <div className="grid grid-cols-2 gap-4">
                <Card surface="secondary" density="compact" className="flex flex-col gap-2">
                  <span className="font-mono text-label-s uppercase text-[var(--text-muted)]">
                    UNIT & EQUIPMENT
                  </span>
                  <p className="font-display text-h3 font-normal">
                    {context.unit.profile.name}
                  </p>
                  <p className="text-sm leading-[21px] text-[var(--text-subtle)]">
                    {context.unit.inherited.fullAddress} ·{" "}
                    {context.unit.profile.locationInBuilding}
                  </p>
                  <p className="text-xs leading-4 text-[var(--text-subtle)] pt-1 border-t border-[var(--divider-subtle)]">
                    {context.unit.profile.technical.heating} (
                    {context.unit.profile.technical.boiler})
                  </p>
                  <div className="flex items-center gap-2 pt-1 flex-wrap">
                    <Badge variant="neutral">
                      OPEN REPAIRS: {context.openRepairs.length}
                    </Badge>
                    <Badge variant="neutral">
                      KNOWLEDGE: {context.knowledge.length}
                    </Badge>
                  </div>
                </Card>

                <Card surface="secondary" density="compact" className="flex flex-col gap-2.5">
                  <span className="font-mono text-label-s uppercase text-[var(--text-muted)]">
                    ON DUTY · SAT 28 NOV 10:00
                  </span>
                  <div className="flex flex-col gap-2">
                    {context.peopleOnDuty.slice(0, 5).map((person) => (
                      <OwnerChip
                        key={person.id}
                        team={person.teamName.replace(/_/g, " ")}
                        name={person.name}
                      />
                    ))}
                  </div>
                </Card>
              </div>
            </>
          ) : (
            /* Interpreted State: Handover Card + BRIDGE / REPAIR tracks */
            <>
              <Card
                surface="raised"
                density="default"
                accentChanged
                className="flex flex-col gap-4"
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Badge
                      variant="status"
                      status={mapSeverityToStatus(interpretation.severity)}
                    >
                      {interpretation.severity}
                    </Badge>
                    <Badge variant="neutral">
                      SCOPE: {interpretation.scope}
                    </Badge>
                    <Badge variant="inverse">{interpretation.caseType}</Badge>
                  </div>
                  <span className="font-mono text-label-s uppercase tabular-nums text-[var(--text-muted)]">
                    OPEN REPAIRS: {context.openRepairs.length}
                  </span>
                </div>

                <div>
                  <span className="font-mono text-label-m uppercase text-[var(--text-muted)]">
                    {interpretation.escalate
                      ? "HANDED TO A PERSON BECAUSE"
                      : "HANDLED WITHOUT ESCALATION"}
                  </span>
                  <div className="flex flex-wrap gap-2 mt-2">
                    {interpretation.escalationReasons.map((reason) => (
                      <Badge key={reason} variant="brand">
                        {reason}
                      </Badge>
                    ))}
                  </div>
                </div>

                <p className="text-sm leading-[21px] text-[var(--text-default)]">
                  {interpretation.summary}
                </p>

                <div className="grid grid-cols-2 gap-4 pt-3 border-t border-[var(--divider-subtle)]">
                  <div>
                    <span className="font-mono text-label-s uppercase text-[var(--text-muted)]">
                      ALREADY TRIED
                    </span>
                    <ul className="mt-1.5 flex flex-col gap-1.5">
                      {interpretation.alreadyTried.map((item) => (
                        <li
                          key={item}
                          className="text-xs leading-4 text-[var(--text-subtle)]"
                        >
                          · {item}
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div>
                    <span className="font-mono text-label-s uppercase text-[var(--text-muted)]">
                      MISSING INFO
                    </span>
                    <ul className="mt-1.5 flex flex-col gap-1.5">
                      {interpretation.missingInfo.map((item) => (
                        <li
                          key={item}
                          className="text-xs leading-4 text-[var(--text-subtle)]"
                        >
                          · {item}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </Card>

              {/* Two Parallel Tracks: BRIDGE & REPAIR */}
              <div className="grid grid-cols-2 gap-4 items-start">
                {/* BRIDGE Track */}
                <div className="flex flex-col gap-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <TrackLabel track="bridge" />
                      <span className="font-mono text-label-s uppercase text-[var(--text-muted)]">
                        GUEST COMFORT FIRST
                      </span>
                    </div>
                    <span className="font-mono text-label-s uppercase tabular-nums text-[var(--text-muted)]">
                      {interpretation.mitigate.length} TASKS
                    </span>
                  </div>
                  {interpretation.mitigate.map((task, i) => (
                    <TaskCard key={`bridge-${i}`} task={task} track="bridge" />
                  ))}
                </div>

                {/* REPAIR Track */}
                <div className="flex flex-col gap-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <TrackLabel track="repair" />
                      <span className="font-mono text-label-s uppercase text-[var(--text-muted)]">
                        PERMANENT FIX
                      </span>
                    </div>
                    <span className="font-mono text-label-s uppercase tabular-nums text-[var(--text-muted)]">
                      {interpretation.repair.length} TASKS
                    </span>
                  </div>
                  {interpretation.repair.map((task, i) => (
                    <TaskCard key={`repair-${i}`} task={task} track="repair" />
                  ))}
                </div>
              </div>
            </>
          )}
        </section>

        {/* RIGHT: Guest Message Draft + Case Timeline */}
        <aside aria-label="Guest message draft and timeline" className="flex flex-col gap-5 w-[340px] shrink-0">
          <Card surface="raised" density="compact" className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-label-m uppercase text-[var(--text-muted)]">
                GUEST MESSAGE DRAFT
              </span>
              {draftSent ? (
                <Badge variant="status" status="done">
                  SENT
                </Badge>
              ) : interpretation ? (
                <Badge variant="brand">NEEDS APPROVAL</Badge>
              ) : (
                <Badge variant="neutral">WAITING</Badge>
              )}
            </div>

            {!interpretation ? (
              <div className="py-4">
                <p className="font-display text-h3 font-normal text-[var(--text-default)]">
                  No draft yet
                </p>
                <p className="text-sm leading-[21px] text-[var(--text-subtle)] mt-1">
                  Interpret the case to generate a concrete English update for{" "}
                  {context.reservation.guest.firstName} with realistic timing.
                </p>
              </div>
            ) : (
              <>
                {isEditingDraft ? (
                  <textarea
                    value={draftText}
                    onChange={(e) => setDraftText(e.target.value)}
                    rows={6}
                    className="w-full rounded-xl bg-[var(--bg-default)] border border-[var(--divider-strong)] p-3 text-sm leading-[21px] text-[var(--text-default)] focus:outline-none"
                  />
                ) : (
                  <Message
                    variant={draftSent ? "team" : "draft"}
                    body={draftText}
                    sender="Lena Hartmann"
                    time="TODAY 10:00"
                    channel={channelLabel}
                    className="items-stretch [&>div]:max-w-full"
                  />
                )}

                <div className="flex items-center justify-between gap-2 pt-1">
                  {!draftSent ? (
                    <Button
                      variant="tertiary"
                      size="sm"
                      onClick={() => setIsEditingDraft((prev) => !prev)}
                    >
                      {isEditingDraft ? "Preview" : "Edit"}
                    </Button>
                  ) : (
                    <span className="font-mono text-label-s uppercase text-[var(--text-muted)]">
                      ROADMAP UPDATED
                    </span>
                  )}

                  <Button
                    variant="primary"
                    size="sm"
                    onClick={handleApproveAndSend}
                    disabled={draftSent || !draftText.trim()}
                  >
                    {draftSent ? "Sent to guest" : "Approve and send"}
                  </Button>
                </div>
              </>
            )}
          </Card>

          {/* Compact Case Timeline using TimelineItem */}
          <Card surface="secondary" density="compact" className="flex flex-col gap-3">
            <span className="font-mono text-label-m uppercase text-[var(--text-muted)]">
              CASE TIMELINE
            </span>
            <div className="flex flex-col">
              <TimelineItem
                time="07:48"
                title="Guest reported F.28 boiler fault"
                detail="15 C in flat, 2-year-old son, no heating or hot water."
              />
              <TimelineItem
                time="07:49"
                title="Auto-reply sent Vaillant reset steps"
                detail="3-second flame button reset."
              />
              <TimelineItem
                time="08:31"
                title="F.28 returned after brief restart"
                detail="Auto-reply handed chat to Guest Communication."
              />
              <TimelineItem
                time="09:04"
                title="Lena Hartmann pointed to hallway heater"
                detail="Guest replied at 09:11 that one heater is not enough."
                isLast={!interpretation && !draftSent}
              />
              {interpretation ? (
                <TimelineItem
                  time="10:00"
                  title="Case interpreted into Bridge + Repair plan"
                  detail={`${interpretation.mitigate.length} bridge tasks, ${interpretation.repair.length} repair tasks.`}
                  isNew={!draftSent}
                  isLast={!draftSent}
                />
              ) : null}
              {draftSent ? (
                <TimelineItem
                  time="10:00"
                  title="Update approved and sent to Anna"
                  detail="Guest roadmap advanced to Help on the way."
                  isNew
                  isLast
                />
              ) : null}
            </div>
          </Card>
        </aside>
      </main>
    </div>
  );
}
