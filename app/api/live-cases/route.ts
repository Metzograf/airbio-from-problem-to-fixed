import { NextResponse } from "next/server";
import { z } from "zod";
import {
  addLiveTicket,
  approveLiveDispatch,
  approveLiveGuestDraft,
  confirmLiveGuestResolution,
  deleteLiveTicket,
  dismissLiveGuestDraft,
  editLiveTicket,
  generateLivePlanManually,
  getLiveCase,
  getLiveCaseBySessionId,
  listLiveCases,
  reopenLiveGuestResolution,
  replaceLiveTickets,
  resetLiveCases,
  sendLiveTeamMessage,
  submitLiveDepartmentReply,
  toGuestSafeLiveCase,
  updateLiveTicketStatus,
} from "@/lib/live-demo-store";
import { isAuthorizedOperatorRequest } from "@/lib/operator-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TeamSchema = z.enum([
  "Guest Communication",
  "Property Management",
  "Central Ops",
  "Guest Experience",
]);

const TrackSchema = z.enum(["bridge", "repair", "comms", "internal"]);

const TicketFullSchema = z.object({
  id: z.string().min(1),
  track: TrackSchema,
  team: TeamSchema,
  owner: z.string().min(1),
  title: z.string().min(1),
  detail: z.string(),
  status: z.enum([
    "queued",
    "in_progress",
    "waiting_external",
    "blocked",
    "done",
  ]),
  dueLabel: z.string(),
  rule: z.string(),
  internalNote: z.string().optional(),
  adaptedReason: z.string().optional(),
  guestMilestoneEffect: z.string(),
  dueOffsetMin: z.number().optional(),
  dueAt: z.string().optional(),
  windowLabel: z.string().optional(),
  guestVisible: z.boolean().optional(),
  guestText: z.string().optional(),
  guestAction: z.string().optional(),
  isPlanB: z.boolean().optional(),
  planBText: z.string().optional(),
});

const OptionalCaseKey = z.string().min(1).optional();

const ActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("reset"),
    sessionId: z.string().optional(),
  }),
  z.object({
    action: z.literal("generate_plan"),
    caseKey: OptionalCaseKey,
  }),
  z.object({
    action: z.literal("guest_escalate"),
    caseKey: OptionalCaseKey,
    summary: z.string().optional(),
  }),
  z.object({
    action: z.literal("approve_dispatch"),
    caseKey: OptionalCaseKey,
  }),
  z.object({
    action: z.literal("department_reply"),
    caseKey: OptionalCaseKey,
    ticketId: z.string().min(1),
    internalReply: z.string().min(1),
  }),
  z.object({
    action: z.literal("approve_draft"),
    caseKey: OptionalCaseKey,
    draftId: z.string().min(1),
    editedText: z.string().optional(),
  }),
  z.object({
    action: z.literal("dismiss_draft"),
    caseKey: OptionalCaseKey,
    draftId: z.string().min(1),
  }),
  z.object({
    action: z.literal("guest_confirm"),
    caseKey: OptionalCaseKey,
  }),
  z.object({
    action: z.literal("guest_not_yet"),
    caseKey: OptionalCaseKey,
  }),
  z.object({
    action: z.literal("send_team_message"),
    caseKey: OptionalCaseKey,
    text: z.string().min(1),
  }),
  z.object({
    action: z.literal("edit_ticket"),
    caseKey: OptionalCaseKey,
    ticketId: z.string().min(1),
    patch: z.object({
      title: z.string().min(1).optional(),
      detail: z.string().optional(),
      track: TrackSchema.optional(),
      team: TeamSchema.optional(),
      owner: z.string().min(1).optional(),
      dueLabel: z.string().optional(),
    }),
  }),
  z.object({
    action: z.literal("delete_ticket"),
    caseKey: OptionalCaseKey,
    ticketId: z.string().min(1),
  }),
  z.object({
    action: z.literal("add_ticket"),
    caseKey: OptionalCaseKey,
    ticket: z.object({
      title: z.string().min(1),
      detail: z.string(),
      track: TrackSchema,
      team: TeamSchema,
      owner: z.string().min(1),
      dueLabel: z.string(),
      rule: z.string().optional(),
    }),
  }),
  z.object({
    action: z.literal("replace_tickets"),
    caseKey: OptionalCaseKey,
    tickets: z.array(TicketFullSchema),
  }),
  z.object({
    action: z.literal("update_ticket"),
    caseKey: OptionalCaseKey,
    ticketId: z.string().min(1),
    status: z.enum([
      "queued",
      "in_progress",
      "waiting_external",
      "blocked",
      "done",
    ]),
  }),
]);

function resolveTargetKey(caseKey?: string): string {
  return caseKey?.trim() || getLiveCase()?.sessionId || "";
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const sessionId = searchParams.get("sessionId") ?? undefined;
  const scope = searchParams.get("scope");

  // Operator view: requires explicit operator header/token
  if (scope === "operator") {
    if (!isAuthorizedOperatorRequest(request)) {
      return NextResponse.json(
        { error: "Operator authorization required." },
        { status: 403 }
      );
    }
    return NextResponse.json({
      cases: listLiveCases(),
      liveCase: getLiveCase(sessionId),
    });
  }

  // Guest polling view: strictly scoped to the caller's sessionId, zero cross-session cases or internal notes
  const ownCase = sessionId ? getLiveCaseBySessionId(sessionId) : null;
  return NextResponse.json({
    liveCase: toGuestSafeLiveCase(ownCase),
  });
}

