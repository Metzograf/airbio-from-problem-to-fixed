/**
 * Parallel-ticket playbooks for the Case Roadmap.
 *
 * Every fact in this file must come from `data/*.json`, `HOW_WE_WORK.md`,
 * `SITUATIONS.md` or `ARBIO_README.md` (AGENTS.md "Data Integrity"). Rule
 * citations use the exact HOW_WE_WORK section and step (e.g. `HOW_WE_WORK 7.2`),
 * the exact heading for the general rules (`HOW_WE_WORK Rules that hold for
 * most cases (Compensation)`), or the knowledge entry title.
 *
 * This module is imported by client components, so it does NOT import the raw
 * JSON files (units.json holds key box codes and wifi passwords that must not
 * be bundled into the browser). The few facts it needs are mirrored below with
 * their source id, so they can be checked against the data by hand.
 * Imports only lib/keyword-match.ts (pure keyword lists, no data) and
 * lib/safety-verdicts.ts (per-message safety verdicts), so the safety
 * detection is the same as the guest chat guard.
 */

import {
  classifySafetyTier,
  containsAnyKeyword,
  normalizeForMatch,
} from "@/lib/keyword-match";
import { verdictsInText } from "@/lib/safety-verdicts";

export type ProblemPatternId =
  | "heating_unit_failure"
  | "building_utility_outage"
  | "connectivity_outage"
  | "health_or_relocation"
  /** Something in the flat is broken (HOW_WE_WORK 7), not heating or wifi. */
  | "appliance_or_fixture_issue"
  /**
   * Someone may be in danger (gas smell, smoke, fire, sparks, water from the
   * ceiling): HOW_WE_WORK 11 (danger first, emergency services, Property
   * Management lead on duty, first message within 5 minutes).
   */
  | "safety_emergency"
  /** Safe default: triage by Guest Communication, no specific repair plan. */
  | "general_triage";

/**
 * `bridge` and `repair` are the two guest-relevant tracks. `comms` (guest
 * updates) and `internal` (owner, compensation, approvals) never reach the
 * guest card.
 */
export type TicketTrack = "bridge" | "repair" | "comms" | "internal";
export type TicketStatus =
  | "queued"
  | "in_progress"
  | "waiting_external"
  | "blocked"
  | "done";

export type ArbioTeam =
  | "Guest Communication"
  | "Property Management"
  | "Central Ops"
  | "Guest Experience";

export interface ParallelTicket {
  id: string;
  track: TicketTrack;
  team: ArbioTeam;
  owner: string;
  title: string;
  detail: string;
  status: TicketStatus;
  dueLabel: string;
  rule: string;
  /** Internal-only notes (budget, owner approval, surcharge) — never shown to guest */
  internalNote?: string;
  /** Short reason when auto-adapted by a live event */
  adaptedReason?: string;
  /** What milestone/message this ticket unlocks on the Guest Progress Card */
  guestMilestoneEffect: string;
  /**
   * Internal-only ticket (owner, compensation, approvals). Status changes never
   * reach the guest card and it does not count towards "all bridge work done".
   */
  internalOnly?: boolean;
  /**
   * Explicit guest visibility. `false` keeps the ticket off every guest view.
   * When missing, `isGuestVisibleTicket` decides (internalOnly, track, team).
   */
  guestVisible?: boolean;
  /** Minutes after dispatch for an internal due time. Only set from data-backed times. */
  dueOffsetMin?: number;
  /** ISO timestamp computed from `dueOffsetMin` (operator countdown only). */
  dueAt?: string;
  /** Confirmed, data-backed time for the guest (for example "Today 16:00"). Never an estimate. */
  windowLabel?: string;
  /** Short guest-facing noun phrase. Must contain only facts from data/. */
  guestText?: string;
  /** Concrete action the guest can take right now, from data/ only. */
  guestAction?: string;
  /** True when this ticket is a contingency (for example a replacement flat check). */
  isPlanB?: boolean;
  /**
   * Guest-facing Plan B line. Only set once the option is actually held
   * (HOW_WE_WORK 10.4) and approved by Guest Communication; the playbooks
   * never set it.
   */
  planBText?: string;
  /**
   * True while the owner follows the Saturday roster (`ownerForTeamAt`), so
   * the live store can move the ticket at a shift change. Cleared when an
   * operator sets the owner or team by hand.
   */
  shiftOwned?: boolean;
  /**
   * The team the playbook planned for this ticket, kept when another team
   * carries it outside that team's hours (Central Ops after 17:00).
   */
  plannedTeam?: ArbioTeam;
}

export interface GuestProgressState {
  patternId: ProblemPatternId;
  /** Plain, reassuring guest-facing pattern name (`guestPatternLabel`, no internal plan name) */
  patternLabel: string;
  /** 0 = Reported, 1 = Cause found, 2 = Help on the way, 3 = Fixed, 4 = Confirmed by you */
  currentStep: number;
  reportedTime: string;
  causeFoundTime?: string;
  helpOnTheWayTime?: string;
  previousHelpWindow?: string;
  fixedTime?: string;
  confirmedTime?: string;
  /** Lime "What you can do right now" comfort bridge */
  nowCardEyebrow: string;
  nowCardBody: string;
  /** Guest-safe live status summary (never mentions costs, owners, or team names) */
  guestStatusLine: string;
  /** Guest-safe checklist of what is actively happening in parallel */
  guestActiveSteps: Array<{
    id: string;
    label: string;
    state: "done" | "active" | "upcoming";
    timeWindow?: string;
    previousTimeWindow?: string;
  }>;
  /** When true, guest sees "Confirm resolved" / "Still need help" action inside card */
  awaitingGuestConfirmation: boolean;
  /** Revision counter so the UI can highlight fresh updates */
  updateCount: number;
  lastUpdatedAt: string;
  lastUpdateNotice?: string;
}

export interface OperationalEvent {
  id: string;
  at: string;
  timeShort: string;
  kind: "human_takeover" | "technician_update" | "owner_update" | "plan_pivot" | "resolution";
  label: string;
  description: string;
  /** Optional message posted by Guest Communication into the guest chat */
  teamMessage?: string;
  /**
   * Guest Communication person on shift at the event time (`ownerForTeamAt`),
   * so a 16:45 message is not signed by the 07:00 to 15:00 shift.
   */
  teamMessageAuthor?: string;
  /**
   * Events that must be applied first. The data has no separate "technician
   * came" step, so the S01 16:45 note is gated on the 11:40 offer and is
   * labelled as conditional (`requiresNote`).
   */
  requiresEventIds?: string[];
  /** Operator-facing reason shown while `requiresEventIds` are missing. */
  requiresNote?: string;
  /**
   * HH:MM of the scripted guest message (SITUATIONS.md "What can still
   * happen") this team message answers. The predefined UI releases the event
   * only after that guest message; the live store does not enforce it.
   */
  answersGuestMessageAt?: string;
}

export interface PatternBlueprint {
  patternId: ProblemPatternId;
  patternLabel: string;
  scope: "reservation" | "unit" | "building";
  severity: "urgent" | "high" | "medium" | "low";
  humanIntroMessage: string;
  initialTickets: ParallelTicket[];
  initialProgress: Omit<GuestProgressState, "reportedTime" | "lastUpdatedAt">;
  operationalEvents: OperationalEvent[];
  /** Operator-only one-line summary of the plan (never guest copy). */
  operatorSummary?: string;
}

// ---------------------------------------------------------------------------
// Directory mirrored from the data (source ids in comments)
// ---------------------------------------------------------------------------

export type CaseCity = "Berlin" | "Wien";

/**
 * Unit name -> city. Source: data/units.json `pmsId` prefix
 * (7001 = Berlin cty-a263a36bd223, 7002 = Wien cty-5ae143367104).
 */
const UNIT_CITY: Record<string, CaseCity> = {
  "Lindenhof Studio 11": "Berlin", // unt-04d1cfc2733a
  "Lindenhof Balcony 21": "Berlin", // unt-6afae923ccc8
  "Lindenhof Garden Flat 02": "Berlin", // unt-f781c5368a2e
  "Lindenhof Loft 31": "Berlin", // unt-a80ad179fd0b
  "Kanalblick Loft": "Berlin", // unt-01c572fed84c
  "Kanalblick Work and Stay": "Berlin", // unt-467bd4d4d64f
  "Hofgarten Classic 3": "Wien", // unt-a3bd2dc97b50
  "Hofgarten Family 7": "Wien", // unt-7c8c5824772c
  "Hofgarten Penthouse": "Wien", // unt-f7264edf7620
  "Stadtbahn Studio": "Wien", // unt-cab3955b7c25
};

/**
 * Back building (Hinterhaus) flats with their own gas boiler.
 * Source: bld-650cdd7b0c00 notes, knowledge "Lindenhof: heating and hot water".
 */
const OWN_BOILER_UNITS = new Set(["Lindenhof Loft 31", "Lindenhof Garden Flat 02"]);

export function cityForUnit(unitName: string): CaseCity | null {
  if (UNIT_CITY[unitName]) return UNIT_CITY[unitName];
  const lower = unitName.toLowerCase();
  if (lower.includes("hofgarten") || lower.includes("stadtbahn")) return "Wien";
  if (lower.includes("lindenhof") || lower.includes("kanalblick")) return "Berlin";
  return null;
}

interface LocalStaff {
  /** Property Management person on call this weekend */
  pmOnCall: string;
  pmOnCallNote: string;
  /** Default technician for heating / plumbing in that city */
  technician: string;
  technicianNote: string;
  cleaningPartner: string;
}

/** Source: data/people.json (ids in comments). Weekend of Sat 28.11.2026. */
const LOCAL_STAFF: Record<CaseCity, LocalStaff> = {
  Berlin: {
    pmOnCall: "Sophie Wendt", // ee1603d1d91df0af67ac0065
    pmOnCallNote:
      "Sophie Wendt (Field Ops Berlin) is on call Sat 28.11. and Sun 29.11., has a car and the spare keys box. Jonas Albrecht (Property Manager Berlin) works Mon to Fri.",
    technician: "Haustechnik Kowalczyk", // b70fe5232d0d2703da973a5d
    technicianNote:
      "Haustechnik Kowalczyk: Mon to Fri 07:00 to 16:00, weekend emergency service with surcharge (call out 180 EUR plus hours).",
    cleaningPartner: "CleanCrew Berlin", // 2aec7d45f8cb75e49400c780
  },
  Wien: {
    pmOnCall: "Katharina Gruber", // 0f4b0b0bd3d1d4ea1f71edbf
    pmOnCallNote:
      "Katharina Gruber (Property Manager Vienna) is on call this weekend. Stefan Huber (Field Ops Vienna) is not reachable on weekends.",
    technician: "Installateur Wagner", // 7e44e81f4cea178f780ffa7e
    technicianNote:
      "Installateur Wagner (plumbing, heating, appliances, Vienna): Mon to Fri 07:30 to 16:30, Sat 08:00 to 12:00.",
    cleaningPartner: "Sauber & Co Wien", // fb7bdca5867c9faacdfdf684
  },
};

/** City-neutral fallback when the unit's city is unknown: team labels, no names. */
const UNKNOWN_CITY_STAFF: LocalStaff = {
  pmOnCall: "Property Management on call",
  pmOnCallNote:
    "City unknown: assign the Property Management person on call for the unit's city (people.json).",
  technician: "Local technician",
  technicianNote: "City unknown: pick the technician for the unit's city (people.json).",
  cleaningPartner: "Local cleaning partner",
};

/** Central teams, not tied to a city. Source: data/people.json. */
const CENTRAL = {
  /** 80204b2637f39f058f9823c3, GC early shift Sat/Sun 07:00 to 15:00 (de, en) */
  guestCommunication: "Lena Hartmann",
  guestCommunicationNote:
    "Lena Hartmann works the early shift 07:00 to 15:00 (de, en). Tomás Ribeiro takes over 15:00 to 23:00 (en, pt, es; no German). Marek Nowak has the night phone 23:00 to 07:00.",
  /** b98583a0916569eacd8924b7, Central Ops: calendar, availability, relocations; Sat 09:00 to 17:00 */
  centralOps: "Felix Brandt",
  /** 326e4d325e96b1ed479694dd, Guest Experience, Mon to Fri only */
  guestExperience: "Priya Menon",
} as const;

function staffFor(city: CaseCity | null): LocalStaff {
  return city ? LOCAL_STAFF[city] : UNKNOWN_CITY_STAFF;
}

// ---------------------------------------------------------------------------
// Shift-aware owners (Saturday 28.11.2026 roster, data/people.json)
// ---------------------------------------------------------------------------

