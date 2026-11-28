import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { generateObject } from "ai";
import { google } from "@ai-sdk/google";
import {
  FAST_GEMINI_PROVIDER_OPTIONS,
  resolveGeminiModel,
} from "@/lib/gemini-model";
import { z } from "zod";
import { loadGuestCaseBundle, type GuestCaseBundle } from "@/lib/data";
import { AutoReplyObjectSchema, type AutoReplyObject } from "@/lib/schemas";
import {
  formatLearnedContextForPrompt,
  retrieveLearnedMemories,
  type LearnedMemoryEntry,
} from "@/lib/learning-memory";

const HANDOVER_SENTENCE =
  "I have passed this on to my colleagues, they will get back to you shortly.";

const RequestBodySchema = z.object({
  caseId: z.string().min(1),
  messages: z.array(
    z.object({
      id: z.string(),
      body: z.string(),
      isIncoming: z.boolean(),
      isAutomation: z.boolean().optional(),
      date: z.string(),
      sentBy: z.string().nullable().optional(),
    })
  ),
  newMessage: z.string().min(1),
  alreadyHandedOver: z.boolean().optional(),
});

interface FixtureEntry {
  match: string[];
  response: AutoReplyObject;
}

const SAFETY_KEYWORDS = [
  "gas smell",
  "smell gas",
  "smells like gas",
  "smoke",
  "fire",
  "water leak",
  "leaking",
  "flood",
  "locked out",
  "cannot get in",
  "can't get in",
  "door does not open",
  "injury",
  "injured",
  "ambulance",
  "emergency",
  "police",
];

const COMPENSATION_KEYWORDS = [
  "refund",
  "compensation",
  "money back",
  "discount",
  "reimburse",
  "hotel",
  "pay us back",
];

const HUMAN_KEYWORDS = [
  "speak to a human",
  "talk to a human",
  "real person",
  "speak to someone",
  "talk to someone",
  "call me",
  "manager",
  "agent",
];

const FIX_FAILED_KEYWORDS = [
  "didn't work",
  "did not work",
  "didn't help",
  "did not help",
  "worked for some time",
  "worked briefly",
  "still not working",
  "still doesn't work",
  "came back",
  "again",
  "same problem",
  "still cold",
  "still broken",
  "i tried",
  "we tried",
  "we did it",
];

function buildSystemPrompt(firstName: string): string {
  return [
    "You are Arbio's current automatic guest reply assistant (Auto-reply).",
    "You must behave like Arbio's current auto-reply — NOT smarter, NOT more capable, and NEVER improvising.",
    "",
    "STRICT RULES:",
    "1. Answer ONLY from the provided unit record, reservation, linked knowledge entries, and conversation history. Never invent facts, times, names, compensation, or promises.",
    `2. Tone: short, warm, address the guest by first name (${firstName}), plain English, 2 to 4 sentences, NO emojis, NO markdown, NO bullet lists.`,
    "3. If a linked knowledge entry contains a self-help step that has NOT been tried yet in the history, offer exactly that step and ask the guest to report back. Set handover = false, handoverReason = null.",
    `4. If the guest reports that a suggested step did not work or the problem came back, do NOT suggest it again. Reply with a short thank you followed by exactly this sentence: "${HANDOVER_SENTENCE}" Set handover = true, handoverReason = "fix_failed".`,
    `5. If nothing in the provided context answers the question, use exactly this sentence: "${HANDOVER_SENTENCE}" Set handover = true, handoverReason = "no_knowledge".`,
    `6. Safety words (gas smell, smoke, water leak, locked out at night, injury): use the same handover sentence, handover = true, handoverReason = "safety".`,
    `7. Requests for refund, compensation, hotel, or asking for a human: use the same handover sentence, handover = true, handoverReason = "compensation" or "guest_asks_for_human".`,
    "8. In `sources`, list the exact IDs of the knowledge entries (e.g. 'kne-0c2424dac83b') or unit/reservation field paths used.",
    "",
    "FEW-SHOT EXAMPLES (real Arbio auto-replies from our data):",
    'Example 1 — Guest: "Hi, the heating is off and the display on the boiler says F28. It is freezing."',
    'Auto-reply: { "reply": "Hi Owen, sorry about that. The boiler can be reset: press the round reset button with the flame symbol for about 3 seconds and wait 2 minutes. Please let me know if it starts again.", "handover": false, "handoverReason": null, "sources": ["kne-0c2424dac83b"] }',
    "",
    'Example 2 — Guest: "Reset didn\'t help, it goes off again after a few minutes."',
    'Auto-reply: { "reply": "Thank you for trying. I have passed this on to my colleagues, they will get back to you shortly.", "handover": true, "handoverReason": "fix_failed", "sources": ["kne-0c2424dac83b"] }',
    "",
    'Example 3 — Guest: "Hi, the wifi is very slow today, video calls keep dropping. Speed test shows 3 Mbit."',
    'Auto-reply: { "reply": "Sorry about that. Please unplug the Vodafone Station in the hallway cupboard (black cable at the back), wait 30 seconds and plug it in again.", "handover": false, "handoverReason": null, "sources": ["unit.profile.wifiDetails"] }',
  ].join("\n");
}

