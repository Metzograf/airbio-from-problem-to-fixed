/**
 * Deterministic cross-checks over data/ for one unit (server only, no model).
 * They surface facts a person would only find by opening other systems:
 *
 * - A smart lock this unit uses reports a low battery before the next arrival
 *   (data/smart_locks.json, data/reservations.json).
 * - The shared ops mailbox has an unread email about this building
 *   (data/emails.json). Matching uses the street of the property and, where
 *   the email names one, the building side (front / back) or the door number
 *   ("Top 12"), both read from the lock names the unit's codes use.
 *
 * Every item names its record so the team can check it. Nothing here is sent
 * to a guest.
 */
import fs from "node:fs";
import path from "node:path";
import type { AttentionItem } from "@/lib/case-attention";

/** Below this level a lock gets a battery check before the next arrival. */
export const LOW_LOCK_BATTERY_PERCENT = 20;

/** Snapshot date of the data pack (data/_meta.json snapshotAt). */
const SNAPSHOT_DATE = "2026-11-28";

interface LockDevice {
  resourceId: string;
  name: string;
  deviceKind?: string;
  status?: string;
  batteryLevel: number | null;
  lastSeenAt?: string;
}

interface AccessCode {
  smartLockResourceId: string;
  reservationResourceId: string;
  status: string;
}

interface ReservationLite {
  resourceId: string;
  unitResourceId: string;
  arrivalDate: string;
  departureDate: string;
  lifecycleState?: string;
  paymentState?: string;
  reservationCreatedAt?: string;
  channelName?: string;
  checkInTime?: string | null;
  checkOutTime?: string | null;
  guest: { firstName: string; fullName?: string };
}

interface CleaningJobLite {
  jobId: number;
  unitResourceId: string;
  reservationResourceId: string | null;
  name: string;
  department: string;
  status: string;
  scheduledDate: string;
  scheduledTime: string;
  assignees: string[];
  notes: string | null;
}

interface UnitLite {
  resourceId: string;
  pmsId: string;
  profile: { name: string };
}

interface PropertyLite {
  pmsId: string;
  layer: string;
  profile?: { name?: string; address?: { street?: string } | null };
}

interface EmailLite {
  id: string;
  receivedAt: string;
  from: { name?: string; email?: string };
  subject: string;
  body: string;
  read: boolean;
}

function readData<T>(file: string): T {
  return JSON.parse(fs.readFileSync(path.join(process.cwd(), "data", file), "utf8")) as T;
}

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/straße/g, "str")
    .replace(/strasse/g, "str")
    .replace(/str\./g, "str");
}

function berlinDateLabel(isoDate: string): string {
  const [y, m, d] = isoDate.split("-");
  return y && m && d ? `${d}.${m}.` : isoDate;
}

function dateTimeLabel(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(iso);
  return match ? `${match[3]}.${match[2]}. ${match[4]}:${match[5]}` : iso;
}

function isLive(r: ReservationLite): boolean {
  return r.lifecycleState !== "cancelled";
}

/** Two stays overlap when each starts before the other ends (departure day is free). */
function overlaps(a: ReservationLite, b: ReservationLite): boolean {
  return a.arrivalDate < b.departureDate && b.arrivalDate < a.departureDate;
}

export interface CrossCheckContext {
  signals: AttentionItem[];
  /** Full text of the unread ops emails behind the email signals. */
  emails: Array<{ id: string; receivedAt: string; from: string; subject: string; body: string }>;
  /** Other stays in this unit from 3 days before the case stay to 7 days after it. */
  nearbyReservations: Array<{
    resourceId: string;
    guestFirstName: string;
    arrivalDate: string;
    departureDate: string;
    checkInTime: string | null;
    checkOutTime: string | null;
    lifecycleState: string | null;
    paymentState: string | null;
    createdAt: string | null;
    channelName: string | null;
  }>;
  /** Housekeeping jobs for this unit from the snapshot day on. */
  upcomingCleanings: Array<{
    jobId: number;
    name: string;
    scheduledDate: string;
    scheduledTime: string;
    status: string;
    assignees: string[];
    notes: string | null;
    reservationResourceId: string | null;
  }>;
}

