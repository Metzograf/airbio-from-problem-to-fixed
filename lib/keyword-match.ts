/**
 * Deterministic keyword checks for guest messages (auto-reply guard).
 *
 * This module has no imports on purpose: the node test runner loads it by
 * transpiling the file on its own, and it cannot resolve "@/" path aliases.
 *
 * Keyword syntax:
 * - Matching is case-insensitive and Unicode-aware.
 * - Every keyword needs a word boundary BEFORE it ("fire" does not match
 *   "campfire").
 * - Without "*", it also needs a word boundary AFTER it ("fire" does not
 *   match "fired", "car" does not match "card").
 * - A trailing "*" on a word allows letter suffixes ("leak*" matches "leaks",
 *   "leaked", "leaking"). "*" may end any word of a phrase ("smell* of gas").
 * - Spaces in a phrase match any run of whitespace.
 */

export type GuardReason = "safety" | "compensation" | "guest_asks_for_human";


/**
 * Gas co-occurrence: the word "gas" (or "gaz") together with a smell or leak
 * word anywhere in the message ("I can smell some gas", "Ich rieche Gas",
 * "Gas-Geruch"). "gas" alone does not trigger: it is also a normal word in
 * Spanish and Italian, and in "gas stove".
 */
export const GAS_WORDS: readonly string[] = ["gas", "gaz"];
/** French "sentir" forms are only paired with "gaz", so English "sent" ("I sent a photo of the gas boiler") does not trigger. */
export const GAZ_ONLY_SMELL_WORDS: readonly string[] = ["sent", "sens", "senti*"];
export const GAS_SMELL_WORDS: readonly string[] = [
  "smell*",
  "odor*",
  "odour*",
  "stink*",
  "stank",
  "leak*",
  "riech*",
  "rieche",
  "geruch*",
  "stinkt",
  "leck*",
  "odeur*",
  "fuite*",
  "olor*",
  "huele*",
  "fuga*",
  "odore*",
  "puzza*",
  "perdit*",
];

export const COMPENSATION_KEYWORDS: readonly string[] = [
  "refund*",
  "compensat*",
  "money back",
  "discount*",
  "reimburs*",
  "hotel",
  "hotels",
  "pay us back",
  "pay me back",
  // French, Spanish, Italian
  "rembours*",
  "dédommag*",
  "reembols*",
  "rimbors*",
  // German
  "erstattung",
  "rückerstattung",
  "erstatten",
  "geld zurück",
  "entschädigung",
  "preisnachlass",
  "rabatt",
];

export const HUMAN_KEYWORDS: readonly string[] = [
  "speak to a human",
  "talk to a human",
  "real person",
  "speak to someone",
  "talk to someone",
  "call me",
  "manager",
  "an agent",
  // German
  "mit einem menschen",
  "echte person",
  "ruf mich an",
  "rufen sie mich an",
];

export const FIX_FAILED_KEYWORDS: readonly string[] = [
  "didn't work",
  "did not work",
  "didn't help",
  "did not help",
  "worked for some time",
  "worked briefly",
  "still not working",
  "still doesn't work",
  "came back",
  "off again",
  "stopped again",
  "cold again",
  "broken again",
  "broke again",
  "happened again",
  "again after",
  "same problem",
  "still cold",
  "still broken",
  "i tried",
  "we tried",
  "we did it",
];

