/**
 * Guest session ids: `s-` followed by an RFC 4122 UUID, e.g.
 * `s-3f1c2a9e-6b0d-4c3e-9a51-0d2b7c8e4f10` (older clients: 32 hex digits).
 * `/guest/[sessionId]` only accepts this shape (other ids redirect to
 * `/guest`). Same pattern as SESSION_ID_RE in app/api/demo/chat/route.ts.
 */
export const GUEST_SESSION_ID_RE =
  /^s-(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{32})$/i;

export function isGuestSessionId(value: string): boolean {
  return GUEST_SESSION_ID_RE.test(value);
}

/** New guest session id (browser or Node), always in the accepted shape. */
export function createGuestSessionId(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return `s-${crypto.randomUUID().toLowerCase()}`;
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  // RFC 4122 version 4 / variant bits, so the id has the same shape.
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `s-${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
