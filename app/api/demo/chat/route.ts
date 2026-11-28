import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { generateObject } from "ai";
import { google } from "@ai-sdk/google";
import { z } from "zod";
import {
  loadUnitWithInheritance,
  type KnowledgeEntry,
} from "@/lib/data";
import {
  ARBIO_HANDOVER_DE,
  ARBIO_HANDOVER_EN,
  buildArbioAutoReplySystemPrompt,
} from "@/lib/arbio-system-prompt";
import { recordDemoChatTurn } from "@/lib/live-demo-store";
import {
  advanceWizard,
  detectLanguage,
  matchWizardForMessage,
  type WizardLanguage,
} from "@/lib/demo-wizards";

export const runtime = "nodejs";

const RequestSchema = z.object({
  messages: z
    .array(
      z.object({
        id: z.string(),
        role: z.enum(["user", "assistant"]),
        text: z.string(),
        hasImage: z.boolean().optional(),
      })
    )
    .default([]),
  message: z.string().default(""),
  imageDataUrl: z.string().optional(),
  wizardAnswer: z
    .object({
      wizardId: z.string().min(1),
      stepId: z.string().min(1),
      optionId: z.string().min(1),
      answers: z.record(z.string(), z.string()),
      language: z.enum(["en", "de"]),
    })
    .optional(),
});

const GeminiReplySchema = z.object({
  reply: z.string(),
  language: z.enum(["en", "de"]),
  sources: z.array(z.string()),
  handover: z.boolean(),
});

function loadAllAiEligibleKnowledge(): KnowledgeEntry[] {
  const fullPath = path.join(process.cwd(), "data", "knowledge.json");
  const raw = JSON.parse(fs.readFileSync(fullPath, "utf8")) as KnowledgeEntry[];
  return raw.filter((entry) => entry.status === "published" && entry.aiEligible);
}

function isGeminiConfigured(): boolean {
  if (process.env.USE_FIXTURE === "1") return false;
  const key = process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim() ?? "";
  if (!key) return false;
  if (/^your[_-]?|^replace[_-]?|^placeholder/i.test(key)) return false;
  return true;
}

function assessMessageSpecificity(
  message: string,
  history: Array<{ role: "user" | "assistant"; text: string }>
): { confidence: number; directReason: string | null } {
  const lower = message.toLowerCase();
  const priorAssistant = history
    .filter((m) => m.role === "assistant")
    .map((m) => m.text.toLowerCase())
    .join(" ");

  // 1. Safety / urgent emergencies: confidence 1.0 -> never stall with a wizard
  if (/(gas smell|smell gas|gasgeruch|fire|feuer|water leak|wasserleck|flood|injury|verletzt|police|polizei)/i.test(lower)) {
    return { confidence: 1.0, directReason: "safety_emergency" };
  }

  // 2. Heating: if error code (F.28/F.29/F.22/F.75) or reset-failed already stated -> confidence >= 0.90 (skip wizard)
  if (/\bf\.?\s?(28|29|22|75)\b/i.test(lower)) {
    return { confidence: 0.95, directReason: "boiler_code_already_provided" };
  }
  if (
    /(reset|zurückgesetzt|neugestartet|restarted|tried|probiert|versucht|again|wieder|still cold|immer noch kalt|didn't work|did not work|hat nicht geholfen)/i.test(
      lower
    ) &&
    priorAssistant.length > 0
  ) {
    return { confidence: 0.92, directReason: "follow_up_after_attempt" };
  }

  // 3. Wi-Fi: password request or router already restarted -> confidence 0.90 (skip wizard)
  if (/(wifi|wi-fi|wlan)/i.test(lower) && /(password|passwort|fritz|restarted|neugestartet|unplug|ausgesteckt)/i.test(lower)) {
    return { confidence: 0.9, directReason: "wifi_slot_already_filled" };
  }

  // 4. Smart lock: specific symptom already provided (e.g. keypad blinks red 3x + apartment door)
  if (/(door|tür|lock|schloss|keypad|tastenfeld)/i.test(lower) && /(red|rot|battery|batterie|key box|schlüsselbox)/i.test(lower) && /(apartment|wohnung|front|gate|hoftor|eingang)/i.test(lower)) {
    return { confidence: 0.88, directReason: "lock_slots_already_filled" };
  }

  // 5. Vague symptom (e.g. "heating doesn't work", "can't open door") -> medium confidence, wizard helps clarify
  return { confidence: 0.55, directReason: null };
}

