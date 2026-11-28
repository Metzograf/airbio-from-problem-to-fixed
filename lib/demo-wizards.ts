export type WizardLanguage = "en" | "de";

export interface WizardOption {
  id: string;
  label: string;
  hint?: string;
}

export interface WizardStepPayload {
  wizardId: string;
  title: string;
  stepIndex: number;
  totalSteps: number;
  stepId: string;
  question: string;
  options: WizardOption[];
  answers: Record<string, string>;
  language: WizardLanguage;
}

export interface WizardAnswerInput {
  wizardId: string;
  stepId: string;
  optionId: string;
  answers: Record<string, string>;
  language: WizardLanguage;
}

export interface WizardCompletedItem {
  question: string;
  answer: string;
}

export interface WizardMatchResult {
  introReply: string;
  sources: string[];
  wizard: WizardStepPayload;
  /**
   * True when the team is notified as soon as the wizard opens (locked out,
   * building emergency). The wizard still runs as self-help in parallel.
   */
  handover?: boolean;
}

export interface WizardAdvanceResult {
  reply: string;
  sources: string[];
  handover: boolean;
  wizard: WizardStepPayload | null;
  wizardCompletedSummary: WizardCompletedItem[] | null;
}

interface BilingualText {
  en: string;
  de: string;
}

interface InternalOption {
  id: string;
  label: BilingualText;
  hint?: BilingualText;
}

interface InternalStep {
  id: string;
  question: BilingualText;
  options: InternalOption[];
}

interface InternalWizardTree {
  id: string;
  title: BilingualText;
  intro: BilingualText;
  introSources: string[];
  /** Notify the team when the wizard opens (see WizardMatchResult.handover). */
  introHandover?: boolean;
  steps: Record<string, InternalStep>;
  initialStepId: string;
  totalSteps: number;
}

const GERMAN_WORD_REGEX =
  /\b(ich|wir|mein|meine|meinen|nicht|kein|keine|ist|sind|kann|habe|bitte|hallo|guten|danke|heizung|warmwasser|kalt|therme|fehler|tuer|tür|schloss|tuerschloss|türschloss|schluessel|schlüssel|wlan|langsam|rauchmelder|piept|notfall|hilfe|wasser|leck|spaeter|später|frueher|früher|parkplatz|babybett|verlaengern|verlängern|wohnung|zimmer|auschecken|einchecken|gepaeck|gepäck|hund|haustier|sonntag|feiertag|ruhezeit|funktioniert|blinkt)\b/gi;

const ENGLISH_WORD_REGEX =
  /\b(the|my|our|is|are|not|working|broken|shows|error|please|help|there|when|enter|cannot|can't|won't|does|have|need|water|heating|lock|door|wifi|wi-fi|parking|stay|longer|check|out|in|hello|thanks|thank)\b/gi;

const GERMAN_CHAR_REGEX = /[äöüßÄÖÜ]/;

export function detectLanguage(text: string): WizardLanguage {
  const trimmed = text.trim();
  if (!trimmed) return "en";

  const deMatches = trimmed.match(GERMAN_WORD_REGEX)?.length ?? 0;
  const enMatches = trimmed.match(ENGLISH_WORD_REGEX)?.length ?? 0;
  const deScore = deMatches + (GERMAN_CHAR_REGEX.test(trimmed) ? 2 : 0);

  if (deScore > 0 && deScore >= enMatches) {
    return "de";
  }
  return "en";
}

function t(text: BilingualText, lang: WizardLanguage): string {
  return lang === "de" ? text.de : text.en;
}

/**
 * Arbio's exact handover sentence. Kept identical to ARBIO_HANDOVER_EN/DE in
 * lib/arbio-system-prompt.ts (a contract test checks this). Duplicated here so
 * this module stays free of runtime imports.
 */
export const WIZARD_HANDOVER_EN =
  "I have passed this on to my colleagues, they will get back to you shortly.";
export const WIZARD_HANDOVER_DE =
  "Ich habe das an meine Kolleginnen und Kollegen weitergegeben, sie melden sich in Kürze.";

function handover(lang: WizardLanguage): string {
  return lang === "de" ? WIZARD_HANDOVER_DE : WIZARD_HANDOVER_EN;
}

/*
 * Guest safety rules for every string in this file (the /demo guest is anonymous
 * and unverified, and is always bound to Lindenhof Loft 31, rsv-3eeb36b503f1):
 * - Never print door codes, key box codes, PINs or wifi passwords. Access
 *   problems hand over to the team (HOW_WE_WORK 6.1 / 6.2), wifi credentials are
 *   re-sent by the team (HOW_WE_WORK 8.1).
 * - Only Loft 31 / Lindenhof Hinterhaus / Berlin facts. No facts of other units
 *   (Studio 11, Kanalblick, Hofgarten, ...).
 * - No internal team names, staff names, vendor or technician company names.
 *   Say "our team", "a technician", "our cleaning partner".
 * - German copy uses "du" (DESIGN.md).
 * - Sources are exact HOW_WE_WORK subsections, knowledge entry titles, or the
 *   named data field ("Lindenhof Loft 31 unit data: ...").
 */

