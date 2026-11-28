export type GradiumRegion = "eu" | "us" | "global";

export type GradiumErrorCode =
  | "MISSING_API_KEY"
  | "INVALID_API_KEY"
  | "REGION_MISMATCH"
  | "INVALID_AUDIO"
  | "UNSUPPORTED_AUDIO"
  | "UPSTREAM_ERROR";

export class GradiumClientError extends Error {
  readonly status: number;
  readonly code: GradiumErrorCode;

  constructor(message: string, status: number, code: GradiumErrorCode) {
    super(message);
    this.name = "GradiumClientError";
    this.status = status;
    this.code = code;
  }
}

export interface GradiumTranscribeOptions {
  apiKey: string | undefined;
  audioBytes: Uint8Array;
  contentType?: string;
  language?: string;
  region?: string;
  overrideUrl?: string;
  fetchImpl?: typeof fetch;
}

export interface GradiumTranscribeResult {
  text: string;
  empty: boolean;
  language: string;
}

const SUPPORTED_CONTENT_TYPES = new Set([
  "audio/wav",
  "audio/x-wav",
  "audio/wave",
  "audio/pcm",
  "audio/ogg",
  "audio/opus",
]);

const PLACEHOLDER_KEY_PATTERNS = [
  /^your[_-]?gradium[_-]?api[_-]?key/i,
  /^replace[_-]?me/i,
  /^changeme/i,
  /^placeholder/i,
  /^xxx+$/i,
];

export function isGradiumApiKeyConfigured(apiKey: string | undefined): boolean {
  if (!apiKey) return false;
  const trimmed = apiKey.trim();
  if (trimmed.length === 0) return false;
  return !PLACEHOLDER_KEY_PATTERNS.some((pattern) => pattern.test(trimmed));
}

export function normalizeContentType(contentType: string | undefined): string {
  if (!contentType) return "audio/wav";
  const base = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
  if (base === "audio/x-wav" || base === "audio/wave") {
    return "audio/wav";
  }
  return base;
}

export function isSupportedGradiumContentType(contentType: string | undefined): boolean {
  if (!contentType) return true;
  const base = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
  return SUPPORTED_CONTENT_TYPES.has(base);
}

export function resolveGradiumEndpoint(
  region?: string,
  overrideUrl?: string,
  language: string = "any",
  delayInFrames: number = 12
): string {
  const cleanOverride = overrideUrl?.trim();
  let baseUrl: string;

  if (cleanOverride) {
    baseUrl = cleanOverride;
  } else {
    const cleanRegion = region?.trim().toLowerCase();
    if (cleanRegion === "eu") {
      baseUrl = "https://eu.api.gradium.ai/api/speech/asr";
    } else if (cleanRegion === "us") {
      baseUrl = "https://us.api.gradium.ai/api/speech/asr";
    } else {
      baseUrl = "https://api.gradium.ai/api/speech/asr";
    }
  }

  const url = new URL(baseUrl);
  const safeLanguage = language.trim() || "any";
  url.searchParams.set(
    "json_config",
    JSON.stringify({
      language: safeLanguage,
      delay_in_frames: delayInFrames,
    })
  );
  return url.toString();
}

export function parseGradiumNdjson(ndjsonBody: string): string {
  const lines = ndjsonBody.split(/\r?\n/);
  const segments: string[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      throw new GradiumClientError(
        "Voice transcription returned an unreadable response.",
        502,
        "UPSTREAM_ERROR"
      );
    }

    if (!parsed || typeof parsed !== "object") {
      continue;
    }

    const record = parsed as Record<string, unknown>;
    const type = typeof record.type === "string" ? record.type : "";

    if (type === "error") {
      const msg =
        typeof record.message === "string" && record.message.trim().length > 0
          ? record.message.trim()
          : "Transcription stream failed.";
      if (/api key|unauthorized|revoked|expired|auth/i.test(msg)) {
        throw new GradiumClientError(
          "Voice transcription API key was rejected. Check GRADIUM_API_KEY in .env.local.",
          401,
          "INVALID_API_KEY"
        );
      }
      throw new GradiumClientError(
        `Voice transcription failed: ${msg}`,
        502,
        "UPSTREAM_ERROR"
      );
    }

    if (type === "text" && typeof record.text === "string") {
      const piece = record.text.trim();
      if (piece.length > 0) {
        segments.push(piece);
      }
    }
  }

  return segments.join(" ").replace(/\s+/g, " ").trim();
}

