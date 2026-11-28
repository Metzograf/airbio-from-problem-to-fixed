import crypto from "node:crypto";

const GLOBAL_OPERATOR_SECRET_KEY = "__arbioOperatorBootSecret__";
export const OPERATOR_SESSION_COOKIE = "arbio_operator_session";

function getBootSecret(): string {
  const g = globalThis as Record<string, unknown>;
  if (typeof g[GLOBAL_OPERATOR_SECRET_KEY] !== "string") {
    g[GLOBAL_OPERATOR_SECRET_KEY] = crypto.randomBytes(32).toString("hex");
  }
  return g[GLOBAL_OPERATOR_SECRET_KEY] as string;
}

function getConfiguredOperatorSecret(): string {
  const raw = process.env.ARBIO_OPERATOR_TOKEN?.trim() ?? "";
  if (!raw || /^your[_-]?|^replace[_-]?|^placeholder/i.test(raw)) {
    return "";
  }
  return raw;
}

export function isOperatorSecretConfigured(): boolean {
  return getConfiguredOperatorSecret().length > 0;
}

/**
 * Mints the server-signed operator session token for SSR `/company` pages
 * or verified `/api/operator-session` unlocks.
 */
export function issueServerOperatorToken(): string {
  const secret = getBootSecret();
  const scope = getConfiguredOperatorSecret() || "arbio-local-operator-session";
  return crypto
    .createHmac("sha256", secret)
    .update(`operator:${scope}`)
    .digest("hex");
}

export function constantTimeMatches(a: string, b: string): boolean {
  if (!a || !b) return false;
  const digestA = crypto.createHash("sha256").update(a).digest();
  const digestB = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

export function verifyRawOperatorSecret(candidate: string): boolean {
  const configured = getConfiguredOperatorSecret();
  if (!configured) return false;
  return constantTimeMatches(candidate.trim(), configured);
}

function readCookieValue(cookieHeader: string | null, name: string): string {
  if (!cookieHeader) return "";
  for (const part of cookieHeader.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) {
      return decodeURIComponent(rest.join("=").trim());
    }
  }
  return "";
}

/**
 * Verifies operator requests using constant-time digest comparison against either
 * the server-minted HMAC session token (via `x-arbio-operator-token` or HttpOnly cookie)
 * or an explicitly configured `ARBIO_OPERATOR_TOKEN` bearer/header secret.
 * Static headers alone (`x-arbio-operator: 1`) never grant access.
 */
export function isAuthorizedOperatorRequest(request: Request): boolean {
  const expectedSessionToken = issueServerOperatorToken();
  const configuredSecret = getConfiguredOperatorSecret();

  const headerToken =
    request.headers.get("x-arbio-operator-token")?.trim() ||
    request.headers
      .get("authorization")
      ?.replace(/^Bearer\s+/i, "")
      .trim() ||
    "";

  if (headerToken) {
    if (constantTimeMatches(headerToken, expectedSessionToken)) {
      return true;
    }
    if (configuredSecret && constantTimeMatches(headerToken, configuredSecret)) {
      return true;
    }
  }

  const cookieToken = readCookieValue(
    request.headers.get("cookie"),
    OPERATOR_SESSION_COOKIE
  );
  if (cookieToken && constantTimeMatches(cookieToken, expectedSessionToken)) {
    return true;
  }

  return false;
}
