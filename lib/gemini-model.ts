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
 * Resolves the active Gemini model ID, automatically upgrading retired 1.5/2.0 model IDs
 * to `gemini-3.8-flash` while respecting explicit supported `GEMINI_MODEL` overrides.
 */
export function resolveGeminiModel(): string {
  const configured = process.env.GEMINI_MODEL?.trim();
  if (!configured || RETIRED_GEMINI_MODELS.has(configured.toLowerCase())) {
    return DEFAULT_GEMINI_MODEL;
  }
  return configured;
}

/**
 * Returns model-generation-safe provider options.
 * Gemini 2.5 Flash supports `thinkingBudget: 0`, whereas Gemini 3+ and Pro models
 * reject `thinkingBudget: 0` with HTTP 400 INVALID_ARGUMENT.
 */
export function getFastGeminiProviderOptions(modelId: string) {
  if (/gemini-2\.5-flash/i.test(modelId)) {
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

export const FAST_GEMINI_PROVIDER_OPTIONS =
  getFastGeminiProviderOptions(DEFAULT_GEMINI_MODEL);
