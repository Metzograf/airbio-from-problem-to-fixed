import fs from "node:fs";
import path from "node:path";

export const FIXED_NOW_ISO = "2026-11-28T10:00:00+01:00";
export const SIMULATION_START_ISO = "2026-11-28T08:00:00+01:00";
export const S01_RESERVATION_ID = "rsv-3eeb36b503f1";
export const S01_UNIT_ID = "unt-a80ad179fd0b";

const ROOT_DIR = process.cwd();
const DATA_DIR = path.join(ROOT_DIR, "data");

function readJsonFile<T>(filename: string): T {
  const fullPath = path.join(DATA_DIR, filename);
  return JSON.parse(fs.readFileSync(fullPath, "utf8")) as T;
}

// --- Raw Data Types ---

export interface Reservation {
  resourceId: string;
  externalId: string;
  unitResourceId: string;
  channelName: string;
  channelReservationId: string;
  listingName: string;
  lifecycleState: string;
  paymentState: string;
  reservationCreatedAt: string;
  arrivalDate: string;
  departureDate: string;
  checkInTime: string;
  checkOutTime: string;
  totalPrice: number;
  totalPaid: number;
  guest: {
    firstName: string;
    lastName: string;
    fullName: string;
    email: string;
    phone: string | null;
    country: string | null;
    city: string | null;
    preferredLanguage: string | null;
    composition: {
      numberOfGuests: number;
      adults: number;
      children: number;
      infants: number;
      pets: number;
    };
  };
  pricing: {
    accommodation: number;
    nightlyRate: number;
    currency: string;
  };
  operationalData: {
    guestNotes: string | null;
    invoiceTo: string | null;
  };
  cancellationPolicy: string;
}

export interface CheckInStep {
  resourceId: string;
  order: number;
  name: string;
  description: string;
  accessPoint: string;
  accessMethods: Array<{
    resourceId: string;
    type: string;
    instructions: string;
  }>;
}

export interface PropertyLayerRecord {
  resourceId: string;
  layer: "city" | "property" | "building";
  pmsId: string;
  idReference: string;
  parent: string | null;
  city?: string;
  country?: string;
  profile?: {
    name?: string;
    headline?: string;
    description?: string;
    address?: {
      city?: string;
      street?: string;
      houseNumber?: string;
      zipCode?: string;
      fullAddress?: string;
    };
  };
  accessInfo?: {
    checkInSteps?: CheckInStep[];
    parking?: {
      instructions?: string;
    };
  };
  houseRules?: {
    checkOutTime?: string;
  };
  operationalInfo?: {
    notes?: string | null;
    faqs?: Array<{ title: string; description: string; category: string }>;
  };
}

export interface UnitRecord {
  resourceId: string;
  layer: "unit";
  pmsId: string;
  idReference: string;
  parent: string;
  sku: string;
  maxOccupancy: number;
  bedrooms: number;
  bathrooms: number;
  profile: {
    name: string;
    headline: string;
    description: string;
    unitNumber: string;
    unitType: string;
    area: number;
    floor: number;
    locationInBuilding: string;
    beds: Array<{ name: string; type: string }>;
    rooms: Array<{ name: string }>;
    technical: {
      heating: string | null;
      boiler: string | null;
      water: string | null;
      electrical: string | null;
    };
    wifiDetails: {
      ssid: string;
      password: string;
      routerLocation: string | null;
    };
  };
  operationalInfo: {
    notes: string | null;
    faqs: Array<{ title: string; description: string; category: string }>;
  };
  accessInfo: {
    checkInSteps: CheckInStep[];
  };
}

export interface ResolvedUnit extends UnitRecord {
  hierarchy: {
    city: PropertyLayerRecord | null;
    property: PropertyLayerRecord | null;
    building: PropertyLayerRecord | null;
  };
  inherited: {
    cityName: string;
    propertyName: string;
    fullAddress: string;
    checkOutTime: string;
    checkInSteps: CheckInStep[];
    operationalNotes: Array<{ layer: string; note: string }>;
  };
}