export function parseGradiumErrorBody(
  status: number,
  bodyText: string
): GradiumClientError {
  const trimmed = bodyText.trim();

  if (status === 403 || /region endpoint|data residency/i.test(trimmed)) {
    return new GradiumClientError(
      "Voice transcription region mismatch. Set GRADIUM_REGION to eu or us in .env.local.",
      403,
      "REGION_MISMATCH"
    );
  }

  if (
    status === 401 ||
    /api key|revoked|expired|unauthorized|invalid key/i.test(trimmed)
  ) {
    return new GradiumClientError(
      "Voice transcription API key was rejected. Check GRADIUM_API_KEY in .env.local.",
      401,
      "INVALID_API_KEY"
    );
  }

  if (/unsupported content type/i.test(trimmed)) {
    return new GradiumClientError(
      "Unsupported audio format. Please record audio using the microphone button.",
      400,
      "UNSUPPORTED_AUDIO"
    );
  }

  const serverCodeMatch = trimmed.match(/^error from server (\d+):\s*(.+)$/i);
  if (serverCodeMatch) {
    const upstreamCode = serverCodeMatch[1];
    const reason = serverCodeMatch[2].trim();
    if (upstreamCode === "1008" && /key|auth|revoked|expired/i.test(reason)) {
      return new GradiumClientError(
        "Voice transcription API key was rejected. Check GRADIUM_API_KEY in .env.local.",
        401,
        "INVALID_API_KEY"
      );
    }
    return new GradiumClientError(
      `Voice transcription service rejected the request (${upstreamCode}). Please try again or type your message.`,
      502,
      "UPSTREAM_ERROR"
    );
  }

  return new GradiumClientError(
    "Voice transcription service is temporarily unavailable. Please try again or type your message.",
    502,
    "UPSTREAM_ERROR"
  );
}

export function hasValidWavHeader(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 44) return false;
  return (
    bytes[0] === 0x52 && // R
    bytes[1] === 0x49 && // I
    bytes[2] === 0x46 && // F
    bytes[3] === 0x46 && // F
    bytes[8] === 0x57 && // W
    bytes[9] === 0x41 && // A
    bytes[10] === 0x56 && // V
    bytes[11] === 0x45 // E
  );
}

export async function transcribeWithGradium(
  options: GradiumTranscribeOptions
): Promise<GradiumTranscribeResult> {
  if (!isGradiumApiKeyConfigured(options.apiKey)) {
    throw new GradiumClientError(
      "Voice transcription is not configured. Add GRADIUM_API_KEY to .env.local.",
      503,
      "MISSING_API_KEY"
    );
  }

  if (!isSupportedGradiumContentType(options.contentType)) {
    throw new GradiumClientError(
      "Unsupported audio format. Expected audio/wav, audio/pcm, audio/ogg, or audio/opus.",
      400,
      "UNSUPPORTED_AUDIO"
    );
  }

  const normalizedType = normalizeContentType(options.contentType);
  const minBytes = normalizedType === "audio/wav" ? 44 : 1;
  if (!options.audioBytes || options.audioBytes.byteLength < minBytes) {
    throw new GradiumClientError(
      "Audio recording is empty. Please try speaking again.",
      400,
      "INVALID_AUDIO"
    );
  }

  if (normalizedType === "audio/wav" && !hasValidWavHeader(options.audioBytes)) {
    throw new GradiumClientError(
      "Audio recording is invalid or corrupted. Please try recording again.",
      400,
      "INVALID_AUDIO"
    );
  }

  const language = options.language?.trim() || "any";
  const endpoint = resolveGradiumEndpoint(
    options.region,
    options.overrideUrl,
    language
  );
  const fetchFn = options.fetchImpl ?? globalThis.fetch;

  let response: Response;
  try {
    const bodyBuffer = options.audioBytes.buffer.slice(
      options.audioBytes.byteOffset,
      options.audioBytes.byteOffset + options.audioBytes.byteLength
    ) as ArrayBuffer;

    response = await fetchFn(endpoint, {
      method: "POST",
      headers: {
        "x-api-key": options.apiKey!.trim(),
        "Content-Type": normalizedType,
      },
      body: bodyBuffer,
    });
  } catch {
    throw new GradiumClientError(
      "Could not reach the voice transcription service. You can continue by typing your message.",
      502,
      "UPSTREAM_ERROR"
    );
  }

  const bodyText = await response.text();
  if (!response.ok) {
    throw parseGradiumErrorBody(response.status, bodyText);
  }

  const text = parseGradiumNdjson(bodyText);
  return {
    text,
    empty: text.length === 0,
    language,
  };
}
