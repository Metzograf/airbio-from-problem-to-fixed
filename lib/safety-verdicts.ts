/**
 * One safety verdict per guest message (no imports, client-safe).
 *
 * The chat routes assess each guest message once (lib/safety-assessor.ts:
 * deterministic tiers plus, for unclear wording, the model's risk estimate)
 * and register the verdict here. Every later synchronous check of the same
 * text (live store, replanner, playbooks via detectSafetySignal) uses that
 * verdict instead of matching keywords again, so a message the assessment
 * cleared ("Where is the fire extinguisher?") cannot start the emergency
 * plan later, and one it escalated always does.
 *
 * Process memory, like the live store. Unknown messages fall back to the
 * deterministic keyword tiers.
 */
export type SafetyVerdict = "danger" | "urgent" | "access" | "clear";

const GLOBAL_KEY = "__arbioSafetyVerdicts__";
const MAX_ENTRIES = 2000;
/** Shorter texts are not looked up inside longer ones ("help" is in too much). */
const MIN_SUBSTRING_LENGTH = 12;

function store(): Map<string, SafetyVerdict> {
  const g = globalThis as Record<string, unknown>;
  if (!(g[GLOBAL_KEY] instanceof Map)) g[GLOBAL_KEY] = new Map<string, SafetyVerdict>();
  return g[GLOBAL_KEY] as Map<string, SafetyVerdict>;
}

export function normalizeVerdictKey(text: string): string {
  return text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

export function registerSafetyVerdict(message: string, verdict: SafetyVerdict): void {
  const key = normalizeVerdictKey(message);
  if (!key) return;
  const map = store();
  map.delete(key);
  map.set(key, verdict);
  while (map.size > MAX_ENTRIES) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

/** The verdict registered for exactly this message, or null. */
export function safetyVerdictFor(message: string): SafetyVerdict | null {
  return store().get(normalizeVerdictKey(message)) ?? null;
}

/**
 * Registered messages inside `text` (a message itself, or several guest
 * messages joined). Returns their verdicts and the text without them.
 */
export function verdictsInText(text: string): { verdicts: SafetyVerdict[]; rest: string } {
  let rest = normalizeVerdictKey(text);
  const verdicts: SafetyVerdict[] = [];
  const exact = store().get(rest);
  if (exact) return { verdicts: [exact], rest: "" };
  for (const [key, verdict] of store()) {
    if (key.length < MIN_SUBSTRING_LENGTH || !rest.includes(key)) continue;
    verdicts.push(verdict);
    rest = rest.split(key).join(" ");
  }
  return { verdicts, rest };
}

/** Test helper. */
export function clearSafetyVerdicts(): void {
  store().clear();
}
