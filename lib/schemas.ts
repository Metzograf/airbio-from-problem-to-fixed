import { z } from "zod";

export const TaskItemSchema = z.object({
  action: z
    .string()
    .describe("Concrete, actionable operational step grounded in the data."),
  team: z
    .string()
    .describe(
      "Responsible Arbio team or external partner (e.g. Guest Communication, Property Management DE, Central Ops, Haustechnik Kowalczyk)."
    ),
  person: z
    .string()
    .nullable()
    .optional()
    .describe(
      "Specific person on duty on Sat 28 Nov 2026 from people.json, if applicable (e.g. Sophie Wendt, Lena Hartmann, Felix Brandt)."
    ),
  dueInMinutes: z
    .number()
    .int()
    .nonnegative()
    .describe("Target completion time in minutes from 2026-11-28T10:00:00+01:00."),
  rule: z
    .string()
    .describe(
      'Exact source citation, e.g. "HOW_WE_WORK 7.2", "HOW_WE_WORK 11.3", or the exact knowledge entry title.'
    ),
});

export const CaseInterpretationSchema = z.object({
  caseType: z
    .string()
    .describe("Short classification of the case, e.g. 'Heating and hot water outage (F.28)'."),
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
      "BRIDGE track: immediate actions to make the guest comfortable fast (e.g. second mobile heater, warmth bridge, check relocation option)."
    ),
  repair: z
    .array(TaskItemSchema)
    .describe(
      "REPAIR track: parallel technical and operational actions to permanently resolve the fault."
    ),
  guestMessageDraft: z
    .string()
    .describe(
      "Warm, concise, concrete English message to Anna with realistic next steps and time window. No exclamation marks, no emojis, no internal team names or costs."
    ),
});

export type TaskItem = z.infer<typeof TaskItemSchema>;
export type CaseInterpretation = z.infer<typeof CaseInterpretationSchema>;

export const InterpretResponseSchema = z.object({
  interpretation: CaseInterpretationSchema,
  source: z.enum(["gemini", "fixture"]),
  model: z.string(),
  fallbackReason: z.string().optional(),
});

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