const SRC_BOILER = "Gastherme Vaillant ecoTEC: reset and error codes";
const SRC_LINDENHOF_HEATING = "Lindenhof: heating and hot water";
const SRC_HOUSE_MANUAL = "Lindenhof house manual";
const SRC_UNIT_FAQ_HEATING = "Lindenhof Loft 31 unit data: FAQ Heating not warm";
const SRC_UNIT_ELECTRICAL = "Lindenhof Loft 31 unit data: technical.electrical";
const SRC_UNIT_WIFI = "Lindenhof Loft 31 unit data: wifiDetails";
const SRC_STEP_GATE = "Lindenhof check-in step: Courtyard gate";
const SRC_STEP_BACK_DOOR = "Lindenhof check-in step: Back building door";
const SRC_STEP_APARTMENT = "Lindenhof Loft 31 check-in step: Apartment door";
const SRC_STEP_BACKUP_KEY = "Lindenhof Loft 31 check-in step: Backup key";
const SRC_EMERGENCY = "Lindenhof house rules: fireSafetyInstructions (Emergency)";
const SRC_PARKING = "Lindenhof access info: parking";
const SRC_AUTO_REPLY = "What the automatic replies answer";

const WIZARD_TREES: Record<string, InternalWizardTree> = {
  heating_boiler: {
    id: "heating_boiler",
    title: {
      en: "HEATING CHECK",
      de: "HEATING CHECK",
    },
    intro: {
      en: "I can help with heating and hot water using the manual for your boiler. Please select what the boiler display shows.",
      de: "Ich helfe dir gern bei Heizung und Warmwasser anhand der Anleitung für deine Therme. Bitte wähle aus, was das Display der Therme anzeigt.",
    },
    introSources: [SRC_BOILER, SRC_LINDENHOF_HEATING],
    initialStepId: "display_state",
    totalSteps: 2,
    steps: {
      display_state: {
        id: "display_state",
        question: {
          en: "What does the boiler display show?",
          de: "Was zeigt das Display der Gastherme an?",
        },
        options: [
          {
            id: "f28_f29",
            label: { en: "Error F.28 or F.29", de: "Fehler F.28 oder F.29" },
            hint: {
              en: "No ignition or flame went out",
              de: "Keine Zündung oder Flamme ausgegangen",
            },
          },
          {
            id: "f22_f75",
            label: { en: "Error F.22 or F.75", de: "Fehler F.22 oder F.75" },
            hint: {
              en: "Water pressure too low",
              de: "Wasserdruck zu niedrig",
            },
          },
          {
            id: "no_display",
            label: { en: "No display at all", de: "Kein Display sichtbar" },
            hint: {
              en: "Screen is completely dark",
              de: "Anzeige ist komplett aus",
            },
          },
          {
            id: "no_error_still_cold",
            label: {
              en: "No error, but the flat is cold",
              de: "Kein Fehler, aber die Wohnung ist kalt",
            },
            hint: {
              en: "Check the wall thermostat",
              de: "Thermostat an der Wand prüfen",
            },
          },
        ],
      },
      reset_tried: {
        id: "reset_tried",
        question: {
          en: "Have you tried pressing the round reset button (flame symbol) for about 3 seconds and waiting 2 minutes?",
          de: "Hast du die runde Reset-Taste (Flammensymbol) schon etwa 3 Sekunden gedrückt und 2 Minuten gewartet?",
        },
        options: [
          {
            id: "not_tried",
            label: { en: "Not yet", de: "Noch nicht" },
            hint: {
              en: "Show the reset steps",
              de: "Reset-Schritte anzeigen",
            },
          },
          {
            id: "tried_failed",
            label: {
              en: "Yes, it did not work or came back",
              de: "Ja, hat nicht geholfen oder Fehler kam zurück",
            },
            hint: {
              en: "Our team takes over",
              de: "Unser Team übernimmt",
            },
          },
        ],
      },
    },
  },

  smart_lock_access: {
    id: "smart_lock_access",
    title: {
      en: "DOOR ACCESS",
      de: "DOOR ACCESS",
    },
    intro: {
      en: `I am sorry you cannot get in. ${WIZARD_HANDOVER_EN} Meanwhile, please tell me which door does not open.`,
      de: `Das tut mir leid, dass du nicht hineinkommst. ${WIZARD_HANDOVER_DE} Bitte wähle in der Zwischenzeit aus, welche Tür sich nicht öffnen lässt.`,
    },
    introSources: ["HOW_WE_WORK 6.1", SRC_HOUSE_MANUAL],
    introHandover: true,
    initialStepId: "which_door",
    totalSteps: 2,
    steps: {
      which_door: {
        id: "which_door",
        question: {
          en: "Which door will not open?",
          de: "Welche Tür lässt sich nicht öffnen?",
        },
        options: [
          {
            id: "courtyard_gate",
            label: { en: "Courtyard gate", de: "Hoftor" },
            hint: {
              en: "Wooden gate next to the bakery",
              de: "Holztor neben der Bäckerei",
            },
          },
          {
            id: "back_building_door",
            label: { en: "Back building door", de: "Tür zum Hinterhaus" },
            hint: {
              en: "Keypad on the right",
              de: "Tastenfeld rechts",
            },
          },
          {
            id: "apartment_door",
            label: { en: "Apartment door", de: "Wohnungstür" },
            hint: {
              en: "Keypad next to the door",
              de: "Tastenfeld neben der Tür",
            },
          },
        ],
      },
      keypad_state: {
        id: "keypad_state",
        question: {
          en: "What happens when you enter your code?",
          de: "Was passiert, wenn du deinen Code eingibst?",
        },
        options: [
          {
            id: "red_blink_3x",
            label: { en: "The light blinks red", de: "Das Licht blinkt rot" },
          },
          {
            id: "no_light",
            label: { en: "No light or no reaction", de: "Kein Licht oder keine Reaktion" },
          },
          {
            id: "code_rejected",
            label: { en: "The door stays locked", de: "Die Tür bleibt zu" },
          },
        ],
      },
    },
  },

  wifi_internet: {
    id: "wifi_internet",
    title: {
      en: "WI-FI CHECK",
      de: "WI-FI CHECK",
    },
    intro: {
      en: "I can go through our wifi steps with you. What issue are you seeing?",
      de: "Ich gehe gern unsere WLAN-Schritte mit dir durch. Welches Problem hast du?",
    },
    introSources: ["HOW_WE_WORK 8.1", "HOW_WE_WORK 8.2"],
    initialStepId: "wifi_issue",
    totalSteps: 3,
    steps: {
      wifi_issue: {
        id: "wifi_issue",
        question: {
          en: "Which wifi issue are you experiencing?",
          de: "Welches WLAN-Problem hast du?",
        },
        options: [
          {
            id: "need_credentials",
            label: { en: "Need wifi name and password", de: "WLAN-Name und Passwort benötigt" },
          },
          {
            id: "no_internet",
            label: { en: "Connected but no internet", de: "Verbunden, aber kein Internet" },
          },
          {
            id: "slow_dropping",
            label: { en: "Very slow or dropping", de: "Sehr langsam oder bricht ab" },
          },
        ],
      },
      router_restarted: {
        id: "router_restarted",
        question: {
          en: "Have you restarted the router? It is in the gallery, on the floor next to the stairs.",
          de: "Hast du den Router schon neu gestartet? Er steht in der Galerie auf dem Boden neben der Treppe.",
        },
        options: [
          {
            id: "not_yet",
            label: { en: "Not yet", de: "Noch nicht" },
          },
          {
            id: "yes_still_down",
            label: { en: "Yes, still not working", de: "Ja, funktioniert immer noch nicht" },
          },
        ],
      },
      urgency_stay: {
        id: "urgency_stay",
        question: {
          en: "Are you working from the flat or staying 3 or more nights?",
          de: "Arbeitest du aus der Wohnung oder bleibst du 3 oder mehr Nächte?",
        },
        options: [
          {
            id: "urgent_work_3plus",
            label: {
              en: "Yes, work calls or 3+ nights",
              de: "Ja, Arbeit oder 3+ Nächte",
            },
          },
          {
            id: "standard_stay",
            label: { en: "No, short leisure stay", de: "Nein, kurzer Aufenthalt" },
          },
        ],
      },
    },
  },

  building_emergency: {
    id: "building_emergency",
    title: {
      en: "SAFETY TRIAGE",
      de: "SAFETY TRIAGE",
    },
    intro: {
      en: `I will help you with this right away. ${WIZARD_HANDOVER_EN} First, please confirm that everyone is safe.`,
      de: `Ich helfe dir sofort. ${WIZARD_HANDOVER_DE} Bitte bestätige zuerst, dass alle in Sicherheit sind.`,
    },
    introSources: ["HOW_WE_WORK 11.1", "HOW_WE_WORK 11.3"],
    introHandover: true,
    initialStepId: "immediate_danger",
    totalSteps: 2,
    steps: {
      immediate_danger: {
        id: "immediate_danger",
        question: {
          en: "Is anyone in immediate danger right now?",
          de: "Ist gerade jemand in akuter Gefahr?",
        },
        options: [
          {
            id: "yes_danger",
            label: { en: "Yes, immediate danger", de: "Ja, akute Gefahr" },
            hint: {
              en: "Call 112 first",
              de: "Zuerst 112 anrufen",
            },
          },
          {
            id: "no_danger",
            label: { en: "No immediate danger", de: "Keine akute Gefahr" },
          },
        ],
      },
      issue_scope: {
        id: "issue_scope",
        question: {
          en: "What best describes the issue?",
          de: "Was beschreibt das Problem am besten?",
        },
        options: [
          {
            id: "smoke_detector_beep",
            label: {
              en: "A smoke detector is beeping",
              de: "Ein Rauchmelder piept",
            },
          },
          {
            id: "whole_building",
            label: {
              en: "Whole building (ceiling leak, house door, neighbours)",
              de: "Ganzes Gebäude (Wasser von der Decke, Haustür, Nachbarn)",
            },
          },
          {
            id: "only_apartment",
            label: {
              en: "Only inside my apartment",
              de: "Nur in meiner Wohnung",
            },
          },
        ],
      },
    },
  },

  stay_requests: {
    id: "stay_requests",
    title: {
      en: "STAY REQUEST",
      de: "STAY REQUEST",
    },
    intro: {
      en: "I can explain how we handle stay requests and what our team checks next. Please choose your request.",
      de: "Ich erkläre dir gern, wie wir Anfragen rund um deinen Aufenthalt bearbeiten und was unser Team als Nächstes prüft. Bitte wähle dein Anliegen.",
    },
    introSources: [
      "HOW_WE_WORK 1.2",
      "HOW_WE_WORK 2.2",
      "HOW_WE_WORK 3.1",
      "HOW_WE_WORK 4.1",
      "HOW_WE_WORK 5.1",
    ],
    initialStepId: "request_type",
    totalSteps: 1,
    steps: {
      request_type: {
        id: "request_type",
        question: {
          en: "Which stay request do you need help with?",
          de: "Bei welcher Anfrage rund um deinen Aufenthalt kann ich helfen?",
        },
        options: [
          {
            id: "late_checkout",
            label: { en: "Late check-out", de: "Später Check-out" },
          },
          {
            id: "early_checkin",
            label: { en: "Early check-in", de: "Früher Check-in" },
          },
          {
            id: "extend_stay",
            label: { en: "Extend my stay", de: "Aufenthalt verlängern" },
          },
          {
            id: "parking",
            label: { en: "Parking", de: "Parken" },
          },
          {
            id: "baby_cot_item",
            label: { en: "Baby cot or extra item", de: "Babybett oder Zusatzartikel" },
          },
        ],
      },
    },
  },
};

