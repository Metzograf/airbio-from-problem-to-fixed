import { NextResponse } from "next/server";
import { z } from "zod";
import {
  approveLiveDispatch,
  approveLiveGuestDraft,
  dismissLiveGuestDraft,
  generateLivePlanManually,
  getLiveCase,
  resetLiveCase,
  sendLiveTeamMessage,
  submitLiveDepartmentReply,
  updateLiveTicketStatus,
} from "@/lib/live-demo-store";

/*
 * Live demo case API. One in-memory case shared by everyone who can reach this
 * route (no authentication, no persistence; see lib/live-demo-store.ts). On a
 * serverless host each instance holds its own copy, so state can differ or
 * vanish between requests. Demo use only.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ActionSchema = z.discriminatedUnion("action", [
  // Explicit action is required. `ifUpdatedAt` (optional) makes the reset
  // conditional on the case not having changed since the caller last saw it.
  z.object({ action: z.literal("reset"), ifUpdatedAt: z.string().optional() }),
  z.object({ action: z.literal("generate_plan") }),
  z.object({ action: z.literal("approve_dispatch") }),
  z.object({
    action: z.literal("department_reply"),
    ticketId: z.string().min(1),
    internalReply: z.string().min(1),
  }),
  z.object({
    action: z.literal("approve_draft"),
    draftId: z.string().min(1),
    editedText: z.string().optional(),
  }),
  z.object({
    action: z.literal("dismiss_draft"),
    draftId: z.string().min(1),
  }),
  z.object({
    action: z.literal("send_team_message"),
    text: z.string().min(1),
  }),
  z.object({
    action: z.literal("update_ticket"),
    ticketId: z.string().min(1),
    status: z.enum(["queued", "in_progress", "waiting_external", "blocked", "done"]),
  }),
]);

export async function GET() {
  return NextResponse.json({ liveCase: getLiveCase() });
}

export async function POST(request: Request) {
  try {
    const raw = await request.json();
    const parsed = ActionSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid live-case action payload." },
        { status: 400 }
      );
    }

    const data = parsed.data;
    switch (data.action) {
      case "reset": {
        const didReset = resetLiveCase(data.ifUpdatedAt);
        if (!didReset) {
          return NextResponse.json(
            {
              error: "Live case changed since it was loaded. Reload before resetting.",
              liveCase: getLiveCase(),
            },
            { status: 409 }
          );
        }
        return NextResponse.json({ liveCase: null });
      }
      case "generate_plan":
        return NextResponse.json({ liveCase: generateLivePlanManually() });
      case "approve_dispatch":
        return NextResponse.json({ liveCase: approveLiveDispatch() });
      case "department_reply":
        return NextResponse.json({
          liveCase: submitLiveDepartmentReply(data.ticketId, data.internalReply),
        });
      case "approve_draft":
        return NextResponse.json({
          liveCase: approveLiveGuestDraft(data.draftId, data.editedText),
        });
      case "dismiss_draft":
        return NextResponse.json({
          liveCase: dismissLiveGuestDraft(data.draftId),
        });
      case "send_team_message":
        return NextResponse.json({
          liveCase: sendLiveTeamMessage(data.text),
        });
      case "update_ticket":
        return NextResponse.json({
          liveCase: updateLiveTicketStatus(data.ticketId, data.status),
        });
    }
  } catch {
    return NextResponse.json(
      { error: "Unable to process live-case update." },
      { status: 500 }
    );
  }
}
