import { NextResponse, after } from "next/server";
import {
  ChatAnalyticsBatchSchema,
  recordClientChatEvents,
} from "@/lib/chat-analytics";
import { isClickHouseConfigured } from "@/lib/clickhouse";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 64 * 1024;

/**
 * Ingests a batch of client-side chat usability events and forwards them to
 * ClickHouse asynchronously via Next.js `after()`.
 *
 * Always responds quickly (202 Accepted) so analytics never slows down the UI.
 */
export async function POST(request: Request) {
  const rl = checkRateLimit(request, {
    key: "analytics-events",
    limit: 120,
    windowMs: 60 * 1000,
  });
  if (!rl.allowed) {
    return rateLimitResponse(rl.retryAfterSeconds);
  }

  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return NextResponse.json(
      { error: "Analytics batch too large." },
      { status: 413 }
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON payload." },
      { status: 400 }
    );
  }

  const parsed = ChatAnalyticsBatchSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid analytics event batch." },
      { status: 400 }
    );
  }

  const events = parsed.data.events;
  const configured = isClickHouseConfigured();

  if (configured) {
    after(async () => {
      await recordClientChatEvents(events);
    });
  }

  return NextResponse.json(
    {
      accepted: events.length,
      clickhouseConfigured: configured,
    },
    { status: 202 }
  );
}
