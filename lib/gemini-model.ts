/**
 * Default model when `GEMINI_MODEL` is unset or names a retired model.
 * `GEMINI_MODEL` always wins otherwise. Keep this in sync with `.env.example`
 * and README.md. Every Gemini call in the app has a deterministic fallback, so
 * an unavailable model degrades to the rule-based paths instead of failing.
 */
export const DEFAULT_GEMINI_MODEL = "gemini-3.8-flash";

const RETIRED_GEMINI_MODELS = new Set([
  "gemini-2.0-flash",
  "models/gemini-2.0-flash",
  "gemini-1.5-flash",
  "models/gemini-1.5-flash",
  "gemini-1.5-pro",
  "models/gemini-1.5-pro",
]);

/**
 * Resolves the active Gemini model ID: `GEMINI_MODEL` when set, except retired
 * 1.5/2.0 IDs, which fall back to `DEFAULT_GEMINI_MODEL`.
 */
export function resolveGeminiModel(): string {
  const configured = process.env.GEMINI_MODEL?.trim();
  if (!configured || RETIRED_GEMINI_MODELS.has(configured.toLowerCase())) {
    return DEFAULT_GEMINI_MODEL;
  }
  return configured;
}

/**
 * Returns provider options that turn off thinking for Flash models.
 *
 * Flash models (2.5 and later, including the default 3.8 Flash) accept
 * `thinkingBudget: 0`. Without it, 3.8 Flash spends several hundred thought
 * tokens per call, which roughly doubles latency and made every structured
 * call in this app run past its timeout. Pro models reject a zero budget with
 * HTTP 400, so they keep their default.
 */
export function getFastGeminiProviderOptions(modelId: string) {
  // Flash-Lite models reject a zero budget and are fast already.
  if (/gemini-(2\.5|[3-9](\.\d+)?)-flash(?!-lite)/i.test(modelId)) {
    return {
      google: {
        thinkingConfig: {
          thinkingBudget: 0,
        },
      },
    } as const;
  }
  return undefined;
}

/**
 * Default model for the safety check of each guest message
 * (lib/safety-assessor.ts): a small, fast model, because the check runs
 * before every reply. `GEMINI_SAFETY_MODEL` overrides it.
 */
export const DEFAULT_GEMINI_SAFETY_MODEL = "gemini-3.5-flash-lite";

export function resolveSafetyModel(): string {
  return process.env.GEMINI_SAFETY_MODEL?.trim() || DEFAULT_GEMINI_SAFETY_MODEL;
}
