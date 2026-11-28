import { generateObject } from "ai";
import { google } from "@ai-sdk/google";
import { z } from "zod";
import {
  getFastGeminiProviderOptions,
  resolveGeminiModel,
} from "@/lib/gemini-model";
import type { CaseSeverity, LiveCaseState } from "@/lib/live-demo-store";
import type { ParallelTicket } from "@/lib/playbooks";

const TeamSchema = z.enum([
  "Guest Communication",
  "Property Management",
  "Central Ops",
  "Guest Experience",
]);

const ReplanTicketSchema = z.object({
  id: z.string(),
  track: z.enum(["bridge", "repair", "comms", "internal"]),
  team: TeamSchema,
  owner: z.string(),
  title: z.string(),
  detail: z.string(),
  status: z.enum([
    "queued",
    "in_progress",
    "waiting_external",
    "blocked",
    "done",
  ]),
  dueLabel: z.string(),
  rule: z.string(),
  internalNote: z.string().optional(),
  adaptedReason: z.string().optional(),
  guestMilestoneEffect: z.string(),
  dueOffsetMin: z.number().optional(),
  windowLabel: z.string().optional(),
  guestVisible: z.boolean().optional(),
  guestText: z.string().optional(),
  guestAction: z.string().optional(),
  isPlanB: z.boolean().optional(),
  planBText: z.string().optional(),
});

const ReplanResponseSchema = z.object({
  reply: z.string(),
  language: z.enum(["en", "de"]),
  severity: z.enum(["urgent", "high", "medium", "low"]),
  planUpdatedReason: z.string(),
  outcomeHeadline: z.string(),
  customSubline: z.string(),
  customRightNow: z.string(),
  sources: z.array(z.string()),
  updatedTickets: z.array(ReplanTicketSchema),
});

export interface CaseReplanResult {
  reply: string;
  language: "en" | "de";
  severity: CaseSeverity;
  planUpdatedReason: string;
  outcomeHeadline: string;
  customSubline: string;
  customRightNow: string;
  sources: string[];
  updatedTickets: ParallelTicket[];
  provider: "gemini" | "grounded-fallback";
  markReadyToConfirm?: boolean;
}

function isGeminiConfigured(): boolean {
  if (process.env.USE_FIXTURE === "1") return false;
  const key = process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim() ?? "";
  if (!key || /^your[_-]?|^replace[_-]?|^placeholder/i.test(key)) return false;
  return true;
}

function formatConcreteSlot(offsetMinutes: number): string {
  const target = new Date(Date.now() + offsetMinutes * 60_000);
  const mins = target.getMinutes();
  const roundedMins = Math.ceil(mins / 15) * 15;
  if (roundedMins === 60) {
    target.setHours(target.getHours() + 1, 0, 0, 0);
  } else {
    target.setMinutes(roundedMins, 0, 0);
  }
  try {
    return new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
    }).format(target);
  } catch {
    return "17:30";
  }
}

/**
 * Checks whether an incoming guest message in an existing session should trigger
 * dynamic case re-planning rather than a standalone first-turn FAQ reply.
 */
