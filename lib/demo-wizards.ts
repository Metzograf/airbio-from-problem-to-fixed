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
  /**
   * Steps on the longest path that passes through this step (index + the
   * longest remaining path). When `totalStepsExact` is false the flow can
   * also end earlier, so the UI should not show this as a fixed total.
   */
  totalSteps: number;
  /** True when every path from this step has the same length, so `totalSteps` is the real total. */
  totalStepsExact?: boolean;
  /** Ready-made step label for the UI: "STEP 2/2" when the total is known, else "STEP 1". */
  stepLabel?: string;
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
  /**
   * Option id -> next step id. Options not listed end the wizard. Mirrors
   * the `next(...)` calls in advanceWizard (a test checks both agree); used
   * to compute step counts that match the real path.
   */
  next?: Record<string, string>;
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

/** Languages the chat can answer in without the model (fixed sentences only). */
export type ReplyLanguage = "en" | "de" | "fr" | "es" | "it";

const FRENCH_WORD_REGEX =
  /(?<![\p{L}])(bonjour|bonsoir|merci|il|elle|nous|vous|est|pas|plus|dans|avec|pour|une|des|les|le|la|du|de la|depuis|ce matin|ne|chauffage|eau|chaude|appartement|clé|porte|s'il vous plaît|svp|j'ai|c'est|n'y a)(?![\p{L}])/giu;
const SPANISH_WORD_REGEX =
  /(?<![\p{L}])(hola|gracias|no hay|hay|el|los|las|una|del|desde|esta|está|mañana|agua|caliente|calefacción|puerta|llave|piso|apartamento|por favor|tengo|tenemos|funciona|ducha|nuestro|nuestra)(?![\p{L}])/giu;