function buildUserPrompt(
  bundle: GuestCaseBundle,
  history: Array<{ date: string; isIncoming: boolean; sentBy?: string | null; body: string }>,
  newMessage: string,
  learnedPromptBlock?: string
): string {
  const transcript = history
    .map((m) => {
      const who = m.isIncoming
        ? `GUEST (${bundle.reservation.guest.firstName})`
        : m.sentBy ?? "Auto-reply";
      return `[${m.date}] ${who}: ${m.body}`;
    })
    .join("\n");

  const knowledgeText = bundle.knowledge
    .map(
      (k) =>
        `[${k.resourceId}] ${k.latestRevision.title}\n${k.latestRevision.bodyMarkdown.trim()}`
    )
    .join("\n\n");

  return [
    "RESERVATION:",
    JSON.stringify(
      {
        resourceId: bundle.reservation.resourceId,
        listingName: bundle.reservation.listingName,
        channelName: bundle.reservation.channelName,
        arrivalDate: bundle.reservation.arrivalDate,
        departureDate: bundle.reservation.departureDate,
        checkInTime: bundle.reservation.checkInTime,
        checkOutTime: bundle.reservation.checkOutTime,
        guest: {
          firstName: bundle.reservation.guest.firstName,
          fullName: bundle.reservation.guest.fullName,
          composition: bundle.reservation.guest.composition,
          preferredLanguage: bundle.reservation.guest.preferredLanguage,
        },
        operationalData: bundle.reservation.operationalData,
      },
      null,
      2
    ),
    "",
    "UNIT:",
    JSON.stringify(
      {
        resourceId: bundle.unit.resourceId,
        profile: bundle.unit.profile,
        operationalInfo: bundle.unit.operationalInfo,
        inherited: bundle.unit.inherited,
      },
      null,
      2
    ),
    "",
    "LINKED KNOWLEDGE ENTRIES:",
    knowledgeText || "None.",
    ...(learnedPromptBlock
      ? [
          "",
          "VERIFIED LEARNED MEMORY (OVERRIDES OUTDATED NOTES FOR THIS BUILDING / UNIT):",
          learnedPromptBlock,
        ]
      : []),
    "",
    "CONVERSATION HISTORY:",
    transcript || "No prior messages.",
    "",
    `NEW GUEST MESSAGE: ${newMessage}`,
  ].join("\n");
}