export function shouldReplanExistingCase(
  existingCase: LiveCaseState | null,
  message: string
): boolean {
  if (!existingCase) return false;
  const trimmed = message.trim();
  if (!trimmed) return false;

  if (existingCase.resolved) {
    return /(again|wieder|still|immer noch|cold|kalt|leak|wasser|smoke|fire|gas|locked out|ausgesperrt|broken|defekt|emergency|notfall|help|hilfe|not resolved|nicht gelöst)/i.test(
      trimmed
    );
  }

  // If the case plan is already active or handed over, every meaningful guest follow-up re-evaluates the plan
  if (existingCase.planActivated || existingCase.handover) {
    return true;
  }

  // If the case is not yet handed over (still in AI diagnostic Q&A mode), only jump straight to
  // operational re-planning when the guest expresses an acute relocation/hotel/refund/child-health escalation
  if (existingCase.messages.length >= 2) {
    const lower = trimmed.toLowerCase();
    if (
      /(hotel|move to another|want to move|another apartment|andere wohnung|umziehen|money back|refund|erstattung|geld zurück|runny nose|sick|krank|monday|montag)/i.test(
        lower
      )
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Deterministic S01-grounded fallback re-planner used when `USE_FIXTURE=1` or if Gemini times out.
 * Mirrors the exact business rules in HOW_WE_WORK.md.
 */
function runDeterministicReplan(
  existingCase: LiveCaseState,
  baseTickets: ParallelTicket[],
  guestMessage: string,
  language: "en" | "de"
): CaseReplanResult {
  const lower = guestMessage.toLowerCase();
  const guestFirst = existingCase.guestFirstName || "Guest";
  const cityLabel = existingCase.cityName || "Berlin";
  const stayEnd = existingCase.stayDatesLabel.split("–")[1]?.trim() || "check-out";
  const readyTime = formatConcreteSlot(35);
  const tickets = baseTickets.map((t) => ({ ...t }));

  const ensureGeTicket = (detail: string, adaptedReason: string) => {
    const ge = tickets.find((t) => t.team === "Guest Experience");
    if (ge) {
      ge.status = "in_progress";
      ge.track = "internal";
      ge.guestVisible = false;
      ge.dueLabel = "AFTER FIX CONFIRMED";
      ge.detail = detail;
      ge.adaptedReason = adaptedReason;
      ge.rule = "HOW_WE_WORK Rules (Fix first, compensate second)";
    } else {
      tickets.push({
        id: `tkt-ge-comp-${Date.now()}`,
        track: "internal",
        team: "Guest Experience",
        owner: "Priya Menon",
        title: "Approve heating outage compensation (confirm only after fix)",
        detail,
        status: "in_progress",
        dueLabel: "AFTER FIX CONFIRMED",
        rule: "HOW_WE_WORK Rules (Fix first, compensate second)",
        internalNote: "A refund alone does not close a case.",
        guestMilestoneEffect: "Stay compensation confirmed once settled",
        adaptedReason,
        guestVisible: false,
      });
    }
  };

  // Case A: Guest accepts an ALREADY OFFERED (!isPlanB) replacement apartment ("yes", "move us", "send code")
  const hasOfferedBackup = tickets.some(
    (t) =>
      !t.isPlanB &&
      (t.id.includes("backup") || t.title.toLowerCase().includes("apartment"))
  );
  if (
    hasOfferedBackup &&
    /^(?:(?:yes|ja)(?:\s+please|\s+bitte)?[\s.,]*$|.*\b(?:please move|ok move|let's move|move us|umziehen)\b)/i.test(
      guestMessage.trim()
    )
  ) {
    for (const t of tickets) {
      if (t.track === "bridge") {
        t.status = "done";
        t.isPlanB = false;
        t.adaptedReason = "Guest confirmed move to warm apartment";
      }
    }
    return {
      reply:
        language === "de"
          ? `Alles klar ${guestFirst}, deine warme Ersatzwohnung im selben Kiez ist jetzt fest für euch bis ${stayEnd} umgebucht und der Zugangscode ist aktiv. Sobald ihr gut angekommen seid, bestätige bitte kurz unten auf deiner Statuskarte, danach schließt unser Guest-Experience-Team auch deine Teilrückerstattung ab.`
          : `All set ${guestFirst}, your warm comparable ${cityLabel} apartment is now confirmed until ${stayEnd} at no extra cost and your check-in details are active. Once you are settled inside, please confirm on your status card below so we can also finalize your outage compensation.`,
      language,
      severity: "urgent",
      planUpdatedReason:
        "Guest accepted the held replacement apartment — completed relocation bridge and queued post-move compensation.",
      outcomeHeadline: "Your warm apartment is ready.",
      customSubline:
        "Check-in details for your warm replacement apartment are active now. Outage compensation follows once you confirm.",
      customRightNow:
        "Move into your warm replacement apartment whenever you are ready and confirm below once settled.",
      sources: ["HOW_WE_WORK 10.6", "HOW_WE_WORK Rules"],
      updatedTickets: tickets,
      provider: "grounded-fallback",
      markReadyToConfirm: true,
    };
  }

  // Case B: Monday spare-part delay / "cold until Monday?? move or money back" (17:10 S01 message)
  if (
    /(monday|montag|money back|refund|erstattung|geld zurück|move to another|want to move|umziehen)/i.test(
      lower
    )
  ) {
    const moveSlot = lower.includes("monday") ? "17:30" : readyTime;
    const backup = tickets.find(
      (t) =>
        t.id === "tkt-bridge-backup" ||
        t.title.toLowerCase().includes("comparable") ||
        t.title.toLowerCase().includes("apartment")
    );
    if (backup) {
      backup.track = "bridge";
      backup.team = "Central Ops";
      backup.owner = "Felix Brandt";
      backup.isPlanB = false;
      backup.guestVisible = true;
      backup.status = "in_progress";
      backup.title = `Offer held comparable ${cityLabel} apartment (move-in ${moveSlot} today)`;
      backup.detail = `Repair delayed until Monday. Offer pre-held comparable ${cityLabel} apartment until ${stayEnd} at no extra cost (ready ${moveSlot}), or full refund of unused nights if declined.`;
      backup.dueLabel = `READY ${moveSlot}`;
      backup.dueOffsetMin = 20;
      backup.guestText = "Comparable replacement apartment";
      backup.guestAction = `Reply yes in chat to receive door codes for your replacement ${cityLabel} apartment (ready today at ${moveSlot}, no extra cost).`;
      backup.adaptedReason = `Activated from Plan B after Monday repair delay & move/refund request`;
      backup.rule = "HOW_WE_WORK 10.4–10.6";
    }

    const repair = tickets.find((t) => t.track === "repair");
    if (repair) {
      repair.status = "blocked";
      repair.dueLabel = "MON 08:00";
      repair.windowLabel = "Mon from 08:00";
      repair.adaptedReason = "Spare part arrives Monday; guest offered replacement flat";
    }

    ensureGeTicket(
      `Multi-day outage (${existingCase.unitName}, repair delayed to Monday, ${existingCase.partySizeLabel}, ${existingCase.nightlyRateEur ?? 118} EUR/night). Prepare partial refund for disrupted stay; confirm immediately after guest settles in replacement apartment (refund alone does not close case).`,
      "Escalated to Guest Experience for multi-day outage & relocation compensation"
    );

    return {
      reply:
        language === "de"
          ? `Ihr müsst nicht bis Montag warten, ${guestFirst}. Wir haben bereits eine vergleichbare Arbio-Wohnung in ${cityLabel} bis zum ${stayEnd} ohne Aufpreis reserviert — bezugsfertig heute ab ${moveSlot} Uhr (alternativ erstatten wir nicht genutzte Nächte vollständig, falls ihr nicht umziehen möchtet). Zusätzlich bereitet unser Team eine faire Entschädigung vor, sobald ihr gut angekommen seid. Antworte kurz mit Ja, dann schicken wir sofort die neuen Türcodes.`
          : `You do not have to wait until Monday, ${guestFirst}. Because we already held a backup in parallel, we have a comparable ${cityLabel} apartment ready for you until ${stayEnd} at no extra cost today from ${moveSlot} (or a full refund for unused nights if you prefer not to move). We are also preparing fair outage compensation once you are settled inside. Reply yes and we will send your new door codes right away.`,
      language,
      severity: "urgent",
      planUpdatedReason:
        `Repair delayed until Monday and guest asked to move or get money back — activated held ${cityLabel} apartment for ${moveSlot} move-in and escalated Guest Experience compensation (confirmed after move).`,
      outcomeHeadline: `Replacement apartment ready at ${moveSlot}.`,
      customSubline: `Your pre-held comparable ${cityLabel} apartment is ready for move-in today from ${moveSlot} at no extra cost. Spare part in ${existingCase.unitName} arrives Monday.`,
      customRightNow: `Reply yes in chat to get check-in codes for the ${cityLabel} apartment (ready from ${moveSlot}), or let us know if you prefer a full refund of unused nights.`,
      sources: ["HOW_WE_WORK 10.4", "HOW_WE_WORK 10.5", "HOW_WE_WORK Rules"],
      updatedTickets: tickets,
      provider: "grounded-fallback",
    };
  }

  // Non-heating cases: clean general operational follow-up without heating/boiler assumptions
  if (
    existingCase.patternId !== "heating_unit_failure" &&
    existingCase.patternId !== "building_utility_outage"
  ) {
    const etaClock = formatConcreteSlot(25);
    return {
      reply:
        language === "de"
          ? `Danke für das Update, ${guestFirst}. Unser Team für ${existingCase.unitName} in ${cityLabel} arbeitet bereits an deinem Anliegen und meldet sich bis ca. ${etaClock} Uhr mit dem nächsten bestätigten Schritt.`
          : `Thank you for the update, ${guestFirst}. Our on-duty team for ${existingCase.unitName} in ${cityLabel} is actively handling your request and will share the next confirmed step by around ${etaClock}.`,
      language,
      severity: existingCase.severity === "unclear" ? "high" : existingCase.severity,
      planUpdatedReason: `Guest sent follow-up ("${guestMessage.slice(0, 70)}") — updated active ${existingCase.patternLabel} coordination.`,
      outcomeHeadline: `Next confirmed update by ${etaClock}.`,
      customSubline: `Our team in ${cityLabel} has your latest message and is coordinating immediate support for ${existingCase.unitName}.`,
      customRightNow: `We will message you here by ${etaClock} with your confirmed time window.`,
      sources: ["HOW_WE_WORK Rules"],
      updatedTickets: tickets,
      provider: "grounded-fallback",
    };
  }

  // Case C: Health concern / guest asks to book a hotel
  if (/(hotel|runny nose|sick|krank|erkältet|son|sohn|child|kind)/i.test(lower)) {
    const moveSlot = "14:30";
    const backup = tickets.find(
      (t) =>
        t.id === "tkt-bridge-backup" ||
        t.title.toLowerCase().includes("comparable") ||
        t.title.toLowerCase().includes("apartment")
    );
    if (backup) {
      backup.track = "bridge";
      backup.team = "Central Ops";
      backup.owner = "Felix Brandt";
      backup.isPlanB = false;
      backup.guestVisible = true;
      backup.status = "in_progress";
      backup.title = `Offer held warm ${cityLabel} apartment to ${guestFirst} (ready ${moveSlot}, instead of hotel)`;
      backup.detail = `Health/cold escalation and guest asked for a hotel. Offer our already-held comparable warm ${cityLabel} apartment (${existingCase.partySizeLabel}) until ${stayEnd} at no extra cost (ready from ${moveSlot}).`;
      backup.dueLabel = `READY ${moveSlot}`;
      backup.dueOffsetMin = 30;
      backup.guestText = "Warm replacement apartment";
      backup.guestAction = `Reply yes if you want to move into our warm ${cityLabel} apartment from ${moveSlot} today at no extra cost.`;
      backup.adaptedReason =
        "Promoted from Plan B to active offer after health concern & hotel request";
      backup.rule = "HOW_WE_WORK 10.3–10.5";
    }

    const heater = tickets.find((t) => t.id === "tkt-bridge-heater");
    if (heater && heater.status !== "done") {
      heater.status = "in_progress";
      heater.dueOffsetMin = 20;
      heater.dueLabel = "IN ~20 MIN";
      heater.adaptedReason = "Expedited priority heater delivery due to health concern";
    }

    ensureGeTicket(
      `Health concern reported in cold apartment (${existingCase.unitName}); guest requested hotel. Review stay compensation based on outage severity & duration (${existingCase.nightlyRateEur ?? 118} EUR/night) — confirm once guests are warm (HOW_WE_WORK: fix first, compensate second).`,
      "Opened Guest Experience compensation review after health escalation"
    );

    return {
      reply:
        language === "de"
          ? `Es tut mir sehr leid, dass es euch in der kalten Wohnung nicht gut geht, ${guestFirst}. Ihr müsst kein Hotel buchen oder auslegen: Wir haben parallel bereits eine warme, vergleichbare Arbio-Wohnung in ${cityLabel} bis zum ${stayEnd} ohne Zusatzkosten reserviert, in die ihr heute ab ${moveSlot} Uhr direkt einziehen könnt (außerdem ist ein zusätzlicher Heizlüfter unterwegs). Sag mir kurz Bescheid, ob wir den Umzug in die warme Wohnung für ${moveSlot} Uhr fertigmachen sollen.`
          : `I am very sorry you are dealing with the cold right now, ${guestFirst}. You do not need to book or pay for a hotel: we already held a warm comparable Arbio apartment in ${cityLabel} for your stay until ${stayEnd} at no extra cost, ready for move-in today from ${moveSlot} (and an additional portable heater is also on its way while the heating specialist visit is arranged). Please let me know if you would like to move into the warm apartment at ${moveSlot} so we can send your check-in details right away.`,
      language,
      severity: "urgent",
      planUpdatedReason:
        `Guest reported health concern and asked for a hotel — promoted held warm ${cityLabel} apartment from Plan B to active ${moveSlot} offer and escalated Guest Experience compensation.`,
      outcomeHeadline: `Warm apartment option ready ${moveSlot}.`,
      customSubline: `Move into our pre-held warm ${cityLabel} apartment today from ${moveSlot} at no extra cost, or use the portable heater arriving in ~20 min.`,
      customRightNow: `Reply yes if you would like to move to our warm ${cityLabel} apartment at ${moveSlot} today.`,
      sources: ["HOW_WE_WORK 10.3", "HOW_WE_WORK 10.4", "HOW_WE_WORK Rules"],
      updatedTickets: tickets,
      provider: "grounded-fallback",
    };
  }

  // Case D: Heating reset failed / general heating follow-up ("F.28 again", "Any news? It is getting colder")
  const etaClock = formatConcreteSlot(25);
  return {
    reply:
      language === "de"
        ? `Danke für das Update, ${guestFirst}. Unser Notfallplan für ${existingCase.unitName} läuft bereits: Ein mobiler Heizlüfter kommt bis ca. ${etaClock} Uhr zu euch, und parallel halten wir vorsorglich eine warme Ersatzwohnung in ${cityLabel} bis ${stayEnd} ohne Aufpreis frei.`
        : `Thank you for the update, ${guestFirst}. Our heating support plan for ${existingCase.unitName} is already active: a portable electric heater arrives around ${etaClock}, and we also have a warm comparable ${cityLabel} apartment held in reserve until ${stayEnd} if the heating cannot be restored today.`,
    language,
    severity: "urgent",
    planUpdatedReason: `Guest reported "${guestMessage.slice(0, 70)}" — activated parallel warmth bridge, specialist dispatch, held backup flat, and Guest Experience tracking.`,
    outcomeHeadline: "You'll be warm tonight.",
    customSubline: `A portable heater arrives around ${etaClock}, and a warm backup apartment in ${cityLabel} is held in reserve while our specialist checks the heating.`,
    customRightNow: `We will confirm the specialist arrival window shortly while portable warmth arrives around ${etaClock}.`,
    sources: ["HOW_WE_WORK 11.4", "HOW_WE_WORK 10.3"],
    updatedTickets: tickets,
    provider: "grounded-fallback",
  };
}

/**
 * Sends the guest's follow-up message + full current case plan to Gemini (`gemini-3.8-flash`)
 * to dynamically re-plan tickets, priority, Guest Experience compensation, and guest status card,
 * and generate a concrete reply offering what is ALREADY prepared instead of "colleagues will get back to you".
 */
export async function replanCaseOnGuestFollowUp(params: {
  existingCase: LiveCaseState;
  baseTickets: ParallelTicket[];
  guestMessage: string;
  detectedLanguage: "en" | "de";
}): Promise<CaseReplanResult> {
  const { existingCase, baseTickets, guestMessage, detectedLanguage } = params;

  if (isGeminiConfigured()) {
    try {
      const modelId = resolveGeminiModel();
      const suggestedSlot = formatConcreteSlot(35);
      const historyLines = existingCase.messages
        .slice(-8)
        .map((m) => `${m.role === "user" ? "Guest" : "Arbio"}: ${m.text}`)
        .join("\n");

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);

      try {
        const { object } = await generateObject({
          model: google(modelId),
          providerOptions: getFastGeminiProviderOptions(modelId),
          schema: ReplanResponseSchema,
          system: [
            "You are Arbio's live operational case re-planner and guest communicator.",
            "A guest in an active support case just sent a new follow-up message. You receive the reservation details, conversation history, and the current parallel sub-ticket plan.",
            "",
            "YOUR TWO JOBS IN ONE RESPONSE:",
            "1. UPDATE THE OPERATIONAL PLAN (`severity`, `planUpdatedReason`, `updatedTickets`, `outcomeHeadline`, `customSubline`, `customRightNow`):",
            "   - Raise `severity` to `urgent` whenever health (e.g. sick child / runny nose), 15 C cold, or multi-day utility loss is involved.",
            "   - Activate or add concrete sub-tickets matching the new situation:",
            "     * Central Ops (`Felix Brandt`): If the guest asks for a hotel, wants to move, or faces a multi-day repair (e.g. part arrives Monday), promote/update the held backup apartment ticket (`isPlanB: false`, `track: 'bridge'`, `guestVisible: true`, `status: 'in_progress'`) to actively offer the already-held comparable apartment in `" +
              (existingCase.cityName || "Berlin") +
              "` with a concrete ready time (e.g. `14:30` or `17:30` today, or `" +
              suggestedSlot +
              "`).",
            "     * Guest Experience (`Priya Menon`): Ensure there is an active `Guest Experience` compensation sub-ticket (`track: 'internal'`, `guestVisible: false`, `status: 'in_progress'`, `dueLabel: 'AFTER FIX CONFIRMED'`, `rule: 'HOW_WE_WORK Rules (Fix first, compensate second)'`) scaled to how bad and how long the outage is. Per HOW_WE_WORK, compensation is confirmed ONLY after the fix/relocation — a refund alone never closes a case.",
            "     * Property Management (`Sophie Wendt`): Update repair/bridge tickets (e.g. if spare part arrives Monday, set repair `status: 'blocked'`, `windowLabel: 'Mon from 08:00'`, `dueLabel: 'MON 08:00'`). Keep owner notifications `track: 'internal'`, `guestVisible: false`.",
            "   - Stamp `adaptedReason` on every ticket you modify or add.",
            "   - Write a crisp 1-sentence `planUpdatedReason` for operators in `/company` (without the prefix 'Plan updated because:', as the UI adds that label).",
            "   - Update `outcomeHeadline` (max 7 words, calm outcome + time), `customSubline` (1-2 short guest-safe sentences with concrete times), and `customRightNow` (1 concrete immediate action for the guest).",
            "",
            "2. WRITE THE GUEST REPLY (`reply`):",
            "   - Reply in the guest's language (`en` or `de`; use warm 'du' in German, first name if known).",
            "   - CRITICAL: Offer what is ALREADY PREPARED in the plan with a CONCRETE TIME — e.g. the already-held comparable Arbio apartment in " +
              (existingCase.cityName || "Berlin") +
              " at no extra cost (ready from 14:30 / 17:30 / " +
              suggestedSlot +
              " today, so they do NOT need to book or pay for an external hotel), plus immediate comfort support, plus letting them know fair outage compensation will be finalized once resolved (or full refund of unused nights if they decline a move, per HOW_WE_WORK 10.5–10.6).",
            "   - NEVER say 'my colleagues will get back to you' or 'someone will contact you later' when we already have a held backup apartment or active plan.",
            "   - Zero exclamation marks (!), zero emojis, zero internal team names, zero EUR technician surcharges, zero owner names.",
          ].join("\n"),
          prompt: [
            `Case: ${existingCase.id} · Unit: ${existingCase.unitName} (${existingCase.cityName})`,
            `Reservation: ${existingCase.reservationId} · Guest: ${existingCase.guestName} · Stay: ${existingCase.stayDatesLabel} · Party: ${existingCase.partySizeLabel} · Nightly rate: ${existingCase.nightlyRateEur ?? 118} EUR`,
            `Current severity: ${existingCase.severity}`,
            `Current sub-tickets:\n${JSON.stringify(baseTickets, null, 2)}`,
            historyLines ? `Recent chat:\n${historyLines}` : "",
            `New guest follow-up message: "${guestMessage}"`,
          ]
            .filter(Boolean)
            .join("\n\n"),
          temperature: 0.1,
          abortSignal: controller.signal,
        });

        const hadOfferedBackupBeforeTurn = baseTickets.some(
          (t) =>
            !t.isPlanB &&
            (t.id.includes("backup") ||
              t.title.toLowerCase().includes("apartment"))
        );
        const guestAcceptingMove =
          hadOfferedBackupBeforeTurn &&
          /^(?:(?:yes|ja)(?:\s+please|\s+bitte)?[\s.,]*$|.*\b(?:please move|ok move|let's move|move us|umziehen)\b)/i.test(
            guestMessage.trim()
          );

        return {
          reply: object.reply.replace(/!/g, "."),
          language: object.language,
          severity: object.severity,
          planUpdatedReason: object.planUpdatedReason.replace(/!/g, ""),
          outcomeHeadline: object.outcomeHeadline.replace(/!/g, ""),
          customSubline: object.customSubline.replace(/!/g, ""),
          customRightNow: object.customRightNow.replace(/!/g, ""),
          sources:
            object.sources.length > 0
              ? object.sources
              : ["HOW_WE_WORK 10.4", "HOW_WE_WORK Rules"],
          updatedTickets: object.updatedTickets,
          provider: "gemini",
          markReadyToConfirm: guestAcceptingMove,
        };
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      console.error(
        "[case-replanner] Gemini re-plan failed, using deterministic S01 re-planner:",
        err instanceof Error ? err.message : err
      );
    }
  }

  return runDeterministicReplan(
    existingCase,
    baseTickets,
    guestMessage,
    detectedLanguage
  );
}