export interface ConversationMessage {
  id: string;
  conversationId: string;
  body: string;
  isIncoming: boolean;
  isSeen: boolean;
  status: string;
  communicationType: string;
  isAutomation: boolean;
  date: string;
  sentBy: string | null;
}

export interface Conversation {
  id: string;
  reservationResourceId: string;
  type: string;
  recipientName: string;
  hasUnreadMessages: boolean;
  latestActivityAt: string;
  messages: ConversationMessage[];
}

export interface KnowledgeEntry {
  resourceId: string;
  status: string;
  aiEligible: boolean;
  latestRevision: {
    revision: number;
    title: string;
    summary: string | null;
    tags: string[];
    bodyMarkdown: string;
    createdAt: string;
    createdBy: string;
  };
  links: Array<{
    resourceType: string;
    resourceId: string;
    linkMode: string;
  }>;
}

export interface CleaningOrRepairJob {
  jobId: number;
  listingExternalId: string;
  unitResourceId: string;
  reservationResourceId: string | null;
  name: string;
  department: "housekeeping" | "maintenance";
  status: "not_started" | "finished" | string;
  statusName: string;
  scheduledDate: string;
  scheduledTime: string;
  finishedAt: string | null;
  assignees: string[];
  notes: string | null;
}

export interface PersonRecord {
  _id: string;
  type: "Team" | "Employee" | "Technician" | "Cleaner" | "Owner" | "Tool" | "System" | string;
  name: string;
  description: string;
  parent: string | null;
  attributes: {
    languages?: string[];
    city?: string;
    availability?: string;
    company?: string;
  };
  contacts: Array<{
    type: string;
    value: string;
  }>;
  status: string;
}

export interface PersonOnDuty {
  id: string;
  name: string;
  type: string;
  teamName: string;
  description: string;
  city: string | null;
  availability: string;
  languages: string[];
  contacts: Array<{ type: string; value: string }>;
  dutyWindow: "now" | "later_today" | "on_call" | "emergency_surcharge";
}

export interface SituationEvent {
  at: string;
  kind: string;
  by: string;
  text: string;
  refs?: {
    reservationResourceId?: string;
    unitResourceId?: string;
  };
}

export interface SituationRecord {
  id: string;
  title: string;
  whatIsGoingOn: string;
  refs: {
    unitResourceIds?: string[];
    reservationResourceIds?: string[];
  };
  whatCanStillHappen: SituationEvent[];
}

export interface CaseSummary {
  id: string;
  title: string;
  unitName: string;
  guestName: string;
  channelName: string;
}

export interface UpcomingGuestMessage {
  id: string;
  at: string;
  text: string;
  source: "conversation" | "situation";
}

export interface GuestCaseBundle {
  caseId: string;
  title: string;
  whatIsGoingOn: string;
  startClockIso: string;
  reservation: Reservation;
  unit: ResolvedUnit;
  initialMessages: ConversationMessage[];
  upcomingGuestMessages: UpcomingGuestMessage[];
  allGuestMessagesFromEmpty: UpcomingGuestMessage[];
  knowledge: KnowledgeEntry[];
}

export interface S01CaseContext {
  now: string;
  reservation: Reservation;
  unit: ResolvedUnit;
  conversation: Conversation;
  knowledge: KnowledgeEntry[];
  openRepairs: CleaningOrRepairJob[];
  recentRepairs: CleaningOrRepairJob[];
  peopleOnDuty: PersonOnDuty[];
  howWeWorkSections: {
    generalRules: string;
    section7: string;
    section11: string;
  };
}

// --- Loaders ---

export function loadReservation(reservationId: string = S01_RESERVATION_ID): Reservation {
  const reservations = readJsonFile<Reservation[]>("reservations.json");
  const found = reservations.find((r) => r.resourceId === reservationId);
  if (!found) {
    throw new Error(`Reservation not found: ${reservationId}`);
  }
  return found;
}

