/**
 * Rule-based plan straight from HOW_WE_WORK.md (server only, no model).
 *
 * For a guest request that none of the specific playbooks covers, the
 * section of HOW_WE_WORK that fits the request is found by its keyword
 * triggers (lib/data.ts), and each numbered step becomes a ticket: the step
 * text is the instruction, the team it names owns it (else the first team of
 * the section's "Teams" line), and the step is cited exactly
 * ("HOW_WE_WORK 6.2"). Nothing is written per case
 * or per message: the plan is the rule text, and a change to HOW_WE_WORK.md
 * changes the plan.
 */
import { loadHowWeWork, matchHowWeWorkSectionIds, type HowWeWorkSection } from "@/lib/data";
import type { ArbioTeam, ParallelTicket } from "@/lib/playbooks";

/**
 * Sections this fallback plans. 7 (broken), 8 (wifi) and 11 (building
 * emergency) have their own playbooks with unit facts; "Not covered here"
 * has no steps. Earlier entries win when several match: getting in comes
 * before moving, moving before cleaning, cleaning before stay requests.
 */
const SECTION_PRIORITY = ["6", "10", "9", "5", "1", "2", "3", "4"] as const;

export interface SectionPlan {
  sectionId: string;
  /** "HOW_WE_WORK 6" */
  citation: string;
  /** Heading without the number, e.g. "A guest cannot get into the flat". */
  title: string;
  tickets: ParallelTicket[];
  /** Operator-only one-line summary. */
  summary: string;
}

/** Team names as written in HOW_WE_WORK.md, mapped to the app's teams. */
const TEAM_MENTIONS: Array<{ re: RegExp; team: ArbioTeam; label: string }> = [
  { re: /\bGuest Communication\b/, team: "Guest Communication", label: "Guest Communication" },
  { re: /\bProperty Management\b/, team: "Property Management", label: "Property Management" },
  { re: /\bCentral Ops\b/, team: "Central Ops", label: "Central Ops" },
  { re: /\bGuest Experience\b/, team: "Guest Experience", label: "Guest Experience" },
  // Partners are steered by the team that works with them.
  { re: /\bcleaning partner\b|\bcleaner\b/i, team: "Guest Communication", label: "cleaning partner" },
  { re: /\btechnician\b|\blocksmith\b/i, team: "Property Management", label: "technician" },
];

/** Steps about money for the guest stay internal (HOW_WE_WORK Rules: Compensation). */
const INTERNAL_RE = /\b(offers compensation|decides about compensation|compensation within)\b/i;
const REPAIR_RE = /\b(repair|job|technician|locksmith|key is back|on call)\b/i;

function stepsOf(section: HowWeWorkSection): Array<{ n: number; text: string }> {
  return [...section.markdown.matchAll(/^(\d+)\.\s+(.+)$/gm)].map((m) => ({
    n: Number(m[1]),
    text: m[2].trim(),
  }));
}

function firstSentence(text: string, max = 110): string {
  const sentence = text.split(/(?<=\.)\s/)[0] ?? text;
  return sentence.length > max ? `${sentence.slice(0, max - 1).trimEnd()}…` : sentence;
}

/** The HOW_WE_WORK section that fits the guest text, or null. */
export function matchPlanSection(guestText: string): HowWeWorkSection | null {
  const matched = new Set(matchHowWeWorkSectionIds(guestText));
  const id = SECTION_PRIORITY.find((s) => matched.has(s));
  if (!id) return null;
  return loadHowWeWork().find((s) => s.id === id) ?? null;
}

/**
 * Tickets from the steps of one section. `ownerFor` picks the person on
 * shift for a team (lib/playbooks ownerForTeamAt with the case city and time).
 */
export function buildSectionPlan(
  section: HowWeWorkSection,
  ownerFor: (team: ArbioTeam) => string
): SectionPlan {
  const title = section.heading.replace(/^\d+\.\s*/, "");
  const tickets: ParallelTicket[] = [];
  let firstBridge = true;

  // The section's own "**Teams:**" line: its first team leads the case and
  // owns the steps that name nobody.
  const teamsLine = /\*\*Teams:\*\*\s*(.+)/.exec(section.markdown)?.[1] ?? "";
  const lead = TEAM_MENTIONS.find((m) => m.re.test(teamsLine)) ?? TEAM_MENTIONS[0];

  for (const step of stepsOf(section)) {
    const mention = TEAM_MENTIONS.find((m) => m.re.test(step.text)) ?? lead;
    const internal = mention.team === "Guest Experience" || INTERNAL_RE.test(step.text);
    const track: ParallelTicket["track"] = internal
      ? "internal"
      : mention.team === "Property Management" || REPAIR_RE.test(step.text)
        ? "repair"
        : "bridge";
    const rule = `${section.citation}.${step.n}`;
    tickets.push({
      id: `tkt-hww-${section.id}-${step.n}`,
      track,
      team: mention.team,
      owner: ownerFor(mention.team),
      title: firstSentence(step.text),
      detail: `${step.text} (${rule})`,
      // The first guest-facing step starts at once; the rest follow it.
      status: track !== "internal" && firstBridge ? "in_progress" : "queued",
      dueLabel: track !== "internal" && firstBridge ? "FIRST STEP" : "THEN",
      rule,
      internalNote:
        mention.label !== mention.team
          ? `Step for the ${mention.label}, steered by ${mention.team}.`
          : undefined,
      guestMilestoneEffect:
        track === "internal"
          ? "Internal step (hidden from guest)"
          : track === "repair"
            ? "Our local team is on it"
            : "Our team is working on your request",
      ...(track === "internal" ? { internalOnly: true, guestVisible: false } : {}),
    });
    if (track !== "internal") firstBridge = false;
  }

  return {
    sectionId: section.id,
    citation: section.citation,
    title,
    tickets,
    summary: `${title}: plan from ${section.citation}, ${tickets.length} steps.`,
  };
}