function buildStepPayload(
  tree: InternalWizardTree,
  stepId: string,
  stepIndex: number,
  answers: Record<string, string>,
  lang: WizardLanguage
): WizardStepPayload {
  const step = tree.steps[stepId];
  return {
    wizardId: tree.id,
    title: t(tree.title, lang),
    stepIndex,
    totalSteps: tree.totalSteps,
    stepId: step.id,
    question: t(step.question, lang),
    options: step.options.map((opt) => ({
      id: opt.id,
      label: t(opt.label, lang),
      ...(opt.hint ? { hint: t(opt.hint, lang) } : {}),
    })),
    answers,
    language: lang,
  };
}

function buildSummary(
  tree: InternalWizardTree,
  answers: Record<string, string>,
  lang: WizardLanguage
): WizardCompletedItem[] {
  const summary: WizardCompletedItem[] = [];
  for (const [stepId, optionId] of Object.entries(answers)) {
    const step = tree.steps[stepId];
    if (!step) continue;
    const option = step.options.find((o) => o.id === optionId);
    if (!option) continue;
    summary.push({
      question: t(step.question, lang),
      answer: t(option.label, lang),
    });
  }
  return summary;
}

/**
 * Human-readable label of a wizard option, used to log the guest's choice in
 * /company instead of the internal option id. Returns null for unknown ids.
 */
