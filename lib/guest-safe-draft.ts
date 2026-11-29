import type { ArbioTeam, ParallelTicket } from "@/lib/playbooks";

/**
 * Same rule as `isInternalTicket` in lib/playbooks.ts, repeated here so this
 * module keeps type-only imports (it is loaded on its own by tests and bundled
 * into client components).
 */
function isInternal(ticket: ParallelTicket): boolean {
  return (
    ticket.internalOnly === true ||
    ticket.guestVisible === false ||
    ticket.track === "internal" ||
    ticket.track === "comms" ||
    ticket.id === "tkt-repair-owner" ||
    ticket.team === "Guest Experience"
  );
}

/**
 * Turns a department's raw internal reply into a guest-safe DRAFT that Guest
 * Communication reads, edits and approves before anything reaches the guest.
 * Shared by `lib/case-store.ts` and `lib/live-demo-store.ts`.
 *
 * Design: conservative on purpose.
 * - The department's free text is NEVER copied into the draft. The draft is
 *   built only from fixed sentences in this file plus the playbook's own
 *   `ticket.guestMilestoneEffect`. So internal details in the reply (costs,
 *   names, door codes, passwords, job numbers, percentages) cannot leak through
 *   it, because none of the reply's words are reused.
 * - The only value taken from the reply is a time, and only when the reply
 *   contains exactly one HH:MM, exactly one day word, the day sits directly
 *   next to that time ("today 16:00", "16:00 today", "Monday at 08:00"), and
 *   the reply has no negation. Anything else gets "we will share the time once
 *   it is confirmed". A day alone is used only for "part arrives <day>".
 * - Negations (not, no, cannot, cancelled, nicht, kein, abgesagt, still ...)
 *   and internal topics (owner, budget, approval, refund, compensation,
 *   "free", percentages, codes, passwords, wifi, owner surnames) always give
 *   the neutral line, so a reply like "not fixed yet" can never become "fixed".
 * - A visit is called "confirmed" only if the reply says confirmed/booked;
 *   otherwise it is "offered, we are confirming it".
 *
 * Trade-off: drafts are often more generic than the reply, and Guest
 * Communication adds the specifics by editing the draft. That is accepted: a
 * vague draft costs an edit, while a wrong promise costs the guest's trust
 * (HOW_WE_WORK 7, "What often goes wrong": no promises of dates or money).
 * It is a keyword heuristic, not a language model.
 */
export interface GuestSafeDraft {
  draft: string;
  targetStep: number;
  targetTimeWindow?: string;
  /**
   * The reply cancels or moves a time the guest was already told. On approval
   * the store clears that time from the ticket and the guest card, so a
   * withdrawn visit never stays on screen as confirmed.
   */
  retractsWindow?: boolean;
}

/**
 * Cancelled, moved or "not before" wording. Checked only when the ticket
 * already carries a confirmed time for the guest (`windowLabel`).
 */
