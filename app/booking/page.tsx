import { redirect } from "next/navigation";
import { createGuestSessionId } from "@/components/demo/guest-session-id";
import { S01_UNIT_ID } from "@/lib/data";
import {
  bindLiveSessionUnit,
  persistLiveSessionBinding,
} from "@/lib/live-demo-store";
import { isKnownUnitId } from "@/lib/stays";

export const dynamic = "force-dynamic";

interface BookingPageProps {
  searchParams: Promise<{ unit?: string }>;
}

/**
 * `/booking` starts a fresh live guest session in the simulated Booking.com
 * channel (text + images only) bound to the requested unit, or Lindenhof Loft
 * 31 by default.
 */
export default async function BookingPage({ searchParams }: BookingPageProps) {
  const params = await searchParams;
  const requested = params.unit?.trim() ?? "";
  const unitId = isKnownUnitId(requested) ? requested : S01_UNIT_ID;

  const sessionId = createGuestSessionId();
  bindLiveSessionUnit(sessionId, unitId);
  await persistLiveSessionBinding(sessionId);
  redirect(`/booking/${sessionId}`);
}