export function getWizardOptionLabel(
  wizardId: string,
  stepId: string,
  optionId: string,
  language: WizardLanguage
): string | null {
  const option = WIZARD_TREES[wizardId]?.steps[stepId]?.options.find(
    (o) => o.id === optionId
  );
  return option ? t(option.label, language) : null;
}

export function matchWizardForMessage(
  message: string,
  language?: WizardLanguage
): WizardMatchResult | null {
  const lower = message.toLowerCase();
  const lang = language ?? detectLanguage(message);

  // 1. Building Emergency / Smoke Detector
  if (
    /(smoke detector|rauchmelder|beeping|piept|gas smell|gasgeruch|water leak|wasserleck|ceiling leak|wasser von der decke|power cut|stromausfall|stuck lift|aufzug steckt|emergency|notfall|fire|feuer|flood|überschwemmung)/i.test(
      lower
    )
  ) {
    const tree = WIZARD_TREES.building_emergency;
    return {
      introReply: t(tree.intro, lang),
      sources: tree.introSources,
      wizard: buildStepPayload(tree, tree.initialStepId, 0, {}, lang),
      handover: tree.introHandover ?? false,
    };
  }

  // 2. Heating / Boiler
  if (
    /(heating|heater|boiler|therme|gastherme|radiator|heizung|heizkörper|warmwasser|hot water|cold shower|kalte dusche|f\.?28|f\.?29|f\.?22|f\.?75|freezing|kalt in der wohnung)/i.test(
      lower
    )
  ) {
    const tree = WIZARD_TREES.heating_boiler;
    return {
      introReply: t(tree.intro, lang),
      sources: tree.introSources,
      wizard: buildStepPayload(tree, tree.initialStepId, 0, {}, lang),
      handover: tree.introHandover ?? false,
    };
  }

  // 3. Smart Lock / Door Access
  if (
    /(locked out|ausgesperrt|smart lock|keypad|tastenfeld|türschloss|tuerschloss|\bschloss\b|door won't open|door does not open|cannot get in|can't get in|tür geht nicht auf|tuer geht nicht auf|komme nicht rein|red light|blinks.{0,12}red|blinkt.{0,12}rot|keybox|key box|schlüsselbox|gate code|door code|hoftor)/i.test(
      lower
    )
  ) {
    const tree = WIZARD_TREES.smart_lock_access;
    return {
      introReply: t(tree.intro, lang),
      sources: tree.introSources,
      wizard: buildStepPayload(tree, tree.initialStepId, 0, {}, lang),
      handover: tree.introHandover ?? false,
    };
  }

  // 4. Wi-Fi / Internet
  if (
    /(wi-fi|wifi|wlan|internet|router|vodafone|fritzbox|fritz!box|no connection|kein internet|slow wifi|wlan langsam)/i.test(
      lower
    )
  ) {
    const tree = WIZARD_TREES.wifi_internet;
    return {
      introReply: t(tree.intro, lang),
      sources: tree.introSources,
      wizard: buildStepPayload(tree, tree.initialStepId, 0, {}, lang),
      handover: tree.introHandover ?? false,
    };
  }

  // 5. Stay Requests (late checkout, early checkin, extension, parking, baby cot)
  if (
    /(late check-?out|später check-?out|später auschecken|early check-?in|früher check-?in|früher einchecken|extend.*stay|stay longer|aufenthalt verlängern|länger bleiben|parking|parkplatz|garage|baby cot|babybett|travel cot|kinderbett)/i.test(
      lower
    )
  ) {
    const tree = WIZARD_TREES.stay_requests;
    return {
      introReply: t(tree.intro, lang),
      sources: tree.introSources,
      wizard: buildStepPayload(tree, tree.initialStepId, 0, {}, lang),
      handover: tree.introHandover ?? false,
    };
  }

  return null;
}

