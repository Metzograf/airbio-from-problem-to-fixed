import { NextResponse } from "next/server";
import { z } from "zod";
import {
  getOperatorAuthMode,
  issueServerOperatorToken,
  OPERATOR_SESSION_COOKIE,
  OPERATOR_SESSION_MAX_AGE_S,
  verifyRawOperatorSecret,
} from "@/lib/operator-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UnlockSchema = z.object({
  secret: z.string().min(1).max(512),
});

/**
 * Exchanges the operator secret for a signed, expiring session token.
 * - "configured": the secret must match ARBIO_OPERATOR_TOKEN (constant time).
 * - "dev-open": any non-empty secret unlocks (local demo only, logged).
 * - "unavailable" (production without ARBIO_OPERATOR_TOKEN): 503, fail closed.
 */
export async function POST(request: Request) {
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
    operatorToken: sessionToken,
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
