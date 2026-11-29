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
    checkOutInstructions?: Array<{ name: string; description: string }> | null;
    garbageDisposal?: {
      collectionSchedule?: string | null;
      wasteSeparationInfo?: string | null;
      trashLocationInstructions?: Array<{ name: string; description: string }> | null;
    } | null;
    fireSafetyInstructions?: Array<{ name: string; description: string }> | null;
    firstAidInstructions?: Array<{ name: string; description: string }> | null;
  } | null;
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
  equipmentAndAmenities?: UnitEquipmentItem[];
}

export interface UnitEquipmentItem {
  resourceId: string;
  type: string;
  name: string;
  description: string | null;
  location: string | null;
  brand: string | null;
  model: string | null;
  status: string;
  statusNote: string | null;
  availabilityType: string;
  isOnDemand: boolean;
  notes: string | null;
  suppressed: boolean;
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
  /**
   * "central": team works remotely for Germany and Austria (Guest Communication,
   * Central Ops, Guest Experience, FinOps). "local": on-site partner or local
   * team, only valid for units in `city`.
   */
  coverage?: "central" | "local";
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

export interface HowWeWorkSection {
  /** "Rules", "1" ... "11", or "Not covered here". */
  id: string;
  /** Canonical citation, e.g. "HOW_WE_WORK 7" or "HOW_WE_WORK Rules". */
  citation: string;
  /** Heading text without the leading "## ". */
  heading: string;
  /** Number of numbered steps; "HOW_WE_WORK 7.2" is valid when 2 <= stepCount. */
  stepCount: number;
  /** Bold rule names (only in the general rules section), e.g. "When a case is done". */
  ruleNames: string[];
  /** Full section markdown including the heading. */
  markdown: string;
}

export interface CaseContextForInterpret {
  caseId: string;
  title: string;
  whatIsGoingOn: string;
  now: string;
  reservation: Reservation;
  unit: ResolvedUnit;
  conversation: Conversation;
  /**
   * All knowledge entries linked to the unit or its building, property, city.
   * Includes entries that are not AI-eligible or not published: the
   * interpretation is agent-facing and annotates each entry's status.
   */
  knowledge: KnowledgeEntry[];
  openRepairs: CleaningOrRepairJob[];
  recentRepairs: CleaningOrRepairJob[];
  peopleOnDuty: PersonOnDuty[];
  howWeWork: {
    /** "Rules that hold for most cases" (always included). */
    general: HowWeWorkSection;
    /** Case-relevant numbered sections (and "Not covered here" when relevant). */
    sections: HowWeWorkSection[];
    /** Every section of HOW_WE_WORK.md, used to verify citations. */
    all: HowWeWorkSection[];
  };
}

/** @deprecated Use CaseContextForInterpret. Kept as an alias for compatibility. */
export type S01CaseContext = CaseContextForInterpret;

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

/** Module-private: only used by the loaders below. */
function loadConversation(reservationId: string = S01_RESERVATION_ID): Conversation {
  const conversations = readJsonFile<Conversation[]>("conversations.json");
  const found = conversations.find((c) => c.reservationResourceId === reservationId);
  if (!found) {
    throw new Error(`Conversation not found for reservation: ${reservationId}`);
  }
  return found;
}

/**
 * True when the automatic reply may use the entry: published and marked
 * AI eligible (knowledge entry "What the automatic replies answer").
 */
export function isAiUsableKnowledge(entry: KnowledgeEntry): boolean {
  return entry.status === "published" && entry.aiEligible === true;
}

export function loadLinkedKnowledge(
  unit: ResolvedUnit,
  options: { aiUsableOnly?: boolean } = {}
): KnowledgeEntry[] {
  const all = readJsonFile<KnowledgeEntry[]>("knowledge.json");
  const entries = options.aiUsableOnly ? all.filter(isAiUsableKnowledge) : all;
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

export function loadActiveReservationForUnit(
  unitId: string = S01_UNIT_ID,
  /** Berlin clock time "HH:MM" on the snapshot day; defaults to the real Berlin time of day. */
  atHHMM: string = berlinClockHHMM()
): Reservation | null {
  const reservations = readJsonFile<Reservation[]>("reservations.json");
  const snapshotDate = "2026-11-28";

  const forUnit = reservations.filter(
    (r) =>
      r.unitResourceId === unitId &&
      r.lifecycleState !== "cancelled" &&
      r.lifecycleState !== "completed"
  );

  // 0. Changeover day: one guest leaves, the next arrives. Once the check-out
  //    time of the leaving guest has passed, the flat belongs to the arriving
  //    guest (a guest at the door with a red keypad is the arriving one).
  const leaving = forUnit.find((r) => r.departureDate === snapshotDate);
  const arriving = forUnit.find((r) => r.arrivalDate === snapshotDate);
  if (leaving && arriving && leaving !== arriving) {
    const checkOut = /^\d{2}:\d{2}$/.test(leaving.checkOutTime ?? "") ? leaving.checkOutTime : "10:00";
    return atHHMM >= checkOut ? arriving : leaving;
  }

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

/** Current time of day in Berlin, "HH:MM". */
function berlinClockHHMM(date: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Europe/Berlin",
  }).format(date);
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

/** Module-private: only used by the loaders below. */
function loadUnitRepairs(unitId: string = S01_UNIT_ID): {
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

/** Teams that work remotely for Germany and Austria (not tied to a city). */
const CENTRAL_TEAM_NAMES = new Set([
  "guest_comm_de_at",
  "central_ops",
  "guest_experience",
  "finops",
]);

function teamDisplayName(team: PersonRecord): string {
  // Machine ids like "guest_comm_de_at" carry their readable name in the
  // first sentence of the description ("Guest Communication. Answers ...").
  // The country suffix ("Property Management Germany") is dropped so the
  // name matches the team keys the UI uses; the roster shows the city.
  if (team.name.includes("_")) {
    const firstSentence = team.description.split(".")[0]?.trim();
    if (firstSentence) return firstSentence.replace(/\s+(Germany|Austria)$/, "");
  }
  return team.name;
}

/** Module-private: only used by the loaders below. */
function loadPeopleOnDutySaturday(city: string = "Berlin"): PersonOnDuty[] {
  const people = readJsonFile<PersonRecord[]>("people.json");
  const teamById = new Map<string, PersonRecord>();
  for (const record of people) {
    if (record.type === "Team") {
      teamById.set(record._id, record);
    }
  }

  const results: PersonOnDuty[] = [];

  for (const p of people) {
    if (p.status !== "active") continue;
    if (p.type === "Team" || p.type === "Tool" || p.type === "System" || p.type === "Owner") {
      continue;
    }

    const team = p.parent ? teamById.get(p.parent) ?? null : null;
    const isCentral = team ? CENTRAL_TEAM_NAMES.has(team.name) : false;

    const personCity = p.attributes?.city ?? null;
    if (!isCentral && personCity && personCity !== city && personCity !== "Remote") {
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
    } else if (lower.includes("on call sat 28.11") || lower.includes("on call this weekend")) {
      dutyWindow = "on_call";
    } else if (lower.includes("07:00 to 15:00") || lower.includes("sat 09:00 to 17:00")) {
      dutyWindow = "now";
    } else if (lower.includes("every day") || lower.includes("thu to mon")) {
      dutyWindow = "now";
    } else if (lower.includes("late shift 15:00 to 23:00") || lower.includes("night phone 23:00")) {
      dutyWindow = "later_today";
    } else if (lower.includes("sat") || lower === "weekends") {
      dutyWindow = "now";
    }

    if (!dutyWindow) continue;

    const teamName = team
      ? teamDisplayName(team)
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
      coverage: isCentral ? "central" : "local",
    });
  }

  return results;
}

/**
 * Surnames that are also everyday German words ("weiß" = "I know" / white,
 * "Reiter" = tab / rider, "Sommer" = summer). They are only blocked as
 * "Frau X" / "Herr X" or as the full name, never as a bare token.
 */
const SURNAMES_THAT_ARE_WORDS = new Set(["weiß", "weiss", "reiter", "sommer"]);
/** Generic words in company names that must not be blocked on their own. */
const GENERIC_COMPANY_WORDS = new Set(["haustechnik", "installateur", "berlin", "wien", "gmbh", "und", "co"]);

/**
 * Names and phone numbers a guest-facing reply must not contain (auto-reply
 * leak guard). From people.json: owners, technicians and Property Management
 * staff (full names, phones, bare surnames that are not everyday words).
 * From knowledge entries and operational notes: building management names
 * ("HV Brandl", "Hausverwaltung Pichler", "Hr Sommer"), "Frau/Herr X"
 * mentions, and phone numbers (e.g. a building emergency line).
 */
export function loadInternalTermsForGuestReplies(): string[] {
  const people = readJsonFile<PersonRecord[]>("people.json");
  const teamNameById = new Map(
    people.filter((p) => p.type === "Team").map((t) => [t._id, t.name])
  );
  const terms = new Set<string>();
  const addSurname = (surname: string | undefined) => {
    if (!surname || surname.length < 4) return;
    const lower = surname.toLowerCase();
    if (SURNAMES_THAT_ARE_WORDS.has(lower) || GENERIC_COMPANY_WORDS.has(lower)) return;
    terms.add(surname);
  };

  for (const p of people) {
    const team = p.parent ? teamNameById.get(p.parent) : undefined;
    const isPropertyManager =
      p.type === "Employee" && (team === "property_management_de" || team === "property_management_at");
    if (p.type !== "Owner" && p.type !== "Technician" && !isPropertyManager) continue;

    terms.add(p.name);
    for (const c of p.contacts ?? []) {
      if (c.type === "phone" && c.value) terms.add(c.value);
    }

    const isCompany = /\b(GmbH|AG|KG|Ltd|& Co)\b/.test(p.name);
    if (p.type === "Technician") {
      for (const word of p.name.split(/\s+/)) addSurname(word);
    } else if (!isCompany) {
      const surname = p.name.trim().split(/\s+/).pop();
      if (surname) {
        terms.add(`Herr ${surname}`);
        terms.add(`Frau ${surname}`);
        addSurname(surname);
      }
    }
    const contact = /Contact person ((?:Frau|Herr) [\p{L}-]+)/u.exec(p.description ?? "");
    if (contact) terms.add(contact[1]);
  }

  // Names and numbers mentioned in internal-facing texts.
  const texts: string[] = readJsonFile<KnowledgeEntry[]>("knowledge.json").map(
    (k) => k.latestRevision.bodyMarkdown
  );
  for (const record of [
    ...readJsonFile<PropertyLayerRecord[]>("properties.json"),
    ...readJsonFile<UnitRecord[]>("units.json"),
  ]) {
    if (record.operationalInfo?.notes) texts.push(record.operationalInfo.notes);
  }
  for (const text of texts) {
    for (const m of text.matchAll(/\b(?:HV|Hausverwaltung|Hr|Herr|Fr|Frau)\.?\s+\p{Lu}[\p{L}-]+/gu)) {
      terms.add(m[0]);
      const surname = m[0].split(/\s+/).pop();
      if (/^(HV|Hausverwaltung)/.test(m[0])) addSurname(surname);
    }
    for (const m of text.matchAll(/(?:\+\d{1,3}[ -]?)?\(?\d{2,5}\)?(?:[ -]\d{2,}){1,4}/g)) {
      if (m[0].replace(/\D/g, "").length >= 8) terms.add(m[0].trim());
    }
  }

  return [...terms];
}

// --- HOW_WE_WORK: parsing, per-case selection, citation checks ---

export const HOW_WE_WORK_PREFIX = "HOW_WE_WORK";

/** Parses HOW_WE_WORK.md into its "## " sections with exact citation ids. */
export function loadHowWeWork(): HowWeWorkSection[] {
  const md = fs.readFileSync(path.join(ROOT_DIR, "HOW_WE_WORK.md"), "utf8");
  const chunks = md.split(/^## /m).slice(1);

  return chunks.map((chunk) => {
    const newline = chunk.indexOf("\n");
    const heading = (newline === -1 ? chunk : chunk.slice(0, newline)).trim();
    const body = (newline === -1 ? "" : chunk.slice(newline + 1))
      .replace(/\n-{3,}\s*$/, "")
      .trim();

    const numbered = /^(\d+)\.\s+/.exec(heading);
    const id = numbered
      ? numbered[1]
      : /^Rules that hold for most cases/i.test(heading)
        ? "Rules"
        : heading;

    const stepCount = (body.match(/^\d+\.\s/gm) ?? []).length;
    const ruleNames = [...body.matchAll(/^- \*\*(.+?)\*\*/gm)].map((m) =>
      m[1].replace(/\.$/, "").trim()
    );

    return {
      id,
      citation: `${HOW_WE_WORK_PREFIX} ${id}`,
      heading,
      stepCount,
      ruleNames,
      markdown: `## ${heading}\n\n${body}`.trim(),
    };
  });
}

/**
 * Keyword triggers per HOW_WE_WORK section. They are matched against the
 * situation title, its description, the guest conversation and the guest
 * messages that can still arrive, so a case keeps the same rule set for the
 * whole replay. Matching is word-bounded and case-insensitive.
 */
const HOW_WE_WORK_TRIGGERS: Array<{ id: string; pattern: RegExp }> = [
  { id: "1", pattern: /\b(late check-?out|check(?:ing)?[- ]?out later?|stay until \d{1,2}[:.]\d{2}|later check-?out|check(?:ing)?[- ]?out (?:at|by|around|until) \d{1,2}|leave (?:at|by|around) \d{1,2}[:.]?\d{0,2}|später auschecken|später(?:er)? check-?out)\b/i },
  { id: "2", pattern: /\b(early check-?in|check(?:ing)? in early|come earlier|arrive earlier|earlier arrival|arrive early)\b/i },
  { id: "3", pattern: /\b(stay longer|one more (?:week|night)|extend(?:ed|ing)?|extension)\b/i },
  { id: "4", pattern: /\b(parking|park (?:the|a|our|my) car|garage|by car|rental car)\b/i },
  { id: "5", pattern: /\b(cot|travel cot|baby cot|crib|high chair|washing machine|towels|missing item)\b/i },
  { id: "6", pattern: /\b(code (?:does ?n[o']t|doesn't|is not|isn't|won't) work|(?:we are|i am|i'm|we're|standing) at the door|code geht nicht|code funktioniert nicht|vor der tür|cannot get in|can't get in|locked out|does not open|doesn't open|keypad|key ?box|backup key|door code|smart lock|blinks red)\b/i },
  { id: "7", pattern: /\b(eau chaude|chauffage|agua caliente|calefacci[oó]n|acqua calda|riscaldamento|air ?con\w*|a\/c|ac unit|klimaanlage|klima|kaputt|defekt|broken|not working|does not work|doesn't work|out of order|defect(?:ive)?|boiler|gastherme|heating|hot water|cold shower|ice cold|radiators?|smoke detector|beeps?|beeping|mou?ld|leak(?:s|ing)?|repair|technician|F\.?\d{2})\b/i },
  { id: "8", pattern: /\b(wi-?fi|internet|router|wlan|fritz!?box|vodafone)\b/i },
  { id: "9", pattern: /\b(not clean|dirty|unclean|stains?|not cleaned|has(?:n't| not) been cleaned|beds? (?:are |is )?not made|not made up|(?:luggage|things|belongings) (?:from|of) (?:the )?(?:other|previous|last) guests?|nicht sauber|nicht geputzt|schmutzig|dreckig|nicht gemacht|pas propre|sucio|sporco)\b/i },
  { id: "10", pattern: /\b(move to another|another (?:flat|apartment)|relocat\w*|double[- ]?book\w*|doppelbuchung|hotel|move us|moving out|other (?:guests|people) (?:are )?(?:already )?in|someone (?:else )?(?:is )?(?:already )?(?:in|staying in) (?:the|our|my) (?:flat|apartment)|already occupied)\b/i },
  { id: "11", pattern: /\b(no heating|heating|hot water|radiators?|no water|power cut|power outage|lift|elevator|house door|whole building|water from the ceiling|central heating)\b/i },
  { id: "Not covered here", pattern: /\b(bed ?bugs?|bites|pests?|insects?|cockroach(?:es)?|mice|noise|loud|music|party|police|dogs?|pets?)\b/i },
];

/**
 * Picks the HOW_WE_WORK sections relevant to a case (by keyword triggers). The general rules are
 * always returned separately. When no trigger matches, every section is
 * returned so the model is never left without rules.
 */
/** Ids of the HOW_WE_WORK sections whose keyword triggers match `text`, in section order. */
export function matchHowWeWorkSectionIds(text: string): string[] {
  return HOW_WE_WORK_TRIGGERS.filter((t) => t.pattern.test(text)).map((t) => t.id);
}

/** Module-private: only used by the loaders below. */
function selectHowWeWorkSections(caseText: string): {
  general: HowWeWorkSection;
  sections: HowWeWorkSection[];
  all: HowWeWorkSection[];
} {
  const all = loadHowWeWork();
  const general = all.find((s) => s.id === "Rules");
  if (!general) {
    throw new Error("HOW_WE_WORK.md: section 'Rules that hold for most cases' not found");
  }

  const matchedIds = new Set(
    HOW_WE_WORK_TRIGGERS.filter((t) => t.pattern.test(caseText)).map((t) => t.id)
  );

  const others = all.filter((s) => s.id !== "Rules");
  const matched = others.filter((s) => matchedIds.has(s.id));
  const sections = matched.length > 0 ? matched : others;

  return { general, sections, all };
}

export interface CitationSources {
  howWeWork: HowWeWorkSection[];
  knowledgeTitles: string[];
  unit: ResolvedUnit;
  /**
   * Job ids from data/cleaning_and_repairs.json that may be cited as
   * "cleaning_and_repairs #<jobId>" (e.g. the repairs and learned notes that
   * were shown to the model). A job id is only accepted when it is listed
   * here, so a learned note never passes as a HOW_WE_WORK citation and an
   * invented job number is flagged.
   */
  repairJobIds?: number[];
}

/** Canonical citation of a repair job record in data/cleaning_and_repairs.json. */
export function repairJobCitation(jobId: number): string {
  return `cleaning_and_repairs #${jobId}`;
}

/**
 * Job id of a citation of the form "cleaning_and_repairs #<jobId>" (also
 * accepted inside "Learned note (cleaning_and_repairs #<jobId>)"), or null.
 * "LEARNED:<caseId>" and any other form return null.
 */
export function parseRepairJobCitation(value: string): number | null {
  const m = /^(?:Learned note\s*\(\s*)?cleaning_and_repairs\s*#\s*(\d+)\s*\)?$/i.exec(
    value.trim()
  );
  return m ? Number(m[1]) : null;
}

/** True when a job with this id exists in data/cleaning_and_repairs.json. */
export function repairJobExists(jobId: number): boolean {
  try {
    return readJsonFile<CleaningOrRepairJob[]>("cleaning_and_repairs.json").some(
      (job) => job.jobId === jobId
    );
  } catch {
    return false;
  }
}

export interface CitationCheckResult {
  valid: boolean;
  /** Canonical form of the citation(s), joined with "; ". */
  normalized: string;
  /** Parts that could not be matched to a source. */
  invalidParts: string[];
}

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function stripQuotes(value: string): string {
  return value.replace(/^["'\u201c\u201e\u2018]+|["'\u201d\u2019]+$/g, "").trim();
}

/**
 * Checks that a rule citation names an existing source:
 * - "HOW_WE_WORK 7" or "HOW_WE_WORK 7.2" (section and step must exist)
 * - "HOW_WE_WORK Rules" or "HOW_WE_WORK Rules: <bold rule name>"
 * - "HOW_WE_WORK Not covered here"
 * - the exact title of a knowledge entry passed in `knowledgeTitles`
 * - "Operational notes: <unit|building|property|city> (<resourceId>)" for a
 *   layer of this unit that has notes
 * - "cleaning_and_repairs #<jobId>" (or "Learned note (cleaning_and_repairs
 *   #<jobId>)") when the job id is in `repairJobIds`; normalized to
 *   "cleaning_and_repairs #<jobId>". "LEARNED:<caseId>" is never valid.
 * Several citations may be separated by ";".
 */
export function checkRuleCitation(rule: string, sources: CitationSources): CitationCheckResult {
  // Split on ";" always, and on "," / " and " only right before another
  // "HOW_WE_WORK" (knowledge titles and rule names contain commas).
  const parts = rule
    .split(";")
    .flatMap((p) => p.split(/\s*,\s*(?=HOW[_ ]WE[_ ]WORK\b)|\s+and\s+(?=HOW[_ ]WE[_ ]WORK\b)/i))
    // The prompt labels entries as `Knowledge entry: "<title>"`; a model that
    // copies the label still cites the title.
    .map((p) =>
      stripQuotes(
        normalizeWhitespace(p)
          .replace(/^knowledge entry:\s*/i, "")
          // ... and its id: `"<title>" (kne-…)`.
          .replace(/\s*\(kne-[0-9a-f]+\)\s*$/i, "")
      )
    )
    .filter(Boolean);

  const normalized: string[] = [];
  const invalidParts: string[] = [];

  const sectionById = new Map(sources.howWeWork.map((s) => [s.id.toLowerCase(), s]));
  const titleByLower = new Map(
    sources.knowledgeTitles.map((t) => [normalizeWhitespace(t).toLowerCase(), t])
  );
  const layers: Record<string, { resourceId: string; hasNotes: boolean } | null> = {
    unit: { resourceId: sources.unit.resourceId, hasNotes: Boolean(sources.unit.operationalInfo?.notes) },
    building: sources.unit.hierarchy.building
      ? {
          resourceId: sources.unit.hierarchy.building.resourceId,
          hasNotes: Boolean(sources.unit.hierarchy.building.operationalInfo?.notes),
        }
      : null,
    property: sources.unit.hierarchy.property
      ? {
          resourceId: sources.unit.hierarchy.property.resourceId,
          hasNotes: Boolean(sources.unit.hierarchy.property.operationalInfo?.notes),
        }
      : null,
    city: sources.unit.hierarchy.city
      ? {
          resourceId: sources.unit.hierarchy.city.resourceId,
          hasNotes: Boolean(sources.unit.hierarchy.city.operationalInfo?.notes),
        }
      : null,
  };

  for (const part of parts) {
    const hww = /^HOW[_ ]WE[_ ]WORK\s*(?:§|section)?\s*(.+)$/i.exec(part);
    if (hww) {
      // "HOW_WE_WORK 7.2 (Template 7)" -> drop a trailing parenthetical.
      const ref = hww[1].replace(/\s*\([^)]*\)\s*$/, "").trim();

      // "7", "7.2", "7.2 and 7.3", "7.2, 7.3", optionally ": <section heading>".
      const list =
        /^(\d+(?:\.\d+)?(?:\s*(?:,|\band\b|&|\/)\s*\d+(?:\.\d+)?)*)\s*(?:[:\-\u2013\u2014]\s*(.+))?$/i.exec(ref);
      if (list) {
        const refs = list[1].split(/\s*(?:,|\band\b|&|\/)\s*/i).filter(Boolean);
        const headingText = list[2] ? stripQuotes(list[2]).replace(/[.:]$/, "").toLowerCase() : null;
        const resolved: string[] = [];
        let ok = true;
        for (const r of refs) {
          const [sectionId, stepText] = r.split(".");
          const section = sectionById.get(sectionId);
          const step = stepText ? Number(stepText) : null;
          if (!section || (step !== null && !(step >= 1 && step <= section.stepCount))) {
            ok = false;
            break;
          }
          if (headingText) {
            const title = section.heading.replace(/^\d+\.\s*/, "").toLowerCase();
            const matches =
              headingText.length >= 4 && (title.includes(headingText) || headingText.includes(title));
            if (!matches) {
              ok = false;
              break;
            }
          }
          resolved.push(`${HOW_WE_WORK_PREFIX} ${sectionId}${step !== null ? `.${step}` : ""}`);
        }
        if (ok && resolved.length > 0) normalized.push(...resolved);
        else invalidParts.push(part);
        continue;
      }

      const rules = /^(?:general\s+)?rules(?:\s+that hold for most cases)?(?:\s*[:\-\u2013\u2014]\s*(.+))?$/i.exec(ref);
      if (rules) {
        const general = sectionById.get("rules");
        const name = rules[1] ? stripQuotes(rules[1]).replace(/\.$/, "").toLowerCase() : null;
        if (!general) {
          invalidParts.push(part);
        } else if (!name) {
          normalized.push(`${HOW_WE_WORK_PREFIX} Rules`);
        } else {
          const canonical = general.ruleNames.find((r) => r.toLowerCase() === name);
          if (canonical) normalized.push(`${HOW_WE_WORK_PREFIX} Rules: ${canonical}`);
          else invalidParts.push(part);
        }
        continue;
      }

      const named = sectionById.get(ref.toLowerCase());
      if (named && !/^\d+$/.test(named.id)) {
        normalized.push(named.citation);
        continue;
      }
      invalidParts.push(part);
      continue;
    }

    const title = titleByLower.get(part.toLowerCase());
    if (title) {
      normalized.push(title);
      continue;
    }

    const jobId = parseRepairJobCitation(part);
    if (jobId !== null) {
      if (sources.repairJobIds?.includes(jobId)) {
        normalized.push(repairJobCitation(jobId));
      } else {
        invalidParts.push(part);
      }
      continue;
    }

    const notes = /^Operational notes:\s*(unit|building|property|city)\s*\(([a-z]{3}-[0-9a-f]+)\)$/i.exec(part);
    if (notes) {
      const layer = layers[notes[1].toLowerCase()];
      if (layer && layer.resourceId === notes[2] && layer.hasNotes) {
        normalized.push(`Operational notes: ${notes[1].toLowerCase()} (${layer.resourceId})`);
        continue;
      }
    }

    invalidParts.push(part);
  }

  return {
    valid: parts.length > 0 && invalidParts.length === 0,
    normalized: normalized.join("; "),
    invalidParts,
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

/**
 * Thrown when a case id names no situation, or a situation without a guest
 * conversation. Callers must validate ids (see findCaseIdWithConversation)
 * or pick an explicit default; there is no silent fallback to S01.
 */
export class CaseNotFoundError extends Error {
  readonly caseId: string;
  constructor(caseId: string, detail: string) {
    super(`Case not found: ${caseId} (${detail})`);
    this.name = "CaseNotFoundError";
    this.caseId = caseId;
  }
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
  const situation = situations.find((s) => s.id.toUpperCase() === normalized);
  if (!situation) {
    throw new CaseNotFoundError(caseId, "unknown case id");
  }

  const rsvIds = situation.refs?.reservationResourceIds ?? [];
  const reservationId = rsvIds.find((id) => convByRsv.has(id));
  if (!reservationId) {
    throw new CaseNotFoundError(caseId, "case has no guest conversation");
  }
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

/**
 * Returns the canonical situation id (e.g. "S03") when the case exists and
 * has a guest conversation, otherwise null. Unlike the internal resolver it
 * never falls back to S01.
 */
export function findCaseIdWithConversation(caseId: string): string | null {
  const normalized = caseId.trim().toUpperCase();
  const match = listCasesWithConversations().find((c) => c.id.toUpperCase() === normalized);
  return match ? match.id : null;
}

/**
 * Interpretation context for a live guest session (stay view -> Support):
 * the bound unit and its reservation, the live chat as the conversation, and
 * every HOW_WE_WORK section, so the plan follows whichever rule fits the
 * request instead of a keyword preselection. `nowIso` is the case clock
 * (snapshot day, current Berlin time).
 */
export function loadLiveContextForInterpret(params: {
  caseKey: string;
  unitId: string;
  reservationId: string | null;
  messages: Array<{ id: string; role: "user" | "assistant" | "team"; text: string; timestamp: string }>;
  nowIso: string;
}): CaseContextForInterpret {
  const unit = loadUnitWithInheritance(params.unitId);
  const reservation =
    (params.reservationId && params.reservationId !== "walk-in"
      ? tryLoadReservation(params.reservationId)
      : null) ?? loadActiveReservationForUnit(params.unitId);
  if (!reservation) {
    throw new Error(`No reservation for unit ${params.unitId}`);
  }
  const day = params.nowIso.slice(0, 10);
  const conversation: Conversation = {
    id: `live-${params.caseKey}`,
    reservationResourceId: reservation.resourceId,
    type: "live_chat",
    recipientName: reservation.guest.fullName,
    hasUnreadMessages: false,
    latestActivityAt: params.nowIso,
    messages: params.messages.map((m) => ({
      id: m.id,
      conversationId: `live-${params.caseKey}`,
      body: m.text,
      isIncoming: m.role === "user",
      isSeen: true,
      status: "sent",
      communicationType: "live_chat",
      isAutomation: m.role === "assistant",
      date: /^\d{2}:\d{2}$/.test(m.timestamp) ? `${day}T${m.timestamp}:00+01:00` : params.nowIso,
      sentBy: m.role === "user" ? null : m.role === "assistant" ? "Auto-reply" : "Arbio team",
    })),
  };
  const guestText = params.messages.filter((m) => m.role === "user").map((m) => m.text).join("\n");
  const all = loadHowWeWork();
  const general = all.find((s) => s.id === "Rules");
  if (!general) throw new Error("HOW_WE_WORK.md: section 'Rules that hold for most cases' not found");
  const { openRepairs, recentRepairs } = loadUnitRepairs(params.unitId);

  return {
    caseId: params.caseKey,
    title: `Live guest request at ${unit.profile.name}`,
    whatIsGoingOn: `Guest ${reservation.guest.fullName} wrote in the live chat (see the transcript): ${guestText.replace(/\s+/g, " ").slice(0, 400)}`,
    now: params.nowIso,
    reservation,
    unit,
    conversation,
    knowledge: loadLinkedKnowledge(unit),
    openRepairs,
    recentRepairs,
    peopleOnDuty: loadPeopleOnDutySaturday(unit.inherited.cityName),
    howWeWork: { general, sections: all.filter((s) => s.id !== "Rules"), all },
  };
}

function tryLoadReservation(reservationId: string): Reservation | null {
  try {
    return loadReservation(reservationId);
  } catch {
    return null;
  }
}

export function loadCaseContextForInterpret(
  caseId: string = "S01",
  extraCaseText: string[] = []
): CaseContextForInterpret {
  const { situation, reservationId, unitId } = resolveSituation(caseId);
  const reservation = loadReservation(reservationId);
  const unit = loadUnitWithInheritance(unitId);
  const conversation = loadConversation(reservationId);
  const knowledge = loadLinkedKnowledge(unit);
  const { openRepairs, recentRepairs } = loadUnitRepairs(unitId);
  const peopleOnDuty = loadPeopleOnDutySaturday(unit.inherited.cityName);

  const caseText = [
    situation.title,
    situation.whatIsGoingOn,
    // Automated messages (booking confirmation, check-in guide with door and
    // wifi details) would match almost every section, so only human and
    // guest messages count.
    ...conversation.messages.filter((m) => !m.isAutomation).map((m) => m.body),
    ...(situation.whatCanStillHappen ?? [])
      .filter((ev) => ev.kind === "guest_message")
      .map((ev) => ev.text),
    ...extraCaseText,
  ].join("\n");
  const howWeWork = selectHowWeWorkSections(caseText);

  return {
    caseId: situation.id,
    title: situation.title,
    whatIsGoingOn: situation.whatIsGoingOn,
    now: FIXED_NOW_ISO,
    reservation,
    unit,
    conversation,
    knowledge,
    openRepairs,
    recentRepairs,
    peopleOnDuty,
    howWeWork,
  };
}
