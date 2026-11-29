import { generateLivePlan } from "@/lib/live-plan";
import { loadDataSignalsForUnit } from "@/lib/data-signals";
import { S01_UNIT_ID } from "@/lib/data";
import { NextResponse } from "next/server";
import { z } from "zod";
import {
  addLiveTicket,
  applyModelGuestDraft,
  noteRuleGuestDraft,
  nowHHMM,
  applyLiveOperationalEvent,
  approveLiveDispatch,
  approveLiveGuestDraft,
  confirmLiveGuestResolution,
  deleteLiveTicket,
  dismissLiveGuestDraft,
  editLiveTicket,
  generateLivePlanManually,
  getLiveCase,
  getLiveCaseBySessionId,
  listLiveCaseSummaries,
  missingRequiredEvents,
  refreshLiveShiftOwners,
  reopenLiveGuestResolution,
  replaceLiveTickets,
  resetLiveCase,
  sendLiveTeamMessage,
  submitLiveDepartmentReply,
  toGuestSafeLiveCase,
  updateLiveTicketStatus,
  type LiveCaseState,
} from "@/lib/live-demo-store";
import { findDataBackedEvent, listDataBackedEvents } from "@/lib/case-replanner";
import { isAuthorizedOperatorRequest } from "@/lib/operator-auth";
import { writeGuestDraft } from "@/lib/guest-draft-writer";
import { detectReplyLanguage } from "@/lib/demo-wizards";

