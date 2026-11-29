import fs from "node:fs";
import path from "node:path";
import {
  loadUnitWithInheritance,
  S01_UNIT_ID,
  type CleaningOrRepairJob,
  type PropertyLayerRecord,
  type ResolvedUnit,
  type UnitRecord,
} from "@/lib/data";
import type {
  ArbioTeam,
  ParallelTicket,
  ProblemPatternId,
  TicketTrack,
} from "@/lib/playbooks";
import { toSafeSingleLine } from "@/lib/untrusted-text";

/**
 * Learned memory: OPERATOR SIDE ONLY.
 *
 * What it is: short notes that the team (or the repair history in data/)
 * leaves for future cases, scoped to a unit, building, property, city or a
 * piece of equipment, plus learned changes to the default ticket plan.
 *
 * Rules (merge decision 5):
 * - Never injected into guest prompts and never sent to a guest. There is no
 *   learned fast-path reply: `retrieveLearnedMemories().bestAutoReply` is
 *   always null, and entries carry at most an `operatorSuggestion` that a team
 *   member may adapt by hand.
 * - Operator edits, additions, deletions, manual notes and department updates
 *   are stored as "proposed". Only an explicit approve action
 *   (`setLearnedEntryStatus(id, "approved")`, `/api/learning` action
 *   `set_status`) makes them active. Editing an approved entry sets it back to
 *   "proposed".
 * - Tickets added by a learned pattern are internal and never guest-visible.
 * - Bootstrap entries contain only facts from data/ and cite their exact
 *   source (`cleaning_and_repairs #<jobId>`, knowledge entry titles in
 *   `relatedSources`).
 * - Learned entries cite `Learned operator note · ...`. That is a label, never
 *   a HOW_WE_WORK citation (`isLearnedSourceCitation`).
 * - Units are resolved by exact id or exact name only. Free text never picks
 *   a unit.
 *
 * Persistence: a JSON file under `.runtime/` (gitignored) plus a process
 * cache on globalThis. That is fine for a local demo (`next dev`/`next start`
 * on one machine). On serverless hosting the file system is read-only or per
 * instance, so learned notes are not shared between instances and can vanish
 * on a cold start. Set `ARBIO_LEARNING_IN_MEMORY=1` to skip the file, or
 * `ARBIO_LEARNING_STORE_PATH` to move it.
 */

export type LearningScopeType =
  | "unit"
  | "building"
  | "property"
  | "city"
  | "equipment";

/**
 * `auto_reply_rule` is kept for type compatibility only. New entries are
 * `asset_fact` (a note) or `ticket_pattern` (a learned plan change).
 */
export type LearningEntryKind =
  | "asset_fact"
  | "ticket_pattern"
  | "auto_reply_rule";

export type LearningApprovalStatus = "approved" | "proposed";

export interface LearnedTicketOverride {
  matchTitleKeyword: string;
  team?: ArbioTeam;
  owner?: string;
  track?: TicketTrack;
  dueLabel?: string;
  title?: string;
  detail?: string;
  /** Appended to the ticket's existing detail instead of replacing it. */
  appendDetail?: string;
}

export interface LearnedAddedTicket {
  title: string;
  detail: string;
  track: TicketTrack;
  team: ArbioTeam;
  owner: string;
  dueLabel: string;
  rule: string;
}

export interface TicketMutationSpec {
  patternId: ProblemPatternId;
  addedTickets?: LearnedAddedTicket[];
  removedTitleKeywords?: string[];
  overrides?: LearnedTicketOverride[];
}

/**
 * @deprecated Learned replies are never sent to guests. Kept so older callers
 * still type-check; no entry created by this module sets `autoReply`.
 */
export interface AutoReplyRuleSpec {
  replyEn: string;
  replyDe: string;
  handover: boolean;
  skipWizard: boolean;
}

export interface LearnedMemoryEntry {
  id: string;
  kind: LearningEntryKind;
  status: LearningApprovalStatus;
  scopeType: LearningScopeType;
  /** Exact resourceId (unt-*, bld-*, prp-*, cty-*) or equipment tag (eq:*) */
  resourceId: string;
  scopeLabel: string;
  equipmentTag?: string;
  patternId?: ProblemPatternId;
  title: string;
  summary: string;
  keywords: string[];
  /**
   * Exact source: `cleaning_and_repairs #<jobId>` for bootstrap entries, or a
   * `Learned operator note · ...` label. Never a HOW_WE_WORK citation.
   */
  sourceCitation: string;
  /** Further exact sources (other jobs, knowledge entry titles, HOW_WE_WORK sections). */
  relatedSources?: string[];
  learnedFromCaseId?: string;
  origin: "historical_bootstrap" | "human_decision" | "ai_distilled";
  ticketMutation?: TicketMutationSpec;
  /**
   * Wording a team member approved for a guest earlier. Operator-only
   * suggestion: shown in /company, adapted by hand, never sent automatically.
   */
  operatorSuggestion?: string;
  /** @deprecated Never set. See `AutoReplyRuleSpec`. */
  autoReply?: AutoReplyRuleSpec;
  hitCount: number;
  createdAt: string;
  updatedAt: string;
  approvedAt?: string;
  lastUsedAt?: string;
}

export interface DecisionDeltaEvent {
  id: string;
  caseId: string;
  unitId: string;
  unitName: string;
  actionType:
    | "ticket_edited"
    | "ticket_added"
    | "ticket_deleted"
    | "plan_refined"
    | "department_insight"
    | "guest_reply_edited"
    | "case_resolved";
  summary: string;
  createdAt: string;
}

const STORE_VERSION = 2 as const;

interface LearningStoreData {
  version: typeof STORE_VERSION;
  bootstrapped: boolean;
  entries: LearnedMemoryEntry[];
  events: DecisionDeltaEvent[];
}

export interface ResolvedHierarchyContext {
  unit: ResolvedUnit;
  unitId: string;
  buildingId: string | null;
  propertyId: string | null;
  cityId: string | null;
  equipmentTags: string[];
  /**
   * True when the unit was found by exact id or exact name. False means the
   * compatibility fallback of `resolveUnitByHint` was used; learned memory is
   * then neither read nor written.
   */
  matched: boolean;
}

/** Prefix of every learned (non-data) source label. */
export const LEARNED_SOURCE_PREFIX = "Learned operator note";

/** True for learned labels, including the legacy `LEARNED:<caseId>` form. */
export function isLearnedSourceCitation(source: string): boolean {
  const s = source.trim();
  return s.startsWith(LEARNED_SOURCE_PREFIX) || /^LEARNED:/i.test(s);
}

function learnedSourceLabel(caseId?: string): string {
  return caseId
    ? `${LEARNED_SOURCE_PREFIX} · case ${caseId}`
    : `${LEARNED_SOURCE_PREFIX} · manual entry`;
}

const GLOBAL_LEARNING_KEY = "__arbioLearningMemoryStore__";
const DEFAULT_STORE_PATH = path.join(
  process.cwd(),
  ".runtime",
  "learning-memory.json"
);