export function loadUnitWithInheritance(unitId: string = S01_UNIT_ID): ResolvedUnit {
  const units = readJsonFile<UnitRecord[]>("units.json");
  const properties = readJsonFile<PropertyLayerRecord[]>("properties.json");

  const unit = units.find((u) => u.resourceId === unitId);
  if (!unit) {
    throw new Error(`Unit not found: ${unitId}`);
  }

  const ancestors = properties.filter((p) => unit.pmsId.startsWith(`${p.pmsId}.`));
  const city = ancestors.find((a) => a.layer === "city") ?? null;
  const property = ancestors.find((a) => a.layer === "property") ?? null;
  const building = ancestors.find((a) => a.layer === "building") ?? null;

  const checkInSteps = [
    ...(property?.accessInfo?.checkInSteps ?? []),
    ...(building?.accessInfo?.checkInSteps ?? []),
    ...(unit.accessInfo?.checkInSteps ?? []),
  ].sort((a, b) => a.order - b.order);

  const operationalNotes: Array<{ layer: string; note: string }> = [];
  if (city?.operationalInfo?.notes) {
    operationalNotes.push({ layer: "city", note: city.operationalInfo.notes });
  }
  if (property?.operationalInfo?.notes) {
    operationalNotes.push({ layer: "property", note: property.operationalInfo.notes });
  }
  if (building?.operationalInfo?.notes) {
    operationalNotes.push({ layer: "building", note: building.operationalInfo.notes });
  }
  if (unit.operationalInfo?.notes) {
    operationalNotes.push({ layer: "unit", note: unit.operationalInfo.notes });
  }

  return {
    ...unit,
    hierarchy: { city, property, building },
    inherited: {
      cityName: city?.city ?? property?.profile?.address?.city ?? "Berlin",
      propertyName: property?.profile?.name ?? unit.profile.name,
      fullAddress: property?.profile?.address?.fullAddress ?? "",
      checkOutTime: property?.houseRules?.checkOutTime ?? "11:00",
      checkInSteps,
      operationalNotes,
    },
  };
}

export function loadConversation(reservationId: string = S01_RESERVATION_ID): Conversation {
  const conversations = readJsonFile<Conversation[]>("conversations.json");
  const found = conversations.find((c) => c.reservationResourceId === reservationId);
  if (!found) {
    throw new Error(`Conversation not found for reservation: ${reservationId}`);
  }
  return found;
}

export function loadLinkedKnowledge(unit: ResolvedUnit): KnowledgeEntry[] {
  const entries = readJsonFile<KnowledgeEntry[]>("knowledge.json");
  const linkedIds = new Set(
    [
      unit.resourceId,
      unit.hierarchy.building?.resourceId,
      unit.hierarchy.property?.resourceId,
      unit.hierarchy.city?.resourceId,
    ].filter((id): id is string => Boolean(id))
  );

  return entries.filter((entry) =>
    entry.links.some((link) => linkedIds.has(link.resourceId))
  );
}

export function loadAiEligibleLinkedKnowledge(
  unit: ResolvedUnit
): KnowledgeEntry[] {
  return loadLinkedKnowledge(unit).filter(
    (entry) => entry.status === "published" && entry.aiEligible
  );
}

export function loadActiveReservationForUnit(
  unitId: string = S01_UNIT_ID
): Reservation | null {
  const reservations = readJsonFile<Reservation[]>("reservations.json");
  const snapshotDate = "2026-11-28";

  const forUnit = reservations.filter(
    (r) =>
      r.unitResourceId === unitId &&
      r.lifecycleState !== "cancelled" &&
      r.lifecycleState !== "completed"
  );

  // 1. Prefer active in-house stay covering 2026-11-28 (e.g. S01 rsv-3eeb36b503f1 Anna Zielińska)
  const duringStay = forUnit.find(
    (r) =>
      r.lifecycleState === "during_stay" ||
      (r.arrivalDate <= snapshotDate && r.departureDate > snapshotDate)
  );
  if (duringStay) return duringStay;

  // 2. Next prefer arrival/departure on 2026-11-28
  const sameDay = forUnit.find(
    (r) => r.arrivalDate === snapshotDate || r.departureDate === snapshotDate
  );
  if (sameDay) return sameDay;

  return forUnit[0] ?? null;
}

