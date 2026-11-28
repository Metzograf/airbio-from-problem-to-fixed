/**
 * Helpers that put guest- or client-supplied text into an LLM prompt as data.
 *
 * Import-free on purpose so the node test runner can load it without the
 * "@/" path alias.
 */

/** At most this many transcript messages go into a prompt (the newest ones). */
export const MAX_PROMPT_MESSAGES = 60;
/** At most this many characters per message body. */
export const MAX_PROMPT_MESSAGE_CHARS = 1500;
/** At most this many characters for a sender label. */
export const MAX_SENDER_CHARS = 60;

/**
 * One line of plain text: control characters and newlines become spaces,
 * angle brackets become look-alike characters so the text cannot close or
 * open a prompt delimiter tag, and the result is cut to `maxChars`.
 */
export function toSafeSingleLine(text: string, maxChars: number): string {
  const flat = String(text ?? "")
    .replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ")
    .replace(/</g, "\u2039")
    .replace(/>/g, "\u203a")
    .replace(/\s+/g, " ")
    .trim();
  return flat.length > maxChars ? `${flat.slice(0, maxChars - 1)}\u2026` : flat;
}

/**
 * ISO 8601 date or date-time, e.g. "2026-11-28" or "2026-11-28T09:04:00+01:00".
 * Anything else in a client-supplied `date` field is dropped from the prompt.
 */
const ISO_DATE_TIME =
  /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

export function isIsoDateTime(value: unknown): value is string {
  return typeof value === "string" && ISO_DATE_TIME.test(value.trim());
}

export interface TranscriptInput {
  date: string;
  isIncoming: boolean;
  sentBy?: string | null;
  body: string;
}

/**
 * Formats the newest messages as single lines. `sentBy` is only used for
 * outgoing messages; an incoming message is always labelled as the guest.
 */
export function formatTranscript(
  messages: readonly TranscriptInput[],
  guestLabel: string,
  defaultSender: string
): string {
  return messages
    .slice(-MAX_PROMPT_MESSAGES)
    .map((m) => {
      const who = m.isIncoming
        ? guestLabel
        : m.sentBy
          ? toSafeSingleLine(m.sentBy, MAX_SENDER_CHARS)
          : defaultSender;
      const date = isIsoDateTime(m.date) ? `[${m.date.trim()}] ` : "";
      return `${date}${who}: ${toSafeSingleLine(m.body, MAX_PROMPT_MESSAGE_CHARS)}`;
    })
    .join("\n");
}

/** Wraps untrusted content in an explicit tag pair. */
export function wrapUntrusted(tag: string, content: string): string {
  return `<${tag}>\n${content}\n</${tag}>`;
}