function getStorePath(): string {
  return process.env.ARBIO_LEARNING_STORE_PATH?.trim() || DEFAULT_STORE_PATH;
}

function isMemoryOnlyMode(): boolean {
  return process.env.ARBIO_LEARNING_IN_MEMORY === "1";
}

function readDataJson<T>(filename: string): T {
  const fullPath = path.join(process.cwd(), "data", filename);
  return JSON.parse(fs.readFileSync(fullPath, "utf8")) as T;
}

export function tokenizeKeywords(text: string): string[] {
  const lower = text.toLowerCase();
  const raw = lower
    .replace(/f\.(\d+)/g, "f.$1 f$1")
    .split(/[^a-zäöüß0-9.-]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3);

  const stop = new Set([
    "the",
    "and",
    "for",
    "with",
    "that",
    "this",
    "from",
    "are",
    "was",
    "have",
    "has",
    "not",
    "can",
    "you",
    "our",
    "und",
    "der",
    "die",
    "das",
    "ist",
    "mit",
    "für",
    "wir",
    "sie",
    "ein",
    "eine",
    "nicht",
  ]);
  return Array.from(new Set(raw.filter((w) => !stop.has(w))));
}

export function detectEquipmentTags(
  unit: ResolvedUnit,
  extraText: string = ""
): string[] {
  const combined = [
    unit.profile.name,
    unit.profile.technical.heating ?? "",
    unit.profile.technical.boiler ?? "",
    unit.profile.wifiDetails.ssid ?? "",
    unit.profile.wifiDetails.routerLocation ?? "",
    unit.operationalInfo.notes ?? "",
    ...unit.inherited.operationalNotes.map((n) => n.note),
    extraText,
  ]
    .join(" ")
    .toLowerCase();

  const tags = new Set<string>();
  if (
    combined.includes("vaillant") ||
    combined.includes("ecotec") ||
    combined.includes("gastherme") ||
    /\bf\.?\s?(28|29|22|75)\b/.test(combined)
  ) {
    tags.add("eq:vaillant-ecotec");
  }
  if (
    combined.includes("hv brandl") ||
    combined.includes("central heating of the building")
  ) {
    tags.add("eq:central-heating-hv-brandl");
  }
  if (
    combined.includes("fritz") ||
    combined.includes("vodafone") ||
    combined.includes("router") ||
    combined.includes("wifi") ||
    combined.includes("wi-fi") ||
    combined.includes("wlan") ||
    combined.includes("internet")
  ) {
    tags.add("eq:router-wifi");
  }
  if (
    combined.includes("washing machine") ||
    combined.includes("waschmaschine") ||
    combined.includes("laundry") ||
    combined.includes("dryer")
  ) {
    tags.add("eq:washing-machine");
  }
  if (
    combined.includes("keypad") ||
    combined.includes("smart lock") ||
    combined.includes("türschloss") ||
    combined.includes("key box") ||
    combined.includes("keybox")
  ) {
    tags.add("eq:smart-lock");
  }
  if (combined.includes("mould") || combined.includes("mold") || combined.includes("schimmel")) {
    tags.add("eq:mould-dampness");
  }
  if (combined.includes("smoke detector") || combined.includes("rauchmelder")) {
    tags.add("eq:smoke-detector");
  }
  return Array.from(tags);
}

