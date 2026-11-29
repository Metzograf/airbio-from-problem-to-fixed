import { NextResponse } from "next/server";
import { z } from "zod";
import {
  getOperatorAuthMode,
  issueServerOperatorToken,
  OPERATOR_SESSION_COOKIE,
  OPERATOR_SESSION_MAX_AGE_S,
  verifyRawOperatorSecret,
} from "@/lib/operator-auth";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UnlockSchema = z.object({
  secret: z.string().min(1).max(512),
});

/**
 * Exchanges the operator secret for a signed, expiring HttpOnly session cookie.
 * - "configured": the secret must match ARBIO_OPERATOR_TOKEN (constant time).
 * - "dev-open": any non-empty secret unlocks (local demo only, logged).
 * - "unavailable" (production without ARBIO_OPERATOR_TOKEN): 503, fail closed.
 */
export async function POST(request: Request) {
  const rl = checkRateLimit(request, {
    key: "operator-session",
    limit: 15,
    windowMs: 5 * 60 * 1000,
  });
  if (!rl.allowed) {
    return rateLimitResponse(rl.retryAfterSeconds);
  }

  const mode = getOperatorAuthMode();
  if (mode === "unavailable") {
    return NextResponse.json(
      { error: "Operator access is not configured on this server." },
      { status: 503 }
    );
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON in operator unlock request." },
      { status: 400 }
    );
  }

  const parsed = UnlockSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Operator token is required." },
      { status: 400 }
    );
  }

  if (mode === "configured" && !verifyRawOperatorSecret(parsed.data.secret)) {
    return NextResponse.json(
      { error: "Invalid operator token." },
      { status: 403 }
    );
  }

  if (mode === "dev-open") {
    console.warn(
      "[operator-auth] Operator session issued without ARBIO_OPERATOR_TOKEN (development only)."
    );
  }

  const sessionToken = issueServerOperatorToken();
  const response = NextResponse.json({
    ok: true,
    expiresInSeconds: OPERATOR_SESSION_MAX_AGE_S,
  });
  response.cookies.set(OPERATOR_SESSION_COOKIE, sessionToken, {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: OPERATOR_SESSION_MAX_AGE_S,
  });
  return response;
}

/** Clears the HttpOnly operator session cookie. */
export async function DELETE() {
  const response = NextResponse.json({ ok: true });
  response.cookies.set(OPERATOR_SESSION_COOKIE, "", {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
  return response;
}
