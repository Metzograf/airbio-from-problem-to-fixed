import { NextResponse } from "next/server";
import { z } from "zod";
import { isAuthorizedOperatorRequest } from "@/lib/operator-auth";
import {
  clearLearnedEntries,
  createManualLearnedFact,
  deleteLearnedEntry,
  listDecisionEvents,
  listLearnedEntries,
  listSelectableUnits,
  resetLearningStoreToBootstrap,
  setLearnedEntryStatus,
  updateLearnedEntryContent,
} from "@/lib/learning-memory";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/*
 * Operator-only API for learned memory (merge decision 5). Every request needs
 * operator authorization. Edits and new notes are stored as "proposed";
 * `set_status` with "approved" is the explicit approve action, "proposed"
 * pauses an entry. Nothing here reaches a guest.
 */

const ActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("set_status"),
    entryId: z.string().min(1),
    status: z.enum(["approved", "proposed"]),
  }),
  z.object({
    action: z.literal("delete"),
    entryId: z.string().min(1),
  }),
  z.object({
    action: z.literal("clear_all"),
    unitName: z.string().optional(),
    unitId: z.string().optional(),
  }),
  z.object({
    action: z.literal("update_entry"),
    entryId: z.string().min(1).max(120),
    title: z.string().min(1).max(160),
    summary: z.string().min(1).max(1000),
  }),
  z.object({
    action: z.literal("create_rule"),
    unitName: z.string().min(1).max(120),
    scopeType: z.enum(["unit", "building", "equipment"]),
    title: z.string().min(1).max(160),
    summary: z.string().min(1).max(1000),
    replyEn: z.string().max(1000).optional(),
    handover: z.boolean().optional(),
    caseId: z.string().max(120).optional(),
  }),
  z.object({
    action: z.literal("reset_bootstrap"),
  }),
]);

export async function GET(request: Request) {
  if (!isAuthorizedOperatorRequest(request)) {
    return NextResponse.json(
      { error: "Operator authorization required." },
      { status: 403 }
    );
  }
  const { searchParams } = new URL(request.url);
  const unitName = searchParams.get("unitName") ?? undefined;
  const unitId = searchParams.get("unitId") ?? undefined;

  return NextResponse.json({
    entries: listLearnedEntries(
      unitName || unitId ? { unitName, unitId } : undefined
    ),
    allEntriesCount: listLearnedEntries().length,
    events: listDecisionEvents(12),
    units: listSelectableUnits(),
  });
}

export async function POST(request: Request) {
  if (!isAuthorizedOperatorRequest(request)) {
    return NextResponse.json(
      { error: "Operator authorization required." },
      { status: 403 }
    );
  }
  try {
    let raw: unknown;
    try {
      raw = await request.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON in learning action request." },
        { status: 400 }
      );
    }

    const parsed = ActionSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid learning action payload." },
        { status: 400 }
      );
    }

    const data = parsed.data;
    switch (data.action) {
      case "set_status": {
        const updated = setLearnedEntryStatus(data.entryId, data.status);
        if (!updated) {
          return NextResponse.json(
            { error: "Learned entry not found." },
            { status: 404 }
          );
        }
        break;
      }
      case "delete": {
        const deleted = deleteLearnedEntry(data.entryId);
        if (!deleted) {
          return NextResponse.json(
            { error: "Learned entry not found." },
            { status: 404 }
          );
        }
        break;
      }
      case "clear_all": {
        clearLearnedEntries(
          data.unitName || data.unitId
            ? { unitName: data.unitName, unitId: data.unitId }
            : undefined
        );
        break;
      }
      case "update_entry": {
        const updated = updateLearnedEntryContent(data.entryId, {
          title: data.title,
          summary: data.summary,
        });
        if (!updated) {
          return NextResponse.json(
            { error: "Learned entry not found." },
            { status: 404 }
          );
        }
        break;
      }
      case "create_rule": {
        // New notes start as "proposed"; set_status "approved" activates them.
        const created = createManualLearnedFact({
          unitName: data.unitName,
          scopeType: data.scopeType,
          title: data.title,
          summary: data.summary,
          replyEn: data.replyEn,
          handover: data.handover,
          caseId: data.caseId,
        });
        if (!created) {
          return NextResponse.json(
            { error: "Unknown unit name or empty note." },
            { status: 400 }
          );
        }
        break;
      }
      case "reset_bootstrap":
        resetLearningStoreToBootstrap();
        break;
    }

    return NextResponse.json({
      entries: listLearnedEntries(),
      events: listDecisionEvents(12),
    });
  } catch {
    return NextResponse.json(
      { error: "Unable to update learning memory." },
      { status: 500 }
    );
  }
}
