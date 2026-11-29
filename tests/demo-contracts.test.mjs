import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import ts from "typescript";

const ROOT = process.cwd();

function listFilesRecursive(dirPath, extensions = [".ts", ".tsx", ".css"]) {
  if (!fs.existsSync(dirPath)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...listFilesRecursive(full, extensions));
    } else if (extensions.some((ext) => entry.name.endsWith(ext))) {
      results.push(full);
    }
  }
  return results;
}

async function loadTsModule(relativePath) {
  const fullPath = path.join(ROOT, relativePath);
  const source = fs.readFileSync(fullPath, "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const encoded = Buffer.from(outputText, "utf8").toString("base64");
  return import(`data:text/javascript;base64,${encoded}`);
}

test("Contract: zero raw hex color values outside app/tokens.generated.css", () => {
  const targets = [
    ...listFilesRecursive(path.join(ROOT, "app"), [".ts", ".tsx", ".css", ".svg"]),
    ...listFilesRecursive(path.join(ROOT, "components")),
    ...listFilesRecursive(path.join(ROOT, "lib"), [".ts", ".tsx"]),
  ].filter(
    (file) =>
      fs.existsSync(file) &&
      !file.endsWith(path.join("app", "tokens.generated.css"))
  );

  const hexRegex = /#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/g;
  const violations = [];

  for (const file of targets) {
    const content = fs.readFileSync(file, "utf8");
    const matches = (content.match(hexRegex) ?? []).filter(
      (m) => !/^#31\d{6}$/.test(m)
    );
    if (matches.length > 0) {
      violations.push(`${path.relative(ROOT, file)}: ${matches.join(", ")}`);
    }
  }

  assert.deepEqual(
    violations,
    [],
    `Found forbidden raw hex color values:\n${violations.join("\n")}`
  );
});

test("Contract: zero drop-shadow utilities in /demo, /guest, /company, and components files", () => {
  const demoFiles = [
    ...listFilesRecursive(path.join(ROOT, "app")),
    ...listFilesRecursive(path.join(ROOT, "components")),
  ].filter((file) => !file.endsWith(path.join("app", "tokens.generated.css")));

  const shadowRegex = /\b(shadow-|drop-shadow-|box-shadow)\b/g;
  const violations = [];

  for (const file of demoFiles) {
    const content = fs.readFileSync(file, "utf8");
    const matches = content.match(shadowRegex);
    if (matches) {
      violations.push(`${path.relative(ROOT, file)}: ${matches.join(", ")}`);
    }
  }

  assert.deepEqual(
    violations,
    [],
    `Found forbidden drop-shadow usage:\n${violations.join("\n")}`
  );
});

test("Contract: zero emojis and zero exclamation marks in UI chrome strings", () => {
  const demoFiles = [
    ...listFilesRecursive(path.join(ROOT, "app", "demo")),
    ...listFilesRecursive(path.join(ROOT, "app", "guest")),
    ...listFilesRecursive(path.join(ROOT, "app", "company")),
    ...listFilesRecursive(path.join(ROOT, "components")),
  ];

  const emojiRegex = /\p{Extended_Pictographic}/u;
  // Match string literals containing an exclamation mark (stripping JS template ${...} expressions)
  const stringLiteralRegex = /(["'`])(?:\\.|(?!\1)[^\\])*\1/g;

  const violations = [];
  for (const file of demoFiles) {
    const content = fs.readFileSync(file, "utf8");
    if (emojiRegex.test(content)) {
      violations.push(`${path.relative(ROOT, file)}: contains emoji`);
    }
    const literals = content.match(stringLiteralRegex) ?? [];
    for (const lit of literals) {
      const staticText = lit.startsWith("`")
        ? lit.replace(/\$\{[^}]*\}/g, "")
        : lit;
      if (staticText.includes("!")) {
        violations.push(`${path.relative(ROOT, file)}: exclamation mark in ${lit}`);
      }
    }
  }

  assert.deepEqual(
    violations,
    [],
    `Found Arbio tone violations:\n${violations.join("\n")}`
  );
});

test("Contract: .env.example documents placeholders only and zero secrets exist in repo source", () => {
  const envExample = fs.readFileSync(path.join(ROOT, ".env.example"), "utf8");
  assert.match(
    envExample,
    /^GOOGLE_GENERATIVE_AI_API_KEY=your-google-generative-ai-api-key$/m
  );
  assert.match(envExample, /^GRADIUM_API_KEY=your_gradium_api_key_here$/m);
  assert.match(envExample, /^GRADIUM_REGION=/m);

  const secretRegex =
    /(AIza[0-9A-Za-z_-]{35}|sk-[0-9A-Za-z]{20,}|gd_[0-9A-Za-z]{20,})/;
  const scanTargets = [
    path.join(ROOT, ".env.example"),
    ...listFilesRecursive(path.join(ROOT, "app"), [".ts", ".tsx", ".css", ".svg"]),
    ...listFilesRecursive(path.join(ROOT, "components"), [".ts", ".tsx", ".css"]),
    ...listFilesRecursive(path.join(ROOT, "lib"), [".ts", ".tsx"]),
  ].filter((file) => fs.existsSync(file));

  const violations = [];
  for (const file of scanTargets) {
    const content = fs.readFileSync(file, "utf8");
    const match = content.match(secretRegex);
    if (match) {
      violations.push(`${path.relative(ROOT, file)}: matched secret pattern`);
    }
  }

  assert.deepEqual(
    violations,
    [],
    `Found forbidden secret patterns:\n${violations.join("\n")}`
  );
});

test("Contract: zero modifications under data/", () => {
  const status = execSync("git status --short -- data/", {
    cwd: ROOT,
    encoding: "utf8",
  }).trim();
  assert.equal(status, "", `Files under data/ were modified:\n${status}`);
});

test("Wizard engine: triggers and completes grounded EN and DE flows with exact source citations", async () => {
  const wizards = await loadTsModule("lib/demo-wizards.ts");

  // English heating F.28 flow
  assert.equal(wizards.detectLanguage("The heating is off and shows F.28"), "en");
  const enMatch = wizards.matchWizardForMessage(
    "The heating is off and shows F.28"
  );
  assert.ok(enMatch, "Expected heating wizard to trigger for English input");
  assert.equal(enMatch.wizard.wizardId, "heating_boiler");
  assert.equal(enMatch.wizard.stepIndex, 0);

  const step2 = wizards.advanceWizard({
    wizardId: enMatch.wizard.wizardId,
    stepId: enMatch.wizard.stepId,
    optionId: "f28_f29",
    answers: {},
    language: "en",
  });
  assert.ok(step2.wizard, "Expected second step for F.28/F.29");
  assert.equal(step2.wizard.stepId, "reset_tried");

  const finalEn = wizards.advanceWizard({
    wizardId: step2.wizard.wizardId,
    stepId: step2.wizard.stepId,
    optionId: "not_tried",
    answers: step2.wizard.answers,
    language: "en",
  });
  assert.equal(finalEn.wizard, null);
  assert.ok(finalEn.reply.includes("3 seconds"));
  assert.ok(
    finalEn.sources.includes("Gastherme Vaillant ecoTEC: reset and error codes")
  );
  assert.ok(finalEn.wizardCompletedSummary.length === 2);

  // German door access flow
  assert.equal(
    wizards.detectLanguage("Hallo, die Tür geht nicht auf und das Tastenfeld blinkt rot"),
    "de"
  );
  const deMatch = wizards.matchWizardForMessage(
    "Hallo, die Tür geht nicht auf und das Tastenfeld blinkt rot"
  );
  assert.ok(deMatch, "Expected smart lock wizard to trigger for German input");
  assert.equal(deMatch.wizard.wizardId, "smart_lock_access");
  assert.equal(deMatch.wizard.language, "de");

  const deStep2 = wizards.advanceWizard(
    {
      wizardId: "smart_lock_access",
      stepId: "which_door",
      optionId: "apartment_door",
      answers: {},
      language: "de",
    },
    { unitName: "Lindenhof Studio 11" }
  );
  assert.equal(deStep2.wizard.stepId, "keypad_state");
  assert.ok(!deStep2.reply.includes("4471#"), "Lindenhof must not receive Kanalblick Siedle PIN");

  const deStep3 = wizards.advanceWizard(
    {
      wizardId: "smart_lock_access",
      stepId: "keypad_state",
      optionId: "red_blink_3x",
      answers: deStep2.wizard.answers,
      language: "de",
    },
    // A client-supplied unit context is ignored: the answer is the same.
    { unitName: "Lindenhof Studio 11" }
  );
  // The unverified /demo guest never receives a code: the flow ends in a
  // handover to the team (HOW_WE_WORK 6.1 / 6.2) instead.
  assert.ok(!deStep3.reply.includes("1937"));
  assert.equal(deStep3.handover, true);
  assert.equal(deStep3.wizard, null);
  assert.ok(deStep3.sources.includes("HOW_WE_WORK 6.1"));
  assert.ok(deStep3.sources.includes("HOW_WE_WORK 6.2"));
  assert.ok(!deStep3.sources.includes("Studio 11: door and keypad"));

  // Cross-unit isolation: whatever unit the client names (here a Vienna
  // Hofgarten unit), no Kanalblick 4471# or Studio 11 1937 code is returned.
  const viennaStep2 = wizards.advanceWizard(
    {
      wizardId: "smart_lock_access",
      stepId: "which_door",
      optionId: "apartment_door",
      answers: {},
      language: "en",
    },
    { unitName: "Hofgarten Family 7" }
  );
  assert.ok(!viennaStep2.reply.includes("4471#"));
  const viennaStep3 = wizards.advanceWizard(
    {
      wizardId: "smart_lock_access",
      stepId: "keypad_state",
      optionId: "red_blink_3x",
      answers: viennaStep2.wizard.answers,
      language: "en",
    },
    { unitName: "Hofgarten Family 7" }
  );
  assert.ok(!viennaStep3.reply.includes("1937"));
  assert.ok(!viennaStep3.reply.includes("4471"));
  assert.equal(viennaStep3.handover, true);
});

test("Wizard engine: English cognates (code/internet/garage) detect EN, German smart lock triggers cleanly, invalid options hand over", async () => {
  const wizards = await loadTsModule("lib/demo-wizards.ts");

  // English prompts containing German cognates must remain English
  assert.equal(
    wizards.detectLanguage("My heating is broken and shows error code F.28"),
    "en"
  );
  assert.equal(
    wizards.detectLanguage("The smart lock blinks red when I enter my code"),
    "en"
  );
  assert.equal(
    wizards.detectLanguage("My internet is not working at all"),
    "en"
  );
  assert.equal(
    wizards.detectLanguage("Is there a garage for parking?"),
    "en"
  );

  // German prompts must remain German
  assert.equal(
    wizards.detectLanguage("Das Türschloss blinkt 3 Mal rot"),
    "de"
  );
  assert.equal(wizards.detectLanguage("Kein Internet in der Wohnung"), "de");
  assert.equal(wizards.detectLanguage("Später Check-out möglich?"), "de");

  // German smart lock trigger with intervening words ("blinkt 3 Mal rot")
  const lockMatch = wizards.matchWizardForMessage(
    "Das Türschloss blinkt 3 Mal rot"
  );
  assert.ok(lockMatch, "Expected smart lock wizard for German Türschloss prompt");
  assert.equal(lockMatch.wizard.wizardId, "smart_lock_access");
  assert.equal(lockMatch.wizard.language, "de");

  // Word-bounded \bschloss\b must NOT false-positive on "geschlossen"
  const sundayMatch = wizards.matchWizardForMessage(
    "Sind Supermärkte am Sonntag geschlossen?"
  );
  assert.equal(sundayMatch, null);

  // Invalid optionId must return clean handover instead of falling through
  const invalidOption = wizards.advanceWizard({
    wizardId: "stay_requests",
    stepId: "request_type",
    optionId: "BOGUS_OPTION_999",
    answers: {},
    language: "en",
  });
  assert.equal(invalidOption.handover, true);
  assert.equal(invalidOption.wizard, null);
  assert.equal(invalidOption.wizardCompletedSummary, null);
  assert.ok(!invalidOption.reply.toLowerCase().includes("baby cot"));

  // Invalid stepId must also return clean handover
  const invalidStep = wizards.advanceWizard({
    wizardId: "heating_boiler",
    stepId: "bogus_step",
    optionId: "f28_f29",
    answers: {},
    language: "de",
  });
  assert.equal(invalidStep.handover, true);
  assert.equal(invalidStep.wizard, null);
  assert.equal(invalidStep.wizardCompletedSummary, null);
});

// ---------------------------------------------------------------------------
// Guest chat safety (/demo is anonymous, unverified and bound to Loft 31)
// ---------------------------------------------------------------------------

function readData(file) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, "data", file), "utf8"));
}

