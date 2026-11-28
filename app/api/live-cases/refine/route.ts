import { NextResponse } from "next/server";
import { generateObject } from "ai";
import { google } from "@ai-sdk/google";
import { z } from "zod";
import type { ArbioTeam, ParallelTicket } from "@/lib/playbooks";
import {
  getFastGeminiProviderOptions,
  resolveGeminiModel,
} from "@/lib/gemini-model";
import {
  formatLearnedContextForPrompt,
  retrieveLearnedMemories,
} from "@/lib/learning-memory";
import { isAuthorizedOperatorRequest } from "@/lib/operator-auth";

export const runtime = "nodejs";

const TeamSchema = z.enum([
  "Guest Communication",
  "Property Management",
  "Central Ops",
  "Guest Experience",
]);

const ProposedTicketSchema = z.object({
  id: z.string().min(1),
  track: z.enum(["bridge", "repair", "comms", "internal"]),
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

const RefineResponseSchema = z.object({
  changeSummary: z
    .string()
    .describe("One concise sentence summarizing what was added, edited, moved, or removed."),
  proposedTickets: z.array(ProposedTicketSchema),
});

const RequestSchema = z.object({
  instruction: z.string().min(1),
  currentTickets: z.array(ProposedTicketSchema),
  caseSummary: z.string().optional(),
  unitName: z.string().optional(),
});

const DEFAULT_OWNER_BY_TEAM: Record<ArbioTeam, string> = {
  "Guest Communication": "Lena Hartmann",
  "Property Management": "Sophie Wendt",
  "Central Ops": "Felix Brandt",
  "Guest Experience": "Priya Menon",
};

function isGeminiConfigured(): boolean {
  if (process.env.USE_FIXTURE === "1") return false;
  const key = process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim() ?? "";
  if (!key || /^your[_-]?|^replace[_-]?|^placeholder/i.test(key)) return false;
  return true;
}

function runDeterministicRefine(
  instruction: string,
  currentTickets: ParallelTicket[]
): { changeSummary: string; proposedTickets: ParallelTicket[] } {
  const lower = instruction.toLowerCase();
  const next = currentTickets.map((t) => ({ ...t }));

  // Remove ticket if asked
  if (/(remove|delete|drop|entfern|lösch)/i.test(lower)) {
    const filtered = next.filter((t) => {
      if (lower.includes("owner") || lower.includes("eigentümer")) {
        return !t.title.toLowerCase().includes("owner");
      }
      if (lower.includes("backup") || lower.includes("ersatz")) {
        return !t.title.toLowerCase().includes("comparable");
      }
      return true;
    });
    if (filtered.length < next.length) {
      return {
        changeSummary: `Removed ${next.length - filtered.length} ticket matching your instruction.`,
        proposedTickets: filtered,
      };
    }
  }

  // Reassign team if asked
  const targetTeam: ArbioTeam | null = lower.includes("guest experience")
    ? "Guest Experience"
    : lower.includes("central ops")
      ? "Central Ops"
      : lower.includes("property management")
        ? "Property Management"
        : lower.includes("guest comm")
          ? "Guest Communication"
          : null;

  if (targetTeam && /(move|assign|verschieb|zuweis)/i.test(lower) && next.length > 0) {
    const idx = next.findIndex((t) =>
      lower.includes("heater") || lower.includes("heiz")
        ? t.title.toLowerCase().includes("heater")
        : lower.includes("tech") || lower.includes("boiler")
          ? t.title.toLowerCase().includes("kowalczyk") || t.title.toLowerCase().includes("boiler")
          : true
    );
    const target = next[idx >= 0 ? idx : 0];
    target.team = targetTeam;
    target.owner = DEFAULT_OWNER_BY_TEAM[targetTeam];
    target.adaptedReason = `Reassigned to ${targetTeam}`;
    return {
      changeSummary: `Reassigned "${target.title}" to ${targetTeam} (${target.owner}).`,
      proposedTickets: next,
    };
  }

  // Otherwise add a new tailored sub-ticket from the operator's prompt
  const inferredTeam: ArbioTeam =
    targetTeam ??
    (/(refund|compensation|voucher|hotel|kulanz|erstattung)/i.test(lower)
      ? "Guest Experience"
      : /(calendar|move|relocat|umzug|block)/i.test(lower)
        ? "Central Ops"
        : /(guest|message|call|update|nachricht)/i.test(lower)
          ? "Guest Communication"
          : "Property Management");

  const inferredTrack: "bridge" | "repair" = /(repair|technician|owner|replace|inspect|reparatur|techniker)/i.test(
    lower
  )
    ? "repair"
    : "bridge";

  const newTicket: ParallelTicket = {
    id: `tkt-refined-${Date.now()}`,
    track: inferredTrack,
    team: inferredTeam,
    owner: DEFAULT_OWNER_BY_TEAM[inferredTeam],
    title: instruction.trim().slice(0, 96),
    detail: `Added per Guest Communication instruction: ${instruction.trim()}`,
    status: "queued",
    dueLabel: "TODAY",
    rule: "Operator refinement",
    adaptedReason: "Proposed by AI refinement",
    guestMilestoneEffect: instruction.trim().slice(0, 72),
  };

  return {
    changeSummary: `Added a new ${inferredTrack.toUpperCase()} sub-ticket for ${inferredTeam} (${DEFAULT_OWNER_BY_TEAM[inferredTeam]}).`,
    proposedTickets: [...next, newTicket],
  };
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
        { error: "Invalid JSON in refine request." },
        { status: 400 }
      );
    }
    const parsed = RequestSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid refine payload." },
        { status: 400 }
      );
    }

    const { instruction, currentTickets, caseSummary, unitName } = parsed.data;
    const learnedLookup = retrieveLearnedMemories({
      unitName,
      messageText: `${caseSummary ?? ""} ${instruction}`,
      onlyApproved: true,
      maxResults: 4,
    });
    const learnedBlock = formatLearnedContextForPrompt(learnedLookup.matched);

    if (isGeminiConfigured()) {
      try {
        const modelId = resolveGeminiModel();
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 14000);
        try {
          const { object } = await generateObject({
            model: google(modelId),
            providerOptions: getFastGeminiProviderOptions(modelId),
            schema: RefineResponseSchema,
            system: [
              "You refine operational sub-ticket drafts for Arbio Guest Communication.",
              "Apply the operator's instruction precisely: add, edit, reassign, or remove tickets as requested while keeping untouched tickets intact.",
              "Allowed teams & on-duty owners: Guest Communication (Lena Hartmann), Property Management (Sophie Wendt), Central Ops (Felix Brandt), Guest Experience (Priya Menon).",
              "Keep all copy in concise, calm English with zero exclamation marks and zero emojis.",
              "Mark modified or newly created tickets with a short `adaptedReason`.",
            ].join("\n"),
            prompt: [
              caseSummary ? `Case context: ${caseSummary}` : "",
              learnedBlock ? `Learned precedents for this unit/building:\n${learnedBlock}` : "",
              `Current tickets:\n${JSON.stringify(currentTickets, null, 2)}`,
              `Operator instruction: ${instruction}`,
            ]
              .filter(Boolean)
              .join("\n\n"),
            temperature: 0.1,
            abortSignal: controller.signal,
          });
          return NextResponse.json(object);
        } finally {
          clearTimeout(timer);
        }
      } catch {
        // Fall through to deterministic refinement
      }
    }

    return NextResponse.json(
      runDeterministicRefine(instruction, currentTickets)
    );
  } catch {
    return NextResponse.json(
      { error: "Could not refine ticket plan." },
      { status: 500 }
    );
  }
}
