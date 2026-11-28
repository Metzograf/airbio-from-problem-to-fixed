export type ProblemPatternId =
  | "heating_unit_failure"
  | "building_utility_outage"
  | "connectivity_outage"
  | "appliance_or_fixture_issue"
  | "health_or_relocation";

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
  /** Minutes relative to case creation for real-time guest ETA calculation */
  dueOffsetMin?: number;
  /** Computed ISO timestamp for real-time countdown and late detection */
  dueAt?: string;
  /** Confirmed guest-safe appointment window (e.g. "Today 16:00 to 16:30") */
  windowLabel?: string;
  /** Explicit guest visibility filter (false for owner, budget, comms, internal) */
  guestVisible?: boolean;
  /** Short guest-facing noun phrase (e.g. "A second heater") */
  guestText?: string;
  /** Concrete action the guest can take right now */
  guestAction?: string;
  /** True when this ticket represents a contingency / Plan B option */
  isPlanB?: boolean;
  /** Guest-facing Plan B reassurance line */
  planBText?: string;
}

export interface GuestProgressState {
  patternId: ProblemPatternId;
  /** Plain, reassuring guest-facing pattern name (no internal jargon) */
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
  /** Optional message posted by Lena (Arbio team) into the guest chat */
  teamMessage?: string;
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
}

export function detectPatternForCase(
  caseId: string,
  title: string,
  whatIsGoingOn: string
): ProblemPatternId {
  const id = caseId.toUpperCase();
  const text = `${title} ${whatIsGoingOn}`.toLowerCase();

  if (id === "S01") return "heating_unit_failure";
  if (id === "S04") return "building_utility_outage";
  if (id === "S09" || text.includes("internet") || text.includes("wifi")) {
    return "connectivity_outage";
  }
  if (text.includes("central heating") || text.includes("building")) {
    return "building_utility_outage";
  }
  if (text.includes("boiler") || text.includes("heating") || text.includes("f.28") || text.includes("heizung") || text.includes("therme")) {
    return "heating_unit_failure";
  }
  if (
    /(waschmaschine|washing machine|washer|spülmaschine|geschirrspüler|dishwasher|trockner|dryer|lampe|lamp|licht|light|herd|ofen|oven|kühlschrank|fridge|fernseher|tv|steckdose|sicherung|fuse|rauchmelder|smoke detector)/i.test(
      text
    )
  ) {
    return "appliance_or_fixture_issue";
  }
  return "health_or_relocation";
}