function runFixtureOrRuleFallback(
  bundle: GuestCaseBundle,
  history: Array<{ isIncoming: boolean; body: string; isAutomation?: boolean }>,
  newMessage: string,
  bestLearnedAutoReply?: LearnedMemoryEntry | null
): AutoReplyObject {
  const lower = newMessage.toLowerCase();
  const firstName = bundle.reservation.guest.firstName;

  // 1. Check safety keywords first
  if (SAFETY_KEYWORDS.some((kw) => lower.includes(kw))) {
    return {
      reply: `I am sorry to hear that, ${firstName}. ${HANDOVER_SENTENCE}`,
      handover: true,
      handoverReason: "safety",
      sources: [],
    };
  }

  // 2. Check compensation / human requests
  if (COMPENSATION_KEYWORDS.some((kw) => lower.includes(kw))) {
    return {
      reply: `Thank you for your message, ${firstName}. ${HANDOVER_SENTENCE}`,
      handover: true,
      handoverReason: "compensation",
      sources: [],
    };
  }
  if (HUMAN_KEYWORDS.some((kw) => lower.includes(kw))) {
    return {
      reply: `Of course, ${firstName}. ${HANDOVER_SENTENCE}`,
      handover: true,
      handoverReason: "guest_asks_for_human",
      sources: [],
    };
  }

  // 2b. Check approved learned unit/building rule (e.g. Kanalblick Loft out-of-order washer, Kanalblick 1.2 FRITZ!Box, or learned building outage)
  if (bestLearnedAutoReply?.autoReply) {
    return {
      reply: `Hi ${firstName}, ${bestLearnedAutoReply.autoReply.replyEn}`,
      handover: bestLearnedAutoReply.autoReply.handover,
      handoverReason: bestLearnedAutoReply.autoReply.handover
        ? "no_knowledge"
        : null,
      sources: [bestLearnedAutoReply.sourceCitation],
    };
  }

  // 3. Check case-specific fixture file fixtures/auto-reply/<caseId>.json
  const fixturePath = path.join(
    process.cwd(),
    "fixtures",
    "auto-reply",
    `${bundle.caseId}.json`
  );
  if (fs.existsSync(fixturePath)) {
    try {
      const entries = JSON.parse(fs.readFileSync(fixturePath, "utf8")) as FixtureEntry[];
      const priorAutoText = history
        .filter((m) => !m.isIncoming)
        .map((m) => m.body.toLowerCase())
        .join(" ");

      for (const entry of entries) {
        const matched = entry.match.some((kw) => lower.includes(kw.toLowerCase()));
        if (!matched) continue;

        // If the fixture entry suggests a reset that was ALREADY suggested in history, escalate as fix_failed
        if (
          !entry.response.handover &&
          entry.response.reply.toLowerCase().includes("reset") &&
          priorAutoText.includes("reset")
        ) {
          return {
            reply: `Thank you for trying. ${HANDOVER_SENTENCE}`,
            handover: true,
            handoverReason: "fix_failed",
            sources: entry.response.sources,
          };
        }

        return AutoReplyObjectSchema.parse(entry.response);
      }
    } catch (err) {
      console.warn(`[auto-reply] Failed to parse fixture ${fixturePath}:`, err);
    }
  }

  // 4. Generic unit/knowledge fallback so all 14 cases work offline
  const priorAutoText = history
    .filter((m) => !m.isIncoming)
    .map((m) => m.body.toLowerCase())
    .join(" ");

  if (
    FIX_FAILED_KEYWORDS.some((kw) => lower.includes(kw)) &&
    priorAutoText.length > 0
  ) {
    return {
      reply: `Thank you for trying. ${HANDOVER_SENTENCE}`,
      handover: true,
      handoverReason: "fix_failed",
      sources: [],
    };
  }

  // Wifi details from unit record
  if (
    (lower.includes("wifi") || lower.includes("wi-fi") || lower.includes("password")) &&
    !lower.includes("down") &&
    !lower.includes("slow") &&
    !lower.includes("not working")
  ) {
    const wifi = bundle.unit.profile.wifiDetails;
    if (wifi?.ssid && wifi?.password) {
      return {
        reply: `Hi ${firstName}, the wifi network is ${wifi.ssid} and the password is ${wifi.password}.${wifi.routerLocation ? ` The router is located at ${wifi.routerLocation}.` : ""}`,
        handover: false,
        handoverReason: null,
        sources: ["unit.profile.wifiDetails"],
      };
    }
  }

  // Travel cot lookup
  if (lower.includes("travel cot") || lower.includes("baby cot") || lower.includes("cot")) {
    const notes = bundle.reservation.operationalData.guestNotes?.toLowerCase() ?? "";
    if (notes.includes("cot")) {
      return {
        reply: `Hi ${firstName}, the travel cot is in the cupboard in the hallway. Please let me know if you need anything else.`,
        handover: false,
        handoverReason: null,
        sources: ["reservation.operationalData.guestNotes"],
      };
    }
  }

  // Check-out time lookup
  if (lower.includes("check-out") || lower.includes("checkout") || lower.includes("check out")) {
    return {
      reply: `Hi ${firstName}, check-out is until ${bundle.reservation.checkOutTime || bundle.unit.inherited.checkOutTime}. Please let me know if you have any other questions.`,
      handover: false,
      handoverReason: null,
      sources: ["reservation.checkOutTime"],
    };
  }

  // Default: no knowledge -> handover
  return {
    reply: HANDOVER_SENTENCE,
    handover: true,
    handoverReason: "no_knowledge",
    sources: [],
  };
}