/*
 * Live demo case API, one in-memory case per guest session (no persistence;
 * see lib/live-demo-store.ts). On a serverless host each instance holds its
 * own copy, so state can differ or vanish between requests. Demo use only.
 *
 * - Operators (lib/operator-auth.ts) read every case (`?scope=operator`) and
 *   may run every action.
 * - Guests read only their own session, and only through the whitelist
 *   `toGuestSafeLiveCase`. They may confirm, say "not yet", escalate, or
 *   reset their own session. Session ids are random; the sequential
 *   `CASE-xx` ids are never accepted from a guest.
 * - Reset can carry `ifUpdatedAt`: if the case changed since the caller last
 *   saw it, nothing is reset and the route answers 409.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_ID = 128;
const MAX_SHORT = 300;
const MAX_TEXT = 4000;

const TeamSchema = z.enum([
  "Guest Communication",
  "Property Management",
  "Central Ops",
  "Guest Experience",
]);

const TrackSchema = z.enum(["bridge", "repair", "comms", "internal"]);
const StatusSchema = z.enum(["queued", "in_progress", "waiting_external", "blocked", "done"]);

const TicketFullSchema = z.object({
  id: z.string().min(1).max(MAX_ID),
  track: TrackSchema,
  team: TeamSchema,
  owner: z.string().min(1).max(MAX_SHORT),
  title: z.string().min(1).max(MAX_SHORT),
  detail: z.string().max(MAX_TEXT),
  status: StatusSchema,
  dueLabel: z.string().max(MAX_SHORT),
  rule: z.string().max(MAX_SHORT),
  internalNote: z.string().max(MAX_TEXT).optional(),
  adaptedReason: z.string().max(MAX_TEXT).optional(),
  guestMilestoneEffect: z.string().max(MAX_SHORT),
  internalOnly: z.boolean().optional(),
  dueOffsetMin: z.number().int().min(0).max(7 * 24 * 60).optional(),
  dueAt: z.string().max(64).optional(),
  windowLabel: z.string().max(MAX_SHORT).optional(),
  guestVisible: z.boolean().optional(),
  guestText: z.string().max(MAX_SHORT).optional(),
  guestAction: z.string().max(MAX_SHORT).optional(),
  isPlanB: z.boolean().optional(),
  planBText: z.string().max(MAX_SHORT).optional(),
  // Roster fields (lib/playbooks.ts ownerForTeamAt), kept through a replace.
  shiftOwned: z.boolean().optional(),
  plannedTeam: TeamSchema.optional(),
});

const OptionalCaseKey = z.string().min(1).max(MAX_ID).optional();

const ActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("reset"),
    sessionId: z.string().max(MAX_ID).optional(),
    // Conditional reset: only if the case is unchanged since the caller saw it.
    ifUpdatedAt: z.string().max(64).optional(),
  }),
  z.object({ action: z.literal("generate_plan"), caseKey: OptionalCaseKey }),
  z.object({ action: z.literal("model_plan"), caseKey: OptionalCaseKey }),
  z.object({
    action: z.literal("guest_escalate"),
    caseKey: OptionalCaseKey,
    summary: z.string().max(1000).optional(),
  }),
  z.object({ action: z.literal("approve_dispatch"), caseKey: OptionalCaseKey }),
  z.object({
    action: z.literal("department_reply"),
    caseKey: OptionalCaseKey,
    ticketId: z.string().min(1).max(MAX_ID),
    internalReply: z.string().min(1).max(MAX_TEXT),
  }),
  z.object({
    action: z.literal("approve_draft"),
    caseKey: OptionalCaseKey,
    draftId: z.string().min(1).max(MAX_ID),
    editedText: z.string().max(MAX_TEXT).optional(),
  }),
  z.object({
    action: z.literal("dismiss_draft"),
    caseKey: OptionalCaseKey,
    draftId: z.string().min(1).max(MAX_ID),
  }),
  z.object({ action: z.literal("guest_confirm"), caseKey: OptionalCaseKey }),
  z.object({ action: z.literal("guest_not_yet"), caseKey: OptionalCaseKey }),
  z.object({
    action: z.literal("send_team_message"),
    caseKey: OptionalCaseKey,
    text: z.string().min(1).max(MAX_TEXT),
  }),
  z.object({
    action: z.literal("edit_ticket"),
    caseKey: OptionalCaseKey,
    ticketId: z.string().min(1).max(MAX_ID),
    patch: z.object({
      title: z.string().min(1).max(MAX_SHORT).optional(),
      detail: z.string().max(MAX_TEXT).optional(),
      track: TrackSchema.optional(),
      team: TeamSchema.optional(),
      owner: z.string().min(1).max(MAX_SHORT).optional(),
      dueLabel: z.string().max(MAX_SHORT).optional(),
    }),
  }),
  z.object({
    action: z.literal("delete_ticket"),
    caseKey: OptionalCaseKey,
    ticketId: z.string().min(1).max(MAX_ID),
  }),
  z.object({
    action: z.literal("add_ticket"),
    caseKey: OptionalCaseKey,
    ticket: z.object({
      title: z.string().min(1).max(MAX_SHORT),
      detail: z.string().max(MAX_TEXT),
      track: TrackSchema,
      team: TeamSchema,
      owner: z.string().min(1).max(MAX_SHORT),
      dueLabel: z.string().max(MAX_SHORT),
      rule: z.string().max(MAX_SHORT).optional(),
    }),
  }),
  z.object({
    action: z.literal("replace_tickets"),
    caseKey: OptionalCaseKey,
    tickets: z.array(TicketFullSchema).max(40),
  }),
  z.object({
    action: z.literal("update_ticket"),
    caseKey: OptionalCaseKey,
    ticketId: z.string().min(1).max(MAX_ID),
    status: StatusSchema,
  }),
  // Operator: apply a data-backed timeline event (data/situations.json) to the case.
  z.object({
    action: z.literal("apply_event"),
    caseKey: OptionalCaseKey,
    eventId: z.string().min(1).max(MAX_ID),
  }),
]);


function isGuestSessionId(value: string): boolean {
  return Boolean(value) && !/^CASE-\d+$/i.test(value);
}

/**
 * Operator payload: the inbox list without photo data (polled every few
 * seconds), the selected case with its photos, and the data-backed events it
 * can replay.
 */
function operatorPayload(liveCase: LiveCaseState | null) {
  return {
    cases: listLiveCaseSummaries(),
    liveCase,
    // `missingEventIds` lists required events not applied yet: the event is
    // refused (409) until they are. `requiresNote` says why.
    availableEvents: liveCase
      ? listDataBackedEvents(liveCase).map((e) => ({
          id: e.id,
          timeShort: e.timeShort,
          label: e.label,
          requiresEventIds: e.requiresEventIds,
          requiresNote: e.requiresNote,
          answersGuestMessageAt: e.answersGuestMessageAt,
          applied: Boolean(liveCase.appliedEventIds?.includes(e.id)),
          missingEventIds: missingRequiredEvents(liveCase, e),
        }))
      : [],
    // Cross-checks over data/ for the unit of the case (team-only).
    dataSignals: liveCase ? loadDataSignalsForUnit(liveCase.unitId ?? S01_UNIT_ID) : [],
  };
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const sessionId = searchParams.get("sessionId")?.trim() || undefined;
  const scope = searchParams.get("scope");

  if (scope === "operator") {
    if (!isAuthorizedOperatorRequest(request)) {
      return NextResponse.json({ error: "Operator authorization required." }, { status: 403 });
    }
    // Owners follow the roster between writes too (15:00, 17:00, 23:00).
    refreshLiveShiftOwners();
    // Only the selected case is sent in full (with photos). Without a
    // selection the inbox list is enough: no "latest case" fallback, which
    // sent up to 24 MB of photo data on every poll.
    return NextResponse.json(operatorPayload(sessionId ? getLiveCase(sessionId) : null));
  }

  // Guest polling: strictly the caller's own session, guest-safe whitelist only.
  const ownCase = sessionId && isGuestSessionId(sessionId) ? getLiveCaseBySessionId(sessionId) : null;
  return NextResponse.json({ liveCase: toGuestSafeLiveCase(ownCase) });
}

