import crypto from "node:crypto";
import { NextResponse } from "next/server";
import {
  GradiumClientError,
  isGradiumApiKeyConfigured,
  parseGradiumErrorBody,
  resolveGradiumEndpoint,
} from "@/lib/demo-gradium";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/*
 * Live voice transcription for /guest: start -> chunk* -> finish | cancel.
 *
 * Env: GRADIUM_API_KEY (required, 503 MISSING_API_KEY without it),
 * GRADIUM_REGION ("eu" | "us", optional), GRADIUM_STT_URL (optional
 * override). See .env.example.
 *
 * Serverless limitation: the upstream duplex stream and its transcript live
 * in this process's memory (globalThis map below). It works on a single
 * long-lived Node process (next dev / next start). On serverless hosting
 * (e.g. Vercel functions) each request may hit a different instance, so a
 * chunk or finish can answer 404 "Streaming session expired or not found".
 * The client then falls back to the one-shot POST /api/demo/transcribe.
 * Streams are pruned after 90 s and capped at MAX_CONCURRENT_STREAMS.
 */

/** "any" or a two-letter language code; anything else falls back to "any". */
const LANGUAGE_PATTERN = /^(?:any|[a-z]{2})$/;
/** Stream ids are generated below as "stt-" + 12 hex characters. */
const STREAM_ID_PATTERN = /^stt-[0-9a-f]{12}$/;

interface LiveSttSession {
  id: string;
  createdAt: number;
  bytesReceived: number;
  controller: ReadableStreamDefaultController<Uint8Array>;
  abortController: AbortController;
  segments: string[];
  upstreamError: GradiumClientError | null;
  closed: boolean;
  readerPromise: Promise<void>;
}

const GLOBAL_STT_STREAMS_KEY = "__arbioGradiumLiveStreams__";
const MAX_CONCURRENT_STREAMS = 24;
const MAX_STREAM_PCM_BYTES = 3 * 1024 * 1024; // ~65s of 24kHz PCM16 mono audio

function getStreamMap(): Map<string, LiveSttSession> {
  const g = globalThis as Record<string, unknown>;
  if (!g[GLOBAL_STT_STREAMS_KEY]) {
    g[GLOBAL_STT_STREAMS_KEY] = new Map<string, LiveSttSession>();
  }
  return g[GLOBAL_STT_STREAMS_KEY] as Map<string, LiveSttSession>;
}

function closeSessionSafely(
  map: Map<string, LiveSttSession>,
  id: string,
  session: LiveSttSession
): void {
  session.closed = true;
  map.delete(id);
  try {
    session.controller.close();
  } catch {
    // ignore if already closed
  }
  try {
    session.abortController.abort();
  } catch {
    // ignore abort error
  }
}

function pruneStaleStreams(map: Map<string, LiveSttSession>): void {
  const now = Date.now();
  for (const [id, session] of map.entries()) {
    if (now - session.createdAt > 90_000) {
      closeSessionSafely(map, id, session);
    }
  }
}

function formatTranscript(segments: string[]): string {
  return segments.join(" ").replace(/\s+/g, " ").trim();
}

export async function POST(request: Request) {
  try {
    return await handleStreamAction(request);
  } catch (err) {
    console.error(
      "[transcribe/stream] Unexpected error:",
      err instanceof Error ? err.message : err
    );
    return NextResponse.json(
      { error: "Voice transcription failed. Please try again.", code: "UPSTREAM_ERROR" },
      { status: 500 }
    );
  }
}

