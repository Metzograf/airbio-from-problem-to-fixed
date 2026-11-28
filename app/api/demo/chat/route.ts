import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { generateObject } from "ai";
import { google } from "@ai-sdk/google";
import { z } from "zod";
import {
  loadReservation,
  loadUnitWithInheritance,
  type KnowledgeEntry,
  type ResolvedUnit,
} from "@/lib/data";
import {
  ARBIO_HANDOVER_DE,
  ARBIO_HANDOVER_EN,
  buildArbioAutoReplySystemPrompt,
  buildInternalNameRules,
  buildSecretMatchers,
  containsInternalDetail,
  findAccessSecretsInText,
  selectUnitScopedKnowledge,
  type InternalNameRule,
  type PeopleRecordLike,
} from "@/lib/arbio-system-prompt";
import { getLiveCase, recordDemoChatTurn } from "@/lib/live-demo-store";
import {
  advanceWizard,
  detectLanguage,
  getWizardOptionLabel,
  matchWizardForMessage,
  type WizardLanguage,
} from "@/lib/demo-wizards";

export const runtime = "nodejs";

/**
 * Upper bound for an attached image, measured on the base64 data URL string.
 * The /demo client downscales photos to max 1600 px JPEG at quality 0.82,
 * which lands well below 1.5 MB of data URL in practice. 4 MB of base64
 * (about 3 MB of image bytes) leaves room for detailed photos, stays far
 * below Gemini's ~20 MB inline request limit, and keeps the whole request
 * under Vercel's 4.5 MB body limit. Larger images are rejected with 413 (not
 * silently dropped), so the guest knows the photo was not seen.
 */
const MAX_IMAGE_DATA_URL_CHARS = 4 * 1024 * 1024;
/**
 * Whole request body cap: image limit plus room for text and history. Stays
 * below the 4.5 MB request body limit of Vercel serverless functions.
 */
const MAX_REQUEST_BODY_BYTES = MAX_IMAGE_DATA_URL_CHARS + 256 * 1024;
const IMAGE_DATA_URL_PATTERN = /^data:image\/(jpeg|png|webp);base64,/;