function collectDefaultCodes(node, out) {
  if (Array.isArray(node)) {
    for (const item of node) collectDefaultCodes(item, out);
  } else if (node && typeof node === "object") {
    for (const [key, value] of Object.entries(node)) {
      if (key === "defaultCode" && typeof value === "string" && value.trim()) {
        out.add(value.trim());
      } else {
        collectDefaultCodes(value, out);
      }
    }
  }
}

function collectStringValues(node, out) {
  if (typeof node === "string") out.push(node);
  else if (Array.isArray(node)) node.forEach((item) => collectStringValues(item, out));
  else if (node && typeof node === "object") Object.values(node).forEach((v) => collectStringValues(v, out));
}

/**
 * Every access secret in data/, collected independently of the app code:
 * structured codes and passwords, plus codes written in any string of any
 * data file (notes, knowledge, conversations, emails).
 */
function collectAccessSecretsFromData() {
  const secrets = new Set();
  for (const c of readData("smart_locks.json").accessCodes ?? []) {
    if (c.code) secrets.add(String(c.code).trim());
  }
  for (const u of readData("units.json")) {
    const pw = u.profile?.wifiDetails?.password;
    if (pw) secrets.add(pw.trim());
  }
  const keywordLine = /(code|passwort|password|\bpin\b|key ?box|keybox|schlüsselbox|wlan|wi-?fi)/i;
  for (const file of fs.readdirSync(path.join(ROOT, "data"))) {
    if (!file.endsWith(".json")) continue;
    const parsed = readData(file);
    collectDefaultCodes(parsed, secrets);
    const strings = [];
    collectStringValues(parsed, strings);
    for (const text of strings) {
      for (const line of text.split("\n")) {
        if (!keywordLine.test(line)) continue;
        for (const m of line.matchAll(/(?<![\d.])(\d{4,})(#?)(?!\d|\.\d)/g)) {
          if (/^20\d\d$/.test(m[1]) && !m[2]) continue;
          secrets.add(m[1]);
        }
      }
    }
  }
  return [...secrets].filter((s) => s.length >= 4);
}

/**
 * Separator tolerant like the route guard ("4 4 7 1" and "44-71" count) for
 * guest-facing strings. `strict` matches the exact digits only, for scanning
 * source code, where SVG coordinates such as "12 12" are not secrets.
 */
function containsSecret(text, secret, { strict = false } = {}) {
  const digits = secret.replace(/#$/, "");
  if (strict && /^\d+$/.test(digits)) {
    return new RegExp(`(?<!\\d)${digits}(?!\\d)`).test(text);
  }
  if (/^\d+$/.test(digits)) {
    const body = digits.split("").join("[\\s\\u00a0_\\u2013-]?");
    return new RegExp(`(?<!\\d)${body}(?!\\d)`).test(text);
  }
  return text.toLowerCase().includes(secret.toLowerCase());
}

/** Walks every reachable wizard path in both languages and returns all guest-facing strings. */
async function collectAllWizardStrings() {
  const wizards = await loadTsModule("lib/demo-wizards.ts");
  const triggers = {
    en: ["smoke detector beeping", "heating is broken", "I am locked out", "wifi is down", "late check-out please"],
    de: ["Rauchmelder piept", "Heizung ist kalt", "Ich bin ausgesperrt", "WLAN geht nicht", "Später Check-out bitte"],
  };
  const strings = [];
  const seenWizards = new Set();
  for (const lang of ["en", "de"]) {
    for (const message of triggers[lang]) {
      const match = wizards.matchWizardForMessage(message, lang);
      assert.ok(match, `Expected a wizard for "${message}"`);
      seenWizards.add(match.wizard.wizardId);
      strings.push(match.introReply);
      const queue = [match.wizard];
      while (queue.length > 0) {
        const step = queue.shift();
        strings.push(step.question);
        for (const option of step.options) {
          strings.push(option.label, option.hint ?? "");
          const result = wizards.advanceWizard({
            wizardId: step.wizardId,
            stepId: step.stepId,
            optionId: option.id,
            answers: step.answers,
            language: lang,
          });
          strings.push(result.reply);
          for (const item of result.wizardCompletedSummary ?? []) {
            strings.push(item.question, item.answer);
          }
          if (result.wizard) queue.push(result.wizard);
        }
      }
    }
  }
  assert.equal(seenWizards.size, 5, "Expected all five wizards to be traversed");
  return strings.filter(Boolean);
}

test("Guest safety: no access code, key box code or wifi password from data/ appears in any wizard string", async () => {
  const secrets = collectAccessSecretsFromData();
  assert.ok(secrets.includes("4471"), "Expected the Kanalblick defaultCode in the secret list");
  assert.ok(secrets.includes("1937"), "Expected the Studio 11 key box code in the secret list");
  assert.ok(secrets.includes("8124"), "Expected the upcoming Kanalblick door code in the secret list");
  for (const code of ["2580", "8852", "3307", "25582", "95881", "800033", "081441", "111807"]) {
    assert.ok(secrets.includes(code), `Expected ${code} (notes / conversations) in the secret list`);
  }
  assert.ok(secrets.length > 10, "Expected smart lock access codes in the secret list");

  const strings = await collectAllWizardStrings();
  const violations = [];
  for (const text of strings) {
    for (const secret of secrets) {
      if (containsSecret(text, secret)) violations.push(`${secret} in: ${text}`);
    }
  }
  assert.deepEqual(violations, [], `Access secrets leaked:\n${violations.join("\n")}`);
});

test("Guest safety: no access secret appears as a literal in guest chat sources (wizards, fallback, system prompt)", () => {
  const secrets = collectAccessSecretsFromData();
  const files = [
    "lib/demo-wizards.ts",
    "app/api/demo/chat/route.ts",
    "lib/arbio-system-prompt.ts",
    ...listFilesRecursive(path.join(ROOT, "components", "demo")).map((f) => path.relative(ROOT, f)),
  ];
  const violations = [];
  for (const rel of files) {
    const content = fs.readFileSync(path.join(ROOT, rel), "utf8");
    for (const secret of secrets) {
      if (containsSecret(content, secret, { strict: true })) violations.push(`${rel}: ${secret}`);
    }
  }
  assert.deepEqual(violations, [], `Access secrets hardcoded:\n${violations.join("\n")}`);
});

test("Guest safety: wizard copy has no internal team, staff or vendor names, no other units, and German uses du", async () => {
  const strings = await collectAllWizardStrings();
  const forbidden =
    /(Guest Communication|Property Management|Guest Experience|Central Ops|FinOps|Kowalczyk|Haustechnik|HV Brandl|Sophie|Kanalblick|Studio 11|Hofgarten|Top 7|Loft 4\.1)/;
  const formalGerman = /\b(Sie|Ihnen|Ihr|Ihre|Ihren|Ihrem|Ihrer)\b/;
  const violations = [];
  for (const text of strings) {
    if (forbidden.test(text)) violations.push(`internal/other unit: ${text}`);
    // Capitalised "Sie" mid-sentence is the formal address; sentence-initial
    // "Sie" (they) does not occur in the wizard copy.
    if (formalGerman.test(text)) violations.push(`formal German: ${text}`);
  }
  assert.deepEqual(violations, [], violations.join("\n"));
});

test("Guest safety: wizard sources cite existing HOW_WE_WORK subsections or knowledge titles", async () => {
  const wizards = await loadTsModule("lib/demo-wizards.ts");
  const howWeWork = fs.readFileSync(path.join(ROOT, "HOW_WE_WORK.md"), "utf8");
  const sectionSteps = new Map();
  let current = null;
  for (const line of howWeWork.split("\n")) {
    const heading = line.match(/^## (\d+)\./);
    if (heading) {
      current = heading[1];
      sectionSteps.set(current, new Set());
      continue;
    }
    const stepLine = line.match(/^(\d+)\. /);
    if (current && stepLine) sectionSteps.get(current).add(stepLine[1]);
  }
  const knowledgeTitles = new Set(readData("knowledge.json").map((e) => e.latestRevision.title));

  const sources = new Set();
  const triggers = ["smoke detector", "heating", "locked out", "wifi", "parking"];
  for (const lang of ["en", "de"]) {
    for (const message of triggers) {
      const match = wizards.matchWizardForMessage(message, lang);
      match.sources.forEach((s) => sources.add(s));
      const queue = [match.wizard];
      while (queue.length) {
        const step = queue.shift();
        for (const option of step.options) {
          const r = wizards.advanceWizard({
            wizardId: step.wizardId,
            stepId: step.stepId,
            optionId: option.id,
            answers: step.answers,
            language: lang,
          });
          r.sources.forEach((s) => sources.add(s));
          if (r.wizard) queue.push(r.wizard);
        }
      }
    }
  }

  const invalid = [];
  for (const src of sources) {
    const hww = src.match(/^HOW_WE_WORK (\d+)(?:\.(\d+))?(?: \(What often goes wrong\))?$/);
    if (src.startsWith("HOW_WE_WORK")) {
      if (!hww) invalid.push(`malformed: ${src}`);
      else if (!hww[2] && !src.includes("What often goes wrong")) invalid.push(`section only: ${src}`);
      else if (hww[2] && !sectionSteps.get(hww[1])?.has(hww[2])) invalid.push(`missing step: ${src}`);
      continue;
    }
    if (knowledgeTitles.has(src)) continue;
    // Named data fields of the guest's own unit / property
    if (/^Lindenhof (Loft 31 )?(unit data|check-in step|house rules|access info): /.test(src)) continue;
    invalid.push(`unknown: ${src}`);
  }
  assert.deepEqual(invalid, [], invalid.join("\n"));
});

test("Guest safety: system prompt holds only unit-scoped knowledge, no codes or wifi password", async () => {
  const promptModule = await loadTsModule("lib/arbio-system-prompt.ts");
  const wizards = await loadTsModule("lib/demo-wizards.ts");
  assert.equal(wizards.WIZARD_HANDOVER_EN, promptModule.ARBIO_HANDOVER_EN);
  assert.equal(wizards.WIZARD_HANDOVER_DE, promptModule.ARBIO_HANDOVER_DE);

  const units = readData("units.json");
  const properties = readData("properties.json");
  const unitRecord = units.find((u) => u.resourceId === "unt-a80ad179fd0b");
  const ancestors = properties.filter((p) => unitRecord.pmsId.startsWith(`${p.pmsId}.`));
  const city = ancestors.find((a) => a.layer === "city") ?? null;
  const property = ancestors.find((a) => a.layer === "property") ?? null;
  const building = ancestors.find((a) => a.layer === "building") ?? null;
  const unit = {
    ...unitRecord,
    hierarchy: { city, property, building },
    inherited: {
      cityName: "Berlin",
      propertyName: property.profile.name,
      fullAddress: property.profile.address?.fullAddress ?? "",
      checkOutTime: property.houseRules?.checkOutTime ?? "11:00",
      checkInSteps: [
        ...(property.accessInfo?.checkInSteps ?? []),
        ...(building.accessInfo?.checkInSteps ?? []),
        ...(unitRecord.accessInfo?.checkInSteps ?? []),
      ],
      operationalNotes: [],
    },
  };
  const knowledge = readData("knowledge.json");
  const reservation = readData("reservations.json").find((r) => r.resourceId === "rsv-3eeb36b503f1");

  const prompt = promptModule.buildArbioAutoReplySystemPrompt({
    unit,
    knowledge,
    checkInTime: reservation.checkInTime,
  });

  for (const secret of collectAccessSecretsFromData()) {
    assert.ok(!containsSecret(prompt, secret), `System prompt contains access secret ${secret}`);
  }
  for (const otherUnitTitle of ["Kanalblick: building door code", "Studio 11: door and keypad", "Kanalblick 1.2 internet", "Top 7: dog and baby cot"]) {
    assert.ok(!prompt.includes(otherUnitTitle), `System prompt contains other-unit entry ${otherUnitTitle}`);
  }
  assert.ok(prompt.includes("Gastherme Vaillant ecoTEC: reset and error codes"));
  assert.ok(prompt.includes(`from ${reservation.checkInTime} (reservation checkInTime)`));
  assert.ok(!/Danke für Ihre/.test(prompt), "German few-shots must use du");

  // Redaction helper withholds codes even if an unscoped entry is passed in.
  const redacted = promptModule.redactAccessSecrets(
    knowledge.find((e) => e.latestRevision.title === "Kanalblick: building door code").latestRevision.bodyMarkdown
  );
  assert.ok(!redacted.includes("4471"));
});

test("Guest chat route: no pseudo-source, wizard turns are logged with readable labels, image size is capped", () => {
  const route = fs.readFileSync(path.join(ROOT, "app", "api", "demo", "chat", "route.ts"), "utf8");
  assert.ok(!/\["HOW_WE_WORK"\]/.test(route), "Empty sources must not be replaced with a pseudo-source");
  assert.ok(!/wizardAnswer\.optionId,?\s*\n?\s*hasImage/.test(route), "Option id must not be logged as guest text");
  assert.match(route, /getWizardOptionLabel\(/);
  assert.match(route, /MAX_IMAGE_DATA_URL_CHARS/);
  // The wizard entry branch records the opening turn for /company
  // (recordWithSafety wraps recordTurn, which wraps recordDemoChatTurn with the session id).
  const wizardEntry = route.slice(
    route.indexOf("matchWizardForMessage(trimmedMessage"),
    route.indexOf("// 4. Load grounded repo data")
  );
  assert.ok(wizardEntry.length > 0);
  assert.match(wizardEntry, /recordWithSafety\(/);
  assert.match(route, /recordDemoChatTurn\(\{\s*sessionId: params\.sessionId/);
});

function buildLoft31Unit() {
  const units = readData("units.json");
  const properties = readData("properties.json");
  const unitRecord = units.find((u) => u.resourceId === "unt-a80ad179fd0b");
  const ancestors = properties.filter((p) => unitRecord.pmsId.startsWith(`${p.pmsId}.`));
  const city = ancestors.find((a) => a.layer === "city") ?? null;
  const property = ancestors.find((a) => a.layer === "property") ?? null;
  const building = ancestors.find((a) => a.layer === "building") ?? null;
  return {
    ...unitRecord,
    hierarchy: { city, property, building },
    inherited: {
      cityName: "Berlin",
      propertyName: property.profile.name,
      fullAddress: property.profile.address?.fullAddress ?? "",
      checkOutTime: property.houseRules?.checkOutTime ?? "11:00",
      checkInSteps: [
        ...(property.accessInfo?.checkInSteps ?? []),
        ...(building.accessInfo?.checkInSteps ?? []),
        ...(unitRecord.accessInfo?.checkInSteps ?? []),
      ],
      operationalNotes: [],
    },
  };
}

test("Guest safety: internal names and phone numbers never reach the model, and the output guard catches them", async () => {
  const promptModule = await loadTsModule("lib/arbio-system-prompt.ts");
  const people = readData("people.json");
  const prompt = promptModule.buildArbioAutoReplySystemPrompt({
    unit: buildLoft31Unit(),
    knowledge: readData("knowledge.json"),
    checkInTime: "15:00",
    people,
  });
  for (const forbidden of ["Brandl", "Kowalczyk", "Sophie", "23125", "Haustechnik"]) {
    assert.ok(!prompt.includes(forbidden), `System prompt contains internal detail "${forbidden}"`);
  }
  // The scoped knowledge is still there, with neutral wording.
  assert.ok(prompt.includes("Lindenhof: heating and hot water"));
  assert.ok(prompt.includes("<conversation>"), "Prompt must declare the untrusted conversation delimiters");

  const rules = promptModule.buildInternalNameRules(people);
  const leaks = [
    "Please call HV Brandl at 030 23125 299.",
    "The HV Brandl emergency line is open.",
    "Haustechnik Kowalczyk can come at 16:00.",
    "A technician or Sophie will refill it.",
    "Frau Weiß has to approve the repair.",
    "Property Management is on call.",
    "Call +48 000 987 7347.",
  ];
  for (const text of leaks) {
    assert.ok(promptModule.containsInternalDetail(text, rules), `Guard missed: ${text}`);
  }

  // No false positives on any guest-facing wizard string.
  const strings = await collectAllWizardStrings();
  const falsePositives = strings.filter((text) => promptModule.containsInternalDetail(text, rules));
  assert.deepEqual(falsePositives, [], `Guard would block wizard copy:\n${falsePositives.join("\n")}`);
});

test("Guest safety: secret matcher tolerates separators but not times, prices or longer numbers", async () => {
  const promptModule = await loadTsModule("lib/arbio-system-prompt.ts");
  const [matcher] = promptModule.buildSecretMatchers(["4471#"]);
  for (const hit of ["code 4471", "4 4 7 1", "44-71", "4471#", "4_471"]) {
    assert.ok(matcher.test(hit), `Expected match: ${hit}`);
  }
  for (const miss of ["at 14:47 and 17:14", "44.71 EUR", "144710", "2026", "4,471"]) {
    assert.ok(!matcher.test(miss), `Unexpected match: ${miss}`);
  }
});

test("Guest chat route: output guard checks reply and sources, Gemini sources are filtered, history roles are verified", () => {
  const route = fs.readFileSync(path.join(ROOT, "app", "api", "demo", "chat", "route.ts"), "utf8");
  const guard = route.slice(route.indexOf("function guardReply("), route.indexOf("const HOW_WE_WORK_SOURCE"));
  assert.match(guard, /result\.sources/);
  assert.match(guard, /containsAccessSecret/);
  assert.match(guard, /containsInternalDetail/);
  assert.match(route, /sources: filterModelSources\(object\.sources/);
  assert.match(route, /verifyHistory\(parsed\.data\.messages, sessionId\)/);
  assert.match(route, /people: loadPeople\(\)/);
  assert.match(route, /MAX_IMAGE_DATA_URL_CHARS = 4 \* 1024 \* 1024/);
});

test("Wizard copy: door and wifi steps only say what HOW_WE_WORK 6.1 / 8.2 say; locked out notifies the team at once", async () => {
  const wizards = await loadTsModule("lib/demo-wizards.ts");
  const strings = (await collectAllWizardStrings()).join("\n");
  assert.ok(!/check your booking|prüfen deine Buchung|unplug|Stromkabel|a few minutes|ein paar Minuten/i.test(strings));

  const lock = wizards.matchWizardForMessage("I am locked out", "en");
  assert.equal(lock.handover, true);
  assert.ok(lock.introReply.includes(wizards.WIZARD_HANDOVER_EN));
  const heating = wizards.matchWizardForMessage("heating is broken", "en");
  assert.equal(heating.handover, false);

  const final = wizards.advanceWizard({
    wizardId: "smart_lock_access",
    stepId: "keypad_state",
    optionId: "no_light",
    answers: { which_door: "apartment_door" },
    language: "en",
  });
  assert.ok(final.reply.includes("I do not share codes in this chat"));
  assert.ok(final.reply.includes("opening the door remotely or giving you the code for the backup key"));
});

test("Guest path: no learned memory, no web search, client unitName ignored, extras guarded", () => {
  const guestFiles = [
    "app/api/demo/chat/route.ts",
    "app/api/auto-reply/route.ts",
    "lib/arbio-system-prompt.ts",
    "lib/demo-wizards.ts",
  ];
  for (const rel of guestFiles) {
    const content = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.ok(!/from "@\/lib\/learning-memory"/.test(content), `${rel} must not import learned memory`);
    assert.ok(!/from "@\/lib\/tavily-search"/.test(content), `${rel} must not import web search`);
    assert.ok(!/learnedContext|tavilyContext|bestAutoReply/.test(content), `${rel} must not use learned or web context`);
  }
  const route = fs.readFileSync(path.join(ROOT, "app", "api", "demo", "chat", "route.ts"), "utf8");
  // unitName is parsed for compatibility but never destructured or forwarded.
  assert.ok(!/const \{[^}]*\bunitName\b[^}]*\} = parsed\.data/.test(route));
  assert.match(route, /const unitName = boundUnitName\(sampleUnit\)/);
  assert.match(route, /SAFE_IMAGE_DATA_URL_RE/);
  assert.match(route, /toGuestSafeLiveCase\(/);
  assert.match(route, /guardFollowUpQuestions\(object\.followUpQuestions\)/);
  assert.match(route, /guardHandoverSummary\(object\.handoverSummary\)/);
  assert.match(route, /askHandoverConfirmation: false/);
  assert.ok(!/askHandoverConfirmation: true/.test(route));
  // Session ids: only the client-generated s-<uuid> shape, never a case id.
  const reSrc = /const SESSION_ID_RE =\s*\n?\s*(\/.+\/i?);/.exec(route);
  assert.ok(reSrc, "SESSION_ID_RE must be defined");
  const sessionRe = eval(reSrc[1]);
  assert.ok(sessionRe.test("s-123e4567-e89b-12d3-a456-426614174000"));
  assert.ok(sessionRe.test("s-0123456789abcdef0123456789abcdef"));
  for (const bad of ["CASE-01", "S01", "default-session", "s-abc", "s-123e4567-e89b-12d3-a456-42661417400g"]) {
    assert.ok(!sessionRe.test(bad), `session id ${bad} must be rejected`);
  }
  // No turn is recorded without a session id, and big photos are not stored.
  assert.match(route, /if \(!params\.sessionId\) return \{ liveCase: null, dispatchApproved: false \}/);
  assert.match(route, /MAX_STORED_IMAGE_DATA_URL_CHARS = 1024 \* 1024/);
  assert.ok(!/imageDataUrl: (params\.)?hasImage \? (params\.)?imageDataUrl/.test(route));
});

test("Guest system prompt: confidence rules never override handover and access rules", async () => {
  const promptModule = await loadTsModule("lib/arbio-system-prompt.ts");
  const dataDir = path.join(ROOT, "data");
  const units = JSON.parse(fs.readFileSync(path.join(dataDir, "units.json"), "utf8"));
  const loft = units.find((u) => u.resourceId === "unt-a80ad179fd0b");
  const unit = {
    ...loft,
    hierarchy: {},
    inherited: { fullAddress: "Berlin", checkOutTime: "11:00", propertyName: "Lindenhof", cityName: "Berlin" },
  };
  const prompt = promptModule.buildArbioAutoReplySystemPrompt({ unit, knowledge: [] });
  assert.match(prompt, /rules 1 to 11 always win/);
  assert.match(prompt, /followUpQuestions/);
  assert.ok(!/14:30|17:30|16:00|no extra cost|second heater/i.test(prompt));
  assert.ok(!/LEARNED|Tavily|web search/i.test(prompt.replace(/web search results/gi, "")));
  assert.ok(prompt.includes(promptModule.ARBIO_HANDOVER_DE));
  assert.equal(
    promptModule.ARBIO_HANDOVER_DE,
    "Ich habe das an meine Kolleginnen und Kollegen weitergegeben, sie melden sich in Kürze."
  );
});

test("Interpret citations: repair jobs only when shown, LEARNED never valid", async () => {
  const data = await loadTsModule("lib/data.ts");
  const unit = data.loadUnitWithInheritance();
  const howWeWork = data.loadHowWeWork();
  const base = { howWeWork, knowledgeTitles: [], unit };

  assert.equal(data.parseRepairJobCitation("cleaning_and_repairs #31360996"), 31360996);
  assert.equal(
    data.parseRepairJobCitation("Learned note (cleaning_and_repairs #31360996)"),
    31360996
  );
  assert.equal(data.parseRepairJobCitation("LEARNED:S01"), null);
  assert.equal(data.repairJobExists(31360996), true);
  assert.equal(data.repairJobExists(99999999), false);

  const ok = data.checkRuleCitation("HOW_WE_WORK 7.2; Learned note (cleaning_and_repairs #31360996)", {
    ...base,
    repairJobIds: [31360996],
  });
  assert.equal(ok.valid, true);
  assert.equal(ok.normalized, "HOW_WE_WORK 7.2; cleaning_and_repairs #31360996");

  const notShown = data.checkRuleCitation("cleaning_and_repairs #31360996", base);
  assert.equal(notShown.valid, false);
  const learned = data.checkRuleCitation("LEARNED:S01", { ...base, repairJobIds: [31360996] });
  assert.equal(learned.valid, false);
  const learnedAsHww = data.checkRuleCitation("HOW_WE_WORK LEARNED:S01", base);
  assert.equal(learnedAsHww.valid, false);

  const interpret = fs.readFileSync(path.join(ROOT, "app", "api", "interpret", "route.ts"), "utf8");
  assert.match(interpret, /resolveGeminiModel\(\)/);
  assert.match(interpret, /abortSignal: controller\.signal/);
  assert.match(interpret, /InterpretRequestSchema\.safeParse/);
  // Learned-note selection lives in the shared interpretation core (also used for live plans).
  const core = fs.readFileSync(path.join(ROOT, "lib", "interpret-core.ts"), "utf8");
  assert.match(interpret, /from "@\/lib\/interpret-core"/);
  assert.match(core, /parseRepairJobCitation\(entry\.sourceCitation\)/);
  assert.match(core, /repairJobExists\(jobId\)/);
});
