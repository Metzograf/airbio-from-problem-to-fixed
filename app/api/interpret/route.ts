import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { generateObject } from "ai";
import { google } from "@ai-sdk/google";
import { loadCaseContextForInterpret } from "@/lib/data";
import {
  CaseInterpretationSchema,
  type CaseInterpretation,
  type InterpretResponse,
} from "@/lib/schemas";

const FIXTURE_PATH = path.join(
  process.cwd(),
  "fixtures",
  "s01-interpretation.json"
);

function loadFixture(): CaseInterpretation {
  const raw = JSON.parse(fs.readFileSync(FIXTURE_PATH, "utf8"));
  return CaseInterpretationSchema.parse(raw);
}

function buildSystemPrompt(): string {
  return [
    "You are an operations case interpreter for Arbio, a short-term rental operator in Berlin and Vienna.",
    "Analyze the guest conversation, unit & reservation context, linked knowledge entries, maintenance history, people on duty, and HOW_WE_WORK sections 7 and 11.",
    "",
    "CORE OPERATING PRINCIPLE — BRIDGE BEFORE REPAIR:",
    "- First make the guest comfortable fast (e.g. deliver a second mobile electric heater to warm the roof bedroom, or prepare a same-day relocation fallback), while organizing the technical repair in parallel.",
    "- Separate every action cleanly into `mitigate` (BRIDGE: fast guest-facing relief) and `repair` (REPAIR: technical diagnosis, technician dispatch, owner/boiler follow-up).",
    "",
    "STRICT GROUNDING RULES:",
    "- Never invent facts, phone numbers, prices, people, or equipment that are not in the provided context.",
    "- Current time is fixed at Saturday 2026-11-28T10:00:00+01:00.",
    "- Only assign `person` to someone who is actually on duty on Saturday 28 Nov 2026 in the provided roster (or leave `person` null if unassigned/external company).",
    "- Every item in `mitigate` and `repair` MUST include a `rule` citing its exact source, e.g. 'HOW_WE_WORK 7.2', 'HOW_WE_WORK 11.3', 'HOW_WE_WORK Rules', or the exact knowledge entry title such as 'Gastherme Vaillant ecoTEC: reset and error codes' or 'Lindenhof: heating and hot water'.",
    "- `summary` must be at most 3 short lines.",
    "- `guestMessageDraft` must be written in warm, concise, concrete English for Anna (her preferredLanguage is 'en'), include a realistic next step and time window, contain NO exclamation marks, NO emojis, and NO internal team names or repair costs.",
  ].join("\n");
}

interface HistoryInputMessage {
  date: string;
  isIncoming: boolean;
  sentBy: string | null;
  body: string;
}

