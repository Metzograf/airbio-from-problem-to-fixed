import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { generateObject } from "ai";
import { google } from "@ai-sdk/google";
import { z } from "zod";
import {
  findCaseIdWithConversation,
  loadCaseContextForInterpret,
  type CaseContextForInterpret,
} from "@/lib/data";
import { getFastGeminiProviderOptions, resolveGeminiModel } from "@/lib/gemini-model";
import {
  loadCrossCheckContext,
  loadGuestDraftSecrets,
  redactGuestDraftSecrets,
} from "@/lib/data-signals";
import {
  buildSystemPrompt,
  buildUserPrompt,
  citableRepairJobIds,
  loadLearnedNotes,
  verifyCitations,
  type HistoryInputMessage,
} from "@/lib/interpret-core";
import {
  CaseInterpretationSchema,
  type CaseInterpretation,
  type InterpretAvailableResponse,
  type InterpretUnavailableReason,
  type InterpretUnavailableResponse,
} from "@/lib/schemas";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";

/** Default case when the request names none. S01 has the hand-checked fixture. */
const FIXTURE_CASE_ID = "S01";

const S01_FIXTURE_PATH = path.join(
  process.cwd(),
  "fixtures",
  "s01-interpretation.json"
);

/**
 * Recorded interpretations for the other situations
 * (scripts/record-interpretations.mjs): Gemini output at the 10:00 snapshot
 * whose citations all passed the server check, reviewed before commit.
 */
const RECORDED_FIXTURE_DIR = path.join(process.cwd(), "fixtures", "interpretations");


/** Upper bound for the model call; the case fixture (or "unavailable") is served after it. */
const MODEL_TIMEOUT_MS = 30_000;

/** Message bodies longer than this are rejected (the prompt cuts them further). */
const MAX_BODY_CHARS = 8000;

/** Data-message shape (data/conversations.json, predefined /guest?case=Sxx). */
const DataMessageSchema = z.object({
  date: z.string().max(64),
  isIncoming: z.boolean(),
  sentBy: z.string().max(200).nullable().optional(),
  isAutomation: z.boolean().optional(),
  body: z.string().max(MAX_BODY_CHARS),
});

/** Chat-message shape (live /guest sessions and the company inbox). */
const ChatMessageSchema = z.object({
  id: z.string().max(128).optional(),
  at: z.string().max(64),
  role: z.enum(["guest", "automation", "team"]),
  text: z.string().max(MAX_BODY_CHARS),
});

const InterpretRequestSchema = z.object({
  caseId: z.string().trim().min(1).max(16).optional(),
  messages: z
    .array(z.union([DataMessageSchema, ChatMessageSchema]))
    // Hard cap against oversized payloads; the prompt keeps only the newest
    // MAX_PROMPT_MESSAGES of them.
    .max(500)
    .optional(),
});

function toHistoryMessage(
  m: z.infer<typeof DataMessageSchema> | z.infer<typeof ChatMessageSchema>
): HistoryInputMessage {
  if ("body" in m) {
    return {
      date: m.date,
      isIncoming: m.isIncoming,
      sentBy: m.sentBy ?? null,
      isAutomation: m.isAutomation,
      body: m.body,
    };
  }
  return {
    date: m.at,
    isIncoming: m.role === "guest",
    sentBy: m.role === "guest" ? null : m.role === "automation" ? "Auto-reply" : "Arbio team",
    isAutomation: m.role === "automation",
    body: m.text,
  };
}
function fixturePathFor(caseId: string): string | null {
  if (caseId === FIXTURE_CASE_ID) return S01_FIXTURE_PATH;
  if (!/^S\d{2}$/.test(caseId)) return null;
  const recorded = path.join(RECORDED_FIXTURE_DIR, `${caseId}.json`);
  return fs.existsSync(recorded) ? recorded : null;
}

function loadFixture(caseId: string): CaseInterpretation {
  const file = fixturePathFor(caseId);
  if (!file) throw new Error(`No offline interpretation for ${caseId}`);
  const raw = JSON.parse(fs.readFileSync(file, "utf8"));
  return CaseInterpretationSchema.parse(raw);
}


function availableResponse(
  ctx: CaseContextForInterpret,
  raw: CaseInterpretation,
  source: "gemini" | "fixture",
  model: string,
  repairJobIds: number[],
  fallbackReason?: string
): InterpretAvailableResponse {
  const verified = verifyCitations(raw, ctx, source, repairJobIds);
  const issues = verified.issues;
  // Last line of defence: no access secret in a suggested guest draft.
  const redaction = redactGuestDraftSecrets(
    verified.interpretation.guestMessageDraft,
    loadGuestDraftSecrets()
  );
  if (redaction.redacted > 0) {
    console.warn(`[interpret] ${ctx.caseId}: removed ${redaction.redacted} access code(s) from the guest draft.`);
  }
  const interpretation = { ...verified.interpretation, guestMessageDraft: redaction.text };
  if (issues.length > 0) {
    console.warn(
      `[interpret] ${ctx.caseId}: ${issues.length} task(s) cite unknown sources:`,
      issues.map((i) => i.rule)
    );
  }
  return {
    available: true,
    caseId: ctx.caseId,
    interpretation,
    source,
    model,
    ...(fallbackReason ? { fallbackReason } : {}),
    howWeWorkSections: [ctx.howWeWork.general, ...ctx.howWeWork.sections].map((s) => s.citation),
    citationIssues: issues,
  };
}

