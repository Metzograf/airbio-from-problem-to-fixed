/**
 * Model plan for live guest sessions (server only).
 *
 * After a handover the case first gets the rule plan (playbooks and
 * HOW_WE_WORK steps, lib/section-plan.ts). This module then asks Gemini for
 * a plan with the same grounding as /api/interpret: the unit and its
 * building, the reservation, the live chat, every HOW_WE_WORK section,
 * knowledge entries, repairs, the roster for the unit's city and the data
 * cross-checks. Every step must cite its rule; citations are checked on the
 * server (lib/interpret-core.ts verifyCitations). The model plan replaces
 * the rule plan only while the team has not touched it
 * (lib/live-demo-store.ts applyModelPlan). If the model fails, the rule plan
 * stays. Nothing here is written for a specific case or message.
 */
import { generateObject } from "ai";
import { google } from "@ai-sdk/google";
import { loadLiveContextForInterpret, type CaseContextForInterpret } from "@/lib/data";
import { loadCrossCheckContext } from "@/lib/data-signals";
import { getFastGeminiProviderOptions, resolveGeminiModel } from "@/lib/gemini-model";
import {
  UNVERIFIED_PREFIX,
  buildSystemPrompt,
  buildUserPrompt,
  citableRepairJobIds,
  loadLearnedNotes,
  verifyCitations,
} from "@/lib/interpret-core";
import {
  applyModelPlan,
  canReplaceWithModelPlan,
  getLiveCase,
  livePlanSignature,
  nowHHMM,
  persistLiveCase,
  type LiveCaseState,
} from "@/lib/live-demo-store";
import { ownerForTeamAt, type ArbioTeam, type ParallelTicket } from "@/lib/playbooks";
import { CaseInterpretationSchema, type TaskItem } from "@/lib/schemas";

const MODEL_TIMEOUT_MS = 30_000;

const ARBIO_TEAMS: ArbioTeam[] = [
  "Guest Communication",
  "Property Management",
  "Central Ops",
  "Guest Experience",
];