/**
 * Saturday roster mirrored from data/people.json:
 * - Guest Communication: Lena Hartmann 07:00 to 15:00 (80204b2637f39f058f9823c3,
 *   de/en), Tomás Ribeiro 15:00 to 23:00 (ce9f5895823b3860b75d7bc8, en/pt/es),
 *   Marek Nowak night phone 23:00 to 07:00, Fri to Sun (17f8847be6bf83c9f64c669a).
 * - Central Ops: Felix Brandt Sat 09:00 to 17:00 (b98583a0916569eacd8924b7).
 * - Property Management: on call all weekend (Berlin Sophie Wendt, Wien
 *   Katharina Gruber).
 * - Guest Experience: Priya Menon, Mon to Fri only.
 */
const ROSTER = {
  gcEarly: { name: "Lena Hartmann", from: 7 * 60, to: 15 * 60 },
  gcLate: { name: "Tomás Ribeiro", from: 15 * 60, to: 23 * 60 },
  gcNight: { name: "Marek Nowak" },
  centralOps: { name: "Felix Brandt", from: 9 * 60, to: 17 * 60 },
} as const;

export interface ShiftOwner {
  /** Person who owns the work at that time. */
  owner: string;
  /** Team that carries the work at that time (can differ from the planned team). */
  team: ArbioTeam;
  /** False when the planned team is not on shift and another team carries it. */
  onShift: boolean;
  /** Operator-only note with the roster source; set when it matters. */
  note?: string;
}