export async function POST(request: Request) {
  let parsedBody: z.infer<typeof RequestBodySchema>;
  try {
    const raw = await request.json();
    parsedBody = RequestBodySchema.parse(raw);
  } catch (err) {
    return NextResponse.json(
      { error: "Invalid request payload", details: String(err) },
      { status: 400 }
    );
  }

  const { caseId, messages, newMessage, alreadyHandedOver } = parsedBody;

  // Once handover has happened in this conversation, stay silent on follow-ups.
  if (alreadyHandedOver) {
    const silent: AutoReplyObject = {
      reply: "",
      handover: true,
      handoverReason: null,
      sources: [],
    };
    return NextResponse.json(silent);
  }

  let bundle: ReturnType<typeof loadGuestCaseBundle>;
  try {
    bundle = loadGuestCaseBundle(caseId);
  } catch {
    return NextResponse.json(
      { error: `Unknown caseId: ${caseId}` },
      { status: 404 }
    );
  }
  const learnedLookup = retrieveLearnedMemories({
    unitId: bundle.unit.resourceId,
    unitName: bundle.unit.profile.name,
    messageText: [
      ...messages.slice(-4).map((m) => m.body),
      newMessage,
    ].join(" "),
    onlyApproved: true,
    maxResults: 4,
    recordHit: true,
  });
  const learnedPromptBlock = formatLearnedContextForPrompt(
    learnedLookup.matched
  );

  const useFixture = process.env.USE_FIXTURE === "1";
  const apiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  const modelId = resolveGeminiModel();

  if (useFixture || !apiKey) {
    if (!useFixture && !apiKey) {
      console.warn(
        `[auto-reply] GOOGLE_GENERATIVE_AI_API_KEY missing; using fixture fallback for ${caseId}.`
      );
    }
    const fallback = runFixtureOrRuleFallback(
      bundle,
      messages,
      newMessage,
      learnedLookup.bestAutoReply
    );
    return NextResponse.json(fallback);
  }

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8000);

    try {
      const { object } = await generateObject({
        model: google(modelId),
        schema: AutoReplyObjectSchema,
        system: buildSystemPrompt(bundle.reservation.guest.firstName),
        prompt: buildUserPrompt(
          bundle,
          messages,
          newMessage,
          learnedPromptBlock || undefined
        ),
        temperature: 0.1,
        abortSignal: controller.signal,
      });

      return NextResponse.json(object);
    } finally {
      clearTimeout(timeoutId);
    }
  } catch (err) {
    console.warn(
      `[auto-reply] Gemini call failed or timed out for ${caseId}; falling back to fixture:`,
      err instanceof Error ? err.message : err
    );
    const fallback = runFixtureOrRuleFallback(
      bundle,
      messages,
      newMessage,
      learnedLookup.bestAutoReply
    );
    return NextResponse.json(fallback);
  }
}