function runGroundedFallback(
  message: string,
  language: WizardLanguage,
  hasImage: boolean,
  knowledge: KnowledgeEntry[],
  history: Array<{ role: "user" | "assistant"; text: string }> = []
): { reply: string; sources: string[]; handover: boolean } {
  const lower = message.toLowerCase();
  const priorAssistant = history
    .filter((m) => m.role === "assistant")
    .map((m) => m.text.toLowerCase())
    .join(" ");

  // Direct boiler F.28 / F.29 handling when guest already gave the error code
  if (/\bf\.?\s?(28|29)\b/i.test(lower)) {
    const alreadyReset =
      /(again|wieder|worked for|hat nicht|didn't|did not|tried|probiert|versucht)/i.test(lower) ||
      priorAssistant.includes("reset");
    if (alreadyReset) {
      return {
        reply:
          language === "de"
            ? `Danke für das Ausprobieren. ${ARBIO_HANDOVER_DE}`
            : `Thank you for trying. ${ARBIO_HANDOVER_EN}`,
        sources: ["Gastherme Vaillant ecoTEC: reset and error codes", "What the automatic replies answer"],
        handover: true,
      };
    }
    return {
      reply:
        language === "de"
          ? "Das tut mir leid. Die Therme lässt sich zurücksetzen: Drücken Sie die runde Reset-Taste mit dem Flammensymbol etwa 3 Sekunden lang und warten Sie 2 Minuten. Sagen Sie mir bitte Bescheid, ob sie wieder anspringt."
          : "I am sorry to hear that. The boiler can be reset: press the round reset button with the flame symbol for about 3 seconds and wait 2 minutes. Please let me know if it starts again.",
      sources: ["Gastherme Vaillant ecoTEC: reset and error codes"],
      handover: false,
    };
  }

  // Direct boiler F.22 / F.75 handling (low pressure -> never self-refill, immediate handover)
  if (/\bf\.?\s?(22|75)\b/i.test(lower)) {
    return {
      reply:
        language === "de"
          ? `Danke für den Hinweis. Bei F.22 oder F.75 ist der Wasserdruck zu niedrig — bitte füllen Sie die Therme nicht selbst auf. ${ARBIO_HANDOVER_DE}`
          : `Thank you for letting us know. F.22 or F.75 indicates low water pressure — please do not refill the boiler yourself. ${ARBIO_HANDOVER_EN}`,
      sources: ["Gastherme Vaillant ecoTEC: reset and error codes", "What the automatic replies answer"],
      handover: true,
    };
  }

  // Greeting / empty intro
  if (
    !hasImage &&
    /^(hi|hello|hey|good morning|good afternoon|good evening|hallo|guten tag|guten morgen|servus|moin)[\s.,?]*$/i.test(
      message.trim()
    )
  ) {
    return {
      reply:
        language === "de"
          ? "Hallo. Wobei können wir heute helfen?"
          : "Hello. How can we help you today?",
      sources: ["What the automatic replies answer"],
      handover: false,
    };
  }

  // Sundays & public holidays (Berlin / Vienna)
  if (
    /(sunday|sonntag|holiday|feiertag|supermarket|supermarkt|pharmacy|apotheke|shop|geschäft|späti)/i.test(
      lower
    )
  ) {
    const isVienna = /(vienna|wien|austria|österreich|westbahnhof|praterstern)/i.test(lower);
    if (isVienna) {
      return {
        reply:
          language === "de"
            ? "In Wien haben Supermärkte am Sonntag geschlossen. Geöffnet sind Billa und Spar am Westbahnhof, Hauptbahnhof und Praterstern. Am 8. Dezember (Mariä Empfängnis) haben viele Geschäfte von 10 bis 18 Uhr offen, Supermärkte jedoch meistens geschlossen. Für Apotheken gilt der Notdienst."
            : "In Vienna, supermarkets are closed on Sundays. Billa and Spar at Westbahnhof, Hauptbahnhof, and Praterstern stay open. On 8 December, many shops open from 10 to 18 while supermarkets are mostly closed. Pharmacies operate on emergency duty.",
        sources: ["Wien: Sonntag und Feiertage"],
        handover: false,
      };
    }

    return {
      reply:
        language === "de"
          ? "In Berlin haben Geschäfte an Sonn- und Feiertagen geschlossen. Geöffnet sind Supermärkte am Hauptbahnhof, Ostbahnhof und Bahnhof Friedrichstraße sowie Spätis (meist bis spät). Apotheken öffnen nur als Notdienstapotheke. Kommende Feiertage: 25.12., 26.12., 01.01."
          : "In Berlin, shops are closed on Sundays and public holidays. Open options include supermarkets at Hauptbahnhof, Ostbahnhof, and Friedrichstraße station, plus Spätis (most until late). Only the daily emergency pharmacy (Notdienstapotheke) is open. Upcoming public holidays: 25.12., 26.12., 01.01.",
      sources: ["Berlin: Sundays and public holidays"],
      handover: false,
    };
  }

  // Luggage storage (Berlin / Vienna)
  if (/(luggage|baggage|suitcase|gepäck|koffer|bags & more|locker|schließfach)/i.test(lower)) {
    const isVienna = /(vienna|wien|naschmarkt|westbahnhof)/i.test(lower);
    if (isVienna) {
      return {
        reply:
          language === "de"
            ? "Keines unserer Gebäude in Wien bietet eine Gepäckaufbewahrung. Alternativen sind Schließfächer am Hauptbahnhof (klein 3,50 EUR, groß 5 EUR pro 24h; besetzter Service 6 bis 22 Uhr), Schließfächer am Westbahnhof oder Bounce bzw. Radical Storage nahe Naschmarkt (ca. 6 bis 8 EUR pro Gepäckstück)."
            : "None of our Vienna buildings have luggage storage. Nearest options are lockers at Hauptbahnhof (small 3.50 EUR, large 5 EUR per 24h; staffed service open 6 to 22), lockers at Westbahnhof, or Bounce and Radical Storage near Naschmarkt (about 6 to 8 EUR per bag).",
        sources: ["Luggage storage Vienna"],
        handover: false,
      };
    }

    return {
      reply:
        language === "de"
          ? "Im Gebäude gibt es keine Gepäckaufbewahrung. Die nächsten Möglichkeiten sind Schließfächer am Hauptbahnhof oder der Shop \"Bags & More\" in der Kastanienallee (6 EUR pro Gepäckstück und Tag, geöffnet 9 bis 20 Uhr)."
          : "There is no luggage storage in the building. The nearest options are luggage lockers at Hauptbahnhof or the shop \"Bags & More\" on Kastanienallee (6 EUR per bag per day, open 9 to 20).",
      sources: ["Lindenhof house manual"],
      handover: false,
    };
  }

  // Quiet hours / House rules / Trash / Bike room
  if (/(quiet|ruhezeit|trash|müll|bike|fahrrad|house rules|hausordnung|lift|aufzug)/i.test(lower)) {
    return {
      reply:
        language === "de"
          ? "Ruhezeiten gelten von 22:00 bis 06:00 Uhr sowie an Sonn- und Feiertagen ganztägig. Im Lindenhof befindet sich der Fahrradraum links im Innenhof (tagsüber unverschlossen) und die Mülltonnen rechts im Innenhof."
          : "Quiet hours are 22:00 to 06:00 and all day on Sundays and public holidays. At Lindenhof, the bike room is on the left side of the courtyard (unlocked during the day) and trash separation is on the right side of the courtyard.",
      sources: ["Lindenhof house manual", "Hofgarten Residenz: Hausordnung (Auszug)"],
      handover: false,
    };
  }

  // Pets / Dogs
  if (/(dog|pet|hund|haustier)/i.test(lower)) {
    return {
      reply:
        language === "de"
          ? "Die Haustierregelung hängt vom Gebäude ab: Im Lindenhof sind im gesamten Gebäude keine Haustiere erlaubt. In Hofgarten Top 7 ist 1 Hund erlaubt (Haustiergebühr 40 EUR vor Anreise per Zahlungslink; Napf und Decke liegen im Abstellraum im Flur)."
          : "Pet rules depend on the building: Lindenhof does not allow pets anywhere in the building. In Hofgarten Top 7, 1 dog is allowed for a 40 EUR pet fee paid via payment link before arrival (dog bowl and blanket are in the hallway storage room).",
      sources: ["Lindenhof house manual", "Top 7: dog and baby cot"],
      handover: false,
    };
  }

  // Cleaning issue on arrival
  if (/(not clean|dirty|unclean|nicht sauber|dreckig|schmutzig|reinigung)/i.test(lower)) {
    return {
      reply:
        language === "de"
          ? `Das tut mir leid. ${ARBIO_HANDOVER_DE}`
          : `I am sorry about that. ${ARBIO_HANDOVER_EN}`,
      sources: ["What the automatic replies answer"],
      handover: true,
    };
  }

  // Mould / Dampness
  if (/(mould|mold|schimmel|feucht|damp|asthma)/i.test(lower)) {
    return {
      reply:
        language === "de"
          ? `Danke für Ihren Hinweis. Für gute Luft im Bad öffnen Sie nach dem Duschen bitte für 10 Minuten das Fenster. ${ARBIO_HANDOVER_DE}`
          : `Thank you for letting us know. For good air in the bathroom, please open the window for 10 minutes after showering. ${ARBIO_HANDOVER_EN}`,
      sources: ["What the automatic replies answer"],
      handover: true,
    };
  }

  // Compensation / Refund / Human
  if (/(refund|compensation|erstattung|entschädigung|human|mitarbeiter|manager|call me|anrufen)/i.test(lower)) {
    return {
      reply:
        language === "de"
          ? `Danke für Ihre Nachricht. ${ARBIO_HANDOVER_DE}`
          : `Thank you for your message. ${ARBIO_HANDOVER_EN}`,
      sources: ["What the automatic replies answer"],
      handover: true,
    };
  }

  // Image attached without matching a specific keyword
  if (hasImage) {
    return {
      reply:
        language === "de"
          ? `Danke für das Foto. ${ARBIO_HANDOVER_DE}`
          : `Thank you for the photo. ${ARBIO_HANDOVER_EN}`,
      sources: ["What the automatic replies answer"],
      handover: true,
    };
  }

  // Generic keyword match against published AI-eligible knowledge entries
  const words = lower
    .split(/[^a-zäöüß0-9]+/)
    .filter((w) => w.length >= 4);
  if (words.length > 0) {
    let bestEntry: KnowledgeEntry | null = null;
    let bestScore = 0;
    for (const entry of knowledge) {
      const haystack = `${entry.latestRevision.title} ${entry.latestRevision.bodyMarkdown}`.toLowerCase();
      const score = words.reduce((acc, w) => acc + (haystack.includes(w) ? 1 : 0), 0);
      if (score > bestScore) {
        bestScore = score;
        bestEntry = entry;
      }
    }
    if (bestEntry && bestScore >= 2) {
      const cleanSummary = bestEntry.latestRevision.bodyMarkdown
        .replace(/^#+\s*/gm, "")
        .replace(/\*\*/g, "")
        .trim()
        .slice(0, 360);
      return {
        reply:
          language === "de"
            ? `Hier sind die relevanten Informationen aus unserem Eintrag "${bestEntry.latestRevision.title}": ${cleanSummary}`
            : `Here is the relevant information from our entry "${bestEntry.latestRevision.title}": ${cleanSummary}`,
        sources: [bestEntry.latestRevision.title],
        handover: false,
      };
    }
  }

  return {
    reply: language === "de" ? ARBIO_HANDOVER_DE : ARBIO_HANDOVER_EN,
    sources: ["What the automatic replies answer"],
    handover: true,
  };
}

export async function POST(request: Request) {
  try {
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON in chat request body." },
        { status: 400 }
      );
    }
    const parsed = RequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid chat request payload." },
        { status: 400 }
      );
    }

    const { messages, message, imageDataUrl, wizardAnswer } = parsed.data;
    const trimmedMessage = message.trim();
    const hasImage = Boolean(imageDataUrl && imageDataUrl.startsWith("data:image/"));

    // 1. Handle structured follow-up wizard progression
    if (wizardAnswer) {
      const result = advanceWizard(wizardAnswer);
      recordDemoChatTurn({
        userText: trimmedMessage || wizardAnswer.optionId,
        hasImage,
        assistantReply: result.reply,
        handover: result.handover,
        sources: result.sources,
      });
      return NextResponse.json({
        reply: result.reply,
        language: wizardAnswer.language,
        sources: result.sources,
        handover: result.handover,
        wizard: result.wizard,
        wizardCompletedSummary: result.wizardCompletedSummary,
        provider: "grounded-fallback" as const,
      });
    }

    if (!trimmedMessage && !hasImage) {
      return NextResponse.json(
        { error: "Message or image is required." },
        { status: 400 }
      );
    }

    const detectedLang = detectLanguage(trimmedMessage);

    // 2. Confidence-gated wizard: only ask clarifying wizard questions when
    //    key diagnostic facts are actually missing (confidence < 0.80).
    //    If the guest already provided the decisive fact (e.g. "F.28", failed reset,
    //    emergency), answer directly without asking redundant questions.
    const WIZARD_CONFIDENCE_THRESHOLD = 0.8;
    const specificity = assessMessageSpecificity(trimmedMessage, messages);
    if (trimmedMessage && specificity.confidence < WIZARD_CONFIDENCE_THRESHOLD) {
      const wizardMatch = matchWizardForMessage(trimmedMessage, detectedLang);
      if (wizardMatch) {
        return NextResponse.json({
          reply: wizardMatch.introReply,
          language: detectedLang,
          sources: wizardMatch.sources,
          handover: false,
          wizard: wizardMatch.wizard,
          wizardCompletedSummary: null,
          provider: "grounded-fallback" as const,
        });
      }
    }

    // 3. Load grounded repo data (AI-eligible knowledge + unit context only, matching Arbio's real Auto-reply)
    const knowledge = loadAllAiEligibleKnowledge();
    const sampleUnit = loadUnitWithInheritance();

    // 4. Call Gemini (multimodal text + optional image) when configured
    if (isGeminiConfigured()) {
      try {
        const modelId = process.env.GEMINI_MODEL?.trim() || "gemini-2.5-flash";
        const systemPrompt = buildArbioAutoReplySystemPrompt({
          unit: sampleUnit,
          knowledge,
        });

        const historyLines = messages
          .slice(-8)
          .map((m) => `${m.role === "user" ? "Guest" : "Assistant"}: ${m.text}`)
          .join("\n");

        const userText = [
          historyLines ? `Recent conversation:\n${historyLines}\n` : "",
          `Latest guest message: ${trimmedMessage || "(Image attached without caption)"}`,
        ]
          .filter(Boolean)
          .join("\n");

        const userContent: Array<
          { type: "text"; text: string } | { type: "image"; image: string }
        > = [{ type: "text", text: userText }];

        if (hasImage && imageDataUrl) {
          userContent.push({ type: "image", image: imageDataUrl });
        }

        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 8000);

        try {
          const { object } = await generateObject({
            model: google(modelId),
            schema: GeminiReplySchema,
            system: systemPrompt,
            messages: [{ role: "user", content: userContent }],
            temperature: 0.1,
            abortSignal: controller.signal,
          });

          const cleanReply = object.reply.replace(/!/g, ".");
          const finalSources =
            object.sources.length > 0 ? object.sources : ["HOW_WE_WORK"];
          recordDemoChatTurn({
            userText: trimmedMessage,
            hasImage,
            assistantReply: cleanReply,
            handover: object.handover,
            sources: finalSources,
          });
          return NextResponse.json({
            reply: cleanReply,
            language: object.language,
            sources: finalSources,
            handover: object.handover,
            wizard: null,
            wizardCompletedSummary: null,
            provider: "gemini" as const,
          });
        } finally {
          clearTimeout(timeoutId);
        }
      } catch {
        // Fall through cleanly to deterministic grounded fallback
      }
    }

    // 5. Deterministic bilingual repo-grounded fallback
    const fallback = runGroundedFallback(
      trimmedMessage,
      detectedLang,
      hasImage,
      knowledge,
      messages
    );

    recordDemoChatTurn({
      userText: trimmedMessage,
      hasImage,
      assistantReply: fallback.reply,
      handover: fallback.handover,
      sources: fallback.sources,
    });

    return NextResponse.json({
      reply: fallback.reply,
      language: detectedLang,
      sources: fallback.sources,
      handover: fallback.handover,
      wizard: null,
      wizardCompletedSummary: null,
      provider: "grounded-fallback" as const,
    });
  } catch {
    return NextResponse.json(
      { error: "Unable to process chat request." },
      { status: 500 }
    );
  }
}
