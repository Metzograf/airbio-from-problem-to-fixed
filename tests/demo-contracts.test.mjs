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
    { unitName: "Lindenhof Studio 11" }
  );
  assert.ok(deStep3.reply.includes("1937"));
  assert.ok(deStep3.sources.includes("Studio 11: door and keypad"));

  // Cross-unit isolation: Vienna / Hofgarten unit never receives Kanalblick 4471# or Studio 11 1937 PINs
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
