import type { ArbioTeam, ParallelTicket } from "@/lib/playbooks";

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

  // 1. Internal tickets, internal topics and negations: neutral line only.
  if (
    ticket.internalOnly ||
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