/** Lowercase, NFC, curly apostrophes to straight ones. */
export function normalizeForMatch(text: string): string {
  return text.normalize("NFC").toLowerCase().replace(/[‘’ʼ]/g, "'");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const LEAD = "(?<![\\p{L}\\p{N}])";
const TRAIL = "(?![\\p{L}\\p{N}])";
const regexCache = new Map<string, RegExp>();

/** Builds the regex for one keyword (see the syntax in the module comment). */
export function keywordToRegExp(keyword: string): RegExp {
  const kw = normalizeForMatch(keyword).trim();
  const cached = regexCache.get(kw);
  if (cached) return cached;

  const words = kw.split(/\s+/).map((word) => {
    if (word.endsWith("*")) {
      return `${escapeRegExp(word.slice(0, -1))}\\p{L}*`;
    }
    return escapeRegExp(word);
  });
  const endsWithWildcard = kw.endsWith("*");
  const source = `${LEAD}${words.join("\\s+")}${endsWithWildcard ? "" : TRAIL}`;
  const re = new RegExp(source, "u");
  regexCache.set(kw, re);
  return re;
}

export function containsKeyword(text: string, keyword: string): boolean {
  if (!keyword.trim()) return false;
  return keywordToRegExp(keyword).test(normalizeForMatch(text));
}

export function containsAnyKeyword(text: string, keywords: readonly string[]): boolean {
  const normalized = normalizeForMatch(text);
  return keywords.some((kw) => kw.trim() && keywordToRegExp(kw).test(normalized));
}

/**
 * The deterministic guard that runs before fixtures and before the model:
 * safety first, then compensation, then a request for a human.
 */
// ---------------------------------------------------------------------------
// Safety tiers (deterministic). See lib/safety-assessor.ts for how they are
// combined with the model's risk estimate.
// ---------------------------------------------------------------------------

/**
 * Unambiguous danger: someone may be hurt now or serious damage is happening
 * now. A match is final: 112 first and the HOW_WE_WORK 11 emergency plan,
 * whatever the model says.
 */
export const DANGER_KEYWORDS: readonly string[] = [
  // Gas and carbon monoxide
  "gas smell*", "smell* gas", "smell* of gas", "smell* like gas", "gas leak*",
  "carbon monoxide", "co alarm",
  "gasgeruch", "riecht nach gas", "riecht es nach gas", "gas riecht", "kohlenmonoxid",
  "odeur de gaz", "fuite de gaz", "monoxyde de carbone",
  "olor a gas", "huele a gas", "fuga de gas", "odore di gas", "puzza di gas", "fuga di gas", "perdita di gas",
  // Fire and smoke
  "on fire", "there is a fire", "a fire in", "fire in the", "fire broke out", "flames",
  "smoke coming", "smoke in the", "smoke everywhere", "full of smoke", "there is smoke",
  "burning smell", "smells burnt", "smell of burning",
  "feuer in", "es brennt in", "brennt in der", "brennt im", "flammen", "rauch kommt", "rauch aus", "voller rauch",
  "au feu", "incendie", "il y a de la fumée", "incendio", "sale humo", "esce fumo", "c'è fumo",
  // Electricity
  "spark", "sparks", "sparking", "electric shock", "funken", "stromschlag",
  // Water from above, flooding, burst pipes
  "flooded", "flooding", "burst pipe", "pipe burst", "water from the ceiling", "dripping from the ceiling",
  "pouring from the ceiling", "water is pouring", "water coming through the ceiling",
  "überschwemm*", "rohrbruch", "wasser von der decke", "tropft von der decke",
  "inondation", "inondé*", "inundación", "inundado", "allagat*",
  // Medical
  "unconscious", "not breathing", "can't breathe", "cannot breathe", "can not breathe", "heart attack",
  "seizure", "overdose", "bleeding heavily", "bleeding a lot", "lots of blood", "passed out",
  "bewusstlos", "ohnmächtig", "atmet nicht", "atemnot", "herzinfarkt", "krampfanfall", "blutet stark",
  "inconscient*", "inconsciente", "svenut*", "no respira", "non respira",
  // Violence and crime
  "break in", "breaking in", "broke in", "burglar*", "intruder*", "someone is in the apartment",
  "threatening us", "threatened us", "attacked", "assault*",
  "einbrecher", "einbruch", "eingebrochen", "bedroht", "überfallen", "angegriffen",
  // Structure
  "ceiling collapsed", "ceiling fell", "ceiling came down", "decke eingestürzt", "eingestürzt",
  // Someone locked in (a child, a person who cannot get out)
  "locked inside", "locked in the", "trapped", "stuck in the lift", "stuck in the elevator",
  "eingesperrt", "im aufzug stecken*", "aufzug steckt",
  // Explicit
  "immediate danger", "in danger", "akute gefahr", "in gefahr", "call 112", "called 112",
];

/** Cannot get in (HOW_WE_WORK 6): urgent handover, not the emergency plan. */
export const ACCESS_KEYWORDS: readonly string[] = [
  "locked out", "cannot get in", "can't get in", "can not get in",
  "door does not open", "door doesn't open", "ausgesperrt", "komme nicht rein", "kommen nicht rein",
];

/**
 * Words that often mean danger but also appear in harmless messages ("Where
 * is the fire extinguisher?", "Can I smoke on the balcony?", "The light is
 * still on" = "Licht brennt"). Without the model they count as danger
 * (fail closed); with the model they are weighed in context.
 */
export const POSSIBLE_DANGER_KEYWORDS: readonly string[] = [
  "smoke", "smoky", "fire", "fires", "burn*", "leak*", "water damage", "injur*", "hurt", "ambulance",
  "emergency", "police", "danger*", "unsafe", "alarm", "bleeding", "fell", "collapsed", "fainted", "dizzy", "doctor",
  "rauch", "raucht", "feuer", "brennt", "wasserschaden", "undicht", "leck", "verletzt*", "notfall", "notarzt",
  "krankenwagen", "polizei", "gefahr", "gestürzt", "blutet",
  "fumée", "blessé*", "urgence", "fuite d'eau",
  "humo", "fuego", "herido*", "emergencia", "fuga de agua",
  "fumo", "fuoco", "ferit*", "emergenza", "perdita d'acqua",
];

/**
 * Harmless phrases that contain a safety word: safety equipment, a smoking
 * question, a police station, "no danger". Removed before matching.
 */
const SAFETY_NOISE_PATTERNS: readonly RegExp[] = [
  /\b(smoke|fire)[\s-]+(detectors?|alarms?|extinguishers?|safety|blankets?|exits?|brigade|escape)\b/giu,
  /\brauchmelder\w*|\bfeuerlöscher\w*|\bnotausgang\w*|\bfeuerwehrzufahrt\w*/giu,
  /\b(police|polizei)[\s-]*(station|wache|revier)\b/giu,
  /\b(can|may) (i|we) smoke\b|\bsmoking\b|\bnon[\s-]?smoking\b|\brauchen\b/giu,
  /\bno (immediate )?danger\b|\bnobody is in danger\b|\bkeine (akute )?gefahr\b|\bniemand ist in gefahr\b/giu,
  /\bemergency (number|numbers|contact|contacts|exit|exits)\b|\bnotfall(nummer|kontakt)\w*/giu,
  /\b(es )?brennt (noch |immer noch )?(das )?licht\b|\blicht brennt\b|\bthe light is (still )?on\b/giu,
];

/**
 * "Possible danger" leak words that alone describe a repair (HOW_WE_WORK 7):
 * an AC unit or a dishwasher dripping onto the floor. HOW_WE_WORK 11 names
 * water from the ceiling; that, flooding and burst pipes are in the danger
 * tier, and water near electricity, sockets or gas keeps the leak a
 * possible danger (`SEVERE_WATER_RE`).
 */
export const PLAIN_LEAK_KEYWORDS: readonly string[] = [
  "leak*",
  "undicht",
  "leck",
  "fuite d'eau",
  "fuga de agua",
  "perdita d'acqua",
];
const SEVERE_WATER_RE =
  /(?<![\p{L}\p{N}])(ceiling|decke|plafond|techo|soffitto|flood\p{L}*|überschwemm\p{L}*|inond\p{L}*|burst|rohrbruch|everywhere|überall|partout|socket|steckdose|prise|enchufe|presa|electric\p{L}*|strom\p{L}*|électri\p{L}*|eléctri\p{L}*|elettric\p{L}*|fuse|sicherung|sparks?|funken|gas|gaz)(?![\p{L}\p{N}])/iu;

/**
 * True when the only safety words are plain leak words and nothing points to
 * danger (no ceiling, flood, electricity or gas): a repair, also without the
 * model.
 */
export function isPlainLeakOnly(text: string, matches: readonly string[]): boolean {
  return (
    matches.length > 0 &&
    matches.every((m) => PLAIN_LEAK_KEYWORDS.includes(m)) &&
    !SEVERE_WATER_RE.test(normalizeForMatch(text))
  );
}

export type SafetyTier = "danger" | "access" | "possible";

export interface SafetyTierResult {
  tier: SafetyTier | null;
  /** Keywords that matched, for the team view. */
  matches: string[];
}

function removeSafetyNoise(text: string): string {
  let out = normalizeForMatch(text);
  for (const re of SAFETY_NOISE_PATTERNS) out = out.replace(re, " ");
  return out;
}

/** Deterministic safety tier of one guest message. */
export function classifySafetyTier(text: string): SafetyTierResult {
  if (!text || !text.trim()) return { tier: null, matches: [] };
  const cleaned = removeSafetyNoise(text);
  const hits = (list: readonly string[]) => list.filter((kw) => containsKeyword(cleaned, kw));
  const gas =
    (containsAnyKeyword(cleaned, GAS_WORDS) && containsAnyKeyword(cleaned, GAS_SMELL_WORDS)) ||
    (containsAnyKeyword(cleaned, ["gaz"]) && containsAnyKeyword(cleaned, GAZ_ONLY_SMELL_WORDS));
  const danger = hits(DANGER_KEYWORDS);
  if (gas) danger.push("gas + smell");
  if (danger.length > 0) return { tier: "danger", matches: danger };
  const access = hits(ACCESS_KEYWORDS);
  if (access.length > 0) return { tier: "access", matches: access };
  const possible = hits(POSSIBLE_DANGER_KEYWORDS);
  if (possible.length > 0) return { tier: "possible", matches: possible };
  return { tier: null, matches: [] };
}

/** Compensation or a request for a person, without the safety check. */
export function classifyNonSafetyGuard(text: string): GuardReason | null {
  if (containsAnyKeyword(text, COMPENSATION_KEYWORDS)) return "compensation";
  if (containsAnyKeyword(text, HUMAN_KEYWORDS)) return "guest_asks_for_human";
  return null;
}

/**
 * Keyword-only guard (no model): any safety tier hands the chat over (fail
 * closed). The chat routes use lib/safety-assessor.ts, which weighs the
 * "possible" tier with the model before deciding.
 */
export function classifyGuardReason(text: string): GuardReason | null {
  if (classifySafetyTier(text).tier) return "safety";
  if (containsAnyKeyword(text, COMPENSATION_KEYWORDS)) return "compensation";
  if (containsAnyKeyword(text, HUMAN_KEYWORDS)) return "guest_asks_for_human";
  return null;
}

/**
 * Access codes in reference texts (knowledge entries, chat): digit groups of
 * 3 or more on a line, after the word code, PIN or key box. A 20xx number is
 * treated as a year ("Code November 2026: 1234#") unless it directly follows
 * the keyword ("code 2024") or ends with "#".
 */
export function extractAccessCodes(texts: readonly string[]): string[] {
  const codes = new Set<string>();
  const keyword = /(?<![\p{L}\p{N}])(?:code|codes|pin|key ?box|keybox|schlüsselbox|türcode)(?![\p{L}\p{N}])/iu;
  for (const text of texts) {
    for (const line of String(text ?? "").split("\n")) {
      const hit = keyword.exec(line);
      if (!hit) continue;
      const rest = line.slice(hit.index + hit[0].length);
      for (const m of rest.matchAll(/\d{3,}#?/g)) {
        const token = m[0];
        const before = rest.slice(0, m.index ?? 0);
        const directlyAfterKeyword = /^[\s:=-]*$/.test(before);
        const looksLikeYear = /^20\d\d$/.test(token);
        if (looksLikeYear && !directlyAfterKeyword) continue;
        codes.add(token.replace(/#$/, ""));
      }
    }
  }
  return [...codes];
}

/** True when `text` contains one of `codes` as a whole digit group. */
export function containsAccessCode(text: string, codes: readonly string[]): boolean {
  return codes.some((code) => new RegExp(`(?<!\\d)${code}(?!\\d)`).test(text));
}

/* ------------------------------------------------------------------------ */
/* Acknowledgements ("Thank you, we are waiting")                            */
/* ------------------------------------------------------------------------ */

/** Phrases that only acknowledge or thank (EN and DE). Longest first when matched. */
const ACKNOWLEDGEMENT_PHRASES: readonly string[] = [
  "thank you very much",
  "thank you so much",
  "thanks a lot",
  "thanks so much",
  "many thanks",
  "thank you",
  "thanks",
  "thx",
  "ty",
  "ok",
  "okay",
  "alright",
  "all right",
  "great",
  "perfect",
  "good",
  "fine",
  "cool",
  "noted",
  "got it",
  "understood",
  "sounds good",
  "no problem",
  "cheers",
  "appreciate it",
  "much appreciated",
  "we are waiting",
  "we're waiting",
  "we will wait",
  "we'll wait",
  "i will wait",
  "i'll wait",
  "i am waiting",
  "i'm waiting",
  "we wait",
  "waiting",
  "danke schön",
  "dankeschön",
  "danke sehr",
  "vielen dank",
  "vielen lieben dank",
  "danke",
  "alles klar",
  "super",
  "prima",
  "perfekt",
  "gut",
  "verstanden",
  "in ordnung",
  "wir warten",
  "ich warte",
  "wir warten ab",
  "passt",
];

/** Filler words allowed around an acknowledgement ("ok, thank you for your help"). */
const ACKNOWLEDGEMENT_FILLERS = new Set([
  "and", "so", "we", "i", "you", "for", "the", "your", "help", "all", "that",
  "then", "very", "much", "a", "lot", "oh", "ah", "yes", "yeah", "sure", "now",
  "here", "are", "will", "be", "am", "it", "this", "guys", "team", "again",
  "und", "wir", "ich", "dir", "euch", "für", "die", "deine", "eure", "hilfe",
  "dann", "schon", "sehr", "ja", "gerne", "gern", "mal", "hier", "jetzt", "das",
  "euer", "team", "liebe", "lieben",
]);

/**
 * True when the message only thanks or acknowledges ("Thank you, we are
 * waiting", "ok danke"). A question or any new detail ("Thanks, but it is
 * still cold") makes it false. "still waiting" is a chaser, not an
 * acknowledgement, so "still" is not a filler.
 */
export function isAcknowledgementOnly(text: string): boolean {
  const normalized = normalizeForMatch(text).trim();
  if (!normalized || normalized.length > 80 || normalized.includes("?")) return false;
  let rest = ` ${normalized.replace(/[^\p{L}\p{N}' ]+/gu, " ").replace(/\s+/g, " ")} `;
  let matched = false;
  const phrases = [...ACKNOWLEDGEMENT_PHRASES].sort((a, b) => b.length - a.length);
  for (const phrase of phrases) {
    const re = new RegExp(` ${escapeRegExp(phrase).replace(/ /g, " +")}(?= )`, "gu");
    const next = rest.replace(re, " ");
    if (next !== rest) {
      matched = true;
      rest = next;
    }
  }
  if (!matched) return false;
  return rest
    .split(" ")
    .filter(Boolean)
    .every((word) => ACKNOWLEDGEMENT_FILLERS.has(word));
}

/* ------------------------------------------------------------------------ */
/* Meaningful words for knowledge matching                                   */
/* ------------------------------------------------------------------------ */

/**
 * Words that say nothing about the topic of a guest question. They are left
 * out when a question is matched against knowledge entries, so "Is there a
 * hairdryer in the apartment?" does not match a text because of "there" and
 * "apartment".
 */
const MATCH_STOPWORDS: ReadonlySet<string> = new Set([
  // English
  "there", "here", "where", "what", "which", "when", "whom", "whose", "does",
  "have", "has", "had", "having", "with", "without", "this", "that", "these",
  "those", "from", "your", "yours", "about", "would", "could", "should",
  "please", "thanks", "thank", "also", "need", "want", "like", "know", "tell",
  "some", "many", "much", "more", "most", "very", "just", "only", "still",
  "again", "will", "shall", "they", "them", "their", "then", "than", "into",
  "been", "being", "were", "apartment", "apartments", "flat", "loft", "unit",
  "room", "rooms", "place", "building", "house", "home", "stay", "staying",
  "today", "tonight", "tomorrow", "hello", "dear", "anything", "something",
  "someone", "anyone", "there's", "where's", "what's", "it's", "is", "are",
  "available", "use", "using", "find", "get", "can", "cannot", "any", "our",
  "ours", "inside", "lindenhof", "maybe", "really", "think", "check", "open",
  // German
  "gibt", "haben", "habt", "hast", "bitte", "danke", "eine", "einen", "einem",
  "einer", "eines", "nicht", "auch", "noch", "kann", "können", "koennen",
  "wann", "warum", "welche", "welcher", "welches", "dass", "oder", "und",
  "mein", "meine", "unser", "unsere", "wohnung", "zimmer", "haus", "gebäude",
  "hier", "dort", "diese", "dieser", "dieses", "sind", "wird", "werden", "wäre",
  "wie", "was", "wo", "wer", "heute", "morgen", "hallo", "etwas", "vorhanden",
  "finde", "finden",
]);

/** Lowercased content words of `text` (at least 4 letters, no stopwords, no duplicates). */
export function meaningfulWords(text: string): string[] {
  const words = normalizeForMatch(text)
    .split(/[^\p{L}\p{N}']+/u)
    .map((w) => w.replace(/^'+|'+$/g, ""))
    .filter((w) => w.length >= 4 && !MATCH_STOPWORDS.has(w));
  return [...new Set(words)];
}

/**
 * Keys, key boxes, codes, PINs and passwords (EN and DE). A knowledge
 * sentence with one of these is never quoted to a guest.
 */
export const ACCESS_SENSITIVE_RE =
  /(key ?box|keybox|backup key|spare key|ersatzschlüssel|schlüssel-?box|schlüsselkasten|(?<![\p{L}\p{N}])(keys?|code|codes|pin|pins|passcode)(?![\p{L}\p{N}])|password|passwort|kennwort|zugangscode|türcode)/iu;

/**
 * The one line of the given knowledge texts that clearly answers `question`,
 * cleaned of markdown, or null. A line counts only when its bold label
 * ("**Gate:**") names a content word of the question, or when it contains at
 * least two content words (see meaningfulWords; stopwords never count).
 * Headings and bullet lines are skipped, and a line longer than `maxChars`
 * is never cut: it is skipped, so no truncated excerpt reaches a guest.
 */
export function bestQuotableLine(
  question: string,
  entries: ReadonlyArray<{ title: string; body: string }>,
  maxChars = 280
): { text: string; title: string } | null {
  // Questions about keys, codes or passwords never get a quoted line: the
  // access and wifi paths answer them (HOW_WE_WORK 6.1, 8.1).
  if (ACCESS_SENSITIVE_RE.test(normalizeForMatch(question))) return null;
  const words = meaningfulWords(question);
  if (words.length === 0) return null;
  const hits = (haystack: string) =>
    words.filter((w) => new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(w)}`, "iu").test(haystack))
      .length;

  let best: { text: string; title: string; score: number } | null = null;
  for (const entry of entries) {
    for (const rawLine of entry.body.split("\n")) {
      const trimmed = rawLine.trim();
      if (!trimmed || /^#/.test(trimmed) || /^[-*] /.test(trimmed)) continue;
      const label = trimmed.match(/^\*\*([^*]+)\*\*/)?.[1] ?? "";
      if (ACCESS_SENSITIVE_RE.test(normalizeForMatch(label))) continue;
      // Sentences about keys, key boxes, codes or passwords are cut out
      // (e.g. where the backup key boxes are): an unverified chat never
      // learns where access is kept.
      const cleaned = trimmed.replace(/\*\*/g, "").replace(/\s+/g, " ").trim();
      const text = cleaned
        .split(/(?<=[.?])\s+/)
        .filter((sentence) => !ACCESS_SENSITIVE_RE.test(normalizeForMatch(sentence)))
        .join(" ")
        .trim();
      if (!text || text.length > maxChars) continue;
      if (label && !text.startsWith(label)) continue;
      const labelHit = label ? hits(label) > 0 : false;
      const textHits = hits(text);
      if (!labelHit && textHits < 2) continue;
      const score = textHits + (labelHit ? 1 : 0);
      if (!best || score > best.score) best = { text, title: entry.title, score };
    }
  }
  if (!best) return null;
  const text = /[.?)]$/.test(best.text) ? best.text : `${best.text}.`;
  return { text: text.replace(/!/g, "."), title: best.title };
}