async function handleStreamAction(request: Request): Promise<Response> {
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

  const url = new URL(request.url);
  const action = url.searchParams.get("action") || "chunk";
  const streamId = url.searchParams.get("streamId") || "";
  const map = getStreamMap();
  pruneStaleStreams(map);

  // 1. START: Warm up persistent duplex PCM stream to Gradium while user starts speaking
  if (action === "start") {
    if (map.size >= MAX_CONCURRENT_STREAMS) {
      return NextResponse.json(
        { error: "Too many concurrent voice streams. Please try again shortly.", code: "RATE_LIMITED" },
        { status: 429 }
      );
    }
    const requestedLanguage = url.searchParams.get("language")?.trim().toLowerCase() || "any";
    const language = LANGUAGE_PATTERN.test(requestedLanguage) ? requestedLanguage : "any";
    const id = `stt-${crypto.randomBytes(6).toString("hex")}`;
    const abortController = new AbortController();

    let streamController!: ReadableStreamDefaultController<Uint8Array>;
    const bodyStream = new ReadableStream<Uint8Array>({
      start(c) {
        streamController = c;
      },
    });

    const endpoint = resolveGradiumEndpoint(
      process.env.GRADIUM_REGION,
      process.env.GRADIUM_STT_URL,
      language,
      12
    );

    const session: LiveSttSession = {
      id,
      createdAt: Date.now(),
      bytesReceived: 0,
      controller: streamController,
      abortController,
      segments: [],
      upstreamError: null,
      closed: false,
      readerPromise: Promise.resolve(),
    };

    session.readerPromise = (async () => {
      try {
        const res = await fetch(endpoint, {
          method: "POST",
          headers: {
            "x-api-key": apiKey!.trim(),
            "Content-Type": "audio/pcm",
          },
          body: bodyStream,
          signal: abortController.signal,
          // @ts-expect-error Node.js Undici requires duplex: "half" for streaming request bodies
          duplex: "half",
        });

        if (!res.ok) {
          const errText = await res.text();
          session.upstreamError = parseGradiumErrorBody(res.status, errText);
          return;
        }

        if (!res.body) return;
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let lineBuffer = "";

        const processLine = (rawLine: string) => {
          const trimmed = rawLine.trim();
          if (!trimmed) return;
          try {
            const parsed = JSON.parse(trimmed) as Record<string, unknown>;
            if (parsed.type === "error") {
              const msg =
                typeof parsed.message === "string"
                  ? parsed.message
                  : "Transcription stream failed.";
              session.upstreamError = new GradiumClientError(
                `Voice transcription failed: ${msg}`,
                502,
                "UPSTREAM_ERROR"
              );
            } else if (
              parsed.type === "text" &&
              typeof parsed.text === "string"
            ) {
              const piece = parsed.text.trim();
              if (piece) {
                session.segments.push(piece);
              }
            }
          } catch {
            // ignore partial/malformed frame
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          lineBuffer += decoder.decode(value, { stream: true });
          const parts = lineBuffer.split(/\r?\n/);
          lineBuffer = parts.pop() ?? "";
          for (const line of parts) {
            processLine(line);
          }
        }
        if (lineBuffer.trim()) {
          processLine(lineBuffer);
        }
      } catch (err) {
        if (!abortController.signal.aborted) {
          session.upstreamError =
            err instanceof GradiumClientError
              ? err
              : new GradiumClientError(
                  "Could not reach the voice transcription stream.",
                  502,
                  "UPSTREAM_ERROR"
                );
        }
      }
    })();

    map.set(id, session);
    setTimeout(() => {
      if (map.get(id) === session) {
        closeSessionSafely(map, id, session);
      }
    }, 90_000).unref?.();
    return NextResponse.json({ streamId: id }, { status: 200 });
  }

  const session = STREAM_ID_PATTERN.test(streamId) ? map.get(streamId) : undefined;
  if (!session) {
    return NextResponse.json(
      { error: "Streaming session expired or not found.", code: "UPSTREAM_ERROR" },
      { status: 404 }
    );
  }

  // 2. CANCEL: Abort upstream immediately
  if (action === "cancel") {
    session.closed = true;
    map.delete(streamId);
    try {
      session.abortController.abort();
    } catch {
      // ignore
    }
    return NextResponse.json({ cancelled: true }, { status: 200 });
  }

  // 3. CHUNK: Enqueue live 24kHz PCM16 bytes and return partial transcript immediately
  if (action === "chunk") {
    if (session.upstreamError) {
      map.delete(streamId);
      return NextResponse.json(
        { error: session.upstreamError.message, code: session.upstreamError.code },
        { status: session.upstreamError.status }
      );
    }
    const declaredLength = Number(request.headers.get("content-length") || "0");
    if (
      Number.isFinite(declaredLength) &&
      declaredLength > 0 &&
      session.bytesReceived + declaredLength > MAX_STREAM_PCM_BYTES
    ) {
      closeSessionSafely(map, streamId, session);
      return NextResponse.json(
        { error: "Voice recording exceeded maximum stream size.", code: "PAYLOAD_TOO_LARGE" },
        { status: 413 }
      );
    }
    const ab = await request.arrayBuffer();
    if (session.bytesReceived + ab.byteLength > MAX_STREAM_PCM_BYTES) {
      session.closed = true;
      map.delete(streamId);
      try {
        session.abortController.abort();
      } catch {
        // ignore
      }
      return NextResponse.json(
        { error: "Voice recording exceeded maximum stream size.", code: "PAYLOAD_TOO_LARGE" },
        { status: 413 }
      );
    }
    if (ab.byteLength > 0 && !session.closed) {
      session.bytesReceived += ab.byteLength;
      try {
        session.controller.enqueue(new Uint8Array(ab));
      } catch {
        // ignore if already closing
      }
    }
    const text = formatTranscript(session.segments);
    return NextResponse.json({ text, partial: true }, { status: 200 });
  }

  // 4. FINISH: Enqueue optional tail bytes, close stream, and await fast (~350ms) final flush
  if (action === "finish") {
    const finishDeclaredLength = Number(
      request.headers.get("content-length") || "0"
    );
    try {
      if (
        !Number.isFinite(finishDeclaredLength) ||
        finishDeclaredLength <= 0 ||
        session.bytesReceived + finishDeclaredLength <= MAX_STREAM_PCM_BYTES
      ) {
        const ab = await request.arrayBuffer();
        if (
          ab.byteLength > 0 &&
          !session.closed &&
          session.bytesReceived + ab.byteLength <= MAX_STREAM_PCM_BYTES
        ) {
          session.bytesReceived += ab.byteLength;
          session.controller.enqueue(new Uint8Array(ab));
        }
      }
      if (!session.closed) {
        session.closed = true;
        session.controller.close();
      }
    } catch {
      // ignore close race
    }

    let finishTimer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        session.readerPromise,
        new Promise<void>((resolve) => {
          finishTimer = setTimeout(() => {
            try {
              session.abortController.abort();
            } catch {
              // ignore
            }
            resolve();
          }, 5000);
        }),
      ]);
    } finally {
      if (finishTimer) clearTimeout(finishTimer);
      map.delete(streamId);
    }

    if (session.upstreamError) {
      return NextResponse.json(
        { error: session.upstreamError.message, code: session.upstreamError.code },
        { status: session.upstreamError.status }
      );
    }

    const text = formatTranscript(session.segments);
    return NextResponse.json(
      { text, empty: text.length === 0, language: "any" },
      { status: 200 }
    );
  }

  return NextResponse.json({ error: "Unknown stream action." }, { status: 400 });
}