export async function POST(request: Request) {
  try {
    let raw: unknown;
    try {
      raw = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON in live-case action request." }, { status: 400 });
    }

    const parsed = ActionSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid live-case action payload." }, { status: 400 });
    }

    const data = parsed.data;
    const isOperator = isAuthorizedOperatorRequest(request);

    if (!isOperator) {
      if (data.action === "reset") {
        const sid = data.sessionId?.trim() ?? "";
        if (!isGuestSessionId(sid)) {
          return NextResponse.json(
            { error: "Operator authorization required for global reset." },
            { status: 403 }
          );
        }
        if (!resetLiveCase(data.ifUpdatedAt, sid)) {
          return NextResponse.json(
            {
              error: "Live case changed since it was loaded. Reload before resetting.",
              liveCase: toGuestSafeLiveCase(getLiveCaseBySessionId(sid)),
            },
            { status: 409 }
          );
        }
        return NextResponse.json({ liveCase: null });
      }

      if (
        data.action === "guest_confirm" ||
        data.action === "guest_not_yet" ||
        data.action === "guest_escalate"
      ) {
        const sid = data.caseKey?.trim() ?? "";
        if (!isGuestSessionId(sid)) {
          return NextResponse.json({ error: "Valid guest sessionId required." }, { status: 403 });
        }
        const existingOwn = getLiveCaseBySessionId(sid);
        if (!existingOwn) {
          return NextResponse.json({ liveCase: null }, { status: 404 });
        }
        const updated =
          data.action === "guest_confirm"
            ? confirmLiveGuestResolution(existingOwn.sessionId)
            : data.action === "guest_not_yet"
              ? reopenLiveGuestResolution(existingOwn.sessionId)
              : generateLivePlanManually(existingOwn.sessionId, data.summary);
        return NextResponse.json({ liveCase: toGuestSafeLiveCase(updated) });
      }

      return NextResponse.json({ error: "Operator authorization required." }, { status: 403 });
    }

    if (data.action !== "reset") {
      // Every operator mutation names its case by sessionId. No fallback to
      // "the most recent case": a missing key is a 400, an unknown key a 404,
      // and nothing is changed in either case.
      const key = data.caseKey?.trim() ?? "";
      if (!key) {
        return NextResponse.json({ error: "caseKey (the case sessionId) is required." }, { status: 400 });
      }
      if (!isGuestSessionId(key) || !getLiveCaseBySessionId(key)) {
        return NextResponse.json({ error: "Unknown case." }, { status: 404 });
      }
    }
    const target = data.action === "reset" ? "" : (data.caseKey ?? "").trim();

    switch (data.action) {
      case "reset": {
        const sid = data.sessionId?.trim() || undefined;
        if (!resetLiveCase(data.ifUpdatedAt, sid)) {
          return NextResponse.json(
            {
              error: "Live case changed since it was loaded. Reload before resetting.",
              ...operatorPayload(getLiveCase(sid)),
            },
            { status: 409 }
          );
        }
        return NextResponse.json(operatorPayload(null));
      }
      case "generate_plan":
        return NextResponse.json(operatorPayload(generateLivePlanManually(target)));
      case "model_plan": {
        // Waits for the model (up to 30 s); the rule plan stays when it fails.
        const outcome = await generateLivePlan(target);
        const payload = operatorPayload(getLiveCase(target));
        if (outcome.status === "applied") return NextResponse.json(payload);
        return NextResponse.json({ ...payload, error: outcome.reason }, { status: 409 });
      }
      case "guest_escalate":
        return NextResponse.json(
          operatorPayload(generateLivePlanManually(target, data.summary))
        );
      case "approve_dispatch":
        return NextResponse.json(operatorPayload(approveLiveDispatch(target)));
      case "department_reply": {
        const before = getLiveCaseBySessionId(target);
        const ticket = before?.tickets.find((t) => t.id === data.ticketId);
        const told = ticket?.windowLabel;
        const afterReply = submitLiveDepartmentReply(target, data.ticketId, data.internalReply);
        const draft = afterReply?.pendingGuestUpdates.find(
          (d) => d.ticketId === data.ticketId && !before?.pendingGuestUpdates.some((p) => p.id === d.id)
        );
        // Internal tickets (compensation, owner) keep the neutral rule line:
        // their content must not be worded for the guest.
        const internal = !ticket || ticket.track === "internal" || ticket.internalOnly;
        if (afterReply && draft && ticket && !internal) {
          const guestText = afterReply.messages
            .filter((m) => m.role === "user")
            .map((m) => m.text)
            .join(" ");
          const result = await writeGuestDraft({
            internalReply: data.internalReply,
            team: ticket.team,
            ticketLabel: ticket.guestText ?? ticket.guestMilestoneEffect ?? ticket.title,
            guestRequest: guestText.slice(-400),
            guestFirstName: afterReply.guestFirstName,
            language: detectReplyLanguage(guestText),
            toldWindow: told,
            nowHHMM: nowHHMM(),
          });
          const updated = result.ok
            ? applyModelGuestDraft(target, draft.id, result.draft)
            : noteRuleGuestDraft(target, draft.id, result.reason);
          return NextResponse.json(operatorPayload(updated));
        }
        return NextResponse.json(operatorPayload(afterReply));
      }
      case "approve_draft": {
        // Dispatch before send: the guest hears about a step only once the
        // plan is approved. A first message without the plan (HOW_WE_WORK
        // 11.3) goes through send_team_message.
        const current = getLiveCaseBySessionId(target);
        if (current && !current.dispatchApproved) {
          return NextResponse.json(
            {
              error: "Approve and dispatch the plan before sending a draft to the guest.",
              ...operatorPayload(current),
            },
            { status: 409 }
          );
        }
        return NextResponse.json(
          operatorPayload(
            approveLiveGuestDraft(target, data.draftId, data.editedText)
          )
        );
      }
      case "dismiss_draft":
        return NextResponse.json(
          operatorPayload(dismissLiveGuestDraft(target, data.draftId))
        );
      case "guest_confirm":
        return NextResponse.json(operatorPayload(confirmLiveGuestResolution(target)));
      case "guest_not_yet":
        return NextResponse.json(operatorPayload(reopenLiveGuestResolution(target)));
      case "send_team_message":
        return NextResponse.json(
          operatorPayload(sendLiveTeamMessage(target, data.text))
        );
      case "edit_ticket":
        return NextResponse.json(
          operatorPayload(editLiveTicket(target, data.ticketId, data.patch))
        );
      case "delete_ticket":
        return NextResponse.json(
          operatorPayload(deleteLiveTicket(target, data.ticketId))
        );
      case "add_ticket":
        return NextResponse.json(
          operatorPayload(addLiveTicket(target, data.ticket))
        );
      case "replace_tickets":
        return NextResponse.json(
          operatorPayload(replaceLiveTickets(target, data.tickets))
        );
      case "update_ticket":
        return NextResponse.json(
          operatorPayload(
            updateLiveTicketStatus(target, data.ticketId, data.status)
          )
        );
      case "apply_event": {
        const liveCase = getLiveCaseBySessionId(target);
        const event = liveCase ? findDataBackedEvent(liveCase, data.eventId) : undefined;
        if (!liveCase || !event) {
          return NextResponse.json(
            { error: "No data-backed event with this id for this case.", ...operatorPayload(liveCase) },
            { status: 404 }
          );
        }
        const missing = missingRequiredEvents(liveCase, event);
        if (missing.length > 0) {
          const all = listDataBackedEvents(liveCase);
          const names = missing.map((id) => all.find((e) => e.id === id)?.label ?? id);
          return NextResponse.json(
            {
              error: `Apply ${names.join(", ")} first. ${event.requiresNote ?? ""}`.trim(),
              missingEventIds: missing,
              ...operatorPayload(liveCase),
            },
            { status: 409 }
          );
        }
        return NextResponse.json(operatorPayload(applyLiveOperationalEvent(liveCase.sessionId, event)));
      }
    }
  } catch {
    return NextResponse.json({ error: "Unable to process live-case update." }, { status: 500 });
  }
}
