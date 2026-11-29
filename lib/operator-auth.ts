import crypto from "node:crypto";

/**
 * Operator (team) authorization for the live `/company` views and the
 * operator APIs (`/api/live-cases` writes, `/api/learning`,
 * `/api/live-cases/refine`).
 *
 * Modes (see `getOperatorAuthMode`):
 * - "configured": `ARBIO_OPERATOR_TOKEN` is set. An operator unlocks once via
 *   `POST /api/operator-session` and then holds a signed session token
 *   (HttpOnly cookie, also returned for the `x-arbio-operator-token` header).
 *   The raw secret is also accepted as a bearer token for scripts.
 * - "dev-open": no secret and NODE_ENV is not "production". Access is open for
 *   local demos, and the server logs a warning once.
 * - "unavailable": no secret and NODE_ENV is "production". Fail closed:
 *   nothing is authorized and the unlock endpoint answers 503.
 *
 * Session tokens expire: a token is an HMAC over a 12 hour time window and is
 * accepted in that window and the next one, so it lives 12 to 24 hours.
 * `issueServerOperatorToken()` always returns the token of the current window,
 * so comparing a cookie against it stays valid for code that does that, but
 * `verifyOperatorSessionToken()` is the preferred check (it also accepts the
 * previous window). All comparisons are constant time.
 */

const GLOBAL_OPERATOR_SECRET_KEY = "__arbioOperatorBootSecret__";
const GLOBAL_DEV_WARNING_KEY = "__arbioOperatorDevWarned__";
export const OPERATOR_SESSION_COOKIE = "arbio_operator_session";

/** Length of one session window. A token is valid in its window and the next. */
export const OPERATOR_SESSION_WINDOW_MS = 12 * 60 * 60 * 1000;
/** Cookie lifetime in seconds (one window). */
export const OPERATOR_SESSION_MAX_AGE_S = OPERATOR_SESSION_WINDOW_MS / 1000;

export type OperatorAuthMode = "configured" | "dev-open" | "unavailable";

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

function isProduction(): boolean {
  return process.env.NODE_ENV === "production";
}

export function isOperatorSecretConfigured(): boolean {
  return getConfiguredOperatorSecret().length > 0;
}

export function getOperatorAuthMode(): OperatorAuthMode {
  if (isOperatorSecretConfigured()) return "configured";
  return isProduction() ? "unavailable" : "dev-open";
}

function warnDevOpenOnce(): void {
  const g = globalThis as Record<string, unknown>;
  if (g[GLOBAL_DEV_WARNING_KEY]) return;
  g[GLOBAL_DEV_WARNING_KEY] = true;
  console.warn(
    "[operator-auth] ARBIO_OPERATOR_TOKEN is not set. Operator access is open because NODE_ENV is not production. Set ARBIO_OPERATOR_TOKEN before deploying; production fails closed without it."
  );
}

function windowIndex(nowMs: number): number {
  return Math.floor(nowMs / OPERATOR_SESSION_WINDOW_MS);
}

function signWindow(index: number): string {
  const key = getConfiguredOperatorSecret() || getBootSecret();
  return crypto
    .createHmac("sha256", key)
    .update(`arbio-operator-session-v2:${index}`)
    .digest("hex");
}

/**
 * Mints the server-signed operator session token for the current window.
 * Hand it to a client only when the caller is already authorized (dev-open,
 * or after a verified unlock); never in "unavailable" mode.
 */
export function issueServerOperatorToken(nowMs: number = Date.now()): string {
  return signWindow(windowIndex(nowMs));
}

export function constantTimeMatches(a: string, b: string): boolean {
  if (!a || !b) return false;
  const digestA = crypto.createHash("sha256").update(a).digest();
  const digestB = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

/**
 * True when `token` is a session token of the current or the previous window.
 * Always false in "unavailable" mode.
 */
export function verifyOperatorSessionToken(
  token: string,
  nowMs: number = Date.now()
): boolean {
  if (!token || getOperatorAuthMode() === "unavailable") return false;
  const current = windowIndex(nowMs);
  // Evaluate both on purpose so timing does not reveal which window matched.
  const matchesCurrent = constantTimeMatches(token, signWindow(current));
  const matchesPrevious = constantTimeMatches(token, signWindow(current - 1));
  return matchesCurrent || matchesPrevious;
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
      try {
        return decodeURIComponent(rest.join("=").trim());
      } catch {
        return "";
      }
    }
  }
  return "";
}

/**
 * Verifies operator requests with constant-time comparison against the
 * server-signed session token (via `x-arbio-operator-token`, bearer header or
 * the HttpOnly cookie) or the configured `ARBIO_OPERATOR_TOKEN` itself.
 * Static headers alone (`x-arbio-operator: 1`) never grant access.
 * Production without `ARBIO_OPERATOR_TOKEN` always answers false.
 */
export function isAuthorizedOperatorRequest(request: Request): boolean {
  const mode = getOperatorAuthMode();
  if (mode === "unavailable") return false;
  if (mode === "dev-open") warnDevOpenOnce();

  const headerToken =
    request.headers.get("x-arbio-operator-token")?.trim() ||
    request.headers
      .get("authorization")
      ?.replace(/^Bearer\s+/i, "")
      .trim() ||
    "";

  if (headerToken) {
    if (verifyOperatorSessionToken(headerToken)) return true;
    if (verifyRawOperatorSecret(headerToken)) return true;
  }

  const cookieToken = readCookieValue(
    request.headers.get("cookie"),
    OPERATOR_SESSION_COOKIE
  );
  if (cookieToken && verifyOperatorSessionToken(cookieToken)) {
    return true;
  }

  return false;
}
