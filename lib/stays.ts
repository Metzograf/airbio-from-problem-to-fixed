/**
 * Guest-facing stay data for the apartment list (/stays) and the stay view
 * (/stays/[unitId]). Server only. Everything comes from data/; access codes
 * and wifi passwords are never returned (they are only in the check-in
 * message of the reservation).
 *
 * Each unit shows the reservation the live chat binds to as well
 * (lib/data loadActiveReservationForUnit): the stay at the snapshot, else the
 * next one.
 */
import fs from "node:fs";
import path from "node:path";
import {
  formatReservationPartySize,
  formatReservationStayDates,
  loadActiveReservationForUnit,
  loadUnitWithInheritance,
  type Reservation,
} from "@/lib/data";
import { loadGuestDraftSecrets, redactGuestDraftSecrets } from "@/lib/data-signals";
import {
  loadUnitAccessCredentials,
  type AccessCredentialItem,
} from "@/lib/guest-credentials";

/** Snapshot of the data pack: Saturday 28 November 2026, 10:00 Berlin. */
const SNAPSHOT_DATE = "2026-11-28";

export type StayStatusKind = "staying" | "arrives_today" | "leaves_today" | "upcoming" | "none";

export interface StayStatus {
  kind: StayStatusKind;
  /** Mono label, max three words. */
  label: string;
  /** One calm line for the guest. */
  detail: string;
}

export interface StaySummary {
  unitId: string;
  name: string;
  headline: string;
  cityName: string;
  propertyName: string;
  unitType: string;
  areaM2: number | null;
  floor: number | null;
  maxOccupancy: number | null;
  bedrooms: number | null;
  /** Public path of the listing photo, or null. */
  photo: string | null;
  reservationId: string | null;
  guestFirstName: string | null;
  guestFullName: string | null;
  stayDatesLabel: string | null;
  partySizeLabel: string | null;
  channelName: string | null;
  status: StayStatus;
}

export interface StayDetail extends StaySummary {
  description: string;
  locationInBuilding: string | null;
  address: string;
  checkInTime: string | null;
  checkOutTime: string;
  rooms: string[];
  beds: string[];
  checkInSteps: Array<{ name: string; text: string }>;
  wifiNetwork: string | null;
  wifiPassword: string | null;
  routerLocation: string | null;
  wifiCredential: AccessCredentialItem | null;
  lockCredentials: AccessCredentialItem[];
  equipment: Array<{ name: string; location: string | null; note: string | null }>;
  checkOutInstructions: Array<{ name: string; text: string }>;
  trash: string | null;
  emergency: string[];
  firstAid: string[];
}

interface UnitListRecord {
  resourceId: string;
}

function readUnits(): UnitListRecord[] {
  return JSON.parse(
    fs.readFileSync(path.join(process.cwd(), "data", "units.json"), "utf8")
  ) as UnitListRecord[];
}

/** Ids of all units in data/ (the routes accept only these). */
export function listUnitIds(): string[] {
  return readUnits().map((u) => u.resourceId);
}

export function isKnownUnitId(unitId: string): boolean {
  return /^unt-[0-9a-f]{12}$/.test(unitId) && listUnitIds().includes(unitId);
}

function photoFor(unitId: string): string | null {
  const rel = `/units/${unitId}.jpg`;
  return fs.existsSync(path.join(process.cwd(), "public", rel)) ? rel : null;
}

function dayDiff(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(`${toIso}T12:00:00Z`) - Date.parse(`${fromIso}T12:00:00Z`)) / 86_400_000);
}

function shortDate(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  return new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(d);
}

function statusOf(rsv: Reservation | null): StayStatus {
  if (!rsv) {
    return { kind: "none", label: "NO BOOKING", detail: "No current or upcoming stay in the data." };
  }
  const nights = dayDiff(rsv.arrivalDate, rsv.departureDate);
  if (rsv.arrivalDate === SNAPSHOT_DATE) {
    return {
      kind: "arrives_today",
      label: "ARRIVES TODAY",
      detail: `Check-in today${rsv.checkInTime ? ` from ${rsv.checkInTime}` : ""}.`,
    };
  }
  if (rsv.departureDate === SNAPSHOT_DATE) {
    return {
      kind: "leaves_today",
      label: "LEAVES TODAY",
      detail: `Check-out today${rsv.checkOutTime ? ` until ${rsv.checkOutTime}` : ""}.`,
    };
  }
  if (rsv.arrivalDate < SNAPSHOT_DATE && rsv.departureDate > SNAPSHOT_DATE) {
    const night = dayDiff(rsv.arrivalDate, SNAPSHOT_DATE) + 1;
    return { kind: "staying", label: "STAYING NOW", detail: `Night ${night} of ${nights}.` };
  }
  return {
    kind: "upcoming",
    label: "UPCOMING",
    detail: `Arrives ${shortDate(rsv.arrivalDate)}, ${nights} ${nights === 1 ? "night" : "nights"}.`,
  };
}