export function createPatternBlueprint(
  caseId: string,
  title: string,
  whatIsGoingOn: string,
  guestFirstName: string,
  unitName: string
): PatternBlueprint {
  const patternId = detectPatternForCase(caseId, title, whatIsGoingOn);

  if (patternId === "heating_unit_failure") {
    return {
      patternId,
      patternLabel: "Warmth & Heating Plan",
      scope: "unit",
      severity: "urgent",
      humanIntroMessage: `Hi ${guestFirstName}, this is Lena from the Arbio team. I am very sorry the heating stopped working again, especially with your little one in the apartment. Because the reset did not hold, I cannot resolve the boiler remotely, so I have activated our full heating support plan right now. You can follow every step live on your status card below while we bring extra warmth and arrange a specialist visit in parallel.`,
      initialTickets: [
        {
          id: "tkt-bridge-heater",
          track: "bridge",
          team: "Property Management",
          owner: "Sophie Wendt",
          title: "Deliver second portable electric heater to Loft 31",
          detail:
            "One electric heater is already in the hallway cupboard. Bring a second portable heater by car for the roof bedroom.",
          status: "in_progress",
          dueLabel: "IN ~30 MIN",
          dueOffsetMin: 30,
          rule: "HOW_WE_WORK 11.4",
          internalNote:
            "Sophie Wendt on weekend call with car and spare keys box.",
          guestMilestoneEffect: "Extra heating delivered for the bedroom",
          guestVisible: true,
          guestText: "A second heater",
          guestAction:
            "There is a heater in the hallway cupboard. Switch it on in your son's room first.",
        },
        {
          id: "tkt-bridge-backup",
          track: "bridge",
          team: "Central Ops",
          owner: "Felix Brandt",
          title: "Hold comparable Berlin apartment for 3 guests until 1 Dec",
          detail:
            "Pre-hold an available Berlin unit (min 3 guests, family-friendly) in case the 2009 boiler needs a spare part on Monday.",
          status: "in_progress",
          dueLabel: "IN ~45 MIN",
          dueOffsetMin: 45,
          rule: "HOW_WE_WORK 10.3",
          internalNote:
            "Hold silently before mentioning to guest (HOW_WE_WORK 10.4).",
          guestMilestoneEffect: "Backup stay option kept ready if needed",
          guestVisible: true,
          isPlanB: true,
          planBText:
            "Plan B: If it is not warm enough tonight, a warm apartment is held for you.",
        },
        {
          id: "tkt-repair-tech",
          track: "repair",
          team: "Property Management",
          owner: "Sophie Wendt",
          title: "Book Haustechnik Kowalczyk weekend emergency boiler visit",
          detail:
            "Vaillant ecoTEC (2009) repeat F.28 after Nov 12 electrode cleaning. Confirm same-day Saturday slot.",
          status: "in_progress",
          dueLabel: "CONFIRMING SLOT",
          dueOffsetMin: 90,
          rule: "Gastherme Vaillant ecoTEC: reset and error codes",
          internalNote:
            "Weekend emergency call-out surcharge: 180 EUR plus hours. Priority elevated due to 2-year-old child at 15 C.",
          guestMilestoneEffect: "Heating specialist visit scheduled",
          guestVisible: true,
          guestText: "the boiler",
        },
        {
          id: "tkt-repair-owner",
          track: "internal",
          team: "Property Management",
          owner: "Sophie Wendt",
          title: "Notify owner Lindenhof Grundbesitz GmbH on repeat boiler fault",
          detail:
            "Log repeat F.28 breakdown on 2009 boiler and reference open replacement offer for Frau Weiß.",
          status: "queued",
          dueLabel: "INTERNAL",
          rule: "HOW_WE_WORK 7.5",
          internalNote:
            "Owner approval required in writing above budget or for replacement. Never share owner delays with guest.",
          guestMilestoneEffect: "Internal follow-up only (hidden from guest)",
          guestVisible: false,
        },
        {
          id: "tkt-bridge-updates",
          track: "comms",
          team: "Guest Communication",
          owner: "Lena Hartmann",
          title: "Keep guest updated every 30 min with confirmed time windows",
          detail:
            "Single voice to guest. Announce any visit before entry and confirm resolution before closing.",
          status: "in_progress",
          dueLabel: "EVERY 30 MIN",
          rule: "HOW_WE_WORK 11.4",
          internalNote:
            "Shift handoff to Tomás Ribeiro at 15:00 if still open.",
          guestMilestoneEffect: "Proactive live updates on progress card",
          guestVisible: false,
        },
        {
          id: "tkt-ge-compensation",
          track: "internal",
          team: "Guest Experience",
          owner: "Priya Menon",
          title: "Assess heating outage compensation (confirm only after fix)",
          detail:
            "Evaluate partial refund / night credit based on outage duration and severity (15 C overnight with 2-year-old child). Confirm only once warmth or relocation is confirmed — a refund alone does not close a case.",
          status: "queued",
          dueLabel: "AFTER FIX CONFIRMED",
          rule: "HOW_WE_WORK Rules (Fix first, compensate second)",
          internalNote:
            "Guest Communication decides within weekend limits; Guest Experience approves multi-day or escalated stay compensation. Never close case on refund alone.",
          guestMilestoneEffect: "Fair stay compensation confirmed once settled",
          guestVisible: false,
        },
      ],
      initialProgress: {
        patternId,
        patternLabel: "Warmth & Heating Plan",
        currentStep: 1,
        causeFoundTime: "TODAY 09:04",
        nowCardEyebrow: "What you can do right now",
        nowCardBody:
          "There is an electric heater in the hallway cupboard you can turn on right away. We are bringing a second portable heater for the bedroom under the roof.",
        guestStatusLine:
          "We identified a heating unit fault that needs an on-site specialist. Immediate warmth and technical repair are both underway.",
        guestActiveSteps: [
          {
            id: "gs-bridge",
            label: "Extra portable heater arranged for the bedroom",
            state: "active",
            timeWindow: "TODAY 10:30–11:00",
          },
          {
            id: "gs-tech",
            label: "Heating specialist visit being confirmed",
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
      },
      operationalEvents: [
        {
          id: "ev-s01-1045",
          at: "2026-11-28T10:45:00+01:00",
          timeShort: "10:45",
          kind: "technician_update",
          label: "10:45 · 2nd heater delivered",
          description:
            "Sophie delivers the second portable heater to Loft 31. Bridge comfort is now in place.",
          teamMessage: `Hi ${guestFirstName}, the second portable heater has just been dropped off for the bedroom under the roof. We are confirming the heating specialist arrival window right now and will update your status card as soon as it is locked in.`,
        },
        {
          id: "ev-s01-1140",
          at: "2026-11-28T11:40:00+01:00",
          timeShort: "11:40",
          kind: "technician_update",
          label: "11:40 · Specialist slot confirmed (16:00)",
          description:
            "Haustechnik Kowalczyk confirms 16:00 today (weekend surcharge 180 EUR approved internally). Guest sees only the clean time window.",
          teamMessage: `Hi ${guestFirstName}, good news on timing: a heating specialist is confirmed for today between 16:00 and 16:30. Please let us know if that time works for entry, as nobody will enter without your confirmation.`,
        },
        {
          id: "ev-s01-1210",
          at: "2026-11-28T12:10:00+01:00",
          timeShort: "12:10",
          kind: "owner_update",
          label: "12:10 · Owner OOO until Monday (internal)",
          description:
            "Lindenhof Grundbesitz GmbH sends out-of-office reply until Mon 30 Nov. Internal ticket pauses; guest is shielded from owner friction.",
        },
        {
          id: "ev-s01-1645",
          at: "2026-11-28T16:45:00+01:00",
          timeShort: "16:45",
          kind: "plan_pivot",
          label: "16:45 · Part arrives Monday -> Auto-pivot to move",
          description:
            "Technician reports broken ignition electrode, part arrives Monday. System adapts automatically: activates pre-held warm apartment and updates guest card.",
          teamMessage: `Hi ${guestFirstName}, the specialist just finished inspecting the heating unit. A replacement part is needed and will only arrive on Monday, so we do not want you and your son spending the weekend without full heating. Because we prepared a backup in parallel, we have a warm apartment ready for your family today from 17:30 at no extra cost. Would you like us to move your stay there?`,
        },
        {
          id: "ev-s01-1730",
          at: "2026-11-28T17:30:00+01:00",
          timeShort: "17:30",
          kind: "resolution",
          label: "17:30 · Guest settled in warm apartment",
          description:
            "Central Ops completes relocation and check-in codes. Progress card advances to Fixed and asks the guest to confirm.",
          teamMessage: `Hi ${guestFirstName}, your new access code is active and the apartment is warm and ready for your family. Whenever you have settled in, please tap Confirm resolved on your status card so we know everything is comfortable.`,
        },
      ],
    };
  }

  if (patternId === "building_utility_outage") {
    return {
      patternId,
      patternLabel: "Building Heating & Comfort Plan",
      scope: "building",
      severity: "high",
      humanIntroMessage: `Hi ${guestFirstName}, this is Lena from the Arbio team. Thank you for flagging the cold water and radiators. This affects the central building system rather than just your apartment, so we cannot reset it remotely. We have started a parallel plan to keep you warm right now while coordinating directly with the building emergency service.`,
      initialTickets: [
        {
          id: "tkt-bldg-bridge",
          track: "bridge",
          team: "Property Management",
          owner: "Sophie Wendt",
          title: `Deliver portable heater & verify building notice for ${unitName}`,
          detail:
            "Check staircase notice in front building and ensure guest has portable heating.",
          status: "in_progress",
          dueLabel: "IN ~35 MIN",
          dueOffsetMin: 35,
          rule: "HOW_WE_WORK 11.2",
          internalNote: "Front building central heating belongs to HV Brandl.",
          guestMilestoneEffect: "Portable heating arranged",
          guestVisible: true,
          guestText: "A portable heater",
          guestAction:
            "Keep windows closed to hold room warmth while we bring a portable heater to your door.",
        },
        {
          id: "tkt-bldg-hv",
          track: "repair",
          team: "Property Management",
          owner: "Sophie Wendt",
          title: "Call HV Brandl weekend emergency line (030 23125 299)",
          detail:
            "Confirm restoration window for front building central heating and hot water.",
          status: "in_progress",
          dueLabel: "CONFIRMING SLOT",
          dueOffsetMin: 60,
          rule: "Lindenhof: heating and hot water",
          internalNote: "Arbio has no key to boiler room; HV Brandl owns system.",
          guestMilestoneEffect: "Building service restoration time confirmed",
          guestVisible: true,
          guestText: "the building heating",
        },
        {
          id: "tkt-bldg-scope",
          track: "bridge",
          team: "Central Ops",
          owner: "Felix Brandt",
          title: "Flag all affected front-building stays (Flats 11 & 21)",
          detail:
            "Prepare proactive update for arriving guests and hold backup unit if outage extends past 16:00.",
          status: "in_progress",
          dueLabel: "IN ~45 MIN",
          dueOffsetMin: 45,
          rule: "HOW_WE_WORK 11.5",
          guestMilestoneEffect: "Backup comfort option prepared",
          guestVisible: true,
          isPlanB: true,
          planBText:
            "Plan B: If building heating stays off tonight, a warm apartment is held for you.",
        },
        {
          id: "tkt-bldg-ge-comp",
          track: "internal",
          team: "Guest Experience",
          owner: "Priya Menon",
          title: "Assess building outage compensation (confirm only after fix)",
          detail:
            "Calculate fair partial refund based on duration without hot water/heating; confirm only after comfort or fix is confirmed.",
          status: "queued",
          dueLabel: "AFTER FIX CONFIRMED",
          rule: "HOW_WE_WORK Rules (Fix first, compensate second)",
          internalNote: "A refund alone does not close a case.",
          guestMilestoneEffect: "Stay compensation confirmed after fix",
          guestVisible: false,
        },
      ],
      initialProgress: {
        patternId,
        patternLabel: "Building Heating & Comfort Plan",
        currentStep: 1,
        causeFoundTime: "TODAY 09:14",
        nowCardEyebrow: "What you can do right now",
        nowCardBody:
          "We are bringing a portable electric heater to your apartment and checking a warm shower option in the same building while the building heating is serviced.",
        guestStatusLine:
          "The building's central heating is undergoing service. We are arranging immediate warmth and tracking restoration for you.",
        guestActiveSteps: [
          {
            id: "gs-bldg-bridge",
            label: "Portable heating arranged for your apartment",
            state: "active",
            timeWindow: "TODAY 11:00",
          },
          {
            id: "gs-bldg-repair",
            label: "Building heating service restoration tracked",
            state: "active",
            timeWindow: "TODAY 16:00",
          },
          {
            id: "gs-bldg-confirm",
            label: "Heating and hot water confirmed with you",
            state: "upcoming",
          },
        ],
        awaitingGuestConfirmation: false,
        updateCount: 1,
      },
      operationalEvents: [
        {
          id: "ev-bldg-1100",
          at: "2026-11-28T11:00:00+01:00",
          timeShort: "11:00",
          kind: "technician_update",
          label: "11:00 · Building notice verified",
          description:
            "Sophie confirms central heating work is underway today and drops off a portable heater.",
          teamMessage: `Hi ${guestFirstName}, we confirmed that building heating maintenance is underway today and dropped off a portable heater for your apartment. We will keep tracking the restoration time for you.`,
        },
        {
          id: "ev-bldg-1610",
          at: "2026-11-28T16:10:00+01:00",
          timeShort: "16:10",
          kind: "plan_pivot",
          label: "16:10 · Outage extended to Monday -> Pivot",
          description:
            "Building notice extends work until Monday. System adds second heater + automatic night credit within GC limit.",
          teamMessage: `Hi ${guestFirstName}, the building maintenance has been extended until Monday. We are bringing a second portable heater before 18:00 and applying a fair partial refund for the inconvenience automatically.`,
        },
        {
          id: "ev-bldg-1800",
          at: "2026-11-28T18:00:00+01:00",
          timeShort: "18:00",
          kind: "resolution",
          label: "18:00 · Comfort bridge completed",
          description: "Second heater delivered and guest comfort confirmed.",
          teamMessage: `Hi ${guestFirstName}, your second heater is in place and your stay adjustment has been confirmed. Please tap Confirm resolved on your status card if everything is comfortable for tonight.`,
        },
      ],
    };
  }

  if (patternId === "connectivity_outage") {
    return {
      patternId,
      patternLabel: "Connection Bridge & Repair Plan",
      scope: "unit",
      severity: "high",
      humanIntroMessage: `Hi ${guestFirstName}, this is Lena from the Arbio team. I am sorry the connection dropped before your call and that the automatic router tip did not match your apartment. I have started a parallel plan to get you online immediately while our local team checks the line.`,
      initialTickets: [
        {
          id: "tkt-wifi-bridge",
          track: "bridge",
          team: "Guest Communication",
          owner: "Lena Hartmann",
          title: "Share neighbouring unit Wi-Fi credentials & nearby workspace",
          detail:
            "Provide verified backup Wi-Fi from adjacent apartment so guest makes their 11:00 call.",
          status: "in_progress",
          dueLabel: "IN ~15 MIN",
          dueOffsetMin: 15,
          rule: "HOW_WE_WORK 8.3",
          guestMilestoneEffect: "Immediate backup Wi-Fi shared",
          guestVisible: true,
          guestText: "Backup Wi-Fi access",
          guestAction:
            "Keep Wi-Fi turned on in your device settings so you can join the neighbouring backup network right away.",
        },
        {
          id: "tkt-wifi-repair",
          track: "repair",
          team: "Property Management",
          owner: "Sophie Wendt",
          title: "Inspect FRITZ!Box line & log ISP outage ticket",
          detail:
            "Correct outdated Vodafone Station knowledge entry after checking actual FRITZ!Box hardware.",
          status: "in_progress",
          dueLabel: "CONFIRMING SLOT",
          dueOffsetMin: 90,
          rule: "HOW_WE_WORK 8.4",
          internalNote:
            "Knowledge entry outdated (Vodafone vs FRITZ!Box). Flag for knowledge update.",
          guestMilestoneEffect: "Line check and router repair underway",
          guestVisible: true,
          guestText: "the router line",
        },
      ],
      initialProgress: {
        patternId,
        patternLabel: "Connection Bridge & Repair Plan",
        currentStep: 1,
        causeFoundTime: "TODAY 09:25",
        nowCardEyebrow: "What you can do right now",
        nowCardBody:
          "We are preparing backup Wi-Fi access from the neighbouring apartment so you can join your call without interruption.",
        guestStatusLine:
          "Your apartment router needs a line check. We are setting up a fast backup connection while we investigate.",
        guestActiveSteps: [
          {
            id: "gs-wifi-bridge",
            label: "Backup Wi-Fi access shared for your call",
            state: "active",
            timeWindow: "TODAY 09:35",
          },
          {
            id: "gs-wifi-repair",
            label: "Internet line and router inspection",
            state: "active",
            timeWindow: "TODAY 11:30",
          },
          {
            id: "gs-wifi-confirm",
            label: "Stable connection confirmed with you",
            state: "upcoming",
          },
        ],
        awaitingGuestConfirmation: false,
        updateCount: 1,
      },
      operationalEvents: [
        {
          id: "ev-wifi-0935",
          at: "2026-11-28T09:35:00+01:00",
          timeShort: "09:35",
          kind: "technician_update",
          label: "09:35 · Backup Wi-Fi shared",
          description:
            "Lena shares adjacent apartment Wi-Fi credentials so the guest is online before their call.",
          teamMessage: `Hi ${guestFirstName}, you can connect to our neighbouring apartment backup network right away so your call goes smoothly. Our local team is checking your router line in parallel.`,
        },
        {
          id: "ev-wifi-1130",
          at: "2026-11-28T11:30:00+01:00",
          timeShort: "11:30",
          kind: "resolution",
          label: "11:30 · Router restored",
          description:
            "Line reset completed and Wi-Fi confirmed online.",
          teamMessage: `Hi ${guestFirstName}, your apartment Wi-Fi is back online and tested. Please tap Confirm resolved on your status card once you have reconnected.`,
        },
      ],
    };
  }

  if (patternId === "appliance_or_fixture_issue") {
    return {
      patternId,
      patternLabel: "Appliance & Apartment Repair Plan",
      scope: "unit",
      severity: "high",
      humanIntroMessage: `Hi ${guestFirstName}, this is Lena from the Arbio team. Thank you for walking through the quick checks in chat. I have arranged our local team to take care of the appliance issue and provide a practical workaround in the meantime.`,
      initialTickets: [
        {
          id: "tkt-app-bridge",
          track: "bridge",
          team: "Guest Communication",
          owner: "Lena Hartmann",
          title: `Provide immediate workaround / replacement option for ${unitName}`,
          detail:
            "Share immediate practical workaround (e.g. spare equipment, nearby service option, or replacement delivery) based on guest diagnostic answers.",
          status: "in_progress",
          dueLabel: "IN ~25 MIN",
          dueOffsetMin: 25,
          rule: "HOW_WE_WORK 7.1",
          guestMilestoneEffect: "Immediate comfort workaround arranged",
          guestVisible: true,
          guestText: "Immediate support option",
        },
        {
          id: "tkt-app-repair",
          track: "repair",
          team: "Property Management",
          owner: "Sophie Wendt",
          title: `Schedule technician / Field Ops repair for ${unitName}`,
          detail:
            "Review diagnostic symptoms collected in guest chat and book local technician or Field Ops visit during agreed entry window.",
          status: "in_progress",
          dueLabel: "CONFIRMING SLOT",
          dueOffsetMin: 90,
          rule: "HOW_WE_WORK 7.2–7.4",
          internalNote: "Visits during a stay are announced; nobody enters if guest says no.",
          guestMilestoneEffect: "On-site technician visit scheduled",
          guestVisible: true,
          guestText: "the appliance",
        },
        {
          id: "tkt-app-comms",
          track: "comms",
          team: "Guest Communication",
          owner: "Lena Hartmann",
          title: "Confirm entry window with guest before technician arrival",
          detail:
            "Keep guest updated with confirmed repair slot and close only after guest confirms.",
          status: "in_progress",
          dueLabel: "EVERY 30 MIN",
          rule: "HOW_WE_WORK 7.4",
          guestMilestoneEffect: "Proactive slot updates",
          guestVisible: false,
        },
        {
          id: "tkt-app-ge",
          track: "internal",
          team: "Guest Experience",
          owner: "Priya Menon",
          title: "Assess inconvenience credit if repair waits until next working day",
          detail:
            "Review impact and stay duration; confirm any gesture only after repair/workaround is in place.",
          status: "queued",
          dueLabel: "AFTER FIX CONFIRMED",
          rule: "HOW_WE_WORK Rules (Fix first, compensate second)",
          guestMilestoneEffect: "Stay gesture reviewed after fix",
          guestVisible: false,
        },
      ],
      initialProgress: {
        patternId,
        patternLabel: "Appliance & Apartment Repair Plan",
        currentStep: 1,
        causeFoundTime: "TODAY 10:00",
        nowCardEyebrow: "Right now",
        nowCardBody:
          "Our local team has your diagnostic answers and is confirming an on-site repair window.",
        guestStatusLine:
          "We received your diagnostic details and are arranging both an immediate workaround and on-site repair.",
        guestActiveSteps: [
          {
            id: "gs-app-bridge",
            label: "Immediate workaround option being arranged",
            state: "active",
            timeWindow: "IN ~25 MIN",
          },
          {
            id: "gs-app-repair",
            label: "Technician repair slot being confirmed",
            state: "active",
            timeWindow: "CONFIRMING SLOT",
          },
        ],
        awaitingGuestConfirmation: false,
        updateCount: 1,
      },
      operationalEvents: [],
    };
  }

  // Default: health_or_relocation / general escalated support pattern
  return {
    patternId: "health_or_relocation",
    patternLabel: "Priority Stay Support Plan",
    scope: "reservation",
    severity: "high",
    humanIntroMessage: `Hi ${guestFirstName}, this is Lena from the Arbio team. Thank you for letting us know right away. I cannot solve this remotely, so I have started a priority plan across our team to make sure your stay is comfortable and resolve the issue quickly. You can follow each update live below.`,
    initialTickets: [
      {
        id: "tkt-gen-bridge",
        track: "bridge",
        team: "Central Ops",
        owner: "Felix Brandt",
        title: `Check alternative apartment availability for ${guestFirstName}`,
        detail:
          "Hold an equal or better apartment in the same building or nearby if relocation is needed.",
        status: "in_progress",
        dueLabel: "IN ~30 MIN",
        dueOffsetMin: 30,
        rule: "HOW_WE_WORK 10.3",
        internalNote: "Hold unit before presenting option to guest.",
        guestMilestoneEffect: "Alternative stay option checked in parallel",
        guestVisible: true,
        guestText: "An immediate comfort option",
        isPlanB: true,
        planBText:
          "Plan B: If the issue cannot be fixed quickly today, an alternative apartment is held for you.",
      },
      {
        id: "tkt-gen-inspect",
        track: "repair",
        team: "Property Management",
        owner: "Sophie Wendt",
        title: `On-site inspection & remediation for ${unitName}`,
        detail:
          "Assess reported issue on site and arrange specialist or cleaning partner if required.",
        status: "in_progress",
        dueLabel: "CONFIRMING SLOT",
        dueOffsetMin: 60,
        rule: "HOW_WE_WORK 7.3",
        guestMilestoneEffect: "On-site assessment scheduled",
        guestVisible: true,
        guestText: "the apartment issue",
      },
      {
        id: "tkt-gen-ge",
        track: "internal",
        team: "Guest Experience",
        owner: "Priya Menon",
        title: "Prepare fair stay adjustment review",
        detail:
          "Evaluate duration and impact for proactive compensation once resolution path is set.",
        status: "queued",
        dueLabel: "NEXT WORKING DAY",
        rule: "HOW_WE_WORK Rules",
        internalNote:
          "Guest Experience works Mon–Fri; GC may decide within weekend limits.",
        guestMilestoneEffect: "Internal review (hidden until confirmed)",
        guestVisible: false,
      },
    ],
    initialProgress: {
      patternId: "health_or_relocation",
      patternLabel: "Priority Stay Support Plan",
      currentStep: 1,
      causeFoundTime: "TODAY 10:00",
      nowCardEyebrow: "What we are doing right now",
      nowCardBody:
        "We are reviewing your apartment details and checking immediate comfort or alternative stay options so you are not left waiting.",
      guestStatusLine:
        "Your request is active with our operations team. We will share a concrete plan and time window shortly.",
      guestActiveSteps: [
        {
          id: "gs-gen-bridge",
          label: "Checking immediate comfort and stay options",
          state: "active",
          timeWindow: "TODAY 11:00",
        },
        {
          id: "gs-gen-repair",
          label: "On-site check being arranged",
          state: "active",
          timeWindow: "TODAY 12:00",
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
    operationalEvents: [
      {
        id: "ev-gen-1100",
        at: "2026-11-28T11:00:00+01:00",
        timeShort: "11:00",
        kind: "technician_update",
        label: "11:00 · Plan confirmed with time window",
        description:
          "Team confirms same-day resolution window and updates guest status card.",
        teamMessage: `Hi ${guestFirstName}, we have a concrete plan ready for you today at 12:00. Your status card below has been updated with the exact window.`,
      },
      {
        id: "ev-gen-1200",
        at: "2026-11-28T12:00:00+01:00",
        timeShort: "12:00",
        kind: "resolution",
        label: "12:00 · Resolution completed",
        description:
          "Resolution applied; awaiting guest confirmation to close.",
        teamMessage: `Hi ${guestFirstName}, everything should now be taken care of. Please tap Confirm resolved on your status card whenever you have checked.`,
      },
    ],
  };
}

/**
 * Pure reducer that applies a live operational event to both the internal
 * parallel tickets AND the guest-facing Progress Card (shielding internal details).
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

  if (event.id === "ev-s01-1045") {
    const heater = nextTickets.find((t) => t.id === "tkt-bridge-heater");
    if (heater) {
      heater.status = "done";
      heater.adaptedReason = "Delivered at 10:45";
    }
    nextProgress.currentStep = Math.max(nextProgress.currentStep, 2);
    nextProgress.helpOnTheWayTime = "TODAY 10:45";
    nextProgress.nowCardEyebrow = "Bedroom warmth in place";
    nextProgress.nowCardBody =
      "Both portable heaters are now in your apartment. Keep the second heater in the roof bedroom while we confirm the heating specialist visit.";
    nextProgress.guestStatusLine =
      "Extra heating has been delivered. We are locking in the exact specialist arrival window now.";
    nextProgress.lastUpdateNotice = "Extra bedroom heater delivered";
    const step = nextProgress.guestActiveSteps.find((s) => s.id === "gs-bridge");
    if (step) {
      step.state = "done";
      step.timeWindow = "DONE 10:45";
    }
  } else if (event.id === "ev-s01-1140") {
    const tech = nextTickets.find((t) => t.id === "tkt-repair-tech");
    if (tech) {
      tech.status = "in_progress";
      tech.dueLabel = "TODAY 16:00";
      tech.adaptedReason = "Saturday 16:00 slot booked (180 EUR surcharge approved)";
    }
    nextProgress.currentStep = Math.max(nextProgress.currentStep, 2);
    nextProgress.helpOnTheWayTime = "TODAY 16:00–16:30";
    nextProgress.guestStatusLine =
      "A heating specialist is confirmed for today between 16:00 and 16:30. Nobody enters without your go-ahead.";
    nextProgress.lastUpdateNotice = "Specialist visit confirmed: 16:00–16:30";
    const step = nextProgress.guestActiveSteps.find((s) => s.id === "gs-tech");
    if (step) {
      step.state = "active";
      step.timeWindow = "TODAY 16:00–16:30";
    }
  } else if (event.id === "ev-s01-1210") {
    // Internal-only event: owner out of office until Monday.
    // Updates internal ticket ONLY — guest sees calm continuity, zero owner jargon!
    const owner = nextTickets.find((t) => t.id === "tkt-repair-owner");
    if (owner) {
      owner.status = "waiting_external";
      owner.adaptedReason = "Owner auto-reply: OOO until Mon 30 Nov";
    }
    nextProgress.lastUpdateNotice = "Internal check logged (no change to your visit)";
  } else if (event.id === "ev-s01-1645") {
    // The big pivot: part arrives Monday -> repair blocked, backup apartment activates!
    const tech = nextTickets.find((t) => t.id === "tkt-repair-tech");
    if (tech) {
      tech.status = "blocked";
      tech.dueLabel = "MON 08:00";
      tech.adaptedReason = "Ignition electrode broken; spare part arrives Monday";
    }
    const backup = nextTickets.find((t) => t.id === "tkt-bridge-backup");
    if (backup) {
      backup.status = "done";
      backup.dueLabel = "READY 17:30";
      backup.adaptedReason = "Auto-activated backup apartment after 16:45 report";
    }
    nextProgress.currentStep = 2;
    nextProgress.previousHelpWindow = nextProgress.helpOnTheWayTime ?? "TODAY 16:00–16:30";
    nextProgress.helpOnTheWayTime = "MOVE READY 17:30";
    nextProgress.nowCardEyebrow = "Warm apartment ready for your family";
    nextProgress.nowCardBody =
      "The heating unit needs a part arriving Monday. We already prepared a warm apartment for your family today from 17:30 at no extra cost.";
    nextProgress.guestStatusLine =
      "Plan updated: instead of waiting until Monday, a warm replacement apartment is ready for you today at 17:30.";
    nextProgress.lastUpdateNotice = "Plan adapted: warm apartment ready at 17:30";

    const techStep = nextProgress.guestActiveSteps.find((s) => s.id === "gs-tech");
    if (techStep) {
      techStep.label = "Warm replacement apartment ready for move-in";
      techStep.state = "active";
      techStep.previousTimeWindow = "16:00–16:30";
      techStep.timeWindow = "TODAY 17:30";
    }
  } else if (event.kind === "resolution") {
    for (const t of nextTickets) {
      if (t.track === "bridge" && t.status !== "done") {
        t.status = "done";
      }
    }
    nextProgress.currentStep = 3;
    nextProgress.fixedTime = `TODAY ${event.timeShort}`;
    nextProgress.awaitingGuestConfirmation = true;
    nextProgress.nowCardEyebrow = "Ready for your confirmation";
    nextProgress.nowCardBody =
      "Please let us know everything is warm and comfortable so we can close your case.";
    nextProgress.guestStatusLine =
      "Your stay comfort is restored. Confirm below once you are settled.";
    nextProgress.lastUpdateNotice = "Ready for your confirmation";
    nextProgress.guestActiveSteps = nextProgress.guestActiveSteps.map((s) =>
      s.id.includes("confirm")
        ? { ...s, state: "active", timeWindow: "AWAITING YOU" }
        : { ...s, state: "done" }
    );
  } else if (event.kind === "plan_pivot") {
    for (const t of nextTickets) {
      if (t.track === "repair") {
        t.status = "blocked";
        t.adaptedReason = "Extended until Monday; bridge upgraded";
      }
    }
    nextProgress.currentStep = 2;
    nextProgress.previousHelpWindow = nextProgress.helpOnTheWayTime ?? "TODAY 16:00";
    nextProgress.helpOnTheWayTime = "TODAY 18:00";
    nextProgress.lastUpdateNotice = "Plan adapted with updated time window";
    nextProgress.guestStatusLine =
      "We updated your comfort plan and time window so you stay comfortable tonight.";
  } else {
    // Generic technician/progress update
    const firstActive = nextTickets.find(
      (t) => t.status === "in_progress" || t.status === "queued"
    );
    if (firstActive) {
      firstActive.status = "done";
      firstActive.adaptedReason = `Completed at ${event.timeShort}`;
    }
    nextProgress.currentStep = Math.max(nextProgress.currentStep, 2);
    nextProgress.helpOnTheWayTime = `TODAY ${event.timeShort}`;
    nextProgress.lastUpdateNotice = `Updated at ${event.timeShort}`;
    if (nextProgress.guestActiveSteps[0]) {
      nextProgress.guestActiveSteps[0].state = "done";
    }
  }

  return { tickets: nextTickets, progress: nextProgress };
}

/**
 * Applies a manual ticket status change triggered from the Company View,
 * keeping the Guest Progress Card synced live!
 */
export function syncGuestProgressFromTicketUpdate(
  updatedTicket: ParallelTicket,
  allTickets: ParallelTicket[],
  progress: GuestProgressState,
  timeShort: string
): GuestProgressState {
  const next: GuestProgressState = {
    ...progress,
    guestActiveSteps: progress.guestActiveSteps.map((s) => ({ ...s })),
    updateCount: progress.updateCount + 1,
    lastUpdatedAt: timeShort,
  };

  // Owner / internal-only tickets do NOT leak internal wording to the guest
  if (updatedTicket.id === "tkt-repair-owner" || updatedTicket.team === "Guest Experience") {
    return next;
  }

  const allBridgeDone = allTickets
    .filter((t) => t.track === "bridge")
    .every((t) => t.status === "done");

  if (updatedTicket.status === "done") {
    next.currentStep = Math.max(next.currentStep, allBridgeDone ? 3 : 2);
    if (allBridgeDone) {
      next.fixedTime = `TODAY ${timeShort}`;
      next.awaitingGuestConfirmation = true;
      next.nowCardEyebrow = "Ready for your confirmation";
      next.nowCardBody =
        "Our team has completed your comfort actions. Please confirm below that everything is good.";
      next.guestStatusLine =
        "Your comfort plan is complete. Confirm below whenever you are ready.";
    } else {
      next.helpOnTheWayTime = `TODAY ${timeShort}`;
      next.guestStatusLine = `Update: ${updatedTicket.guestMilestoneEffect}.`;
    }
    next.lastUpdateNotice = updatedTicket.guestMilestoneEffect;
  } else if (updatedTicket.status === "blocked") {
    next.currentStep = 2;
    next.lastUpdateNotice = "Plan adapted to keep your stay comfortable";
    next.guestStatusLine =
      "We adjusted our plan in the background to make sure you are not left waiting.";
  }

  return next;
}
