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

const WIZARD_TREES: Record<string, InternalWizardTree> = {
  heating_boiler: {
    id: "heating_boiler",
    title: {
      en: "HEATING CHECK",
      de: "HEATING CHECK",
    },
    intro: {
      en: "I can help troubleshoot your heating and hot water using our property manual. Please select what you see on the heating system.",
      de: "Ich helfe Ihnen gern bei Heizung und Warmwasser anhand unseres Haus-Handbuchs. Bitte wählen Sie aus, was Sie an der Anlage sehen.",
    },
    introSources: [
      "Gastherme Vaillant ecoTEC: reset and error codes",
      "Lindenhof: heating and hot water",
    ],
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
              en: "Low water pressure indicator",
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
            id: "central_heating",
            label: {
              en: "Central heating (no boiler in flat)",
              de: "Zentralheizung (keine Therme in der Wohnung)",
            },
            hint: {
              en: "Front building flats 11 and 21",
              de: "Vorderhaus Wohnungen 11 und 21",
            },
          },
        ],
      },
      reset_tried: {
        id: "reset_tried",
        question: {
          en: "Have you tried pressing the round reset button (flame symbol) for about 3 seconds and waiting 2 minutes?",
          de: "Haben Sie die runde Reset-Taste (Flammensymbol) bereits etwa 3 Sekunden gedrückt und 2 Minuten gewartet?",
        },
        options: [
          {
            id: "not_tried",
            label: { en: "Not yet", de: "Noch nicht" },
            hint: {
              en: "Show exact reset steps",
              de: "Genaue Reset-Schritte anzeigen",
            },
          },
          {
            id: "tried_failed",
            label: {
              en: "Yes, it did not work or came back",
              de: "Ja, hat nicht geholfen oder Fehler kam zurück",
            },
            hint: {
              en: "Escalate to technician",
              de: "An Techniker eskalieren",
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
      en: "Let us get you inside right away. Tell me which door is not opening so I can share the exact access steps.",
      de: "Wir sorgen dafür, dass Sie schnell hineinkommen. Bitte wählen Sie aus, welche Tür sich nicht öffnen lässt.",
    },
    introSources: ["HOW_WE_WORK 6", "Studio 11: door and keypad"],
    initialStepId: "which_door",
    totalSteps: 3,
    steps: {
      which_door: {
        id: "which_door",
        question: {
          en: "Which door will not open?",
          de: "Welche Tür lässt sich nicht öffnen?",
        },
        options: [
          {
            id: "apartment_door",
            label: { en: "Apartment door", de: "Wohnungstür" },
            hint: {
              en: "Smart lock with keypad",
              de: "Smart Lock mit Tastenfeld",
            },
          },
          {
            id: "courtyard_gate",
            label: { en: "Courtyard gate", de: "Hoftor" },
            hint: {
              en: "Wooden gate next to the bakery",
              de: "Holztor neben der Bäckerei",
            },
          },
          {
            id: "building_entrance",
            label: { en: "Building entrance door", de: "Hauseingangstür" },
            hint: {
              en: "Siedle keypad next to the bells",
              de: "Siedle-Tastenfeld neben den Klingeln",
            },
          },
        ],
      },
      keypad_state: {
        id: "keypad_state",
        question: {
          en: "What does the keypad do when you enter your code?",
          de: "Was macht das Tastenfeld, wenn Sie Ihren Code eingeben?",
        },
        options: [
          {
            id: "red_blink_3x",
            label: { en: "Blinks red 3 times", de: "Blinkt 3 Mal rot" },
            hint: {
              en: "Lock not reached or low battery",
              de: "Schloss nicht erreichbar oder Batterie schwach",
            },
          },
          {
            id: "no_light",
            label: { en: "No light or no reaction", de: "Kein Licht oder keine Reaktion" },
          },
          {
            id: "code_rejected",
            label: { en: "Code does not unlock", de: "Code öffnet nicht" },
          },
        ],
      },
      inside_now: {
        id: "inside_now",
        question: {
          en: "Were you able to get inside the apartment using your backup key?",
          de: "Konnten Sie mit dem Ersatzschlüssel in die Wohnung gelangen?",
        },
        options: [
          {
            id: "yes_inside",
            label: { en: "Yes, I am inside", de: "Ja, ich bin drin" },
          },
          {
            id: "still_locked_out",
            label: { en: "Still locked out", de: "Noch ausgesperrt" },
            hint: {
              en: "Escalate to Property Management on call",
              de: "Notdienst Property Management einschalten",
            },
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
      en: "I can walk through our Wi-Fi troubleshooting steps with you. What issue are you seeing?",
      de: "Ich gehe gern unsere WLAN-Prüfschritte mit Ihnen durch. Welches Problem tritt auf?",
    },
    introSources: ["HOW_WE_WORK 8", "Kanalblick 1.2 internet"],
    initialStepId: "wifi_issue",
    totalSteps: 3,
    steps: {
      wifi_issue: {
        id: "wifi_issue",
        question: {
          en: "Which Wi-Fi issue are you experiencing?",
          de: "Welches WLAN-Problem haben Sie?",
        },
        options: [
          {
            id: "need_credentials",
            label: { en: "Need Wi-Fi name and password", de: "WLAN-Name und Passwort benötigt" },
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
          en: "Have you restarted the router (unplug the black cable at the back, wait 30 seconds, plug in again, wait about 5 minutes for white lights)?",
          de: "Haben Sie den Router bereits neu gestartet (schwarzes Kabel hinten abziehen, 30 Sekunden warten, wieder einstecken, ca. 5 Minuten bis die Lichter weiß sind)?",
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
          de: "Arbeiten Sie aus der Wohnung oder bleiben Sie 3 oder mehr Nächte?",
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
      en: "I will help prioritize this immediately using our emergency procedure. First, please confirm safety.",
      de: "Ich priorisiere das sofort nach unserem Notfall-Ablauf. Bitte bestätigen Sie zuerst die Sicherheit.",
    },
    introSources: ["HOW_WE_WORK 11", "Hofgarten: smoke detectors"],
    initialStepId: "immediate_danger",
    totalSteps: 2,
    steps: {
      immediate_danger: {
        id: "immediate_danger",
        question: {
          en: "Is anyone in immediate danger right now?",
          de: "Besteht im Moment akute Gefahr für Personen?",
        },
        options: [
          {
            id: "yes_danger",
            label: { en: "Yes, immediate danger", de: "Ja, akute Gefahr" },
            hint: {
              en: "Call emergency services first",
              de: "Zuerst Notruf wählen",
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
              en: "Smoke detector short beep every 40 seconds",
              de: "Rauchmelder piept alle 40 Sekunden kurz",
            },
          },
          {
            id: "whole_building",
            label: {
              en: "Whole building (ceiling leak, lift, house door, neighbours)",
              de: "Ganzes Gebäude (Wasser von der Decke, Lift, Haustür, Nachbarn)",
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
      en: "I can explain how Arbio handles stay requests and what our team checks next. Choose the request type below.",
      de: "Ich erkläre gern, wie Arbio Aufenthaltsanfragen bearbeitet und was unser Team als Nächstes prüft. Bitte wählen Sie Ihr Anliegen.",
    },
    introSources: ["HOW_WE_WORK 1", "HOW_WE_WORK 2", "HOW_WE_WORK 3", "HOW_WE_WORK 4", "HOW_WE_WORK 5"],
    initialStepId: "request_type",
    totalSteps: 1,
    steps: {
      request_type: {
        id: "request_type",
        question: {
          en: "Which stay request do you need help with?",
          de: "Bei welcher Anfrage rund um den Aufenthalt kann ich helfen?",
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
            label: { en: "Parking space or garage", de: "Parkplatz oder Garage" },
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
    };
  }

  // 3. Smart Lock / Door Access
  if (
    /(locked out|ausgesperrt|smart lock|keypad|tastenfeld|türschloss|tuerschloss|\bschloss\b|door won't open|door does not open|cannot get in|can't get in|tür geht nicht auf|tuer geht nicht auf|komme nicht rein|red light|blinks.{0,12}red|blinkt.{0,12}rot|keybox|schlüsselbox|gate code|hoftor)/i.test(
      lower
    )
  ) {
    const tree = WIZARD_TREES.smart_lock_access;
    return {
      introReply: t(tree.intro, lang),
      sources: tree.introSources,
      wizard: buildStepPayload(tree, tree.initialStepId, 0, {}, lang),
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
    };
  }

  return null;
}

export function advanceWizard(
  input: WizardAnswerInput,
  context?: { unitId?: string; unitName?: string }
): WizardAdvanceResult {
  const tree = WIZARD_TREES[input.wizardId];
  const lang = input.language;
  const unitHint = `${context?.unitId ?? ""} ${context?.unitName ?? ""}`.toLowerCase();
  const isKanalblickUnit =
    unitHint.includes("kanalblick") ||
    unitHint.includes("unt-01c572fed84c") ||
    unitHint.includes("unt-467bd4d4d64f");
  const isLindenhofStudio11 =
    unitHint.includes("studio 11") || unitHint.includes("unt-04d1cfc2733a");

  if (!tree) {
    return {
      reply:
        lang === "de"
          ? "Ich habe dieses Anliegen an mein Team weitergegeben. Wir melden uns in Kürze."
          : "I have passed this on to my colleagues, they will get back to you shortly.",
      sources: ["What the automatic replies answer"],
      handover: true,
      wizard: null,
      wizardCompletedSummary: null,
    };
  }

  const step = tree.steps[input.stepId];
  const validOption = step?.options.some((opt) => opt.id === input.optionId);
  if (!step || !validOption) {
    return {
      reply:
        lang === "de"
          ? "Ich habe dieses Anliegen an mein Team weitergegeben. Wir melden uns in Kürze."
          : "I have passed this on to my colleagues, they will get back to you shortly.",
      sources: ["What the automatic replies answer"],
      handover: true,
      wizard: null,
      wizardCompletedSummary: null,
    };
  }

  const nextAnswers: Record<string, string> = {
    ...input.answers,
    [input.stepId]: input.optionId,
  };

  // --- 1. Heating / Boiler ---
  if (tree.id === "heating_boiler") {
    if (input.stepId === "display_state") {
      if (input.optionId === "f28_f29") {
        return {
          reply:
            lang === "de"
              ? "F.28 bedeutet keine Zündung und F.29 bedeutet, dass die Flamme im Betrieb ausgegangen ist. Bitte bestätigen Sie den nächsten Schritt."
              : "F.28 means no ignition and F.29 means the flame went out while running. Please confirm the next step.",
          sources: ["Gastherme Vaillant ecoTEC: reset and error codes"],
          handover: false,
          wizard: buildStepPayload(tree, "reset_tried", 1, nextAnswers, lang),
          wizardCompletedSummary: null,
        };
      }

      if (input.optionId === "f22_f75") {
        return {
          reply:
            lang === "de"
              ? "F.22 oder F.75 bedeutet, dass der Wasserdruck zu niedrig ist (Normalbereich 1,0 bis 2,0 bar). Bitte füllen Sie das Wasser nicht selbst nach. Ich habe den Fall für unseren Techniker beziehungsweise Property Management zur Prüfung vorgemerkt."
              : "F.22 or F.75 means water pressure is too low (normal range is 1.0 to 2.0 bar). Please do not refill the boiler yourself. I have escalated this to our technician and Property Management team.",
          sources: [
            "Gastherme Vaillant ecoTEC: reset and error codes",
            "HOW_WE_WORK 7.2",
          ],
          handover: true,
          wizard: null,
          wizardCompletedSummary: buildSummary(tree, nextAnswers, lang),
        };
      }

      if (input.optionId === "no_display") {
        return {
          reply:
            lang === "de"
              ? "Wenn das Display komplett dunkel ist, prüfen Sie bitte die Sicherung mit der Beschriftung \"Therme\" im Sicherungskasten. Falls die Anzeige danach weiter aus bleibt, geben Sie uns bitte kurz Bescheid, damit wir einen Techniker beauftragen."
              : "When there is no display at all, please check the fuse labelled \"Therme\" in the fuse box. If the display stays dark after checking the fuse, let us know and we will arrange a technician.",
          sources: [
            "Gastherme Vaillant ecoTEC: reset and error codes",
            "HOW_WE_WORK 7.1",
          ],
          handover: false,
          wizard: null,
          wizardCompletedSummary: buildSummary(tree, nextAnswers, lang),
        };
      }

      // central_heating
      return {
        reply:
          lang === "de"
            ? "Im Vorderhaus (Wohnungen 11 und 21) laufen Zentralheizung und Warmwasser über HV Brandl. Durch die langen Leitungen dauert es etwa 1 Minute, bis das Wasser warm wird. Wenn Heizkörper und Warmwasser weiterhin kalt bleiben, eskalieren wir an die Wochenend-Notfallnummer von HV Brandl (030 23125 299)."
            : "In the front building (flats 11 and 21), central heating and hot water are run by HV Brandl. Because the pipes are long, please let the water run for about 1 minute. If radiators and hot water remain cold, we escalate to the HV Brandl weekend emergency line (030 23125 299).",
        sources: ["Lindenhof: heating and hot water", "HOW_WE_WORK 11.2"],
        handover: true,
        wizard: null,
        wizardCompletedSummary: buildSummary(tree, nextAnswers, lang),
      };
    }

    if (input.stepId === "reset_tried") {
      if (input.optionId === "not_tried") {
        return {
          reply:
            lang === "de"
              ? "Bitte drücken Sie die runde Reset-Taste mit dem Flammensymbol etwa 3 Sekunden lang und warten Sie 2 Minuten. Wenn die Therme wieder anläuft, ist alles in Ordnung. Kommt F.28 oder F.29 innerhalb einer Stunde zurück, melden Sie sich bitte direkt bei uns für den Techniker."
              : "Please press the round reset button with the flame symbol for about 3 seconds and wait 2 minutes. If it starts again, you are all set. If F.28 or F.29 returns within the hour, reply here and we will dispatch a technician.",
          sources: [
            "Gastherme Vaillant ecoTEC: reset and error codes",
            "HOW_WE_WORK 7.1",
          ],
          handover: false,
          wizard: null,
          wizardCompletedSummary: buildSummary(tree, nextAnswers, lang),
        };
      }

      return {
        reply:
          lang === "de"
            ? "Vielen Dank für die Rückmeldung. Da der Reset nicht geholfen hat, übergebe ich den Fall sofort an unser Team für den Techniker (Haustechnik Kowalczyk). Unsere Kollegen melden sich in Kürze bei Ihnen."
            : "Thank you for trying the reset. Because the fault returned, I have passed this on to our team to dispatch the technician (Haustechnik Kowalczyk). My colleagues will get back to you shortly.",
        sources: [
          "Gastherme Vaillant ecoTEC: reset and error codes",
          "Lindenhof: heating and hot water",
          "HOW_WE_WORK 7.2",
        ],
        handover: true,
        wizard: null,
        wizardCompletedSummary: buildSummary(tree, nextAnswers, lang),
      };
    }
  }

  // --- 2. Smart Lock / Door Access ---
  if (tree.id === "smart_lock_access") {
    if (input.stepId === "which_door") {
      if (input.optionId === "courtyard_gate") {
        return {
          reply:
            lang === "de"
              ? "Das Hoftor ist das große Holztor neben der Bäckerei. Das Tastenfeld sitzt links und nutzt denselben persönlichen Code wie Ihre Wohnung. Falls es weiterhin nicht öffnet, teilen Sie mir bitte mit, was das Tastenfeld anzeigt."
              : "The courtyard gate is the large wooden gate next to the bakery. The keypad is on the left and uses the same personal code as your apartment. If it still does not open, tell me what the keypad shows.",
          sources: ["Lindenhof house manual", "HOW_WE_WORK 6.1"],
          handover: false,
          wizard: null,
          wizardCompletedSummary: buildSummary(tree, nextAnswers, lang),
        };
      }

      return {
        reply: isKanalblickUnit
          ? lang === "de"
            ? "Prüfen wir das Verhalten des Tastenfelds. Hinweis für Kanalblick: Der Haustür-Code (Siedle neben den Klingeln) für November 2026 lautet 4471#."
            : "Let us check the keypad response. Note for Kanalblick: the building door Siedle keypad code for November 2026 is 4471#."
          : lang === "de"
            ? "Prüfen wir das Verhalten des Tastenfelds an Ihrer Wohnungstür."
            : "Let us check the keypad response on your apartment door.",
        sources: isKanalblickUnit
          ? ["Kanalblick: building door code", "HOW_WE_WORK 6.1"]
          : ["HOW_WE_WORK 6.1"],
        handover: false,
        wizard: buildStepPayload(tree, "keypad_state", 1, nextAnswers, lang),
        wizardCompletedSummary: null,
      };
    }

    if (input.stepId === "keypad_state") {
      if (input.optionId === "red_blink_3x") {
        if (isLindenhofStudio11) {
          return {
            reply:
              lang === "de"
                ? "Dreimal rotes Blinken bedeutet meist, dass das Schloss nicht erreicht wird oder die Batterie im Schloss (4x AA innen am Schloss) schwach ist. Bitte nutzen Sie die Ersatzschlüssel-Box im Fahrradraum (Innenhof links; für Studio 11 Code 1937)."
                : "Blinking red 3 times usually means the lock cannot be reached or the lock battery (4x AA inside the lock) is low. Please use the backup keybox in the bike room (courtyard, left side; Studio 11 code 1937).",
            sources: [
              "Studio 11: door and keypad",
              "Lindenhof house manual",
              "HOW_WE_WORK 6.2",
            ],
            handover: false,
            wizard: buildStepPayload(tree, "inside_now", 2, nextAnswers, lang),
            wizardCompletedSummary: null,
          };
        }
        return {
          reply:
            lang === "de"
              ? "Dreimal rotes Blinken bedeutet meist, dass das Schloss nicht erreicht wird oder die Batterie schwach ist. Ich prüfe den hinterlegten Ersatzschlüssel für Ihre Wohnung und bestätige gleich, ob Sie in der Wohnung sind."
              : "Blinking red 3 times usually means the lock cannot be reached or the battery is low. Please check your check-in message for any backup keybox details and confirm below whether you are inside so we can assist immediately.",
          sources: ["HOW_WE_WORK 6.2"],
          handover: false,
          wizard: buildStepPayload(tree, "inside_now", 2, nextAnswers, lang),
          wizardCompletedSummary: null,
        };
      }

      if (isLindenhofStudio11) {
        return {
          reply:
            lang === "de"
              ? "Bitte nutzen Sie den Ersatzschlüssel aus der Schlüsselbox im Fahrradraum (Innenhof links; für Studio 11 Code 1937) und bestätigen Sie, ob Sie in der Wohnung sind."
              : "Please use the backup key from the keybox in the bike room (courtyard, left side; Studio 11 code 1937) and confirm whether you are inside.",
          sources: ["HOW_WE_WORK 6.2", "Studio 11: door and keypad"],
          handover: false,
          wizard: buildStepPayload(tree, "inside_now", 2, nextAnswers, lang),
          wizardCompletedSummary: null,
        };
      }

      return {
        reply:
          lang === "de"
            ? "Bitte prüfen Sie Ihre Check-in-Hinweise zum Ersatzschlüssel und bestätigen Sie kurz, ob Sie in der Wohnung sind, damit wir bei Bedarf sofort den Bereitschaftsdienst schicken."
            : "Please check your check-in instructions for backup key access and confirm whether you are inside so we can dispatch on-call support immediately if needed.",
        sources: ["HOW_WE_WORK 6.2"],
        handover: false,
        wizard: buildStepPayload(tree, "inside_now", 2, nextAnswers, lang),
        wizardCompletedSummary: null,
      };
    }

    if (input.stepId === "inside_now") {
      if (input.optionId === "yes_inside") {
        return {
          reply:
            lang === "de"
              ? "Gut, dass Sie in der Wohnung sind. Wir lassen einen offenen Auftrag für die Schlüsselrückgabe und die Batterieprüfung bestehen; unser Reinigungspartner prüft den Schlüssel beim nächsten Termin."
              : "Glad you are inside. We will keep an open job for the backup key and lock battery check; our cleaning partner verifies the key at the next cleaning.",
          sources: ["HOW_WE_WORK 6.3", "Studio 11: door and keypad"],
          handover: false,
          wizard: null,
          wizardCompletedSummary: buildSummary(tree, nextAnswers, lang),
        };
      }

      return {
        reply:
          lang === "de"
            ? "Ich eskaliere sofort an Property Management im Bereitschaftsdienst für Schlüsseldienst oder einen Wohnungswechsel. Falls ein Wechsel nötig ist, bieten wir eine Ersatzwohnung an; sollten Sie diese ablehnen, erhalten Sie eine volle Rückerstattung."
            : "I am escalating immediately to Property Management on call for a locksmith or a move to another flat. A replacement flat will be offered; if you decline, you receive a full refund.",
        sources: ["HOW_WE_WORK 6.4"],
        handover: true,
        wizard: null,
        wizardCompletedSummary: buildSummary(tree, nextAnswers, lang),
      };
    }
  }

  // --- 3. Wi-Fi / Internet ---
  if (tree.id === "wifi_internet") {
    const isKanalblick12 =
      unitHint.includes("work and stay") ||
      unitHint.includes("kanalblick 1.2") ||
      unitHint.includes("unt-467bd4d4d64f");

    if (input.stepId === "wifi_issue") {
      if (input.optionId === "need_credentials") {
        if (isKanalblick12) {
          return {
            reply:
              lang === "de"
                ? "Für Kanalblick Work and Stay lautet das aktuelle WLAN \"KB12-5G\" (FRITZBox 5590 Fiber im Flurschrank, oberstes Fach). Die Zugangsdaten stehen auch auf der Rückseite der FRITZBox und in Ihrer Check-in-Nachricht."
                : "For Kanalblick Work and Stay, the active Wi-Fi network is \"KB12-5G\" (FRITZBox 5590 Fiber on the top shelf of the hallway cupboard). The password is on the router label and in your check-in message.",
            sources: ["cleaning_and_repairs #31906841", "HOW_WE_WORK 8.1"],
            handover: false,
            wizard: null,
            wizardCompletedSummary: buildSummary(tree, nextAnswers, lang),
          };
        }
        if (isLindenhofStudio11) {
          return {
            reply:
              lang === "de"
                ? "Für Lindenhof Studio 11 lautet das WLAN \"Lindenhof-11\" mit dem Passwort \"Kastanie-2203\" (Router im Regal neben dem TV)."
                : "For Lindenhof Studio 11, the Wi-Fi network is \"Lindenhof-11\" with password \"Kastanie-2203\" (router on the shelf next to the TV).",
            sources: ["HOW_WE_WORK 8.1"],
            handover: false,
            wizard: null,
            wizardCompletedSummary: buildSummary(tree, nextAnswers, lang),
          };
        }
        return {
          reply:
            lang === "de"
              ? "Ihre persönlichen WLAN-Zugangsdaten stehen in Ihrer Check-in-Nachricht sowie direkt auf dem Etikett an Ihrem Apartment-Router. Falls Sie sie nicht finden, übergebe ich kurz an Guest Communication zum erneuten Zusenden."
              : "Your apartment Wi-Fi network and password are listed in your check-in message and on the label of your in-apartment router. If you cannot find them, Guest Communication will resend your credentials shortly.",
          sources: ["HOW_WE_WORK 8.1"],
          handover: true,
          wizard: null,
          wizardCompletedSummary: buildSummary(tree, nextAnswers, lang),
        };
      }

      return {
        reply:
          lang === "de"
            ? "Prüfen wir als Nächstes den Router-Neustart."
            : "Let us check whether the router has been restarted.",
        sources: ["HOW_WE_WORK 8.2"],
        handover: false,
        wizard: buildStepPayload(tree, "router_restarted", 1, nextAnswers, lang),
        wizardCompletedSummary: null,
      };
    }

    if (input.stepId === "router_restarted") {
      if (input.optionId === "not_yet") {
        return {
          reply:
            lang === "de"
              ? isKanalblick12
                ? "Bitte trennen Sie das Stromkabel an der FRITZBox 5590 Fiber (Flurschrank, oberstes Fach) für 30 Sekunden vom Strom und stecken Sie es wieder ein. Nach etwa 3 bis 5 Minuten sollte das WLAN \"KB12-5G\" wieder verbunden sein."
                : "Bitte ziehen Sie das Stromkabel an der Rückseite Ihres Apartment-Routers für 30 Sekunden ab und stecken Sie es wieder ein. Nach etwa 3 bis 5 Minuten sollte die Internet-LED wieder stabil leuchten."
              : isKanalblick12
                ? "Please unplug the power cable on the FRITZBox 5590 Fiber (hallway cupboard, top shelf) for 30 seconds and plug it back in. Wait 3 to 5 minutes until \"KB12-5G\" reconnects."
                : "Please unplug the power cable at the back of your apartment router for 30 seconds and plug it back in. Wait about 3 to 5 minutes until the internet light stabilizes.",
          sources: isKanalblick12
            ? ["cleaning_and_repairs #31906841", "HOW_WE_WORK 8.2"]
            : ["HOW_WE_WORK 8.2"],
          handover: false,
          wizard: null,
          wizardCompletedSummary: buildSummary(tree, nextAnswers, lang),
        };
      }

      return {
        reply:
          lang === "de"
            ? "Verstanden. Noch eine kurze Frage zur Priorisierung für unser Team."
            : "Understood. One quick question so our team can prioritize your case.",
        sources: ["HOW_WE_WORK 8"],
        handover: false,
        wizard: buildStepPayload(tree, "urgency_stay", 2, nextAnswers, lang),
        wizardCompletedSummary: null,
      };
    }

    if (input.stepId === "urgency_stay") {
      const isUrgent = input.optionId === "urgent_work_3plus";
      return {
        reply:
          lang === "de"
            ? isUrgent
              ? "Ich übergebe Ihren Fall mit erhöhter Priorität an Guest Communication. Wo möglich teilen wir vorübergehend das WLAN einer Nachbarwohnung und melden die Störung dem lokalen Reparaturteam (Behebung in der Regel am nächsten Werktag, am Wochenende ab Montag)."
              : "Ich habe die Störung an Guest Communication und das lokale Reparaturteam weitergegeben. Wo möglich teilen wir vorübergehend das WLAN einer Nachbarwohnung; die Behebung erfolgt in der Regel am nächsten Werktag."
            : isUrgent
              ? "I have escalated your case with higher priority to Guest Communication. Where possible, we will share the Wi-Fi of a neighbouring flat and report the outage to the local repair team (repairs are typically next working day, or Monday on weekends)."
              : "I have passed this to Guest Communication and the local repair team. Where possible, we can share the Wi-Fi of a neighbouring flat while the repair job is scheduled for the next working day.",
        sources: ["HOW_WE_WORK 8.3", "HOW_WE_WORK 8.4"],
        handover: true,
        wizard: null,
        wizardCompletedSummary: buildSummary(tree, nextAnswers, lang),
      };
    }
  }

  // --- 4. Building Emergency & Smoke Detector ---
  if (tree.id === "building_emergency") {
    if (input.stepId === "immediate_danger") {
      if (input.optionId === "yes_danger") {
        return {
          reply:
            lang === "de"
              ? "Bitte rufen Sie sofort den örtlichen Notruf an und bringen Sie sich in Sicherheit. Ich eskaliere diesen Fall umgehend an die Leitung Property Management im Dienst."
              : "Please call emergency services immediately and move to a safe place. I am escalating this immediately to the Property Management lead on duty.",
          sources: ["HOW_WE_WORK 11.1"],
          handover: true,
          wizard: null,
          wizardCompletedSummary: buildSummary(tree, nextAnswers, lang),
        };
      }

      return {
        reply:
          lang === "de"
            ? "Danke für die Rückmeldung. Bitte wählen Sie aus, was genau betroffen ist."
            : "Thank you for confirming. Please select what is affected.",
        sources: ["HOW_WE_WORK 11.2"],
        handover: false,
        wizard: buildStepPayload(tree, "issue_scope", 1, nextAnswers, lang),
        wizardCompletedSummary: null,
      };
    }

    if (input.stepId === "issue_scope") {
      if (input.optionId === "smoke_detector_beep") {
        return {
          reply:
            lang === "de"
              ? "Ein kurzer Piepton alle 40 Sekunden bei den Ei-Electronics-Rauchmeldern (10-Jahres-Batterie, nicht wechselbar) zeigt Lebensdauerende oder eine Störung an. Sie dürfen den Melder vorsichtig von der Deckenhalterung abdrehen, damit das Piepen aufhört. Unser Team organisiert den Austausch, da der Melder gesetzlich wieder angebracht werden muss."
              : "A short beep every 40 seconds on the Ei Electronics smoke detectors (sealed 10-year battery, not replaceable) signals end of life or a fault. You may twist the detector off the ceiling mount to stop the beep. Our team will arrange a replacement, as the detector must be reinstalled by law.",
          sources: ["Hofgarten: smoke detectors"],
          handover: true,
          wizard: null,
          wizardCompletedSummary: buildSummary(tree, nextAnswers, lang),
        };
      }

      if (input.optionId === "whole_building") {
        return {
          reply:
            lang === "de"
              ? "Bei einem Gebäude-Notfall eröffnet Guest Communication sofort einen Fall, kontaktiert die Notfallnummer der Hausverwaltung und hält Sie mindestens alle 30 Minuten auf dem Laufenden. Hinweis: Bei Ausfall der Gebäudeheizung in der Nacht ist meist erst am Morgen mit einer Behebung zu rechnen."
              : "For a whole-building emergency, Guest Communication opens a case immediately, calls the building management emergency line, and updates you at least every 30 minutes. Note that if whole-building heating fails at night, a fix is typically not available before morning.",
          sources: ["HOW_WE_WORK 11.3", "HOW_WE_WORK 11.4"],
          handover: true,
          wizard: null,
          wizardCompletedSummary: buildSummary(tree, nextAnswers, lang),
        };
      }

      return {
        reply:
          lang === "de"
            ? "Da nur Ihre Wohnung betroffen ist, behandeln wir das über unseren regulären Reparaturablauf. Bitte beschreiben Sie kurz das Problem oder senden Sie ein Foto, damit wir einen Reparaturauftrag erstellen können."
            : "Because only your apartment is affected, we handle this through our standard repair workflow. Please describe the issue or attach a photo so we can create a repair job.",
        sources: ["HOW_WE_WORK 11.2", "HOW_WE_WORK 7.2"],
        handover: true,
        wizard: null,
        wizardCompletedSummary: buildSummary(tree, nextAnswers, lang),
      };
    }
  }

  // --- 5. Stay Requests ---
  if (tree.id === "stay_requests") {
    if (input.optionId === "late_checkout") {
      return {
        reply:
          lang === "de"
            ? "Guest Communication prüft den Reinigungsplan und fragt vor einer Zusage beim Reinigungspartner nach; Sie erhalten noch am selben Tag eine Antwort. Ein später Check-out bis in den Nachmittag ist nur möglich, wenn am selben Tag keine neuen Gäste anreisen."
            : "Guest Communication checks the cleaning plan and confirms with the cleaning partner before promising a late check-out, and replies the same day. A late check-out into the afternoon is only possible when no new guest arrives that day.",
        sources: ["HOW_WE_WORK 1"],
        handover: true,
        wizard: null,
        wizardCompletedSummary: buildSummary(tree, nextAnswers, lang),
      };
    }

    if (input.optionId === "early_checkin") {
      return {
        reply:
          lang === "de"
            ? "Am Anreisetag erhalten Sie automatisch eine Nachricht, sobald die Abreisereinigung abgeschlossen und keine Reparatur geplant ist (vor 12:00 Uhr: bereit ab 12:00 Uhr; nach 12:00 Uhr: sofort bezugsfertig). Bei einer Anfrage per Nachricht prüft Guest Communication den Reinigungsplan und antwortet am selben Tag."
            : "On your arrival day, once departure cleaning is closed and no repair is planned, you receive an automatic message (before noon: ready from 12:00; after noon: ready now). For message requests, Guest Communication checks the cleaning plan and replies the same day.",
        sources: ["HOW_WE_WORK 2"],
        handover: true,
        wizard: null,
        wizardCompletedSummary: buildSummary(tree, nextAnswers, lang),
      };
    }

    if (input.optionId === "extend_stay") {
      return {
        reply:
          lang === "de"
            ? "Guest Communication prüft die Verfügbarkeit und antwortet noch am selben Tag. Falls die Wohnung frei ist, stellen Sie die Verlängerung am besten direkt über Ihre Buchungsplattform; falls sie belegt ist, bieten wir Alternativen an."
            : "Guest Communication checks availability and replies the same day. If the flat is free, you can request the extension on the platform you booked on; if it is taken, we will offer alternatives.",
        sources: ["HOW_WE_WORK 3"],
        handover: true,
        wizard: null,
        wizardCompletedSummary: buildSummary(tree, nextAnswers, lang),
      };
    }

    if (input.optionId === "parking") {
      return {
        reply:
          lang === "de"
            ? "Guest Communication prüft den Parkplatzkalender. Ist ein Platz frei, reservieren wir ihn mit Ihrer Buchungsnummer und senden einen Zahlungslink (z. B. Kanalblick Garage über Kanalgasse, Stellplatz 17 für Loft 4.1, 15 EUR pro Nacht, Höhenlimit 2,00 m). Die Zufahrtsinfos folgen nach Zahlungseingang."
            : "Guest Communication checks the parking calendar. If a space is free, we hold it with your reservation number and send a payment link (for example, Kanalblick garage entry from Kanalgasse, space 17 for Loft 4.1, 15 EUR per night, height limit 2.00 m). Access details follow once payment arrives.",
        sources: ["HOW_WE_WORK 4", "Kanalblick: garage"],
        handover: true,
        wizard: null,
        wizardCompletedSummary: buildSummary(tree, nextAnswers, lang),
      };
    }

    // baby_cot_item
    return {
      reply:
        lang === "de"
          ? "Für Zusatzartikel wie ein Babybett gibt es keine Selbstbedienung. Guest Communication prüft, ob der Artikel im Gebäude vorhanden ist (z. B. Top 7 im Abstellraum im Flur), und beauftragt den Reinigungspartner mit dem Bereitstellen."
          : "There is no self-service for extra items like a baby cot. Guest Communication checks whether the building has the item (for example, Top 7 keeps a baby cot in the hallway storage room) and schedules the cleaning partner to bring or set it up.",
      sources: ["HOW_WE_WORK 5", "Top 7: dog and baby cot"],
      handover: true,
      wizard: null,
      wizardCompletedSummary: buildSummary(tree, nextAnswers, lang),
    };
  }

  return {
    reply:
      lang === "de"
        ? "Ich habe Ihre Angaben an mein Team weitergegeben. Wir melden uns in Kürze."
        : "I have passed your details on to my colleagues, they will get back to you shortly.",
    sources: ["What the automatic replies answer"],
    handover: true,
    wizard: null,
    wizardCompletedSummary: buildSummary(tree, nextAnswers, lang),
  };
}
