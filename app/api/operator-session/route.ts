import { NextResponse } from "next/server";
import { z } from "zod";
import {
  isOperatorSecretConfigured,
  issueServerOperatorToken,
  OPERATOR_SESSION_COOKIE,
  verifyRawOperatorSecret,
} from "@/lib/operator-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UnlockSchema = z.object({
  secret: z.string().min(1).max(512),
});

export async function POST(request: Request) {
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

  if (isOperatorSecretConfigured() && !verifyRawOperatorSecret(parsed.data.secret)) {
    return NextResponse.json(
      { error: "Invalid operator token." },
      { status: 403 }
    );
  }

  const sessionToken = issueServerOperatorToken();
  const response = NextResponse.json({
    ok: true,
    operatorToken: sessionToken,
  });
  response.cookies.set(OPERATOR_SESSION_COOKIE, sessionToken, {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 12,
  });
  return response;
}