function handoverOnly(lang: WizardLanguage): WizardAdvanceResult {
  return {
    reply: handover(lang),
    sources: [SRC_AUTO_REPLY],
    handover: true,
    wizard: null,
    wizardCompletedSummary: null,
  };
}

export function advanceWizard(
  input: WizardAnswerInput,
  // Accepted for call-site compatibility only. Wizard answers are bound to the
  // demo unit (Loft 31) and never vary by client-supplied unit context, so no
  // per-unit access details can leak through this parameter.
  _context?: { unitId?: string; unitName?: string }
): WizardAdvanceResult {
  const tree = WIZARD_TREES[input.wizardId];
  const lang = input.language;

  if (!tree) {
    return handoverOnly(lang);
  }

  const step = tree.steps[input.stepId];
  const validOption = step?.options.some((opt) => opt.id === input.optionId);
  if (!step || !validOption) {
    return handoverOnly(lang);
  }

  const nextAnswers: Record<string, string> = {
    ...input.answers,
    [input.stepId]: input.optionId,
  };

  const done = (
    reply: string,
    sources: string[],
    isHandover: boolean
  ): WizardAdvanceResult => ({
    reply,
    sources,
    handover: isHandover,
    wizard: null,
    wizardCompletedSummary: buildSummary(tree, nextAnswers, lang),
  });

  const next = (
    reply: string,
    sources: string[],
    nextStepId: string,
    nextStepIndex: number
  ): WizardAdvanceResult => ({
    reply,
    sources,
    handover: false,
    wizard: buildStepPayload(tree, nextStepId, nextStepIndex, nextAnswers, lang),
    wizardCompletedSummary: null,
  });

  // --- 1. Heating / Boiler (Loft 31: own Vaillant ecoTEC in the bathroom) ---
  if (tree.id === "heating_boiler") {
    if (input.stepId === "display_state") {
      if (input.optionId === "f28_f29") {
        return next(
          lang === "de"
            ? "F.28 bedeutet keine Zündung, F.29 bedeutet, dass die Flamme im Betrieb ausgegangen ist. Bitte bestätige den nächsten Schritt."
            : "F.28 means no ignition and F.29 means the flame went out while running. Please confirm the next step.",
          [SRC_BOILER],
          "reset_tried",
          1
        );
      }

      if (input.optionId === "f22_f75") {
        return done(
          lang === "de"
            ? `F.22 oder F.75 bedeutet, dass der Wasserdruck zu niedrig ist (normal sind 1,0 bis 2,0 bar). Bitte fülle kein Wasser selbst nach, das macht ein Techniker. ${WIZARD_HANDOVER_DE}`
            : `F.22 or F.75 means the water pressure is too low (normal is 1.0 to 2.0 bar). Please do not refill the boiler yourself, a technician needs to do this. ${WIZARD_HANDOVER_EN}`,
          [SRC_BOILER, "HOW_WE_WORK 7.2"],
          true
        );
      }

      if (input.optionId === "no_display") {
        return done(
          lang === "de"
            ? "Wenn das Display komplett dunkel ist, prüfe bitte die Sicherung „Therme“ im Sicherungskasten neben dem Eingang. Bleibt die Anzeige danach dunkel, schreib uns kurz, dann übernimmt unser Team."
            : "When there is no display at all, please check the fuse labelled \"Therme\" in the fuse box next to the entrance. If the display stays dark, let us know and our team will take over.",
          [SRC_BOILER, SRC_UNIT_ELECTRICAL, "HOW_WE_WORK 7.1"],
          false
        );
      }

      // no_error_still_cold
      return done(
        lang === "de"
          ? "Bitte prüfe das Thermostat an der Wand im Wohnzimmer: Es sollte auf dem Sonnensymbol stehen. Bleibt es kalt, schreib uns kurz, dann übernimmt unser Team."
          : "Please check the thermostat on the wall in the living room: it should be on the sun symbol. If the flat stays cold, let us know and our team will take over.",
        [SRC_UNIT_FAQ_HEATING, "HOW_WE_WORK 7.1"],
        false
      );
    }

    if (input.stepId === "reset_tried") {
      if (input.optionId === "not_tried") {
        return done(
          lang === "de"
            ? "Bitte drücke die runde Reset-Taste mit dem Flammensymbol etwa 3 Sekunden lang und warte 2 Minuten. Wenn die Therme wieder anläuft, ist alles in Ordnung. Kommt F.28 oder F.29 innerhalb einer Stunde zurück, schreib uns bitte hier, dann übernimmt unser Team mit einem Techniker."
            : "Please press the round reset button with the flame symbol for about 3 seconds and wait 2 minutes. If it starts again, you are all set. If F.28 or F.29 returns within the hour, reply here and our team will arrange a technician.",
          [SRC_BOILER, "HOW_WE_WORK 7.1"],
          false
        );
      }

      // tried_failed
      return done(
        lang === "de"
          ? `Danke, dass du den Reset ausprobiert hast. Für diesen Fehler braucht es einen Techniker. ${WIZARD_HANDOVER_DE}`
          : `Thank you for trying the reset. This fault needs a technician. ${WIZARD_HANDOVER_EN}`,
        [SRC_BOILER, "HOW_WE_WORK 7.1", "HOW_WE_WORK 7.2"],
        true
      );
    }
  }

  // --- 2. Door access (Loft 31: gate, back building door, apartment door) ---
  // No codes are ever shown here: the guest is unverified. The team opens
  // remotely or gives a backup code (HOW_WE_WORK 6.1).
  if (tree.id === "smart_lock_access") {
    if (input.stepId === "which_door") {
      if (input.optionId === "courtyard_gate") {
        return next(
          lang === "de"
            ? "Das Tastenfeld ist links neben dem großen Holztor neben der Bäckerei. Es gilt derselbe persönliche Code wie für deine Wohnung; danach die Schlüsseltaste drücken, dann öffnet sich die kleine Tür im Tor."
            : "The keypad is on the left of the big wooden gate next to the bakery. It uses the same personal code as your apartment; then press the key symbol and the small door in the gate opens.",
          [SRC_HOUSE_MANUAL, SRC_STEP_GATE],
          "keypad_state",
          1
        );
      }

      if (input.optionId === "back_building_door") {
        return next(
          lang === "de"
            ? "Die Tür zum Hinterhaus ist auf der anderen Seite des Innenhofs, das Tastenfeld ist rechts. Es gilt derselbe Code wie am Tor."
            : "The back building door is across the courtyard, with the keypad on the right. It uses the same code as the gate.",
          [SRC_STEP_BACK_DOOR],
          "keypad_state",
          1
        );
      }

      // apartment_door
      return next(
        lang === "de"
          ? "Das Tastenfeld ist neben der Tür von Wohnung 31: Code eingeben und das Häkchen drücken, dann dreht das Schloss von selbst."
          : "The keypad is next to the door of apartment 31: type your code and press the check mark, then the lock turns by itself.",
        [SRC_STEP_APARTMENT],
        "keypad_state",
        1
      );
    }

    // keypad_state: any answer ends in a safe handover, never in a code.
    return done(
      lang === "de"
        ? `Danke. Ich teile in diesem Chat keine Codes. Meine Kolleginnen und Kollegen helfen dir hinein, zum Beispiel indem sie die Tür aus der Ferne öffnen oder dir den Code für den Ersatzschlüssel geben. ${WIZARD_HANDOVER_DE}`
        : `Thank you. I do not share codes in this chat. My colleagues will help you get in, for example by opening the door remotely or giving you the code for the backup key. ${WIZARD_HANDOVER_EN}`,
      ["HOW_WE_WORK 6.1", "HOW_WE_WORK 6.2", SRC_STEP_BACKUP_KEY],
      true
    );
  }

  // --- 3. Wi-Fi / Internet (Loft 31 router: gallery, next to the stairs) ---
  if (tree.id === "wifi_internet") {
    if (input.stepId === "wifi_issue") {
      if (input.optionId === "need_credentials") {
        return done(
          lang === "de"
            ? `Das WLAN von Loft 31 heißt „Lindenhof-31“, der Router steht in der Galerie auf dem Boden neben der Treppe. Aus Sicherheitsgründen teile ich in diesem Chat keine Passwörter. ${WIZARD_HANDOVER_DE}`
            : `The wifi network of Loft 31 is "Lindenhof-31", and the router is in the gallery, on the floor next to the stairs. For your safety, I do not share passwords in this chat. ${WIZARD_HANDOVER_EN}`,
          [SRC_UNIT_WIFI, "HOW_WE_WORK 8.1"],
          true
        );
      }

      return next(
        lang === "de"
          ? "Prüfen wir zuerst den Router."
          : "Let us check the router first.",
        ["HOW_WE_WORK 8.2", SRC_UNIT_WIFI],
        "router_restarted",
        1
      );
    }

    if (input.stepId === "router_restarted") {
      if (input.optionId === "not_yet") {
        return done(
          lang === "de"
            ? "Bitte starte den Router neu und gib danach das WLAN-Passwort erneut ein. Wenn es weiter nicht klappt, schreib mir kurz."
            : "Please restart the router, then enter the wifi password again. If it still does not work, let me know.",
          ["HOW_WE_WORK 8.2", SRC_UNIT_WIFI],
          false
        );
      }

      return next(
        lang === "de"
          ? "Verstanden. Noch eine kurze Frage, damit unser Team deinen Fall richtig einordnen kann."
          : "Understood. One quick question so our team can prioritise your case.",
        ["HOW_WE_WORK 8 (What often goes wrong)"],
        "urgency_stay",
        2
      );
    }

    // urgency_stay
    const isUrgent = input.optionId === "urgent_work_3plus";
    return done(
      lang === "de"
        ? `${isUrgent ? "Danke. Ich habe das mit erhöhter Priorität an unser Team weitergegeben." : "Danke. Ich habe das an unser Team weitergegeben."} Wo es möglich ist, teilen wir das WLAN einer Nachbarwohnung, und wir melden die Störung zur Reparatur. Eine Reparatur am selben Tag ist meist nicht möglich: in der Regel am nächsten Werktag, am Wochenende am Montag.`
        : `${isUrgent ? "Thank you. I have passed this on to our team with higher priority." : "Thank you. I have passed this on to our team."} Where possible, we share the wifi of a neighbouring flat, and we report the fault for repair. Repairs are usually not same day: next working day, or Monday on weekends.`,
      ["HOW_WE_WORK 8.3", "HOW_WE_WORK 8.4", "HOW_WE_WORK 8 (What often goes wrong)"],
      true
    );
  }

  // --- 4. Building Emergency & Smoke Detector ---
  if (tree.id === "building_emergency") {
    if (input.stepId === "immediate_danger") {
      if (input.optionId === "yes_danger") {
        return done(
          lang === "de"
            ? "Bitte ruf jetzt die 112 an und bring dich in Sicherheit. Ich informiere sofort unser Team im Dienst."
            : "Please call 112 now and move to a safe place. I am alerting our team on duty right away.",
          ["HOW_WE_WORK 11.1", SRC_EMERGENCY],
          true
        );
      }

      return next(
        lang === "de"
          ? "Danke. Bitte wähle aus, was betroffen ist."
          : "Thank you for confirming. Please select what is affected.",
        ["HOW_WE_WORK 11.2"],
        "issue_scope",
        1
      );
    }

    // issue_scope
    if (input.optionId === "smoke_detector_beep") {
      return done(
        lang === "de"
          ? `Danke für deine Nachricht. ${WIZARD_HANDOVER_DE}`
          : `Thank you for letting us know. ${WIZARD_HANDOVER_EN}`,
        [SRC_AUTO_REPLY],
        true
      );
    }

    if (input.optionId === "whole_building") {
      return done(
        lang === "de"
          ? "Danke. Unser Team öffnet sofort einen Fall, kontaktiert die Hausverwaltung und hält dich mindestens alle 30 Minuten auf dem Laufenden. Fällt die Heizung des ganzen Gebäudes nachts aus, ist eine Behebung meist erst am Morgen möglich."
          : "Thank you. Our team opens a case right away, contacts the building management and updates you at least every 30 minutes. If the heating of the whole building fails at night, a fix is usually not possible before the morning.",
        ["HOW_WE_WORK 11.3", "HOW_WE_WORK 11.4", "HOW_WE_WORK 11 (What often goes wrong)"],
        true
      );
    }

    // only_apartment
    return done(
      lang === "de"
        ? "Da nur deine Wohnung betroffen ist, kümmert sich unser Team darum wie um eine normale Reparatur. Bitte beschreib kurz das Problem oder schick ein Foto."
        : "Because only your apartment is affected, our team handles this as a normal repair. Please describe the issue or attach a photo.",
      ["HOW_WE_WORK 11.2", "HOW_WE_WORK 7.1"],
      true
    );
  }

  // --- 5. Stay Requests ---
  if (tree.id === "stay_requests") {
    if (input.optionId === "late_checkout") {
      return done(
        lang === "de"
          ? "Unser Team prüft den Reinigungsplan und fragt beim Reinigungspartner nach, bevor wir etwas zusagen. Du bekommst noch am selben Tag eine Antwort, auch wenn sie nein lautet. Ein später Check-out bis in den Nachmittag geht nur, wenn an dem Tag keine neuen Gäste anreisen."
          : "Our team checks the cleaning plan and asks our cleaning partner before promising anything. You get an answer the same day, also when it is no. A late check-out into the afternoon only works when no new guest arrives that day.",
        ["HOW_WE_WORK 1.2", "HOW_WE_WORK 1.3"],
        true
      );
    }

    if (input.optionId === "early_checkin") {
      return done(
        lang === "de"
          ? "Am Anreisetag bekommst du automatisch eine Nachricht, sobald die Reinigung abgeschlossen und keine Reparatur geplant ist: vor 12:00 Uhr steht darin, dass die Wohnung ab 12:00 Uhr bereit ist, nach 12:00 Uhr, dass du sofort kommen kannst. Fragst du per Nachricht, prüft unser Team den Reinigungsplan und antwortet am selben Tag."
          : "On your arrival day, once the departure cleaning is done and no repair is planned, you get an automatic message: before noon it says the flat is ready from 12:00, after noon that you can come now. If you ask by message, our team checks the cleaning plan and replies the same day.",
        ["HOW_WE_WORK 2.1", "HOW_WE_WORK 2.2"],
        true
      );
    }

    if (input.optionId === "extend_stay") {
      return done(
        lang === "de"
          ? "Unser Team prüft die Verfügbarkeit und antwortet noch am selben Tag. Ist die Wohnung frei, stellst du die Verlängerung meist direkt über deine Buchungsplattform; ist sie belegt, bieten wir dir Alternativen an."
          : "Our team checks availability and replies the same day. If the flat is free, you can usually request the extension on the platform you booked on; if it is taken, we offer alternatives.",
        ["HOW_WE_WORK 3.1", "HOW_WE_WORK 3.2"],
        true
      );
    }

    if (input.optionId === "parking") {
      return done(
        lang === "de"
          ? "Am Lindenhof gibt es keine Parkplätze auf dem Grundstück. In der Straße kannst du kostenpflichtig parken (Parkzone 50, Montag bis Samstag von 9 bis 20 Uhr)."
          : "Lindenhof has no parking on site. There is paid street parking (Parkzone 50, Monday to Saturday 9 to 20).",
        [SRC_PARKING],
        false
      );
    }

    // baby_cot_item
    return done(
      lang === "de"
        ? "Für Zusatzartikel wie ein Babybett gibt es keine Selbstbedienung. Unser Team prüft, ob der Artikel im Gebäude vorhanden ist, und bittet unseren Reinigungspartner, ihn zu bringen."
        : "There is no self-service for extra items like a baby cot. Our team checks whether the building has the item and asks our cleaning partner to bring it.",
      ["HOW_WE_WORK 5.1", "HOW_WE_WORK 5.2", "HOW_WE_WORK 5.3"],
      true
    );
  }

  return {
    ...handoverOnly(lang),
    wizardCompletedSummary: buildSummary(tree, nextAnswers, lang),
  };
}