const RETRACTION_REGEX =
  /\b(cancel\w*|call(?:ed)? off|postpon\w*|reschedul\w*|moved?|not before|can(?:no|')t come|won't come|no longer|abgesagt|absagen|storniert|verschoben|verschieben|nicht vor|kommt nicht|kann nicht kommen|fällt aus|entfällt)\b/i;

/** "Today 16:00" -> "today at 16:00"; anything else as written, lower-cased day. */
function windowPhrase(label: string): string {
  const m = /^(Today|Tomorrow|Mon|Tue|Wed|Thu|Fri|Sat|Sun) ([0-2]\d:[0-5]\d)$/.exec(label.trim());
  if (!m) return label.trim();
  const days: Record<string, string> = {
    Today: "today",
    Tomorrow: "tomorrow",
    Mon: "on Monday",
    Tue: "on Tuesday",
    Wed: "on Wednesday",
    Thu: "on Thursday",
    Fri: "on Friday",
    Sat: "on Saturday",
    Sun: "on Sunday",
  };
  return `${days[m[1]]} at ${m[2]}`;
}

/** Only HH:MM with a colon, so dates like "12.11." are never read as times. */
const TIME_GLOBAL = /\b([01]?\d|2[0-3]):([0-5]\d)\b/g;
const TIME_ONE = /\b([01]?\d|2[0-3]):([0-5]\d)\b/;

/** Day words -> label. Matched as whole words, case-insensitive. */
const DAY_WORDS: Array<[RegExp, string, string]> = [
  [/\b(today|heute|tonight|heute abend|this afternoon|this evening)\b/i, "TODAY", "today"],
  [/\b(tomorrow|morgen)\b/i, "TOMORROW", "tomorrow"],
  [/\b(monday|montag)\b/i, "MON", "on Monday"],
  [/\b(tuesday|dienstag)\b/i, "TUE", "on Tuesday"],
  [/\b(wednesday|mittwoch)\b/i, "WED", "on Wednesday"],
  [/\b(thursday|donnerstag)\b/i, "THU", "on Thursday"],
  [/\b(friday|freitag)\b/i, "FRI", "on Friday"],
  [/\b(saturday|samstag)\b/i, "SAT", "on Saturday"],
  [/\b(sunday|sonntag)\b/i, "SUN", "on Sunday"],
];
const DAY_ALTERNATION =
  "today|heute|tonight|this afternoon|this evening|tomorrow|morgen|monday|montag|tuesday|dienstag|wednesday|mittwoch|thursday|donnerstag|friday|freitag|saturday|samstag|sunday|sonntag";

/**
 * Anything that makes a reply negative, uncertain, partial, conditional or
 * about a defect gives the neutral line: negations, questions ("?"),
 * declined or failed visits, past visits ("was here"), partial or temporary
 * fixes, price quotes ("fixed price"), conditions (pending, if, unless) and
 * defects (broken, defekt, kaputt). Whole words only, so "office" and "offer"
 * do not count as "off".
 */
const NEGATION_REGEX =
  /\?|\b(not|no|none|never|cannot|can't|cant|won't|wont|isn't|doesn't|didn't|wasn't|unable|cancel\w*|still|yet|declined?|refused?|rejected?|failed|fails?|nothing|off|impossible|was here|were here|partly|partial\w*|temporar\w*|price|quote\w*|pending|if|unless|broken|defe[ck]t\w*|kaputt|nicht|kein\w*|nie|abgesagt|storniert|noch|abgelehnt|falls|wenn)\b|n't\b/i;

/**
 * Internal topics that always give the neutral line: owner and approvals,
 * compensation and anything "free", access secrets, and owner names (full and
 * bare surnames) from data/people.json. Plain cost words (EUR, surcharge) are
 * not listed: the reply text is never copied, so they cannot leak, and the
 * usual technician reply ("today 16:00 with surcharge") should still draft.
 */
const INTERNAL_REGEX = new RegExp(
  [
    "owner|eigentümer|budget|approv|consent|invoice|rechnung|out of office|abwesen",
    "\\d\\s*%|percent|prozent",
    "refund|erstatt|compensat|entschädig|discount|rabatt|money back|\\bfree\\b|kostenlos|gratis|no extra cost",
    "\\bcode|password|passwort|key ?box|schlüssel|\\bpin\\b|wifi|wlan",
    "weiß|weiss|reiter|lechner|aksoy|grundbesitz",
  ].join("|"),
  "iu"
);

interface DayMention {
  label: string;
  phrase: string;
}

function dayMentions(text: string): DayMention[] {
  const found: DayMention[] = [];
  for (const [regex, label, phrase] of DAY_WORDS) {
    if (regex.test(text) && !found.some((d) => d.label === label)) {
      found.push({ label, phrase });
    }
  }
  return found;
}

function dayFromWord(word: string): DayMention | undefined {
  for (const [regex, label, phrase] of DAY_WORDS) {
    if (regex.test(word)) return { label, phrase };
  }
  return undefined;
}

/**
 * Returns the one time and its adjacent day, or undefined if the reply is
 * ambiguous (no time, several times, several days, or day not next to time).
 */
export function extractPairedTime(
  text: string
): { day: DayMention; time: string } | undefined {
  const times = [...text.matchAll(TIME_GLOBAL)];
  if (times.length !== 1) return undefined;
  const days = dayMentions(text);
  if (days.length !== 1) return undefined;

  const t = "([01]?\\d|2[0-3]):([0-5]\\d)";
  const dayBefore = new RegExp(
    `\\b(${DAY_ALTERNATION})\\s+(?:at\\s+|um\\s+|from\\s+|ab\\s+)?${t}\\b`,
    "i"
  );
  const dayAfter = new RegExp(`\\b${t}\\s+(?:uhr\\s+)?(${DAY_ALTERNATION})\\b`, "i");

  const before = text.match(dayBefore);
  if (before) {
    const day = dayFromWord(before[1]);
    if (day) return { day, time: `${before[2].padStart(2, "0")}:${before[3]}` };
  }
  const after = text.match(dayAfter);
  if (after) {
    const day = dayFromWord(after[3]);
    if (day) return { day, time: `${after[1].padStart(2, "0")}:${after[2]}` };
  }
  return undefined;
}

const NEUTRAL: GuestSafeDraft = {
  draft:
    "We are still working on this for you. We will update you as soon as the next step is confirmed.",
  targetStep: 2,
  targetTimeWindow: "UPDATED NOW",
};

export function formatGuestSafeDraft(
  // Kept for signature stability with the previous per-store helpers.
  _department: ArbioTeam,
  internalReply: string,
  ticket: ParallelTicket
): GuestSafeDraft {
  const text = internalReply.trim();
  const lower = text.toLowerCase();

  // 0. A time the guest was already told is cancelled or moved: say so,
  //    never leave the old time standing. No new time is taken from the reply.
  const toldWindow = ticket.windowLabel?.trim();
  if (toldWindow && !isInternal(ticket) && text && RETRACTION_REGEX.test(text)) {
    return {
      draft: `The visit we confirmed for ${windowPhrase(toldWindow)} cannot take place as planned. We are arranging a new time and will confirm it with you here. Nobody will enter the apartment without your go-ahead.`,
      targetStep: 2,
      targetTimeWindow: "CONFIRMING TIME",
      retractsWindow: true,
    };
  }

  // 1. Internal tickets, internal topics and negations: neutral line only.
  if (
    isInternal(ticket) ||
    !text ||
    INTERNAL_REGEX.test(text) ||
    NEGATION_REGEX.test(text)
  ) {
    return NEUTRAL;
  }

  const paired = extractPairedTime(text);
  const hasAnyTimeOrDay = TIME_ONE.test(text) || dayMentions(text).length > 0;

  // 2. Resolution: only a plain "fixed" report with no future wording.
  if (
    /\b(resolved|fixed|restored|repaired|works again|working again|is back|back online|erledigt|repariert|funktioniert wieder)\b/.test(
      lower
    ) &&
    !hasAnyTimeOrDay &&
    !/\b(will|should|by|until|soon|expected|bis|wird|soll)\b/.test(lower)
  ) {
    return {
      draft:
        "Our team reports that this is fixed. Please check and let us know whether everything works for you, so we can close your case.",
      targetStep: 3,
      targetTimeWindow: "READY TO CONFIRM",
    };
  }

  // 3. Spare part. A day is used only if it directly follows "arrives" etc.
  if (
    /\b(spare part|new part|part (is )?(needed|missing|ordered|arrives|arriving)|ersatzteil|electrode|elektrode)\b/.test(
      lower
    )
  ) {
    const days = dayMentions(text);
    const arrival = new RegExp(
      `\\b(arrives|arriving|expected|comes|delivered|kommt|ankommt|geliefert)\\s+(?:on\\s+|am\\s+)?(${DAY_ALTERNATION})\\b`,
      "i"
    ).exec(text);
    const day = arrival && days.length === 1 ? dayFromWord(arrival[2]) : undefined;
    return {
      draft: day
        ? `The repair needs a part, which is expected ${day.phrase}. We are working out the next steps for you and will update you here.`
        : "The repair needs a part. We are working out the next steps for you and will update you here.",
      targetStep: 2,
      targetTimeWindow: day ? `PART ${day.label}` : "NEXT STEPS",
    };
  }

  // 4. Technician visit. "Confirmed" only if the reply says so.
  if (
    /\b(technician|techniker|specialist|slot|visit|termin|appointment|kowalczyk|haustechnik|installateur|wagner)\b/.test(
      lower
    )
  ) {
    const confirmed = /\b(confirmed|booked|bestätigt|gebucht)\b/.test(lower);
    if (paired) {
      const when = `${paired.day.phrase} at ${paired.time}`;
      return confirmed
        ? {
            draft: `A technician visit is confirmed ${when}. Nobody will enter the apartment without your go-ahead. Please let us know if this time works for you.`,
            targetStep: 2,
            targetTimeWindow: `${paired.day.label} ${paired.time}`,
          }
        : {
            draft: `A technician has offered a visit ${when}. We are confirming it now and will let you know once it is booked. Nobody will enter the apartment without your go-ahead.`,
            targetStep: 2,
            targetTimeWindow: `${paired.day.label} ${paired.time} · OFFERED`,
          };
    }
    return {
      draft:
        "We are arranging a technician visit and will share the time as soon as it is confirmed. Nobody will enter the apartment without your go-ahead.",
      targetStep: 2,
      targetTimeWindow: "CONFIRMING TIME",
    };
  }

  // 5. Another place to stay: never a hold, a time or a price from here.
  if (
    /\b(backup|move|relocat\w*|another (flat|apartment)|replacement|hotel|availability|umzug)\b/.test(
      lower
    )
  ) {
    return {
      draft:
        "We are checking another place to stay for you. We will offer you one concrete option as soon as it is held for you.",
      targetStep: 2,
      targetTimeWindow: "CHECKING OPTIONS",
    };
  }

  // 6. Delivery: no item or quantity named, the reply may be wrong about them.
  if (/\b(delivered|dropped off|brought|gebracht|geliefert)\b/.test(lower)) {
    return {
      draft:
        "Our local team reports that what was arranged has been brought to your apartment. Please let us know if anything is missing.",
      targetStep: 2,
      targetTimeWindow: "UPDATED NOW",
    };
  }

  // 7. Anything else: the playbook's own milestone text, no reply text.
  return {
    draft: `Update on your stay: ${ticket.guestMilestoneEffect}. We will keep you updated here.`,
    targetStep: 2,
    targetTimeWindow: "UPDATED NOW",
  };
}

// ---------------------------------------------------------------------------
// Output guard for free guest-facing text fields
// ---------------------------------------------------------------------------

/**
 * Staff, partner and owner names from data/people.json (Employee, Technician,
 * Cleaner, cleaning teams, owners). Guests see teams, not people; the one
 * exception is the Guest Communication intro ("this is Lena from the Arbio
 * team"), which comes from the playbooks, not from these free-text fields.
 * Mirrored here (not imported) because this module is bundled into client
 * components; tests/guest-safe-draft.test.mjs checks the list against the data.
 */
export const STAFF_AND_PARTNER_NAMES: readonly string[] = [
  "Lena Hartmann",
  "Tomás Ribeiro",
  "Aylin Demir",
  "Marek Nowak",
  "Jonas Albrecht",
  "Sophie Wendt",
  "Katharina Gruber",
  "Stefan Huber",
  "Priya Menon",
  "Felix Brandt",
  "Nadia Rossi",
  "Haustechnik Kowalczyk",
  "ElektroBlitz Berlin",
  "Installateur Wagner",
  "Schädlingsfrei Wien",
  "CleanCrew Berlin",
  "Olena Shevchenko",
  "Ana Popescu",
  "Sauber & Co Wien",
  "Mirela Kovač",
  "Dario Lukić",
  "Lindenhof Grundbesitz GmbH",
  "Mehmet Aksoy",
  "Sabine Reiter",
  "Herbert Lechner",
];

/**
 * Unit and building names from data/units.json and properties.json. A free
 * guest field never names a flat: an "another flat" offer only comes through
 * an approved team message (HOW_WE_WORK 10.4, 10.5).
 */
export const UNIT_AND_BUILDING_NAMES: readonly string[] = [
  "Lindenhof",
  "Kanalblick",
  "Hofgarten",
  "Stadtbahn",
  "Studio 11",
  "Balcony 21",
  "Garden Flat",
  "Loft 31",
  "Work and Stay",
  "Classic 3",
  "Family 7",
  "Penthouse",
];

const NAME_CHARS = "A-Za-zÀ-ÖØ-öø-ÿĀ-ž";
/** Whole-word match that also works for names with accents (č, ć, ß, á). */
function wordRegex(words: readonly string[]): RegExp {
  const alt = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  return new RegExp(`(^|[^${NAME_CHARS}])(${alt})(?=$|[^${NAME_CHARS}])`, "iu");
}

/** First names and distinctive surnames / brand words from the list above. */
const NAME_WORDS = wordRegex([
  ...STAFF_AND_PARTNER_NAMES.flatMap((n) => n.split(/\s+/)).filter(
    (w) => !["Berlin", "Wien", "GmbH", "&", "Co", "Haustechnik", "Installateur"].includes(w)
  ),
  "Tomas",
  "Weiß",
  "Weiss",
  "Brandl",
]);

/** Surnames checked again with spaces and dots removed ("K o w a l c z y k"). */
const COLLAPSED_SURNAMES = [
  "hartmann", "ribeiro", "nowak", "albrecht", "wendt", "gruber", "menon",
  "brandt", "kowalczyk", "elektroblitz", "wagner", "schädlingsfrei", "cleancrew",
  "shevchenko", "popescu", "kovač", "lukić", "grundbesitz", "aksoy", "lechner",
  "weiß", "weiss", "brandl",
  // Company names written with spaces or a different spelling.
  "electroblitz", "saubercowien", "sauber&co", "schadlingsfrei",
];

/**
 * Joins runs of single letters ("S o p h i e", "K.o.w.a.l") so spaced-out
 * names are matched as whole words. Normal words are left alone, so short
 * first names ("Ana", "Lena") never match inside other words.
 */
function joinSpacedLetters(text: string): string {
  return text.replace(
    /(?<![\p{L}])\p{L}(?:[\s.\-_]+\p{L}(?![\p{L}]))+/gu,
    (run) => run.replace(/[\s.\-_]+/g, "")
  );
}

const UNIT_WORDS = wordRegex(UNIT_AND_BUILDING_NAMES);

/**
 * Promises the data does not support (FIX_BRIEF): a second or extra heater,
 * a 16:00 to 16:30 window, a warm or held flat, a hotel, "no extra cost",
 * paying money back.
 */
const UNSUPPORTED_PROMISES = new RegExp(
  [
    "\\b(second|another|extra|additional|more|2nd|zweite\\w*|weitere\\w*|noch ein\\w*)\\b(\\W+[\\wäöüß-]+){0,3}?\\W+(electric\\s+|portable\\s+)?(heaters?|heizlüfter\\w*|heizgerät\\w*|radiators?|heizkörper\\w*)",
    "\\b(heaters?|heizlüfter)\\s*(no\\.?|nr\\.?|number|#)\\s*\\d",
    "\\bhotel\\w*",
    "no extra cost|ohne (aufpreis|zusatzkosten)",
    "warm (apartment|flat|wohnung)|warme (ersatz)?wohnung",
    "(apartment|flat|wohnung) is (held|ready|reserved)|is held for you",
    "\\breserv\\w*|\\bersatzwohnung\\w*|\\b(steht|stehen|ist) (für (dich|euch|sie) )?bereit\\b",
    "\\b(apartment|flat|wohnung|unit|place|room|zimmer)\\s+(is\\s+|ist\\s+)?(now\\s+|jetzt\\s+)?(ready|available|free|frei|bereit)\\b",
    "pay (you )?back|paid back|money back|reimburs\\w*|zurückzahl\\w*|zurück ?erstatt\\w*",
  ].join("|"),
  "iu"
);

/**
 * Any clock time in free text: HH:MM, HH.MM, 5 pm, 5:30 pm, 17 Uhr, and
 * spelled-out times ("half past five", "noon", "halb sechs").
 */
const ANY_TIME =
  /\b([01]?\d|2[0-3])[:.][0-5]\d\b|\b(1[0-2]|0?[1-9])(\s*[:.]\s*[0-5]\d)?\s*(am|pm|a\.m\.|p\.m\.)(?![a-z])|\b([01]?\d|2[0-3])\s*uhr\b|\b(half past|quarter (past|to)|o'?clock|noon|midday|midnight|mittags?|mitternacht|viertel (nach|vor)|halb (eins|zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn|elf|zwölf))\b/i;

/**
 * Codes and secrets: four or more digits, also with separators ("4 4 7 1",
 * "4-4-7-1#"), any digit next to "#", and letter-digit tokens that look like
 * passwords ("Dachboden-3376", "Neukoelln2020").
 */
const CODE_LIKE =
  /\d(?:[\s./\-–_]*\d){3,}|\d\s*#|#\s*\d|\b[A-Za-zÄÖÜäöüß]{3,}[-_]?\d{2,}\b/;

/** E-mail addresses and money amounts. */
const CONTACT_OR_MONEY =
  /[\w.+-]+@[\w-]+\.[\w.]+|\d+(?:[.,]\d+)?\s*(?:eur|euro|€)|€\s*\d/i;

/**
 * True when a free-text field may be shown to a guest as is. Blocks: staff,
 * partner and owner names (first names too, also spaced out), unit and
 * building names, internal topics (owner, budget, refund, percentages, codes,
 * wifi), any clock time, digit runs and password-like tokens, e-mails and
 * amounts, and promises the data does not support. Deliberately strict: a
 * blocked field falls back to fixed wording ("Work on your request"), which
 * costs nothing, while a leaked code or promise cannot be taken back.
 * Confirmed visit times go through `isConfirmedWindowLabel`, not this check.
 */
export function isGuestSafeFreeText(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  if (INTERNAL_REGEX.test(t)) return false;
  if (NAME_WORDS.test(t)) return false;
  const joined = joinSpacedLetters(t);
  if (joined !== t && (NAME_WORDS.test(joined) || UNIT_WORDS.test(joined))) return false;
  const collapsed = t.toLowerCase().replace(/[\s.\-_]+/g, "");
  if (COLLAPSED_SURNAMES.some((n) => collapsed.includes(n))) return false;
  if (UNIT_WORDS.test(t)) return false;
  if (UNSUPPORTED_PROMISES.test(t)) return false;
  if (ANY_TIME.test(t)) return false;
  if (CODE_LIKE.test(t)) return false;
  if (CONTACT_OR_MONEY.test(t)) return false;
  return true;
}

/**
 * The only time format a guest view shows on a ticket: a confirmed day and
 * HH:MM as produced from an approved draft ("Today 16:00", "Mon 08:00").
 */
export function isConfirmedWindowLabel(text: string): boolean {
  return /^(Today|Tomorrow|Mon|Tue|Wed|Thu|Fri|Sat|Sun) ([01]\d|2[0-3]):[0-5]\d$/.test(text.trim());
}

// ---------------------------------------------------------------------------
// Past times in guest drafts
// ---------------------------------------------------------------------------

/**
 * Rule (FIX2 brief): a guest draft may only contain a clock time when that
 * time is still in the future on the case clock. Live mode passes the real
 * Berlin time (`nowHHMM()` in lib/live-demo-store.ts), predefined mode the
 * simulated case time. A scenario event replayed at night ("a technician can
 * come today at 16:00" at 23:40) must not reach the guest with a time that is
 * already over.
 *
 * Only same-day times are compared. A time next to another day word
 * ("Monday at 08:00", "tomorrow 09:00") counts as future, because the case
 * clock has no date to compare it with.
 */
const SAME_DAY_WORD =
  /(?<![\p{L}])(today|tonight|heute|this (afternoon|evening|morning)|aujourd'hui|ce soir|hoy|esta (tarde|noche)|oggi|stasera)(?![\p{L}])/iu;
// Day words in the five guest languages (drafts written by lib/guest-draft-writer).
const OTHER_DAY_WORD =
  /(?<![\p{L}])(tomorrow|morgen|monday|montag|tuesday|dienstag|wednesday|mittwoch|thursday|donnerstag|friday|freitag|saturday|samstag|sunday|sonntag|mon|tue|wed|thu|fri|sat|sun|demain|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|mañana|lunes|martes|miércoles|jueves|viernes|sábado|domingo|domani|lunedì|martedì|mercoledì|giovedì|venerdì|sabato|domenica)(?![\p{L}])/iu;
function toMinutes(hhmm: string): number | null {
  const m = /^\s*([01]?\d|2[0-3])[:.]([0-5]\d)\s*$/.exec(hhmm);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** True when `hhmm` (same day) is not after `nowHHMM`. Unreadable input counts as not past. */
function isClockTimePast(hhmm: string, nowHHMM: string): boolean {
  const t = toMinutes(hhmm);
  const now = toMinutes(nowHHMM);
  if (t === null || now === null) return false;
  return t <= now;
}

interface FoundTime {
  hhmm: string;
  past: boolean;
}

/**
 * Clock formats read in a draft: "16:00", "16.00" (only with minutes 00, 15,
 * 30 or 45: no month is 00, 15, 30 or 45, so dates like "12.11." are never
 * read as times), "16.30 Uhr",
 * "16 Uhr", "16h" / "16h30", and "4 pm" / "4:30 p.m.".
 */
const DRAFT_TIME_PATTERNS: ReadonlyArray<{ re: RegExp; read: (m: RegExpMatchArray) => string | null }> = [
  {
    re: /\b(1[0-2]|0?[1-9])(?:[:.]([0-5]\d))?\s*(am|pm|a\.m\.|p\.m\.)(?![a-z])/gi,
    read: (m) => {
      let h = Number(m[1]) % 12;
      if (/^p/i.test(m[3])) h += 12;
      return `${String(h).padStart(2, "0")}:${m[2] ?? "00"}`;
    },
  },
  {
    re: /\b([01]?\d|2[0-3])(?::([0-5]\d)|\.(00|15|30|45)(?!\d)|\.([0-5]\d)(?=\s*uhr)|\s*h(\d{2})?\b|(?=\s*uhr\b))/gi,
    read: (m) => `${m[1].padStart(2, "0")}:${m[2] ?? m[3] ?? m[4] ?? m[5] ?? "00"}`,
  },
];

/**
 * A time stated as a fact rather than a promise stays in the draft:
 * - "off since 08:00", "seit 08:00", "was at 08:00" (FACT_BEFORE_RE);
 * - a range ("22:00 to 06:00", "08:00–16:00", "between 16:00 and 16:30")
 *   only when the sentence is clearly a schedule (quiet hours, opening
 *   hours, "runs", "läuft") or has no visit or promise word nearby. "The
 *   technician comes today between 16:00 and 16:30" is a promise.
 * A promised range is past only when its END is past (16:00 to 16:30 is
 * still valid at 16:15). Everything else (can come, will, at, um, by, bis,
 * expected ...) counts as a promise. Cheap keyword checks: when unsure, a
 * time counts as a promise and is taken out.
 */
const FACT_BEFORE_RE = /\b(since|seit|ago|vor|was|were|war|waren)\s+(?:about\s+|around\s+|etwa\s+|ca\.?\s+)?$/i;
const RANGE_JOIN_RE = /^\s*(?:uhr\s*)?(?:to|bis|and|und|–|-)\s*$/i;
const PROMISE_WORD_RE =
  /\b(come|comes|coming|arrive\w*|visit\w*|deliver\w*|bring\w*|ready|will|can|kommt|kommen|komme|vorbei|termin\w*|besuch\w*|ankommen|ankommt|liefer\w*|bereit|technician|techniker)\b/i;
const SCHEDULE_WORD_RE =
  /\b(quiet hours|ruhezeit\w*|open|opens|opening|geöffnet|öffnungszeit\w*|runs|läuft|laufen|check-?in|check-?out)\b/i;

interface RawTime {
  index: number;
  end: number;
  hhmm: string;
  otherDay: boolean;
  factBefore: boolean;
}

/**
 * `windowMode`: for a status window ("TODAY 14:00 TO 16:00") every time is
 * a commitment, so ranges are never facts there.
 */
function timesIn(sentence: string, nowHHMM: string, windowMode = false): FoundTime[] {
  const raw: RawTime[] = [];
  for (const { re, read } of DRAFT_TIME_PATTERNS) {
    for (const m of sentence.matchAll(re)) {
      const index = m.index ?? 0;
      // One position is read once (the am/pm pattern runs first).
      if (raw.some((f) => Math.abs(f.index - index) < 2)) continue;
      const hhmm = read(m);
      if (!hhmm) continue;
      const before = sentence.slice(Math.max(0, index - 30), index);
      // The day word that belongs to this time sits right before or after it.
      const around = sentence.slice(Math.max(0, index - 28), index + m[0].length + 14);
      raw.push({
        index,
        end: index + m[0].length,
        hhmm,
        otherDay: OTHER_DAY_WORD.test(around) && !SAME_DAY_WORD.test(around),
        factBefore: !windowMode && FACT_BEFORE_RE.test(before),
      });
    }
  }
  raw.sort((a, b) => a.index - b.index);

  const rangeIsFact =
    !windowMode && (SCHEDULE_WORD_RE.test(sentence) || !PROMISE_WORD_RE.test(sentence));
  const found: FoundTime[] = [];
  for (let i = 0; i < raw.length; i++) {
    const a = raw[i];
    const b = raw[i + 1];
    if (b && RANGE_JOIN_RE.test(sentence.slice(a.end, b.index))) {
      // A range: a schedule fact, or a promise that is past once its end is past.
      const past =
        !rangeIsFact && !b.otherDay && !b.factBefore && isClockTimePast(b.hhmm, nowHHMM);
      found.push({ hhmm: a.hhmm, past }, { hhmm: b.hhmm, past });
      i++;
      continue;
    }
    found.push({
      hhmm: a.hhmm,
      past: !a.factBefore && !a.otherDay && isClockTimePast(a.hhmm, nowHHMM),
    });
  }
  return found;
}

export interface PastTimeCheck {
  /** The draft with every sentence that holds a past time replaced. */
  text: string;
  /** True when something was replaced. */
  changed: boolean;
  /** The past times that were taken out (HH:MM), for the operator hint. */
  removedTimes: string[];
}

const GREETING_RE = /^((?:hi|hallo|hello|hey|liebe|lieber|dear)\s+[^,.!?]{1,40},\s*)/i;
const GERMAN_HINT_RE = /\b(du|dir|dich|dein\w*|wir|und|ist|nicht|bitte|sobald|heute|morgen|kommt|ein|eine|der|das|uhr)\b/i;

/**
 * Replaces each sentence of a guest draft that holds a past clock time with
 * one neutral sentence ("we will share the time with you as soon as it is
 * confirmed"), keeping a leading greeting. Sentences with future times or
 * no time stay as they are. Sentence-level on purpose: cutting only the time
 * out of "can come today at 16:00" leaves a broken or misleading sentence.
 */
export function stripPastTimes(text: string, nowHHMM: string): PastTimeCheck {
  const source = text ?? "";
  if (!source.trim() || toMinutes(nowHHMM) === null) {
    return { text: source, changed: false, removedTimes: [] };
  }
  const german = GERMAN_HINT_RE.test(source);
  const neutral = german
    ? "wir sagen dir die Uhrzeit, sobald sie bestätigt ist."
    : "we will share the time with you as soon as it is confirmed.";
  const sentences = source.split(/(?<=[.?!])\s+/);
  const removedTimes: string[] = [];
  let neutralUsed = false;
  const out: string[] = [];
  for (const sentence of sentences) {
    const past = timesIn(sentence, nowHHMM).filter((t) => t.past);
    if (past.length === 0) {
      out.push(sentence);
      continue;
    }
    removedTimes.push(...past.map((t) => t.hhmm));
    if (neutralUsed) continue;
    neutralUsed = true;
    const greeting = GREETING_RE.exec(sentence)?.[1] ?? "";
    out.push(greeting ? `${greeting}${neutral}` : neutral.charAt(0).toUpperCase() + neutral.slice(1));
  }
  if (removedTimes.length === 0) return { text: source, changed: false, removedTimes };
  return { text: out.join(" ").trim(), changed: true, removedTimes: [...new Set(removedTimes)] };
}

/**
 * True when a progress or draft time window ("TODAY 16:00 · OFFERED",
 * "16:00 · OFFERED", "TODAY ABOUT 16:00") names a same-day time that is not
 * in the future. A range ("TODAY 14:00 TO 16:00") is past when its end is. Windows for another day ("MON 08:00", "PART MON") are not past.
 */
export function isPastTimeWindow(label: string | undefined, nowHHMM: string): boolean {
  if (!label) return false;
  const times = timesIn(label, nowHHMM, true);
  return times.length > 0 && times.some((t) => t.past);
}
