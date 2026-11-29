import type { GuestStatusView } from "@/lib/guest-status-view";

/**
 * Produces a stable fingerprint for a guest status view so the Booking.com
 * channel only posts a new status image when the guest-facing state actually
 * changes (milestone, headline, timing, or right-now guidance).
 */
export function bookingStatusFingerprint(view: GuestStatusView): string {
  const timelineKey = view.timeline
    .map((row) => `${row.label}:${row.state}:${row.right}`)
    .join("|");
  return [
    String(view.step),
    view.badge.tone,
    view.badge.text,
    view.headline,
    view.subline,
    view.rightNow ?? "",
    view.planB ?? "",
    timelineKey,
  ].join("::");
}

/**
 * Plain-text companion message sent alongside a generated status PNG in the
 * Booking.com chat. Carries the key status lines so nothing is lost if the
 * guest does not open the image, and uses plain-text confirmation at Step 4
 * because Booking.com chat has no interactive buttons.
 */
export function buildBookingStatusText(view: GuestStatusView): string {
  const lines: string[] = [];

  if (view.step === 5) {
    lines.push("Status: Confirmed resolved.");
    lines.push(view.headline);
    return lines.join("\n");
  }

  lines.push(`Status: ${view.badge.text} (step ${view.step} of 5).`);
  lines.push(view.headline);

  if (view.subline && view.subline !== view.headline) {
    lines.push(view.subline);
  }

  if (
    view.rightNow &&
    view.rightNow.toLowerCase() !== view.headline.toLowerCase()
  ) {
    lines.push(`Right now: ${view.rightNow}`);
  }

  if (view.step === 4) {
    lines.push("Reply Yes to confirm everything works, or tell us if it is still not resolved.");
  }

  return lines.join("\n");
}

const CONFIRM_RE =
  /^(?:yes|yeah|yep|yup|ok|okay|all good|confirmed|fixed|works|working|it works|it's warm|its warm|ja|jap|passt|klappt|funktioniert|alles gut|erledigt|behoben|warm|wieder warm|geht wieder)[.!?\s]*$/i;

const NOT_YET_RE =
  /^(?:no|nope|not yet|still not working|still broken|still cold|doesn't work|does not work|nein|nee|noch nicht|immer noch kalt|geht nicht|funktioniert nicht|klappt nicht)[.!?\s]*$/i;

/**
 * Detects a plain-text confirmation or rejection when the case is waiting for
 * guest confirmation (Step 4) in a text-only channel like Booking.com.
 */
export function parseBookingConfirmationReply(
  text: string
): "confirm" | "not_yet" | null {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 80) return null;
  if (CONFIRM_RE.test(trimmed)) return "confirm";
  if (NOT_YET_RE.test(trimmed)) return "not_yet";
  return null;
}