function normalizeUnitName(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

function buildHierarchy(unitId: string, matched: boolean): ResolvedHierarchyContext {
  const resolved = loadUnitWithInheritance(unitId);
  return {
    unit: resolved,
    unitId: resolved.resourceId,
    buildingId: resolved.hierarchy.building?.resourceId ?? null,
    propertyId: resolved.hierarchy.property?.resourceId ?? null,
    cityId: resolved.hierarchy.city?.resourceId ?? null,
    // Equipment comes from the unit's own data only, never from message text.
    equipmentTags: detectEquipmentTags(resolved),
    matched,
  };
}

/**
 * Exact lookup: `unitId` must equal a unit's resourceId, or `unitName` must
 * equal a unit's profile name (case and surrounding space ignored). No
 * substring matching, no aliases from free text, no fallback.
 */
export function resolveUnitStrict(params: {
  unitId?: string;
  unitName?: string;
}): ResolvedHierarchyContext | null {
  const units = readDataJson<UnitRecord[]>("units.json");
  let matched: UnitRecord | undefined;
  if (params.unitId) {
    matched = units.find((u) => u.resourceId === params.unitId?.trim());
  }
  if (!matched && params.unitName) {
    const target = normalizeUnitName(params.unitName);
    matched = units.find((u) => normalizeUnitName(u.profile.name) === target);
  }
  return matched ? buildHierarchy(matched.resourceId, true) : null;
}

/**
 * @deprecated Operator-side compatibility helper. Use `resolveUnitStrict`.
 * Never use it for guest-facing decisions: the guest's unit must come from the
 * server-side session or reservation, not from client-supplied text.
 *
 * Exact id or exact name only (`messageText` is ignored for the unit choice).
 * When nothing matches it returns the S01 unit with `matched: false`, so old
 * callers keep a value; this module never reads or writes learned memory for
 * an unmatched unit.
 */
export function resolveUnitByHint(params: {
  unitId?: string;
  unitName?: string;
  messageText?: string;
}): ResolvedHierarchyContext {
  return (
    resolveUnitStrict({ unitId: params.unitId, unitName: params.unitName }) ??
    buildHierarchy(S01_UNIT_ID, false)
  );
}

export function listSelectableUnits(): Array<{
  unitId: string;
  unitName: string;
  buildingId: string | null;
  propertyName: string;
  cityName: string;
}> {
  const units = readDataJson<UnitRecord[]>("units.json");
  const props = readDataJson<PropertyLayerRecord[]>("properties.json");
  return units.map((u) => {
    const ancestors = props.filter((p) => u.pmsId.startsWith(`${p.pmsId}.`));
    const city = ancestors.find((a) => a.layer === "city");
    const prop = ancestors.find((a) => a.layer === "property");
    const bld = ancestors.find((a) => a.layer === "building");
    return {
      unitId: u.resourceId,
      unitName: u.profile.name,
      buildingId: bld?.resourceId ?? null,
      propertyName: prop?.profile?.name ?? u.profile.name,
      cityName: city?.city ?? "Berlin",
    };
  });
}

// ---------------------------------------------------------------------------
// Bootstrap from data/cleaning_and_repairs.json
// ---------------------------------------------------------------------------

/**
 * Data-backed starting entries. Every sentence is taken from the cited jobs,
 * unit data or knowledge entries; nothing else is added. An entry is only
 * created when its job exists in data/.
 */
function buildHistoricalBootstrapEntries(): LearnedMemoryEntry[] {
  const jobs = readDataJson<CleaningOrRepairJob[]>("cleaning_and_repairs.json");
  const hasJob = (id: number) => jobs.some((j) => j.jobId === id);
  const entries: LearnedMemoryEntry[] = [];
  const bootIso = "2026-11-28T09:55:00+01:00";
  const base = {
    status: "approved" as const,
    origin: "historical_bootstrap" as const,
    hitCount: 0,
    createdAt: bootIso,
    updatedAt: bootIso,
    approvedAt: bootIso,
  };

  // 1. Kanalblick Work and Stay: router replaced (job 31906841).
  if (hasJob(31906841)) {
    entries.push({
      ...base,
      id: "mem-boot-kb12-fritzbox",
      kind: "asset_fact",
      scopeType: "unit",
      resourceId: "unt-467bd4d4d64f",
      scopeLabel: "Kanalblick Work and Stay",
      equipmentTag: "eq:router-wifi",
      patternId: "connectivity_outage",
      title: "Router replaced by a FRITZ!Box 5590 Fiber on 15.11.2026",
      summary:
        "Job 31906841 (finished 15.11.2026): old Vodafone Station replaced by a FRITZ!Box 5590 Fiber, new network KB12-5G, 500 Mbit measured. The knowledge entry \"Kanalblick 1.2 internet\" still describes the Vodafone Station, so its network name and restart steps are outdated for this flat.",
      keywords: [
        "wifi",
        "wi-fi",
        "wlan",
        "internet",
        "router",
        "vodafone",
        "fritz",
        "fritzbox",
        "kb12",
        "kanalblick-12",
        "slow",
        "down",
      ],
      sourceCitation: "cleaning_and_repairs #31906841",
      relatedSources: ["Kanalblick 1.2 internet"],
    });
  }

  // 2. Kanalblick Loft: washing machine out of order (job 31730940, follow-up 31143390).
  if (hasJob(31730940)) {
    entries.push({
      ...base,
      id: "mem-boot-kbloft-washer",
      kind: "asset_fact",
      scopeType: "unit",
      resourceId: "unt-01c572fed84c",
      scopeLabel: "Kanalblick Loft",
      equipmentTag: "eq:washing-machine",
      patternId: "appliance_or_fixture_issue",
      title: "Washing machine marked out of order since 20.11.2026",
      summary:
        "Job 31730940 (finished 20.11.2026): motor carbon brushes worn, part ordered from the manufacturer, delivery date unknown (maybe 1 to 2 weeks), machine marked out of order. Job 31143390 (repair when the part arrives) is not started. Do not tell guests the machine works and do not promise a repair date.",
      keywords: [
        "washing",
        "machine",
        "washer",
        "laundry",
        "waschmaschine",
        "waschen",
        "clothes",
        "defekt",
      ],
      sourceCitation: "cleaning_and_repairs #31730940",
      relatedSources: ["cleaning_and_repairs #31143390", "HOW_WE_WORK 7"],
    });
  }

  // 3. Lindenhof Loft 31: F.28 again after the closed job 31360996.
  if (hasJob(31360996)) {
    entries.push({
      ...base,
      id: "mem-boot-loft31-f28",
      kind: "ticket_pattern",
      scopeType: "unit",
      resourceId: "unt-a80ad179fd0b",
      scopeLabel: "Lindenhof Loft 31",
      equipmentTag: "eq:vaillant-ecotec",
      patternId: "heating_unit_failure",
      title: "F.28 again after the closed repair job 31360996",
      summary:
        "Job 31360996 (finished 12.11.2026, Haustechnik Kowalczyk): ignition electrode dirty, cleaned, boiler worked again; the boiler is from 2009 and replacement was recommended, offer by email. Job 31370298 (11.11.2026): one electric heater stays in the flat, hallway cupboard. The same fault after a closed job is the HOW_WE_WORK 7 \"What often goes wrong\" case.",
      keywords: [
        "f.28",
        "f28",
        "boiler",
        "vaillant",
        "ecotec",
        "heating",
        "heizung",
        "therme",
        "cold",
        "kalt",
        "electrode",
      ],
      sourceCitation: "cleaning_and_repairs #31360996",
      relatedSources: ["cleaning_and_repairs #31370298", "HOW_WE_WORK 7"],
      ticketMutation: {
        patternId: "heating_unit_failure",
        overrides: [
          {
            matchTitleKeyword: "kowalczyk",
            appendDetail:
              "Learned from #31360996 (12.11.2026): ignition electrode was dirty and cleaned; the boiler is from 2009 and replacement was recommended.",
          },
        ],
      },
    });
  }

  // 4. Lindenhof Garden Flat 02: mould back after treatment (jobs 31918727, 31267109).
  if (hasJob(31918727)) {
    entries.push({
      ...base,
      id: "mem-boot-garden02-mould",
      kind: "ticket_pattern",
      scopeType: "unit",
      resourceId: "unt-f781c5368a2e",
      scopeLabel: "Lindenhof Garden Flat 02",
      equipmentTag: "eq:mould-dampness",
      patternId: "health_or_relocation",
      title: "Bathroom mould came back after the October 2026 treatment",
      summary:
        "Job 31918727 (16.10.2026): ceiling and wall behind the washing machine treated and painted. Job 31267109 (21.10.2026): dehumidifier placed in the bathroom. Knowledge entry \"Garden Flat 02: mould history\" lists earlier complaints in 03/2025 and 01/2026. A move follows HOW_WE_WORK 10.2 to 10.5.",
      keywords: [
        "mould",
        "mold",
        "schimmel",
        "bathroom",
        "ceiling",
        "asthma",
        "damp",
      ],
      sourceCitation: "cleaning_and_repairs #31918727",
      relatedSources: [
        "cleaning_and_repairs #31267109",
        "Garden Flat 02: mould history",
        "HOW_WE_WORK 10",
      ],
      ticketMutation: {
        patternId: "health_or_relocation",
        overrides: [
          {
            matchTitleKeyword: "replacement availability",
            appendDetail:
              "Learned from #31918727 and #31267109: the mould came back after the paint (16.10.) and the dehumidifier (21.10.). Hold the replacement before telling the guest (HOW_WE_WORK 10.4).",
          },
        ],
      },
    });
  }

  return entries;
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

function freshStore(): LearningStoreData {
  return {
    version: STORE_VERSION,
    bootstrapped: true,
    entries: buildHistoricalBootstrapEntries(),
    events: [],
  };
}

function loadStore(): LearningStoreData {
  const g = globalThis as Record<string, unknown>;
  const cached = g[GLOBAL_LEARNING_KEY] as LearningStoreData | undefined;
  if (cached && cached.version === STORE_VERSION) {
    return cached;
  }

  const storePath = getStorePath();
  if (!isMemoryOnlyMode() && fs.existsSync(storePath)) {
    try {
      const parsed = JSON.parse(
        fs.readFileSync(storePath, "utf8")
      ) as LearningStoreData;
      // Older files (version 1) may hold auto-approved entries and guest reply
      // templates. They are discarded and rebuilt from the bootstrap.
      if (
        parsed &&
        parsed.version === STORE_VERSION &&
        Array.isArray(parsed.entries)
      ) {
        g[GLOBAL_LEARNING_KEY] = parsed;
        return parsed;
      }
    } catch {
      // Rebuild cleanly on a corrupt file
    }
  }

  const initial = freshStore();
  g[GLOBAL_LEARNING_KEY] = initial;
  persistStore(initial);
  return initial;
}

function persistStore(data: LearningStoreData): void {
  const g = globalThis as Record<string, unknown>;
  g[GLOBAL_LEARNING_KEY] = data;
  if (isMemoryOnlyMode()) return;

  try {
    const storePath = getStorePath();
    fs.mkdirSync(path.dirname(storePath), { recursive: true });
    const tmpPath = `${storePath}.${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), "utf8");
    fs.renameSync(tmpPath, storePath);
  } catch {
    // Non-fatal in read-only environments (serverless); the process cache stays active
  }
}

let hitPersistScheduled = false;
function schedulePersistHitCounts(data: LearningStoreData): void {
  if (isMemoryOnlyMode() || hitPersistScheduled) return;
  hitPersistScheduled = true;
  setTimeout(() => {
    hitPersistScheduled = false;
    persistStore(data);
  }, 250).unref?.();
}

export function resetLearningStoreToBootstrap(): LearningStoreData {
  const fresh = freshStore();
  persistStore(fresh);
  return fresh;
}

function scopeIdsFor(ctx: ResolvedHierarchyContext): Set<string> {
  return new Set(
    [ctx.unitId, ctx.buildingId, ctx.propertyId, ctx.cityId].filter(
      (id): id is string => Boolean(id)
    )
  );
}

export function listLearnedEntries(filter?: {
  unitId?: string;
  unitName?: string;
  status?: LearningApprovalStatus;
}): LearnedMemoryEntry[] {
  const store = loadStore();
  let list = [...store.entries];

  if (filter?.status) {
    list = list.filter((e) => e.status === filter.status);
  }

  if (filter?.unitId || filter?.unitName) {
    const ctx = resolveUnitStrict({
      unitId: filter.unitId,
      unitName: filter.unitName,
    });
    if (!ctx) return [];
    const allowedIds = scopeIdsFor(ctx);
    const equipSet = new Set(ctx.equipmentTags);
    list = list.filter(
      (e) =>
        allowedIds.has(e.resourceId) ||
        (e.scopeType === "equipment" && equipSet.has(e.resourceId)) ||
        (e.equipmentTag && equipSet.has(e.equipmentTag) && e.scopeType !== "unit")
    );
  }

  return list.sort((a, b) => {
    if (a.status !== b.status) return a.status === "proposed" ? -1 : 1;
    return b.updatedAt.localeCompare(a.updatedAt);
  });
}

export function listDecisionEvents(limit: number = 20): DecisionDeltaEvent[] {
  const store = loadStore();
  return store.events.slice(0, limit);
}

/**
 * Hierarchical keyword retrieval for OPERATOR-SIDE context (interpretation,
 * refine, ticket plans). Respects the unit -> building -> property -> city
 * graph, so notes from another building never leak, while equipment notes are
 * shared across identical hardware. Only approved entries unless
 * `onlyApproved: false`. An unknown unit gives no matches.
 *
 * `bestAutoReply` is always null: learned memory never answers a guest.
 */
export function retrieveLearnedMemories(params: {
  unitId?: string;
  unitName?: string;
  messageText: string;
  patternId?: ProblemPatternId;
  onlyApproved?: boolean;
  maxResults?: number;
  recordHit?: boolean;
}): {
  hierarchy: ResolvedHierarchyContext;
  matched: LearnedMemoryEntry[];
  /** @deprecated Always null (no learned guest replies). */
  bestAutoReply: LearnedMemoryEntry | null;
} {
  const hierarchy = resolveUnitByHint({
    unitId: params.unitId,
    unitName: params.unitName,
  });
  if (!hierarchy.matched) {
    return { hierarchy, matched: [], bestAutoReply: null };
  }

  const store = loadStore();
  const queryTokens = tokenizeKeywords(params.messageText);
  const querySet = new Set(queryTokens);
  const lowerMsg = params.messageText.toLowerCase();
  const equipSet = new Set(hierarchy.equipmentTags);

  const scored: Array<{ entry: LearnedMemoryEntry; score: number }> = [];

  for (const entry of store.entries) {
    if (params.onlyApproved !== false && entry.status !== "approved") {
      continue;
    }

    // 1. Strict graph scope check
    let scopeWeight = 0;
    if (entry.scopeType === "unit" && entry.resourceId === hierarchy.unitId) {
      scopeWeight = 10;
    } else if (
      entry.scopeType === "building" &&
      hierarchy.buildingId &&
      entry.resourceId === hierarchy.buildingId
    ) {
      scopeWeight = 8.5;
    } else if (
      entry.scopeType === "property" &&
      hierarchy.propertyId &&
      entry.resourceId === hierarchy.propertyId
    ) {
      scopeWeight = 6;
    } else if (
      entry.scopeType === "equipment" &&
      (equipSet.has(entry.resourceId) ||
        (entry.equipmentTag && equipSet.has(entry.equipmentTag)))
    ) {
      scopeWeight = 5.5;
    } else if (
      entry.scopeType === "city" &&
      hierarchy.cityId &&
      entry.resourceId === hierarchy.cityId
    ) {
      scopeWeight = 3;
    }

    if (scopeWeight === 0) continue;

    // 2. Keyword + pattern overlap
    let keywordHits = 0;
    for (const kw of entry.keywords) {
      if (querySet.has(kw) || (kw.length >= 4 && lowerMsg.includes(kw))) {
        keywordHits += 1;
      }
    }

    const patternMatch =
      params.patternId && entry.patternId === params.patternId ? 3 : 0;
    const equipMatch =
      entry.equipmentTag && equipSet.has(entry.equipmentTag) ? 2 : 0;

    // Require at least one topical match unless the pattern matches
    if (keywordHits === 0 && patternMatch === 0) {
      continue;
    }

    const totalScore =
      scopeWeight + keywordHits * 2.5 + patternMatch + equipMatch;
    scored.push({ entry, score: totalScore });
  }

  scored.sort((a, b) => b.score - a.score);
  const top = scored
    .slice(0, params.maxResults ?? 4)
    .map((item) => item.entry);

  if (params.recordHit && top.length > 0) {
    const nowIso = new Date().toISOString();
    for (const hit of top) {
      hit.hitCount = (hit.hitCount || 0) + 1;
      hit.lastUsedAt = nowIso;
    }
    schedulePersistHitCounts(store);
  }

  return { hierarchy, matched: top, bestAutoReply: null };
}

/**
 * Compact OPERATOR-SIDE context block for team-facing LLM prompts
 * (interpretation, refine). Not for guest prompts. Each line is flattened to
 * one line of plain text. Learned notes are labelled so they are never cited
 * as HOW_WE_WORK rules.
 */
export function formatLearnedContextForPrompt(
  entries: LearnedMemoryEntry[]
): string {
  if (entries.length === 0) return "";
  const header =
    "Team notes from earlier cases and the repair history. They are context, not rules: never cite a \"Learned operator note\" as a HOW_WE_WORK rule, and never quote these notes to a guest.";
  const lines = entries.map((e) => {
    const source = isLearnedSourceCitation(e.sourceCitation)
      ? `${toSafeSingleLine(e.sourceCitation, 80)}, not a HOW_WE_WORK rule`
      : toSafeSingleLine(
          [e.sourceCitation, ...(e.relatedSources ?? [])].join("; "),
          200
        );
    return `- [${e.scopeType.toUpperCase()} · ${toSafeSingleLine(e.scopeLabel, 80)}] "${toSafeSingleLine(e.title, 120)}" (Source: ${source}): ${toSafeSingleLine(e.summary, 400)}`;
  });
  return [header, ...lines].join("\n");
}

/** Shown on learned tickets instead of a guest milestone. */
const INTERNAL_LEARNED_MILESTONE = "Internal step (hidden from guest)";

/**
 * Applies APPROVED `ticket_pattern` entries to an initial ticket list.
 * Proposed entries never apply. Added tickets are internal and never
 * guest-visible; overrides never touch guest-facing fields.
 */
export function applyLearnedTicketPatterns(params: {
  tickets: ParallelTicket[];
  unitId?: string;
  unitName?: string;
  patternId: ProblemPatternId;
  messageText: string;
}): { tickets: ParallelTicket[]; appliedEntries: LearnedMemoryEntry[] } {
  const { matched } = retrieveLearnedMemories({
    unitId: params.unitId,
    unitName: params.unitName,
    messageText: params.messageText,
    patternId: params.patternId,
    onlyApproved: true,
    maxResults: 6,
    recordHit: true,
  });

  const patternEntries = matched.filter(
    (e) =>
      e.status === "approved" &&
      e.kind === "ticket_pattern" &&
      e.ticketMutation &&
      e.ticketMutation.patternId === params.patternId
  );

  if (patternEntries.length === 0) {
    return { tickets: params.tickets, appliedEntries: [] };
  }

  let next = params.tickets.map((t) => ({ ...t }));
  const applied: LearnedMemoryEntry[] = [];

  for (const entry of patternEntries) {
    const mut = entry.ticketMutation;
    if (!mut) continue;
    let changed = false;
    const learnedReason = `Learned (${entry.sourceCitation})`;

    // 1. Remove suppressed tickets
    if (mut.removedTitleKeywords && mut.removedTitleKeywords.length > 0) {
      const beforeLen = next.length;
      next = next.filter(
        (t) =>
          !mut.removedTitleKeywords!.some((kw) =>
            t.title.toLowerCase().includes(kw.toLowerCase())
          )
      );
      if (next.length < beforeLen) changed = true;
    }

    // 2. Team / owner / due / detail overrides (guest-facing fields untouched)
    if (mut.overrides && mut.overrides.length > 0) {
      next = next.map((t) => {
        const ov = mut.overrides!.find((o) =>
          t.title.toLowerCase().includes(o.matchTitleKeyword.toLowerCase())
        );
        if (!ov) return t;
        changed = true;
        const detail = ov.detail ?? t.detail;
        return {
          ...t,
          ...(ov.team ? { team: ov.team } : {}),
          ...(ov.owner ? { owner: ov.owner } : {}),
          ...(ov.track ? { track: ov.track } : {}),
          ...(ov.dueLabel ? { dueLabel: ov.dueLabel } : {}),
          ...(ov.title ? { title: ov.title } : {}),
          detail: ov.appendDetail ? `${detail} ${ov.appendDetail}`.trim() : detail,
          adaptedReason: learnedReason,
        };
      });
    }

    // 3. Append learned internal tickets if not already present
    if (mut.addedTickets && mut.addedTickets.length > 0) {
      for (const add of mut.addedTickets) {
        const exists = next.some(
          (t) => t.title.toLowerCase() === add.title.toLowerCase()
        );
        if (!exists) {
          changed = true;
          next.push({
            id: `tkt-learned-${entry.id}-${next.length + 1}`,
            track: add.track,
            team: add.team,
            owner: add.owner,
            title: add.title,
            detail: add.detail,
            status: "queued",
            dueLabel: add.dueLabel,
            rule: add.rule || entry.sourceCitation,
            adaptedReason: learnedReason,
            guestMilestoneEffect: INTERNAL_LEARNED_MILESTONE,
            internalOnly: true,
            guestVisible: false,
          });
        }
      }
    }

    if (changed) {
      applied.push(entry);
    }
  }

  return { tickets: next, appliedEntries: applied };
}

function recordDeltaEvent(
  store: LearningStoreData,
  ev: Omit<DecisionDeltaEvent, "id" | "createdAt">
) {
  store.events.unshift({
    id: `ev-learn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: new Date().toISOString(),
    ...ev,
  });
  if (store.events.length > 60) {
    store.events.length = 60;
  }
}

/**
 * Removes access secrets and contact data from operator text before it is
 * stored: emails, phone numbers, door codes like 1234#, and values after
 * "password", "PIN" or "code".
 */
function redactSecrets(raw: string): string {
  return raw
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email removed]")
    .replace(/(?:\+|\b00)\d[\d\s()\/-]{6,}\d/g, "[phone removed]")
    .replace(/\b0\d{2,4}[\s\/-]?\d{4,}\b/g, "[phone removed]")
    .replace(/\b\d{3,8}#/g, "[code removed]")
    .replace(
      /\b(password|passwort|kennwort|pin|code|wlan-?key)\b(\s*(?:is|ist|:|=)?\s*)(?=[^\s,.;]*\d)[^\s,.;]+/gi,
      "$1$2[removed]"
    )
    // A person named with a title ("Herr Novak", "Mrs Smith"): the note is
    // about the place, not about people who are not in data/.
    .replace(/(?<![\p{L}])(Herr|Frau|Hr\.|Fr\.|Mr\.?|Mrs\.?|Ms\.?)\s+\p{Lu}[\p{L}-]+/gu, "$1 [name removed]");
}

/**
 * For wording that may later be adapted for a guest (operator suggestions):
 * also drops costs and internal partner and owner names.
 */
function sanitizeOperationalText(raw: string): string {
  return redactSecrets(raw)
    .replace(/€\s*\d+(?:[.,]\d+)?/gi, "")
    .replace(/\beur\s*\d+(?:[.,]\d+)?\b/gi, "")
    .replace(/\b\d+(?:[.,]\d+)?\s*eur\b/gi, "")
    .replace(/weekend surcharge|surcharge/gi, "")
    .replace(
      /frau weiß|frau weiss|lindenhof grundbesitz|haustechnik kowalczyk|kowalczyk|hv brandl/gi,
      "our local partner"
    )
    .replace(/!+(?=\s|$)/g, ".")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function cleanOperatorText(raw: string): string {
  return redactSecrets(raw).replace(/!+(?=\s|$)/g, ".").replace(/\s{2,}/g, " ").trim();
}

function upsertTicketPatternEntry(params: {
  caseId: string;
  unitName: string;
  scope: "reservation" | "unit" | "building";
  patternId: ProblemPatternId;
  messageContext: string;
  mutate: (mut: TicketMutationSpec) => void;
  summaryLine: string;
  actionType: DecisionDeltaEvent["actionType"];
}): LearnedMemoryEntry | null {
  const hierarchy = resolveUnitStrict({ unitName: params.unitName });
  if (!hierarchy) return null;
  const store = loadStore();

  const useBuilding =
    params.scope === "building" && Boolean(hierarchy.buildingId);
  const scopeType: LearningScopeType = useBuilding ? "building" : "unit";
  const resourceId = useBuilding ? hierarchy.buildingId! : hierarchy.unitId;
  const scopeLabel = useBuilding
    ? `${hierarchy.unit.inherited.propertyName} (${hierarchy.unit.profile.locationInBuilding.split(",")[0] || "Building"})`
    : hierarchy.unit.profile.name;

  const entryKey = `mem-tkt-${resourceId}-${params.patternId}`;
  const nowIso = new Date().toISOString();
  const source = learnedSourceLabel(params.caseId);
  const summaryLine = cleanOperatorText(params.summaryLine);
  let existing = store.entries.find((e) => e.id === entryKey);

  if (!existing) {
    const baseMut: TicketMutationSpec = {
      patternId: params.patternId,
      addedTickets: [],
      removedTitleKeywords: [],
      overrides: [],
    };
    params.mutate(baseMut);

    existing = {
      id: entryKey,
      kind: "ticket_pattern",
      // Operator edits never apply on their own: an explicit approval is needed.
      status: "proposed",
      scopeType,
      resourceId,
      scopeLabel,
      equipmentTag: hierarchy.equipmentTags[0],
      patternId: params.patternId,
      title: `Learned ticket plan for ${scopeLabel}`,
      summary: summaryLine,
      keywords: Array.from(
        new Set([
          ...tokenizeKeywords(params.messageContext),
          ...tokenizeKeywords(summaryLine),
          params.patternId.replace(/_/g, " "),
        ])
      ).slice(0, 18),
      sourceCitation: source,
      learnedFromCaseId: params.caseId,
      origin: "human_decision",
      ticketMutation: baseMut,
      hitCount: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    store.entries.unshift(existing);
  } else {
    const nextMut: TicketMutationSpec = existing.ticketMutation ?? {
      patternId: params.patternId,
      addedTickets: [],
      removedTitleKeywords: [],
      overrides: [],
    };
    params.mutate(nextMut);
    existing.ticketMutation = nextMut;
    existing.summary = summaryLine;
    existing.learnedFromCaseId = params.caseId;
    existing.sourceCitation = source;
    existing.keywords = Array.from(
      new Set([
        ...existing.keywords,
        ...tokenizeKeywords(summaryLine),
        ...tokenizeKeywords(params.messageContext),
      ])
    ).slice(0, 22);
    // A changed plan needs a fresh approval, even if the old one was approved.
    existing.status = "proposed";
    existing.approvedAt = undefined;
    existing.updatedAt = nowIso;
  }

  recordDeltaEvent(store, {
    caseId: params.caseId,
    unitId: hierarchy.unitId,
    unitName: hierarchy.unit.profile.name,
    actionType: params.actionType,
    summary: summaryLine,
  });

  persistStore(store);
  return existing;
}

/** Records an operator ticket edit as a PROPOSED plan change. Null for an unknown unit. */
export function learnFromTicketEdit(params: {
  caseId: string;
  unitName: string;
  scope: "reservation" | "unit" | "building";
  patternId: ProblemPatternId;
  messageContext: string;
  beforeTicket: ParallelTicket;
  patch: {
    title?: string;
    detail?: string;
    track?: TicketTrack;
    team?: ArbioTeam;
    owner?: string;
    dueLabel?: string;
  };
}): LearnedMemoryEntry | null {
  const anchorKeyword = params.beforeTicket.title
    .split(/\s+/)
    .filter((w) => w.length >= 4)
    .slice(0, 2)
    .join(" ") || params.beforeTicket.title.slice(0, 18);

  const summaryParts: string[] = [];
  if (params.patch.team && params.patch.team !== params.beforeTicket.team) {
    summaryParts.push(
      `route "${anchorKeyword}" to ${params.patch.team}${params.patch.owner ? ` (${params.patch.owner})` : ""}`
    );
  }
  if (params.patch.track && params.patch.track !== params.beforeTicket.track) {
    summaryParts.push(`set track to ${params.patch.track.toUpperCase()}`);
  }
  if (params.patch.dueLabel && params.patch.dueLabel !== params.beforeTicket.dueLabel) {
    summaryParts.push(`set target window ${params.patch.dueLabel}`);
  }
  if (params.patch.title && params.patch.title !== params.beforeTicket.title) {
    summaryParts.push(`update title to "${params.patch.title}"`);
  }
  const summaryLine =
    summaryParts.length > 0
      ? `Operator decision (${params.caseId}): ${summaryParts.join(", ")}.`
      : `Operator refined sub-ticket "${params.beforeTicket.title}" (${params.caseId}).`;

  const cleanPatch = {
    ...params.patch,
    ...(params.patch.title ? { title: cleanOperatorText(params.patch.title) } : {}),
    ...(params.patch.detail ? { detail: cleanOperatorText(params.patch.detail) } : {}),
  };

  return upsertTicketPatternEntry({
    caseId: params.caseId,
    unitName: params.unitName,
    scope: params.scope,
    patternId: params.patternId,
    messageContext: params.messageContext,
    actionType: "ticket_edited",
    summaryLine,
    mutate: (mut) => {
      const list = mut.overrides ?? [];
      const idx = list.findIndex(
        (o) => o.matchTitleKeyword.toLowerCase() === anchorKeyword.toLowerCase()
      );
      const nextOv: LearnedTicketOverride = {
        matchTitleKeyword: anchorKeyword,
        ...(idx >= 0 ? list[idx] : {}),
        ...cleanPatch,
      };
      if (idx >= 0) list[idx] = nextOv;
      else list.push(nextOv);
      mut.overrides = list;
    },
  });
}

/** Records an operator-added ticket as a PROPOSED plan change. Null for an unknown unit. */
export function learnFromTicketAddition(params: {
  caseId: string;
  unitName: string;
  scope: "reservation" | "unit" | "building";
  patternId: ProblemPatternId;
  messageContext: string;
  addedTicket: {
    title: string;
    detail: string;
    track: TicketTrack;
    team: ArbioTeam;
    owner: string;
    dueLabel: string;
    rule?: string;
  };
}): LearnedMemoryEntry | null {
  const title = cleanOperatorText(params.addedTicket.title);
  const summaryLine = `Operator added ${params.addedTicket.track.toUpperCase()} ticket "${title}" for ${params.addedTicket.team} (${params.caseId}).`;
  return upsertTicketPatternEntry({
    caseId: params.caseId,
    unitName: params.unitName,
    scope: params.scope,
    patternId: params.patternId,
    messageContext: params.messageContext,
    actionType: "ticket_added",
    summaryLine,
    mutate: (mut) => {
      const list = mut.addedTickets ?? [];
      const exists = list.some(
        (t) => t.title.toLowerCase() === title.toLowerCase()
      );
      if (!exists) {
        list.push({
          title,
          detail: cleanOperatorText(params.addedTicket.detail || title),
          track: params.addedTicket.track,
          team: params.addedTicket.team,
          owner: params.addedTicket.owner,
          dueLabel: params.addedTicket.dueLabel || "TODAY",
          rule: params.addedTicket.rule || learnedSourceLabel(params.caseId),
        });
      }
      mut.addedTickets = list;
    },
  });
}

/** Records an operator ticket deletion as a PROPOSED plan change. Null for an unknown unit. */
export function learnFromTicketDeletion(params: {
  caseId: string;
  unitName: string;
  scope: "reservation" | "unit" | "building";
  patternId: ProblemPatternId;
  messageContext: string;
  deletedTicket: ParallelTicket;
}): LearnedMemoryEntry | null {
  const keyword =
    params.deletedTicket.title
      .split(/\s+/)
      .filter((w) => w.length >= 4)
      .slice(0, 2)
      .join(" ") || params.deletedTicket.title;

  const summaryLine = `Operator removed ticket "${params.deletedTicket.title}" (${params.caseId}).`;
  return upsertTicketPatternEntry({
    caseId: params.caseId,
    unitName: params.unitName,
    scope: params.scope,
    patternId: params.patternId,
    messageContext: params.messageContext,
    actionType: "ticket_deleted",
    summaryLine,
    mutate: (mut) => {
      const removed = mut.removedTitleKeywords ?? [];
      if (!removed.some((k) => k.toLowerCase() === keyword.toLowerCase())) {
        removed.push(keyword);
      }
      mut.removedTitleKeywords = removed;
      // Also drop it if it had been a learned added ticket
      if (mut.addedTickets) {
        mut.addedTickets = mut.addedTickets.filter(
          (a) => !a.title.toLowerCase().includes(keyword.toLowerCase())
        );
      }
    },
  });
}

export function learnFromTicketReplace(params: {
  caseId: string;
  unitName: string;
  scope: "reservation" | "unit" | "building";
  patternId: ProblemPatternId;
  messageContext: string;
  beforeTickets: ParallelTicket[];
  afterTickets: ParallelTicket[];
}): LearnedMemoryEntry | null {
  const beforeById = new Map(params.beforeTickets.map((t) => [t.id, t]));
  const afterIds = new Set(params.afterTickets.map((t) => t.id));

  let lastEntry: LearnedMemoryEntry | null = null;

  for (const prev of params.beforeTickets) {
    if (!afterIds.has(prev.id)) {
      lastEntry =
        learnFromTicketDeletion({
          caseId: params.caseId,
          unitName: params.unitName,
          scope: params.scope,
          patternId: params.patternId,
          messageContext: params.messageContext,
          deletedTicket: prev,
        }) ?? lastEntry;
    }
  }

  for (const next of params.afterTickets) {
    const prev = beforeById.get(next.id);
    if (!prev) {
      lastEntry =
        learnFromTicketAddition({
          caseId: params.caseId,
          unitName: params.unitName,
          scope: params.scope,
          patternId: params.patternId,
          messageContext: params.messageContext,
          addedTicket: next,
        }) ?? lastEntry;
    } else if (
      prev.team !== next.team ||
      prev.track !== next.track ||
      prev.title !== next.title ||
      prev.dueLabel !== next.dueLabel
    ) {
      lastEntry =
        learnFromTicketEdit({
          caseId: params.caseId,
          unitName: params.unitName,
          scope: params.scope,
          patternId: params.patternId,
          messageContext: params.messageContext,
          beforeTicket: prev,
          patch: {
            title: next.title,
            detail: next.detail,
            track: next.track,
            team: next.team,
            owner: next.owner,
            dueLabel: next.dueLabel,
          },
        }) ?? lastEntry;
    }
  }

  return lastEntry;
}

/**
 * Stores a department update (and the guest wording Guest Communication
 * approved, if any) as a PROPOSED operator note. Deterministic: no model
 * rewrites the note, and no guest reply template is generated.
 *
 * `autoApprove` is ignored (kept for call compatibility): an explicit approval
 * in /company is always required. Returns null when the text is too short or
 * the unit is unknown. An already approved note for the same scope and
 * pattern is not overwritten.
 */
export function learnFromOperationalUpdate(params: {
  caseId: string;
  unitName: string;
  scope: "reservation" | "unit" | "building";
  patternId: ProblemPatternId;
  guestMessagesText: string;
  internalNote?: string;
  approvedGuestReply?: string;
  /** @deprecated Ignored. Learned notes always start as "proposed". */
  autoApprove?: boolean;
}): LearnedMemoryEntry | null {
  const note = (params.internalNote ?? "").trim();
  const reply = (params.approvedGuestReply ?? "").trim();
  const combined = `${note} ${reply}`.trim();
  if (combined.length < 12) return null;
  // "???", "ok", a thumbs up: nothing to learn from the team's own words.
  const noteWords = note.split(/\s+/).filter((w) => /\p{L}{2,}/u.test(w));
  if (note.replace(/[^\p{L}]/gu, "").length < 10 || noteWords.length < 3) return null;

  const hierarchy = resolveUnitStrict({ unitName: params.unitName });
  if (!hierarchy) return null;
  const store = loadStore();

  const lower = combined.toLowerCase();
  const negatedBuilding = /\b(not|no|kein|keine)\s+(a\s+|an\s+)?(building|central)/i.test(
    lower
  );
  const isBuildingWide =
    params.scope === "building" ||
    (!negatedBuilding &&
      /(central heating|staircase|front building|vorderhaus|hv brandl|fiber outage|house door|building[-\s]wide|whole building)/i.test(
        lower
      ));

  const scopeType: LearningScopeType =
    isBuildingWide && hierarchy.buildingId ? "building" : "unit";
  const resourceId =
    scopeType === "building" ? hierarchy.buildingId! : hierarchy.unitId;
  const scopeLabel =
    scopeType === "building"
      ? `${hierarchy.unit.inherited.propertyName} (${hierarchy.unit.profile.locationInBuilding.split(",")[0] || "Building"})`
      : hierarchy.unit.profile.name;

  // Neutral topic titles: they name the topic, never a claimed fact.
  let topic = "update";
  if (/(heating|heizung|boiler|therme|radiator|hot water|warmwasser)/i.test(lower)) {
    topic = "heating";
  } else if (/(fritz|router|kb12|wifi|wi-fi|wlan|fiber|internet)/i.test(lower)) {
    topic = "wifi";
  } else if (/(key\s*box|keybox|schlüsselbox|keypad|door|tür)/i.test(lower)) {
    topic = "access";
  }
  const title = `Operator note (${topic}) for ${scopeLabel}`;

  const summary = cleanOperatorText(note || reply).slice(0, 280);
  const operatorSuggestion = reply ? sanitizeOperationalText(reply).slice(0, 400) : undefined;

  const entryId = `mem-ops-${resourceId}-${params.patternId}`;
  const nowIso = new Date().toISOString();
  const keywords = Array.from(
    new Set([
      ...tokenizeKeywords(params.guestMessagesText),
      ...tokenizeKeywords(summary),
    ])
  ).slice(0, 20);

  const existingIdx = store.entries.findIndex((e) => e.id === entryId);
  if (existingIdx >= 0 && store.entries[existingIdx].status === "approved") {
    // Never overwrite an approved note with an unreviewed one.
    return store.entries[existingIdx];
  }

  const nextEntry: LearnedMemoryEntry = {
    id: entryId,
    kind: "asset_fact",
    status: "proposed",
    scopeType,
    resourceId,
    scopeLabel,
    equipmentTag: hierarchy.equipmentTags[0],
    patternId: params.patternId,
    title,
    summary,
    keywords,
    sourceCitation: learnedSourceLabel(params.caseId),
    learnedFromCaseId: params.caseId,
    origin: "human_decision",
    operatorSuggestion,
    hitCount: existingIdx >= 0 ? store.entries[existingIdx].hitCount : 0,
    createdAt:
      existingIdx >= 0 ? store.entries[existingIdx].createdAt : nowIso,
    updatedAt: nowIso,
  };

  if (existingIdx >= 0) {
    store.entries[existingIdx] = nextEntry;
  } else {
    store.entries.unshift(nextEntry);
  }

  recordDeltaEvent(store, {
    caseId: params.caseId,
    unitId: hierarchy.unitId,
    unitName: hierarchy.unit.profile.name,
    actionType: reply ? "guest_reply_edited" : "department_insight",
    summary: `${scopeType.toUpperCase()} note proposed (${params.caseId}): ${title}`,
  });

  persistStore(store);
  return nextEntry;
}

/** The explicit approve / pause action. */
export function setLearnedEntryStatus(
  entryId: string,
  status: LearningApprovalStatus
): LearnedMemoryEntry | null {
  const store = loadStore();
  const found = store.entries.find((e) => e.id === entryId);
  if (!found) return null;
  const nowIso = new Date().toISOString();
  found.status = status;
  found.approvedAt = status === "approved" ? nowIso : undefined;
  found.updatedAt = nowIso;
  persistStore(store);
  return found;
}

export function deleteLearnedEntry(entryId: string): boolean {
  const store = loadStore();
  const before = store.entries.length;
  store.entries = store.entries.filter((e) => e.id !== entryId);
  if (store.entries.length < before) {
    persistStore(store);
    return true;
  }
  return false;
}

export function clearLearnedEntries(filter?: {
  unitId?: string;
  unitName?: string;
}): number {
  const store = loadStore();
  if (!filter?.unitId && !filter?.unitName) {
    const removed = store.entries.length;
    store.entries = [];
    store.events = [];
    persistStore(store);
    return removed;
  }

  const matchingIds = new Set(listLearnedEntries(filter).map((e) => e.id));
  if (matchingIds.size === 0) return 0;
  const before = store.entries.length;
  store.entries = store.entries.filter((e) => !matchingIds.has(e.id));
  persistStore(store);
  return before - store.entries.length;
}

/**
 * Operator edit of a note's title and summary. The entry goes back to
 * "proposed" until it is approved again. A data-backed (bootstrap) entry keeps
 * its source but is marked as edited.
 */
export function updateLearnedEntryContent(
  entryId: string,
  patch: { title: string; summary: string }
): LearnedMemoryEntry | null {
  const store = loadStore();
  const found = store.entries.find((e) => e.id === entryId);
  if (!found) return null;

  const cleanTitle = cleanOperatorText(patch.title).replace(/\.$/, "");
  const cleanSummary = cleanOperatorText(patch.summary);
  if (!cleanTitle || !cleanSummary) return null;

  found.title = cleanTitle;
  found.summary = cleanSummary;
  found.keywords = tokenizeKeywords(`${cleanTitle} ${cleanSummary}`).slice(
    0,
    22
  );
  if (
    !isLearnedSourceCitation(found.sourceCitation) &&
    !found.sourceCitation.endsWith("· edited by operator")
  ) {
    found.sourceCitation = `${found.sourceCitation} · edited by operator`;
  }
  found.status = "proposed";
  found.approvedAt = undefined;
  found.updatedAt = new Date().toISOString();
  persistStore(store);
  return found;
}

/**
 * Operator-created note. Starts as "proposed". Returns null when the unit name
 * does not exactly match a unit in data/.
 */
export function createManualLearnedFact(input: {
  unitName: string;
  scopeType: "unit" | "building" | "equipment";
  kind?: "auto_reply_rule" | "asset_fact";
  title: string;
  summary: string;
  /** Optional wording suggestion for the team. Never sent to a guest automatically. */
  replyEn?: string;
  /** @deprecated Ignored; there is no automatic handover from learned memory. */
  handover?: boolean;
  caseId?: string;
}): LearnedMemoryEntry | null {
  const hierarchy = resolveUnitStrict({ unitName: input.unitName });
  if (!hierarchy) return null;
  const store = loadStore();

  const title = cleanOperatorText(input.title).replace(/\.$/, "");
  const summary = cleanOperatorText(input.summary);
  if (!title || !summary) return null;

  const equipmentTag =
    detectEquipmentTags(hierarchy.unit, `${title} ${summary}`)[0] ??
    hierarchy.equipmentTags[0];

  const resourceId =
    input.scopeType === "building" && hierarchy.buildingId
      ? hierarchy.buildingId
      : input.scopeType === "equipment" && equipmentTag
        ? equipmentTag
        : hierarchy.unitId;

  const effectiveScope: LearningScopeType =
    resourceId === hierarchy.buildingId
      ? "building"
      : resourceId === equipmentTag
        ? "equipment"
        : "unit";

  const scopeLabel =
    effectiveScope === "building"
      ? `${hierarchy.unit.inherited.propertyName} Building`
      : effectiveScope === "equipment"
        ? (equipmentTag?.replace("eq:", "") ?? "Equipment")
        : hierarchy.unit.profile.name;

  const nowIso = new Date().toISOString();
  const suggestion = input.replyEn?.trim()
    ? sanitizeOperationalText(input.replyEn).slice(0, 400)
    : undefined;

  const entry: LearnedMemoryEntry = {
    id: `mem-manual-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    kind: "asset_fact",
    status: "proposed",
    scopeType: effectiveScope,
    resourceId,
    scopeLabel,
    equipmentTag,
    title,
    summary,
    keywords: tokenizeKeywords(`${title} ${summary}`).slice(0, 20),
    sourceCitation: learnedSourceLabel(input.caseId),
    learnedFromCaseId: input.caseId,
    origin: "human_decision",
    operatorSuggestion: suggestion,
    hitCount: 0,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  store.entries.unshift(entry);
  persistStore(store);
  return entry;
}
