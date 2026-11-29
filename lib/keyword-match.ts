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

/** Safety first: any match hands the chat over, before fixtures or the model. */
export const SAFETY_KEYWORDS: readonly string[] = [
  // Gas (EN)
  "gas smell*",
  "smell* gas",
  "smell* of gas",
  "smell* like gas",
  "gas leak*",
  "carbon monoxide",
  // Smoke, fire, electricity (EN). "spark", "sparks", "sparking" are listed
  // one by one because "spark*" would also match "sparkling".
  "smoke",
  "smoky",
  "fire",
  "fires",
  "on fire",
  "burn*",
  "spark",
  "sparks",
  "sparking",
  "electric shock",
  // Water (EN)
  "leak*",
  "flood*",
  "water damage",
  // Access (EN)
  "locked out",
  "cannot get in",
  "can't get in",
  "can not get in",
  "door does not open",
  "door doesn't open",
  // People (EN)
  "injur*",
  "hurt",
  "ambulance",
  "emergency",
  "police",
  // German
  "gasgeruch",
  "riecht nach gas",
  "riecht es nach gas",
  "gas riecht",
  "rauch",
  "raucht",
  "feuer",
  "brennt",
  "funken",
  "stromschlag",
  "wasserschaden",
  "undicht",
  "leck",
  "überschwemm*",
  "ausgesperrt",
  "komme nicht rein",
  "kommen nicht rein",
  "verletzt*",
  "notfall",
  "notarzt",
  "krankenwagen",
  "polizei",
  "tropft von der decke",
  "wasser von der decke",
  "rohrbruch",
  "kohlenmonoxid",
  "eingesperrt",
  // English additions
  "dripping from the ceiling",
  "water from the ceiling",
  // French
  "odeur de gaz",
  "fuite de gaz",
  "fumée",
  "incendie",
  "au feu",
  "fuite d'eau",
  "inondation",
  "inondé*",
  "blessé*",
  "urgence",
  "monoxyde de carbone",
  // Spanish
  "olor a gas",
  "huele a gas",
  "fuga de gas",
  "humo",
  "fuego",
  "incendio",
  "fuga de agua",
  "inundación",
  "inundado",
  "herido*",
  "emergencia",
  // Italian
  "odore di gas",
  "puzza di gas",
  "fuga di gas",
  "fumo",
  "fuoco",
  "perdita d'acqua",
  "perdita di gas",
  "allagat*",
  "ferit*",
  "emergenza",
];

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
export function classifyGuardReason(text: string): GuardReason | null {
  if (containsAnyKeyword(text, SAFETY_KEYWORDS)) return "safety";
  if (containsAnyKeyword(text, GAS_WORDS) && containsAnyKeyword(text, GAS_SMELL_WORDS)) {
    return "safety";
  }
  if (containsAnyKeyword(text, ["gaz"]) && containsAnyKeyword(text, GAZ_ONLY_SMELL_WORDS)) {
    return "safety";
  }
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
export const ACKNOWLEDGEMENT_PHRASES: readonly string[] = [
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
export const MATCH_STOPWORDS: ReadonlySet<string> = new Set([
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