function unavailableResponse(
  caseId: string,
  reason: InterpretUnavailableReason,
  message: string,
  model: string | null
): InterpretUnavailableResponse {
  return {
    available: false,
    caseId,
    interpretation: null,
    source: "unavailable",
    model,
    reason,
    message,
  };
}

/**
 * Access: intentionally unauthenticated. It serves the open predefined case
 * view (/guest?case=Sxx background call, /company?case=Sxx), which only
 * shows demo data from data/. The approved learned notes it may add to the
 * prompt are operator context that cites existing repair jobs in
 * data/cleaning_and_repairs.json, never "LEARNED:" operator edits; the model
 * may use them in its plan, and citations of them are checked against the
 * jobs shown. Exposing them here is accepted for the demo. Live sessions and
 * operator actions are protected separately (lib/operator-auth.ts).
 *
 * POST /api/interpret
 * Body (optional): { caseId?: string = "S01", messages?: HistoryInputMessage[] }
 *
 * - 200 { available: true, ... }  interpretation from Gemini, or
 *   the case fixture (S01 hand-checked, others recorded) when Gemini is off or fails.
 * - 200 { available: false, interpretation: null, source: "unavailable", reason, message }
 *   for any other case when no model result exists. This is an expected
 *   state of the demo, not a transport error, so the UI can render it calmly.
 * - 400 invalid JSON or body shape. 404 unknown case id.
 */
export async function POST(request: Request) {
  const rl = checkRateLimit(request, {
    key: "interpret",
    limit: 30,
    windowMs: 60 * 1000,
  });
  if (!rl.allowed) {
    return rateLimitResponse(rl.retryAfterSeconds);
  }

  let body: z.infer<typeof InterpretRequestSchema> = {};
  const rawText = await request.text().catch(() => "");
  if (rawText.trim().length > 0) {
    let json: unknown;
    try {
      json = JSON.parse(rawText);
    } catch {
      return NextResponse.json({ error: "Request body is not valid JSON." }, { status: 400 });
    }
    const parsed = InterpretRequestSchema.safeParse(json);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid request payload.", details: parsed.error.issues },
        { status: 400 }
      );
    }
    body = parsed.data;
  }

  const requestedCaseId = body.caseId ?? FIXTURE_CASE_ID;
  const caseId = findCaseIdWithConversation(requestedCaseId);
  if (!caseId) {
    return NextResponse.json(
      { error: `Unknown case or case without a guest conversation: ${requestedCaseId}` },
      { status: 404 }
    );
  }

  const overrideHistory = body.messages?.map(toHistoryMessage);
  const extraCaseText = (overrideHistory ?? []).filter((m) => !m.isAutomation).map((m) => m.body);
  const baseCtx = loadCaseContextForInterpret(caseId, extraCaseText);
  // Cross-checks (lib/data-signals.ts) can bring in HOW_WE_WORK sections the
  // conversation does not name, for example a double booking (section 10).
  const cross = loadCrossCheckContext(baseCtx.unit.resourceId, baseCtx.reservation.resourceId);
  const ctx =
    cross.signals.length > 0
      ? loadCaseContextForInterpret(caseId, [...extraCaseText, ...cross.signals.map((s) => s.label)])
      : baseCtx;
  const hasFixture = fixturePathFor(caseId) !== null;
  const learnedNotes = loadLearnedNotes(
    ctx,
    (overrideHistory ?? ctx.conversation.messages).map((m) => m.body).join("\n")
  );
  const repairJobIds = citableRepairJobIds(ctx, learnedNotes, cross);

  const modelId = resolveGeminiModel();
  const useFixture = process.env.USE_FIXTURE === "1";
  const apiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY;

  if (useFixture) {
    return NextResponse.json(
      hasFixture
        ? availableResponse(ctx, loadFixture(caseId), "fixture", "fixture", repairJobIds)
        : unavailableResponse(
            caseId,
            "fixture_mode",
            `Fixture mode is on and ${caseId} has no offline interpretation.`,
            null
          )
    );
  }

  if (!apiKey) {
    const reason = "GOOGLE_GENERATIVE_AI_API_KEY is not configured.";
    return NextResponse.json(
      hasFixture
        ? availableResponse(ctx, loadFixture(caseId), "fixture", "fixture", repairJobIds, reason)
        : unavailableResponse(
            caseId,
            "no_api_key",
            `Interpretation is unavailable: ${reason}`,
            null
          )
    );
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), MODEL_TIMEOUT_MS);
  try {
    const { object } = await generateObject({
      model: google(modelId),
      providerOptions: getFastGeminiProviderOptions(modelId),
      schema: CaseInterpretationSchema,
      system: buildSystemPrompt(ctx),
      prompt: buildUserPrompt(ctx, overrideHistory, learnedNotes, cross),
      temperature: 0.2,
      abortSignal: controller.signal,
    });

    return NextResponse.json(
      availableResponse(ctx, object, "gemini", modelId, repairJobIds)
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unknown Gemini API error";
    console.error(`[interpret] Gemini call failed for ${caseId}:`, message);

    return NextResponse.json(
      hasFixture
        ? availableResponse(
            ctx,
            loadFixture(caseId),
            "fixture",
            modelId,
            repairJobIds,
            controller.signal.aborted
              ? "The model call timed out. Showing the offline interpretation."
              : "The model call failed. Showing the offline interpretation."
          )
        : unavailableResponse(
            caseId,
            "model_error",
            controller.signal.aborted
              ? "Interpretation is unavailable: the model call timed out."
              : "Interpretation is unavailable: the model call failed.",
            modelId
          )
    );
  } finally {
    clearTimeout(timeoutId);
  }
}