function summaryFor(unitId: string): StaySummary {
  const unit = loadUnitWithInheritance(unitId);
  const rsv = loadActiveReservationForUnit(unitId);
  const p = unit.profile;
  return {
    unitId,
    name: p.name,
    headline: p.headline ?? "",
    cityName: unit.inherited.cityName,
    propertyName: unit.inherited.propertyName,
    unitType: p.unitType || "apartment",
    areaM2: typeof p.area === "number" ? p.area : null,
    floor: typeof p.floor === "number" ? p.floor : null,
    maxOccupancy: typeof unit.maxOccupancy === "number" ? unit.maxOccupancy : null,
    bedrooms: typeof unit.bedrooms === "number" ? unit.bedrooms : null,
    photo: photoFor(unitId),
    reservationId: rsv?.resourceId ?? null,
    guestFirstName: rsv?.guest.firstName ?? null,
    guestFullName: rsv?.guest.fullName ?? null,
    stayDatesLabel: rsv ? formatReservationStayDates(rsv) : null,
    partySizeLabel: rsv ? formatReservationPartySize(rsv) : null,
    channelName: rsv?.channelName ?? null,
    status: statusOf(rsv),
  };
}

const CITY_ORDER = ["Berlin", "Wien"];

/** All units with their current or next stay, Berlin first. */
export function listStays(): StaySummary[] {
  return listUnitIds()
    .map(summaryFor)
    .sort(
      (a, b) =>
        CITY_ORDER.indexOf(a.cityName) - CITY_ORDER.indexOf(b.cityName) ||
        a.name.localeCompare(b.name)
    );
}

interface HouseRulesLike {
  checkOutInstructions?: Array<{ name?: string; description?: string }> | null;
  garbageDisposal?: {
    trashLocationInstructions?: Array<{ name?: string; description?: string }> | null;
  } | null;
  fireSafetyInstructions?: Array<{ name?: string; description?: string }> | null;
  firstAidInstructions?: Array<{ name?: string; description?: string }> | null;
}

/** Stay view of one unit, or null for an unknown id. */
export function loadStay(unitId: string): StayDetail | null {
  if (!isKnownUnitId(unitId)) return null;
  const summary = summaryFor(unitId);
  const unit = loadUnitWithInheritance(unitId);
  const rsv = loadActiveReservationForUnit(unitId);
  const credentials = loadUnitAccessCredentials(unit, rsv);
  const secrets = loadGuestDraftSecrets();
  const safe = (text: string) => redactGuestDraftSecrets(text, secrets).text;

  const profile = unit.profile;

  const rules = (unit.hierarchy.property as unknown as { houseRules?: HouseRulesLike | null } | null)
    ?.houseRules;

  const checkInSteps = [...(unit.inherited.checkInSteps ?? [])]
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    .flatMap((step) =>
      (step.accessMethods ?? [])
        .filter((m) => m.instructions)
        .map((m) => ({ name: step.name, text: safe(m.instructions as string) }))
    );

  const equipment = (unit.equipmentAndAmenities ?? [])
    .filter((e) => !e.suppressed && e.name)
    .map((e) => ({
      name: e.name,
      location: e.location ?? null,
      note:
        e.status === "out_of_order"
          ? "Not available at the moment"
          : e.availabilityType === "on_request" || e.isOnDemand
            ? "On request"
            : null,
    }));

  const items = (list: Array<{ name?: string; description?: string }> | null | undefined) =>
    (list ?? [])
      .filter((i) => i.description)
      .map((i) => ({ name: i.name ?? "", text: safe(i.description as string) }));

  return {
    ...summary,
    description: profile.description ?? "",
    locationInBuilding: unit.profile.locationInBuilding ?? null,
    address: unit.inherited.fullAddress,
    checkInTime: rsv?.checkInTime ?? null,
    checkOutTime: rsv?.checkOutTime ?? unit.inherited.checkOutTime,
    rooms: (unit.profile.rooms ?? []).map((r) => r.name),
    beds: (profile.beds ?? []).map((b) => [b.name, b.type].filter(Boolean).join(", ")),
    checkInSteps,
    wifiNetwork: unit.profile.wifiDetails?.ssid ?? null,
    wifiPassword: unit.profile.wifiDetails?.password ?? null,
    routerLocation: unit.profile.wifiDetails?.routerLocation ?? null,
    wifiCredential: credentials.wifi,
    lockCredentials: credentials.locks,
    equipment,
    checkOutInstructions: items(rules?.checkOutInstructions),
    trash: items(rules?.garbageDisposal?.trashLocationInstructions)[0]?.text ?? null,
    emergency: items(rules?.fireSafetyInstructions).map((i) => i.text),
    firstAid: items(rules?.firstAidInstructions).map((i) => i.text),
  };
}
