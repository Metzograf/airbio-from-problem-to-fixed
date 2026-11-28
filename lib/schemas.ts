import { z } from "zod";

export const TaskItemSchema = z.object({
  action: z
    .string()
    .describe("Concrete, actionable operational step grounded in the data."),
  team: z
    .string()
    .describe(
      "Responsible team: Guest Communication, Property Management, Central Ops, Guest Experience, FinOps, or the exact name of an external company from the roster."
    ),
  person: z
    .string()
    .nullable()
    .optional()
    .describe(
      "Specific person from the provided on-duty roster for this case's city, or null when unassigned or an external company."
    ),
  dueInMinutes: z
    .number()
    .int()
    .nonnegative()
    .describe("Target completion time in minutes from 2026-11-28T10:00:00+01:00."),
  rule: z
    .string()
    .describe(
      'Exact source citation: "HOW_WE_WORK <section>.<step>" (e.g. "HOW_WE_WORK 7.2"), "HOW_WE_WORK Rules: <rule name>", or the exact title of a provided knowledge entry. Separate several citations with "; ".'
    ),
});

export const CaseInterpretationSchema = z.object({
  caseType: z
    .string()
    .describe("Short classification of the case, e.g. 'Heating outage in one flat' or 'Late check-out request'."),
  severity: z.enum(["urgent", "high", "medium", "low"]),
  scope: z.enum(["reservation", "unit", "building"]),
  summary: z
    .string()
    .describe("Concise situation summary, maximum 3 lines, grounded strictly in the provided data."),
  alreadyTried: z
    .array(z.string())
    .describe("Steps already attempted by the guest, auto-reply, or team."),
  escalate: z.boolean(),
  escalationReasons: z
    .array(z.string())
    .describe("Short, scannable reasons why this case is handed to a human / escalated."),
  missingInfo: z
    .array(z.string())
    .describe("Important operational facts not yet confirmed in the data."),
  mitigate: z
    .array(TaskItemSchema)
    .describe(
      "BRIDGE track: immediate actions that make the guest safe and comfortable fast, using only equipment, people and options present in the provided data."
    ),
  repair: z
    .array(TaskItemSchema)
    .describe(
      "REPAIR track: parallel technical and operational actions to permanently resolve the fault."
    ),
  guestMessageDraft: z
    .string()
    .describe(
      "Warm, concise, concrete message to the guest named in the reservation, in their preferred language, with realistic next steps. A time window only if the data provides one. No exclamation marks, no emojis, no internal team names or costs."
    ),
});

export type TaskItem = z.infer<typeof TaskItemSchema>;
export type CaseInterpretation = z.infer<typeof CaseInterpretationSchema>;

export const CitationIssueSchema = z.object({
  track: z.enum(["mitigate", "repair"]),
  index: z.number().int().nonnegative(),
  /** The rule text as the model produced it. */
  rule: z.string(),
  /** The parts of `rule` that match no HOW_WE_WORK section, knowledge entry or notes layer. */
  invalidParts: z.array(z.string()),
});

export type CitationIssue = z.infer<typeof CitationIssueSchema>;

export const InterpretAvailableResponseSchema = z.object({
  available: z.literal(true),
  caseId: z.string(),
  interpretation: CaseInterpretationSchema,
  source: z.enum(["gemini", "fixture"]),
  model: z.string(),
  /** Set when the S01 fixture is served because the model call failed or is not configured. */
  fallbackReason: z.string().optional(),
  /** HOW_WE_WORK sections given to the model, e.g. ["HOW_WE_WORK Rules", "HOW_WE_WORK 7"]. */
  howWeWorkSections: z.array(z.string()),
  /**
   * Task items whose `rule` cites no known source. These items are kept, and
   * their `rule` is prefixed with "Unverified source: ".
   */
  citationIssues: z.array(CitationIssueSchema),
});

export const InterpretUnavailableReasonSchema = z.enum([
  "no_api_key",
  "fixture_mode",
  "model_error",
]);

export type InterpretUnavailableReason = z.infer<typeof InterpretUnavailableReasonSchema>;

export const InterpretUnavailableResponseSchema = z.object({
  available: z.literal(false),
  caseId: z.string(),
  interpretation: z.null(),
  source: z.literal("unavailable"),
  model: z.string().nullable(),
  reason: InterpretUnavailableReasonSchema,
  /** Short English explanation for the team UI. */
  message: z.string(),
});

export const InterpretResponseSchema = z.discriminatedUnion("available", [
  InterpretAvailableResponseSchema,
  InterpretUnavailableResponseSchema,
]);

export type InterpretAvailableResponse = z.infer<typeof InterpretAvailableResponseSchema>;
export type InterpretUnavailableResponse = z.infer<typeof InterpretUnavailableResponseSchema>;
export type InterpretResponse = z.infer<typeof InterpretResponseSchema>;

export const HandoverReasonSchema = z.enum([
  "no_knowledge",
  "fix_failed",
  "safety",
  "guest_asks_for_human",
  "compensation",
]);

export type HandoverReason = z.infer<typeof HandoverReasonSchema>;

export const AutoReplyObjectSchema = z.object({
  reply: z
    .string()
    .describe(
      "Plain English reply to the guest (2-4 sentences, warm, first name, no markdown, no emojis). Empty string if assistant stays silent after prior handover."
    ),
  handover: z
    .boolean()
    .describe("True when handing over to the Arbio team or staying silent after prior handover."),
  handoverReason: HandoverReasonSchema.nullable().describe(
    "Reason for handover, or null if handover is false or assistant is staying silent."
  ),
  sources: z
    .array(z.string())
    .describe(
      "IDs of the knowledge entries (e.g. kne-0c2424dac83b) or unit fields (e.g. unit.profile.wifiDetails) used."
    ),
});

export type AutoReplyObject = z.infer<typeof AutoReplyObjectSchema>;

