import { NextResponse } from "next/server";
import {
  GradiumClientError,
  isGradiumApiKeyConfigured,
  isSupportedGradiumContentType,
  transcribeWithGradium,
} from "@/lib/demo-gradium";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";

export const runtime = "nodejs";

/** Upper bound on one-shot audio uploads (matches stream cap + container overhead). */
const MAX_AUDIO_BYTES = 4 * 1024 * 1024;

export async function POST(request: Request) {
  const rl = checkRateLimit(request, {
    key: "demo-transcribe",
    limit: 30,
    windowMs: 60 * 1000,
  });
  if (!rl.allowed) {
    return rateLimitResponse(rl.retryAfterSeconds);
  }

  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > MAX_AUDIO_BYTES) {
    return NextResponse.json(
      {
        error: "Audio recording is too large. Please keep voice messages under 4 MB.",
        code: "AUDIO_TOO_LARGE",
      },
      { status: 413 }
    );
  }

  const apiKey = process.env.GRADIUM_API_KEY;
  if (!isGradiumApiKeyConfigured(apiKey)) {
    return NextResponse.json(
      {
        error:
          "Voice transcription is not configured. Add GRADIUM_API_KEY to .env.local.",
        code: "MISSING_API_KEY",
      },
      { status: 503 }
    );
  }

  try {
    const incomingContentType = request.headers.get("content-type") ?? "";
    let audioBytes: Uint8Array;
    let audioContentType = "audio/wav";
    let language = "any";

    if (incomingContentType.toLowerCase().includes("multipart/form-data")) {
      const formData = await request.formData();
      const audioEntry = formData.get("audio");
      const langEntry = formData.get("language");

      if (typeof langEntry === "string" && langEntry.trim().length > 0) {
        language = langEntry.trim();
      }

      if (!audioEntry || !(audioEntry instanceof Blob)) {
        return NextResponse.json(
          {
            error: "Missing audio file in request.",
            code: "INVALID_AUDIO",
          },
          { status: 400 }
        );
      }

      if (audioEntry.size > MAX_AUDIO_BYTES) {
        return NextResponse.json(
          {
            error: "Audio recording is too large. Please keep voice messages under 4 MB.",
            code: "AUDIO_TOO_LARGE",
          },
          { status: 413 }
        );
      }

      audioContentType = audioEntry.type || "audio/wav";
      const arrayBuffer = await audioEntry.arrayBuffer();
      audioBytes = new Uint8Array(arrayBuffer);
    } else {
      audioContentType = incomingContentType || "audio/wav";
      const url = new URL(request.url);
      const queryLang = url.searchParams.get("language");
      if (queryLang && queryLang.trim().length > 0) {
        language = queryLang.trim();
      }
      const arrayBuffer = await request.arrayBuffer();
      audioBytes = new Uint8Array(arrayBuffer);
    }

    if (audioBytes.byteLength > MAX_AUDIO_BYTES) {
      return NextResponse.json(
        {
          error: "Audio recording is too large. Please keep voice messages under 4 MB.",
          code: "AUDIO_TOO_LARGE",
        },
        { status: 413 }
      );
    }

    if (!isSupportedGradiumContentType(audioContentType)) {
      return NextResponse.json(
        {
          error:
            "Unsupported audio format. Expected audio/wav, audio/pcm, audio/ogg, or audio/opus.",
          code: "UNSUPPORTED_AUDIO",
        },
        { status: 400 }
      );
    }

    const result = await transcribeWithGradium({
      apiKey,
      audioBytes,
      contentType: audioContentType,
      language,
      region: process.env.GRADIUM_REGION,
      overrideUrl: process.env.GRADIUM_STT_URL,
    });

    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    if (error instanceof GradiumClientError) {
      return NextResponse.json(
        {
          error: error.message,
          code: error.code,
        },
        { status: error.status }
      );
    }

    return NextResponse.json(
      {
        error:
          "Voice transcription failed unexpectedly. You can continue by typing your message.",
        code: "UPSTREAM_ERROR",
      },
      { status: 502 }
    );
  }
}