const ITALIAN_WORD_REGEX =
  /(?<![\p{L}])(ciao|buongiorno|buonasera|grazie|non|c'è|il|gli|una|della|dalla|questa|mattina|acqua|calda|riscaldamento|porta|chiave|appartamento|per favore|abbiamo|funziona|doccia|nostro|nostra)(?![\p{L}])/giu;

/**
 * Language of a guest message for the fixed sentences used when the model is
 * not available. English and German come from `detectLanguage`; French,
 * Spanish and Italian need at least two typical words, so a single word such
 * as "hotel" or "pizza" does not switch the language.
 */
export function detectReplyLanguage(text: string): ReplyLanguage {
  const base = detectLanguage(text);
  if (base === "de") return "de";
  const trimmed = text.trim();
  if (!trimmed) return "en";
  const en = trimmed.match(ENGLISH_WORD_REGEX)?.length ?? 0;
  const scores: Array<[ReplyLanguage, number]> = [
    ["fr", trimmed.match(FRENCH_WORD_REGEX)?.length ?? 0],
    ["es", trimmed.match(SPANISH_WORD_REGEX)?.length ?? 0],
    ["it", trimmed.match(ITALIAN_WORD_REGEX)?.length ?? 0],
  ];
  scores.sort((a, b) => b[1] - a[1]);
  const [lang, score] = scores[0];
  return score >= 2 && score > en ? lang : "en";
}

/**
 * Said when the model is not available (no key, error or timeout): the guest
 * learns that a person takes over, in their own language. No facts, times or
 * promises.
 */
export const HUMAN_HANDOVER_NO_MODEL: Record<ReplyLanguage, string> = {
  en: "Our automatic assistant is not available right now, so I have passed your request directly to a person on our team. They will get back to you here shortly.",
  de: "Unser automatischer Assistent ist gerade nicht verfügbar. Deshalb habe ich dein Anliegen direkt an eine Person aus unserem Team weitergegeben. Sie meldet sich hier in Kürze bei dir.",
  fr: "Notre assistant automatique n'est pas disponible pour le moment. J'ai donc transmis votre demande directement à une personne de notre équipe. Elle vous répondra ici très bientôt.",
  es: "Nuestro asistente automático no está disponible en este momento, así que he pasado su solicitud directamente a una persona de nuestro equipo. Le responderá aquí en breve.",
  it: "Il nostro assistente automatico non è disponibile al momento, quindi ho inoltrato la sua richiesta direttamente a una persona del nostro team. Le risponderà qui a breve.",
};

/** The plain handover sentence (ARBIO_HANDOVER_EN/DE) in the guest's language. */
export const HANDOVER_LINE: Record<ReplyLanguage, string> = {
  en: "I have passed this on to my colleagues, they will get back to you shortly.",
  de: "Ich habe das an meine Kolleginnen und Kollegen weitergegeben, sie melden sich in Kürze.",
  fr: "J'ai transmis votre message à mes collègues, ils vous répondront très bientôt.",
  es: "He pasado su mensaje a mis compañeros, le responderán en breve.",
  it: "Ho inoltrato il suo messaggio ai miei colleghi, le risponderanno a breve.",
};

/** HOW_WE_WORK 11.1: the 112 line first, in the guest's language. */
export const EMERGENCY_LINE: Record<ReplyLanguage, string> = {
  en: "If anyone is in danger, please call 112 now.",
  de: "Wenn jemand in Gefahr ist, ruf bitte sofort die 112 an.",
  fr: "Si quelqu'un est en danger, appelez le 112 immédiatement.",
  es: "Si alguien está en peligro, llame al 112 ahora mismo.",
  it: "Se qualcuno è in pericolo, chiami subito il 112.",
};

/** HOW_WE_WORK 6.1, 8.1: codes and passwords are never shared in the chat. */
export const NO_CODES_LINE: Record<ReplyLanguage, string> = {
  en: "For your safety, I do not share codes or passwords in this chat.",
  de: "Aus Sicherheitsgründen teile ich in diesem Chat keine Codes oder Passwörter.",
  fr: "Pour votre sécurité, je ne partage aucun code ni mot de passe dans ce chat.",
  es: "Por su seguridad, no comparto códigos ni contraseñas en este chat.",
  it: "Per la sua sicurezza, non condivido codici o password in questa chat.",
};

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
      en: "I can help with heating and hot water using the manual for your boiler. Please tell me what the boiler display shows.",
      de: "Ich helfe dir gern bei Heizung und Warmwasser anhand der Anleitung für deine Therme. Sag mir bitte, was das Display der Therme anzeigt.",
    },
    introSources: [SRC_BOILER, SRC_LINDENHOF_HEATING],
    initialStepId: "display_state",
    steps: {
      display_state: {
        id: "display_state",
        question: {
          en: "What does the boiler display show?",
          de: "Was zeigt das Display der Gastherme an?",
        },
        next: { f28_f29: "reset_tried" },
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
      de: `Das tut mir leid, dass du nicht hineinkommst. ${WIZARD_HANDOVER_DE} Sag mir in der Zwischenzeit bitte, welche Tür sich nicht öffnen lässt.`,
    },
    introSources: ["HOW_WE_WORK 6.1", SRC_HOUSE_MANUAL],
    introHandover: true,
    initialStepId: "which_door",
    steps: {
      which_door: {
        id: "which_door",
        question: {
          en: "Which door will not open?",
          de: "Welche Tür lässt sich nicht öffnen?",
        },
        next: {
          courtyard_gate: "keypad_state",
          back_building_door: "keypad_state",
          apartment_door: "keypad_state",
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
    steps: {
      wifi_issue: {
        id: "wifi_issue",
        question: {
          en: "Which wifi issue are you experiencing?",
          de: "Welches WLAN-Problem hast du?",
        },
        next: { no_internet: "router_restarted", slow_dropping: "router_restarted" },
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
        next: { yes_still_down: "urgency_stay" },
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
    steps: {
      immediate_danger: {
        id: "immediate_danger",
        question: {
          en: "Is anyone in immediate danger right now?",
          de: "Ist gerade jemand in akuter Gefahr?",
        },
        next: { no_danger: "issue_scope" },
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
      en: "I can explain how we handle stay requests and what our team checks next. Please tell me what your request is about.",
      de: "Ich erkläre dir gern, wie wir Anfragen rund um deinen Aufenthalt bearbeiten und was unser Team als Nächstes prüft. Sag mir bitte, worum es bei deiner Anfrage geht.",
    },
    introSources: [
      "HOW_WE_WORK 1.2",
      "HOW_WE_WORK 2.2",
      "HOW_WE_WORK 3.1",
      "HOW_WE_WORK 4.1",
      "HOW_WE_WORK 5.1",
    ],
    initialStepId: "request_type",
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

/**
 * Shortest and longest number of steps from `stepId` to the end, counting
 * `stepId` itself. Options without a `next` entry end the wizard.
 */
function remainingSteps(
  tree: InternalWizardTree,
  stepId: string,
  seen: Set<string> = new Set()
): { min: number; max: number } {
  const step = tree.steps[stepId];
  if (!step || seen.has(stepId)) return { min: 1, max: 1 };
  const nextSeen = new Set(seen).add(stepId);
  let min = Infinity;
  let max = 1;
  for (const option of step.options) {
    const nextId = step.next?.[option.id];
    if (!nextId) {
      min = Math.min(min, 1);
      continue;
    }
    const sub = remainingSteps(tree, nextId, nextSeen);
    min = Math.min(min, 1 + sub.min);
    max = Math.max(max, 1 + sub.max);
  }
  return { min: Number.isFinite(min) ? min : 1, max };
}

function buildStepPayload(
  tree: InternalWizardTree,
  stepId: string,
  stepIndex: number,
  answers: Record<string, string>,
  lang: WizardLanguage
): WizardStepPayload {
  const step = tree.steps[stepId];
  const remaining = remainingSteps(tree, stepId);
  const totalSteps = stepIndex + remaining.max;
  const totalStepsExact = remaining.min === remaining.max;
  return {
    wizardId: tree.id,
    title: t(tree.title, lang),
    stepIndex,
    totalSteps,
    totalStepsExact,
    stepLabel: totalStepsExact
      ? `STEP ${stepIndex + 1}/${totalSteps}`
      : `STEP ${stepIndex + 1}`,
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

/** The unit the step-by-step guides were written for (Lindenhof Loft 31). */
export const WIZARD_UNIT_ID = "unt-a80ad179fd0b";

/**
 * Heating, door, wifi and stay-request guides quote Loft 31 and Lindenhof
 * facts (boiler reset, courtyard gate, router place, street parking). Only the
 * safety triage is generic (HOW_WE_WORK 11), so another unit gets only that.
 */
export function wizardAllowedForUnit(wizardId: string, unitId: string): boolean {
  return unitId === WIZARD_UNIT_ID || wizardId === "building_emergency";
}

/** Handover reply used instead of a guide that does not fit the unit. */
export function wizardHandoverResult(lang: WizardLanguage): {
  reply: string;
  sources: string[];
  handover: boolean;
} {
  return {
    reply: lang === "de" ? WIZARD_HANDOVER_DE : WIZARD_HANDOVER_EN,
    sources: [SRC_AUTO_REPLY],
    handover: true,
  };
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

  // 3. Smart Lock / Door Access. A plain code question ("What is the door
  //    code?") is not a lock-out: it gets the neutral "no codes in this chat"
  //    handover (accessCodeRequestReply), not the lock-out wizard.
  if (
    !isAccessCodeRequestOnly(message) &&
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
            ? "F.28 bedeutet keine Zündung, F.29 bedeutet, dass die Flamme im Betrieb ausgegangen ist. In beiden Fällen kannst du die Therme einmal zurücksetzen."
            : "F.28 means no ignition and F.29 means the flame went out while running. For both, the boiler can be reset once.",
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
          ? "Der erste Schritt ist ein Neustart des Routers."
          : "The first step is to restart the router.",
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
          ? "Verstanden, der Neustart hat nicht geholfen."
          : "Understood, the restart did not help.",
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
          ? "Danke für die Bestätigung, dass alle in Sicherheit sind."
          : "Thank you for confirming that everyone is safe.",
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

/* ------------------------------------------------------------------------ */
/* Wizard context from the chat history                                     */
/* ------------------------------------------------------------------------ */

type WizardMarker = { wizardId: string; text: string; inProgress: boolean };

let cachedMarkers: WizardMarker[] | null = null;

/**
 * Texts that show a wizard was opened or is waiting for an answer: the intro
 * and every step question (both languages), plus every reply that leads to a
 * further step. Built once by walking every option of every wizard.
 */
function wizardMarkers(): WizardMarker[] {
  if (cachedMarkers) return cachedMarkers;
  const markers: WizardMarker[] = [];
  for (const tree of Object.values(WIZARD_TREES)) {
    for (const lang of ["en", "de"] as const) {
      markers.push({ wizardId: tree.id, text: t(tree.intro, lang), inProgress: true });
      for (const step of Object.values(tree.steps)) {
        markers.push({ wizardId: tree.id, text: t(step.question, lang), inProgress: true });
        for (const option of step.options) {
          const result = advanceWizard({
            wizardId: tree.id,
            stepId: step.id,
            optionId: option.id,
            answers: {},
            language: lang,
          });
          if (result.wizard && result.reply.trim()) {
            markers.push({ wizardId: tree.id, text: result.reply.trim(), inProgress: true });
          }
        }
      }
    }
  }
  cachedMarkers = markers;
  return markers;
}

export interface WizardHistoryContext {
  /** The wizard whose question the latest assistant message is still waiting on. */
  activeWizardId: string | null;
  /** A wizard shown in one of the recent assistant messages (it may have ended). */
  recentWizardId: string | null;
}

/**
 * Finds the wizard the conversation is in. `history` must already be
 * verified (assistant lines that the server did not write count as guest
 * text). Only the last `lookback` assistant messages are checked.
 */
export function findWizardInHistory(
  history: ReadonlyArray<{ role: string; text: string }>,
  lookback = 3
): WizardHistoryContext {
  const assistant = history.filter((m) => m.role === "assistant").slice(-lookback);
  const markers = wizardMarkers();
  const wizardOf = (text: string): string | null =>
    markers.find((m) => m.inProgress && text.includes(m.text))?.wizardId ?? null;

  const last = history[history.length - 1];
  const activeWizardId = last && last.role === "assistant" ? wizardOf(last.text) : null;
  let recentWizardId: string | null = activeWizardId;
  for (let i = assistant.length - 1; i >= 0 && !recentWizardId; i -= 1) {
    recentWizardId = wizardOf(assistant[i].text);
  }
  return { activeWizardId, recentWizardId };
}

/** Wizard id for a message, or null (same matching as matchWizardForMessage). */
export function wizardIdForMessage(message: string, language?: WizardLanguage): string | null {
  return matchWizardForMessage(message, language)?.wizard.wizardId ?? null;
}

/** True for a question rather than an answer ("What time is check-out?"). */
export function looksLikeQuestion(message: string): boolean {
  const lower = message.trim().toLowerCase();
  return (
    lower.endsWith("?") ||
    /^(what|when|where|which|who|why|how|is|are|can|could|do|does|may|will|wann|wo|was|welche|wer|warum|wie|gibt|kann|darf|ist|sind|habt|hast)\b/.test(lower)
  );
}

/**
 * Reply when the guest answers an open wizard in their own words, or brings
 * up the same topic again right after it: the wizard is never restarted, the
 * guest's words are kept in the case and the team takes over.
 */
export function wizardFreeTextReply(
  wizardId: string,
  lang: WizardLanguage
): { reply: string; sources: string[]; handover: boolean } {
  if (wizardId === "building_emergency") {
    return {
      reply:
        lang === "de"
          ? `Wenn jemand in Gefahr ist, ruf bitte sofort die 112 an. ${WIZARD_HANDOVER_DE}`
          : `If anyone is in danger, please call 112 now. ${WIZARD_HANDOVER_EN}`,
      sources: ["HOW_WE_WORK 11.1", "HOW_WE_WORK 11.3", SRC_EMERGENCY],
      handover: true,
    };
  }
  const sourcesByWizard: Record<string, string[]> = {
    heating_boiler: ["HOW_WE_WORK 7.1", SRC_BOILER, SRC_AUTO_REPLY],
    smart_lock_access: ["HOW_WE_WORK 6.1", SRC_AUTO_REPLY],
    wifi_internet: ["HOW_WE_WORK 8.3", "HOW_WE_WORK 8.4", SRC_AUTO_REPLY],
    stay_requests: [SRC_AUTO_REPLY],
  };
  return {
    reply:
      lang === "de"
        ? `Danke für die Details. ${WIZARD_HANDOVER_DE}`
        : `Thank you for the details. ${WIZARD_HANDOVER_EN}`,
    sources: sourcesByWizard[wizardId] ?? [SRC_AUTO_REPLY],
    handover: true,
  };
}

/** Guest-facing title of a wizard, for the team's handover note. */
export function wizardTitle(wizardId: string, lang: WizardLanguage = "en"): string | null {
  const tree = WIZARD_TREES[wizardId];
  return tree ? t(tree.title, lang) : null;
}

/* ------------------------------------------------------------------------ */
/* Access code questions                                                     */
/* ------------------------------------------------------------------------ */

const CODE_WORD_RE =
  /(?<![\p{L}\p{N}])(code|codes|pin|passcode|zugangscode|türcode|tuercode|torcode)(?![\p{L}\p{N}])/iu;
const ACCESS_CONTEXT_RE =
  /(door|tür|tuer|gate|\btor\b|hoftor|key ?box|keybox|schlüssel|schluessel|lock|schloss|entrance|eingang|building|haus|apartment|wohnung|flat|loft|keypad|tastenfeld)/i;
const NOT_ACCESS_CODE_RE =
  /(wifi|wi-fi|wlan|internet|router|zip code|post ?code|postal code|discount|promo|voucher|booking code|confirmation code|reservation code|buchungs)/i;
const LOCKOUT_RE =
  /(locked out|lock(ed)? myself out|ausgesperrt|can'?t get in|cannot get in|can not get in|can'?t open|cannot open|komme nicht rein|kommen nicht rein|nicht rein|won'?t open|does ?n[o']?t open|not open|geht nicht auf|lässt sich nicht öffnen|stuck|outside|in front of|standing|draußen|vor der tür|vor dem tor|\bred\b|\brot\b|blink|not working|doesn'?t work|does not work|didn'?t work|funktioniert nicht|wrong code|falsche|rejected|no reaction|keine reaktion|urgent|dringend)/i;

/**
 * True when the guest asks for an access code without saying they are locked
 * out ("What is the door code?"). Such a question gets the neutral
 * "no codes in this chat" handover, not the "sorry you cannot get in" one.
 */
export function isAccessCodeRequestOnly(message: string): boolean {
  const lower = message.toLowerCase();
  if (!CODE_WORD_RE.test(lower)) return false;
  if (NOT_ACCESS_CODE_RE.test(lower)) return false;
  if (LOCKOUT_RE.test(lower)) return false;
  return ACCESS_CONTEXT_RE.test(lower) || lower.trim().length <= 60;
}

/**
 * Splits a message that asks for an access code next to another concern
 * ("The wifi is down. Also what is the door code?"). Each sentence is checked
 * on its own, so a "not working" in the wifi sentence does not turn the code
 * question into a lock-out. `applies` is true only when at least one sentence
 * is a plain code request and at least one other sentence remains; `rest`
 * then holds the other sentences for normal routing.
 */
export function splitAccessCodeRequest(message: string): {
  applies: boolean;
  rest: string;
} {
  const sentences = message
    .split(/(?<=[.?!])\s+|\n+|\s+(?=(?:also|and also|außerdem|ausserdem|und noch)\b)/i)
    .map((s) => s.trim())
    .filter(Boolean);
  if (sentences.length < 2) return { applies: false, rest: message };
  const codeSentences = sentences.filter((s) => isAccessCodeRequestOnly(s));
  const others = sentences.filter((s) => !codeSentences.includes(s));
  if (codeSentences.length === 0 || others.length === 0) {
    return { applies: false, rest: message };
  }
  // A lock-out anywhere in the message is handled as a lock-out, not split.
  if (others.some((s) => LOCKOUT_RE.test(s) && ACCESS_CONTEXT_RE.test(s))) {
    return { applies: false, rest: message };
  }
  return { applies: true, rest: others.join(" ") };
}

/** One sentence added to a reply when a split-off code question was answered. */
export function accessCodeRequestNote(lang: WizardLanguage): string {
  return lang === "de"
    ? "Codes kann ich in diesem Chat aus Sicherheitsgründen nicht teilen, beim Zugang hilft dir unser Team."
    : "For your safety, I cannot share codes in this chat; our team will help you with access.";
}

/** Neutral reply to a code question (HOW_WE_WORK 6.1: the team gives access after checking). */
export function accessCodeRequestReply(lang: WizardLanguage): {
  reply: string;
  sources: string[];
  handover: boolean;
} {
  return {
    reply:
      lang === "de"
        ? `Aus Sicherheitsgründen kann ich in diesem Chat keine Codes teilen. Meine Kolleginnen und Kollegen helfen dir beim Zugang. ${WIZARD_HANDOVER_DE}`
        : `For your safety, I cannot share codes in this chat. My colleagues will help you with access. ${WIZARD_HANDOVER_EN}`,
    sources: ["HOW_WE_WORK 6.1", SRC_AUTO_REPLY],
    handover: true,
  };
}

/* ------------------------------------------------------------------------ */
/* Equipment and amenity questions                                           */
/* ------------------------------------------------------------------------ */

/** Minimal shape of a units.json `equipmentAndAmenities` item. */
export interface EquipmentItemLike {
  name: string;
  location: string | null;
  status: string;
  availabilityType?: string | null;
  isOnDemand?: boolean | null;
  suppressed?: boolean | null;
}

interface EquipmentWord {
  key: string;
  re: RegExp;
  /** English with indefinite article, e.g. "a hair dryer". */
  enA: string;
  /** English with definite article, capitalised, e.g. "The hair dryer". */
  enThe: string;
  /** German accusative with indefinite article, e.g. "einen Föhn". */
  deAcc: string;
  /** German nominative with definite article, capitalised, e.g. "Der Föhn". */
  deThe: string;
  /** German accusative pronoun, e.g. "ihn". */
  dePron: string;
}

/** Order matters: "hair dryer" is checked before the tumble dryer. */
const EQUIPMENT_WORDS: EquipmentWord[] = [
  { key: "hair_dryer", re: /(hair ?dryer|hair-dryer|blow ?dryer|föhn|\bfön\b|foehn|haartrockner)/i, enA: "a hair dryer", enThe: "The hair dryer", deAcc: "einen Föhn", deThe: "Der Föhn", dePron: "ihn" },
  { key: "tumble_dryer", re: /(tumble dryer|clothes dryer|(?<!hair |hair|blow |blow)\bdryer\b|wäschetrockner|(?<!haar)\btrockner\b)/i, enA: "a tumble dryer", enThe: "The tumble dryer", deAcc: "einen Wäschetrockner", deThe: "Der Wäschetrockner", dePron: "ihn" },
  { key: "iron", re: /(\biron\b|ironing board|bügeleisen|bügelbrett)/i, enA: "an iron", enThe: "The iron", deAcc: "ein Bügeleisen", deThe: "Das Bügeleisen", dePron: "es" },
  { key: "washing_machine", re: /(washing machine|\bwasher\b|waschmaschine)/i, enA: "a washing machine", enThe: "The washing machine", deAcc: "eine Waschmaschine", deThe: "Die Waschmaschine", dePron: "sie" },
  { key: "dishwasher", re: /(dish ?washer|spülmaschine|spuelmaschine|geschirrspüler)/i, enA: "a dishwasher", enThe: "The dishwasher", deAcc: "eine Spülmaschine", deThe: "Die Spülmaschine", dePron: "sie" },
  { key: "coffee_machine", re: /(coffee (machine|maker)|nespresso|espresso machine|kaffeemaschine)/i, enA: "a coffee machine", enThe: "The coffee machine", deAcc: "eine Kaffeemaschine", deThe: "Die Kaffeemaschine", dePron: "sie" },
  { key: "kettle", re: /(kettle|wasserkocher)/i, enA: "a kettle", enThe: "The kettle", deAcc: "einen Wasserkocher", deThe: "Der Wasserkocher", dePron: "ihn" },
  { key: "travel_cot", re: /(travel cot|baby cot|\bcot\b|\bcrib\b|reisebett|babybett|kinderbett)/i, enA: "a travel cot", enThe: "The travel cot", deAcc: "ein Reisebett", deThe: "Das Reisebett", dePron: "es" },
  { key: "high_chair", re: /(high ?chair|hochstuhl)/i, enA: "a high chair", enThe: "The high chair", deAcc: "einen Hochstuhl", deThe: "Der Hochstuhl", dePron: "ihn" },
  { key: "electric_heater", re: /(electric heater|space heater|portable heater|fan heater|extra heater|heizlüfter|elektroheizung|heizgerät|radiator heater)/i, enA: "an electric heater", enThe: "The electric heater", deAcc: "einen Heizlüfter", deThe: "Der Heizlüfter", dePron: "ihn" },
  { key: "smoke_detector", re: /(smoke (detector|alarm)|rauchmelder)/i, enA: "a smoke detector", enThe: "The smoke detector", deAcc: "einen Rauchmelder", deThe: "Der Rauchmelder", dePron: "ihn" },
  { key: "router", re: /\brouter\b/i, enA: "a router", enThe: "The router", deAcc: "einen Router", deThe: "Der Router", dePron: "ihn" },
  { key: "desk", re: /(\bdesk\b|office chair|schreibtisch|bürostuhl)/i, enA: "a desk", enThe: "The desk", deAcc: "einen Schreibtisch", deThe: "Der Schreibtisch", dePron: "ihn" },
  { key: "monitor", re: /(\bmonitor\b|bildschirm)/i, enA: "an external monitor", enThe: "The external monitor", deAcc: "einen Monitor", deThe: "Der Monitor", dePron: "ihn" },
  { key: "air_conditioning", re: /(air ?con(ditioning)?|\bac\b|klimaanlage)/i, enA: "air conditioning", enThe: "The air conditioning", deAcc: "eine Klimaanlage", deThe: "Die Klimaanlage", dePron: "sie" },
  { key: "bathtub", re: /(bath ?tub|badewanne)/i, enA: "a bathtub", enThe: "The bathtub", deAcc: "eine Badewanne", deThe: "Die Badewanne", dePron: "sie" },
  { key: "dehumidifier", re: /(dehumidifier|luftentfeuchter)/i, enA: "a dehumidifier", enThe: "The dehumidifier", deAcc: "einen Luftentfeuchter", deThe: "Der Luftentfeuchter", dePron: "ihn" },
  { key: "microwave", re: /(microwave|mikrowelle)/i, enA: "a microwave", enThe: "The microwave", deAcc: "eine Mikrowelle", deThe: "Die Mikrowelle", dePron: "sie" },
  { key: "oven", re: /(\boven\b|backofen)/i, enA: "an oven", enThe: "The oven", deAcc: "einen Backofen", deThe: "Der Backofen", dePron: "ihn" },
  { key: "toaster", re: /toaster/i, enA: "a toaster", enThe: "The toaster", deAcc: "einen Toaster", deThe: "Der Toaster", dePron: "ihn" },
  { key: "tv", re: /(\btv\b|television|fernseher)/i, enA: "a TV", enThe: "The TV", deAcc: "einen Fernseher", deThe: "Der Fernseher", dePron: "ihn" },
  { key: "speaker", re: /(bluetooth speaker|\bspeaker\b|lautsprecher)/i, enA: "a Bluetooth speaker", enThe: "The Bluetooth speaker", deAcc: "einen Bluetooth-Lautsprecher", deThe: "Der Bluetooth-Lautsprecher", dePron: "ihn" },
];

/** Location strings used in data/units.json, phrased for a sentence. */
const LOCATION_PHRASES: Record<string, BilingualText> = {
  "cupboard in the hallway": { en: "in the cupboard in the hallway", de: "im Schrank im Flur" },
  "hallway and gallery": { en: "in the hallway and the gallery", de: "im Flur und in der Galerie" },
  "bathroom cabinet": { en: "in the bathroom cabinet", de: "im Badezimmerschrank" },
  kitchen: { en: "in the kitchen", de: "in der Küche" },
  bathroom: { en: "in the bathroom", de: "im Bad" },
  "living room": { en: "in the living room", de: "im Wohnzimmer" },
  "gallery, on the floor next to the stairs": {
    en: "in the gallery, on the floor next to the stairs",
    de: "in der Galerie auf dem Boden neben der Treppe",
  },
};

const EQUIPMENT_QUESTION_RE =
  /(\bis there\b|\bare there\b|\bdo (you|we|i) have\b|\bdoes (the|my|our|this) (apartment|flat|loft|unit|place) have\b|\bhave you got\b|\bany\b|\bwhere\b|\bcan (i|we) (use|find|get|borrow)\b|gibt es|gibt's|habt ihr|haben wir|hast du|\bwo\b|kann ich|können wir|vorhanden|\?\s*$)/i;
const EQUIPMENT_PROBLEM_RE =
  /(broken|not working|doesn'?t work|does not work|isn'?t working|won'?t|stopped|leak|beep|smell|smoke(?! (detector|alarm))|(going|goes|went) off|ringing|error|fault|kaputt|funktioniert nicht|geht nicht|defekt|piept|schrillt|losgegangen|undicht|fehler|tropft)/i;
/** Credentials are never part of an equipment answer: the wifi path answers (HOW_WE_WORK 8.1). */
const EQUIPMENT_CREDENTIAL_RE =
  /(password|passwort|kennwort|login|zugangsdaten|credentials|(?<![\p{L}\p{N}])(code|codes|pin)(?![\p{L}\p{N}]))/iu;
/** "a second / another / extra heater": never answered with a plain yes. */
const EQUIPMENT_MORE_RE =
  /(?<![\p{L}\p{N}])(second|another|extra|additional|more|spare|zweite[nmrs]?|weitere[nmrs]?|zusätzliche[nmrs]?|noch (ein|eine|einen))(?![\p{L}\p{N}])/iu;

function sentenceLocation(location: string | null, lang: WizardLanguage): string | null {
  if (!location?.trim()) return null;
  const known = LOCATION_PHRASES[location.trim().toLowerCase()];
  if (known) return t(known, lang);
  return null;
}

/**
 * Answers "Is there a hair dryer?" / "Wo ist der Heizlüfter?" from the
 * guest's own unit data only (equipmentAndAmenities, router location):
 * - listed and working: yes, with the location from the data;
 * - on request: available on request, the team takes over (HOW_WE_WORK 5.1);
 * - out of order: not available right now, the team takes over;
 * - not listed: no guess, the team checks (HOW_WE_WORK 5.2).
 * Returns null when the message is not a plain equipment question (problem
 * reports such as "the washing machine is broken" go their usual way).
 */
export function answerEquipmentQuestion(
  message: string,
  lang: WizardLanguage,
  context: {
    unitName: string;
    equipment: ReadonlyArray<EquipmentItemLike>;
    routerLocation?: string | null;
  }
): { reply: string; sources: string[]; handover: boolean } | null {
  const text = message.trim();
  if (!text || text.length > 160) return null;
  if (!EQUIPMENT_QUESTION_RE.test(text) || EQUIPMENT_PROBLEM_RE.test(text)) return null;
  if (EQUIPMENT_CREDENTIAL_RE.test(text)) return null;
  const asksForMore = EQUIPMENT_MORE_RE.test(text);
  const word = EQUIPMENT_WORDS.find((w) => w.re.test(text));
  if (!word) return null;

  const de = lang === "de";
  const handoverText = de ? WIZARD_HANDOVER_DE : WIZARD_HANDOVER_EN;
  const equipmentSource = `${context.unitName} unit data: equipmentAndAmenities`;

  const yesReply = (location: string | null): string => {
    const phrase = sentenceLocation(location, lang);
    if (de) {
      const where = phrase
        ? ` Du findest ${word.dePron} ${phrase}.`
        : location
          ? ` Ort laut Wohnungsinfo: ${location}.`
          : "";
      return `Ja, in deiner Wohnung gibt es ${word.deAcc}.${where}`;
    }
    const where = phrase ? ` It is ${phrase}.` : location ? ` Location: ${location}.` : "";
    return `Yes, your apartment has ${word.enA}.${where}`;
  };

  if (word.key === "router" && context.routerLocation?.trim()) {
    return {
      reply: yesReply(context.routerLocation.trim()),
      sources: [`${context.unitName} unit data: wifiDetails`],
      handover: false,
    };
  }

  const item = context.equipment.find(
    (e) => !e.suppressed && typeof e.name === "string" && word.re.test(e.name)
  );
  if (!item) {
    return {
      reply: de
        ? `Ich kann dir leider nicht bestätigen, ob es in deiner Wohnung ${word.deAcc} gibt. ${handoverText}`
        : `I cannot confirm whether your apartment has ${word.enA}. ${handoverText}`,
      sources: ["HOW_WE_WORK 5.2", SRC_AUTO_REPLY],
      handover: true,
    };
  }
  if (item.status !== "operational") {
    return {
      reply: de
        ? `${word.deThe} ist gerade nicht nutzbar. ${handoverText}`
        : `${word.enThe} is not available at the moment. ${handoverText}`,
      sources: [equipmentSource, "HOW_WE_WORK 7.1"],
      handover: true,
    };
  }
  if (item.availabilityType === "on_request" || item.isOnDemand) {
    return {
      reply: de
        ? `Auf Anfrage bekommst du ${word.deAcc}. ${handoverText}`
        : `${word.enA.charAt(0).toUpperCase()}${word.enA.slice(1)} is available on request. ${handoverText}`,
      sources: [equipmentSource, "HOW_WE_WORK 5.1", "HOW_WE_WORK 5.3"],
      handover: true,
    };
  }
  if (asksForMore) {
    // The data lists one item; anything beyond it is for the team to check.
    const phrase = sentenceLocation(item.location, lang);
    const one = word.enA.replace(/^(a|an) /, "one ");
    return {
      reply: de
        ? `In deiner Wohnung gibt es ${word.deAcc}${phrase ? `, du findest ${word.dePron} ${phrase}` : ""}. ${handoverText}`
        : `There is ${one} in your apartment${phrase ? `, ${phrase}` : ""}. ${handoverText}`,
      sources: [equipmentSource, "HOW_WE_WORK 5.2"],
      handover: true,
    };
  }
  return {
    reply: yesReply(item.location),
    sources: [equipmentSource],
    handover: false,
  };
}

/* ------------------------------------------------------------------------ */
/* Guest-facing source labels                                                */
/* ------------------------------------------------------------------------ */

/**
 * Short, guest-friendly label for one cited source (at most three words), or
 * null when the source stays internal: HOW_WE_WORK sections, learned
 * operator memory, repair-log records and the auto-reply meta entry. The
 * exact citation stays in the API `sources` for /company.
 */
export function guestSourceLabel(source: string): string | null {
  const s = source.trim();
  if (!s) return null;
  if (/^(HOW_WE_WORK|LEARNED|cleaning_and_repairs)/i.test(s)) return null;
  if (s === SRC_AUTO_REPLY) return null;
  if (/ check-in step: /i.test(s)) return "Check-in guide";
  if (/ house rules: /i.test(s)) return "House rules";
  if (/ access info: /i.test(s)) return "Arrival info";
  if (/ unit data: /i.test(s)) return "Apartment info";
  const lower = s.toLowerCase();
  if (/house manual|hausordnung|house rules/.test(lower)) return "House manual";
  if (/heating|boiler|gastherme|therme|hot water/.test(lower)) return "Heating guide";
  if (/internet|wifi|wi-fi|wlan/.test(lower)) return "Wifi guide";
  if (/door|key|keypad|arrival|garage/.test(lower)) return "Check-in guide";
  if (/sunday|sonntag|holiday|feiertag|luggage/.test(lower)) return "City guide";
  return "Guest guide";
}

/** Deduplicated guest labels for a source list, in order (internal sources dropped). */
export function toGuestSourceLabels(sources: ReadonlyArray<string> | null | undefined): string[] {
  const labels: string[] = [];
  for (const source of sources ?? []) {
    const label = guestSourceLabel(source);
    if (label && !labels.includes(label)) labels.push(label);
  }
  return labels;
}

/**
 * True when the message reports a problem (something broken, an error, a
 * lock-out) rather than asking a plain question. Such messages keep their
 * usual path (wizard, handover) instead of a quoted fact.
 */
export function looksLikeProblemReport(message: string): boolean {
  return EQUIPMENT_PROBLEM_RE.test(message) || LOCKOUT_RE.test(message);
}
