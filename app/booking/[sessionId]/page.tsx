import { redirect } from "next/navigation";
import { isGuestSessionId } from "@/components/demo/guest-session-id";
import {
  S01_UNIT_ID,
  formatReservationStayDates,
  loadActiveReservationForUnit,
  loadUnitWithInheritance,
} from "@/lib/data";
import {
  bindLiveSessionChannel,
  bindLiveSessionUnit,
  hydrateLiveStore,
  liveSessionUnitId,
  persistLiveSessionBinding,
} from "@/lib/live-demo-store";
import { isKnownUnitId } from "@/lib/stays";
import { BookingChatWorkspace } from "@/components/booking/BookingChatWorkspace";

export const dynamic = "force-dynamic";

interface BookingSessionPageProps {
  params: Promise<{ sessionId: string }>;
  searchParams: Promise<{ unit?: string }>;
}

export default async function BookingSessionPage({
  params,
  searchParams,
}: BookingSessionPageProps) {
  const { sessionId } = await params;
  const query = await searchParams;

  if (!isGuestSessionId(sessionId)) {
    redirect("/booking");
  }

  await hydrateLiveStore({ sessionId });
  bindLiveSessionChannel(sessionId, "bookingcom");
  const requestedUnit = query.unit?.trim() ?? "";
  if (isKnownUnitId(requestedUnit)) {
    bindLiveSessionUnit(sessionId, requestedUnit);
  }
  await persistLiveSessionBinding(sessionId);
  const unitId = liveSessionUnitId(sessionId) ?? S01_UNIT_ID;
  const unit = loadUnitWithInheritance(unitId);
  const reservation = loadActiveReservationForUnit(unitId);

  const stayDates = reservation ? formatReservationStayDates(reservation) : undefined;
  const guestName = reservation
    ? `${reservation.guest.firstName} ${reservation.guest.lastName}`.trim()
    : undefined;
  const bookingRef = reservation?.channelReservationId ?? reservation?.resourceId;

  return (
    <BookingChatWorkspace
      key={sessionId}
      sessionId={sessionId}
      unitId={unitId}
      unitName={unit.profile.name}
      cityName={unit.inherited.cityName}
      stayDates={stayDates}
      guestName={guestName}
      bookingRef={bookingRef}
    />
  );
}