function shiftDate(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Cross-checks plus the raw records behind them, for the interpretation
 * prompt (team-facing only). `reservationId` is the stay of the case.
 */
export function loadCrossCheckContext(unitId: string, reservationId?: string): CrossCheckContext {
  const signals = loadDataSignalsForUnit(unitId);
  const emailIds = new Set(
    signals.filter((s) => s.id.startsWith("email-")).map((s) => s.id.slice("email-".length))
  );
  const emails = readData<EmailLite[]>("emails.json")
    .filter((m) => emailIds.has(m.id))
    .map((m) => ({
      id: m.id,
      receivedAt: m.receivedAt,
      from: m.from.name ?? m.from.email ?? "unknown",
      subject: m.subject,
      body: m.body,
    }));

  const reservations = readData<ReservationLite[]>("reservations.json");
  const own = reservations.find((r) => r.resourceId === reservationId);
  const from = shiftDate(own ? own.arrivalDate : SNAPSHOT_DATE, -3);
  const to = shiftDate(own ? own.departureDate : SNAPSHOT_DATE, 7);
  const nearbyReservations = reservations
    .filter(
      (r) =>
        r.unitResourceId === unitId &&
        r.resourceId !== reservationId &&
        r.departureDate >= from &&
        r.arrivalDate <= to
    )
    .sort((a, b) => a.arrivalDate.localeCompare(b.arrivalDate))
    .map((r) => ({
      resourceId: r.resourceId,
      guestFirstName: r.guest.firstName,
      arrivalDate: r.arrivalDate,
      departureDate: r.departureDate,
      checkInTime: r.checkInTime ?? null,
      checkOutTime: r.checkOutTime ?? null,
      lifecycleState: r.lifecycleState ?? null,
      paymentState: r.paymentState ?? null,
      createdAt: r.reservationCreatedAt ?? null,
      channelName: r.channelName ?? null,
    }));

  const upcomingCleanings = readData<CleaningJobLite[]>("cleaning_and_repairs.json")
    .filter(
      (j) =>
        j.unitResourceId === unitId &&
        j.department === "housekeeping" &&
        j.scheduledDate >= SNAPSHOT_DATE
    )
    .sort((a, b) => `${a.scheduledDate}${a.scheduledTime}`.localeCompare(`${b.scheduledDate}${b.scheduledTime}`))
    .slice(0, 6)
    .map((j) => ({
      jobId: j.jobId,
      name: j.name,
      scheduledDate: j.scheduledDate,
      scheduledTime: j.scheduledTime,
      status: j.status,
      assignees: j.assignees,
      notes: j.notes,
      reservationResourceId: j.reservationResourceId,
    }));

  return { signals, emails, nearbyReservations, upcomingCleanings };
}

/** Signals for one unit. Returns [] for an unknown unit. */
export function loadDataSignalsForUnit(unitId: string): AttentionItem[] {
  const units = readData<UnitLite[]>("units.json");
  const unit = units.find((u) => u.resourceId === unitId);
  if (!unit) return [];

  const locks = readData<{ devices: LockDevice[]; accessCodes: AccessCode[] }>("smart_locks.json");
  const reservations = readData<ReservationLite[]>("reservations.json");
  const properties = readData<PropertyLite[]>("properties.json");
  const emails = readData<EmailLite[]>("emails.json");

  const unitReservationIds = new Set(
    reservations.filter((r) => r.unitResourceId === unitId).map((r) => r.resourceId)
  );
  const unitLockIds = new Set(
    locks.accessCodes
      .filter((c) => unitReservationIds.has(c.reservationResourceId))
      .map((c) => c.smartLockResourceId)
  );
  const unitLocks = locks.devices.filter((d) => unitLockIds.has(d.resourceId));

  const items: AttentionItem[] = [];

  // 1. Low lock battery before the next arrival.
  const nextArrival = reservations
    .filter(
      (r) =>
        r.unitResourceId === unitId &&
        r.arrivalDate >= SNAPSHOT_DATE &&
        r.lifecycleState !== "cancelled"
    )
    .sort((a, b) => a.arrivalDate.localeCompare(b.arrivalDate))[0];
  for (const lock of unitLocks) {
    if (lock.batteryLevel === null || lock.batteryLevel >= LOW_LOCK_BATTERY_PERCENT) continue;
    const arrival = nextArrival
      ? ` Next arrival: ${nextArrival.guest.firstName}, ${
          nextArrival.arrivalDate === SNAPSHOT_DATE ? "today" : berlinDateLabel(nextArrival.arrivalDate)
        }${nextArrival.checkInTime ? ` from ${nextArrival.checkInTime}` : ""}.`
      : "";
    items.push({
      id: `lock-battery-${lock.resourceId}`,
      level: nextArrival?.arrivalDate === SNAPSHOT_DATE ? "urgent" : "warning",
      label: `Smart lock ${lock.name} reports ${lock.batteryLevel}% battery.${arrival} Check or change the battery before the guest arrives.`,
      source: `smart_locks.json · ${lock.resourceId} batteryLevel`,
    });
  }

  // 2. Double booking: two live stays in this unit that overlap, from today on.
  const upcoming = reservations
    .filter((r) => r.unitResourceId === unitId && isLive(r) && r.departureDate > SNAPSHOT_DATE)
    .sort((a, b) => a.arrivalDate.localeCompare(b.arrivalDate));
  for (let i = 0; i < upcoming.length; i += 1) {
    for (let j = i + 1; j < upcoming.length; j += 1) {
      const a = upcoming[i];
      const b = upcoming[j];
      if (!overlaps(a, b)) continue;
      items.push({
        id: `double-booking-${a.resourceId}-${b.resourceId}`,
        level: "urgent",
        label: `Double booking: ${a.guest.firstName} ${berlinDateLabel(a.arrivalDate)} to ${berlinDateLabel(a.departureDate)} (${a.paymentState ?? "payment unknown"}) and ${b.guest.firstName} ${berlinDateLabel(b.arrivalDate)} to ${berlinDateLabel(b.departureDate)} (${b.paymentState ?? "payment unknown"}) overlap in this unit.`,
        source: `reservations.json · ${a.resourceId}, ${b.resourceId} · HOW_WE_WORK 10.1`,
      });
    }
  }

  // 3. Unread ops emails about this building.
  const property = properties.find(
    (p) => p.layer === "property" && unit.pmsId.startsWith(`${p.pmsId}.`)
  );
  const street = property?.profile?.address?.street;
  if (street) {
    const lockNames = unitLocks.map((l) => normalize(l.name)).join(" | ");
    const side = lockNames.includes("front building")
      ? "front"
      : lockNames.includes("back building")
        ? "back"
        : null;
    const tops = new Set(
      [...lockNames.matchAll(/top (\d+)/g)].map((m) => m[1])
    );
    const streetKey = normalize(street);

    for (const mail of emails) {
      if (mail.read) continue;
      const text = normalize(`${mail.subject}\n${mail.body}`);
      if (!text.includes(streetKey)) continue;

      const mentionsFront = /\bvorderhaus\b|\bvh\b/.test(text);
      const mentionsBack = /\bhinterhaus\b|\bhh\b/.test(text);
      if (side === "front" && mentionsBack && !mentionsFront) continue;
      if (side === "back" && mentionsFront && !mentionsBack) continue;

      const mailTops = [...text.matchAll(/\btop (\d+)/g)].map((m) => m[1]);
      if (mailTops.length > 0 && tops.size > 0 && !mailTops.some((t) => tops.has(t))) continue;

      items.push({
        id: `email-${mail.id}`,
        level: "warning",
        label: `Unread in the ops mailbox: "${mail.subject}" from ${mail.from.name ?? mail.from.email ?? "unknown"}, ${dateTimeLabel(mail.receivedAt)}. It concerns this building.`,
        source: `emails.json · ${mail.id}`,
      });
    }
  }

  return items;
}

/**
 * Access secrets that must never appear in a guest draft: every smart lock
 * access code, every unit wifi password, and every door code written with a
 * trailing "#" in the ops mailbox (for example a new building code).
 */
export function loadGuestDraftSecrets(): string[] {
  const secrets = new Set<string>();
  const locks = readData<{ accessCodes: Array<{ code?: string }> }>("smart_locks.json");
  for (const c of locks.accessCodes) if (c.code?.trim()) secrets.add(c.code.trim());
  const units = readData<Array<{ profile?: { wifiDetails?: { password?: string | null } | null } }>>(
    "units.json"
  );
  for (const u of units) {
    const pw = u.profile?.wifiDetails?.password?.trim();
    if (pw) secrets.add(pw);
  }
  for (const mail of readData<EmailLite[]>("emails.json")) {
    for (const m of mail.body.matchAll(/\b(\d{4,8})#/g)) secrets.add(m[1]);
  }
  return [...secrets].filter((s) => s.length >= 4);
}

/** Replaces every known access secret in `text` with a visible marker. */
export function redactGuestDraftSecrets(text: string, secrets: string[]): { text: string; redacted: number } {
  let redacted = 0;
  let out = text;
  for (const secret of secrets) {
    const escaped = secret.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`(?<![\\w])${escaped}#?(?![\\w])`, "g");
    out = out.replace(re, () => {
      redacted += 1;
      return "[code removed]";
    });
  }
  return { text: out, redacted };
}