export async function POST(request: Request) {
  try {
    let raw: unknown;
    try {
      raw = await request.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON in live-case action request." },
        { status: 400 }
      );
    }

    const parsed = ActionSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid live-case action payload." },
        { status: 400 }
      );
    }

    const data = parsed.data;
    const isOperator = isAuthorizedOperatorRequest(request);

    // Guest-permitted actions: bound strictly to exact sessionId (never sequential CASE-XX IDs)
    if (!isOperator) {
      if (data.action === "reset") {
        const sid = data.sessionId?.trim() ?? "";
        if (!sid || /^CASE-\d+$/i.test(sid)) {
          return NextResponse.json(
            { error: "Operator authorization required for global reset." },
            { status: 403 }
          );
        }
        resetLiveCases(sid);
        return NextResponse.json({ liveCase: null });
      }

      if (
        data.action === "guest_confirm" ||
        data.action === "guest_not_yet" ||
        data.action === "guest_escalate"
      ) {
        const sid = data.caseKey?.trim() ?? "";
        if (!sid || /^CASE-\d+$/i.test(sid)) {
          return NextResponse.json(
            { error: "Valid guest sessionId required." },
            { status: 403 }
          );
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
        return NextResponse.json({
          liveCase: toGuestSafeLiveCase(updated),
        });
      }

      return NextResponse.json(
        { error: "Operator authorization required." },
        { status: 403 }
      );
    }

    switch (data.action) {
      case "reset": {
        resetLiveCases(data.sessionId);
        return NextResponse.json({ cases: listLiveCases(), liveCase: null });
      }
      case "generate_plan": {
        const liveCase = generateLivePlanManually(resolveTargetKey(data.caseKey));
        return NextResponse.json({ cases: listLiveCases(), liveCase });
      }
      case "guest_escalate": {
        const liveCase = generateLivePlanManually(
          resolveTargetKey(data.caseKey),
          data.summary
        );
        return NextResponse.json({ cases: listLiveCases(), liveCase });
      }
      case "approve_dispatch": {
        const liveCase = approveLiveDispatch(resolveTargetKey(data.caseKey));
        return NextResponse.json({ cases: listLiveCases(), liveCase });
      }
      case "department_reply": {
        const liveCase = submitLiveDepartmentReply(
          resolveTargetKey(data.caseKey),
          data.ticketId,
          data.internalReply
        );
        return NextResponse.json({ cases: listLiveCases(), liveCase });
      }
      case "approve_draft": {
        const liveCase = approveLiveGuestDraft(
          resolveTargetKey(data.caseKey),
          data.draftId,
          data.editedText
        );
        return NextResponse.json({ cases: listLiveCases(), liveCase });
      }
      case "dismiss_draft": {
        const liveCase = dismissLiveGuestDraft(
          resolveTargetKey(data.caseKey),
          data.draftId
        );
        return NextResponse.json({ cases: listLiveCases(), liveCase });
      }
      case "guest_confirm": {
        const liveCase = confirmLiveGuestResolution(resolveTargetKey(data.caseKey));
        return NextResponse.json({ cases: listLiveCases(), liveCase });
      }
      case "guest_not_yet": {
        const liveCase = reopenLiveGuestResolution(resolveTargetKey(data.caseKey));
        return NextResponse.json({ cases: listLiveCases(), liveCase });
      }
      case "send_team_message": {
        const liveCase = sendLiveTeamMessage(
          resolveTargetKey(data.caseKey),
          data.text
        );
        return NextResponse.json({ cases: listLiveCases(), liveCase });
      }
      case "edit_ticket": {
        const liveCase = editLiveTicket(
          resolveTargetKey(data.caseKey),
          data.ticketId,
          data.patch
        );
        return NextResponse.json({ cases: listLiveCases(), liveCase });
      }
      case "delete_ticket": {
        const liveCase = deleteLiveTicket(
          resolveTargetKey(data.caseKey),
          data.ticketId
        );
        return NextResponse.json({ cases: listLiveCases(), liveCase });
      }
      case "add_ticket": {
        const liveCase = addLiveTicket(
          resolveTargetKey(data.caseKey),
          data.ticket
        );
        return NextResponse.json({ cases: listLiveCases(), liveCase });
      }
      case "replace_tickets": {
        const liveCase = replaceLiveTickets(
          resolveTargetKey(data.caseKey),
          data.tickets
        );
        return NextResponse.json({ cases: listLiveCases(), liveCase });
      }
      case "update_ticket": {
        const liveCase = updateLiveTicketStatus(
          resolveTargetKey(data.caseKey),
          data.ticketId,
          data.status
        );
        return NextResponse.json({ cases: listLiveCases(), liveCase });
      }
    }
  } catch {
    return NextResponse.json(
      { error: "Unable to process live-case update." },
      { status: 500 }
    );
  }
}
