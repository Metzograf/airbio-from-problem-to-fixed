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