const SHORT_DATE_FMT = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});

function formatShortIsoDate(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return isoDate;
  const utcMs = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (Number.isNaN(utcMs)) return isoDate;
  return SHORT_DATE_FMT.format(new Date(utcMs));
}

export function formatReservationStayDates(rsv: Reservation): string {
  return `${formatShortIsoDate(rsv.arrivalDate)} – ${formatShortIsoDate(
    rsv.departureDate
  )}`;
}

export function formatReservationPartySize(rsv: Reservation): string {
  const comp = rsv.guest.composition;
  const total = comp.numberOfGuests;
  const details: string[] = [];
  if (comp.adults > 0) {
    details.push(`${comp.adults} ${comp.adults === 1 ? "adult" : "adults"}`);
  }
  if (comp.children > 0) {
    details.push(
      `${comp.children} ${comp.children === 1 ? "child" : "children"}`
    );
  }
  if (comp.infants > 0) {
    details.push(`${comp.infants} ${comp.infants === 1 ? "infant" : "infants"}`);
  }
  if (comp.pets > 0) {
    details.push(`${comp.pets} ${comp.pets === 1 ? "pet" : "pets"}`);
  }
  if (details.length > 0 && (comp.children > 0 || comp.infants > 0 || comp.pets > 0)) {
    return `${total} ${total === 1 ? "guest" : "guests"} (${details.join(", ")})`;
  }
  return `${total} ${total === 1 ? "guest" : "guests"}`;
}

export function loadUnitRepairs(unitId: string = S01_UNIT_ID): {
  openRepairs: CleaningOrRepairJob[];
  recentRepairs: CleaningOrRepairJob[];
} {
  const jobs = readJsonFile<CleaningOrRepairJob[]>("cleaning_and_repairs.json");
  const maintenanceJobs = jobs.filter(
    (job) => job.unitResourceId === unitId && job.department === "maintenance"
  );

  const openRepairs = maintenanceJobs.filter((job) => job.status !== "finished");
  const recentRepairs = maintenanceJobs
    .filter((job) => job.status === "finished")
    .sort((a, b) => b.scheduledDate.localeCompare(a.scheduledDate));

  return { openRepairs, recentRepairs };
}

export function loadPeopleOnDutySaturday(city: string = "Berlin"): PersonOnDuty[] {
  const people = readJsonFile<PersonRecord[]>("people.json");
  const teamById = new Map<string, string>();
  for (const record of people) {
    if (record.type === "Team") {
      teamById.set(record._id, record.name);
    }
  }

  const results: PersonOnDuty[] = [];

  for (const p of people) {
    if (p.status !== "active") continue;
    if (p.type === "Team" || p.type === "Tool" || p.type === "System" || p.type === "Owner") {
      continue;
    }

    const personCity = p.attributes?.city ?? null;
    if (personCity && personCity !== city && personCity !== "Remote") {
      continue;
    }

    const avail = (p.attributes?.availability ?? "").trim();
    if (!avail) continue;

    const lower = avail.toLowerCase();

    const isWeekdayOnly =
      lower === "weekdays" ||
      lower === "mon to fri" ||
      lower.startsWith("mon to fri 08:00 to 17:00") ||
      lower.includes("not reachable on weekends") ||
      lower.includes("on call this weekend: sophie");

    if (isWeekdayOnly) continue;

    let dutyWindow: PersonOnDuty["dutyWindow"] | null = null;

    if (lower.includes("weekend emergency")) {
      dutyWindow = "emergency_surcharge";
    } else if (lower.includes("on call sat 28.11")) {
      dutyWindow = "on_call";
    } else if (lower.includes("07:00 to 15:00") || lower.includes("sat 09:00 to 17:00")) {
      dutyWindow = "now";
    } else if (lower.includes("every day") || lower.includes("thu to mon")) {
      dutyWindow = "now";
    } else if (lower.includes("late shift 15:00 to 23:00") || lower.includes("night phone 23:00")) {
      dutyWindow = "later_today";
    } else if (lower.includes("sat")) {
      dutyWindow = "now";
    }

    if (!dutyWindow) continue;

    const teamName = p.parent
      ? teamById.get(p.parent) ?? p.description
      : p.type === "Technician"
        ? "External Technician"
        : p.description;

    results.push({
      id: p._id,
      name: p.name,
      type: p.type,
      teamName,
      description: p.description,
      city: personCity,
      availability: avail,
      languages: p.attributes?.languages ?? [],
      contacts: p.contacts ?? [],
      dutyWindow,
    });
  }

  return results;
}