/** Money, owner consent and approvals stay off the guest card. */
const INTERNAL_ACTION_RE =
  /\b(compensat\w*|refund\w*|goodwill|voucher|owner'?s? consent|call the owner|budget|surcharge|invoice)\b/i;

export type LivePlanOutcome =
  | { status: "applied"; model: string; steps: number; citationIssues: number }
  | { status: "skipped"; reason: string }
  | { status: "failed"; reason: string };

/** Cases with a model call in flight, so one case never runs two at once. */
const inFlight = new Set<string>();

function firstSentence(text: string, max = 110): string {
  const sentence = text.trim().split(/(?<=\.)\s/)[0] ?? text;
  return sentence.length > max ? `${sentence.slice(0, max - 1).trimEnd()}…` : sentence;
}

function dueLabelFor(minutes: number): string {
  if (minutes <= 5) return "AT ONCE";
  if (minutes < 60) return `WITHIN ${minutes} MIN`;
  if (minutes <= 24 * 60) return `WITHIN ${Math.round(minutes / 60)} H`;
  return "LATER";
}

function teamOf(item: TaskItem): { team: ArbioTeam; external: string | null; internal: boolean } {
  const named = ARBIO_TEAMS.find((t) => t.toLowerCase() === item.team.trim().toLowerCase());
  if (named) return { team: named, external: null, internal: named === "Guest Experience" };
  if (/finops|finance/i.test(item.team)) {
    return { team: "Guest Communication", external: null, internal: true };
  }
  // An external company from the roster (technician, building management,
  // cleaning partner): Property Management steers it.
  return { team: "Property Management", external: item.team.trim(), internal: false };
}

/** Converts the model's tasks into tickets for the live case. */
export function ticketsFromTasks(
  mitigate: TaskItem[],
  repair: TaskItem[],
  ctx: CaseContextForInterpret
): ParallelTicket[] {
  const roster = new Map(ctx.peopleOnDuty.map((p) => [p.name, p.teamName]));
  const toTicket = (item: TaskItem, track: "bridge" | "repair", index: number): ParallelTicket => {
    const { team, external, internal: teamInternal } = teamOf(item);
    const internal = teamInternal || INTERNAL_ACTION_RE.test(item.action);
    const person =
      item.person && roster.get(item.person) && roster.get(item.person) === team ? item.person : null;
    const unverified = item.rule.startsWith(UNVERIFIED_PREFIX);
    return {
      id: `tkt-model-${track}-${index + 1}`,
      track: internal ? "internal" : track,
      team,
      owner: person ?? ownerForTeamAt(team, ctx.unit.inherited.cityName, ctx.now.slice(11, 16)).owner,
      title: firstSentence(item.action),
      detail: item.action,
      status: "queued",
      dueLabel: dueLabelFor(item.dueInMinutes),
      dueOffsetMin: item.dueInMinutes,
      rule: item.rule,
      internalNote: [
        external ? `External partner: ${external}.` : null,
        unverified ? "The cited source did not pass the check: confirm the rule before acting." : null,
      ]
        .filter(Boolean)
        .join(" ") || undefined,
      guestMilestoneEffect: internal
        ? "Internal step (hidden from guest)"
        : track === "bridge"
          ? "Our team is helping you right now"
          : "The lasting fix is being organised",
      ...(internal ? { internalOnly: true, guestVisible: false } : {}),
      // A named person from the roster keeps the ticket; otherwise the shift owns it.
      shiftOwned: person ? false : undefined,
    };
  };
  return [
    ...mitigate.map((item, i) => toTicket(item, "bridge", i)),
    ...repair.map((item, i) => toTicket(item, "repair", i)),
  ];
}

function isGeminiConfigured(): boolean {
  return Boolean(process.env.GOOGLE_GENERATIVE_AI_API_KEY) && process.env.USE_FIXTURE !== "1";
}

/** Live case clock: the snapshot day of the data with the current Berlin time. */
function liveNowIso(): string {
  return `2026-11-28T${nowHHMM()}:00+01:00`;
}

/**
 * Asks the model for a plan for one live case and applies it when the rule
 * plan is still untouched. Safe to call more than once.
 */
export async function generateLivePlan(sessionId: string): Promise<LivePlanOutcome> {
  const initial = getLiveCase(sessionId);
  if (!initial || !canReplaceWithModelPlan(initial)) {
    return { status: "skipped", reason: "No plan to replace (dispatched, edited, model plan or emergency plan)." };
  }
  if (!isGeminiConfigured()) return { status: "skipped", reason: "Gemini is not configured." };
  if (!initial.unitId) return { status: "skipped", reason: "The case has no unit." };
  if (inFlight.has(sessionId)) return { status: "skipped", reason: "A model plan is already being made." };

  inFlight.add(sessionId);
  const basedOnSignature = livePlanSignature(initial);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MODEL_TIMEOUT_MS);
  try {
    const ctx = loadLiveContextForInterpret({
      caseKey: initial.id,
      unitId: initial.unitId,
      reservationId: initial.reservationId,
      messages: initial.messages,
      nowIso: liveNowIso(),
    });
    const cross = loadCrossCheckContext(ctx.unit.resourceId, ctx.reservation.resourceId);
    const transcript = initial.messages.map((m) => m.text).join("\n");
    const learned = loadLearnedNotes(ctx, transcript);
    const repairJobIds = citableRepairJobIds(ctx, learned, cross);
    const modelId = resolveGeminiModel();

    const { object } = await generateObject({
      model: google(modelId),
      providerOptions: getFastGeminiProviderOptions(modelId),
      schema: CaseInterpretationSchema,
      system: buildSystemPrompt(ctx),
      prompt: buildUserPrompt(ctx, undefined, learned, cross),
      temperature: 0.2,
      abortSignal: controller.signal,
    });

    const { interpretation, issues } = verifyCitations(object, ctx, "gemini", repairJobIds);
    if (issues.length > 0) {
      console.warn(`[live-plan] ${sessionId}: ${issues.length} step(s) cite unknown sources:`, issues.map((i) => i.rule));
    }
    const tickets = ticketsFromTasks(interpretation.mitigate, interpretation.repair, ctx);
    const applied = applyModelPlan(sessionId, {
      tickets,
      model: modelId,
      summary: interpretation.summary,
      caseType: interpretation.caseType,
      severity: interpretation.severity,
      scope: interpretation.scope,
      citationIssues: issues.length,
      basedOnSignature,
    });
    if (applied) {
      await persistLiveCase(sessionId);
    }
    if (!applied) {
      return { status: "skipped", reason: "The team changed the plan while the model was working." };
    }
    return { status: "applied", model: modelId, steps: tickets.length, citationIssues: issues.length };
  } catch (error) {
    const reason = controller.signal.aborted
      ? "The model call timed out; the rule plan stays."
      : `The model call failed; the rule plan stays (${error instanceof Error ? error.message.slice(0, 160) : "unknown error"}).`;
    console.warn(`[live-plan] ${sessionId}: ${reason}`);
    return { status: "failed", reason };
  } finally {
    clearTimeout(timer);
    inFlight.delete(sessionId);
  }
}

/** True when a model plan should be made for this case now. */
export function wantsModelPlan(liveCase: LiveCaseState | null): boolean {
  return Boolean(liveCase && canReplaceWithModelPlan(liveCase) && !inFlight.has(liveCase.sessionId));
}