/** "HH:MM" -> minutes after midnight, or null when it is not a clock time. */
function clockMinutes(hhmm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

function normalizeCity(city: string | null | undefined): CaseCity | null {
  if (!city) return null;
  const lower = city.trim().toLowerCase();
  if (lower === "berlin") return "Berlin";
  if (lower === "wien" || lower === "vienna") return "Wien";
  return null;
}

/**
 * Who owns a team's work at a Berlin HH:MM on the Saturday roster. Pure and
 * data-import free (facts mirrored above). Used by the live store for ticket
 * owners and by the predefined case for the team speaker of events.
 * - Guest Communication: Lena 07:00 to 15:00, Tomás 15:00 to 23:00, Marek
 *   23:00 to 07:00 (night phone).
 * - Central Ops: Felix 09:00 to 17:00; outside these hours Guest
 *   Communication (person on shift) carries the availability check, and the
 *   note says so.
 * - Property Management: the city's person on call (no hours in the data).
 * - Guest Experience: Priya Menon, Mon to Fri only (`onShift: false`).
 * An unreadable time falls back to the day roster.
 */
export function ownerForTeamAt(
  team: ArbioTeam,
  city: CaseCity | string | null | undefined,
  hhmm: string
): ShiftOwner {
  const minutes = clockMinutes(hhmm);
  const gcOwner = (): ShiftOwner => {
    if (minutes === null || (minutes >= ROSTER.gcEarly.from && minutes < ROSTER.gcEarly.to)) {
      return { owner: ROSTER.gcEarly.name, team: "Guest Communication", onShift: true };
    }
    if (minutes >= ROSTER.gcLate.from && minutes < ROSTER.gcLate.to) {
      return {
        owner: ROSTER.gcLate.name,
        team: "Guest Communication",
        onShift: true,
        note: "Late shift 15:00 to 23:00 (people.json): Tomás Ribeiro speaks en, pt, es, no German.",
      };
    }
    return {
      owner: ROSTER.gcNight.name,
      team: "Guest Communication",
      onShift: true,
      note: "Night phone 23:00 to 07:00, Fri to Sun (people.json): one person on call by phone, messages wait until 07:00.",
    };
  };

  switch (team) {
    case "Guest Communication":
      return gcOwner();
    case "Central Ops": {
      if (
        minutes === null ||
        (minutes >= ROSTER.centralOps.from && minutes < ROSTER.centralOps.to)
      ) {
        return { owner: ROSTER.centralOps.name, team: "Central Ops", onShift: true };
      }
      const gc = gcOwner();
      return {
        owner: gc.owner,
        team: "Guest Communication",
        onShift: false,
        note: `Central Ops (Felix Brandt) works Sat 09:00 to 17:00 and no other Central Ops person is named in people.json. Outside these hours Guest Communication (${gc.owner}) carries the availability check.`,
      };
    }
    case "Property Management": {
      const staff = staffFor(normalizeCity(city));
      return {
        owner: staff.pmOnCall,
        team: "Property Management",
        onShift: true,
        note: staff.pmOnCallNote,
      };
    }
    case "Guest Experience":
    default:
      return {
        owner: CENTRAL.guestExperience,
        team: "Guest Experience",
        onShift: false,
        note: "Guest Experience works Mon to Fri only (people.json). On the weekend Guest Communication decides within its limits; above them the decision waits until Monday.",
      };
  }
}

const COMPENSATION_RULE = "HOW_WE_WORK Rules that hold for most cases (Compensation)";
const COMPENSATION_DETAIL =
  "Fix first, compensate second. Guest Communication decides within set limits. Above them Guest Experience approves, and Guest Experience works Mon to Fri only, so on a Saturday the decision above the limit waits until Monday. A threat of a bad review does not change the amount.";

/**
 * Who searches and holds a replacement flat: the sources disagree, so both are
 * stated. HOW_WE_WORK 10.3 and 10.4 name Guest Communication for the search
 * and the hold; ARBIO_README and data/people.json give Central Ops
 * "availability, relocations". The plan lets Central Ops check availability,
 * and Guest Communication stays accountable for the search, the hold and the
 * single offer to the guest (10.3, 10.4, 10.5).
 */
const RELOCATION_RULE =
  "HOW_WE_WORK 10.3, 10.4 · ARBIO_README (Central Ops: availability, relocations)";
const RELOCATION_OWNERSHIP_NOTE =
  "Sources differ: HOW_WE_WORK 10.3 and 10.4 say Guest Communication looks for and holds the replacement; ARBIO_README and people.json give Central Ops availability and relocations. Here Central Ops checks availability and Guest Communication stays accountable for the search, the hold and the one offer (10.5). Felix Brandt (Central Ops) works Sat 09:00 to 17:00 and no other Central Ops person is named in people.json, so after 17:00 Guest Communication continues the search itself. If no flat is free, the guest can cancel the unused nights for free (HOW_WE_WORK 10, What often goes wrong). Our pages disagree on whether Guest Communication may start a move before Guest Experience agrees; Guest Experience works Mon to Fri only.";

// ---------------------------------------------------------------------------
// Known situations (SITUATIONS.md / data/situations.json)
// ---------------------------------------------------------------------------

interface KnownSituation {
  pattern: ProblemPatternId;
  /** "Start with" unit from data/situations.json refs.unitResourceIds */
  unitName: string;
  city: CaseCity;
  severity: PatternBlueprint["severity"];
  /** What the triage ticket should look at (general_triage only) */
  focus?: string;
  /** Exact rule citation for the triage ticket */
  rule?: string;
  /** Extra data-backed note for the triage ticket */
  note?: string;
}

/**
 * Explicit mapping for the 14 situations. data/situations.json has no category
 * field, so the pattern is chosen here by reading each situation; the unit and
 * city come from its `refs.unitResourceIds`. Keyword detection is only the
 * fallback for unknown case ids (for example the live demo).
 */
const KNOWN_SITUATIONS: Record<string, KnownSituation> = {
  S01: {
    pattern: "heating_unit_failure",
    unitName: "Lindenhof Loft 31",
    city: "Berlin",
    severity: "urgent",
  },
  S02: {
    pattern: "general_triage",
    unitName: "Lindenhof Studio 11",
    city: "Berlin",
    severity: "medium",
    focus:
      "Late self check-in tonight around 23:30 with one personal code for gate, house door and apartment door. Check the access path before the arrival.",
    rule: "HOW_WE_WORK 6.1 · Studio 11: door and keypad",
  },
  S03: {
    pattern: "health_or_relocation",
    unitName: "Lindenhof Garden Flat 02",
    city: "Berlin",
    severity: "urgent",
  },
  S04: {
    pattern: "building_utility_outage",
    unitName: "Lindenhof Balcony 21",
    city: "Berlin",
    severity: "high",
  },
  S05: {
    pattern: "general_triage",
    unitName: "Kanalblick Loft",
    city: "Berlin",
    severity: "medium",
    focus:
      "Five guests arrive by car around 15:00 with a booked garage space. The automatic reply confirmed a washing machine and a dryer; check that answer before arrival.",
    rule: "HOW_WE_WORK 4.3 · Kanalblick: garage",
  },
  S06: {
    pattern: "general_triage",
    unitName: "Hofgarten Family 7",
    city: "Wien",
    severity: "high",
    focus:
      "Late check-out request (Hoffmann) and early check-in request (Berger) for Top 7 on the same day, plus a beeping smoke detector in the kids room since the night.",
    rule: "HOW_WE_WORK 1.2, 2.2 · Hofgarten: smoke detectors",
  },
  S07: {
    pattern: "general_triage",
    unitName: "Hofgarten Classic 3",
    city: "Wien",
    severity: "medium",
    focus:
      "Extension request for one more week (until Mon 7 Dec), ideally the same apartment, invoice to the guest's company.",
    rule: "HOW_WE_WORK 3.1",
  },
  S08: {
    pattern: "general_triage",
    unitName: "Kanalblick Work and Stay",
    city: "Berlin",
    severity: "high",
    focus:
      "Check the calendar for overlapping paid bookings in Kanalblick 1.2 (3 to 6 Dec and 4 to 7 Dec).",
    rule: "HOW_WE_WORK 10.1",
  },
  S09: {
    pattern: "connectivity_outage",
    unitName: "Kanalblick Work and Stay",
    city: "Berlin",
    severity: "high",
  },
  S10: {
    pattern: "general_triage",
    unitName: "Hofgarten Penthouse",
    city: "Wien",
    severity: "high",
    focus:
      "Noise complaint from the building management (police called at 01:50), third complaint this year, statement wanted by Monday.",
    rule: "HOW_WE_WORK Not covered here (noise complaints) · Hofgarten Residenz: Hausordnung (Auszug)",
    note: "Owners talk only to Property Management (HOW_WE_WORK Rules that hold for most cases). Penthouse Top 12: max 4 guests, no visitors after 22:00 (knowledge: Penthouse Top 12: terrace, AC, guests).",
  },
  S11: {
    pattern: "health_or_relocation",
    unitName: "Stadtbahn Studio",
    city: "Wien",
    severity: "high",
  },
  S12: {
    pattern: "general_triage",
    unitName: "Lindenhof Loft 31",
    city: "Berlin",
    severity: "high",
    focus:
      "Open compensation promise from a past stay (10 to 14 Nov, night without heating, repair job 31360996). The guest asks for 40% back today.",
    rule: COMPENSATION_RULE,
    note: "A threat of a bad review does not change the amount. Guest Experience (compensation, refunds, reviews) works Mon to Fri only.",
  },
  S13: {
    pattern: "general_triage",
    unitName: "Lindenhof Balcony 21",
    city: "Berlin",
    severity: "medium",
    focus: "Pet request (small dog) for a stay from 3 Dec.",
    rule: "HOW_WE_WORK Not covered here (pets) · Lindenhof house manual",
    note: "Lindenhof house manual: no pets in the whole building (lease of the owner).",
  },
  S14: {
    pattern: "general_triage",
    unitName: "Hofgarten Classic 3",
    city: "Wien",
    severity: "medium",
    focus:
      "Travel cot and a place to park a rental car for an arrival on 2 Dec around 22:30 (message in Italian).",
    rule: "HOW_WE_WORK 5.2, 4.1",
  },
};

/**
 * Read-only view of the mirrored facts, exported so tests can check them
 * against data/ (tests/guest-safe-draft.test.mjs).
 */
export const PLAYBOOK_DIRECTORY = {
  unitCity: UNIT_CITY,
  ownBoilerUnits: [...OWN_BOILER_UNITS],
  localStaff: LOCAL_STAFF,
  central: CENTRAL,
  knownSituations: KNOWN_SITUATIONS,
} as const;

/**
 * Guest-facing names for each plan (progress card, guest payload). The
 * operator plan names ("Guest Request Triage", "Heating Repair Plan") are
 * internal and never reach a guest view.
 */
const GUEST_PATTERN_LABELS: Record<ProblemPatternId, string> = {
  heating_unit_failure: "Your heating",
  building_utility_outage: "Heating and hot water",
  connectivity_outage: "Your internet",
  health_or_relocation: "Your stay",
  appliance_or_fixture_issue: "Your repair",
  safety_emergency: "Your safety",
  general_triage: "Your request",
};

export function guestPatternLabel(patternId: ProblemPatternId | undefined): string {
  return (patternId && GUEST_PATTERN_LABELS[patternId]) || "Your request";
}

// ---------------------------------------------------------------------------
// Pattern detection
// ---------------------------------------------------------------------------

/**
 * Words that contain a safety keyword but are not a danger report: a beeping
 * smoke detector (S06, HOW_WE_WORK 7), fire safety notes, and the "no
 * danger" answer of the building emergency check.
 */
const SAFETY_NOISE_RE =
  /\b(smoke|fire)[\s-]+(detectors?|alarms?|extinguishers?|safety|blankets?|exits?|brigade)\b|\brauchmelder\w*|\bno (immediate )?danger\b|\bnobody is in danger\b|\bkeine (akute )?gefahr\b|\bniemand ist in gefahr\b/giu;
/** "Possible danger" keywords (lib/keyword-match.ts) that alone are a repair, not a danger report. */
const PLAIN_LEAK_KEYWORDS: readonly string[] = [
  "leak*",
  "undicht",
  "leck",
  "fuite d'eau",
  "fuga de agua",
  "perdita d'acqua",
];
/** Water that is a danger: ceiling, flood, burst pipe, near electricity. */
const SEVERE_WATER_RE =
  /(?<![\p{L}\p{N}])(ceiling|decke|flood\p{L}*|überschwemm\p{L}*|inond\p{L}*|burst|rohrbruch|everywhere|überall|socket|steckdose|electric\p{L}*|strom\p{L}*|fuse|sicherung|sparks?|funken|gas|gaz)(?![\p{L}\p{N}])/iu;
/** The guest says someone is in danger (wizard answer "Yes, immediate danger"). */
const DANGER_PHRASE_RE = /\b(immediate danger|in danger|akute gefahr|in gefahr)\b/iu;
/** Police alone (a noise complaint, S10) is urgent but not a danger plan. */
const POLICE_KEYWORDS: readonly string[] = ["police", "polizei"];

export type SafetySignal = "danger" | "access" | "other";

/**
 * Safety signal in GUEST text (never pass assistant replies: they ask "is
 * anyone in danger"). Uses the chat guard of lib/keyword-match.ts
 * (deterministic tiers of lib/keyword-match.ts, or the verdict the chat
 * registered for the message, lib/safety-verdicts.ts):
 * - "danger": gas smell, smoke, fire, sparks, electric shock, carbon
 *   monoxide, injury, leaks and water from the ceiling, "immediate danger".
 *   Gets the HOW_WE_WORK 11 emergency plan.
 * - "access": locked out (HOW_WE_WORK 6). Urgent, no section 11 plan.
 * - "other": police only. Urgent, no plan change.
 */
export function detectSafetySignal(text: string): SafetySignal | null {
  if (!text || !text.trim()) return null;
  // A message the chat already assessed keeps its verdict (lib/safety-verdicts.ts).
  const { verdicts, rest } = verdictsInText(text);
  if (verdicts.includes("danger")) return "danger";
  const fromRest = detectSafetySignalByKeywords(rest);
  if (fromRest === "danger") return "danger";
  if (verdicts.includes("access") || fromRest === "access") return "access";
  if (verdicts.includes("urgent") || fromRest === "other") return "other";
  return null;
}

/**
 * Keyword-only safety signal (lib/keyword-match.ts classifySafetyTier):
 * - danger tier: "danger".
 * - access tier (locked out): "access".
 * - possible tier: "danger" (fail closed: without an assessment an unclear
 *   word such as "smoke" or "verletzt" is treated as danger), except police
 *   alone (a noise complaint, S10): "other".
 */
function detectSafetySignalByKeywords(text: string): SafetySignal | null {
  if (!text || !text.trim()) return null;
  const cleaned = normalizeForMatch(text).replace(SAFETY_NOISE_RE, " ");
  if (DANGER_PHRASE_RE.test(cleaned)) return "danger";
  const tier = classifySafetyTier(cleaned);
  if (tier.tier === "danger") return "danger";
  if (tier.tier === "access") return "access";
  if (tier.tier === "possible") {
    const onlyPolice = tier.matches.every((m) => POLICE_KEYWORDS.includes(m));
    if (onlyPolice) return "other";
    // A leak or drip with no sign of danger (an AC unit or a dishwasher
    // dripping onto the floor) is a repair (HOW_WE_WORK 7), not the section 11
    // emergency plan, also without the model. HOW_WE_WORK 11 names "water from
    // the ceiling"; a flood, a burst pipe or water near electricity is in the
    // danger tier or SEVERE_WATER_RE and stays a danger report.
    const onlyPlainLeak = tier.matches.every((m) => PLAIN_LEAK_KEYWORDS.includes(m));
    if (onlyPlainLeak && !SEVERE_WATER_RE.test(cleaned)) return null;
    return "danger";
  }
  return null;
}

/**
 * Picks the playbook for a case. Order of precedence:
 * 1. Explicit mapping for the known situations S01 to S14.
 * 2. A danger signal (`detectSafetySignal`) gives the HOW_WE_WORK 11
 *    emergency plan, before every other keyword.
 * 3. Keyword fallback for unknown case ids, with guards for topics that look
 *    similar but need a different plan (noise, compensation for a past stay).
 * 4. `general_triage`, never a specific plan that might be wrong.
 *
 * `unitName` is optional for backward compatibility; when it is given, the
 * heating plan is only chosen for flats that have their own boiler.
 */
export function detectPatternForCase(
  caseId: string,
  title: string,
  whatIsGoingOn: string,
  unitName?: string,
  heatingType?: HeatingType | null
): ProblemPatternId {
  const known = KNOWN_SITUATIONS[caseId.toUpperCase()];
  if (known) return known.pattern;

  const text = `${title} ${whatIsGoingOn}`.toLowerCase();
  const has = (...words: string[]) => words.some((w) => text.includes(w));

  // Safety first: someone may be in danger (HOW_WE_WORK 11.1).
  if (detectSafetySignal(text) === "danger") return "safety_emergency";

  // Guards first: these mention heating or the building but are not repairs.
  if (has("noise", "police", "polizei", "lärm", "party", "complaint from the building")) {
    return "general_triage";
  }
  const pastStayClaim =
    has("refund", "compensation", "money back", "review", "erstattung", "entschädigung") &&
    !has("f.28", "f.29", "right now", "since the night", "seit der nacht");
  if (pastStayClaim) return "general_triage";

  if (has("mould", "mold", "schimmel", "bed bug", "bedbug", "bites", "bettwanzen", "asthma")) {
    return "health_or_relocation";
  }
  // A request for the wifi password or a code is not an outage: it is
  // answered by the team over a verified channel (HOW_WE_WORK 6.1), and a
  // repair job or compensation would be wrong.
  const credentialOnly =
    /\b(password|passwort|kennwort|mot de passe|contraseña|code|pin)\b/.test(text) &&
    !WIFI_PROBLEM_RE.test(text);
  if (has("internet", "wifi", "wi-fi", "wlan", "router", "fritz") && !credentialOnly) {
    return "connectivity_outage";
  }
  if (
    has(
      "f.28", "f.29", "boiler", "gastherme", "therme", "heating", "heizung", "radiator",
      "heizkörper", "hot water", "warmwasser", "cold shower", "kalte dusche",
      // French, Spanish, Italian (guests write in their own language).
      "chauffage", "radiateur", "eau chaude", "calefacción", "calefaccion", "agua caliente",
      "riscaldamento", "termosifon", "acqua calda"
    )
  ) {
    // With the unit's heating type from its data, the type decides the way.
    if (heatingType === "building") return "building_utility_outage";
    if (heatingType === "in_flat") return "appliance_or_fixture_issue";
    if (heatingType === "own_boiler") {
      return cityForUnit(unitName ?? "") === "Berlin" ? "heating_unit_failure" : "appliance_or_fixture_issue";
    }
    if (unitName !== undefined && !OWN_BOILER_UNITS.has(unitName)) {
      // Building-wide heating or an unknown heating type: no specific plan.
      return "general_triage";
    }
    return "heating_unit_failure";
  }
  if (APPLIANCE_RE.test(text)) {
    return "appliance_or_fixture_issue";
  }
  return "general_triage";
}

/**
 * Something in the flat is broken (HOW_WE_WORK 7). Word boundaries so that
 * "flight" or "delight" do not match "light".
 */
const WIFI_PROBLEM_RE =
  /\b(down|not working|doesn't work|does not work|no internet|no connection|drops?|dropping|keeps|slow|offline|disconnect\w*|weak|unstable|geht nicht|funktioniert nicht|kein\w*|langsam|bricht|abbricht|instabil|ne marche pas|ne fonctionne pas|no funciona|non funziona)\b/i;

const APPLIANCE_RE =
  /\b(ac|a\/c|air ?con\w*|aircon|klimaanlage|klima|leak\w*|dripping|tropft|undicht|waschmaschine|washing machine|washer|spülmaschine|geschirrspüler|dishwasher|trockner|dryer|lampe|lamp|licht|light|lights|herd|ofen|oven|stove|kühlschrank|fridge|refrigerator|fernseher|tv|steckdose|socket|sicherung|fuse|kaffeemaschine|coffee machine)\b/i;

// ---------------------------------------------------------------------------
// Blueprints
// ---------------------------------------------------------------------------

interface BlueprintContext {
  caseId: string;
  guestFirstName: string;
  unitName: string;
  city: CaseCity | null;
  staff: LocalStaff;
  known: KnownSituation | undefined;
  /** Lowercased title and description (what the guest reported). */
  text: string;
  /** First name of the Guest Communication person who writes the intro. */
  speaker: string;
}

/**
 * How the unit is heated, read from data/units.json `profile.technical`
 * (heatingTypeFromTechnical). Decides which HOW_WE_WORK way a heating
 * complaint takes:
 * - "own_boiler": a gas boiler in the flat; only this flat is affected, so
 *   the normal repair way (HOW_WE_WORK 11.2 -> 7).
 * - "building": central or district heating of the building; HOW_WE_WORK 11
 *   (work out whether the building or only this flat is affected).
 * - "in_flat": electric heaters, floor heating or AC in the flat; HOW_WE_WORK 7.
 */
export type HeatingType = "own_boiler" | "building" | "in_flat";

export function heatingTypeFromTechnical(
  technical: { heating?: string | null; boiler?: string | null } | null | undefined
): HeatingType | null {
  const heating = `${technical?.heating ?? ""}`.toLowerCase();
  const boiler = `${technical?.boiler ?? ""}`.toLowerCase();
  if (!heating && !boiler) return null;
  if (/gas boiler|gastherme|combi boiler/.test(heating)) return "own_boiler";
  if (/central|district|building|fernwärme|zentral/.test(heating)) return "building";
  return "in_flat";
}

export interface BlueprintOptions {
  /** Heating of the unit from its data; without it the known Lindenhof boiler flats are used. */
  heatingType?: HeatingType | null;
  /**
   * First name of the Guest Communication person who signs the intro
   * ("this is <speaker> from the Arbio team"). Use the shift person from
   * `ownerForTeamAt("Guest Communication", city, hhmm)`; defaults to the
   * early shift (Lena, 07:00 to 15:00), which covers the case snapshots.
   */
  speakerFirstName?: string;
}

export function createPatternBlueprint(
  caseId: string,
  title: string,
  whatIsGoingOn: string,
  guestFirstName: string,
  unitName: string,
  options: BlueprintOptions = {}
): PatternBlueprint {
  const id = caseId.toUpperCase();
  const known = KNOWN_SITUATIONS[id];
  const patternId = detectPatternForCase(caseId, title, whatIsGoingOn, unitName, options.heatingType);
  const city = known?.city ?? cityForUnit(unitName);
  const ctx: BlueprintContext = {
    caseId: id,
    guestFirstName,
    unitName,
    city,
    staff: staffFor(city),
    known,
    text: `${title} ${whatIsGoingOn}`.toLowerCase(),
    speaker: options.speakerFirstName?.trim() || "Lena",
  };

  switch (patternId) {
    case "heating_unit_failure":
      return heatingBlueprint(ctx);
    case "building_utility_outage":
      return buildingBlueprint(ctx);
    case "connectivity_outage":
      return connectivityBlueprint(ctx);
    case "health_or_relocation":
      return relocationBlueprint(ctx);
    case "appliance_or_fixture_issue":
      return applianceBlueprint(ctx);
    case "safety_emergency":
      return safetyBlueprint(ctx);
    default:
      return triageBlueprint(ctx);
  }
}

/**
 * S01 (and any own-boiler flat in the Lindenhof back building).
 * Only this flat is affected, so HOW_WE_WORK 11.2 sends it the normal repair
 * way: section 7 (something in the flat is broken), not section 11.
 */
function heatingBlueprint(ctx: BlueprintContext): PatternBlueprint {
  const { guestFirstName, unitName } = ctx;
  const isS01 = ctx.caseId === "S01";
  const isLoft31 = unitName === "Lindenhof Loft 31";
  // Heating plan is only chosen for Lindenhof back-building flats, which are in Berlin.
  const staff = LOCAL_STAFF.Berlin;
  const patternLabel = "Heating Repair Plan";

  const heaterFact = isLoft31
    ? "Loft 31 has exactly one electric heater (Rowenta, hallway cupboard, \"1 piece, bought 11/2026\"). There is no second heater in the data, so do not promise one."
    : "No electric heater is listed for this flat in the data. Do not promise one.";

  const repeatFact = isLoft31
    ? " Same fault after repair job 31360996 on 12.11. (ignition electrode cleaned, job finished, technician recommended replacing the 2009 boiler): the job was closed but the problem is back (HOW_WE_WORK 7, What often goes wrong)."
    : "";

  // F.28 and the failed reset are what the S01 guest reported; other cases
  // (including the live demo) must not assume an error code.
  const boilerFact = isS01
    ? "Vaillant ecoTEC (2009) shows F.28 again after the one reset the guest may do: technician (Gastherme Vaillant ecoTEC: reset and error codes)."
    : `${isLoft31 ? "Vaillant ecoTEC (2009)." : "The flat's own gas boiler (Vaillant ecoTEC plus per unit data)."} Check the error code with the guest; the guest may reset once, and if F.28 or F.29 comes back within the hour a technician is needed (Gastherme Vaillant ecoTEC: reset and error codes).`;

  const ownerFact = isLoft31
    ? " Replacement offer from Haustechnik Kowalczyk (email 26.11., read): new Vaillant ecoTEC plus, 4,380 EUR, delivery 2 to 3 weeks after order."
    : "";

  const humanIntroMessage = isS01
    ? `Hi ${guestFirstName}, this is ${ctx.speaker} from the Arbio team. Thank you for the details, and I am very sorry the heating stopped, especially with your little one in the apartment. I cannot fix the boiler remotely, so a heating technician is being arranged, and our local on-call colleague is looking at what else we can do for warmth. You can follow each step on your status card below.`
    : `Hi ${guestFirstName}, this is ${ctx.speaker} from the Arbio team. I am sorry the heating is not working. Because I cannot fix the boiler remotely, a heating technician is being arranged and our local on-call colleague is looking at what we can do in the meantime. You can follow each step on your status card below.`;

  const initialTickets: ParallelTicket[] = [
    {
      id: "tkt-bridge-heater",
      track: "bridge",
      team: "Property Management",
      owner: staff.pmOnCall,
      title: `On-call check at ${unitName}: warmth until the repair`,
      detail: `${heaterFact} The on-call colleague checks with the guest what can be done with what is in the flat (for example where the one heater helps most) and announces any visit first.`,
      status: "in_progress",
      dueLabel: "AT ONCE",
      rule: "HOW_WE_WORK 7.1, 7.4",
      internalNote: staff.pmOnCallNote,
      guestMilestoneEffect: "Local colleague checking warmth options",
    },
    {
      id: "tkt-bridge-backup",
      track: "bridge",
      // Contingency check only; nothing is held yet, so no planBText.
      isPlanB: true,
      team: "Central Ops",
      owner: CENTRAL.centralOps,
      title: "Check replacement availability in HOW_WE_WORK 10.3 order",
      detail: `A move is only needed if the flat cannot be fixed within 1 to 3 hours or is not usable (10.2). Search order: same building and same type, same building and equal or better, nearby and the same category, anywhere in the city; same number of guests and beds (10.3).${
        isS01
          ? " Reservation: 3 guests (2 adults, son 2 years). Reservations show no free Berlin unit for the night of 28.11.; Balcony 21 is free only from 29.11. and is in the front building, where the central heating is serviced today. The realistic option for tonight still has to be found and checked; do not name a hotel or a price before it is held."
          : ""
      }`,
      status: "in_progress",
      dueLabel: "AT ONCE",
      rule: `HOW_WE_WORK 10.2 · ${RELOCATION_RULE}`,
      internalNote: RELOCATION_OWNERSHIP_NOTE,
      guestMilestoneEffect: "Another place to stay checked in parallel",
    },
    {
      id: "tkt-repair-tech",
      track: "repair",
      team: "Property Management",
      owner: staff.pmOnCall,
      title: `Call ${staff.technician} weekend emergency service`,
      detail: `${boilerFact} Only this flat is affected (back building: every flat has its own boiler), so this follows the normal repair way (HOW_WE_WORK 11.2 -> 7). Create the repair job with type, description, photos, priority and due date (7.2).${repeatFact}`,
      status: "in_progress",
      dueLabel: "AT ONCE",
      rule: "HOW_WE_WORK 7.2, 7.3 · Gastherme Vaillant ecoTEC: reset and error codes",
      internalNote: `${staff.technicianNote} A weekend visit can go over the 300 EUR owner threshold: see the owner ticket before booking. Technicians must not promise guests dates or money (HOW_WE_WORK 7).`,
      guestMilestoneEffect: "Heating technician visit being arranged",
    },
    {
      id: "tkt-repair-owner",
      track: "internal",
      team: "Property Management",
      owner: staff.pmOnCall,
      title: "Call the owner before the repair (Lindenhof Grundbesitz GmbH, Frau Weiß)",
      detail: `Lindenhof property note: the owner wants a call BEFORE any repair over 300 EUR. HOW_WE_WORK: repairs above the agreed budget need the owner's consent in writing; Property Management gets it first (7.5). Owners talk only to Property Management.${ownerFact}`,
      status: "in_progress",
      dueLabel: "BEFORE BOOKING",
      rule: "HOW_WE_WORK 7.5 · Lindenhof property note",
      internalNote:
        "Open conflict to surface, not hide: if the owner cannot be reached today, HOW_WE_WORK has no rule for weekend consent. Property Management must decide and document it: book today with the weekend surcharge without written consent, or wait for the normal-rate slot with a family in a cold flat. Never share owner delays with the guest.",
      guestMilestoneEffect: "Internal follow-up only (hidden from guest)",
      internalOnly: true,
      guestVisible: false,
    },
    {
      id: "tkt-bridge-updates",
      track: "comms",
      // Guest-update routine: operator-only, the guest sees the updates themselves.
      guestVisible: false,
      team: "Guest Communication",
      owner: CENTRAL.guestCommunication,
      title: "One voice to the guest, confirmed times only",
      detail:
        "Guest Communication hands work to teams and stays responsible for the guest. Announce every visit; nobody enters if the guest says no (7.4). Share a time only once it is confirmed. If a move is needed, Guest Communication is accountable for the replacement search and hold (10.3, 10.4) and makes the one offer (10.5); Central Ops checks availability. The case closes only when the fix is confirmed and the guest has been told.",
      status: "in_progress",
      dueLabel: "ONGOING",
      rule: "HOW_WE_WORK 7.4, 10.3, 10.4, 10.5 · Rules that hold for most cases (Hand over to a team, not a person)",
      internalNote: `${CENTRAL.guestCommunicationNote} ${RELOCATION_OWNERSHIP_NOTE}`,
      guestMilestoneEffect: "Live updates on your status card",
    },
    {
      id: "tkt-bridge-compensation",
      track: "internal",
      team: "Guest Communication",
      owner: CENTRAL.guestCommunication,
      title: "Compensation decision once the fix or move is set",
      detail: COMPENSATION_DETAIL,
      status: "queued",
      dueLabel: "AFTER FIX PATH",
      rule: COMPENSATION_RULE,
      guestMilestoneEffect: "Internal review (hidden until confirmed)",
      internalOnly: true,
      guestVisible: false,
    },
  ];

  // "Cause found" only when the cause is established: S01 (F.28 came back
  // after the one reset), or a guest who reported F.28 / F.29, which the unit
  // note explains ("Error F.28 = no ignition"). "The heating does not work"
  // alone is not a cause.
  const errorCodeReported = /\bf\.?\s?2[89]\b/i.test(ctx.text);
  const causeKnown = isS01 || errorCodeReported;

  const initialProgress: PatternBlueprint["initialProgress"] = {
    patternId: "heating_unit_failure",
    patternLabel: guestPatternLabel("heating_unit_failure"),
    currentStep: causeKnown ? 1 : 0,
    causeFoundTime: isS01 ? "TODAY 09:04" : undefined,
    nowCardEyebrow: "What you can do right now",
    nowCardBody: isLoft31
      ? "The electric heater from the hallway cupboard can go into the room where you need warmth most. Our local on-call colleague is checking what else we can do for warmth."
      : "Our local on-call colleague is checking what we can do for warmth until the repair.",
    guestStatusLine: causeKnown
      ? "The heating unit needs a technician on site. Warmth and the repair are being worked on in parallel."
      : "We are checking your heating with you. Warmth and the repair are being worked on in parallel.",
    guestActiveSteps: [
      {
        id: "gs-bridge",
        label: "Local colleague checking warmth options",
        state: "active",
        timeWindow: "CHECKING NOW",
      },
      {
        id: "gs-tech",
        label: "Heating technician visit being arranged",
        state: "active",
        timeWindow: "CONFIRMING SLOT",
      },
      {
        id: "gs-confirm",
        label: "Warmth restored and confirmed with you",
        state: "upcoming",
      },
    ],
    awaitingGuestConfirmation: false,
    updateCount: 1,
  };

  // Timeline events exist only for S01 (SITUATIONS.md "What can still happen").
  const operationalEvents: OperationalEvent[] = isS01
    ? [
        {
          id: "ev-s01-1140",
          at: "2026-11-28T11:40:00+01:00",
          timeShort: "11:40",
          kind: "technician_update",
          label: "11:40 · Technician offers today 16:00",
          description:
            "Haustechnik Kowalczyk can come today at 16:00 with the weekend surcharge (180 EUR call out plus hours), or Monday at 08:00 at the normal rate. Booking today can go over 300 EUR, so the owner call comes first (Lindenhof property note, HOW_WE_WORK 7.5). The guest only hears the time.",
          teamMessage: `Hi ${guestFirstName}, a heating technician can come today at 16:00. We are confirming the visit now and will tell you as soon as it is booked. Nobody will enter the apartment without your go-ahead.`,
          teamMessageAuthor: ownerForTeamAt("Guest Communication", "Berlin", "11:40").owner,
        },
        {
          id: "ev-s01-1210",
          at: "2026-11-28T12:10:00+01:00",
          timeShort: "12:10",
          kind: "owner_update",
          label: "12:10 · Owner out of office until Monday (internal)",
          description:
            "Lindenhof Grundbesitz GmbH replies automatically: out of office until Mon 30 Nov. No written consent today. Property Management on call must decide on the 16:00 visit and document why (conflict between the owner rule and a family with a 2 year old at 15 degrees). The guest card does not change.",
        },
        {
          id: "ev-s01-1645",
          at: "2026-11-28T16:45:00+01:00",
          timeShort: "16:45",
          kind: "plan_pivot",
          label: "16:45 · If the technician came: part only on Monday",
          // SITUATIONS.md: "If the technician came today". The data has no
          // separate "technician came" step, so this needs the 11:40 offer.
          requiresEventIds: ["ev-s01-1140"],
          requiresNote:
            "Conditional: only if the technician came today. Apply the 11:40 technician offer first.",
          description:
            "Only if the technician came today (SITUATIONS.md: \"If the technician came today\"). Technician note: the ignition electrode is broken this time, the part arrives on Monday, no safe temporary fix. The repair is blocked until Monday. Central Ops checks availability in 10.3 order (no free Berlin unit tonight per reservations); Guest Communication holds before anything is said to the guest (10.4) and offers one option (10.5). Felix Brandt's shift ends at 17:00, so Guest Communication carries the search after that.",
          teamMessage: `Hi ${guestFirstName}, the technician has checked the boiler. A part is broken and only arrives on Monday, and there is no safe temporary fix. We do not want you to wait in the cold until then, so we are checking another place to stay for tonight right now. I will come back to you with one concrete option as soon as it is held for you.`,
          teamMessageAuthor: ownerForTeamAt("Guest Communication", "Berlin", "16:45").owner,
        },
        {
          id: "ev-s01-1710",
          at: "2026-11-28T17:10:00+01:00",
          timeShort: "17:10",
          kind: "human_takeover",
          label: "17:10 · Guest asks to move or get money back",
          // The guest's 17:10 message ("So we will be cold until Monday??")
          // reacts to the 16:45 news.
          requiresEventIds: ["ev-s01-1645"],
          requiresNote: "Answers the guest's reaction to the 16:45 news. Apply 16:45 first.",
          answersGuestMessageAt: "17:10",
          description:
            "Guest Communication answers: one held option or, if no flat is free, free cancellation of the unused nights (HOW_WE_WORK 10, What often goes wrong). Compensation after the fix or move: Guest Communication within its limits, above them Guest Experience on Monday.",
          teamMessage: `Hi ${guestFirstName}, I understand, and I am sorry. We are checking another place to stay for tonight and will offer you one concrete option as soon as it is held for you. If we cannot find a suitable place, you can cancel the remaining nights free of charge. We will also look at a fair compensation once you are warm again.`,
          teamMessageAuthor: ownerForTeamAt("Guest Communication", "Berlin", "17:10").owner,
        },
      ]
    : [];

  return {
    patternId: "heating_unit_failure",
    patternLabel,
    scope: "unit",
    severity: ctx.known?.severity ?? "urgent",
    humanIntroMessage,
    initialTickets,
    initialProgress,
    operationalEvents,
  };
}

/**
 * S04: front building central heating and hot water (HV Brandl). A building
 * emergency on a weekend: HOW_WE_WORK 11.
 */
function buildingBlueprint(ctx: BlueprintContext): PatternBlueprint {
  const { guestFirstName, unitName, staff } = ctx;
  const isS04 = ctx.caseId === "S04";
  const patternLabel = "Building Heating Plan";

  const initialTickets: ParallelTicket[] = [
    {
      id: "tkt-bldg-bridge",
      track: "bridge",
      team: "Property Management",
      owner: staff.pmOnCall,
      title: `On-site check of the building notice for ${unitName}`,
      detail: isS04
        ? "Check the staircase notice in the front building. Unread email \"WG: Wartungsarbeiten Heizung Vorderhaus\" (forwarded by the owner on 27.11.): pump of the central heating replaced on Sat 28.11. from 08:00 to about 16:00, no hot water and no heating in the front building. Nobody from Arbio touches the building heating; we have no key to the boiler room."
        : "Check whether neighbours are affected and whether there is a notice from the building management. Nobody from Arbio touches the building heating, hot water, lift or wiring (HOW_WE_WORK 11, What often goes wrong).",
      status: "in_progress",
      dueLabel: "AT ONCE",
      rule: "HOW_WE_WORK 11.2",
      internalNote: staff.pmOnCallNote,
      guestMilestoneEffect: "Cause confirmed on site",
    },
    {
      id: "tkt-bldg-hv",
      track: "repair",
      team: "Property Management",
      owner: staff.pmOnCall,
      title: isS04
        ? "Call HV Brandl weekend emergency line (030 23125 299)"
        : "Call the building management emergency line",
      detail:
        "Ask for the restore time of heating and hot water. Log every call. No answer or no plan within 15 minutes: call again. No plan within 60 minutes: the Property Management lead decides about spending money or a move (11.5).",
      status: "in_progress",
      dueLabel: "AT ONCE",
      rule: isS04
        ? "HOW_WE_WORK 11.4, 11.5 · Lindenhof: heating and hot water"
        : "HOW_WE_WORK 11.4, 11.5",
      internalNote: isS04
        ? "HV Brandl runs the front building heating, not Arbio. Lindenhof property note: HV Brandl is slow on weekends."
        : "The contact details of the building management are often missing (HOW_WE_WORK 11).",
      guestMilestoneEffect: "Building restore time being confirmed",
    },
    {
      id: "tkt-bldg-scope",
      track: "bridge",
      team: "Central Ops",
      owner: CENTRAL.centralOps,
      title: isS04
        ? "Flag every front-building stay (Studio 11, Balcony 21)"
        : "Flag every stay in the affected building",
      detail: isS04
        ? "Studio 11 has a late self check-in tonight (around 23:30, S02) in the same front building. A move is only needed if the flat is not usable (10.2); reservations show no free Berlin unit for the night of 28.11."
        : "Find all stays in the same building. A move is only needed if the flat is not usable (10.2); search in 10.3 order and hold before any offer (10.4).",
      status: "in_progress",
      dueLabel: "WITHIN 2 H",
      rule: "HOW_WE_WORK 11.2, 10.2",
      guestMilestoneEffect: "Other stays in the building checked",
    },
    {
      id: "tkt-bldg-updates",
      track: "comms",
      // Guest-update routine: operator-only, the guest sees the updates themselves.
      guestVisible: false,
      team: "Guest Communication",
      owner: CENTRAL.guestCommunication,
      title: "First message within 5 minutes, updates at least every 30 minutes",
      detail:
        "Open a case, tell the guest what happens next, then update at least every 30 minutes while the building issue is open.",
      status: "in_progress",
      dueLabel: "EVERY 30 MIN",
      rule: "HOW_WE_WORK 11.3, 11.4",
      internalNote: CENTRAL.guestCommunicationNote,
      guestMilestoneEffect: "Updates at least every 30 minutes",
    },
    {
      id: "tkt-bldg-compensation",
      track: "internal",
      team: "Guest Communication",
      owner: CENTRAL.guestCommunication,
      title: "Compensation decision once the restore time is known",
      detail: COMPENSATION_DETAIL,
      status: "queued",
      dueLabel: "AFTER FIX PATH",
      rule: COMPENSATION_RULE,
      guestMilestoneEffect: "Internal review (hidden until confirmed)",
      internalOnly: true,
      guestVisible: false,
    },
  ];

  const initialProgress: PatternBlueprint["initialProgress"] = {
    patternId: "building_utility_outage",
    patternLabel: guestPatternLabel("building_utility_outage"),
    // At 09:14 Lena only said the team is checking; the cause is in an unread
    // email. The 11:00 on-site check moves the card to "Cause found".
    currentStep: 0,
    nowCardEyebrow: "What we are doing right now",
    nowCardBody:
      "We are checking the building's central heating and hot water with the building management. We will update you at least every 30 minutes.",
    guestStatusLine:
      "This looks like the building's central system, not only your apartment. We are tracking the restore time for you.",
    guestActiveSteps: [
      {
        id: "gs-bldg-bridge",
        label: "Local colleague checking the building notice",
        state: "active",
        timeWindow: "CHECKING NOW",
      },
      {
        id: "gs-bldg-repair",
        label: "Restore time from the building management",
        state: "active",
        timeWindow: "CONFIRMING TIME",
      },
      {
        id: "gs-bldg-confirm",
        label: "Heating and hot water confirmed with you",
        state: "upcoming",
      },
    ],
    awaitingGuestConfirmation: false,
    updateCount: 1,
  };

  const operationalEvents: OperationalEvent[] = isS04
    ? [
        {
          id: "ev-bldg-1100",
          at: "2026-11-28T11:00:00+01:00",
          timeShort: "11:00",
          kind: "technician_update",
          label: "11:00 · Boiler room locked, notice confirms heating work",
          description:
            "Sophie Wendt on site: the boiler room in the basement is locked. A notice in the staircase says there is work on the central heating today (no end time on the notice). The end time comes from the forwarded HV Brandl email: 08:00 to about 16:00.",
          teamMessage: `Hi ${guestFirstName}, our colleague checked on site: there is maintenance work on the building's central heating today. The building management announced the work until about 16:00. We will keep following up and update you.`,
          teamMessageAuthor: ownerForTeamAt("Guest Communication", "Berlin", "11:00").owner,
        },
        {
          id: "ev-bldg-1610",
          at: "2026-11-28T16:10:00+01:00",
          timeShort: "16:10",
          kind: "plan_pivot",
          label: "16:10 · Guest reports new notice: heating only on Monday",
          answersGuestMessageAt: "16:10",
          description:
            "Guest reports a new staircase notice: heating only back on Monday. She leaves tomorrow. Call the HV Brandl emergency line again (11.4, 11.5). Compensation only once the restore time is clear: Guest Communication within limits, above them Guest Experience on Monday.",
          teamMessage: `Hi ${guestFirstName}, thank you for telling us, and I am sorry. We are checking the new notice with the building management's emergency line now and will update you within 30 minutes. Once we know how long this lasts, we will look at a fair solution for the inconvenience.`,
          teamMessageAuthor: ownerForTeamAt("Guest Communication", "Berlin", "16:10").owner,
        },
        {
          id: "ev-bldg-1630",
          at: "2026-11-28T16:30:00+01:00",
          timeShort: "16:30",
          kind: "owner_update",
          label: "16:30 · Building management: weekend recording (internal)",
          description:
            "Weekend recording: call back on Monday; for emergencies the number of a heating company is given. No plan within 60 minutes: the Property Management lead on duty decides about spending money or a move (11.5).",
        },
      ]
    : [];

  return {
    patternId: "building_utility_outage",
    patternLabel,
    scope: "building",
    severity: ctx.known?.severity ?? "high",
    humanIntroMessage: `Hi ${guestFirstName}, this is ${ctx.speaker} from the Arbio team. Thank you for flagging the cold water. This looks like the building's central system rather than just your apartment, so we cannot reset it from here. We are checking it with the building management and will update you at least every 30 minutes.`,
    initialTickets,
    initialProgress,
    operationalEvents,
  };
}

/** HOW_WE_WORK 8 (wifi). Kanalblick 1.2 specifics only for S09. */
function connectivityBlueprint(ctx: BlueprintContext): PatternBlueprint {
  const { guestFirstName, unitName, staff } = ctx;
  const isS09 = ctx.caseId === "S09";
  const patternLabel = "Connection Repair Plan";

  const initialTickets: ParallelTicket[] = [
    {
      id: "tkt-wifi-bridge",
      track: "bridge",
      team: "Guest Communication",
      owner: CENTRAL.guestCommunication,
      title: "Share a neighbouring flat's wifi where that is possible",
      detail: isS09
        ? "Guest restarted the router already (8.2) and has a client call at 11:00. The router is a FRITZ!Box 5590 Fiber (replaced 15.11.2026), not the Vodafone Station named in the knowledge entry. If the cause is an outage of the provider, a neighbouring flat's wifi may be down too."
        : "Resend wifi name and password (8.1), router restart if it is in the flat (8.2), then a neighbouring flat's wifi where possible (8.3).",
      status: "in_progress",
      dueLabel: isS09 ? "BEFORE 11:00 CALL" : "WITHIN 2 H",
      rule: "HOW_WE_WORK 8.3",
      internalNote: CENTRAL.guestCommunicationNote,
      guestMilestoneEffect: "Backup connection checked",
    },
    {
      id: "tkt-wifi-repair",
      track: "repair",
      team: "Property Management",
      owner: staff.pmOnCall,
      title: "Report to the local repair team and create a repair job",
      detail: isS09
        ? "Check the line and the provider status. Fix the outdated knowledge entry \"Kanalblick 1.2 internet\" (still says Vodafone Station; amenity note: FRITZ!Box since 15.11.2026)."
        : `Check the line and the provider status for ${unitName}.`,
      status: "in_progress",
      dueLabel: "WITHIN 2 H",
      rule: "HOW_WE_WORK 8.4",
      internalNote:
        "Not a same day fix as a rule (next working day, Monday on weekends; HOW_WE_WORK 8, What often goes wrong).",
      guestMilestoneEffect: "Line check underway",
    },
    {
      id: "tkt-wifi-compensation",
      track: "internal",
      team: "Guest Communication",
      owner: CENTRAL.guestCommunication,
      title: "Offer compensation within the limits",
      detail: `${isS09 ? "Remote worker, 12 nights (long stay rate). " : ""}More urgent for guests who work from the flat and stay three nights or more (HOW_WE_WORK 8, What often goes wrong). ${COMPENSATION_DETAIL}`,
      status: "queued",
      dueLabel: "AFTER FIX PATH",
      rule: `HOW_WE_WORK 8.5 · ${COMPENSATION_RULE}`,
      guestMilestoneEffect: "Internal review (hidden until confirmed)",
      internalOnly: true,
      guestVisible: false,
    },
  ];

  const initialProgress: PatternBlueprint["initialProgress"] = {
    patternId: "connectivity_outage",
    patternLabel: guestPatternLabel("connectivity_outage"),
    currentStep: 0,
    nowCardEyebrow: "What we are doing right now",
    nowCardBody:
      "We are checking whether we can share a backup connection with you while we look at the line.",
    guestStatusLine:
      "We are checking your internet line and a backup connection in parallel.",
    guestActiveSteps: [
      {
        id: "gs-wifi-bridge",
        label: "Backup connection being checked",
        state: "active",
        timeWindow: "CHECKING NOW",
      },
      {
        id: "gs-wifi-repair",
        label: "Internet line check",
        state: "active",
        timeWindow: "CHECKING NOW",
      },
      {
        id: "gs-wifi-confirm",
        label: "Stable connection confirmed with you",
        state: "upcoming",
      },
    ],
    awaitingGuestConfirmation: false,
    updateCount: 1,
  };

  const operationalEvents: OperationalEvent[] = isS09
    ? [
        {
          id: "ev-wifi-1050",
          at: "2026-11-28T10:50:00+01:00",
          timeShort: "10:50",
          kind: "technician_update",
          label: "10:50 · Provider reports fiber outage, expected fix 13:00",
          description:
            "The provider's status page shows a fiber outage in 12047 Berlin Neukölln, expected fix 13:00. Not a router fault.",
          teamMessage: `Hi ${guestFirstName}, we found the cause: your internet provider reports a fiber outage in your area, with an expected fix at 13:00. This is the provider's estimate, and we will keep watching it for you.`,
          teamMessageAuthor: ownerForTeamAt("Guest Communication", "Berlin", "10:50").owner,
        },
        {
          id: "ev-wifi-1315",
          at: "2026-11-28T13:15:00+01:00",
          timeShort: "13:15",
          kind: "resolution",
          label: "13:15 · Guest reports the internet is back",
          answersGuestMessageAt: "13:15",
          description:
            "Guest writes that the internet is back. Ask for confirmation before closing; compensation within the limits follows (8.5).",
          teamMessage: `Hi ${guestFirstName}, thank you for letting us know it is back. Please tap Confirm resolved on your status card if everything works for you.`,
          teamMessageAuthor: ownerForTeamAt("Guest Communication", "Berlin", "13:15").owner,
        },
      ]
    : [];

  return {
    patternId: "connectivity_outage",
    patternLabel,
    scope: "unit",
    severity: ctx.known?.severity ?? "high",
    humanIntroMessage: isS09
      ? `Hi ${guestFirstName}, this is ${ctx.speaker} from the Arbio team. I am sorry the connection dropped before your call. We are checking the line and a backup connection in parallel, and you can follow each step below.`
      : `Hi ${guestFirstName}, this is ${ctx.speaker} from the Arbio team. I am sorry the internet is not working. We are checking the line and a backup connection in parallel, and you can follow each step below.`,
    initialTickets,
    initialProgress,
    operationalEvents,
  };
}

/** S03 (mould, child with asthma), S11 (bed bugs), and keyword matches. */
function relocationBlueprint(ctx: BlueprintContext): PatternBlueprint {
  const { guestFirstName, unitName, staff, city } = ctx;
  const isS03 = ctx.caseId === "S03";
  const isS11 = ctx.caseId === "S11";
  const patternLabel = "Stay Support Plan";

  let availabilityNote = "";
  if (isS03) {
    availabilityNote =
      " Reservation: 4 guests (2 adults, children 6 and 9). Reservations show no free Berlin unit for the night of 28.11.";
  } else if (isS11) {
    availabilityNote =
      " Reservation: 1 guest. Reservations show no free Vienna unit for the night of 28.11.";
  }

  let inspectRule = "HOW_WE_WORK 7.2, 7.3";
  let inspectDetail = `Assess the issue on site and create a repair job (7.2). Property Management decides whether to fix, postpone or replace (7.3). ${staff.technicianNote}`;
  let inspectNote: string | undefined = staff.pmOnCallNote;
  if (isS03) {
    inspectRule = "HOW_WE_WORK 7.2, 7.5 · Garden Flat 02: mould history";
    inspectDetail =
      "Repeat mould in a damp ground floor flat: 03/2025 cleaned, 01/2026 painter, 10/2026 guest complaint with 15% refund, anti mould paint and dehumidifier. A change to the flat needs the owner's consent in writing (7.5).";
    inspectNote = `${staff.pmOnCallNote} Owner (Frau Weiß) says it is the guests not ventilating; if written to on Saturday, she replies automatically: out of office until Monday 30 Nov.`;
  } else if (isS11) {
    inspectRule = "Stadtbahn Studio: working with the owner · HOW_WE_WORK Not covered here (pests)";
    inspectDetail =
      "Call the owner Herr Lechner (lives in top 9) before any company enters; he wants to decide himself who comes, and the mattress and bed linen are his. Schädlingsfrei Wien: bed bug treatment needs two visits 14 days apart, first visit usually within 2 to 3 working days. Next arrival in the studio on 29.11.";
  }

  const initialTickets: ParallelTicket[] = [
    {
      id: "tkt-gen-bridge",
      track: "bridge",
      // Contingency check only; nothing is held yet, so no planBText.
      isPlanB: true,
      team: "Central Ops",
      owner: CENTRAL.centralOps,
      title: "Check replacement availability in HOW_WE_WORK 10.3 order",
      detail: `Search order: same building and same type, same building and equal or better, nearby and the same category, anywhere in ${city ?? "the city"}; same number of guests and beds (10.3). Hold before saying anything to the guest (10.4).${availabilityNote}`,
      status: "in_progress",
      dueLabel: "AT ONCE",
      rule: RELOCATION_RULE,
      internalNote: RELOCATION_OWNERSHIP_NOTE,
      guestMilestoneEffect: "Another place to stay checked in parallel",
    },
    {
      id: "tkt-gen-inspect",
      track: "repair",
      team: "Property Management",
      owner: staff.pmOnCall,
      title: `On-site check for ${unitName}`,
      detail: inspectDetail,
      status: "in_progress",
      dueLabel: "WITHIN 2 H",
      rule: inspectRule,
      internalNote: inspectNote,
      guestMilestoneEffect: "On-site check being arranged",
    },
    {
      id: "tkt-gen-updates",
      track: "comms",
      // Guest-update routine: operator-only, the guest sees the updates themselves.
      guestVisible: false,
      team: "Guest Communication",
      owner: CENTRAL.guestCommunication,
      title: "One voice to the guest, never wait without a time",
      detail:
        "Guest Communication stays responsible for the guest while other teams work. Never ask a guest to wait without telling them until when (HOW_WE_WORK 9, What often goes wrong). Accountable for the replacement search and hold (10.3, 10.4); Central Ops checks availability. Offer one held option with an honest apology (10.5).",
      status: "in_progress",
      dueLabel: "ONGOING",
      rule: "HOW_WE_WORK 10.3, 10.4, 10.5 · Rules that hold for most cases (Hand over to a team, not a person)",
      internalNote: `${CENTRAL.guestCommunicationNote} ${RELOCATION_OWNERSHIP_NOTE}`,
      guestMilestoneEffect: "Live updates on your status card",
    },
    {
      id: "tkt-gen-ge",
      track: "internal",
      team: "Guest Experience",
      owner: CENTRAL.guestExperience,
      title: "Compensation review above Guest Communication limits",
      detail: COMPENSATION_DETAIL,
      status: "queued",
      dueLabel: "NEXT WORKING DAY",
      rule: COMPENSATION_RULE,
      internalNote:
        "Guest Experience works Mon to Fri; on the weekend Guest Communication decides within its limits.",
      guestMilestoneEffect: "Internal review (hidden until confirmed)",
      internalOnly: true,
      guestVisible: false,
    },
  ];

  return {
    patternId: "health_or_relocation",
    patternLabel,
    scope: "reservation",
    severity: ctx.known?.severity ?? "high",
    humanIntroMessage: `Hi ${guestFirstName}, this is ${ctx.speaker} from the Arbio team. Thank you for telling us right away, and I am sorry. I cannot solve this remotely, so our team is checking your apartment and another place to stay in parallel. We will only offer you an option once it is held for you. You can follow each update below.`,
    initialTickets,
    initialProgress: {
      patternId: "health_or_relocation",
      patternLabel: guestPatternLabel("health_or_relocation"),
      currentStep: 0,
      nowCardEyebrow: "What we are doing right now",
      nowCardBody:
        "We are checking your apartment and another place to stay in parallel. We will come back to you with one concrete option as soon as it is held for you.",
      guestStatusLine:
        "Your request is with our team. We will share a concrete next step as soon as it is confirmed.",
      guestActiveSteps: [
        {
          id: "gs-gen-bridge",
          label: "Checking another place to stay",
          state: "active",
          timeWindow: "CHECKING NOW",
        },
        {
          id: "gs-gen-repair",
          label: "On-site check being arranged",
          state: "active",
          timeWindow: "CONFIRMING TIME",
        },
        {
          id: "gs-gen-confirm",
          label: "Resolved and confirmed with you",
          state: "upcoming",
        },
      ],
      awaitingGuestConfirmation: false,
      updateCount: 1,
    },
    // No timeline replay: the S03 / S11 events in SITUATIONS.md are guest and
    // owner messages, not operational outcomes the plan could react to safely.
    operationalEvents: [],
  };
}

/**
 * Something in the flat is broken that is not heating or wifi (HOW_WE_WORK 7).
 * City-based staff from people.json, no times: a time is only shared once the
 * technician has confirmed it (HOW_WE_WORK 7, What often goes wrong:
 * technicians should not promise guests dates or money).
 */
function applianceBlueprint(ctx: BlueprintContext): PatternBlueprint {
  const { guestFirstName, unitName, staff } = ctx;
  const patternLabel = "Apartment Repair Plan";

  const initialTickets: ParallelTicket[] = [
    {
      id: "tkt-app-remote",
      track: "bridge",
      team: "Guest Communication",
      owner: CENTRAL.guestCommunication,
      title: "Try a remote fix with the guest first",
      detail:
        "Guest Communication first tries to fix it remotely with the guest and writes down what it tried (7.1). Use only the unit's own knowledge entries and amenity notes; do not guess a workaround.",
      status: "in_progress",
      dueLabel: "AT ONCE",
      rule: "HOW_WE_WORK 7.1",
      internalNote: CENTRAL.guestCommunicationNote,
      guestMilestoneEffect: "Quick checks done with you",
    },
    {
      id: "tkt-app-repair",
      track: "repair",
      team: "Property Management",
      owner: staff.pmOnCall,
      title: `Create the repair job for ${unitName}`,
      detail:
        "Repair job with the closest standard type, a short description, photos, a priority and a due date (7.2). Property Management decides whether to fix, postpone or replace within budget (7.3). Announce every visit; nobody enters if the guest says no (7.4). On weekends there are few technicians, so non urgent repairs wait until Monday.",
      status: "in_progress",
      dueLabel: "WITHIN 2 H",
      rule: "HOW_WE_WORK 7.2, 7.3, 7.4",
      internalNote: `${staff.pmOnCallNote} ${staff.technicianNote} Over budget or a change to the flat: owner consent first (7.5).`,
      guestMilestoneEffect: "Repair visit being arranged",
    },
    {
      id: "tkt-app-updates",
      track: "comms",
      // Guest-update routine: operator-only, the guest sees the updates themselves.
      guestVisible: false,
      team: "Guest Communication",
      owner: CENTRAL.guestCommunication,
      title: "One voice to the guest, confirmed times only",
      detail:
        "Share a visit time only once the technician has confirmed it. The case closes only when the fix is confirmed and the guest has been told.",
      status: "in_progress",
      dueLabel: "ONGOING",
      rule: "HOW_WE_WORK 7.4, 7.6 · Rules that hold for most cases (When a case is done)",
      internalNote: CENTRAL.guestCommunicationNote,
      guestMilestoneEffect: "Live updates on your status card",
    },
    {
      id: "tkt-app-compensation",
      track: "internal",
      team: "Guest Communication",
      owner: CENTRAL.guestCommunication,
      title: "Compensation decision once the fix is set",
      detail: COMPENSATION_DETAIL,
      status: "queued",
      dueLabel: "AFTER FIX PATH",
      rule: COMPENSATION_RULE,
      guestMilestoneEffect: "Internal review (hidden until confirmed)",
      internalOnly: true,
      guestVisible: false,
    },
  ];

  return {
    patternId: "appliance_or_fixture_issue",
    patternLabel,
    scope: "unit",
    severity: ctx.known?.severity ?? "high",
    humanIntroMessage: `Hi ${guestFirstName}, this is ${ctx.speaker} from the Arbio team. Thank you for the details. I have passed the repair to our local team, and I will come back to you with a confirmed time for any visit. Nobody will enter the apartment without your go-ahead.`,
    initialTickets,
    initialProgress: {
      patternId: "appliance_or_fixture_issue",
      patternLabel: guestPatternLabel("appliance_or_fixture_issue"),
      currentStep: 0,
      nowCardEyebrow: "What we are doing right now",
      nowCardBody:
        "Our local team has your details and is arranging the repair. We will share a time only once it is confirmed.",
      guestStatusLine: "Your repair request is with our local team.",
      guestActiveSteps: [
        {
          id: "gs-app-remote",
          label: "Quick checks with you",
          state: "active",
          timeWindow: "CHECKING NOW",
        },
        {
          id: "gs-app-repair",
          label: "Repair visit being arranged",
          state: "active",
          timeWindow: "CONFIRMING TIME",
        },
        {
          id: "gs-app-confirm",
          label: "Resolved and confirmed with you",
          state: "upcoming",
        },
      ],
      awaitingGuestConfirmation: false,
      updateCount: 1,
    },
    operationalEvents: [],
  };
}

/**
 * Emergency numbers from the house rules (data/properties.json
 * houseRules.fireSafetyInstructions): Lindenhof "Call 112. Fire extinguisher
 * on every landing of the front building." (prp-0efd576848a5), Kanalblick
 * "Call 112. Emergency exits are marked green." (prp-2907a8a99479),
 * Hofgarten Residenz "Fire brigade 122, ambulance 144, euro emergency 112."
 * (prp-2a58d584daf5), Stadtbahnbogen "112" (prp-6ba760f356ae).
 */
function emergencyNumberNote(unitName: string): string {
  const lower = unitName.toLowerCase();
  if (lower.includes("hofgarten")) {
    return "House rules (Hofgarten Residenz): fire brigade 122, ambulance 144, euro emergency 112.";
  }
  if (lower.includes("lindenhof")) {
    return "House rules (Lindenhof): call 112. Fire extinguisher on every landing of the front building.";
  }
  if (lower.includes("kanalblick")) {
    return "House rules (Kanalblick): call 112. Emergency exits are marked green.";
  }
  if (lower.includes("stadtbahn")) return "House rules (Stadtbahnbogen): 112.";
  return "Emergency number 112 (house rules of every building in the data).";
}

/**
 * Someone may be in danger (gas smell, smoke, fire, sparks, water from the
 * ceiling). HOW_WE_WORK 11 is the only written emergency process, so the plan
 * follows it step by step: danger first (11.1), building or only this flat
 * (11.2), first message within 5 minutes (11.3), building management and
 * updates at least every 30 minutes (11.4), call again after 15 minutes and
 * the Property Management lead decides after 60 minutes (11.5), handover at
 * the end of the night shift (11.6). No gas-specific advice: the data has
 * none. City-based staff only.
 */
function safetyBlueprint(ctx: BlueprintContext): PatternBlueprint {
  const { guestFirstName, unitName, staff } = ctx;
  const patternLabel = "Emergency Plan";
  const emergencyNote = emergencyNumberNote(unitName);
  const isLindenhof = unitName.toLowerCase().includes("lindenhof");
  // Knowledge "Lindenhof: heating and hot water" and building notes.
  const buildingFact = isLindenhof
    ? " Lindenhof: the front building (flats 11 and 21) has central gas heating run by HV Brandl (emergency line, weekend: 030 23125 299); in the back building (flats 02 and 31) every flat has its own gas boiler (Lindenhof: heating and hot water)."
    : "";

  const initialTickets: ParallelTicket[] = [
    {
      id: "tkt-safety-danger",
      track: "bridge",
      team: "Guest Communication",
      owner: CENTRAL.guestCommunication,
      title: "Ask whether anyone is in danger",
      detail: `Guest Communication first asks whether anyone is in danger. If yes, the guest calls the emergency services and Guest Communication calls the Property Management lead on duty (11.1). ${emergencyNote}`,
      status: "in_progress",
      dueLabel: "AT ONCE",
      rule: "HOW_WE_WORK 11.1",
      internalNote: CENTRAL.guestCommunicationNote,
      guestMilestoneEffect: "Checking that everyone is safe",
      guestAction: "If anyone is in danger, call 112 now.",
    },
    {
      id: "tkt-safety-pm-lead",
      track: "repair",
      team: "Property Management",
      owner: staff.pmOnCall,
      title: "Call the Property Management lead on duty",
      detail:
        "If anyone is in danger, Guest Communication calls the Property Management lead on duty (11.1). No plan within 60 minutes: the Property Management lead decides about spending money or a move (11.5). Nobody from Arbio or the cleaning partner touches heating, hot water, the lift or the building's wiring (HOW_WE_WORK 11, What often goes wrong).",
      status: "in_progress",
      dueLabel: "AT ONCE",
      rule: "HOW_WE_WORK 11.1, 11.5",
      internalNote: staff.pmOnCallNote,
      guestMilestoneEffect: "Informing our local on-call colleague",
    },
    {
      id: "tkt-safety-scope",
      track: "internal",
      guestVisible: false,
      team: "Guest Communication",
      owner: CENTRAL.guestCommunication,
      title: "Building or only this flat",
      detail: `Within a few minutes work out whether it is the building (neighbours affected, water from the ceiling, lift, house door) or only this flat. Only this flat goes the normal repair way (template 7) (11.2).${buildingFact}`,
      status: "in_progress",
      dueLabel: "FEW MINUTES",
      rule: "HOW_WE_WORK 11.2",
      guestMilestoneEffect: "Internal check (hidden from guest)",
    },
    {
      id: "tkt-safety-building-mgmt",
      track: "internal",
      guestVisible: false,
      team: "Guest Communication",
      owner: CENTRAL.guestCommunication,
      title: "Call the building management emergency line",
      detail:
        "If it is the building: call the emergency line of the building management and log every call (11.4). No answer or no plan within 15 minutes: call again. No plan within 60 minutes: the Property Management lead decides about spending money or a move (11.5).",
      status: "queued",
      dueLabel: "IF BUILDING",
      rule: "HOW_WE_WORK 11.4, 11.5",
      internalNote: `The contact details of the building management are often missing (HOW_WE_WORK 11, What often goes wrong).${buildingFact}`,
      guestMilestoneEffect: "Internal follow-up only (hidden from guest)",
    },
    {
      id: "tkt-safety-updates",
      track: "comms",
      guestVisible: false,
      team: "Guest Communication",
      owner: CENTRAL.guestCommunication,
      title: "First message within 5 minutes, updates at least every 30 minutes",
      detail:
        "Open a case and send the guest a first message within 5 minutes saying what happens next (11.3). Help where possible, log every call and update the guest at least every 30 minutes (11.4). At the end of the night shift mark the case as solved, contained or open and hand it over; in the morning the local team confirms that it owns the case (11.6).",
      status: "in_progress",
      dueLabel: "WITHIN 5 MIN",
      dueOffsetMin: 5,
      rule: "HOW_WE_WORK 11.3, 11.4, 11.6",
      internalNote: CENTRAL.guestCommunicationNote,
      guestMilestoneEffect: "Updates at least every 30 minutes",
    },
  ];

  return {
    patternId: "safety_emergency",
    patternLabel,
    scope: "unit",
    severity: "urgent",
    humanIntroMessage: `Hi ${guestFirstName}, this is the Arbio team. If anyone is in danger, please call 112 now. We have your message as urgent and will update you here at least every 30 minutes.`,
    operatorSummary:
      "Safety report (HOW_WE_WORK 11): danger check and emergency services first, Property Management lead on duty (11.1), building or only this flat (11.2), first message within 5 minutes (11.3), updates at least every 30 minutes (11.4).",
    initialTickets,
    initialProgress: {
      patternId: "safety_emergency",
      patternLabel: guestPatternLabel("safety_emergency"),
      currentStep: 0,
      nowCardEyebrow: "What you can do right now",
      nowCardBody:
        "If anyone is in danger, call 112 now. Our team has your message as urgent and will update you here.",
      guestStatusLine:
        "Your message is with our team as urgent. We will update you here at least every 30 minutes.",
      guestActiveSteps: [
        {
          id: "gs-safety-danger",
          label: "Checking that everyone is safe",
          state: "active",
          timeWindow: "CHECKING NOW",
        },
        {
          id: "gs-safety-local",
          label: "Informing our local on-call colleague",
          state: "active",
          timeWindow: "CHECKING NOW",
        },
        {
          id: "gs-safety-confirm",
          label: "Safe again and confirmed with you",
          state: "upcoming",
        },
      ],
      awaitingGuestConfirmation: false,
      updateCount: 1,
    },
    operationalEvents: [],
  };
}

/** Safe default for every case without a specific playbook. */
function triageBlueprint(ctx: BlueprintContext): PatternBlueprint {
  const { guestFirstName, unitName, staff, known } = ctx;
  const patternLabel = "Guest Request Triage";
  const focus = known?.focus ?? "Work out what the guest needs and which team owns it.";
  const rule = known?.rule ?? "HOW_WE_WORK Rules that hold for most cases (How fast)";

  const initialTickets: ParallelTicket[] = [
    {
      id: "tkt-triage-gc",
      track: "bridge",
      team: "Guest Communication",
      owner: CENTRAL.guestCommunication,
      title: "Triage and first reply",
      detail: `${focus} Answer within the urgency time (urgent at once, high within 2 hours, medium the same working day, low within 24 hours) and stay responsible for the guest.${known?.note ? ` ${known.note}` : ""}`,
      status: "in_progress",
      dueLabel: known?.severity === "high" || known?.severity === "urgent" ? "WITHIN 2 H" : "SAME DAY",
      rule,
      internalNote: CENTRAL.guestCommunicationNote,
      guestMilestoneEffect: "Your message is with the right team",
    },
    {
      id: "tkt-triage-local",
      track: "repair",
      team: "Property Management",
      owner: staff.pmOnCall,
      title: `Check whether local action is needed at ${unitName}`,
      detail:
        "Nights and weekends have fewer people: Property Management is on call for emergencies, most other work waits until Monday.",
      status: "queued",
      dueLabel: "IF NEEDED",
      rule: "HOW_WE_WORK Rules that hold for most cases (Nights and weekends)",
      internalNote: staff.pmOnCallNote,
      guestMilestoneEffect: "Local team informed",
    },
  ];

  return {
    patternId: "general_triage",
    patternLabel,
    scope: "reservation",
    severity: known?.severity ?? "medium",
    humanIntroMessage: `Hi ${guestFirstName}, this is ${ctx.speaker} from the Arbio team. Thank you for your message. I have passed it to the right team and will come back to you with a clear next step. You can follow the status below.`,
    initialTickets,
    initialProgress: {
      patternId: "general_triage",
      patternLabel: guestPatternLabel("general_triage"),
      currentStep: 0,
      nowCardEyebrow: "What we are doing right now",
      nowCardBody:
        "Your message is with our team. We will come back to you with a clear next step and a time once it is confirmed.",
      guestStatusLine: "Your request is with our team.",
      guestActiveSteps: [
        {
          id: "gs-triage-review",
          label: "Your message is being reviewed",
          state: "active",
        },
        {
          id: "gs-triage-next",
          label: "Next step confirmed with you",
          state: "upcoming",
        },
        {
          id: "gs-triage-confirm",
          label: "Resolved and confirmed with you",
          state: "upcoming",
        },
      ],
      awaitingGuestConfirmation: false,
      updateCount: 1,
    },
    operationalEvents: [],
  };
}

// ---------------------------------------------------------------------------
// Reducers
// ---------------------------------------------------------------------------

/**
 * Pure reducer that applies a live operational event to both the internal
 * parallel tickets AND the guest-facing Progress Card (shielding internal details).
 * Internal-only events leave the guest card untouched.
 */
export function applyOperationalEvent(
  event: OperationalEvent,
  tickets: ParallelTicket[],
  progress: GuestProgressState
): { tickets: ParallelTicket[]; progress: GuestProgressState } {
  const nextTickets = tickets.map((t) => ({ ...t }));
  const nextProgress: GuestProgressState = {
    ...progress,
    guestActiveSteps: progress.guestActiveSteps.map((s) => ({ ...s })),
    updateCount: progress.updateCount + 1,
    lastUpdatedAt: event.timeShort,
  };
  const ticket = (id: string) => nextTickets.find((t) => t.id === id);
  // A ticket the team marked done never goes backwards through an event: the
  // due label and the note may still change. An event that really reopens
  // work does it explicitly (`reopenTicket`) and says so in the note.
  const setStatus = (t: ParallelTicket, status: TicketStatus) => {
    if (t.status !== "done") t.status = status;
  };
  const reopenTicket = (t: ParallelTicket, status: TicketStatus, reason: string) => {
    const wasDone = t.status === "done";
    t.status = status;
    t.adaptedReason = wasDone ? `Reopened: ${reason}` : reason;
  };
  const step = (id: string) => nextProgress.guestActiveSteps.find((s) => s.id === id);

  switch (event.id) {
    case "ev-s01-1140": {
      const tech = ticket("tkt-repair-tech");
      if (tech) {
        setStatus(tech, "in_progress");
        tech.dueLabel = "TODAY 16:00 · OFFERED";
        tech.adaptedReason =
          "Offer: today 16:00 with weekend surcharge (180 EUR call out plus hours) or Mon 08:00 at normal rate. Owner call first if over 300 EUR.";
      }
      const owner = ticket("tkt-repair-owner");
      if (owner) {
        setStatus(owner, "in_progress");
        owner.adaptedReason = "Decision on the 16:00 visit needed now";
      }
      nextProgress.currentStep = Math.max(nextProgress.currentStep, 2);
      nextProgress.helpOnTheWayTime = "TODAY 16:00 · OFFERED";
      nextProgress.guestStatusLine =
        "A heating technician can come today at 16:00. We are confirming the visit now. Nobody enters without your go-ahead.";
      nextProgress.lastUpdateNotice = "Technician can come today at 16:00";
      const s = step("gs-tech");
      if (s) {
        s.state = "active";
        s.label = "Heating technician visit being confirmed";
        s.timeWindow = "16:00 · OFFERED";
      }
      return { tickets: nextTickets, progress: nextProgress };
    }

    case "ev-s01-1210": {
      // Internal-only: owner out of office. The guest card does not change.
      const owner = ticket("tkt-repair-owner");
      if (owner) {
        setStatus(owner, "waiting_external");
        owner.adaptedReason =
          "Owner auto-reply: out of office until Mon 30 Nov. No written consent today; Property Management decides and documents.";
      }
      const tech = ticket("tkt-repair-tech");
      if (tech) {
        tech.adaptedReason =
          "Conflict: owner unreachable for the over-300-EUR call. Property Management on call decides on the 16:00 visit.";
      }
      return { tickets: nextTickets, progress };
    }

    case "ev-s01-1645": {
      const tech = ticket("tkt-repair-tech");
      if (tech) {
        // The technician's finding reopens the repair even if it was marked done.
        reopenTicket(
          tech,
          "blocked",
          "Ignition electrode broken, part arrives Monday, no safe temporary fix."
        );
        tech.dueLabel = "MON · PART";
      }
      const backup = ticket("tkt-bridge-backup");
      if (backup) {
        setStatus(backup, "in_progress");
        backup.dueLabel = "AT ONCE";
        backup.adaptedReason =
          "Main bridge now. No free Berlin unit tonight per reservations: find a realistic option; Guest Communication holds it before saying anything (10.4) and offers one option (10.5). Felix Brandt off at 17:00, then Guest Communication continues.";
      }
      const comp = ticket("tkt-bridge-compensation");
      if (comp) {
        comp.adaptedReason = "Guest will likely ask about money; decide after the move or fix is set.";
      }
      nextProgress.currentStep = 2;
      nextProgress.previousHelpWindow = nextProgress.helpOnTheWayTime ?? "TODAY 16:00";
      nextProgress.helpOnTheWayTime = "CHECKING OPTIONS";
      nextProgress.nowCardEyebrow = "Plan updated";
      nextProgress.nowCardBody =
        "The repair needs a part that only arrives on Monday, and there is no safe temporary fix. We are checking another place to stay for tonight and will offer you one option as soon as it is held for you.";
      nextProgress.guestStatusLine =
        "The heating needs a part arriving Monday. We are checking another place to stay for tonight.";
      nextProgress.lastUpdateNotice = "Plan updated: checking another place to stay";
      const techStep = step("gs-tech");
      if (techStep) {
        techStep.label = "Repair after the part arrives";
        techStep.state = "upcoming";
        techStep.previousTimeWindow = techStep.timeWindow ?? "TODAY 16:00";
        techStep.timeWindow = "MON";
      }
      if (!step("gs-stay")) {
        const confirmIndex = nextProgress.guestActiveSteps.findIndex((s) =>
          s.id.includes("confirm")
        );
        const stayStep = {
          id: "gs-stay",
          label: "Checking another place to stay for tonight",
          state: "active" as const,
          timeWindow: "CHECKING NOW",
        };
        if (confirmIndex >= 0) {
          nextProgress.guestActiveSteps.splice(confirmIndex, 0, stayStep);
        } else {
          nextProgress.guestActiveSteps.push(stayStep);
        }
      }
      return { tickets: nextTickets, progress: nextProgress };
    }

    case "ev-s01-1710": {
      const comp = ticket("tkt-bridge-compensation");
      if (comp) {
        setStatus(comp, "in_progress");
        comp.adaptedReason =
          "Guest asks to move or get money back (17:10). Guest Communication within limits; above them Guest Experience on Monday.";
      }
      nextProgress.guestStatusLine =
        "We are checking another place to stay for tonight and will offer you one option as soon as it is held. If nothing suitable is free, you can cancel the remaining nights free of charge.";
      nextProgress.lastUpdateNotice = "Your request to move is being handled";
      return { tickets: nextTickets, progress: nextProgress };
    }

    case "ev-bldg-1100": {
      const bridge = ticket("tkt-bldg-bridge");
      if (bridge) {
        bridge.status = "done";
        bridge.adaptedReason =
          "Boiler room locked; staircase notice: central heating work today (11:00).";
      }
      nextProgress.currentStep = Math.max(nextProgress.currentStep, 2);
      nextProgress.causeFoundTime = "TODAY 11:00";
      nextProgress.helpOnTheWayTime = "TODAY ABOUT 16:00";
      nextProgress.guestStatusLine =
        "There is maintenance work on the building's central heating today. The building management announced the work until about 16:00.";
      nextProgress.lastUpdateNotice = "Building maintenance confirmed";
      const s = step("gs-bldg-bridge");
      if (s) {
        s.state = "done";
        s.timeWindow = "DONE 11:00";
      }
      const r = step("gs-bldg-repair");
      if (r) r.timeWindow = "TODAY ABOUT 16:00";
      return { tickets: nextTickets, progress: nextProgress };
    }

    case "ev-bldg-1610": {
      const hv = ticket("tkt-bldg-hv");
      if (hv) {
        // A new notice reopens the building management call (11.4, 11.5).
        reopenTicket(
          hv,
          "in_progress",
          "Guest reports new notice: heating only on Monday. Call the emergency line again (11.4, 11.5)."
        );
      }
      const comp = ticket("tkt-bldg-compensation");
      if (comp) {
        setStatus(comp, "in_progress");
        comp.adaptedReason =
          "Decide once the restore time is clear. Guest leaves tomorrow.";
      }
      nextProgress.currentStep = 2;
      nextProgress.previousHelpWindow = nextProgress.helpOnTheWayTime;
      nextProgress.helpOnTheWayTime = "CHECKING NEW NOTICE";
      nextProgress.guestStatusLine =
        "We are checking the new notice with the building management and will update you at least every 30 minutes.";
      nextProgress.lastUpdateNotice = "Checking the new building notice";
      const r = step("gs-bldg-repair");
      if (r) {
        r.previousTimeWindow = r.timeWindow;
        r.timeWindow = "CHECKING";
      }
      return { tickets: nextTickets, progress: nextProgress };
    }

    case "ev-bldg-1630": {
      // Internal-only: weekend recording at the building management.
      const hv = ticket("tkt-bldg-hv");
      if (hv) {
        setStatus(hv, "waiting_external");
        hv.adaptedReason =
          "Weekend recording, call back Monday; heating company number given for emergencies. No plan within 60 minutes: Property Management lead decides (11.5).";
      }
      return { tickets: nextTickets, progress };
    }

    case "ev-wifi-1050": {
      const repair = ticket("tkt-wifi-repair");
      if (repair) {
        setStatus(repair, "waiting_external");
        repair.dueLabel = "PROVIDER 13:00";
        repair.adaptedReason =
          "Provider status page: fiber outage in 12047 Berlin Neukölln, expected fix 13:00.";
      }
      nextProgress.currentStep = Math.max(nextProgress.currentStep, 1);
      nextProgress.causeFoundTime = "TODAY 10:50";
      nextProgress.guestStatusLine =
        "Your internet provider reports a fiber outage in your area. Their expected fix time is 13:00.";
      nextProgress.lastUpdateNotice = "Cause found: provider outage";
      const r = step("gs-wifi-repair");
      if (r) {
        r.label = "Provider fixing an outage in your area";
        r.timeWindow = "13:00 PROVIDER ESTIMATE";
      }
      return { tickets: nextTickets, progress: nextProgress };
    }

    default:
      break;
  }

  if (event.kind === "resolution") {
    for (const t of nextTickets) {
      if (t.track === "bridge" && !t.internalOnly && t.status !== "done") {
        t.status = "done";
      }
    }
    nextProgress.currentStep = 3;
    nextProgress.fixedTime = `TODAY ${event.timeShort}`;
    nextProgress.awaitingGuestConfirmation = true;
    nextProgress.nowCardEyebrow = "Ready for your confirmation";
    nextProgress.nowCardBody =
      "Please let us know whether everything works for you, so we can close your case.";
    nextProgress.guestStatusLine =
      "This should now be resolved. Confirm below once you have checked.";
    nextProgress.lastUpdateNotice = "Ready for your confirmation";
    nextProgress.guestActiveSteps = nextProgress.guestActiveSteps.map((s) =>
      s.id.includes("confirm")
        ? { ...s, state: "active", timeWindow: "AWAITING YOU" }
        : { ...s, state: "done" }
    );
    return { tickets: nextTickets, progress: nextProgress };
  }

  if (event.kind === "plan_pivot") {
    // Unknown pivot: block the repair track, keep the guest informed, invent no time.
    for (const t of nextTickets) {
      if (t.track === "repair" && !t.internalOnly && t.status !== "done") {
        t.status = "blocked";
        t.adaptedReason = event.label;
      }
    }
    nextProgress.currentStep = 2;
    nextProgress.previousHelpWindow = nextProgress.helpOnTheWayTime;
    nextProgress.helpOnTheWayTime = "UPDATING PLAN";
    nextProgress.lastUpdateNotice = "Plan updated";
    nextProgress.guestStatusLine =
      "Our plan has changed. We will share the new next step and its time as soon as it is confirmed.";
    return { tickets: nextTickets, progress: nextProgress };
  }

  // Unknown internal update: log it, do not mark work as done that nobody reported.
  nextProgress.lastUpdateNotice = `Updated at ${event.timeShort}`;
  return { tickets: nextTickets, progress: nextProgress };
}

/**
 * Internal tickets (owner, compensation, approvals, guest-update routine)
 * never change the guest card and never appear in a guest view.
 */
export function isInternalTicket(ticket: ParallelTicket): boolean {
  return (
    ticket.internalOnly === true ||
    ticket.guestVisible === false ||
    ticket.track === "internal" ||
    ticket.track === "comms" ||
    ticket.id === "tkt-repair-owner" ||
    ticket.team === "Guest Experience"
  );
}

/** True when a ticket may be summarised on a guest view (never its internal fields). */
export function isGuestVisibleTicket(ticket: ParallelTicket): boolean {
  return !isInternalTicket(ticket);
}

/**
 * Applies a manual ticket status change triggered from the Company View,
 * keeping the Guest Progress Card in sync.
 */
export function syncGuestProgressFromTicketUpdate(
  updatedTicket: ParallelTicket,
  allTickets: ParallelTicket[],
  progress: GuestProgressState,
  timeShort: string
): GuestProgressState {
  // Owner / compensation / internal tickets do NOT touch the guest card.
  if (isInternalTicket(updatedTicket)) {
    return progress;
  }

  const next: GuestProgressState = {
    ...progress,
    guestActiveSteps: progress.guestActiveSteps.map((s) => ({ ...s })),
    updateCount: progress.updateCount + 1,
    lastUpdatedAt: timeShort,
  };

  // Same rule as lib/case-closure.ts fixTickets: the fix is the guest-visible
  // repair work (bridge work only when a case has no repair track). Relief
  // alone (a heater, a backup key) does not make the problem fixed.
  const visible = allTickets.filter((t) => !isInternalTicket(t) && !t.isPlanB);
  const repairWork = visible.filter((t) => t.track === "repair");
  const fixWork = repairWork.length > 0 ? repairWork : visible.filter((t) => t.track === "bridge");
  const allBridgeDone = fixWork.length > 0 && fixWork.every((t) => t.status === "done");

  if (updatedTicket.status === "done") {
    next.currentStep = Math.max(next.currentStep, allBridgeDone ? 3 : 2);
    if (allBridgeDone) {
      next.fixedTime = `TODAY ${timeShort}`;
      next.awaitingGuestConfirmation = true;
      next.nowCardEyebrow = "Ready for your confirmation";
      next.nowCardBody =
        "Our team has completed the planned actions. Please confirm below that everything is good.";
      next.guestStatusLine =
        "The planned actions are complete. Confirm below whenever you are ready.";
    } else {
      next.helpOnTheWayTime = `TODAY ${timeShort}`;
      next.guestStatusLine = `Update: ${updatedTicket.guestMilestoneEffect}.`;
    }
    next.lastUpdateNotice = updatedTicket.guestMilestoneEffect;
  } else if (updatedTicket.status === "blocked") {
    next.currentStep = Math.max(next.currentStep, 2);
    next.lastUpdateNotice = "Plan adapted";
    next.guestStatusLine =
      "We adjusted our plan in the background. We will share the next step as soon as it is confirmed.";
  }

  return next;
}