const RequestSchema = z.object({
  messages: z
    .array(
      z.object({
        id: z.string(),
        role: z.enum(["user", "assistant", "team"]),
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

type ChatHistoryItem = { role: "user" | "assistant" | "team"; text: string };

const GeminiReplySchema = z.object({
  reply: z.string(),
  language: z.enum(["en", "de"]),
  sources: z.array(z.string()),
  handover: z.boolean(),
});

const SRC_AUTO_REPLY = "What the automatic replies answer";
const SRC_EMERGENCY = "Lindenhof house rules: fireSafetyInstructions (Emergency)";

function readDataFile<T>(fileName: string): T {
  const fullPath = path.join(process.cwd(), "data", fileName);
  return JSON.parse(fs.readFileSync(fullPath, "utf8")) as T;
}

function loadAllAiEligibleKnowledge(): KnowledgeEntry[] {
  const raw = readDataFile<KnowledgeEntry[]>("knowledge.json");
  return raw.filter((entry) => entry.status === "published" && entry.aiEligible);
}

function collectDefaultCodes(node: unknown, out: Set<string>): void {
  if (Array.isArray(node)) {
    for (const item of node) collectDefaultCodes(item, out);
    return;
  }
  if (node && typeof node === "object") {
    for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
      if (key === "defaultCode" && typeof value === "string" && value.trim()) {
        out.add(value.trim());
      } else {
        collectDefaultCodes(value, out);
      }
    }
  }
}

function collectStrings(node: unknown, out: string[]): void {
  if (typeof node === "string") {
    out.push(node);
  } else if (Array.isArray(node)) {
    for (const item of node) collectStrings(item, out);
  } else if (node && typeof node === "object") {
    for (const value of Object.values(node as Record<string, unknown>)) {
      collectStrings(value, out);
    }
  }
}

let cachedAccessSecrets: string[] | null = null;

/**
 * Access secrets found in data/, used as a last-line output guard (a guest
 * reply or source list that contains one is never sent):
 * - structured fields: smart lock access codes, every lock `defaultCode`,
 *   unit wifi passwords;
 * - free text: every string value of every data/*.json file (unit and
 *   property notes, knowledge entries, conversation messages with personal,
 *   key box and pickup codes, emails, situations) is scanned with
 *   `findAccessSecretsInText`.
 * Free-text detection is line based (see the limits noted in
 * lib/arbio-system-prompt.ts), so a code written without the word "code",
 * "PIN", "password", "key box" or "wifi" on the same line is not collected.
 */
function loadAccessSecrets(): string[] {
  if (cachedAccessSecrets) return cachedAccessSecrets;
  const secrets = new Set<string>();
  try {
    const locks = readDataFile<{ accessCodes?: Array<{ code?: string }> }>(
      "smart_locks.json"
    );
    for (const c of locks.accessCodes ?? []) {
      if (c.code?.trim()) secrets.add(c.code.trim());
    }
    const units = readDataFile<
      Array<{ profile?: { wifiDetails?: { password?: string | null } } }>
    >("units.json");
    for (const u of units) {
      const pw = u.profile?.wifiDetails?.password?.trim();
      if (pw) secrets.add(pw);
    }
    const dataDir = path.join(process.cwd(), "data");
    for (const file of fs.readdirSync(dataDir)) {
      if (!file.endsWith(".json")) continue;
      const parsed = readDataFile<unknown>(file);
      collectDefaultCodes(parsed, secrets);
      const strings: string[] = [];
      collectStrings(parsed, strings);
      for (const text of strings) {
        for (const found of findAccessSecretsInText(text)) secrets.add(found);
      }
    }
  } catch {
    // If data cannot be read the guard is empty; replies are still built
    // only from redacted, unit-scoped context.
  }
  cachedAccessSecrets = [...secrets].filter((s) => s.length >= 4);
  return cachedAccessSecrets;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

let cachedSecretPatterns: RegExp[] | null = null;

function secretPatterns(): RegExp[] {
  if (!cachedSecretPatterns) cachedSecretPatterns = buildSecretMatchers(loadAccessSecrets());
  return cachedSecretPatterns;
}

function containsAccessSecret(text: string): boolean {
  return secretPatterns().some((pattern) => pattern.test(text));
}

function safeAccessHandover(language: WizardLanguage): {
  reply: string;
  sources: string[];
  handover: boolean;
} {
  return {
    reply:
      language === "de"
        ? `Ich teile in diesem Chat keine Codes oder Passwörter. ${ARBIO_HANDOVER_DE}`
        : `I do not share codes or passwords in this chat. ${ARBIO_HANDOVER_EN}`,
    sources: ["HOW_WE_WORK 6.1", SRC_AUTO_REPLY],
    handover: true,
  };
}

let cachedNameRules: InternalNameRule[] | null = null;

/**
 * Rules for names that must never reach a guest: staff, cleaners,
 * technician and cleaning companies and owners from data/people.json, plus
 * internal team names, "HV <Name>", honorific + name and phone numbers.
 */
function internalNameRules(): InternalNameRule[] {
  if (cachedNameRules) return cachedNameRules;
  cachedNameRules = buildInternalNameRules(loadPeople());
  return cachedNameRules;
}

function loadPeople(): PeopleRecordLike[] {
  try {
    return readDataFile<PeopleRecordLike[]>("people.json");
  } catch {
    return [];
  }
}

/** Internal operations markers that only make sense inside Arbio. */
const INTERNAL_MARKERS = /(NOT by us|we have no key)/i;

/** A knowledge entry may be quoted verbatim to a guest only if it holds no secret and no internal detail. */
function isVerbatimGuestSafe(entry: KnowledgeEntry): boolean {
  const body = `${entry.latestRevision.title}\n${entry.latestRevision.bodyMarkdown}`;
  if (findAccessSecretsInText(body).length > 0) return false;
  if (containsAccessSecret(body)) return false;
  if (INTERNAL_MARKERS.test(body)) return false;
  return !containsInternalDetail(body, internalNameRules());
}

function isGeminiConfigured(): boolean {
  if (process.env.USE_FIXTURE === "1") return false;
  const key = process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim() ?? "";
  if (!key) return false;
  if (/^your[_-]?|^replace[_-]?|^placeholder/i.test(key)) return false;
  return true;
}

function priorBotText(history: ChatHistoryItem[]): string {
  return history
    .filter((m) => m.role !== "user")
    .map((m) => m.text.toLowerCase())
    .join(" ");
}

function assessMessageSpecificity(
  message: string,
  history: ChatHistoryItem[]
): { confidence: number; directReason: string | null } {
  const lower = message.toLowerCase();
  const priorAssistant = priorBotText(history);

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
  unit: ResolvedUnit,
  knowledge: KnowledgeEntry[],
  history: ChatHistoryItem[] = []
): { reply: string; sources: string[]; handover: boolean } {
  const lower = message.toLowerCase();
  const priorAssistant = priorBotText(history);
  const de = language === "de";

  // Safety first: danger signals always point to 112 and hand over (HOW_WE_WORK 11.1).
  if (
    /(gas smell|smell gas|smells of gas|gasgeruch|riecht nach gas|fire|feuer|brennt|smoke|rauch(?!melder)|water leak|wasserleck|flood|überschwemmung|injury|injured|verletzt|police|polizei|danger|gefahr)/i.test(
      lower
    )
  ) {
    return {
      reply: de
        ? `Wenn jemand in Gefahr ist, ruf bitte sofort die 112 an. ${ARBIO_HANDOVER_DE}`
        : `If anyone is in danger, please call 112 now. ${ARBIO_HANDOVER_EN}`,
      sources: ["HOW_WE_WORK 11.1", SRC_EMERGENCY, SRC_AUTO_REPLY],
      handover: true,
    };
  }

  // Direct boiler F.28 / F.29 handling when guest already gave the error code
  if (/\bf\.?\s?(28|29)\b/i.test(lower)) {
    const alreadyReset =
      /(again|wieder|worked for|hat nicht|didn't|did not|tried|probiert|versucht)/i.test(lower) ||
      priorAssistant.includes("reset");
    if (alreadyReset) {
      return {
        reply: de
          ? `Danke, dass du es ausprobiert hast. ${ARBIO_HANDOVER_DE}`
          : `Thank you for trying. ${ARBIO_HANDOVER_EN}`,
        sources: ["Gastherme Vaillant ecoTEC: reset and error codes", SRC_AUTO_REPLY],
        handover: true,
      };
    }
    return {
      reply: de
        ? "Das tut mir leid. Die Therme lässt sich zurücksetzen: Drück die runde Reset-Taste mit dem Flammensymbol etwa 3 Sekunden lang und warte 2 Minuten. Sag mir bitte Bescheid, ob sie wieder anspringt."
        : "I am sorry to hear that. The boiler can be reset: press the round reset button with the flame symbol for about 3 seconds and wait 2 minutes. Please let me know if it starts again.",
      sources: ["Gastherme Vaillant ecoTEC: reset and error codes"],
      handover: false,
    };
  }

  // Direct boiler F.22 / F.75 handling (low pressure -> never self-refill, immediate handover)
  if (/\bf\.?\s?(22|75)\b/i.test(lower)) {
    return {
      reply: de
        ? `Danke für den Hinweis. Bei F.22 oder F.75 ist der Wasserdruck zu niedrig. Bitte fülle die Therme nicht selbst auf. ${ARBIO_HANDOVER_DE}`
        : `Thank you for letting us know. F.22 or F.75 means the water pressure is too low. Please do not refill the boiler yourself. ${ARBIO_HANDOVER_EN}`,
      sources: ["Gastherme Vaillant ecoTEC: reset and error codes", SRC_AUTO_REPLY],
      handover: true,
    };
  }

  // Self-help step already suggested and it did not help -> hand over, no second workaround.
  if (
    /(reset|thermostat|router|restart|neu ?gestartet)/i.test(priorAssistant) &&
    /(didn't work|did not work|doesn't work|does not work|not working|still|again|hat nicht geholfen|geht immer noch nicht|immer noch|wieder)/i.test(
      lower
    )
  ) {
    return {
      reply: de
        ? `Danke für die Rückmeldung. ${ARBIO_HANDOVER_DE}`
        : `Thank you for trying. ${ARBIO_HANDOVER_EN}`,
      sources: ["HOW_WE_WORK 7.1", SRC_AUTO_REPLY],
      handover: true,
    };
  }

  // Door / access problems and code requests: never disclose codes to an
  // unverified chat; the team opens remotely or gives the backup code
  // after checking the booking (HOW_WE_WORK 6.1, 6.2).
  const asksForCode =
    /\b(code|pin|passcode|zugangscode|türcode)\b/i.test(lower) &&
    /(door|tür|tuer|gate|tor\b|hoftor|key ?box|keybox|schlüssel|lock|schloss|entrance|eingang|building|haus)/i.test(
      lower
    );
  if (
    asksForCode ||
    /(key ?box|keybox|schlüsselbox|locked out|ausgesperrt|can'?t get in|cannot get in|komme nicht rein|kommen nicht rein|door (won'?t|does not|doesn'?t) open|tür geht nicht auf|tuer geht nicht auf|\bkeypad\b|tastenfeld|smart lock|türschloss)/i.test(
      lower
    )
  ) {
    return {
      reply: de
        ? `Das tut mir leid. Aus Sicherheitsgründen teile ich in diesem Chat keine Tür- oder Schlüsselbox-Codes. ${ARBIO_HANDOVER_DE}`
        : `I am sorry you cannot get in. For your safety, I do not share door or key box codes in this chat. ${ARBIO_HANDOVER_EN}`,
      sources: ["HOW_WE_WORK 6.1", "HOW_WE_WORK 6.2", SRC_AUTO_REPLY],
      handover: true,
    };
  }

  // Wifi: give the network name only, never the password (HOW_WE_WORK 8.1:
  // the team re-sends name and password).
  if (/(wifi|wi-fi|wlan|internet|router)/i.test(lower)) {
    const ssid = unit.profile.wifiDetails.ssid;
    if (/(password|passwort|kennwort|login|zugangsdaten|credentials)/i.test(lower)) {
      return {
        reply: de
          ? `Das WLAN heißt „${ssid}“. Aus Sicherheitsgründen teile ich in diesem Chat keine Passwörter. ${ARBIO_HANDOVER_DE}`
          : `The wifi network is "${ssid}". For your safety, I do not share passwords in this chat. ${ARBIO_HANDOVER_EN}`,
        sources: ["Lindenhof Loft 31 unit data: wifiDetails", "HOW_WE_WORK 8.1"],
        handover: true,
      };
    }
    return {
      reply: de
        ? `Danke für die Rückmeldung. ${ARBIO_HANDOVER_DE}`
        : `Thank you for checking. ${ARBIO_HANDOVER_EN}`,
      sources: ["HOW_WE_WORK 8.3", "HOW_WE_WORK 8.4", SRC_AUTO_REPLY],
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
      reply: de ? "Hallo. Wobei können wir dir helfen?" : "Hello. How can we help you today?",
      sources: [SRC_AUTO_REPLY],
      handover: false,
    };
  }

  // Sundays & public holidays (Berlin; the guest's unit is in Berlin)
  if (
    /(sunday|sonntag|holiday|feiertag|supermarket|supermarkt|pharmacy|apotheke|shop|geschäft|späti)/i.test(
      lower
    )
  ) {
    return {
      reply: de
        ? "In Berlin haben Geschäfte an Sonn- und Feiertagen geschlossen. Geöffnet sind Supermärkte am Hauptbahnhof, Ostbahnhof und Bahnhof Friedrichstraße sowie Spätis (meist bis spät). Apotheken öffnen nur als Notdienstapotheke. Kommende Feiertage: 25.12., 26.12., 01.01."
        : "In Berlin, shops are closed on Sundays and public holidays. Open options include supermarkets at Hauptbahnhof, Ostbahnhof, and Friedrichstraße station, plus Spätis (most until late). Only the daily emergency pharmacy (Notdienstapotheke) is open. Upcoming public holidays: 25.12., 26.12., 01.01.",
      sources: ["Berlin: Sundays and public holidays"],
      handover: false,
    };
  }

  // Luggage storage (Lindenhof)
  if (/(luggage|baggage|suitcase|gepäck|koffer|bags & more|locker|schließfach)/i.test(lower)) {
    return {
      reply: de
        ? "Im Gebäude gibt es keine Gepäckaufbewahrung. Die nächsten Möglichkeiten sind Schließfächer am Hauptbahnhof oder der Shop \"Bags & More\" in der Kastanienallee (6 EUR pro Gepäckstück und Tag, geöffnet 9 bis 20 Uhr)."
        : "There is no luggage storage in the building. The nearest options are luggage lockers at Hauptbahnhof or the shop \"Bags & More\" on Kastanienallee (6 EUR per bag per day, open 9 to 20).",
      sources: ["Lindenhof house manual"],
      handover: false,
    };
  }

  // Quiet hours / House rules / Trash / Bike room (Lindenhof house manual)
  if (/(quiet|ruhezeit|trash|müll|bike|fahrrad|house rules|hausordnung)/i.test(lower)) {
    return {
      reply: de
        ? "Ruhezeiten gelten von 22:00 bis 06:00 Uhr und sonntags. Der Fahrradraum ist links im Innenhof (tagsüber offen), die Mülltonnen stehen rechts im Innenhof."
        : "Quiet hours are 22:00 to 06:00 and on Sundays. The bike room is on the left side of the courtyard (unlocked during the day), and the bins are on the right side of the courtyard.",
      sources: ["Lindenhof house manual"],
      handover: false,
    };
  }

  // Pets / Dogs (Lindenhof house manual)
  if (/(dog|pet|hund|haustier)/i.test(lower)) {
    return {
      reply: de
        ? "Im gesamten Lindenhof sind keine Haustiere erlaubt."
        : "Pets are not allowed anywhere in the Lindenhof building.",
      sources: ["Lindenhof house manual"],
      handover: false,
    };
  }

  // Cleaning issue on arrival
  if (/(not clean|dirty|unclean|nicht sauber|dreckig|schmutzig|reinigung)/i.test(lower)) {
    return {
      reply: de ? `Das tut mir leid. ${ARBIO_HANDOVER_DE}` : `I am sorry about that. ${ARBIO_HANDOVER_EN}`,
      sources: [SRC_AUTO_REPLY],
      handover: true,
    };
  }

  // Mould / Dampness (no Loft 31 self-help step in the data -> hand over)
  if (/(mould|mold|schimmel|feucht|damp|asthma)/i.test(lower)) {
    return {
      reply: de
        ? `Danke für deinen Hinweis. ${ARBIO_HANDOVER_DE}`
        : `Thank you for letting us know. ${ARBIO_HANDOVER_EN}`,
      sources: [SRC_AUTO_REPLY],
      handover: true,
    };
  }

  // Compensation / Refund / Human
  if (/(refund|compensation|erstattung|entschädigung|human|mitarbeiter|manager|call me|anrufen)/i.test(lower)) {
    return {
      reply: de
        ? `Danke für deine Nachricht. ${ARBIO_HANDOVER_DE}`
        : `Thank you for your message. ${ARBIO_HANDOVER_EN}`,
      sources: [SRC_AUTO_REPLY],
      handover: true,
    };
  }

  // Image attached without matching a specific keyword
  if (hasImage) {
    return {
      reply: de ? `Danke für das Foto. ${ARBIO_HANDOVER_DE}` : `Thank you for the photo. ${ARBIO_HANDOVER_EN}`,
      sources: [SRC_AUTO_REPLY],
      handover: true,
    };
  }

  // Generic keyword match, limited to this unit's knowledge entries that
  // contain no access secret and no internal name, so they can be quoted.
  // English only: the entries are written in English, and pasting a
  // truncated English entry into a German reply reads badly, so German
  // guests get the short handover instead.
  const words = lower.split(/[^a-zäöüß0-9]+/).filter((w) => w.length >= 4);
  if (!de && words.length > 0) {
    let bestEntry: KnowledgeEntry | null = null;
    let bestScore = 0;
    for (const entry of selectUnitScopedKnowledge(unit, knowledge)) {
      if (!isVerbatimGuestSafe(entry)) continue;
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
        reply: de
          ? `Hier sind die passenden Infos aus unserem Eintrag "${bestEntry.latestRevision.title}": ${cleanSummary}`
          : `Here is the relevant information from our entry "${bestEntry.latestRevision.title}": ${cleanSummary}`,
        sources: [bestEntry.latestRevision.title],
        handover: false,
      };
    }
  }

  return {
    reply: de ? ARBIO_HANDOVER_DE : ARBIO_HANDOVER_EN,
    sources: [SRC_AUTO_REPLY],
    handover: true,
  };
}

/** Never let an access secret leave the server, whatever produced the reply. */
/**
 * Last-line output guard for every guest reply (wizard, Gemini, fallback):
 * - an access secret in the reply or in a source → "no codes" handover;
 * - a phone number or internal name (staff, technician, owner, team,
 *   building management) in the reply or a source → plain handover.
 */
function guardReply(
  result: { reply: string; sources: string[]; handover: boolean },
  language: WizardLanguage
): { reply: string; sources: string[]; handover: boolean } {
  const checked = [result.reply, ...result.sources];
  if (checked.some((text) => containsAccessSecret(text))) {
    return safeAccessHandover(language);
  }
  const rules = internalNameRules();
  if (checked.some((text) => containsInternalDetail(text, rules))) {
    return {
      reply: language === "de" ? ARBIO_HANDOVER_DE : ARBIO_HANDOVER_EN,
      sources: [SRC_AUTO_REPLY],
      handover: true,
    };
  }
  return result;
}

const HOW_WE_WORK_SOURCE = /^HOW_WE_WORK (?:[1-9]|1[01])(?:\.\d{1,2})?(?: \(What often goes wrong\))?$/;

/**
 * Keeps only sources the guest chat can stand behind: titles of the unit's
 * own knowledge entries, HOW_WE_WORK sections 1 to 11, the auto-reply entry,
 * and labelled data fields of the guest's unit / property. Anything else the
 * model returns is dropped (an empty list stays empty).
 */
function filterModelSources(
  sources: string[],
  unit: ResolvedUnit,
  knowledge: KnowledgeEntry[]
): string[] {
  const titles = new Set(
    selectUnitScopedKnowledge(unit, knowledge).map((k) => k.latestRevision.title)
  );
  const fieldLabel = new RegExp(
    `^(?:${escapeRegExp(unit.inherited.propertyName)}|${escapeRegExp(unit.profile.name)}) (?:unit data|check-in step|house rules|access info): .+`
  );
  return [...new Set(sources.map((s) => s.trim()))].filter(
    (s) =>
      titles.has(s) ||
      s === SRC_AUTO_REPLY ||
      HOW_WE_WORK_SOURCE.test(s) ||
      fieldLabel.test(s)
  );
}

/**
 * The client sends the whole history, so roles are not trusted. A line marked
 * assistant or team is kept as such only if the live store (written by this
 * server) holds a message with the same role that contains this text;
 * anything else is treated as guest text.
 */
function verifyHistory(history: ChatHistoryItem[]): ChatHistoryItem[] {
  let stored: Array<{ role: string; text: string }> = [];
  try {
    stored = getLiveCase()?.messages ?? [];
  } catch {
    stored = [];
  }
  return history.map((item) => {
    if (item.role === "user") return item;
    const text = item.text.trim();
    const verified =
      text.length > 0 &&
      stored.some((m) => m.role === item.role && m.text.includes(text));
    return verified ? item : { role: "user" as const, text: item.text };
  });
}

export async function POST(request: Request) {
  try {
    const contentLength = Number(request.headers.get("content-length") ?? "0");
    if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BODY_BYTES) {
      return NextResponse.json(
        { error: "The attached photo is too large. Please send a smaller photo.", code: "IMAGE_TOO_LARGE" },
        { status: 413 }
      );
    }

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

    const { message, imageDataUrl, wizardAnswer } = parsed.data;
    const messages = verifyHistory(parsed.data.messages);
    const trimmedMessage = message.trim();

    if (imageDataUrl && imageDataUrl.length > MAX_IMAGE_DATA_URL_CHARS) {
      return NextResponse.json(
        { error: "The attached photo is too large. Please send a smaller photo.", code: "IMAGE_TOO_LARGE" },
        { status: 413 }
      );
    }
    const hasImage = Boolean(imageDataUrl && IMAGE_DATA_URL_PATTERN.test(imageDataUrl));

    // 1. Handle structured follow-up wizard progression
    if (wizardAnswer) {
      const result = advanceWizard(wizardAnswer);
      const guarded = guardReply(result, wizardAnswer.language);
      const optionLabel = getWizardOptionLabel(
        wizardAnswer.wizardId,
        wizardAnswer.stepId,
        wizardAnswer.optionId,
        wizardAnswer.language
      );
      recordDemoChatTurn({
        userText: optionLabel || trimmedMessage || "(Wizard selection)",
        hasImage,
        assistantReply: guarded.reply,
        handover: guarded.handover,
        sources: guarded.sources,
      });
      return NextResponse.json({
        reply: guarded.reply,
        language: wizardAnswer.language,
        sources: guarded.sources,
        handover: guarded.handover,
        wizard: guarded === result ? result.wizard : null,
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
        // Log the opening turn so the first guest message shows up in /company.
        // Locked out and building emergencies notify the team right away
        // (HOW_WE_WORK 6.1, 11.3); the wizard still runs as self-help.
        const openingHandover = wizardMatch.handover ?? false;
        recordDemoChatTurn({
          userText: trimmedMessage,
          hasImage,
          assistantReply: `${wizardMatch.introReply} ${wizardMatch.wizard.question}`,
          handover: openingHandover,
          sources: wizardMatch.sources,
        });
        return NextResponse.json({
          reply: wizardMatch.introReply,
          language: detectedLang,
          sources: wizardMatch.sources,
          handover: openingHandover,
          wizard: wizardMatch.wizard,
          wizardCompletedSummary: null,
          provider: "grounded-fallback" as const,
        });
      }
    }

    // 3. Load grounded repo data. The /demo guest is always bound to the S01
    //    reservation (Lindenhof Loft 31); knowledge is scoped to that unit.
    const knowledge = loadAllAiEligibleKnowledge();
    const sampleUnit = loadUnitWithInheritance();

    // 4. Call Gemini (multimodal text + optional image) when configured
    if (isGeminiConfigured()) {
      try {
        const modelId = process.env.GEMINI_MODEL?.trim() || "gemini-2.5-flash";
        let checkInTime: string | null = null;
        try {
          checkInTime = loadReservation().checkInTime || null;
        } catch {
          checkInTime = null;
        }
        const systemPrompt = buildArbioAutoReplySystemPrompt({
          unit: sampleUnit,
          knowledge,
          checkInTime,
          people: loadPeople(),
        });

        // History is untrusted data: roles were verified against the live
        // store above, and delimiter look-alikes are neutralised.
        const neutralise = (text: string) =>
          text.replace(/<\/?conversation>/gi, "").replace(/\s*\n\s*/g, " ");
        const historyLines = messages
          .slice(-8)
          .map(
            (m) =>
              `${m.role === "user" ? "Guest" : m.role === "team" ? "Arbio team (verified)" : "Assistant (verified)"}: ${neutralise(m.text)}`
          )
          .join("\n");

        const userText = [
          "<conversation>",
          historyLines,
          `Guest (latest message): ${neutralise(trimmedMessage) || "(Image attached without caption)"}`,
          "</conversation>",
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

          const answerLang: WizardLanguage = object.language;
          // Empty sources stay empty: no pseudo-source is invented.
          const guarded = guardReply(
            {
              reply: object.reply.replace(/!/g, "."),
              sources: filterModelSources(object.sources, sampleUnit, knowledge),
              handover: object.handover,
            },
            answerLang
          );
          recordDemoChatTurn({
            userText: trimmedMessage,
            hasImage,
            assistantReply: guarded.reply,
            handover: guarded.handover,
            sources: guarded.sources,
          });
          return NextResponse.json({
            reply: guarded.reply,
            language: answerLang,
            sources: guarded.sources,
            handover: guarded.handover,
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
    const fallback = guardReply(
      runGroundedFallback(
        trimmedMessage,
        detectedLang,
        hasImage,
        sampleUnit,
        knowledge,
        messages
      ),
      detectedLang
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