export function loadHowWeWorkSections(): {
  generalRules: string;
  section7: string;
  section11: string;
} {
  const md = fs.readFileSync(path.join(ROOT_DIR, "HOW_WE_WORK.md"), "utf8");

  const extractSection = (headingPattern: RegExp): string => {
    const startMatch = headingPattern.exec(md);
    if (!startMatch) return "";
    const startIdx = startMatch.index;
    const rest = md.slice(startIdx + startMatch[0].length);
    const nextHeading = rest.search(/\n##\s+/);
    const body = nextHeading === -1 ? rest : rest.slice(0, nextHeading);
    return `${startMatch[0]}${body}`.trim();
  };

  return {
    generalRules: extractSection(/^## Rules that hold for most cases/m),
    section7: extractSection(/^## 7\. Something in the flat is broken/m),
    section11: extractSection(/^## 11\. A building emergency at night or on a weekend/m),
  };
}

// --- Multi-Case Situation Loaders ---

export function listCasesWithConversations(): CaseSummary[] {
  const situations = readJsonFile<SituationRecord[]>("situations.json");
  const conversations = readJsonFile<Conversation[]>("conversations.json");
  const reservations = readJsonFile<Reservation[]>("reservations.json");

  const convByRsv = new Map(conversations.map((c) => [c.reservationResourceId, c]));
  const rsvById = new Map(reservations.map((r) => [r.resourceId, r]));

  const summaries: CaseSummary[] = [];

  for (const s of situations) {
    const rsvIds = s.refs?.reservationResourceIds ?? [];
    const matchedRsvId = rsvIds.find((id) => convByRsv.has(id));
    if (!matchedRsvId) continue;

    const rsv = rsvById.get(matchedRsvId);
    if (!rsv) continue;

    summaries.push({
      id: s.id,
      title: s.title,
      unitName: rsv.listingName,
      guestName: rsv.guest.fullName,
      channelName: rsv.channelName,
    });
  }

  return summaries;
}

function resolveSituation(caseId: string): {
  situation: SituationRecord;
  reservationId: string;
  unitId: string;
} {
  const situations = readJsonFile<SituationRecord[]>("situations.json");
  const conversations = readJsonFile<Conversation[]>("conversations.json");
  const convByRsv = new Map(conversations.map((c) => [c.reservationResourceId, c]));

  const normalized = caseId.trim().toUpperCase();
  const situation =
    situations.find((s) => s.id.toUpperCase() === normalized) ?? situations[0];

  const rsvIds = situation.refs?.reservationResourceIds ?? [];
  const reservationId =
    rsvIds.find((id) => convByRsv.has(id)) ?? S01_RESERVATION_ID;
  const reservation = loadReservation(reservationId);
  const unitId =
    situation.refs?.unitResourceIds?.[0] ?? reservation.unitResourceId;

  return { situation, reservationId, unitId };
}

export function loadGuestCaseBundle(
  caseId: string = "S01",
  startClockIso: string = SIMULATION_START_ISO
): GuestCaseBundle {
  const { situation, reservationId, unitId } = resolveSituation(caseId);
  const reservation = loadReservation(reservationId);
  const unit = loadUnitWithInheritance(unitId);
  const conversation = loadConversation(reservationId);
  const knowledge = loadLinkedKnowledge(unit);

  const startMs = new Date(startClockIso).getTime();

  const sortedMessages = [...conversation.messages].sort(
    (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()
  );

  const initialMessages = sortedMessages.filter(
    (m) => new Date(m.date).getTime() < startMs
  );

  // Remaining incoming guest messages from conversations.json (>= startClock)
  const remainingFromConv: UpcomingGuestMessage[] = sortedMessages
    .filter(
      (m) =>
        m.isIncoming &&
        m.sentBy === null &&
        new Date(m.date).getTime() >= startMs
    )
    .map((m) => ({
      id: `conv-${m.id}`,
      at: m.date,
      text: m.body,
      source: "conversation" as const,
    }));

  // Timed future guest messages from situations.json
  const remainingFromSituation: UpcomingGuestMessage[] = (
    situation.whatCanStillHappen ?? []
  )
    .filter((ev) => {
      if (ev.kind !== "guest_message") return false;
      if (
        ev.refs?.reservationResourceId &&
        ev.refs.reservationResourceId !== reservationId
      ) {
        return false;
      }
      return new Date(ev.at).getTime() >= startMs;
    })
    .map((ev, idx) => ({
      id: `sit-${situation.id}-${idx}`,
      at: ev.at,
      text: ev.text,
      source: "situation" as const,
    }));

  const upcomingGuestMessages = [...remainingFromConv, ...remainingFromSituation].sort(
    (a, b) => new Date(a.at).getTime() - new Date(b.at).getTime()
  );

  // All Saturday+ incoming guest messages (for "Empty chat" start mode)
  const satStartMs = new Date("2026-11-28T00:00:00+01:00").getTime();
  const satFromConv: UpcomingGuestMessage[] = sortedMessages
    .filter(
      (m) =>
        m.isIncoming &&
        m.sentBy === null &&
        new Date(m.date).getTime() >= satStartMs
    )
    .map((m) => ({
      id: `empty-conv-${m.id}`,
      at: m.date,
      text: m.body,
      source: "conversation" as const,
    }));

  const allGuestMessagesFromEmpty = [...satFromConv, ...remainingFromSituation].sort(
    (a, b) => new Date(a.at).getTime() - new Date(b.at).getTime()
  );

  return {
    caseId: situation.id,
    title: situation.title,
    whatIsGoingOn: situation.whatIsGoingOn,
    startClockIso,
    reservation,
    unit,
    initialMessages,
    upcomingGuestMessages,
    allGuestMessagesFromEmpty,
    knowledge,
  };
}

export function loadCaseContextForInterpret(caseId: string = "S01"): S01CaseContext {
  const { reservationId, unitId } = resolveSituation(caseId);
  const reservation = loadReservation(reservationId);
  const unit = loadUnitWithInheritance(unitId);
  const conversation = loadConversation(reservationId);
  const knowledge = loadLinkedKnowledge(unit);
  const { openRepairs, recentRepairs } = loadUnitRepairs(unitId);
  const peopleOnDuty = loadPeopleOnDutySaturday(unit.inherited.cityName);
  const howWeWorkSections = loadHowWeWorkSections();

  return {
    now: FIXED_NOW_ISO,
    reservation,
    unit,
    conversation,
    knowledge,
    openRepairs,
    recentRepairs,
    peopleOnDuty,
    howWeWorkSections,
  };
}

export function loadS01Context(): S01CaseContext {
  return loadCaseContextForInterpret("S01");
}