function buildUserPrompt(caseId: string, overrideHistory?: HistoryInputMessage[]): string {
  const ctx = loadCaseContextForInterpret(caseId);
  const historyList = overrideHistory && overrideHistory.length > 0
    ? overrideHistory
    : ctx.conversation.messages;

  const transcript = historyList
    .map((m) => {
      const who = m.isIncoming
        ? `GUEST (${ctx.reservation.guest.fullName})`
        : m.sentBy ?? "Arbio";
      return `[${m.date}] ${who}: ${m.body}`;
    })
    .join("\n");

  const knowledgeText = ctx.knowledge
    .map(
      (k) =>
        `### Knowledge Entry: "${k.latestRevision.title}" (${k.resourceId})\n${k.latestRevision.bodyMarkdown.trim()}`
    )
    .join("\n\n");

  const openRepairsText =
    ctx.openRepairs.length === 0
      ? "None (no open maintenance job exists yet for this unit)."
      : JSON.stringify(ctx.openRepairs, null, 2);

  const recentRepairsText = JSON.stringify(ctx.recentRepairs, null, 2);

  const rosterText = ctx.peopleOnDuty
    .map(
      (p) =>
        `- ${p.name} | team: ${p.teamName} | role: ${p.description} | availability: ${p.availability} | window: ${p.dutyWindow}`
    )
    .join("\n");

  return [
    `CURRENT TIME: ${ctx.now} (Saturday 28 November 2026, 10:00 Europe/Berlin)`,
    "",
    "RESERVATION:",
    JSON.stringify(
      {
        resourceId: ctx.reservation.resourceId,
        listingName: ctx.reservation.listingName,
        channelName: ctx.reservation.channelName,
        lifecycleState: ctx.reservation.lifecycleState,
        arrivalDate: ctx.reservation.arrivalDate,
        departureDate: ctx.reservation.departureDate,
        guest: {
          fullName: ctx.reservation.guest.fullName,
          preferredLanguage: ctx.reservation.guest.preferredLanguage,
          composition: ctx.reservation.guest.composition,
        },
        guestNotes: ctx.reservation.operationalData.guestNotes,
      },
      null,
      2
    ),
    "",
    "UNIT (WITH INHERITED BUILDING / PROPERTY / CITY CONTEXT):",
    JSON.stringify(
      {
        resourceId: ctx.unit.resourceId,
        name: ctx.unit.profile.name,
        locationInBuilding: ctx.unit.profile.locationInBuilding,
        address: ctx.unit.inherited.fullAddress,
        city: ctx.unit.inherited.cityName,
        rooms: ctx.unit.profile.rooms.map((r) => r.name),
        technical: ctx.unit.profile.technical,
        operationalNotes: ctx.unit.inherited.operationalNotes,
      },
      null,
      2
    ),
    "",
    "CONVERSATION TRANSCRIPT:",
    transcript,
    "",
    "OPEN REPAIRS FOR THIS UNIT:",
    openRepairsText,
    "",
    "RECENT COMPLETED REPAIRS FOR THIS UNIT:",
    recentRepairsText,
    "",
    "LINKED KNOWLEDGE ENTRIES:",
    knowledgeText,
    "",
    "PEOPLE & PARTNERS ON DUTY (SATURDAY 28 NOV 2026, BERLIN):",
    rosterText,
    "",
    "HOW_WE_WORK — GENERAL RULES:",
    ctx.howWeWorkSections.generalRules,
    "",
    "HOW_WE_WORK — SECTION 7:",
    ctx.howWeWorkSections.section7,
    "",
    "HOW_WE_WORK — SECTION 11:",
    ctx.howWeWorkSections.section11,
  ].join("\n");
}

export async function POST(request: Request) {
  let caseId = "S01";
  let overrideHistory: HistoryInputMessage[] | undefined;

  if (request) {
    try {
      const body = (await request.json()) as {
        caseId?: string;
        messages?: HistoryInputMessage[];
      };
      if (body?.caseId) caseId = body.caseId;
      if (Array.isArray(body?.messages)) overrideHistory = body.messages;
    } catch {
      // Empty body is valid (defaults to S01)
    }
  }

  const modelId = process.env.GEMINI_MODEL || "gemini-2.5-flash";
  const useFixture = process.env.USE_FIXTURE === "1";

  if (useFixture) {
    const payload: InterpretResponse = {
      interpretation: loadFixture(),
      source: "fixture",
      model: "fixture",
    };
    return NextResponse.json(payload);
  }

  const apiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  if (!apiKey) {
    const payload: InterpretResponse = {
      interpretation: loadFixture(),
      source: "fixture",
      model: "fixture",
      fallbackReason: "GOOGLE_GENERATIVE_AI_API_KEY is not configured.",
    };
    return NextResponse.json(payload);
  }

  try {
    const { object } = await generateObject({
      model: google(modelId),
      schema: CaseInterpretationSchema,
      system: buildSystemPrompt(),
      prompt: buildUserPrompt(caseId, overrideHistory),
      temperature: 0.2,
    });

    const payload: InterpretResponse = {
      interpretation: object,
      source: "gemini",
      model: modelId,
    };
    return NextResponse.json(payload);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unknown Gemini API error";
    console.error("[interpret] Gemini call failed, falling back to fixture:", message);

    const payload: InterpretResponse = {
      interpretation: loadFixture(),
      source: "fixture",
      model: modelId,
      fallbackReason: message,
    };
    return NextResponse.json(payload);
  }
}
